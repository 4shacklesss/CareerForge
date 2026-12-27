"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const c=require("../web/coach_core.js");
const src={path:"demo/api.py",text:"def find(items):\r\n    return items[0]\r\n"};
const part=c.excerpt(src,1,2);
const example=()=>c.begin(part,"a".repeat(64),3,null,1234);
const job={key:"demo:1",area:"backend",date:"2026-12-27",quote:"Build database clients."};
const demo=c.excerpt({path:"forge/smart.py",text:fs.readFileSync(path.join(__dirname,"../forge/smart.py"),"utf8")},127,32);

test("pairing uses local call sites and definitions with separate certified excerpt fingerprints",async()=>{
  const files=[src,{path:"demo/service.py",text:"def start(items):\n    return find(items)\n"},
    {path:"demo/notes.py",text:"# find(items)\n"}];
  const index=c.indexFiles(files);
  const linked=c.links(index,part);
  assert.deepEqual(linked.map(p=>p.id),["demo/service.py:2"]);
  const b=linked[0].part;
  assert.deepEqual(c.links(index,b).map(p=>p.id),["demo/api.py:1"]);
  const s=example();s.claim="I wrote the selector.";s.angle="failure";
  s.related={path:b.path,start:b.start,end:b.end,digest:await c.fingerprint(b)};
  c.record(s,"open","How does this call handle empty data?",-2);
  const req=c.request(s,{...part,related:b},job,"open");
  assert.equal(req.related.snippet,b.snippet);
  assert.equal(req.angle,"failure");
  assert.equal(req.claim,s.claim);
  const serialize=()=>JSON.stringify({version:1,current:s.at,sessions:[s]});
  assert.ok(!serialize().includes("return find"));
  assert.deepEqual(c.restore(serialize()).sessions[0],s);
  s.turns[0].line=-999;assert.throws(()=>c.restore(serialize()));
  s.turns[0].line=-2;s.related=null;
  assert.throws(()=>c.restore(serialize()));
});

test("project picker filters sensitive paths before reading, ignores suspected secrets and never runs files",async()=>{
  const good=["main.py","project/src/item.go","client/index.tsx","java/Example.java","app/内容.cpp"];
  const bad=[".env","settings.py","private/ok.go","dist/app.js","item.bundle.js","src/.git/hook.py",
    "../demo.rs","src/credentials.py","a/service_account.js","node_modules/p/main.ts","D:/code/main.py",
    "project/readme.md","secret.py","my.env.js","app.js\0.jpg"];
  for(const name of good)assert.ok(c.allowed(name),name);
  for(const name of bad)assert.ok(!c.allowed(name),name);
  const reads=[];
  function file(name,text,size=80){
    return {name,size,arrayBuffer:async()=>{reads.push(name);return Buffer.from(text);}};
  }
  const items=await c.read([...bad.map(s=>file(s,"ignored")),file("ok.js","throw new Error('do not execute')"),
    file("unreadable.py",[255,255]),file("payload.js","binary\0data"),
    file("huge.cpp","ignored",160001),file("key.py","api"+"Key = '"+("demo".repeat(3))+"'")]);
  assert.deepEqual(reads,["ok.js","unreadable.py","payload.js","key.py"]);
  assert.deepEqual(items.map(i=>i.path),["ok.js"]);
  const limited=await c.read(Array.from({length:140},(_,i)=>file("entry"+i+".go","func A(){}")));
  assert.equal(limited.length,120);
});

