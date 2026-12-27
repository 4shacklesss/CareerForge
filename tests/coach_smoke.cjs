"use strict";
const {chromium}=require("playwright-core");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");

(async()=>{
  const url=process.argv[2],channel=process.env.FORGE_BROWSER||"chrome";
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/$/);
  const browser=await chromium.launch({channel,headless:true});
  try{
    const errors=[],calls=[];
    async function fresh(){
      const ctx=await browser.newContext({viewport:{width:1300,height:850}});
      const p=await ctx.newPage();
      p.setDefaultTimeout(7000);
      p.on("pageerror",e=>errors.push(e.message));
      await ctx.route(/^https?:/,r=>{
        const req=r.request();
        if(!req.url().startsWith(url)){errors.push(req.url());return r.abort();}
        if(req.url()===url+"turn")calls.push(req.postDataJSON());
        return r.continue();
      });
      return p;
    }
    const p=await fresh(),q=s=>p.locator(s),click=s=>q(s).click();
    async function layout(){
      for(const width of [320,390,768,1024,1440]){
        await p.setViewportSize({width,height:900});
        const overflow=await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);
        assert.equal(overflow,false,"page overflowing at "+width);
      }
    }
    const state=()=>p.evaluate(()=>JSON.parse(localStorage.getItem(CoachCore.key)));
    const wb=pathToFileURL(path.resolve(__dirname,"..","CareerForge.html")).href;
    await p.goto(wb);
    const sample=await p.evaluate(()=>{
      const {jobs,syncs,reports}=JSON.parse(document.getElementById("feed").textContent);
      return jobs.find(j=>!j.limit&&!j.higher&&ProjectInterview.directions(j,syncs[j.board],reports[0]?.drops?.[j.board])
        .some(r=>r.area==="backend"&&r.kind==="work"));
    });
    await p.goto(wb+"#job="+sample.key);
    await click(".practiceOffer button");await click("#practice-backend");
    const target=new URL(await q("#coachLink").getAttribute("href"));
    assert.equal(target.origin,"http://127.0.0.1:18427");
    const params=new URLSearchParams(target.hash.slice(1));
    assert.deepEqual([...params.keys()],["job","area"]);
    assert.equal(params.get("job"),sample.key);assert.equal(params.get("area"),"backend");
    await p.goto(url+target.hash);
    await q("#duty").waitFor();assert.ok((await q("#duty").textContent()).includes(sample.areaEvidence.find(r=>r.area==="backend").quote));
    assert.equal(p.url(),url);
    assert.equal(await state(),null);
    for(const [width,height] of [[1280,720],[1366,768],[1440,900]]){
      await p.setViewportSize({width,height});
      const box=await q("#begin").boundingBox();
      assert.ok(box.y+box.height<=height,"start action below viewport");
    }
    await click("#regionInfo");
    await q("#related").selectOption({index:1});
    await q("#options summary").click();
    await q("#claim").fill("I reject incomplete pages.");
    await q("#angle").selectOption("failure");
    assert.match(await q("#secondPreview").innerText(),/smart.download/);
    await layout();
    await q("#level").selectOption("1");await click("#begin");await q(".teach").waitFor();
    assert.equal(calls[0].action,"teach");assert.ok(calls[0].job.length);
    assert.equal(calls[0].angle,"failure");
    assert.equal(calls[0].claim,"I reject incomplete pages.");
    assert.equal(calls[0].related.path,"forge/feeds.py");
    await click(".teach .ref");
    assert.equal(await q("#evidence").getAttribute("data-source"),"B");
    await click("#send");await q(".turn.open").waitFor();
    await q("#draft").fill("Initial statement <svg onload=x>");
    await click("#scratch summary");await q("#thought").fill("Because of a transaction");await q("#did").fill("Checked response");
    const beforeKeep=calls.length;
    await click("#keep");assert.equal(calls.length,beforeKeep);
    assert.equal((await state()).sessions[0].turns.at(-1).did,"Checked response");
    await click("#send");await q(".turn.follow").waitFor();
    assert.equal(calls.at(-1).history.at(-1).role,"student");
    assert.match(calls.at(-1).history.at(-1).text,/Checked response/);
    assert.equal(await q(".turn img, .turn svg").count(),0);
    await click("#try");await q("#prediction").selectOption("withdrawn");await click("#run");await q(".turn.lab").waitFor();
    assert.match(await q(".turn.lab").innerText(),/与预测不同/);
    await q("#labMode").selectOption("batch");
    await q("#batchGuess").selectOption("0");await click("#run");
    await q(".turn.lab").nth(1).waitFor();
    assert.match(await q(".turn.lab").last().innerText(),/实测　2 行.*与预测不同/);
    await q("#batch").selectOption("guard");await q("#batchGuess").selectOption("0");await click("#run");
    await q(".turn.lab").nth(2).waitFor();
    assert.match(await q(".turn.lab").last().innerText(),/已回滚/);
    const n=calls.length;
    await click("#why");await q(".turn.check").waitFor();
    await q(".turn.check .ref").click();
    assert.ok(await q("#evidence .active").evaluate(e=>{
      const r=e.getBoundingClientRect(),box=e.parentNode.getBoundingClientRect();
      return r.top>=box.top&&r.bottom<=box.bottom;
    }));
    await click("#other");
    assert.equal(calls.length,n);
    await q(".turn.scenario").waitFor();
    assert.equal(await q("#original").isVisible(),false);
    assert.equal(await q("#basis").isVisible(),false);
    await click("details.earlier>summary");
    await p.waitForFunction(()=>JSON.parse(localStorage.getItem(CoachCore.key)).sessions[0].turns.at(-1).kind==="read");
    await q("#draft").fill("New scenario answer");await click("#send");
    await q("#dialogue>.turn.follow").waitFor();
    assert.equal(calls.at(-1).scenario,true);
    assert.equal(calls.at(-1).related,null);assert.equal(calls.at(-1).job,"");
    assert.equal(calls.at(-1).claim,"");assert.equal(calls.at(-1).path,"");
    assert.ok(!JSON.stringify(calls.at(-1).history).includes("Checked response"));
    assert.match(await q("#dialogue>.student").innerText(),/已看帮助/);
    await click("#reviewForm>summary");
    await q("#cause").fill("atomicity");await q("#fix").fill("check completeness");await q("#proof").fill("short page");
    await q("#confirmed").check();await q("#draft").fill("Unsent draft");
    await p.reload();await q("#practice").waitFor();
    assert.equal(await q("#inspectOther").isVisible(),true);
    assert.equal(await q("#draft").inputValue(),"Unsent draft");
    assert.equal(await q("#confirmed").isChecked(),true);
    assert.equal((await state()).sessions[0].turns.find(t=>t.kind==="student").thought,"Because of a transaction");
    await layout();
    await q("#proof").fill("new evidence");assert.equal(await q("#confirmed").isChecked(),false);
    await q("#confirmed").check();await click("#pin");
    assert.match(await q("#findings").innerText(),/Checked response/);
    await q("#original").selectOption({index:1});
    await q("#cause").fill("no listing");await q("#proof").fill("control B");await q("#fix").fill("verify counts");
    await q("#confirmed").check();await click("#pin");
    assert.equal(await q(".finding").count(),2);
    assert.match(await q(".finding").last().innerText(),/实测/);
    await click("#finish");
    const file={name:"demo.py",mimeType:"text/plain",buffer:Buffer.from("def f(i):\n    return cache[i]\n")};
    await q("#files").setInputFiles(file);
    await p.waitForFunction(()=>document.getElementById("fileLabel").textContent==="demo.py");
    await q("#level").selectOption("5");await q("#role").selectOption("");await click("#begin");
    await q(".turn.open").waitFor();
    assert.equal(calls.at(-1).snippet,file.buffer.toString());
    await q("#draft").fill("Fail this turn");await click("#send");await q("#problem").waitFor();
    assert.match(await q("#problem").innerText(),/原话已保留/);
    await q("#draft").fill("My correction");await click("#send");await q(".turn.follow").waitFor();
    await click("#try");
    await q("#cacheGuess").selectOption("blue");await click("#run");await q(".turn.lab").waitFor();
    assert.match(await q(".turn.lab").innerText(),/实测　blue/);
    for(const mode of ["hint","counter","diagnose","answer","experiment","transfer"]){
      await click("[data-mode='"+mode+"']");
      await q(".turn."+mode).waitFor();
    }
    const snap=await state();
    assert.equal(snap.sessions.length,2);
    assert.equal(snap.sessions[0].turns.filter(t=>t.kind==="student").length,2);
    assert.ok(!JSON.stringify(snap).includes("def f("));
    await p.reload();await q("#unbound").waitFor();
    await click("#bind");await q("#files").setInputFiles({...file,buffer:Buffer.from("def f(i):\n    return 3\n")});
    await q("#problem").waitFor();assert.ok(await q("#send").isDisabled());
    await click("#bind");await q("#files").setInputFiles(file);
    await q("#unbound").waitFor({state:"hidden"});assert.ok(await q("#send").isEnabled());
    await click("#history");assert.equal(await q(".record").count(),2);assert.ok(await q("#import").isDisabled());
    const viewed=await state();
    const recorded=structuredClone(viewed);
    assert.equal(recorded.sessions[0].turns.pop().kind,"read");
    assert.deepEqual(recorded,snap);
    const [download]=await Promise.all([p.waitForEvent("download"),click("#export")]);
    assert.deepEqual(JSON.parse(fs.readFileSync(await download.path(),"utf8")),viewed);
    const second=await fresh();await second.goto(url);await second.locator("#setup").waitFor();
    await second.locator("#history").click();await second.locator("#restore").setInputFiles(await download.path());
    await second.locator(".record").first().waitFor();
    assert.equal(await second.locator(".record").count(),2);
    assert.deepEqual(errors,[]);
    console.log(channel,"OK: linked job, levels, original reasoning, lab, transfer, relink, recovery, no external requests");
  } finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
