"use strict";
// Optional release check: locally installed Chrome and playwright-core. Never opens a user profile.
const assert = require("node:assert/strict");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {chromium} = require("playwright-core");
const {mkdirSync,readFileSync} = require("node:fs");
const {pdf,docx,sample}=require("./documents.cjs");

async function openLegacy(page){
  await page.locator("#settings").click();
  await page.locator("#diveOpen").click();
  assert.equal(await page.locator("#backup").isVisible(),false);
}

async function verifyDeepDive(browser){
  const context=await browser.newContext({timezoneId:"America/Los_Angeles",viewport:{width:1360,height:900}});
  try{
    const page=await context.newPage(),errors=[];
    page.setDefaultTimeout(6000);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(r.url().startsWith("http"))errors.push(r.url());});
    const q=s=>page.locator(s),b=name=>page.getByRole("button",{name,exact:true});
    const open=()=>openLegacy(page),close=async()=>q("#diveClose").click();
    const choices=async ans=>{for(let i=0;i<3;i++)await q("#divePick"+i).selectOption(ans[i]);};
    const storage=()=>page.evaluate(()=>JSON.parse(localStorage.getItem(DiveLab.key)));
    await page.goto(url);
    const practiceKey=await page.evaluate(()=>DiveLab.key);
    const base=await page.evaluate(()=>Object.keys(localStorage));
    await open();
    assert.equal(await q('.labLevel').count(),5);
    await q('.labLevel').nth(2).click();
    const note="我认为这是三条同一标题，想用职位名当主键。<svg onload=x>";
    await choices(['grad','grad','intern']);
    await q('#diveReason').fill(note);
    await q('#diveActions').fill("只检查了标题。");
    await q('#diveCheck').click();
    assert.equal((await storage()).active.attempts[0].reason,note);
    assert.equal((await storage()).active.helps.length,0);
    await close();
    await page.reload();await open();
    assert.equal(await q('#diveReason').inputValue(),note);
    await b("提示").click();await b("反例").click();
    await b('运行实验').click();
    await b("替换类型再跑一次").click();
    assert.match(await q("#diveHelp").textContent(),/9 组输入/);
    await b('参考答案').click();
    await choices(['intern','skip','grad']);
    await q('#diveReason').fill("招聘类型不同，保留两个不同编号的职位。");
    await q('#diveCheck').click();
    await q('#diveProbe summary').click();
    await q('#diveGuess').selectOption('merge');
    await q('#diveProbeWhy').fill("两条相同职称，应当被合并。");
    await b("对照数据库实测结果").click();
    assert.match(await q('#diveProbe').textContent(),/updated/);
    await shot(page,"lab-probe");
    await q('#diveFinish').click();
    assert.match(await q('#diveAlert').textContent(),/证据/);
    await q('#diveEvidence').fill("去掉招聘类型就无法识别，只有编号才能标明原始记录。");
    await q('#diveCorrection').fill("我混淆了存储键与分类，所以错误地合并。");
    await q('#diveFinish').click();
    await shot(page,"lab-finished");
    const saved=(await storage()).history[0];assert.equal(saved.attempts.length,2);
    assert.equal(saved.attempts[0].reason,note);assert.equal(saved.helps[0].before,1);assert.equal(saved.runs.length,3);
    assert(saved.finished); assert.equal(saved.probe.guess,"merge");
    await b("换一组陌生题").click();
    assert.equal((await storage()).active.id,"transfer");
    await choices(['skip','intern','skip']);await q('#diveReason').fill("FullTime 不声明职级，Intern 是实习，Senior 优先排除。");
    await q("#diveCheck").click();
    await q("#diveEvidence").fill("对照 employmentType。");await q('#diveCorrection').fill("平台字段要先映射再消费。");
    await q("#diveFinish").click();
    await b("复盘记录").click();
    const views=await q('.labMetrics').textContent();
    assert(views.includes("1 / 2"));assert(views.includes("1 / 1"));assert(views.includes("暂无记录"));
    const chain=q(".labChain").filter({hasText:"经验门槛"});
    assert.equal(await q(".labChain").count(),3);
    await chain.locator("summary").click();
    await chain.locator(".labQuote").first().waitFor();
    assert.match(await chain.innerText(),/换题 · 相符/);
    assert.match(await chain.innerText(),/间隔 · 待测/);
    assert.ok((await chain.innerText()).includes(note));
    assert.match(await chain.innerText(),/只检查了标题/);
    for(const width of [320,390,700,1360]){
      await page.setViewportSize({width,height:840});
      assert.ok(await q("#diveBody,.labChain,.labQuote").evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth+1)));
    }
    await chain.locator("summary").click();
    await q('.labEntry summary').filter({hasText:"三条同名"}).first().click();
    assert.equal(await q('#diveBody svg').count(),0);
    assert((await q('#diveBody').innerText()).includes(note));
    await shot(page,"lab-memory");
    const downloadPromise=page.waitForEvent('download');
    await q('#diveExport').click();
    const file=await downloadPromise;const parsed=JSON.parse(readFileSync(await file.path(),"utf8"));
    assert.deepEqual(parsed,await storage());
    const recovery=await browser.newContext(),fresh=await recovery.newPage();
    fresh.setDefaultTimeout(5000);
    try{
      await fresh.goto(url);
      await openLegacy(fresh);
      await fresh.locator("#diveHistory").click();
      await fresh.locator("#diveFile").setInputFiles({name:"invalid.json",mimeType:"application/json",buffer:Buffer.from("{}")});
      await fresh.locator("#diveAlert").filter({hasText:"无法识别"}).waitFor();
      await fresh.locator("#diveFile").setInputFiles({name:"lab.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(parsed))});
      await fresh.locator("#diveAlert").filter({hasText:"已恢复 2 组"}).waitFor();
      assert.equal(await fresh.locator("#diveFile").count(),0);
      assert.deepEqual(await fresh.evaluate(()=>JSON.parse(localStorage.getItem(DiveLab.key))),parsed);
    }finally{await recovery.close();}
    await close();
    const beforeTime=(await storage()).history.at(-1).end;
    await page.clock.setFixedTime(new Date(beforeTime+86400000+6000));
    await open();
    await b("开始间隔复测").click();
    assert.equal((await storage()).active.id,"review");
    assert.equal((await storage()).active.delayed,true);
    await choices(['skip','intern','skip']);await q('#diveReason').fill('新场景仍需证据；冲突保留待核。');await q("#diveCheck").click();
    await q("#diveEvidence").fill('检查了三组输入。');await q('#diveCorrection').fill('依据合同类型、职级和地点。');await q("#diveFinish").click();
    await b("复盘记录").click();
    assert.equal((await q('.labMetrics strong').last().innerText()),'1 / 1');
    assert.match(await chain.innerText(),/间隔 · 相符/);
    await chain.locator("summary").click();
    await chain.locator(".labQuote").nth(2).waitFor();
    assert.equal(await chain.locator(".labQuote").count(),3);
    assert.match(await chain.innerText(),/新场景仍需证据/);
    await shot(page,"lab-evidence");
    await close();
    const keys=await page.evaluate(()=>Object.keys(localStorage));
    assert.deepEqual(keys.filter(k=>k!==practiceKey),base);
    await page.reload();await open();
    await q('.labLevel').last().click();
    assert.match(await q('#diveBody').innerText(),/先记住三个概念/);
    assert.equal(await q('#diveReason').count(),0);
    await b("合上讲解，试着复述").click();
    await q('#diveReason').fill("在阅读帮助前的原话");
    await b("提示").click();await q('#diveReason').fill("改动后");
    assert.equal((await storage()).active.helps[1].draft.reason,"在阅读帮助前的原话");
    await page.setViewportSize({width:320,height:670});
    assert.ok(await q("#diveBody").evaluate(n=>n.scrollWidth<=n.clientWidth));
    await shot(page,"lab-mobile");
    assert.deepEqual(errors,[]);
  }finally{await context.close();}
}