test("code references count real lines across line endings, bounded excerpts and exact relinking",async()=>{
  assert.equal(part.snippet,"def find(items):\n    return items[0]");
  assert.equal(part.end,2);
  assert.deepEqual(c.symbols(part.snippet.split("\n")),[{name:"find",line:1}]);
  for(const text of ["function go() {","export const go = async (a) => {","func (s *S) go() {","public void go() {"]){
    assert.equal(c.symbols([text])[0].name,"go");
  }
  assert.equal(c.excerpt(src,4),null);
  assert.equal(c.excerpt(src,1,49),null);
  assert.equal(c.excerpt({path:src.path,text:"a".repeat(351)},1),null);
  assert.equal(c.excerpt({path:src.path,text:"good\n"+"a".repeat(351)},1).end,1);
  const digest=await c.fingerprint(part);
  assert.match(digest,/^[0-9a-f]{64}$/);
  assert.equal(digest,await c.fingerprint({...part}));
  assert.notEqual(digest,await c.fingerprint({...part,snippet:part.snippet+" "}));
  assert.notEqual(digest,await c.fingerprint({...part,path:"main.py"}));
});

test("the first answer, original reasoning and steps survive corrections and backup without a source copy",()=>{
  const s=c.begin(part,"0".repeat(64),4,job,567);
  c.record(s,"open","Why select index zero?",1);
  s.draft="  A response always has an item.\n";s.thought="API is successful";s.did="Only checked status";
  const first=c.record(s,"student",s.draft);
  c.record(s,"hint","看看空列表。",2);s.level=2;
  c.record(s,"student","It can be empty.");
  assert.equal(c.questionInfo(s,1),"首答 · 未用帮助");
  assert.equal(c.questionInfo(s,3),"再答 · 已看帮助");
  assert.equal(first.text,"  A response always has an item.\n");
  assert.equal(first.thought,"API is successful");
  assert.equal(first.did,"Only checked status");assert.equal(first.level,4);
  assert.equal(s.draft+s.thought+s.did,"");
  const raw=JSON.stringify({version:1,current:567,sessions:[s]});
  assert.deepEqual(c.restore(raw).sessions[0],s);
  assert.ok(!raw.includes("def find"));assert.ok(!raw.includes(job.quote));
  const req=c.request(s,part,job,"follow");
  assert.ok(req.job.includes(job.quote));assert.equal(req.history.at(-1).text,"It can be empty.");
  assert.ok(req.history.some(t=>t.text.includes("Only checked status")));
  assert.equal(req.scenario,false);
});

test("the built-in check separates missing data from duplicates, then changes domain without leaking previous answers",()=>{
  const s=c.begin(demo,"0".repeat(64),4,null,1234);
  assert.equal(c.control(s,demo,"diagnose"),null);
  c.record(s,"student","I would use SQLite transactions to roll back a partial response.");
  assert.match(c.control(s,demo,"follow").text,/whether a short page ever reaches/);
  const check=c.control(s,demo,"diagnose");
  assert.match(check.text,/不能证明数据库执行了回滚/);
  assert.match(demo.snippet.split("\n")[check.line-demo.start],/len\(rows\)/);
  const one=c.control(s,demo,"transfer");
  assert.match(one.text,/inventory feed/);
  c.record(s,one.kind,one.text,one.line);
  assert.equal(c.blind(s),true);
  assert.equal(c.questionInfo(s,2),"迁移 · 首答 · 未用帮助");
  assert.notEqual(c.control(s,demo,"transfer").text,one.text);
  assert.equal(c.control(s,demo,"diagnose"),null);
  c.record(s,"read","查看旧答");
  assert.equal(c.blind(s),false);
  c.record(s,"student","Compare inventory totals.");
  assert.match(c.questionInfo(s,3),/迁移 · 首答 · 已看帮助/);
  const fresh=c.request(s,demo,job,"follow");
  assert.equal(fresh.scenario,true);assert.equal(fresh.history.length,2);
  assert.ok(!JSON.stringify(fresh).includes("smart.py"));
  assert.equal(fresh.job,"");assert.equal(fresh.claim,"");assert.equal(fresh.related,null);
  assert.ok(!JSON.stringify(fresh.history).includes("SQLite"));
  const other=example();
  c.record(other,"student","I assume a duplicate pid gets through.");
  assert.match(c.control(other,demo,"diagnose").text,/uid/);
  assert.match(c.control(other,demo,"transfer").text,/tickets/);
  assert.equal(c.control(other,part,"diagnose"),null);
});

