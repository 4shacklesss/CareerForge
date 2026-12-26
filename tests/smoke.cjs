"use strict";
// Optional release check: locally installed Chrome and playwright-core. Never opens a user profile.
const assert = require("node:assert/strict");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright-core");
const {mkdirSync} = require("node:fs");
const {pdf,docx,sample}=require("./documents.cjs");

async function verifyExtraction(page){
  const read=(name,buffer)=>page.evaluate(async f=>{
    try{return await ResumeReader.extract(f);}catch(e){return "Failed: "+e.message;}
  },{name,data:buffer.toString("base64"),size:buffer.length});
  assert.equal(await read("sample.pdf",pdf()),"Built Python APIs with FastAPI and Redis.");
  assert.match(await read("blank.pdf",pdf("")),/^Failed: 没有读到/);
  assert.equal(await read("sample.docx",docx()),"项目经历\nImplemented TypeScript with React.\nC++ and SQL");
  const dtd='<!DOCTYPE root [<!ENTITY example SYSTEM "https://example.test/fake">]>';
  assert.match(await read("unsafe.docx",docx(dtd+sample.slice(sample.indexOf("<w:document")))),/^Failed: /);
  assert.match(await read("invalid.docx",docx("<bad>")),/^Failed: /);
  assert.equal(await read("again.pdf",pdf("Java")),"Java");
}
const url=pathToFileURL(path.resolve(__dirname,"..","CareerForge.html")).href;
const screenshots=process.env.FORGE_SCREENSHOTS;
async function shot(page,name){
  if(!screenshots)return;
  mkdirSync(screenshots,{recursive:true});
  await page.screenshot({path:path.join(screenshots,name+".png"),animations:"disabled"});
}
async function layout(page,width){
  const info=await page.evaluate(()=>({
    body:document.body.scrollWidth,viewport:innerWidth,
    list:document.querySelector("#list").scrollWidth-document.querySelector("#list").clientWidth,
    detail:document.querySelector("#detail").scrollWidth-document.querySelector("#detail").clientWidth
  }));
  assert.equal(info.viewport,width);
  assert.ok(info.body<=width+1 && info.list<=1 && info.detail<=1,"overflow "+JSON.stringify(info));
}

async function run(){
  const browser=await chromium.launch({channel:process.env.FORGE_BROWSER||"chrome",headless:true});
  try{
    const context=await browser.newContext({viewport:{width:1440,height:960},acceptDownloads:true});
    const page=await context.newPage();
    page.setDefaultTimeout(6000);
    const failures=[];
    const outbound=[];
    page.on("pageerror",e=>failures.push(e.message));
    await context.route(/^https?:/,route=>{
      outbound.push(route.request().url());
      return route.abort();
    });
    const el=id=>page.locator("#"+id);
    const cards=page.locator("#list .card");
    const button=(scope,name)=>el(scope).getByRole("button",{name,exact:true});
    const current=()=>el("detail").locator("a.primary").getAttribute("href");
    const profile=async()=>{await el("personal").click();await el("profile").waitFor({state:"visible"});};
    const save=async()=>{await el("saveProfile").click();await el("profile").waitFor({state:"hidden"});};
    await page.goto(url);
    await verifyExtraction(page);
    const initial=await cards.count();
    assert.ok(initial>0);
    await shot(page,"desktop");
    await layout(page,1440);
    await el("sponsor").check();
    const positive=await cards.count();
    assert.ok(positive>0&&positive<initial);
    await el("sponsor").uncheck();
    await el("more").check();
    assert.ok(await cards.count()>=initial);
    await el("more").uncheck();
    const original=await current();
    await button("detail","加入待投").click();
    await page.reload();
    await el("nav").getByRole("button",{name:/待投/}).click();
    assert.equal(await cards.count(),1);
    assert.equal(await current(),original);
    await el("detail").locator("textarea").fill("Keep my note <b>literal</b>");
    await profile();
    await el("pskills").fill("Python, JS, Node.js");
    await el("goEntries").click();
    await el("newEntry").click();
    await el("entryRows").locator("input").first().fill("校园项目 · 失物招领");
    await el("entryRows").locator("textarea").fill("使用 React、Postgres、Python 开发搜索和归档功能。");
    await save();
    assert.equal(await el("detail").locator("textarea").inputValue(),"Keep my note <b>literal</b>");
    await page.reload();
    await profile();
    await el("goEntries").click();
    assert.equal(await el("entryRows").locator("input").first().inputValue(),"校园项目 · 失物招领");
    await el("closeProfile").click();
    await el("matchMode").selectOption("entry");
    await el("order").selectOption("evidence");
    const matches=await cards.count();
    assert.ok(matches>0&&matches<initial);
    assert.equal(await page.locator(".cardMatch:visible").count(),matches);
    // These named controls are part of the public snapshot. Do not visit an employer.
    await el("search").fill("Ramp");
    assert.ok(await cards.count()>0);
    assert.ok((await el("detail").textContent()).includes("校园项目"));
    await el("detail").locator(".experienceHit summary").first().click();
    await el("detail").locator(".techProof summary").first().click();
    assert.ok((await el("detail").textContent()).includes("加分项"));
    await page.locator(".skillsAndExperience").scrollIntoViewIfNeeded();
    await shot(page,"experience");
    for(const width of [1280,1024,870,768,390,360,320]){
      await page.setViewportSize({width,height:860});
      await layout(page,width);
      if(width===390){
        await page.evaluate(()=>scrollTo(0,0));
        await shot(page,"mobile");
      }
    }
    assert.deepEqual(failures,[]);
    assert.deepEqual(outbound,[]);
    console.log(JSON.stringify({browser:browser.version(),initial,positive,matches,failures,outbound}));
  }finally{
    await browser.close();
  }
}
run().catch(err=>{console.error(err);process.exitCode=1;});