async function verifyJobPractice(browser){
  const ctx=await browser.newContext({viewport:{width:1280,height:950},timezoneId:"America/Los_Angeles"});
  try{
    const page=await ctx.newPage(),errors=[];
    page.setDefaultTimeout(6500);
    page.on("pageerror",e=>errors.push(e.message));
    await ctx.route(/^https?:/,r=>{errors.push(r.request().url());return r.abort();});
    const q=x=>page.locator(x),read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem(DiveLab.key)));
    await page.goto(url);
    const sample=await page.evaluate(()=>{
      const {jobs,syncs,reports}=JSON.parse(document.getElementById("feed").textContent);
      return jobs.find(j=>{
        if(j.limit||j.higher||!j.skills.includes("Python"))return false;
        const rows=ProjectInterview.directions(j,syncs[j.board],reports[0]?.drops?.[j.board]);
        return ["backend","ai"].every(a=>rows.some(r=>r.area===a&&r.kind==="work"));
      });
    });
    assert.ok(sample,"release needs an example with both backend and AI duties");
    await page.goto(url+"#job="+sample.key);
    await q(".handoffOffer button").waitFor();
    await q("#personal").click();await q("#goEntries").click();
    await q("#newEntry").click();
    await q("#entryRows input").first().fill("Local example <em>literal</em>");
    await q("#entryRows textarea").fill("Developed a mock Python client with localTestData.");
    await q("#saveProfile").click();await q("#profile").waitFor({state:"hidden"});
    await q("#settings").click();await q(".practiceOffer button").click();
    await q("#practice-backend").click();
    assert.match(await q(".labHero").innerText(),/下架/);
    await q("#practice-ai").click();
    assert.match(await q(".labHero").innerText(),/漏掉/);
    assert.equal(await q(".jobPractice blockquote").textContent(),sample.areaEvidence.find(r=>r.area==="ai").quote);
    await q(".jobPractice details summary").click();
    assert.match(await q(".jobPractice").innerText(),/Local example <em>literal/);
    assert.equal(await q(".jobPractice em").count(),0);
    const widths=[1280,900,768,480,390,320];
    for(const width of widths){
      await page.setViewportSize({width,height:870});
      await layout(page,width);
      assert.equal(await q("#diveBody").evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
    }
    assert.equal(await read(),null);
    await q(".labLevel").nth(2).click();
    const session=(await read()).active;
    assert.equal(session.interview.key,sample.key);assert.equal(session.interview.focus,"ai");
    assert.equal(await q("#interviewAsk").count(),0);
    const pick=async answers=>{for(let i=0;i<3;i++)await q("#divePick"+i).selectOption(answers[i]);};
    await pick(["grad","grad","grad"]);await q("#diveReason").fill("First prediction");await q("#diveCheck").click();
    assert.equal(await q("#interviewFirst").count(),0);
    await pick(session.expected);await q("#diveReason").fill("A different explanation");await q("#diveCheck").click();
    const original="My first answer <i>literal</i>",follow="Retest after changing one input";
    await q("#interviewFirst").fill(original);await q("#interviewAsk").click();
    assert.equal(await q("#interviewFirst").count(),0);
    await q("#interviewReply").fill(follow);
    await q("#interviewAnswer .practiceProof summary").click();
    assert.match(await q("#interviewAnswer .practiceProof").innerText(),/2 \/ 3.*变化/);
    assert.match(await q("#interviewAnswer .practiceProof pre").innerText(),/forge\.lab --case origin/);
    assert.equal(await q("#diveBody").evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
    await page.reload();await openLegacy(page);
    assert.equal(await q("#interviewReply").inputValue(),follow);
    assert.equal(await q(".answerCopy").textContent(),original);
    assert.equal(await q(".answerCopy i").count(),0);
    await q("#diveEvidence").fill("Read the relevant fields");await q("#diveCorrection").fill("Check the contract");
    await q("#diveFinish").click();
    const data=await read(),saved=data.history[0];
    assert.equal(saved.attempts[0].reason,"First prediction");
    assert.equal(saved.interview.answer,original);assert.equal(saved.interview.reply,follow);
    assert.doesNotMatch(JSON.stringify(data),/Local example|localTestData/);
    await q("#diveHistory").click();await q(".labEntry summary").first().click();
    const history=await q(".labEntry").first().innerText();
    assert.ok(history.includes(original)&&history.includes(follow)&&history.includes(sample.key));
    assert.equal(await q(".labEntry .practiceProof").count(),1);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({jobPractice:true,jobPracticeWidths:widths.length,lockedAnswer:true,profileCopied:false}));
  }finally{await ctx.close();}
}
async function verifySyncPractice(browser){
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});
  try{
    const page=await ctx.newPage(),errors=[];
    page.setDefaultTimeout(5500);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
    const q=s=>page.locator(s),b=name=>page.getByRole("button",{name,exact:true});
    const book=()=>page.evaluate(()=>JSON.parse(localStorage.getItem("careerforge:deepdive:v1")));
    await page.goto(url);
    await openLegacy(page);
    await q("#topicsync").click();
    await q(".labLevel").nth(2).click();
    await q("#diveReason").fill("The last known state");
    await q("#diveActions").fill("Looked at row B");
    for(let i=0;i<3;i++)await q("#divePick"+i).selectOption("withdrawn");
    await q("#diveCheck").click();
    await b("提示").click();
    assert.match(await q("#diveHelp").textContent(),/A.*写库/);
    await b("反例").click();
    await b("运行实验").click();await b("再改一个条件").click();
    assert.match(await q(".labVerified").textContent(),/9 组输入/);
    assert.equal(await q(".labTrial").count(),9);
    for(const width of [320,375,640,760,1410]){
      await page.setViewportSize({width,height:770});
      assert.ok(await q("#diveBody").evaluate(n=>n.scrollWidth<=n.clientWidth+1));
      assert.ok(await q(".labTrial").evaluateAll(ns=>ns.every(n=>n.scrollWidth<=n.clientWidth+1)));
    }
    await page.reload();await openLegacy(page);
    assert.equal(await q("#diveReason").inputValue(),"The last known state");
    for(const [i,v] of ["hold","missing","withdrawn"].entries())await q("#divePick"+i).selectOption(v);
    await q("#diveReason").fill("Check completeness before absence.");
    await q("#diveCheck").click();await q("#diveProbe summary").click();
    await q("#diveGuess").selectOption("atomic");await q("#diveProbeWhy").fill("One complete batch.");
    await b("对照数据库实测结果").click();
    assert.match(await q("#diveProbe").textContent(),/2 → 2 → 3/);
    await q("#diveEvidence").fill("Compared the database events");
    await q("#diveCorrection").fill("Check the evidence before applying missing.");
    await q("#diveFinish").click();await q("#diveHistory").click();
    const record=(await book()).history[0];
    assert.equal(record.id,"scan");
    assert.equal(record.runs.length,3);
    assert.equal(record.attempts[0].actions,"Looked at row B");
    assert.equal(record.helps[0].before,1);
    assert.match(await q(".labMetrics").innerText(),/0 \/ 1/);
    await q("#topicscreen").click();
    assert.equal(await q(".labEntry").count(),0);
    await q("#topicsync").click();
    await q("#diveLearn").click();await q(".labLevel").first().click();
    assert.equal((await book()).active.id,"roster");
    assert.equal(await page.evaluate(()=>localStorage.getItem("careerforge:v1")),null);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({syncPractice:true,syncLabCases:9,syncLabWidths:5,independentFirstAnswer:true}));
  }finally{await ctx.close();}
}
async function verifyExtraction(page){
  const read=(name,buffer)=>page.evaluate(async f=>{
    try{return await ResumeReader.extract(f);}catch(e){return "Failed: "+e.message;}
  },{name,data:buffer.toString("base64"),size:buffer.length});
  assert.equal(await read("sample.pdf",pdf()),"Built Python APIs with FastAPI and Redis.");
  assert.match(await read("blank.pdf",pdf("")),/^Failed: 没有读到/);
  assert.equal(await read("sample.docx",docx()),"Sample University\n项目经历\nImplemented TypeScript with React.\nC++ and SQL");
  const dtd='<!DOCTYPE root [<!ENTITY example SYSTEM "https://example.test/fake">]>';
  assert.match(await read("unsafe.docx",docx(dtd+sample.slice(sample.indexOf("<w:document")))),/^Failed: /);
  assert.match(await read("invalid.docx",docx("<bad>")),/^Failed: /);
  assert.equal(await read("again.pdf",pdf("Java")),"Java");
}

