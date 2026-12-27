"use strict";
// Optional release test using two trusted builds, never a real browser profile.
// node tests/contract_upgrade.cjs OLD_HTML SKILL_FOLDER PYTHON_EXE
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {pathToFileURL} = require("node:url");
const {execFileSync} = require("node:child_process");
const {chromium} = require("playwright-core");

async function run(){
  const [oldFile,skill,python] = process.argv.slice(2);
  if(!oldFile || !skill || !python)throw Error("Expected OLD_HTML SKILL_FOLDER PYTHON_EXE");
  const {page:newFile}=require("./workbench.cjs");
  const channel = process.env.FORGE_BROWSER || "chrome";
  const reader = path.resolve(skill,"scripts","handoff.py");
  for(const file of [oldFile,newFile,reader,python])assert(fs.statSync(file).isFile());
  const browser = await chromium.launch({channel,headless:true});
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),"jobSeeker upgrade "));
  const workbench = path.join(temp,"CareerForge.html");
  const output = path.join(temp,"sample.jobseeker.json");
  try{
    const ctx = await browser.newContext({acceptDownloads:true,viewport:{width:1440,height:1000}});
    const requests=[],errors=[];
    await ctx.route(/^https?:/,route=>{requests.push(route.request().url());return route.abort();});
    const page = await ctx.newPage();
    page.setDefaultTimeout(9000);
    page.on("pageerror",err=>errors.push(err.message));
    const q=selector=>page.locator(selector);
    const origin=pathToFileURL(workbench).href;
    const screenshot=async name=>{
      if(!process.env.FORGE_SCREENSHOTS)return;
      fs.mkdirSync(process.env.FORGE_SCREENSHOTS,{recursive:true});
      await page.screenshot({path:path.join(process.env.FORGE_SCREENSHOTS,channel+"-"+name+".png")});
    };
    fs.copyFileSync(oldFile,workbench,fs.constants.COPYFILE_EXCL);
    await page.goto(origin);
    assert.match(await page.title(),/^CareerForge/);
    const target=await page.evaluate(async()=>{
      const feed=JSON.parse(document.getElementById("feed").textContent);
      const job=feed.jobs.find(j=>!j.changed && !j.limit && !j.paused && !j.missing && !j.withdrawn &&
        j.areaEvidence?.some(r=>r.kind==="work") && j.technical?.length);
      const state=Forge.blank();
      state.grad="summer";
      state.visits[job.key]=Date.parse("2026-12-19T12:00:00Z");
      state.records[job.key]={status:"applied",date:"2026-12-20",resume:"PRIVATE-RESUME",note:"PRIVATE-NOTE"};
      localStorage.setItem("careerforge:v1",JSON.stringify(state));
      const api=await Portfolio.open(),profile=Portfolio.empty();
      profile.name="PRIVATE-CANDIDATE";
      const bytes="%PDF-1.7\nPRIVATE-BYTES\n";
      profile.files=[{name:"PRIVATE.pdf",label:"PRIVATE-RESUME",size:bytes.length,data:btoa(bytes)}];
      profile.primary="PRIVATE-RESUME";
      await api.save(profile,0);
      return job.key;
    });
    await q("#diveOpen").click();
    await q(".labLevel").nth(2).click();
    await q("#diveReason").fill("PRIVATE-THOUGHT");
    await q("#diveActions").fill("PRIVATE-ACTION");
    await q("#diveClose").click();
    const saved=()=>page.evaluate(async()=>({
      profile:await (await Portfolio.open()).load(),
      records:localStorage.getItem("careerforge:v1"),
      practice:localStorage.getItem("careerforge:deepdive:v1")
    }));
    const before=await saved();
    assert.match(before.practice,/PRIVATE-THOUGHT/);
    assert.match(before.practice,/PRIVATE-ACTION/);
    assert.equal(before.profile.revision,1);
    // Preserve the exact file path while replacing its generated contents.
    await page.goto("about:blank");
    fs.copyFileSync(newFile,workbench);
    await page.goto(origin+"#job="+target);
    assert.match(await page.title(),/^jobSeeker/);
    assert.deepEqual(await saved(),before);
    assert.equal(await q("#grad").inputValue(),"summer");
    assert.equal(await q("#diveOpen").isVisible(),false);
    await q(".handoffOffer button").waitFor();
    await screenshot("workbench");
    await q(".handoffOffer button").click();
    const preview=await q("#handoffBody").textContent();
    assert(!preview.includes("PRIVATE-"));
    const expected=await page.evaluate(key=>{
      const {jobs,syncs,reports}=JSON.parse(document.getElementById("feed").textContent);
      const job=jobs.find(j=>j.key===key);
      return JobHandoff.create(job,syncs[job.board],reports[0]?.drops?.[job.board]);
    },target);
    for(const value of [...Object.values(expected.job),...expected.evidence.map(x=>x.quote)])
      assert(preview.includes(value),"preview omitted an exported field");
    for(const width of [1440,1024,768,390,320]){
      await page.setViewportSize({width,height:width===320?590:880});
      const fit=await page.evaluate(()=>["#handoff","#handoffBody"].every(selector=>{
        const element=document.querySelector(selector);
        return element.clientWidth+1>=element.scrollWidth && element.getBoundingClientRect().right<=innerWidth+1;
      }));
      assert(fit,"preview overflowing at "+width);
      if([1440,390].includes(width))await screenshot("preview-"+width);
    }
    const pending=page.waitForEvent("download");
    await q("#handoffDownload").click();
    const download=await pending;
    assert.match(download.suggestedFilename(),/^interview-[A-Za-z]+-[a-f0-9-]+\.jobseeker\.json$/);
    await download.saveAs(output);
    const raw=fs.readFileSync(output,"utf8");
    assert(!raw.includes("PRIVATE-"));
    assert.deepEqual(JSON.parse(raw),expected);
    const parsed=JSON.parse(execFileSync(python,["-I","-B",reader,output],{
      timeout:10000,encoding:"utf8",windowsHide:true
    }));
    assert.deepEqual(parsed,expected);
    await q("#handoffClose").click();
    await q("#settings").click();
    await q("#diveOpen").click();
    assert.equal(await q("#diveReason").inputValue(),"PRIVATE-THOUGHT");
    assert.equal(await q("#diveActions").inputValue(),"PRIVATE-ACTION");
    await q("#diveClose").click();
    assert.deepEqual(await saved(),before);
    assert.deepEqual(requests,[]);
    assert.deepEqual(errors,[]);
    console.log(channel,"profile, resume, records and exercise unchanged. Preview, download and skill agree offline.");
  }finally{
    await browser.close();
    for(const file of [output,workbench])if(fs.existsSync(file))fs.unlinkSync(file);
    fs.rmdirSync(temp);
  }
}

run().catch(error=>{console.error(error);process.exitCode=1;});
