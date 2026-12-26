"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const Forge=require("../web/model.js");
const {jobs}=require("../data/public.json");
const byId=id=>jobs.find(j=>j.id===id);
const blank=Forge.blank();
const today="2026-12-23";
const opt={tab:"new",order:"fit",search:"",area:"",kind:"",sponsor:false,more:false};
const matches=(options={},s=blank)=>Forge.filter(jobs,s,{...opt,...options});

test("default US student view includes both tracks, research-only roles are opt-in",()=>{
  assert.equal(matches().length,17);
  assert.equal(matches({more:true}).length,20);
  assert.ok(matches({kind:"grad"}).length && matches({kind:"intern"}).length);
  assert.equal(matches().filter(j=>j.reviewed).length,11);
});
test("CPT is not inferred as sponsorship and unsupported data stays unknown",()=>{
  assert.equal(matches({sponsor:true}).length,2);
  assert.equal(matches({sponsor:true,kind:"intern"})[0].id,5210813007);
  assert.ok(byId(8171041).authQuote);
  assert.equal(matches({search:"DoorDash",sponsor:true}).length,0);
  const stale=[{...byId(5210813007),changed:true},{...byId(5280545007),missing:"2027-01-01"}];
  assert.equal(Forge.filter(stale,blank,{...opt,sponsor:true,more:true}).length,0);
});
test("year-only profile defers dates, changing semester reverses priority without dropping a role",()=>{
  const a=byId(8180455), b=byId(4114318009), c=byId(8171041);
  assert.equal(Forge.fit(a,"year")[0],2);
  assert.equal(Forge.fit(a,"spring")[0],5);
  assert.equal(Forge.fit(b,"spring")[0],0);
  assert.equal(Forge.fit(b,"dec")[0],5);
  assert.equal(Forge.fit(a,"dec")[0],0);
  assert.equal(Forge.fit(c,"fall")[0],0);
  assert.equal(Forge.fit(c,"summer")[0],5);
  assert.equal(Forge.fit(byId(8163709),"summer")[0],0);
  assert.equal(matches({}, {...blank,grad:"dec"}).length,17);
});
test("multi-term search and direction compose",()=>{
  assert.equal(matches({search:"faSTAPI New York",area:"full"})[0].company,"Authentic");
  assert.equal(matches({kind:"grad",area:"backend",search:"verkada Go"})[0].id,5280545007);
});
test("same company has independent applications, resume and date persist",()=>{
  const key=byId(5210813007).key;
  let s=Forge.update(blank,key,{status:"saved",resume:"backend-v2"},today);
  assert.equal(matches({tab:"applied"},s).length,0);
  assert.equal(matches({sponsor:true},s)[0].id,5280545007);
  s=Forge.update(s,key,{status:"applied"},today);
  s=Forge.update(s,key,{note:"Phone screen"},"2026-12-24");
  assert.equal(s.records[key].date,today);
  assert.deepEqual(Forge.read(JSON.stringify(s)),s);
  assert.equal(matches({tab:"applied"},s).length,1);
  s=Forge.update(s,key,{status:"saved"},today);
  assert.equal(s.records[key].date,"");
  assert.equal(s.records[key].resume,"backend-v2");
});
test("corrupt, invalid date and prototype-shaped backups are rejected",()=>{
  const fail=s=>assert.throws(()=>Forge.read(JSON.stringify(s)));
  fail(null);
  fail({...blank,version:99});
  fail({...blank,grad:"winter"});
  fail({...blank,records:{constructor:{}}});
  for(const patch of [{date:"2027-02-29"},{resume:[]},{status:"deleted"},{status:["saved"]},{note:"x".repeat(1501)}]){
    fail(Forge.update(blank,jobs[0].key,{status:"applied",...patch},today));
  }
});