async function verifyResumeWorkflow(page){
  const el=id=>page.locator("#"+id);
  const area=el("resumeRows");
  const button=(scope,name)=>scope.getByRole("button",{name,exact:true});
  const open=async()=>{
    await el("personal").click();await el("goFiles").click();
  };
  const save=async()=>{
    await el("saveProfile").click();await el("profile").waitFor({state:"hidden"});
  };
  async function add(name,buffer,label){
    const mimeType=name.endsWith(".pdf")?"application/pdf":
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    await el("resumeFile").setInputFiles({name,buffer,mimeType});
    await el("resumeLabel").fill(label);
    await el("addResume").click();
    const row=area.locator(".pEntry").last();
    await button(row,"读取并核对").click();
    await row.locator(".resumeText").waitFor();
    await page.waitForFunction(()=>!document.querySelector("#saveProfile").disabled);
    return row;
  }
  await open();
  const a=await add("sample.pdf",pdf(),"Backend sample");
  const check=(row,name)=>row.locator('input[type="checkbox"][value="'+name+'"]');
  await check(a,"Python").check();
  await check(a,"Redis").check();
  await shot(page,"resume-review");
  assert.equal(await check(a,"FastAPI").isChecked(),false);
  await button(a,"确认 2 项").click();
  const b=await add("sample.docx",docx(),"Full stack sample");
  assert.match(await b.locator(".resumeText").inputValue(),/Implemented TypeScript with React/);
  await b.locator(".resumeText").evaluate(t=>t.setSelectionRange(0,t.value.indexOf("\n")));
  await b.locator(".excerptTools select").selectOption("school");
  await button(b,"摘录选中文字").click();
  assert.equal(await el("pschool").inputValue(),"Sample University");
  await b.locator(".resumeText").evaluate(t=>t.setSelectionRange(t.value.indexOf("Implemented"),t.value.lastIndexOf("\n")));
  await b.locator(".excerptTools select").selectOption("entry");
  await button(b,"摘录选中文字").click();
  await button(b,"全选").click();
  await button(b,"确认 4 项").click();
  await el("goEntries").click();
  assert.equal(await el("entryRows").locator("textarea").first().inputValue(),"Implemented TypeScript with React.");
  await el("entryRows").locator("input").first().fill("Sample web app");
  await save();
  await page.reload();
  await open();
  assert.equal(await el("pschool").inputValue(),"Sample University");
  assert.equal(await area.locator(".checkedResume").count(),2);
  await el("closeProfile").click();
  await el("matchMode").selectOption("resume");
  const matches=await page.locator("#list .card").count();
  assert.ok(matches>0);
  const version=page.locator("#detail .versionHit").first();
  await version.locator("summary").click();
  const label=await version.locator("summary strong").textContent();
  const input=el("detail").locator('input[list="versions"]');
  assert.equal(await input.inputValue(),"");
  await button(version,"记录此版本").click();
  const name=await input.inputValue();
  assert.ok(name&&label.endsWith(name));
  const history=await page.evaluate(()=>localStorage.getItem("careerforge:v1"));
  assert.doesNotMatch(history,/Built Python APIs|Implemented TypeScript|sample\.pdf|data:|%PDF/);
  await version.scrollIntoViewIfNeeded();
  await shot(page,"resume-evidence");
  await page.reload();
  await el("matchMode").selectOption("resume");
  await page.waitForFunction(()=>document.querySelector('#detail input[list="versions"]')?.value);
  assert.equal(await input.inputValue(),name);
  await page.setViewportSize({width:320,height:824});
  await open();
  await button(area.locator(".pEntry").first(),"读取并核对").click();
  await area.locator(".reviewChoice").first().waitFor();
  assert.ok(await el("profileBody").evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  await area.locator(".reviewActions").scrollIntoViewIfNeeded();
  await shot(page,"resume-mobile");
  await button(area,"关闭核对区").click();
  await page.setViewportSize({width:1024,height:900});
  const noText=await add("blank.pdf",pdf(""),"Image sample");
  assert.match(await noText.innerText(),/没有读到/);
  await noText.locator(".resumeText").fill("Java and SQL. Not using React.");
  await button(noText,"识别技术").click();
  assert.equal(await noText.locator(".reviewChoice").count(),2);
  await button(noText,"全选").click();
  await button(noText,"确认 2 项").click();
  await noText.locator(".checkedResume summary").click();
  assert.match(await noText.innerText(),/来自粘贴/);
  page.once("dialog",dialog=>dialog.accept());
  await el("closeProfile").click();
  await open();
  assert.equal(await area.locator(".pEntry").count(),2);
  await el("closeProfile").click();
  return matches;
}
const url=pathToFileURL(require("./workbench.cjs").page).href;
const screenshots=process.env.FORGE_SCREENSHOTS;
async function shot(page,name){
  if(!screenshots)return;
  mkdirSync(screenshots,{recursive:true});
  await page.screenshot({path:path.join(screenshots,name+".png"),animations:"disabled"});
}
async function verifyHandoff(browser){
  const context=await browser.newContext({acceptDownloads:true,timezoneId:"America/Los_Angeles",viewport:{width:1440,height:960}});
  try{
    const page=await context.newPage(),errors=[],downloads=[];
    page.setDefaultTimeout(5000);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("download",file=>downloads.push(file.suggestedFilename()));
    await context.route(/^https?:/,r=>{errors.push(r.request().url());return r.abort();});
    const q=s=>page.locator(s),open=q("#detail .handoffOffer button");
    await page.goto(url);
    assert.equal(await page.title(),"jobSeeker · 求职工作台");
    assert.equal(await q(".brand").textContent(),"jobSeeker");
    assert.equal(await q(".utilities #diveOpen, #detail .practiceOffer").count(),0);
    const {jobs,syncs,reports}=await page.evaluate(()=>JSON.parse(document.querySelector("#feed").textContent));
    const {create}=require("../web/handoff.js");
    const packet=j=>create(j,syncs[j.board],reports[0]?.drops?.[j.board]);
    const quotes=p=>[...new Set(p.evidence.map(e=>e.quote))];
    const items=jobs.filter(j=>packet(j));
    const sample=items.find(j=>quotes(packet(j)).length<packet(j).evidence.length);
    const option=items.find(j=>packet(j).evidence.some(e=>e.kind==="option"));
    const empty=items.find(j=>!packet(j).evidence.length);
    assert.ok(sample&&option&&empty,"expect a shared excerpt, an optional team and a metadata-only example");
    async function select(job){
      await page.goto(url+"#job="+encodeURIComponent(job.key));
      await page.waitForFunction(link=>document.querySelector("#detail a.primary")?.href===link,job.url);
    }
    await select(sample);
    await open.focus();await page.keyboard.press("Enter");
    await q("#handoff").waitFor();
    const data=packet(sample),unique=quotes(data);
    assert.match(await q(".handoffOffer").textContent(),new RegExp(unique.length+" 条公开摘录"));
    assert.deepEqual(await q(".packetEntry blockquote").allTextContents(),unique);
    assert.equal(await q(".packetLabels small").count(),data.evidence.length);
    const widths=[1440,1024,768,480,390,320];
    for(const width of widths){
      await page.setViewportSize({width,height:width===320?568:880});
      await layout(page,width);
      assert.ok(await q("#handoff,#handoffBody,.packetFacts,.packetEntry").evaluateAll(nodes=>
        nodes.every(n=>n.scrollWidth<=n.clientWidth+1)));
      assert.ok(await q("#handoffDownload").evaluate(n=>n.getBoundingClientRect().bottom<=innerHeight+1));
      if(width===1440||width===320)await shot(page,"interview-"+width);
    }
    await page.keyboard.press("Escape");await q("#handoff").waitFor({state:"hidden"});
    assert.equal(await open.evaluate(n=>document.activeElement===n),true);
    await select(option);await open.click();
    assert.match(await q("#handoffBody").innerText(),/可选方向，分组待确认/);
    await select(empty);await q("#handoff").waitFor({state:"hidden"});
    await open.click();assert.match(await q("#handoffBody").innerText(),/仅有岗位信息/);
    assert.equal(await q(".packetEntry").count(),0);
    await q("#handoffClose").click();
    assert.equal(downloads.length,0);
    const pacific=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Los_Angeles"});
    const crossesDay=items.find(j=>j.last.includes("T")&&pacific.format(new Date(j.last))!==packet(j).job.observedOn);
    if(crossesDay){
      await select(crossesDay);await open.click();
      const displayed=await q(".packetDate").textContent();
      assert.ok(displayed.includes("原始记录日期 "+crossesDay.last.slice(0,10)));
      assert.ok(displayed.includes("本机日期 "+pacific.format(new Date(crossesDay.last))));
      assert.match(displayed,/仅导出原始日期/);
      await shot(page,"interview-dates");
      await q("#handoffClose").click();
    }
    for(const source of ["Greenhouse","Lever","Ashby","SmartRecruiters"]){
      const job=items.find(j=>j.source===source);
      await select(job);await open.click();
      const pending=page.waitForEvent("download");
      await q("#handoffDownload").click();
      const file=await pending,bytes=readFileSync(await file.path());
      assert.equal(file.suggestedFilename(),"interview-"+source+"-"+job.id+".jobseeker.json");
      assert.ok(bytes.length<=32768);
      assert.deepEqual(JSON.parse(bytes.toString("utf8")),packet(job));
      await q("#handoffClose").click();
    }
    const rejected=jobs.filter(j=>!packet(j));
    for(const job of rejected.slice(0,3)){
      await select(job);
      assert.equal(await open.count(),0);
      assert.match(await q(".handoffUnavailable").textContent(),/待复核/);
    }
    assert.equal(downloads.length,4);
    assert.equal(await page.evaluate(()=>localStorage.length),0);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({interviewDownloads:downloads.length,interviewWidths:widths.length,
      duplicateQuotesGrouped:true,escapeRestoresFocus:true,localAndSourceDates:!!crossesDay,
      blockedPreviews:Math.min(3,rejected.length)}));
  }finally{await context.close();}
}
async function verifyLocalLinks(browser){
  const context=await browser.newContext({viewport:{width:390,height:844}});
  try{
    const page=await context.newPage(),outbound=[],failures=[];
    page.setDefaultTimeout(5000);
    page.on("pageerror",e=>failures.push(e.message));
    await context.route(/^https?:/,r=>{outbound.push(r.request().url());return r.abort();});
    const el=id=>page.locator("#"+id);
    await page.goto(url);
    const jobs=await page.evaluate(()=>JSON.parse(document.querySelector("#feed").textContent).jobs);
    const cases=["Greenhouse","Lever","Ashby","SmartRecruiters"].map(source=>jobs.find(j=>j.source===source&&!j.limit&&!j.higher&&!j.missing));
    cases.push(jobs.find(j=>j.higher||j.limit));
    const open=async job=>{
      await page.goto(url+"#job="+encodeURIComponent(job.key));
      await page.waitForFunction(link=>document.querySelector("#detail a.primary")?.href===link,job.url);
      assert.equal(await el("detail").locator(".jobAddress").getAttribute("aria-pressed"),"true");
      const top=(await el("detail").boundingBox()).y;
      assert.ok(top>=0&&top<100,"mobile job link must reach its own detail");
      await layout(page,390);
    };
    for(const job of cases)await open(job);
    assert.equal(await el("more").isChecked(),true);
    await el("detail").locator(".jobAddress").click();
    assert.equal(page.url(),url);
    await el("detail").locator(".jobAddress").click();
    assert.equal(page.url(),url+"#job="+cases.at(-1).key);
    await page.reload();
    assert.equal(await el("detail").locator("a.primary").getAttribute("href"),cases.at(-1).url);
    await page.goto(url+"#job=not-present:123");
    await el("unavailableJob").waitFor({state:"visible"});
    await el("dismissLink").click();
    await page.waitForURL(url);
    assert.equal(await page.evaluate(()=>localStorage.getItem("careerforge:v1")),null);
    await open(cases[0]);
    await el("list").locator(".card[aria-pressed=false]").first().click();
    assert.equal(page.url(),url);
    assert.ok(await page.evaluate(()=>localStorage.getItem("careerforge:v1")));
    assert.deepEqual(outbound,[]);
    assert.deepEqual(failures,[]);
    console.log(JSON.stringify({localLinks:cases.length,missingLink:true,automaticWrites:0}));
  }finally{await context.close();}
}