test("memory validation rejects forged lines, duplicate records, invalid notes and incompatible backups",()=>{
  const s=example();
  c.record(s,"open","Why?",2);
  const book={version:1,current:s.at,sessions:[s]};
  for(const edit of [b=>b.version=2,b=>b.sessions.push(s),b=>b.current=987,b=>b.sessions[0].digest="",
    b=>b.sessions[0].turns[0].line=999,b=>b.sessions[0].turns[0].kind="system",b=>b.sessions[0].start=-2,
    b=>b.sessions[0].confirmed=true,b=>b.sessions[0].thought=null,b=>b.sessions[0].level=6,
    b=>b.sessions[0].snippet="sensitive",b=>b.sessions[0].turns[0].text="x".repeat(1601)]){
    const copy=structuredClone(book);edit(copy);assert.throws(()=>c.restore(JSON.stringify(copy)));
  }
  const values=new Map(),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
  const old=c.notebook(storage),another=c.notebook(storage);
  old.book.sessions.push(s);old.save();assert.throws(()=>another.save(),/另一个窗口/);
  values.set(c.key,"corrupt");
  const bad=c.notebook(storage);assert.equal(bad.blocked,true);assert.throws(()=>bad.save());
  assert.equal(values.get(c.key),"corrupt");
  assert.equal(c.notebook(null).blocked,true);
});

test("long answers stay verbatim in the notebook while model input remains bounded",()=>{
  const s=example();
  for(let i=0;i<15;i++)c.record(s,"student","data ".repeat(299)+i);
  s.draft="unsubmitted";s.cause="a private note";
  const req=c.request(s,part,null,"follow");
  assert.ok(req.history.length<=8);
  assert.ok(req.history.reduce((a,t)=>a+t.text.length,0)<=3000);
  assert.equal(req.history.at(-1).text,s.turns.at(-1).text);
  assert.ok(!JSON.stringify(req).includes("unsubmitted"));
  assert.ok(!JSON.stringify(req).includes(s.cause));
  assert.equal(s.turns.length,15);
});

test("two corrections can link to different turns without losing the initial reasoning",()=>{
  const s=example();
  c.record(s,"open","Why?",1);
  assert.throws(()=>c.pin(s));
  s.thought="I assumed the API was correct";s.did="inspected HTTP status";
  c.record(s,"student","First answer");
  c.record(s,"hint","检查输入",1);
  c.record(s,"lab","Experiment 1");
  assert.equal(s.selected,1);
  Object.assign(s,{cause:"first",proof:"test A",fix:"correction A"});
  assert.throws(()=>c.pin(s));
  s.confirmed=true;c.pin(s);
  assert.equal(s.selected,3);
  assert.equal(s.cause+s.proof+s.fix,"");
  Object.assign(s,{cause:"second",proof:"test B",fix:"correction B",confirmed:true});c.pin(s);
  const raw=()=>JSON.stringify({version:1,current:s.at,sessions:[s]});
  const copy=c.restore(raw()).sessions[0];
  assert.equal(copy.findings.length,2);
  assert.equal(copy.turns[copy.findings[0].selected].did,"inspected HTTP status");
  assert.equal(copy.turns[copy.findings[1].selected].text,"Experiment 1");
  s.findings[0].selected=2;
  assert.throws(()=>c.restore(raw()));
});

test("a hypothetical example and an AI explanation never turn into observed facts in later prompts",()=>{
  const s=example();
  for(const kind of ["open","student","follow","hint","counter","diagnose","answer","lab"]){
    c.record(s,kind,"example "+kind,kind==="student"||kind==="lab"?0:1);
  }
  const req=c.request(s,part,null,"answer");
  assert.deepEqual(req.history.map(t=>t.text),["example student","example follow"]);
  assert.equal(s.turns.length,8);
});