// Run the shipped scripts, including the real import/export handlers, in a small offline DOM double.
function mount(storage, denied=false, fixture=null){
  class Element {
    constructor(tag){this.tag=tag;this.children=[];this.textContent="";this.attrs={};}
    append(...children){this.children.push(...children);}
    replaceChildren(...children){this.children=children;}
    setAttribute(k,v){this.attrs[k]=v;}
    click(){this.onclick?.();}
    remove(){}
    showModal(){this.open=true;}
    close(){this.open=false;}
    scrollIntoView(){}
    all(){return [this,...this.children.flatMap(c=>c.all())];}
  }
  const html=fs.readFileSync(path.join(__dirname,"..","CareerForge.html"),"utf8");
  const ids=Object.fromEntries([...html.matchAll(/<(\w+)[^>]*?\sid="(\w+)"/g)].map(m=>[m[2],new Element(m[1])]));
  const scripts=[...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
  ids.feed.textContent=scripts.shift();
  if(fixture)ids.feed.textContent=JSON.stringify(fixture);
  const document={body:new Element("body"),getElementById:id=>ids[id],createElement:tag=>new Element(tag)};
  const localStorage={getItem(k){if(denied)throw Error("blocked");return storage.get(k)??null;},setItem(k,v){storage.set(k,v);}};
  const ctx=vm.createContext({document,localStorage,confirm:()=>true,setTimeout(){},clearTimeout(){},
    matchMedia:()=>({matches:false}),Blob,URL:{createObjectURL(b){ids.blob=b;return "blob:test";}}});
  for (const s of scripts) vm.runInContext(s,ctx);
  ids.btn=(region,label)=>ids[region].all().find(x=>x.tag==="button"&&x.textContent===label);
  return ids;
}
test("packaged page: save, reload, apply manually, add note and restore into fresh browser",async()=>{
  const storage=new Map();
  let page=mount(storage);
  const first=page.detail.all().find(x=>x.tag==="a");
  assert.match(first.href,/^https:\/\/job-boards\.greenhouse\.io\/[a-z]+\/jobs\/\d+$/);
  assert.equal(storage.size,0);
  page.btn("detail","加入待投").click();
  page=mount(storage);
  page.btn("nav","待投").click();
  assert.equal(page.list.children.length,1);
  assert.equal(page.detail.all().find(x=>x.tag==="a").href,first.href);
  page.btn("detail","标记已投").click();
  const input=page.detail.all().find(x=>x.tag==="textarea");
  input.value="<b>mock note</b>";input.oninput();
  page.export.click();
  const fresh=mount(new Map());
  fresh.restore.files=[page.blob];
  await fresh.restore.onchange();
  fresh.btn("nav","已投").click();
  assert.equal(fresh.detail.all().find(x=>x.tag==="textarea").value,input.value);
  assert.equal(fresh.detail.all().find(x=>x.tag==="a").href,first.href);
});
test("denied storage and concurrent edit preserve user control",()=>{
  let page=mount(new Map(),true);
  page.btn("detail","加入待投").click();
  assert.equal(page.memory.hidden,false);
  const storage=new Map();
  page=mount(storage);storage.set("careerforge:v1","newer");
  page.btn("detail","加入待投").click();
  assert.equal(page.memory.hidden,false);
  assert.equal(storage.get("careerforge:v1"),"newer");
});

test("daily dashboard and UUID backups retain the right company and role",()=>{
  const id="aabbccdd-aaaa-bbbb-cccc-000000000001";
  const entry={...jobs[0],id,board:"lv-zoox",company:"Zoox",key:"lv-zoox:"+id,
               url:"https://jobs.lever.co/zoox/"+id,source:"Lever"};
  const data={boards:{"lv-zoox":"Zoox"},platforms:{"lv-zoox":"Lever"},syncs:{},
    jobs:[entry,{...jobs[1],source:"Greenhouse"}],
    reports:[{day:"2026-12-24",success:1,expected:2,seen:12,failed:1,duplicates:1,
              events:{new:[entry.key],updated:[jobs[1].key]}}]};
  const store=new Map();
  let ui=mount(store,false,data);
  assert.match(ui.syncinfo.textContent,/同步中断/);
  ui.changes.children[0].click();
  assert.equal(ui.list.children.length,1);
  assert.equal(ui.detail.all().find(x=>x.tag==="a").href,entry.url);
  ui.btn("detail","加入待投").click();
  ui=mount(store,false,data);
  ui.btn("nav","待投").click();
  assert.equal(ui.list.children.length,1);
  const backup=Forge.read(store.get("careerforge:v1"));
  assert.equal(backup.records[entry.key].status,"saved");
  ui.platform.value="Greenhouse";ui.platform.oninput();
  assert.equal(ui.detail.hidden,true);
  ui.btn("nav","发现").click();
  assert.equal(ui.platform.value,"");
});

test("returning and suspected duplicate filters preserve historical status",()=>{
  const row={...jobs[0],related:[jobs[1].key],withdrawn:"2026-12-01",missing:"2026-11-30"};
  const other={...jobs[1],related:[row.key]};
  const sets=Forge.changes({events:{withdrawn:[row.key]}},[row,other]);
  assert.deepEqual([...sets.related],[other.key]);
  assert.deepEqual([...sets.withdrawn],[row.key]);
  assert.equal(Forge.fit(row,"year")[0],7);
  assert.equal(Forge.filter([row,other],blank,opt).length,1);
  assert.equal(Forge.filter([row,other],blank,{...opt,keys:sets.withdrawn})[0].id,row.id);
});

test("only explicit views count, revisits deduplicate, pausing survives reload and old imports",async()=>{
  const storage=new Map();
  let page=mount(storage);
  page.recent.click();
  assert.equal(page.trail.children[0].tag,"p");
  page.backHistory.click();
  page.list.children[1].click();
  const target=page.detail.all().find(x=>x.tag==="a");
  target.click();
  page.btn("detail","加入待投").click();
  page=mount(storage);
  page.recent.click();
  assert.equal(page.trail.children.length,1);
  page.remember.checked=false;page.remember.onchange();
  page.trail.children[0].click();
  assert.equal(page.detail.all().find(x=>x.tag==="a").href,target.href);
  page.btn("nav","发现").click();
  page.list.children[0].click();
  page.restore.files=[new Blob([JSON.stringify({version:1,grad:"spring",records:{}})])];
  await page.restore.onchange();
  const state=Forge.read(storage.get("careerforge:v1"));
  assert.equal(state.remember,false);
  assert.equal(Object.keys(state.visits).length,1);
  assert.equal(state.grad,"spring");
});
test("history merge keeps the latest view, rejects malformed keys and timestamps",()=>{
  const k=jobs[0].key;
  const data=Forge.merge(Forge.visit(blank,k,19),Forge.visit(blank,k,8));
  assert.equal(data.visits[k],19);
  assert.deepEqual(data.records,{});
  for(const visits of [null,{constructor:1},{[k]:-7},{[k]:"1"},{[k]:9e15}])
    assert.throws(()=>Forge.read(JSON.stringify({...blank,visits})));
});