async function verifyPostingDays(browser){
  const context=await browser.newContext({viewport:{width:1440,height:960},timezoneId:"America/Los_Angeles"});
  const errors=[],outbound=[];
  try{
    const page=await context.newPage();
    page.setDefaultTimeout(6500);
    page.on("pageerror",e=>errors.push(e.message));
    await context.route(/^https?:/,r=>{outbound.push(r.request().url());return r.abort();});
    await page.clock.setFixedTime(new Date("2026-12-26T16:00:00Z"));
    await page.goto(url);
    const el=id=>page.locator("#"+id);
    const jobs=JSON.parse(await el("feed").textContent()).jobs;
    const active=jobs.filter(j=>!j.higher&&!j.limit&&!j.missing&&!j.changed&&!j.paused&&!j.withdrawn);
    const known=active.filter(j=>!j.indexed&&["Ashby","Greenhouse","SmartRecruiters"].includes(j.source)&&j.published&&j.published<="2026-12-26");
    await el("order").selectOption("published");
    await el("filtersToggle").click();
    for(const [mode,n] of [["known",known.length],["month",known.filter(j=>j.published>="2026-11-27").length],
      ["week",known.filter(j=>j.published>="2026-12-20").length],["unknown",active.length-known.length]]){
      await el("publishedMode").selectOption(mode);
      assert.equal(await el("list").locator(".card").count(),n);
      if(mode==="month")await shot(page,"publication");
    }
    await el("resetConditions").click();
    for(const [source,label] of [["Ashby","最近发布"],["Greenhouse","首次发布"],["Lever","发布日待核"],["SmartRecruiters","平台发布"]]){
      const job=active.find(j=>j.source===source&&!j.indexed&&(j.published<="2026-12-26"||source==="Lever"));
      if(!job)continue;
      await el("search").fill(String(job.id));
      const info=el("detail").locator(".postDates");
      assert.ok((await info.innerText()).includes(label));
      assert.match(await info.innerText(),/首次发现/);
      if(source==="Ashby"){
        assert.doesNotMatch(await info.innerText(),/首次发布/);
        for(const width of [1121,1021,960,850,720,412,390,320]){
          await page.setViewportSize({width,height:844});
          await layout(page,width);
          if(width===390){await info.scrollIntoViewIfNeeded();await shot(page,"publication-mobile");}
        }
      }
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(outbound,[]);
    console.log(JSON.stringify({publicationDates:known.length,pendingPublication:active.length-known.length}));
  }finally{await context.close();}
}
async function verifyShortlist(browser){
  const ctx=await browser.newContext({viewport:{width:1366,height:900},timezoneId:"America/Los_Angeles"});
  try{
    const page=await ctx.newPage(),errors=[];
    page.setDefaultTimeout(5500);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
    await page.goto(url);
    const q=s=>page.locator(s),data=JSON.parse(await q("#feed").textContent());
    const state=()=>page.evaluate(()=>localStorage.getItem("careerforge:v1"));
    const keys=()=>q("#shortList button").evaluateAll(nodes=>nodes.map(n=>n.dataset.key));
    const visible=()=>q("#shortList [aria-pressed=true]").getAttribute("data-key");
    const button=label=>q("#shortDetails").getByRole("button",{name:label,exact:true});
    const start=await state();
    await q("#shortOpen").click();
    const group=await keys();
    if(!group.length){
      assert.match(await q("#shortDetails").textContent(),/没有符合/);
      return;
    }
    const widths=[320,360,390,520,580,640,641,760,761,820,1024,1290,1460];
    for(const width of widths){
      await page.setViewportSize({width,height:width===820?450:width===320?568:840});
      assert.deepEqual(await page.evaluate(()=>{
        const bad=[];
        for(const sel of ["html","#shortPanel",".shortFilters","#shortDetails",".shortFoot",".shortActions",
            "#shortList","#shortQueue",".shortHead",".shortProgress"]){
          const e=document.querySelector(sel);
          if(e.scrollWidth>e.clientWidth+2)bad.push(sel);
        }
        const panel=document.querySelector("#shortPanel");
        if(panel.scrollHeight>panel.clientHeight+1&&getComputedStyle(panel).overflowY==="hidden")bad.push("height");
        return bad;
      }),[],"shortlist width "+width);
    }
    await page.setViewportSize({width:390,height:844});
    if(group.length>1){
      await q("#shortNext").click();
      assert.equal(await visible(),group[1]);
      await q("#shortPrev").click();
    }
    if(await q("#shortBatch").isVisible()){
      await q("#shortBatch").click();
      assert.ok((await keys()).every(k=>!group.includes(k)));
      await q("#shortUndo").click();
      assert.deepEqual(await keys(),group);
    }
    await button("本轮略过").click();
    assert.ok(!(await keys()).includes(group[0]));
    await q("#shortReset").click();
    await q("#shortArea").selectOption("python");
    for(const key of await keys()){
      const job=data.jobs.find(r=>r.key===key);
      assert.ok(job.technical.some(r=>r.kind!=="mention"&&r.skills.includes("Python")));
    }
    await q("#shortPeriod").selectOption("dec");
    await q("#shortVisa").selectOption("yes");
    for(const key of await keys())assert.ok(data.jobs.find(j=>j.key===key).visaQuote);
    await q("#shortWhy").click();
    assert.match(await q("#shortAudit").innerText(),/未入选的记录/);
    await q("#shortWhy").click();
    for(const id of ["shortVisa","shortPeriod","shortArea"])await q("#"+id).selectOption("");
    assert.deepEqual(await keys(),group);
    assert.equal(await state(),start);
    await button("加入待投").click();
    assert.equal(JSON.parse(await state()).records[group[0]].status,"saved");
    assert.ok(!(await keys()).includes(group[0]));
    if((await keys()).length){
      const key=await visible();
      await button("查看详情").click();
      assert.equal(await q("#shortPanel").isVisible(),false);
      assert.equal(await q("#list [aria-pressed=true]").getAttribute("data-job"),key);
      await q("#shortOpen").click();
      assert.equal(await visible(),key);
    }
    await page.keyboard.press("Escape");
    await q("#shortPanel").waitFor({state:"hidden"});
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({shortlistWidths:widths.length,shortlistWrite:"explicit",noRequests:true}));
  }finally{await ctx.close();}
}
async function verifyNearbyDirections(browser){
  const ctx=await browser.newContext({timezoneId:"America/Los_Angeles",viewport:{width:1366,height:860}});
  try{
    const page=await ctx.newPage(),errors=[];
    page.setDefaultTimeout(6000);
    page.on("pageerror",e=>errors.push(e.message));
    await ctx.route(/^https?:/,r=>{errors.push(r.request().url());return r.abort();});
    const stamp=Date.parse("2026-12-27T21:00:00Z");
    await page.clock.setFixedTime(new Date(stamp));
    await page.goto(url);
    const q=s=>page.locator(s),click=s=>q(s).click();
    const listed=()=>q("#shortList button").evaluateAll(nodes=>nodes.map(n=>n.dataset.key));
    const data=JSON.parse(await q("#feed").textContent());
    const S=require("../web/shortlist.js"),F=require("../web/model.js");
    const base={...data,drops:data.reports[0]?.drops,state:F.blank(),now:stamp,match:()=>({})};
    const filters={area:"ai",kind:"grad",visa:"yes"};
    const generated=S.explore({...base,filters});
    const choice=generated.options.find(o=>o.area==="python");
    assert.ok(choice?.added.length>=2,"need two independently visible Python additions in the release snapshot");
    const add='button[data-add-area="python"]',first=choice.added[0];
    await click("#shortOpen");
    await q("#shortArea").selectOption(filters.area);
    await q("#shortKind").selectOption(filters.kind);
    await q("#shortVisa").selectOption(filters.visa);
    const settings=()=>page.evaluate(()=>["shortArea","shortKind","shortVisa","shortPeriod"].map(id=>document.getElementById(id).value));
    const baseline=await listed(),initial=await settings();
    assert.deepEqual(baseline,generated.current.items.map(r=>r.job.key));
    await q("#shortExpand").focus();await page.keyboard.press("Enter");
    await q("#shortExpansion").waitFor();
    const text=await q("#shortExpansion").innerText();
    assert.match(text,/不能相加/);
    for(const example of choice.examples){
      assert.ok(text.includes(example.title)&&text.includes(example.proof.quote));
      assert.ok(text.includes(example.key.split(":")[1]));
    }
    const widths=[320,360,390,520,640,760,761,820,1024,1366,1440];
    for(const width of widths){
      await page.setViewportSize({width,height:width===320?568:840});
      assert.equal(await q("#shortScope,#shortPanel,#shortExpansion,.scopeCard,.scopeHead,.scopeExample")
        .evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth+1)),true,"scope overflow at "+width);
      assert.ok(await q("#shortExpansion [data-add-area]").first().evaluate(n=>
        n.getBoundingClientRect().bottom<=document.querySelector("#shortExpansion").getBoundingClientRect().bottom+1));
      if([320,1366].includes(width))await shot(page,"nearby-"+width);
    }
    await click(add);
    assert.deepEqual(await settings(),initial);
    assert.equal((await listed())[0],first);
    assert.equal(await q("#shortExpand").isVisible(),false);
    assert.equal(await q("#shortExpansion [data-add-area]").count(),0);
    await click("#shortWhy");
    assert.match(await q("#shortAudit").innerText(),/新增岗位按编号去重/);
    await click("#shortWhy");
    await q("#shortDetails").getByRole("button",{name:"本轮略过",exact:true}).click();
    assert.ok(!(await listed()).includes(first));
    await click("#shortRevert");
    assert.deepEqual(await listed(),baseline);
    assert.deepEqual(await settings(),initial);
    await click("#shortExpand");await click(add);
    assert.ok(!(await listed()).includes(first));
    await click("#shortUndo");
    assert.equal((await listed())[0],first);
    await click("#shortClose");await click("#shortOpen");
    assert.equal(await q("#shortRevert").isVisible(),true);
    await click("#shortRevert");await click("#shortExpand");
    await click('button[data-add-area="all"]');
    assert.deepEqual(await settings(),initial);
    await click("#shortRevert");
    assert.deepEqual(await listed(),baseline);
    assert.equal(await page.evaluate(()=>localStorage.length),0);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({nearbyWidths:widths.length,newPython:choice.added.length,skipRestore:true,network:false,writes:0}));
  }finally{await ctx.close();}
}
async function verifyExperience(browser){
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  try{
    const page=await context.newPage(),errors=[];
    page.setDefaultTimeout(5000);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
    await page.goto(url);
    const q=sel=>page.locator(sel),cards=q("#list .card"),initial=await cards.count();
    const data=JSON.parse(await q("#feed").textContent());
    const extra=data.jobs.filter(j=>j.kind==="experience"&&!j.paused&&!j.missing&&!j.changed&&!j.higher);
    if(!extra.length)return;
    const keys=new Set(extra.map(j=>j.key));
    const displayed=()=>cards.evaluateAll(nodes=>nodes.map(n=>n.dataset.job));
    assert.ok((await displayed()).every(key=>!keys.has(key)));
    for(const item of await q("#quickChanges button").all()){
      const name=await item.innerText();
      if(!name.includes("待看"))continue;
      const count=Number(await item.locator("strong").innerText());
      await item.click();
      assert.equal(await cards.count(),count);
      assert.ok((await displayed()).every(key=>!keys.has(key)));
      await q("#activeFilters .clearOne").first().click();
      assert.equal(await cards.count(),initial);
    }
    const tab=q("#kinds [data-kind=experience]");
    await tab.click();
    assert.deepEqual(new Set(await displayed()),keys);
    const first=(await displayed())[0];
    const credit=extra.filter(j=>j.levelEvidence.field==="internCredit");
    if(credit.length)assert.ok(credit.some(j=>j.key===first));
    for(const width of [1280,851,740,390,320]){
      await page.setViewportSize({width,height:800});
      assert.ok(await q("#kinds").evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    }
    const last=extra.at(-1);
    await page.goto(url+"#job="+encodeURIComponent(last.key));
    await page.waitForFunction(link=>document.querySelector("#detail a.primary")?.href===link,last.url);
    assert.equal(await tab.getAttribute("aria-pressed"),"true");
    assert.ok((await q("#detail").textContent()).includes(last.levelEvidence.quote));
    await q("#kinds button").first().click();
    assert.equal(await cards.count(),initial);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({experience:extra.length,internshipCredit:credit.length}));
  }finally{await context.close();}
}
async function verifyJobAreas(browser){
  const context=await browser.newContext({viewport:{width:1440,height:960}});
  const errors=[],outbound=[];
  try{
    const page=await context.newPage();
    page.setDefaultTimeout(6500);
    page.on("pageerror",e=>errors.push(e.message));
    await context.route(/^https?:/,r=>{outbound.push(r.request().url());return r.abort();});
    await page.goto(url);
    const el=id=>page.locator("#"+id);
    const jobs=JSON.parse(await el("feed").textContent()).jobs;
    const rows=jobs.filter(j=>!j.higher&&!j.limit&&!j.missing&&!j.paused&&!j.withdrawn&&!j.changed);
    if(!rows.some(j=>j.areaEvidence?.length))return; // Older snapshots remain readable.
    const counts={};
    for(const key of ["backend","full","ai","data"]){
      const relevant=j=>j.areaEvidence?.find(row=>row.area===key);
      const group=rows.filter(j=>j.areas.includes(key)||relevant(j));
      const duties=group.filter(j=>relevant(j)?.kind==="work");
      counts[key]=[group.length,duties.length];
      await el("area").selectOption(key);
      assert.equal(await el("list").locator(".card").count(),group.length);
      const option=group.find(j=>relevant(j)?.kind==="option");
      if(option){
        await el("search").fill(String(option.id));
        assert.equal(await el("list").locator(".card").count(),1);
        const panel=el("detail").locator(".jobAreas");
        assert.ok(await panel.evaluate(node=>node.open));
        assert.ok((await panel.innerText()).includes(relevant(option).quote));
        assert.match(await panel.innerText(),/分组待招聘方确认/);
        assert.match(await el("list").innerText(),/可选方向/);
        if(key==="backend")await shot(page,"area-option");
        await el("area").selectOption("work:"+key);
        assert.equal(await el("list").locator(".card").count(),0);
        await el("search").fill("");
      }else await el("area").selectOption("work:"+key);
      assert.equal(await el("list").locator(".card").count(),duties.length);
      if(duties.length){
        assert.match(await el("list").innerText(),/职责原文/);
        assert.match(await el("detail").locator(".areaProof").first().innerText(),/职责原文/);
      }
    }
    await el("area").selectOption("work:backend");
    const proof=el("detail").locator(".jobAreas");
    assert.ok((await proof.innerText()).includes("后端"));
    await shot(page,"area-work");
    for(const width of [1180,1021,960,851,768,641,390,320]){
      await page.setViewportSize({width,height:width>850?960:844});
      await layout(page,width);
      if(width<=390){
        await proof.scrollIntoViewIfNeeded();
        if(width===390)await shot(page,"area-mobile");
      }
    }
    await el("activeFilters").locator(".clearOne").first().click();
    assert.equal(await el("area").inputValue(),"");
    assert.deepEqual(errors,[]);
    assert.deepEqual(outbound,[]);
    console.log(JSON.stringify({areasAllAndWork:counts}));
  }finally{await context.close();}
}
async function verifyJobComparison(browser){
  const context=await browser.newContext({viewport:{width:1440,height:960}});
  const errors=[],outbound=[];
  try{
    const page=await context.newPage();
    page.setDefaultTimeout(6500);
    page.on("pageerror",e=>errors.push(e.message));
    await context.route(/^https?:/,r=>{outbound.push(r.request().url());return r.abort();});
    await page.goto(url);
    const el=id=>page.locator("#"+id);
    const jobs=JSON.parse(await el("feed").textContent()).jobs.filter(j=>!j.higher&&!j.limit&&!j.missing&&!j.paused&&!j.changed);
    const take=(id,fallback)=>jobs.find(j=>String(j.id)===id)||jobs.find(fallback);
    const one=take("8417735",j=>j.degree&&j.dateQuote)||jobs[0];
    const two=take("8257205",j=>j!==one&&j.company!==one.company);
    const three=take("3fba1c39-c5cb-47d7-9ad2-1cec4d7e9d0c",j=>j!==one&&j!==two&&String(j.id).length>12);
    assert.equal(new Set([one,two,three]).size,3);
    const pin=el("detail").locator(".comparePin"),head=el("compareSheet").locator(".cmpHeading");
    const pick=async job=>{
      await el("compareSource").selectOption("all");
      await el("compareSearch").fill(String(job.id));
      const listed=el("compareList").locator(".compareCandidate");
      assert.equal(await listed.count(),1);
      await listed.click();
    };
    const check=async width=>{
      await page.setViewportSize({width,height:width>850?960:844});
      const expected=width>720?3:2;
      await page.waitForFunction(n=>document.querySelectorAll("#compareSheet .cmpHeading").length===n,expected);
      await layout(page,width);
      await checkPanel();
    };
    async function checkPanel(){
      const problems=await page.evaluate(()=>{
        const panel=document.getElementById("comparePanel"),r=panel.getBoundingClientRect();
        const sheet=document.getElementById("compareSheet"),head=sheet.querySelector("thead");
        const problems=[panel,...panel.querySelectorAll("#compareList, #compareSheet, .compareTable, .compareCandidate, .compareFind, .cmpHeading, td")]
          .filter(e=>e.scrollWidth>e.clientWidth+1&&e.clientWidth>0).map(e=>[e.className||e.id,e.scrollWidth-e.clientWidth]);
        if(r.top<0||r.bottom>innerHeight+1||r.left<0||r.right>innerWidth+1)problems.push(["panel",r.toJSON()]);
        if(!sheet.hidden&&head&&sheet.clientHeight-head.clientHeight<110)problems.push(["too little content",sheet.clientHeight]);
        return problems;
      });
      assert.deepEqual(problems,[],"comparison overflow at "+page.viewportSize().width+" "+JSON.stringify(problems));
    }
    await el("compareOpen").click();
    await checkPanel();
    await shot(page,"compare-pick");
    await el("compareNext").click();
    assert.match(await el("comparePage").textContent(),/2 \//);
    await el("comparePrior").click();
    await page.setViewportSize({width:568,height:320});
    await checkPanel();
    await el("compareNext").click();
    assert.ok(await el("compareSearch").evaluate(node=>node.getBoundingClientRect().bottom<innerHeight));
    await page.setViewportSize({width:1440,height:960});
    await page.keyboard.press("Escape");
    assert.equal(await el("comparePanel").isVisible(),false);
    await el("search").fill(String(one.id));
    const before=await page.evaluate(()=>localStorage.getItem("careerforge:v1"));
    await pin.click();
    assert.equal(await pin.getAttribute("aria-pressed"),"true");
    await el("detail").locator(".compareQuick").click();
    await pick(two);
    assert.equal(await head.count(),2);
    await shot(page,"compare-two");
    await el("comparePick").click();
    await el("compareSource").selectOption("all");
    for(const width of [390,320,720,850,1440]){
      await page.setViewportSize({width,height:width>850?960:844});
      await checkPanel();
      if(width===390)await shot(page,"compare-pick-mobile");
    }
    await pick(three);
    await check(1440);
    assert.deepEqual(await head.locator(".cmpTitle").allTextContents(),[one.title,two.title,three.title]);
    await shot(page,"compare-desktop");
    const rows=el("compareSheet").locator("tbody tr"),total=await rows.count();
    await el("compareDiff").check();
    assert.ok(await rows.count()<total&&await rows.count()>0);
    await el("compareDiff").uncheck();
    const proof=el("compareSheet").locator(".cmpProof").first();
    await proof.locator("summary").click();
    assert.ok(await proof.locator("blockquote").first().isVisible());
    await shot(page,"compare-proof");
    for(const width of [1200,1081,1024,940,850,768,721,720,620,390,360,320]){
      await check(width);
      if(width===390)await shot(page,"compare-mobile");
    }
    const pairs=el("comparePairs").locator("button");
    assert.equal(await pairs.count(),3);
    await pairs.last().click();
    assert.deepEqual(await head.locator(".cmpTitle").allTextContents(),[two.title,three.title]);
    await el("compareSheet").evaluate(node=>{node.scrollTop=node.scrollHeight;});
    assert.ok(await head.first().evaluate(node=>node.getBoundingClientRect().top>=0));
    await shot(page,"compare-small");
    await page.setViewportSize({width:640,height:360});
    await checkPanel();
    await el("compareSheet").locator("tbody tr").last().scrollIntoViewIfNeeded();
    assert.ok(await el("compareSheet").locator("tbody tr").last().evaluate(node=>node.getBoundingClientRect().top<innerHeight));
    await check(320);
    assert.equal(await page.evaluate(()=>localStorage.getItem("careerforge:v1")),before);
    await head.last().locator(".cmpTitle").click();
    assert.equal(await el("comparePanel").isVisible(),false);
    assert.ok((await el("detail").locator(".place").innerText()).includes("#"+three.id));
    assert.ok(await el("detail").evaluate(node=>node.getBoundingClientRect().top<innerHeight));
    await el("compareOpen").click();
    await head.first().locator(".cmpRemove").click();
    assert.equal(await el("compareCount").textContent(),"2");
    await page.reload();
    assert.equal(await el("compareCount").isVisible(),false);
    await el("compareOpen").click();
    await el("compareSource").selectOption("recent");
    assert.equal(await el("compareList").locator(".compareCandidate").count(),1);
    await el("compareList").locator(".compareCandidate").click();
    await el("compareClear").click();
    assert.equal(await el("compareCount").isVisible(),false);
    assert.deepEqual(errors,[]);
    assert.deepEqual(outbound,[]);
    console.log(JSON.stringify({compareConditions:total,compareWidths:13,shortComparisonWindows:2,offlineComparison:true}));
  }finally{await context.close();}
}
async function verifyBoardFields(browser){
  const raw=readFileSync(new URL(url),"utf8").match(/<script[^>]*id="feed"[^>]*>([\s\S]*?)<\/script>/)[1];
  const rows=JSON.parse(raw).jobs.filter(j=>!j.higher&&!j.limit&&!j.missing&&!j.paused&&!j.changed);
  const hourly=rows.find(j=>j.boardPay?.some(r=>r.unit==="hour")&&!j.pay?.length);
  const discrepancy=rows.find(j=>j.boardPay?.length&&j.pay?.some(p=>p.issue));
  const office=rows.find(j=>j.workplace?.mode==="conflict"&&j.workplace.evidence.some(r=>r.source==="field"));
  if(!hourly&&!discrepancy&&!office)return; // An older, still supported snapshot.
  const context=await browser.newContext({viewport:{width:1280,height:940}});
  const errors=[],outbound=[];
  try{
    const page=await context.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror",e=>errors.push(e.message));
    await context.route(/^https?:/,r=>{outbound.push(r.request().url());return r.abort();});
    await page.goto(url);
    const el=id=>page.locator("#"+id);
    const open=async(job,mode="")=>{
      await el("search").fill(String(job.id));
      await el("payMode").selectOption(mode);
      assert.equal(await el("list").locator(".card").count(),1);
      const panel=el("detail").locator(".jobTerms");
      await panel.locator("summary").click();
      return panel.innerText();
    };
    await el("filtersToggle").click();
    if(hourly){
      const text=await open(hourly,"hour");
      assert.match(text,/薪资字段/);
      assert.match(text,/小时/);
      assert.ok(text.includes(hourly.boardPay.find(r=>r.unit==="hour").interval));
      await shot(page,"salary-field");
    }
    if(office){
      const text=await open(office);
      assert.match(text,/招聘板办公方式/);
      assert.match(text,/不同说法/);
    }
    if(discrepancy){
      const text=await open(discrepancy,"review");
      assert.match(text,/两处薪资待核/);
      assert.ok(text.includes(discrepancy.pay.find(p=>p.issue).quote));
      assert.ok(text.includes(discrepancy.boardPay[0].interval));
      for(const width of [390,320]){
        await page.setViewportSize({width,height:844});
        await el("detail").locator(".jobTerms").scrollIntoViewIfNeeded();
        await layout(page,width);
        if(width===390)await shot(page,"salary-discrepancy-mobile");
      }
    }
    console.log(JSON.stringify({boardHourly:!!hourly,boardDiscrepancy:!!discrepancy,boardOffice:!!office}));
    assert.deepEqual(errors,[]);
    assert.deepEqual(outbound,[]);
  }finally{await context.close();}
}
async function verifyEducation(browser){
  const context=await browser.newContext({viewport:{width:1280,height:940}});
  const outbound=[],failures=[];
  try{
    const page=await context.newPage();
    page.setDefaultTimeout(6500);
    page.on("pageerror",e=>failures.push(e.message));
    await context.route(/^https?:/,r=>{outbound.push(r.request().url());return r.abort();});
    await page.goto(url);
    const el=id=>page.locator("#"+id);
    const jobs=JSON.parse(await el("feed").textContent()).jobs;
    const active=jobs.filter(j=>!j.higher&&!j.limit&&!j.missing&&!j.paused&&!j.changed);
    const undergrad=active.filter(j=>j.degree?.status==="bachelor");
    const combined=undergrad.find(j=>j.degree.evidence.some(p=>p.kind==="preferred"));
    const advanced=jobs.find(j=>j.higher&&j.degree?.evidence.some(p=>p.kind==="required"));
    const differing=active.find(j=>j.conditions?.some(r=>r.issue==="different"));
    const cards=el("list").locator(".card");
    await el("filtersToggle").click();
    await el("conditionMode").selectOption("bachelor");
    assert.ok(undergrad.length>0);
    assert.equal(await cards.count(),undergrad.length);
    if(combined){
      await el("search").fill(String(combined.id));
      const proof=el("detail").locator(".studyProof:not(.scheduleProof)");
      assert.equal(await proof.getAttribute("open"),"");
      const quotes=await proof.locator("blockquote").allTextContents();
      assert.ok(combined.degree.evidence.every(row=>quotes.includes(row.quote)));
      await proof.scrollIntoViewIfNeeded();
      await shot(page,"degree");
    }
    await el("conditionMode").selectOption("");
    if(advanced){
      await el("search").fill(String(advanced.id));
      assert.equal(await cards.count(),0);
      await el("more").check();
      assert.equal(await cards.count(),1);
      assert.ok((await el("detail").innerText()).includes(advanced.degree.evidence.find(r=>r.kind==="required").quote));
      await el("more").uncheck();
    }
    if(differing){
      await el("search").fill(String(differing.id));
      await el("conditionMode").selectOption("scheduleReview");
      assert.equal(await cards.count(),1);
      const proof=el("detail").locator(".scheduleProof");
      assert.equal(await proof.getAttribute("open"),"");
      assert.ok(await proof.locator("blockquote").count()>=2);
      for(const width of [390,320]){
        await page.setViewportSize({width,height:844});
        await proof.scrollIntoViewIfNeeded();
        await layout(page,width);
        if(width===390)await shot(page,"schedule-mobile");
      }
    }
    assert.deepEqual(failures,[]);
    assert.deepEqual(outbound,[]);
    console.log(JSON.stringify({bachelor:undergrad.length,preference:!!combined,advanced:!!advanced,twoDates:!!differing}));
  }finally{await context.close();}
}
async function verifyLiveDeadline(browser){
  const context=await browser.newContext({timezoneId:"America/Los_Angeles",viewport:{width:1100,height:900}});
  const failures=[],outbound=[],loads=[];
  try{
    const page=await context.newPage(),el=id=>page.locator("#"+id);
    page.setDefaultTimeout(6500);
    page.on("pageerror",e=>failures.push(e.message));
    await context.route(/^https?:/,r=>{outbound.push(r.request().url());return r.abort();});
    const raw=readFileSync(new URL(url),"utf8").match(/<script[^>]*id="feed"[^>]*>([\s\S]*?)<\/script>/)[1];
    const active=JSON.parse(raw).jobs.filter(j=>!j.limit&&!j.missing&&!j.higher&&!j.changed);
    const deadline=active.find(j=>j.deadline?.kind==="time");
    const other=active.find(j=>!j.deadline&&j.company!==deadline.company);
    await page.clock.install({time:new Date(Date.parse(deadline.deadline.when)-55000)});
    await page.goto(url+"#job="+other.key);
    page.on("load",()=>loads.push("reload"));
    const pin=el("detail").locator(".comparePin");
    await pin.click();
    await el("search").fill(deadline.company);
    await el("filtersToggle").click();
    await el("closingMode").selectOption("soon");
    const card=el("list").locator('[data-job="'+deadline.key+'"]');
    await card.click();
    await pin.click();
    const closing=el("detail").locator(".closingProof");
    await closing.locator("summary").click();
    const note=el("detail").locator("textarea");
    await note.fill("Synthetic note crossing the deadline");
    const handle=await note.elementHandle();
    const before=await page.evaluate(()=>localStorage.getItem("careerforge:v1"));
    await el("compareOpen").click();
    const proof=el("compareSheet").locator('details[data-proof="申请截止/1"]');
    await proof.locator("summary").click();
    assert.ok(await proof.evaluate(node=>node.open));
    await page.clock.fastForward(75000);
    assert.match(await el("compareSheet").innerText(),/已过原文时间/);
    assert.ok(await proof.evaluate(node=>node.open));
    await el("compareClose").click();
    assert.equal(await card.count(),0);
    assert.equal(await el("compareCount").textContent(),"2");
    assert.ok(await closing.evaluate(node=>node.open));
    assert.match(await closing.locator("summary").innerText(),/日期已过/);
    assert.ok(await el("detail").locator(".clockNotice").isVisible());
    assert.equal(await pin.getAttribute("aria-pressed"),"true");
    assert.equal(await handle.evaluate(input=>input.isConnected),true);
    assert.equal(await note.inputValue(),"Synthetic note crossing the deadline");
    assert.equal(await page.evaluate(()=>localStorage.getItem("careerforge:v1")),before);
    if(await el("focusJob").isVisible())assert.ok(!(await el("focusRole").textContent()).includes(deadline.title));
    await el("detail").locator(".clockNotice button").click();
    assert.equal(await el("detail").locator(".clockNotice").count(),0);
    await el("closingMode").selectOption("elapsed");
    assert.equal(await card.count(),1);
    await card.click();
    assert.equal(await note.inputValue(),"Synthetic note crossing the deadline");
    assert.deepEqual(loads,[]);assert.deepEqual(failures,[]);assert.deepEqual(outbound,[]);
    console.log(JSON.stringify({liveDeadline:true,retainedEditor:true,retainedComparison:true}));
  }finally{await context.close();}
}

async function verifySnapshotClock(browser){
  const context=await browser.newContext({timezoneId:"America/Los_Angeles",viewport:{width:390,height:844}});
  const failures=[],outbound=[];
  try{
    const page=await context.newPage();
    page.setDefaultTimeout(6500);
    page.on("pageerror",e=>failures.push(e.message));
    await context.route(/^https?:/,r=>{outbound.push(r.request().url());return r.abort();});
    const raw=readFileSync(new URL(url),"utf8").match(/<script[^>]*id="feed"[^>]*>([\s\S]*?)<\/script>/)[1];
    const latest=JSON.parse(raw).reports[0];
    const end=new Date(latest.end);
    await page.clock.install({time:end});
    await page.goto(url);
    const loads=[];
    page.on("load",()=>loads.push("reload"));
    const el=id=>page.locator("#"+id);
    assert.equal(await el("snapshotHint").isVisible(),false);
    await el("personal").click();
    await el("pskills").fill("Unsaved test draft");
    if(latest.trigger==="manual"&&await page.evaluate(()=>new Date().getHours()<8)){
      await page.clock.fastForward(await page.evaluate(()=>new Date().setHours(8,2,0,0)-Date.now()));
      assert.match(await el("snapshotHint").textContent(),/早于 08:00/);
    }
    await page.clock.fastForward(48*3600*1000);
    assert.match(await el("snapshotHint").textContent(),/尚未载入今天/);
    assert.doesNotMatch(await el("day").textContent(),/今天/);
    assert.equal(await el("pskills").inputValue(),"Unsaved test draft");
    assert.deepEqual(loads,[]);
    assert.deepEqual(failures,[]);
    assert.deepEqual(outbound,[]);
  }finally{await context.close();}
}
async function verifyTransfer(browser){
  const context=await browser.newContext({viewport:{width:1080,height:900},acceptDownloads:true});
  try{
    const page=await context.newPage(),outbound=[],failures=[];
    page.setDefaultTimeout(6000);
    page.on("pageerror",e=>failures.push(e.message));
    page.on("dialog",dialog=>dialog.accept());
    await context.route(/^https?:/,r=>{outbound.push(r.request().url());return r.abort();});
    await page.goto(url);
    const el=id=>page.locator("#"+id);
    const file=(name,data)=>({name,mimeType:"application/json",buffer:Buffer.from(JSON.stringify(data))});
    const local=()=>page.evaluate(()=>JSON.parse(localStorage.getItem("careerforge:v1")));
    const download=async id=>{
      const event=page.waitForEvent("download");
      await el(id).click();
      const transfer=await event,parts=[];
      for await(const part of await transfer.createReadStream())parts.push(part);
      return JSON.parse(Buffer.concat(parts).toString());
    };
    await el("detail").getByRole("button",{name:"标记已投",exact:true}).click();
    await el("detail").locator("textarea").first().fill("local note");
    const saved=await local(),key=Object.keys(saved.records)[0],incoming=structuredClone(saved);
    incoming.records[key]={status:"saved",date:"",resume:"Example",note:"<em>draft</em>"};
    incoming.records["oldboard:77"]={status:"later",date:"",resume:"",note:"historical"};
    await el("settings").click();
    assert.deepEqual(await download("export"),saved);
    const profile=await page.evaluate(()=>Portfolio.empty());
    const raw=pdf();
    profile.files=[{name:"sample.pdf",label:"Example",size:raw.length,data:raw.toString("base64")}];
    profile.primary="Example";profile.name="Not shown in summary";
    const sources=[file("history.json",incoming),file("portfolio.json",profile)];
    await el("backupFiles").setInputFiles(sources);
    await el("auditSummary").getByText(/结构检查通过/).waitFor();
    assert.doesNotMatch(await el("auditSummary").innerText(),/Not shown/);
    await shot(page,"backup");
    await el("restore").setInputFiles(sources[0]);
    await el("restoreReview").waitFor();
    await el("conflictList").locator("summary").click();
    assert.equal(await el("conflictList").locator("em").count(),0);
    assert.match(await el("conflictList").innerText(),/<em>draft/);
    assert.deepEqual(await local(),saved);
    const defaultCopy=await download("downloadRestore");
    assert.deepEqual(defaultCopy.records[key],saved.records[key]);
    await el("conflictList").locator('input[type="checkbox"]').check();
    await el("conflicts").scrollIntoViewIfNeeded();
    await shot(page,"merge-review");
    await page.setViewportSize({width:320,height:844});
    await el("conflicts").scrollIntoViewIfNeeded();
    assert.ok(await el("backup").evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    await shot(page,"merge-mobile");
    const merged=await download("downloadRestore");
    assert.equal(merged.records[key].status,"saved");
    assert.deepEqual(await local(),saved);
    await el("applyRestore").click();
    assert.deepEqual(await local(),merged);
    await el("undoRestore").click();
    assert.deepEqual(await local(),saved);
    await el("toProfileBackup").click();
    await el("pTransfer").waitFor();
    await el("profileBackup").setInputFiles(sources[1]);
    await el("pBasic").waitFor();
    await el("saveProfile").click();
    await el("profile").waitFor({state:"hidden"});
    await page.reload();
    await el("settings").click();
    await el("toProfileBackup").click();
    assert.deepEqual(await download("exportProfile"),profile);
    assert.deepEqual(await local(),saved);
    assert.deepEqual(failures,[]);
    assert.deepEqual(outbound,[]);
  }finally{await context.close();}
}

async function verifyBoardRecords(browser){
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  try{
    const page=await context.newPage(),outbound=[],failures=[];
    page.setDefaultTimeout(6000);
    page.on("pageerror",e=>failures.push(e.message));
    await context.route(/^https?:/,r=>{outbound.push(r.request().url());return r.abort();});
    await page.goto(url);
    const el=id=>page.locator("#"+id),detail=el("detail");
    await el("filtersToggle").click();
    await el("conditionMode").selectOption("applicationLimit");
    assert.ok(await el("list").locator(".card").count()>0);
    await detail.locator(".submissionProof summary").click();
    assert.match(await detail.locator(".submissionProof").innerText(),/application/i);
    await shot(page,"application-rules");
    await el("resetConditions").click();
    await el("filtersToggle").click();
    const pair=await page.evaluate(()=>{
      const jobs=JSON.parse(document.getElementById("feed").textContent).jobs;
      const visible=Forge.filter(jobs,Forge.blank(),{tab:"new",order:"fit",search:""});
      const first=visible.find(j=>visible.some(item=>item.board===j.board&&item.id!==j.id));
      return visible.filter(j=>j.board===first.board).slice(0,2);
    });
    const [a,b]=pair;
    await el("search").fill(String(a.id));
    await detail.getByRole("button",{name:"标记已投",exact:true}).click();
    await detail.locator("textarea").first().fill("private sample for one application");
    await el("nav").getByRole("button",{name:/发现/}).click();
    await el("search").fill(String(b.id));
    assert.equal(await detail.locator("a.primary").getAttribute("href"),b.url);
    const proof=detail.locator(".submissionProof");
    await proof.locator("summary").click();
    assert.match(await proof.innerText(),/已投 1/);
    assert.ok(!(await proof.innerText()).includes("private sample"));
    await page.setViewportSize({width:320,height:844});
    await proof.scrollIntoViewIfNeeded();
    await layout(page,320);
    await shot(page,"application-history");
    await proof.locator("button.otherPosting").first().click();
    assert.equal(await detail.locator("a.primary").getAttribute("href"),a.url);
    assert.equal(await detail.locator("textarea").first().inputValue(),"private sample for one application");
    const records=await page.evaluate(()=>JSON.parse(localStorage.getItem("careerforge:v1")).records);
    assert.deepEqual(Object.keys(records),[a.key]);
    assert.equal(records[a.key].status,"applied");
    assert.deepEqual(failures,[]);
    assert.deepEqual(outbound,[]);
  }finally{await context.close();}
}

async function verifyTimezones(browser){
  const results={};
  for(const [timeZone,expected] of [["America/Los_Angeles","2027-01-01 00:00"],
    ["America/New_York","2027-01-01 03:00"],["Asia/Shanghai","2027-01-01 16:00"]]){
    const session=await browser.newContext({timezoneId:timeZone});
    try{
      const page=await session.newPage(),outbound=[];
      await session.route(/^https?:/,r=>{outbound.push(r.request().url());return r.abort();});
      await page.goto(url);
      const dates=await page.evaluate(()=>{
        const now=Date.parse("2026-12-26T18:00:00Z");
        const clock=Forge.deadline({deadline:{kind:"time",when:"2027-01-01T03:00:00-05:00"}},now);
        const day=Forge.deadline({deadline:{kind:"date",when:"2027-01-04"}},now);
        const published=Forge.publication({source:"Ashby",published:"2026-12-24"},now);
        return [clock.day+clock.clock,day.day+day.clock,clock.zone,published.day,published.age];
      });
      assert.deepEqual(dates.slice(0,2),[expected,"2027-01-04"]);
      assert.deepEqual(dates.slice(3),["2026-12-24",timeZone==="Asia/Shanghai"?3:2]);
      assert.deepEqual(outbound,[]);
      results[timeZone]=dates.join(" / ");
    }finally{await session.close();}
  }
  console.log(JSON.stringify(results));
}
async function verifyPreparation(browser){
  const context=await browser.newContext({timezoneId:"America/Los_Angeles",viewport:{width:1260,height:840}});
  try{
    const page=await context.newPage(),errors=[];
    page.setDefaultTimeout(5000);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
    const q=s=>page.locator(s),b=name=>page.getByRole("button",{name,exact:true});
    await page.clock.install({time:new Date("2026-12-27T10:00:00Z")});
    await page.goto(url);
    const initial=await page.evaluate(()=>{
      const data=JSON.parse(document.getElementById("feed").textContent);
      const keys=["limit","pdf","transcript"].map(kind=>data.jobs.find(j=>
        Forge.inDiscovery(j,{})&&j.submission?.some(r=>r.kind===kind)).key);
      const state=Forge.blank();state.remember=false;
      for(const key of keys)state.records[key]={status:"saved",date:"",resume:"",note:""};
      const prior=keys[0].split(":")[0]+":987654321";
      state.records[prior]={status:"applied",date:"2026-12-26",resume:"private version",note:"private note"};
      localStorage.setItem("careerforge:v1",JSON.stringify(state));
      return {keys,state};
    });
    await page.reload();
    await q("#nav button").nth(1).click();
    await q("#prepCounts").click();
    assert.equal(await q(".prepTask").count(),3);
    for(const width of [1280,900,850,480,365,320]){
      await page.setViewportSize({width,height:860});
      assert.ok(await q("#prepQueue,.prepTask,.prepareDetail").evaluateAll(ns=>ns.every(n=>n.scrollWidth<=n.clientWidth+1)));
    }
    const select=async i=>{
      if(!await q("#prepQueue").evaluate(n=>n.open))await q("#prepCounts").click();
      await q('.prepTask[data-key="'+initial.keys[i]+'"]').click();
    };
    await select(0);
    await b("看申请原文").click();
    assert.equal(await q(".submissionProof").evaluate(n=>n.open),true);
    assert.equal(await q(".periodMark").innerText(),"期内");
    assert.doesNotMatch(await q("#detail").innerText(),/private note|private version/);
    await select(1);assert.match(await q(".prepareDetail").innerText(),/PDF/);
    await select(2);assert.match(await q(".prepareDetail").innerText(),/成绩单/);
    await b("核对简历版本").click();
    assert.ok(await q('input[list="versions"]').evaluate(n=>document.activeElement===n));
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem("careerforge:v1"))),initial.state);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({preflightWidths:6,localHistory:true,noAutomaticWrites:true}));
  }finally{await context.close();}
}
async function verifyNumbers(browser){
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  try{
    const page=await context.newPage(),errors=[];
    page.setDefaultTimeout(5000);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
    await page.goto(url);
    const q=sel=>page.locator(sel),open=()=>q("#numbersOpen").click();
    const count=()=>q("#list .card").count(),initial=await count();
    await open();
    assert.ok((await q(".numbersHero").innerText()).includes("发现 "+initial+" 个岗位"));
    const choices=await q(".numbersRow button").allTextContents();
    assert.ok(choices.length>=1);
    for(const width of [1280,860,620,480,390,320]){
      await page.setViewportSize({width,height:840});
      assert.ok(await q("#numbersPanel").evaluate(n=>n.scrollWidth<=n.clientWidth+1));
      if(width===390)await shot(page,"numbers-mobile");
    }
    await q("#numbersClose").click();
    for(const [index,text] of choices.entries()){
      await open();
      const action=q(".numbersRow button").nth(index),expected=Number(text.match(/\d+/)[0]);
      if(!expected){
        assert.ok(await action.isDisabled());await q("#numbersClose").click();continue;
      }
      await action.click();
      assert.equal(await count(),expected);
      await q("#activeFilters .clearOne").first().click();
      assert.equal(await count(),initial);
    }
    assert.deepEqual(await page.evaluate(()=>Object.keys(localStorage)),[]);
    assert.deepEqual(errors,[]);
  }finally{await context.close();}
}

async function verifyOverview(page){
  const el=id=>page.locator("#"+id);
  for(const width of [390,320]){
    await page.setViewportSize({width,height:844});
    await layout(page,width);
    if(width===390){
      const top=await el("list").locator(".card").first().boundingBox();
      assert.ok(top.y<700,"List is below the mobile fold");
      await shot(page,"overview-mobile");
    }
    await el("filtersToggle").click();
    await el("sponsor").check();
    await el("filtersToggle").click();
    assert.ok(await el("sponsor").isHidden());
    await el("activeFilters").getByRole("button",{name:"取消筛选 注明可担保"}).click();
    assert.ok(await el("activeFilters").isHidden());
    await el("reportToggle").click();
    await layout(page,width);
    await el("reportToggle").click();
    if(await el("focusJob").isVisible()){
      const name=await el("focusRole").innerText();
      await el("focusJob").click();
      assert.ok(name.includes(await el("detail").locator(".title").innerText()));
      assert.equal(await page.evaluate(()=>Object.keys(JSON.parse(localStorage.getItem("careerforge:v1")).records).length),0);
    }
    await page.evaluate(()=>window.scrollTo(0,0));
    await layout(page,width);
  }
  await page.setViewportSize({width:1440,height:960});
}
async function verifyConditions(page){
  const el=id=>page.locator("#"+id),cards=page.locator("#list .card");
  const initial=await cards.count();
  await el("order").selectOption("company");
  const names=await cards.locator(".company strong").allTextContents();
  const companies=new Set(names).size;
  assert.equal(new Set(names.slice(0,companies)).size,companies);
  assert.equal(names.length,initial);
  await el("filtersToggle").click();
  await el("workMode").selectOption("conflict");
  assert.ok(await cards.count()>0);
  const terms=el("detail").locator(".jobTerms");
  await terms.locator("summary").click();
  assert.match(await terms.innerText(),/请向招聘方确认/);
  assert.ok(await terms.locator("blockquote").count()>=2);
  await shot(page,"workplace");
  await el("resetConditions").click();
  await el("payMode").selectOption("hour");
  const hourly=await cards.count();
  assert.ok(hourly>0&&hourly<initial);
  await el("workMode").selectOption("hybrid");
  assert.ok(await cards.count()>0&&await cards.count()<=hourly);
  await terms.locator("summary").click();
  assert.match(await terms.innerText(),/小时/);
  for(const width of [1280,1121,960,851,768,580,390,320]){
    await page.setViewportSize({width,height:855});
    await layout(page,width);
    if(width===390){
      await el("filtersPanel").scrollIntoViewIfNeeded();
      await shot(page,"workplace-mobile");
    }
  }
  await page.setViewportSize({width:1440,height:960});
  await el("resetConditions").click();
  assert.equal(await cards.count(),initial);
  await el("conditionMode").selectOption("clearance");
  assert.match(await el("detail").innerText(),/security clearance/i);
  await el("resetConditions").click();
  await el("order").selectOption("closing");
  await el("closingMode").selectOption("ongoing");
  if(await cards.count()){
    await el("detail").locator(".closingProof summary").click();
    assert.match(await el("detail").locator(".closingProof").innerText(),/滚动接收/);
  }
  await el("resetConditions").click();
  const future=await page.evaluate(()=>JSON.parse(document.getElementById("feed").textContent).jobs
    .find(j=>j.deadline?.kind==="time"&&!j.limit&&!j.higher&&!j.missing));
  if(future){
    await el("search").fill(String(future.id));
    const deadline=el("detail").locator(".closingProof");
    await deadline.locator("summary").click();
    assert.ok((await deadline.innerText()).includes(future.deadline.when));
    assert.match(await deadline.innerText(),/本机 UTC/);
    await shot(page,"deadline");
    await el("search").fill("");
  }
  await el("filtersToggle").click();
  await el("order").selectOption("fit");
  return {companies,hourly};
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
    await verifyOverview(page);
    console.log(JSON.stringify(await verifyConditions(page)));
    await el("healthButton").click();
    assert.match(await el("healthSummary").innerText(),/已检查 \d+ \/ \d+ 个招聘板/);
    const intake=await page.evaluate(()=>{
      const {discovery,reports}=JSON.parse(document.getElementById("feed").textContent);
      return (discovery?.recent||[]).filter(probe=>probe.day===reports[0].day);
    });
    assert.equal(await el("healthRows").locator(".directoryCheck").count(),intake.length);
    for(const probe of intake)assert.ok((await el("healthRows").innerText()).includes(probe.slug));
    for(const [width,height] of [[320,576],[390,844],[612,390],[1440,960]]){
      await page.setViewportSize({width,height});
      const fits=await page.evaluate(()=>{
        const panel=document.getElementById("healthPanel"),rows=document.getElementById("healthRows");
        panel.scrollTop=panel.scrollHeight;
        const close=document.getElementById("closeHealth").getBoundingClientRect();
        const foot=document.getElementById("healthFoot").getBoundingClientRect(),rect=panel.getBoundingClientRect();
        const visible=close.top>=rect.top&&close.bottom<=rect.bottom&&foot.bottom<=rect.bottom+1;
        panel.scrollTop=0;
        return visible&&panel.scrollWidth<=panel.clientWidth+1&&rows.scrollHeight<=rows.clientHeight+1;
      });
      assert.ok(fits,"health dialog at "+width);
    }
    await el("closeHealth").click();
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
    await page.setViewportSize({width:1300,height:950});
    const versions=await verifyResumeWorkflow(page);
    await verifyBoardRecords(browser);
    await verifyTransfer(browser);
    await verifyPostingDays(browser);
    await verifyLocalLinks(browser);
    await verifyHandoff(browser);
    await verifyJobAreas(browser);
    await verifyExperience(browser);
    await verifyShortlist(browser);
    await verifyNearbyDirections(browser);
    await verifyJobComparison(browser);
    await verifyBoardFields(browser);
    await verifyEducation(browser);
    await verifySnapshotClock(browser);
    await verifyDeepDive(browser);
    await verifySyncPractice(browser);
    await verifyJobPractice(browser);
    await verifyNumbers(browser);
    await verifyPreparation(browser);
    await verifyLiveDeadline(browser);
    await verifyTimezones(browser);
    assert.deepEqual(failures,[]);
    assert.deepEqual(outbound,[]);
    console.log(JSON.stringify({browser:browser.version(),initial,positive,matches,versions,failures,outbound}));
  }finally{
    await browser.close();
  }
}
run().catch(err=>{console.error(err);process.exitCode=1;});
