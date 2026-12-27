"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {page:workbench}=require("./workbench.cjs");
const vm=require("node:vm");
require("./coach_checks.cjs");
require("./handoff_checks.cjs");
require("./shortlist_checks.cjs");
const Forge=require("../web/model.js");
const JobComparison=require("../web/compare.js");
const {jobs}=require("../data/public.json");
const byId=id=>jobs.find(j=>j.id===id);
const blank=Forge.blank();
const today="2026-12-23";
test("one-year openings stay opt-in, credit sorts first and saved openings remain accessible",()=>{
  const example=(id,field,patch={})=>({...jobs[0],key:"example:"+id,id,board:"example",title:"Software Engineer",
    first:"2026-12-01",limit:"经验 1 年起",higher:false,changed:false,missing:null,window:"unknown",
    kind:"experience",levelEvidence:{source:"description",field,quote:"1 year"},...patch});
  const rows=[example(1,"workYear"),example(2,"yearUnclear"),example(3,"internCredit"),
    example(4,"internCredit",{missing:"2026-12-24"}),example(5,"yearUnclear",{paused:true}),
    example(6,"yearUnclear",{changed:true}),example(7,"yearUnclear",{higher:true})];
  const options={tab:"new",search:"",order:"fit"};
  const pick=(extra,state=blank)=>Forge.filter(rows,state,{...options,...extra}).map(row=>row.id);
  assert.deepEqual(pick({}),[]);
  assert.deepEqual(pick({kind:"grad"}),[]);
  assert.deepEqual(pick({kind:"experience"}),[3,2,1]);
  assert.deepEqual(pick({kind:"experience",conditionMode:"experience"}),[3,2,1]);
  assert.equal(pick({more:true}).length,rows.length);
  assert.equal(Forge.breakdown(rows,blank,null).visible,0);
  assert.match(Forge.levelLabel(rows[2].levelEvidence),/允许计入实习/);
  const saved=Forge.update(blank,"example:3",{status:"saved"},today);
  assert.deepEqual(pick({kind:"experience"},saved),[2,1]);
  assert.deepEqual(pick({tab:"saved"},saved),[3]);
  assert.equal(Forge.focus(rows,saved,null).length,0);
});
test("clock redraws only on a civil day or exact upcoming and expiry boundaries",()=>{
  const due=new Date(2027,0,21,13,11,35).getTime();
  const week=7*86400000;
  const job={deadline:{kind:"time",when:new Date(due).toISOString()}};
  const clock=instant=>Forge.clockWindow([job],instant);
  const before=clock(due-week-5250);
  assert.equal(before.delay,5250);
  assert.equal(before.key,clock(due-week-10).key);
  assert.notEqual(before.key,clock(due-week).key);
  assert.notEqual(clock(due-1).key,clock(due).key);
  assert.equal(clock(due-500).delay,500);
  assert.equal(clock(due).delay,60000);
  const night=new Date(2027,0,20,23,59,39).getTime();
  const dayOnly={deadline:{kind:"date",when:"2027-01-20"}};
  assert.equal(Forge.clockWindow([dayOnly],night).delay,21000);
  assert.notEqual(Forge.clockWindow([dayOnly],night).key,Forge.clockWindow([dayOnly],night+21000).key);
  assert.deepEqual(Forge.clockWindow([{...job,missing:"2026-12-25"}],due-1000),Forge.clockWindow([],due-1000));
  assert.deepEqual(Forge.clockWindow([{deadline:{kind:"time",when:"bad"}}],due),Forge.clockWindow([],due));
});
const opt={tab:"new",order:"fit",search:"",area:"",kind:"",sponsor:false,more:false};
const matches=(options={},s=blank)=>Forge.filter(jobs,s,{...opt,...options});

test("extra discovery scope intersects current eligibility, search and personal status",()=>{
  const first=matches()[0],scope={extraBoards:new Set([first.board])};
  const filtered=matches(scope);
  assert.ok(filtered.length&&filtered.every(j=>j.board===first.board));
  assert.deepEqual(matches({...scope,search:"not-a-real-place-or-job-zz"}),[]);
  const state={...blank,records:{[first.key]:{status:"saved"}}};
  assert.ok(!matches(scope,state).includes(first));
  assert.deepEqual(matches({...scope,tab:"saved"},state),[first]);
  assert.equal(matches({extraBoards:null}).length,matches().length);
});

test("midyear cutoffs preserve the exact month while summer is unresolved",()=>{
  for(const [window,m] of [["june",6],["july",7]]){
    const job={window};
    assert.equal(Forge.fit(job,"spring")[0],0);
    for(const grad of ["year","summer"]){
      const [rank,label]=Forge.fit(job,grad);
      assert.equal(rank,2);
      assert.ok(label.includes(m+" 月"));
    }
    for(const grad of ["fall","dec"])assert.equal(Forge.fit(job,grad)[0],5);
  }
  const proof={source:"description",field:"experience",quote:"Preferred qualifications 0- 2 years"};
  assert.match(Forge.levelLabel(proof),/偏好/);
  const alternative={...proof,field:"alternative"};
  assert.match(Forge.levelLabel(alternative),/项目/);
  assert.match(Forge.levelLabel({...proof,field:"study"}),/进修/);
  const a={...jobs[0],limit:"",higher:false,missing:null,levelEvidence:proof};
  assert.equal(Forge.filter([a],blank,{...opt,conditionMode:"experience"}).length,1);
  assert.equal(Forge.filter([{...a,levelEvidence:alternative}],blank,{...opt,conditionMode:"experience"}).length,1);
  const required={...a,limit:"相关开发经验 ≥ 2 年",levelEvidence:null,experienceQuote:"2+ years of professional software engineering experience"};
  assert.equal(Forge.filter([required],blank,{...opt,conditionMode:"experience"}).length,0);
  assert.equal(Forge.filter([required],blank,{...opt,conditionMode:"experience",more:true}).length,1);
});

test("differences use source evidence while omitting personal text, dated activity and stale conditions",()=>{
  const base={...jobs[0],board:"example",key:"example:1",id:1,source:"Greenhouse",limit:"",higher:false,
    window:"year",company:"Example",title:"Engineer",last:"2026-12-22",missing:null,changed:false,
    dateQuote:"Graduate in 2027",skills:["Go"],technical:[{kind:"required",quote:"Knowledge of Go",skills:["Go"]}],
    degree:{status:"bachelor",evidence:[{kind:"bachelor",quote:"Bachelor in CS"}]},
    conditions:[{type:"schedule",quote:"Summer 2027"}],workplace:{mode:"onsite",
      evidence:[{source:"field",quote:"OnSite"}]},
    deadline:{kind:"ongoing",evidence:[{quote:"On a rolling basis"}]},
    pay:[{low:"47",high:"47",unit:"hour",quote:"US $47 per hour"}]};
  const other={...base,key:"example:2",id:2};
  const context={state:blank,match:()=>({active:true,overlap:["Go"],versions:[{name:"private-file.pdf"}]}),
    offices:{onsite:"现场办公"},ruleName:()=>"rule",wage:r=>r.low+" "+r.unit,date:v=>v};
  const full=JobComparison.table([base,other],context,false);
  const cell=(report,label,n=0)=>report.rows.find(row=>row.label===label).values[n];
  assert.equal(full.same,full.rows.length);
  assert.equal(cell(full,"薪资").value,"47 hour");
  assert.equal(cell(full,"我的技术交集").value,"Go");
  const special={...other,limit:"三年全职经验",deadline:{kind:"time",when:"2027-01-01T08:00:00Z"}};
  const resume=JobComparison.table([base,special],{...context,match:j=>({versions:j===base?[]:[
    {label:"private-filename",found:[{skill:"Go",quote:"private-excerpt"}]},
    {label:"second-draft",found:[{skill:"Go"},{skill:"Python"}]}]})},false);
  assert.equal(cell(resume,"初筛限制",1).value,"三年全职经验");
  assert.equal(cell(resume,"毕业窗口",1).value,"面向 2027 届");
  assert.match(cell(resume,"申请截止",1).value,/本机 UTC/);
  assert.equal(cell(resume,"简历提及",1).value,"Go、Python");
  assert.doesNotMatch(JSON.stringify(resume),/private-|second-draft/);
  assert.ok(!full.rows.some(row=>["初筛限制","简历提及"].includes(row.label)));
  assert.deepEqual(cell(full,"办公方式").proof,["招聘板 · OnSite"]);
  const types=JobComparison.table([
    {...base,kind:"intern",levelEvidence:{field:"Employment Type",quote:"Summer Internship"}},
    {...other,kind:"grad",levelEvidence:{field:"Employment Type",quote:"Full-Time: New Grad"}}],context,true);
  assert.deepEqual(cell(types,"岗位类型").proof,["Employment Type · Summer Internship"]);
  assert.deepEqual(cell(types,"岗位类型",1).proof,["Employment Type · Full-Time: New Grad"]);
  assert.deepEqual(JobComparison.table([base,other],context,true).rows,[]);
  const extra={...other,degree:{...other.degree,evidence:[{kind:"bachelor",quote:"Bachelor in EE"}]}};
  const only=JobComparison.table([base,extra],context,true);
  assert.deepEqual(only.rows.map(x=>x.label),["学历与在读"]);
  assert.equal(only.rows[0].values[0].value,only.rows[0].values[1].value);
  const state=Forge.visit(Forge.update(blank,other.key,
    {status:"applied",note:"private-note",resume:"private-version"},today),other.key,1234567890);
  const report=JobComparison.table([base,other],{...context,state},false);
  assert.equal(cell(report,"我的进度",1).value,"已投");
  assert.doesNotMatch(JSON.stringify(report),/private-|1234567890|2026-12-23/);
  for(const field of ["missing","paused","changed","withdrawn"]){
    const old=JobComparison.table([base,{...other,[field]:true}],context,false);
    assert.ok(old.columns[1].reason);
    assert.ok(old.rows.slice(2,-1).every(row=>row.values[1].value==="查看历史详情"&&!row.values[1].proof.length));
  }
  const sparse=JobComparison.table([{...base,deadline:null,pay:[],technical:[],workplace:null,conditions:[]}],context,false);
  for(const key of ["薪资","办公方式","申请截止"])assert.equal(cell(sparse,key).value,"待核实");
});

test("comparison picker uses main search rules, stable keys, saved status and real visit order",()=>{
  const base={...jobs[0],title:"Backend Engineer",company:"Example",board:"demo",key:"demo:1",id:1,skills:["JavaScript"]};
  const two={...base,id:2,key:"demo:2",skills:["Java"]},three={...two,id:3,key:"demo:3"};
  const all=[base,two,three];
  const state=Forge.visit(Forge.visit(Forge.update(blank,three.key,{status:"saved"},today),base.key,1),two.key,2);
  const pick=(source,query="",pins=[])=>JobComparison.candidates(all,pins,state,source,query,[base,two],two.key);
  assert.deepEqual(pick("shown"),[two,base]);
  assert.deepEqual(pick("saved"),[three]);
  assert.deepEqual(pick("recent"),[two,base]);
  assert.deepEqual(pick("all","  exAMPle   Java "),[two,three]);
  assert.deepEqual(pick("all","example js"),[base]);
  assert.deepEqual(pick("all","2"),[two]);
  assert.deepEqual(pick("all","",[two.key]),[base,three]);
  assert.deepEqual(pick("shown","",[base.key,two.key]),[]);
});

test("published dates use the correct source and inclusive local calendar windows",()=>{
  const now=new Date(2026,11,26,0,1).getTime();
  const base=jobs.find(j=>!j.limit&&!j.higher&&!j.missing);
  const row=(id,published,source="Greenhouse",patch={})=>({...base,id,key:"demo:"+id,board:"demo",
    window:"year",first:"2026-12-26T03:00:00-08:00",source,published,changed:false,indexed:false,...patch});
  const rows=[row(1,"2026-12-26"),row(2,"2026-12-20","Ashby"),row(3,"2026-12-19"),row(4,"2026-11-27"),
    row(5,"2026-11-26"),row(6,undefined),row(7,"2026-12-26","Lever"),row(8,"2026-12-27"),row(9,"2026-02-29")];
  const list=publishedMode=>Forge.filter(rows,blank,{...opt,publishedMode,order:"published"},undefined,now).map(j=>j.id);
  assert.deepEqual(list("week"),[1,2]);
  assert.deepEqual(list("month"),[1,2,3,4]);
  assert.deepEqual(list("known"),[1,2,3,4,5]);
  assert.deepEqual(list("unknown"),[6,7,8,9]);
  assert.equal(Forge.publication(rows[0],now).field,"first_published");
  assert.equal(Forge.publication(rows[1],now).field,"publishedAt");
  assert.equal(Forge.publication(rows[1],now).text,"最近发布 2026-12-20");
  assert.equal(Forge.publication(rows[7],now).known,false);
  for(const key of ["missing","changed","paused","withdrawn","indexed"]){
    assert.equal(Forge.publication({...rows[0],[key]:true},now),null);
  }
  const early=row(11,"2022-12-26","Ashby",{first:"2026-12-26T10:30:00Z"});
  const recent=row(12,"2022-11-15","Greenhouse",{first:"2026-12-26T04:00:00-08:00"});
  const pair=[early,recent];
  assert.deepEqual(Forge.filter(pair,blank,{...opt,order:"time"},undefined,now),[recent,early]);
  assert.deepEqual(Forge.filter(pair,blank,{...opt,order:"published"},undefined,now),[early,recent]);
  const ui=mount(new Map(),false,{jobs:pair,boards:{demo:"Example"},syncs:{}});
  ui.order.value="published";ui.order.oninput();
  let stamps=ui.detail.all().find(el=>el.className==="postDates");
  assert.equal(stamps.children[0].textContent,"最近发布 2022-12-26");
  assert.match(stamps.children[0].title,/publishedAt/);
  ui.order.value="time";ui.order.oninput();
  stamps=ui.detail.all().find(el=>el.className==="postDates");
  assert.equal(stamps.children[0].textContent,"首次发布 2022-11-15");
  ui.publishedMode.value="unknown";ui.publishedMode.oninput();
  assert.equal(ui.list.children.filter(el=>el.className==="card").length,0);
  assert.equal(ui.list.children[0].className,"empty");
  ui.resetConditions.click();
  assert.equal(ui.list.children.length,2);
});
test("area filters keep original tags and distinguish stated work from optional assignments",()=>{
  const base=jobs.find(j=>!j.limit&&!j.higher&&!j.missing);
  const role=(n,fields)=>({...base,id:n,key:"demo:"+n,areas:[],reviewed:null,board:"demo",...fields});
  const duty={area:"backend",kind:"work",quote:"Maintain backend services."};
  const option={area:"backend",kind:"option",lead:"Example projects",quote:"Build backend APIs."};
  const title=role(1,{areas:["backend"]}),manual=role(2,{areas:["backend"],reviewed:today});
  const possible=role(3,{areas:["backend"],areaEvidence:[option]});
  const confirmed=role(4,{areaEvidence:[duty,{...option,area:"full"}]});
  const unrelated=role(5,{areas:["ai"]});
  const rows=[title,manual,possible,confirmed,unrelated];
  const find=area=>Forge.filter(rows,blank,{...opt,area});
  assert.deepEqual(new Set(find("backend")),new Set([title,manual,possible,confirmed]));
  assert.deepEqual(find("work:backend"),[confirmed]);
  assert.deepEqual(find("full"),[confirmed]);
  assert.deepEqual(find("work:full"),[]);
  assert.deepEqual(find("ai"),[unrelated]);
  assert.equal(Forge.selectedArea(title,"backend").kind,"title");
  assert.equal(Forge.selectedArea(manual,"backend").kind,"review");
  assert.equal(Forge.selectedArea(possible,"backend").kind,"option");
  const shared=Forge.areaGroups([option,{...option,area:"full"},duty]);
  assert.equal(shared.length,2);
  assert.deepEqual(shared[0].names,["后端","全栈"]);
  assert.equal(shared[0].quote,option.quote);
  assert.equal(shared[1].kind,"work");
  assert.deepEqual(Forge.selectedArea(confirmed,"work:backend"),duty);
  for(const key of ["changed","missing","paused","withdrawn"]){
    const historical={...confirmed,[key]:true};
    assert.deepEqual(Forge.jobAreas(historical),[]);
    assert.equal(Forge.filter([historical],blank,{...opt,area:"backend",more:true}).length,0);
  }
  const ui=mount(new Map(),false,{boards:{demo:"Example"},syncs:{},jobs:rows});
  ui.area.value="backend";ui.area.oninput();
  assert.equal(ui.list.children.length,4);
  assert.match(ui.summary.textContent,/1 个有职责原文/);
  const card=ui.list.children.find(b=>b.all().some(el=>el.textContent==="后端 · 可选方向"));
  card.click();
  const panel=ui.detail.all().find(el=>el.className==="jobAreas");
  assert.equal(panel.open,true);
  const text=panel.all().map(el=>el.textContent).join(" ");
  assert.ok(text.includes(option.lead)&&text.includes(option.quote));
  assert.ok(text.includes("实际分组待招聘方确认"));
  ui.area.value="work:backend";ui.area.oninput();
  assert.equal(ui.list.children.length,1);
  assert.ok(ui.detail.all().some(el=>el.textContent===duty.quote));
  assert.deepEqual(confirmed.areaEvidence,[duty,{...option,area:"full"}]);
  const compare=JobComparison.table([possible,confirmed],{state:blank,match:()=>({}),offices:{},
    ruleName:()=>"rule",wage:()=>"",date:x=>x},true);
  const direction=compare.rows.find(r=>r.label==="岗位方向");
  assert.match(direction.values[0].value,/可选方向/);
  assert.ok(direction.values[0].proof[0].includes(option.lead));
  assert.match(direction.values[1].value,/职责原文/);
});

test("posted salary fields agree numerically without hiding an inconsistent original",()=>{
  const base=jobs.find(j=>!j.limit&&!j.higher&&!j.missing);
  const field={currency:"USD",unit:"month",interval:"1 MONTH",source:"compensationTiers",low:"12500",high:"12500"};
  const text={unit:"month",low:"12,500",high:"12,500",quote:"Published monthly wage $12,500."};
  const same={...base,boardPay:[field],pay:[text]};
  assert.deepEqual(Forge.payInfo(same),{rows:[text],different:false,review:false});
  const malformed={...same,pay:[{quote:"Test $12,5000",issue:"金额需核对"}]};
  const other={...same,pay:[{...text,unit:"year"}]};
  const only={...same,pay:[]};
  for(const job of [malformed,other]){
    assert.ok(Forge.payInfo(job).different);
    assert.equal(Forge.filter([job],blank,{...opt,payMode:"review"}).length,1);
  }
  for(const job of [same,malformed,only]){
    assert.equal(Forge.filter([job],blank,{...opt,payMode:"month"}).length,1);
    assert.equal(Forge.filter([job],blank,{...opt,payMode:"unknown"}).length,0);
  }
  assert.equal(Forge.filter([only],blank,{...opt,payMode:"review"}).length,0);
  assert.equal(Forge.filter([{...only,changed:true}],blank,{...opt,payMode:"stated"}).length,0);
});

test("degree evidence is searchable without removing saved, ambiguous or unclassified jobs",()=>{
  const source=jobs.find(j=>!j.higher&&!j.limit&&!j.missing);
  const role=(n,status,patch={})=>({...source,key:"demo:"+n,id:n,board:"demo",
    degree:status?{status,evidence:[]}:undefined,...patch});
  const bachelor=role(1,"bachelor"),advanced=role(2,"advanced",{higher:true});
  const uncertain=role(3,"conflict"),possible=role(4,"preferred"),neutral=role(5);
  const rows=[bachelor,advanced,uncertain,possible,neutral,role(6,"bachelor",{changed:true})];
  const find=(conditionMode,extra={},state=blank)=>Forge.filter(rows,state,{...opt,conditionMode,...extra});
  assert.deepEqual(find("bachelor"),[bachelor]);
  assert.deepEqual(new Set(find("education")),new Set([bachelor,uncertain,possible]));
  assert.ok(find("education",{more:true}).includes(advanced));
  assert.ok(find("").includes(neutral));
  assert.equal(Forge.fit(uncertain,"year")[1],"学历条件待核");
  assert.deepEqual(Forge.focus([uncertain],blank,{events:{new:[uncertain.key]}}),[]);
  const saved=Forge.update(blank,advanced.key,{status:"saved",note:"keep"},today);
  assert.deepEqual(find("",{tab:"saved"},saved),[advanced]);
  assert.equal(Forge.info(saved,advanced.key).note,"keep");
});
test("placement month boundaries and conflicting variants never imply a deadline or a withdrawal",()=>{
  const source=jobs.find(j=>!j.higher&&!j.limit&&!j.missing);
  const row=(id,patch)=>({...source,id,key:"demo:"+id,conditions:[{type:"schedule",...patch}]});
  const old=row(1,{startMonth:"2026-10"}),alternate=row(2,{issue:"different"}),check=row(3,{issue:"review"});
  const current=row(4,{startMonth:"2026-11"}),other=row(5,{quote:"No year stated"});
  const now=new Date(2026,10,1).getTime(),list=[old,alternate,check,current,other];
  assert.equal(Forge.scheduleStatus(old,now-1),"");
  assert.equal(Forge.scheduleStatus(old,now),"past");
  assert.equal(Forge.scheduleStatus({...old,missing:"2026-10-01"},now),"");
  assert.equal(Forge.scheduleStatus({...old,conditions:[...old.conditions,...current.conditions]},now),"");
  const filter=mode=>Forge.filter(list,blank,{...opt,conditionMode:mode},undefined,now);
  assert.deepEqual(new Set(filter("scheduleReview")),new Set([old,alternate,check]));
  assert.equal(filter("schedule").length,list.length);
  assert.equal(filter("").length,list.length);
  assert.equal(Forge.deadline(old,now),null);
  assert.deepEqual(Forge.focus(list,blank,{events:{new:[old.key]}},{},now),[]);
});

test("board history never merges employer names, copies personal notes or changes another record",()=>{
  let state=Forge.blank();
  for(const [key,status] of [["demo:1","saved"],["demo:2","applied"],["demo:3","saved"],
      ["demo:4","later"],["demo:5","new"],["demo-x:1","applied"],["demo:99","applied"]]){
    state=Forge.update(state,key,{status,note:"private note",resume:"private version"},today);
  }
  const records=Forge.boardHistory({key:"demo:1",board:"demo"},state);
  assert.deepEqual(records,[
    {key:"demo:2",date:today,status:"applied"},{key:"demo:99",date:today,status:"applied"},
    {key:"demo:3",date:"",status:"saved"}]);
  assert.equal(Forge.info(state,"demo:2").note,"private note");
});

test("overview promotes current deadlines and changed saved jobs without guessing eligibility",()=>{
  const now=Date.parse("2026-12-26T18:00Z");
  const sample=(id,fields={})=>({...jobs[0],board:"b"+id,id,key:"b"+id+":"+id,window:"year",
    first:today,limit:"",changed:false,higher:false,missing:null,...fields});
  const due={kind:"time",when:"2027-01-01T08:00:00Z"};
  const roles=[sample(1),sample(2,{deadline:due}),sample(3),sample(4),sample(5),
    sample(6,{window:"spring"}),sample(7,{deadline:due}),sample(8,{deadline:due}),
    sample(9,{deadline:{kind:"date",when:"2026-11-11"}}),sample(10,{deadline:due}),
    sample(11,{deadline:due}),sample(12,{changed:true}),sample(13,{missing:today}),sample(14,{paused:true})];
  let state={...blank,grad:"fall"};
  for(const [n,status] of [[1,"saved"],[7,"applied"],[8,"later"]])
    state=Forge.update(state,roles[n-1].key,{status},today);
  const report={events:{new:[3,6,9,12,13,14].map(n=>roles[n-1].key),baseline:[roles[4].key],
    updated:[roles[0].key],returned:[roles[3].key]},drops:{b11:{}}};
  const picks=Forge.focus(roles,state,report,{b10:{error:"TimeoutError"}},now);
  assert.deepEqual(picks.map(p=>[p.job.id,p.category]),[
    [2,"closing"],[1,"savedChange"],[3,"new"],[4,"returned"]]);
  assert.equal(picks[1].saved,true);
  assert.equal(Forge.info(state,roles[6].key).status,"applied");
  assert.deepEqual(Forge.focus([],state,null,{},now),[]);
});

test("closing dates preserve precision, instant boundaries, stale and rolling cases",()=>{
  const end="2027-01-01T03:00:00-05:00",stamp=Date.parse(end),week=7*86400000;
  const job={deadline:{kind:"time",when:end}};
  assert.equal(Forge.deadline(job,stamp-week-1).soon,false);
  assert.equal(Forge.deadline(job,stamp-week).soon,true);
  assert.equal(Forge.deadline(job,stamp-1).status,"upcoming");
  assert.equal(Forge.deadline(job,stamp).status,"elapsed");
  assert.equal(Forge.deadline(job,stamp+1).soon,false);
  const only={deadline:{kind:"date",when:"2027-01-04"}};
  const calendar=Forge.deadline(only,new Date(2027,0,4,23,59).getTime());
  assert.equal(calendar.day,"2027-01-04");
  assert.equal(calendar.instant,null);
  assert.equal(calendar.soon,true);
  assert.equal(Forge.deadline(only,new Date(2027,0,5,0,0).getTime()).status,"elapsed");
  assert.equal(Forge.deadline({deadline:{kind:"time",when:"2027-01-01T03:00"}}).status,"review");
  assert.equal(Forge.deadline({deadline:{kind:"date",when:"2027-02-29"}}).status,"review");
  assert.equal(Forge.deadline({deadline:{kind:"ongoing"}}).status,"ongoing");
  for(const key of ["withdrawn","changed","paused","missing"])assert.equal(Forge.deadline({...job,[key]:true}),null);
});

test("deadline ordering prioritizes live jobs and leaves graduation conflicts at the end",()=>{
  const now=Date.parse("2026-12-26T18:00Z");
  const make=(id,kind,when,more={})=>({...jobs[0],key:"example:"+id,id,first:today,window:"year",
    higher:false,limit:"",changed:false,missing:null,deadline:kind?{kind,when}:null,...more});
  const list=[make(1,"time","2026-12-23T17:00:00Z"),make(2,"ongoing"),make(3),
    make(4,"date","2027-01-04"),make(5,"time","2027-01-01T03:00:00-05:00"),
    make(6,"date","2026-12-29",{limit:"限制"}),make(7,"review")];
  const found=closingMode=>Forge.filter(list,blank,{...opt,more:true,order:"closing",closingMode},undefined,now)
    .map(j=>j.id);
  assert.deepEqual(found(""),[5,4,2,3,7,1,6]);
  assert.deepEqual(found("soon"),[5,6]);
  assert.deepEqual(found("upcoming"),[5,4,6]);
  assert.deepEqual(found("ongoing"),[2]);
  assert.deepEqual(found("unknown"),[3]);
  assert.deepEqual(found("review"),[7]);
  assert.deepEqual(found("elapsed"),[1]);
  assert.equal(list[0].missing,null);
});

test("company rotation keeps job identities, company ordering and unavailable roles separate",()=>{
  const make=(company,id,fields={})=>({...jobs[0],key:"example:"+id,company,id,first:today,window:"year",
    higher:false,limit:"",changed:false,missing:null,...fields});
  const input=[make("A",1),make("a",2),make("B",3),make("A",4),make("C",5,{window:"unknown"}),
    make("D",6,{missing:today}),make("E",7,{limit:"限制"}),make("B",8),make("F",9,{changed:true})];
  const options={...opt,order:"company",more:true};
  assert.deepEqual(Forge.filter(input,blank,options).map(j=>j.id),[1,3,5,2,8,4,9,7,6]);
  const state=Forge.update(blank,input[0].key,{status:"saved"},today);
  assert.deepEqual(Forge.filter(input,state,options).map(j=>j.id),[2,3,5,4,8,9,7,6]);
  assert.equal(Forge.filter(input,state,{...options,tab:"saved"})[0].id,1);
  assert.deepEqual(input.map(j=>j.id),[1,2,3,4,5,6,7,8,9]);
});

test("pay, office and requirement filters do not promote ambiguous or stale evidence",()=>{
  const hourly={unit:"hour",low:"44",high:"55"},monthly={unit:"month",low:"8000",high:"8000"};
  const row={...jobs[0],higher:false,missing:null,changed:false,pay:[hourly,monthly],workplace:{mode:"hybrid"},
    conditions:[{type:"clearance"}],dateQuote:"Graduating in 2027"};
  const conflict={...row,workplace:{mode:"conflict"},pay:[{issue:"malformed"}]};
  const unknown={...row,workplace:null,pay:[],conditions:[],dateQuote:""};
  const per={...row,pay:[{unit:"unknown",low:"120,000",high:"120,000"}]};
  const rows=[row,conflict,unknown,per,...["changed","missing","paused","withdrawn"].map(k=>({...row,[k]:true}))];
  const find=f=>Forge.filter(rows,blank,{...opt,more:true,...f});
  assert.deepEqual(find({workMode:"remote"}),[]);
  assert.deepEqual(find({workMode:"conflict",payMode:"review"}),[conflict]);
  assert.deepEqual(find({workMode:"hybrid",payMode:"hour",conditionMode:"clearance"}),[row]);
  assert.deepEqual(find({payMode:"month",conditionMode:"graduation"}),[row]);
  assert.deepEqual(find({payMode:"unknown",workMode:"unknown"}),[unknown]);
  assert.deepEqual(find({payMode:"stated"}),[row,per]);
  assert.deepEqual(find({payMode:"year"}),[]);
  assert.deepEqual(find({payMode:"review"}),[conflict,per]);
});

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

test("graduation evidence, hard exclusions and sponsor statements stay independent",()=>{
  const j={...jobs[0],window:"fallTerm",reviewed:null,visaQuote:null,noSponsorQuote:"No sponsorship here."};
  assert.equal(Forge.fit(j,"fall")[0],0);
  assert.equal(Forge.fit(j,"dec")[0],2);
  assert.equal(Forge.fit({...j,window:"winter"},"dec")[0],2);
  assert.equal(Forge.fit({...j,window:"summer"},"spring")[0],0);
  assert.equal(Forge.fit({...j,window:"summerTerm"},"spring")[0],2);
  assert.equal(Forge.fit({...j,window:"summerTerm"},"summer")[0],0);
  assert.equal(Forge.fit({...j,window:"summerTerm"},"fall")[0],5);
  const limited={...j,key:"stripe:18",limit:"限 2028 届",dateQuote:"Must be graduating in 2028."};
  assert.equal(Forge.filter([j,limited],blank,opt).length,1);
  assert.equal(Forge.filter([j,limited],blank,{...opt,more:true}).length,2);
  assert.equal(Forge.filter([j,limited],blank,{...opt,more:true,sponsor:true}).length,0);
  const ui=mount(new Map(),false,{boards:{[j.board]:j.company},syncs:{},jobs:[j,limited]});
  assert.ok(ui.detail.all().some(x=>x.textContent===j.noSponsorQuote));
  assert.ok(ui.list.all().some(x=>x.textContent==="不提供担保"));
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

const jsonFile=data=>new Blob([JSON.stringify(data)],{type:"application/json"});
const localKey="careerforge:v1";
test("a backup plan preserves current conflicts unless an exact key is selected",()=>{
  const key=jobs[0].key,other=jobs[1].key,extra=jobs[2].key;
  const current=Forge.visit(Forge.update(Forge.update({...blank,grad:"summer"},key,
    {status:"applied",note:"saved locally",resume:"v2"},today),other,{status:"later"},today),key,15);
  const backup=Forge.update(Forge.update(Forge.update({...blank,grad:"fall",remember:false,
    visits:{[key]:11,[extra]:30}},key,{status:"saved",note:"previous",resume:"v1"},today),other,
    {status:"later"},today),extra,{status:"saved"},today);
  assert.deepEqual(Forge.importPlan(current,backup),{
    conflicts:[{key,fields:["status","date","resume","note"]}],additions:[extra],same:[other],visits:[extra]});
  const conservative=Forge.merge(current,backup);
  assert.deepEqual(conservative.records[key],current.records[key]);
  assert.equal(conservative.remember,false);
  assert.equal(conservative.grad,"summer");
  assert.equal(conservative.visits[key],15);
  const explicit=Forge.merge(current,backup,{replace:new Set([key]),visits:false,grad:true});
  assert.equal(explicit.grad,"fall");
  assert.equal(explicit.visits[extra],undefined);
  assert.equal(explicit.records[key].date,"");
  assert.equal(explicit.records[key].status,"saved");
  assert.equal(current.records[key].status,"applied");
  assert.deepEqual(Forge.read(JSON.stringify(explicit)),explicit);
});

// Run the shipped scripts, including the real import/export handlers, in a small offline DOM double.
function mount(storage, denied=false, fixture=null, indexedDB=undefined,hash=""){
  class Element {
    constructor(tag){this.tag=tag;this.children=[];this.textContent="";this.attrs={};this.value="";}
    set value(v){this._value=v;if(v==="")this.files=[];}
    get value(){return this._value;}
    append(...children){this.children.push(...children);}
    replaceChildren(...children){this.children=children;}
    setAttribute(k,v){this.attrs[k]=v;}
    click(){return this.onclick?.();}
    focus(){document.activeElement=this;}
    remove(){}
    showModal(){this.open=true;}
    close(){this.open=false;}
    scrollIntoView(){}
    all(){return [this,...this.children.flatMap(c=>c.all())];}
  }
  const html=fs.readFileSync(workbench,"utf8");
  const ids=Object.fromEntries([...html.matchAll(/<(\w+)[^>]*?\sid="(\w+)"/g)].map(m=>[m[2],new Element(m[1])]));
  const scripts=[...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
  ids.feed.textContent=scripts.shift();
  if(fixture)ids.feed.textContent=JSON.stringify(fixture);
  const document={body:new Element("body"),getElementById:id=>ids[id],createElement:tag=>new Element(tag)};
  const localStorage={getItem(k){if(denied)throw Error("blocked");return storage.get(k)??null;},setItem(k,v){storage.set(k,v);}};
  class TestURL extends URL{static createObjectURL(b){ids.blob=b;return "blob:test";}}
  const location=new URL("file:///test/jobSeeker.html"+hash);
  const history={replaceState(state,title,href){location.href=href;}};
  ids.testLocation=location;
  const ctx=vm.createContext({document,localStorage,location,history,confirm:()=>true,setTimeout(){},clearTimeout(){},
    matchMedia:()=>({matches:false}),Blob,URL:TestURL,indexedDB,structuredClone,atob,btoa});
  for (const s of scripts) vm.runInContext(s,ctx);
  ids.btn=(region,label)=>ids[region].all().find(x=>x.tag==="button"&&x.textContent===label);
  return ids;
}
const Shortlist=require("../web/shortlist.js");
function shortJob(n,extra={}){
  return {key:"demo:"+n,id:n,board:"demo",company:"Example "+n,title:"Software Engineer "+n,
    kind:"grad",source:"Greenhouse",url:"https://example.org/jobs/"+n,location:"US",first:today,last:today,
    window:"year",skills:[],areas:[],technical:[],...extra};
}
test("interview download is manual, matches its preview, excludes notes and leaves legacy records intact",async()=>{
  const job=shortJob(43,{url:"https://job-boards.greenhouse.io/demo/jobs/43",
    areaEvidence:[{area:"backend",kind:"option",quote:"<b>Optional backend</b>"}],
    technical:[{kind:"work",quote:"<b>Optional backend</b>",skills:["Python"]},
      {kind:"preferred",quote:"Experience with Python preferred.",skills:["Python"]}]});
  const state=Forge.update(Forge.blank(),job.key,{status:"applied",resume:"PRIVATE",note:"PRIVATE"},today);
  const feed={jobs:[job],boards:{demo:"Demo"},syncs:{demo:{success:today}}};
  const storage=new Map([["careerforge:v1",JSON.stringify(state)],["careerforge:deepdive:v1","PRIVATE"]]);
  const before=new Map(storage),ui=mount(storage,false,feed,undefined,"#job="+job.key);
  const open=ui.btn("detail","导出面试材料");
  assert.ok(open);open.click();
  assert.equal(ui.handoff.open,true);
  const copy=ui.handoffBody.all().map(n=>n.textContent).join(" ");
  assert.match(copy,/可选方向.*技术 · 工作内容.*<b>Optional backend<\/b>.*加分项/);
  assert.equal(copy.split("Optional backend").length,2);
  assert.ok(ui.detail.all().some(n=>n.textContent.includes("2 条公开摘录")));
  assert.ok(copy.includes(job.url)&&copy.includes(today));
  assert.equal(ui.blob,undefined);
  ui.handoffDownload.click();
  const raw=await ui.blob.text();
  assert.deepEqual(JSON.parse(raw),require("../web/handoff.js").create(job,feed.syncs.demo));
  assert.doesNotMatch(raw,/PRIVATE|applied/);
  ui.handoffClose.click();assert.equal(ui.handoff.open,false);
  assert.deepEqual(storage,before);
  const empty=mount(new Map(),false,{...feed,jobs:[{...job,areaEvidence:[],technical:[]}]});
  empty.btn("detail","导出面试材料").click();
  assert.ok(empty.handoffBody.all().some(n=>n.textContent.includes("仅有岗位信息")));
  const failed=mount(new Map(),false,{...feed,syncs:{demo:{success:today,error:"failed"}}});
  assert.equal(failed.btn("detail","导出面试材料"),undefined);
  const withdrawn=mount(new Map(),false,{...feed,jobs:[{...job,withdrawn:today,missing:today}]},undefined,"#job="+job.key);
  assert.equal(withdrawn.btn("detail","导出面试材料"),undefined);
  assert.ok(withdrawn.detail.all().some(n=>n.className==="handoffUnavailable"));
});
const shortlistFor=(jobs,extra={})=>Shortlist.plan({jobs,state:Forge.blank(),syncs:{demo:{success:today}},
  match:j=>Matching.compare(j,Matching.prepare(Portfolio.empty())),now:Date.parse("2026-12-23T18:00:00Z"),...extra});
test("shortlist accounts for every record, prioritizes source freshness and excludes handled or elapsed openings",()=>{
  const rows=[{},{missing:today},{changed:true},{paused:true},{withdrawn:true},{higher:true},{limit:"Other"},
    {kind:"experience"},{board:"failed"},{board:"empty"},{board:"drop"},{window:"spring"},
    {deadline:{kind:"date",when:"2026-12-20"}},{conditions:[{type:"schedule",startMonth:"2026-11"}]},
    {window:"unknown"},{},{},{}].map((opts,i)=>shortJob(i+1,opts));
  const before=structuredClone(rows),state={...Forge.blank(),grad:"dec"};
  for(const [i,status] of ["saved","applied","later"].entries())state.records[rows[i+15].key]={status,date:today};
  const result=shortlistFor(rows,{state,syncs:{demo:{success:today},failed:{success:today,error:"partial"},
    drop:{success:today}},drops:{drop:{before:100,now:2}}});
  assert.deepEqual(result.pool.map(x=>x.job.id),[1,15]);
  const excluded=Object.values(result.groups).flat();
  assert.equal(new Set([...excluded,...result.pool.map(x=>x.job)]).size,rows.length);
  assert.equal(excluded.length+result.pool.length,rows.length);
  assert.deepEqual(result.groups.source.map(j=>j.id),[2,3,4,5,9,10,11]);
  assert.deepEqual(result.groups.restricted.map(j=>j.id),[6,7,8]);
  assert.equal(result.groups.handled.length,3);
  assert.deepEqual(result.groups.graduation.map(j=>j.id),[12]);
  assert.deepEqual(result.groups.timing.map(j=>j.id),[13,14]);
  assert.match(result.pool[1].time[1],/待核/);
  assert.deepEqual(rows,before);
});
test("shortlist scenarios use explicit windows and sponsorship, keeping academic boundaries uncertain",()=>{
  const times=["spring","summerTerm","june","july","student","fall","fallTerm","unknown","dec","winter"];
  const rows=times.map((window,i)=>shortJob(i+1,{window,kind:"intern"}));
  const june=shortlistFor(rows,{filters:{period:"june"}}),dec=shortlistFor(rows,{filters:{period:"dec"}});
  assert.deepEqual(june.groups.graduation.map(j=>j.window),["fall","fallTerm","dec"]);
  assert.deepEqual(dec.groups.graduation.map(j=>j.window),["spring","summerTerm","june","july"]);
  const split=Shortlist.scenarios({jobs:rows,state:{...Forge.blank(),grad:"dec"},syncs:{demo:{success:today}},
    filters:{kind:"intern",period:"june"},match:()=>({}),skipped:new Set([rows[7].key])});
  assert.deepEqual(split.june.map(j=>j.window),["spring","summerTerm","june","july"]);
  assert.deepEqual(split.dec.map(j=>j.window).sort(),["dec","fall","fallTerm"]);
  assert.deepEqual(split.both.map(j=>j.window).sort(),["student","winter"]);
  assert.equal(split.unknown,0);
  assert.deepEqual(rows.map(j=>Shortlist.timing(j,"june")[0]),[2,2,0,0,2,5,5,3,5,2]);
  assert.equal(Shortlist.timing({...rows[0],dateConflict:true},"dec")[0],3);
  assert.equal(Shortlist.timing(rows[6],"dec")[0],2);
  const yes="Sponsorship is available.";
  const jobs=[{}, {visaQuote:yes}, {noSponsorQuote:"Unable to sponsor."},{visaCaution:"Check authorization."},
    {visaQuote:yes,visaConflict:["Check wording."]},{visaQuote:yes,noSponsorQuote:"Not available."},
    {authQuote:"Must be authorized."}].map((spec,i)=>shortJob(i+1,spec));
  const run=visa=>shortlistFor(jobs,{filters:{visa}}).pool.map(x=>x.job.id).sort();
  assert.deepEqual(run("yes"),[2]);
  assert.deepEqual(run("omit"),[1,2,4,5,6,7]);
  assert.match(Shortlist.nextStep(shortlistFor(jobs.slice(-1)).items[0]),/许可条款/);
});
test("shortlist diversifies, distinguishes role options, genuine Python usage and profile evidence",()=>{
  const tech=kind=>[{kind,skills:["Python"],quote:"Use Python."}];
  const mission={area:"ai",kind:"work",quote:"Build AI agents."};
  const rows=[shortJob(1,{technical:tech("mention"),deadline:{kind:"date",when:"2026-12-25"}}),
    shortJob(2,{technical:tech("choice")}),shortJob(3,{areaEvidence:[{...mission,kind:"option"}]}),
    shortJob(4,{areaEvidence:[mission]}),shortJob(5,{company:" EXAMPLE   4 ",areaEvidence:[mission]}),
    shortJob(6,{technical:tech("required")}),shortJob(7,{technical:tech("work"),deadline:{kind:"date",when:"2026-12-27"}})];
  const basis=Matching.prepare({skills:"",entries:[experience("Deployed a Python service.")]});
  const run=area=>shortlistFor(rows,{filters:{area},match:j=>Matching.compare(j,basis)});
  const result=run("");
  assert.deepEqual(result.items.map(r=>r.job.id),[7,6,4,2,3]);
  assert.deepEqual(run("ai").items.map(r=>r.job.id),[4,3,5]);
  assert.deepEqual(run("python").pool.map(r=>r.job.id),[7,6,2]);
  assert.equal(run("backend").items.length,0);
  assert.match(Shortlist.nextStep(result.items[1]),/Course project.*Python/);
  const state=Forge.update(Forge.blank(),"demo:95",{status:"applied",note:"unrelated private note"},today);
  const item=shortlistFor([shortJob(8,{submission:[{kind:"annual",quote:"Twice a year."}]})],{state}).items[0];
  assert.match(item.flags.join(" "),/已投 1 条/);
  assert.ok(!JSON.stringify(item).includes("unrelated private note"));
  assert.match(Shortlist.nextStep(item),/投递次数/);
});
test("temporary scope preserves the first choice, skips, restrictions and private notes across switches",()=>{
  const jobs=[
    shortJob(71,{areas:["ai"]}),
    shortJob(72,{title:"Embedded Software Engineer",technical:[{kind:"work",skills:["Python"],quote:"Build Python tools."}]}),
    shortJob(73,{technical:[{kind:"choice",skills:["Python"],quote:"Use C++ or Python <b>literally</b>."}]}),
    shortJob(74,{technical:[{kind:"preferred",skills:["Python"],quote:"Python is a plus."}]}),
    shortJob(75,{areas:["backend"],higher:true})
  ];
  const data={jobs,boards:{demo:"Example"},syncs:{demo:{success:today}}};
  const state=Forge.update(Forge.blank(),jobs[3].key,{status:"applied",resume:"PRIVATE",note:"PRIVATE"},today);
  const before=JSON.stringify(state),storage=new Map([["careerforge:v1",before]]);
  const ui=mount(storage,false,data);
  const seen=()=>ui.shortList.children.map(n=>n.attrs["data-key"]);
  const preview=()=>ui.shortExpansion.all().map(n=>n.textContent).join(" ");
  const python=()=>ui.shortExpansion.all().find(n=>n.attrs["data-add-area"]==="python");
  ui.shortOpen.click();ui.shortArea.value="ai";ui.shortArea.onchange();
  assert.deepEqual(seen(),["demo:71"]);
  assert.match(ui.shortSignal.textContent,/Python.*2 条/);
  ui.shortExpand.click();
  assert.match(preview(),/嵌入式或固件/);assert.match(preview(),/Python <b>literally<\/b>/);
  assert.doesNotMatch(preview(),/PRIVATE|Python is a plus|Software Engineer 75/);
  const stale=python();stale.click();
  assert.equal(ui.shortArea.value,"ai");
  assert.equal(ui.shortRevert.hidden,false);
  assert.equal(ui.shortExpand.hidden,true);
  assert.equal(seen()[0],"demo:72");
  assert.deepEqual(new Set(seen()),new Set(["demo:71","demo:72","demo:73"]));
  ui.btn("shortDetails","本轮略过").click();
  assert.equal(seen().includes("demo:72"),false);
  ui.shortRevert.click();
  assert.deepEqual(seen(),["demo:71"]);
  assert.match(ui.shortSignal.textContent,/Python.*1 条/);
  ui.shortExpand.click();stale.click();
  assert.equal(ui.shortExpansion.hidden,false);
  const fresh=python();fresh.click();
  assert.deepEqual(seen(),["demo:73","demo:71"]);
  ui.shortUndo.click();
  assert.equal(seen().length,3);
  ui.shortClose.click();ui.shortOpen.click();
  assert.equal(ui.shortRevert.hidden,false);
  assert.equal(storage.get("careerforge:v1"),before);
  ui.btn("shortDetails","加入待投").click();
  assert.equal(Forge.read(storage.get("careerforge:v1")).records["demo:72"].status,"saved");
  ui.shortRevert.click();
  assert.deepEqual(seen(),["demo:71"]);
  assert.match(ui.shortSignal.textContent,/Python.*1 条/);
  assert.deepEqual(Forge.read(storage.get("careerforge:v1")),Forge.update(state,"demo:72",{status:"saved"},today));
});
test("shortages explain real exclusions without broadening filters or fabricating a direction",()=>{
  const jobs=[shortJob(81,{areas:["ai"]}),shortJob(82,{areas:["backend"],noSponsorQuote:"Cannot sponsor."})];
  const storage=new Map(),ui=mount(storage,false,{jobs,boards:{demo:"Example"},syncs:{demo:{success:today}}});
  ui.shortOpen.click();
  ui.shortArea.value="ai";ui.shortArea.onchange();
  ui.shortVisa.value="yes";ui.shortVisa.onchange();
  assert.match(ui.shortSignal.textContent,/担保筛选 2 条.*Explore.cmd/);
  ui.shortExpand.click();
  assert.equal(ui.shortAudit.hidden,false);
  assert.equal(ui.shortExpansion.hidden,true);
  assert.equal(ui.shortVisa.value,"yes");
  assert.equal(ui.shortArea.value,"ai");
  assert.equal(ui.shortRevert.hidden,true);
  ui.shortWhy.click();
  ui.shortVisa.value="omit";ui.shortVisa.onchange();
  ui.btn("shortDetails","本轮略过").click();
  assert.match(ui.shortSignal.textContent,/本轮已略过 1 条.*撤销/);
  ui.shortUndo.click();
  assert.equal(ui.shortList.children[0].attrs["data-key"],"demo:81");
  assert.equal(storage.size,0);
});
test("shortlist preview, undo and pagination leave preferences untouched, only an explicit save writes",()=>{
  const jobs=Array.from({length:12},(_,i)=>shortJob(100+i));
  const data={jobs,boards:{demo:"Example"},syncs:{demo:{success:today}}};
  const initial=Forge.update({...Forge.blank(),grad:"spring"},jobs[0].key,{note:"keep note",resume:"Original"},today);
  const before=JSON.stringify(initial),storage=new Map([["careerforge:v1",before]]);
  const ui=mount(storage,false,data),shown=()=>ui.shortList.children.map(x=>x.attrs["data-key"]);
  ui.shortOpen.click();
  const group=shown();
  assert.equal(group.length,5);
  ui.shortBatch.click();
  assert.ok(shown().every(key=>!group.includes(key)));
  ui.shortUndo.click();
  assert.deepEqual(shown(),group);
  ui.btn("shortDetails","本轮略过").click();
  assert.ok(!shown().includes(group[0]));
  ui.shortPeriod.value="dec";ui.shortPeriod.onchange();
  ui.shortWhy.click();
  assert.equal(ui.shortAudit.hidden,false);
  ui.shortWhy.click();
  ui.shortNext.click();ui.shortPrev.click();
  assert.equal(storage.get("careerforge:v1"),before);
  const original=ui.btn("shortDetails","加入待投");
  original.click();
  original.click();
  const after=Forge.read(storage.get("careerforge:v1"));
  assert.deepEqual(after,Forge.update(initial,group[0],{status:"saved"},today));
  assert.ok(!shown().includes(group[0]));
  ui.shortClose.click();ui.shortOpen.click();
  storage.set("careerforge:v1",before);
  const stale=mount(storage,false,data);
  stale.shortOpen.click();
  storage.set("careerforge:v1",JSON.stringify(after));
  stale.btn("shortDetails","加入待投").click();
  assert.match(stale.shortNote.textContent,/保存失败/);
  assert.deepEqual(Forge.read(storage.get("careerforge:v1")),after);
  const denied=mount(new Map(),true,data);
  denied.shortOpen.click();
  denied.btn("shortDetails","加入待投").click();
  assert.match(denied.shortNote.textContent,/保存失败/);
});
test("local links only accept a complete key present in this catalog",()=>{
  const one={key:"xgh-example:1234",title:"Similar title"};
  const two={key:"ash-example:003b10a5-9393-4000-8044-100100100101",title:one.title};
  const index=new Map([one,two].map(j=>[j.key,j]));
  for(const job of [one,two]){
    assert.equal(Forge.linkedJob(Forge.jobHash(job.key),index),job);
    assert.equal(Forge.linkedJob("#job="+encodeURIComponent(job.key),index),job);
  }
  for(const fragment of ["","1234",one.title,"other:1234","%ZZ","%253A","../../folder",
                        one.key+"&from=profile","file:///test/example","javascript:example()","x".repeat(512)])
    assert.equal(Forge.linkedJob("#job="+fragment,index),null);
  assert.equal(Forge.linkedJob("#history",index),undefined);
  for(const key of ["foo","<bad>:1","sample:0","invalid key:1",123])assert.equal(Forge.jobHash(key),"");
});
test("opening a local bookmark keeps saved status, existing notes and visit history intact",()=>{
  const sample=jobs.find(j=>!j.higher&&!j.limit&&!j.missing);
  const entry=Forge.update(blank,sample.key,{status:"applied",note:"A private draft"},today);
  const before=JSON.stringify(entry),storage=new Map([["careerforge:v1",before]]);
  const fixture={jobs:[sample],syncs:{},boards:{[sample.board]:sample.company}};
  const open=hash=>mount(storage,false,fixture,undefined,hash);
  const page=open(Forge.jobHash(sample.key));
  assert.equal(page.detail.all().find(n=>n.tag==="a").href,sample.url);
  assert.equal(page.detail.all().find(n=>n.tag==="textarea").value,"A private draft");
  assert.ok(page.btn("detail","改回待投"));
  page.btn("detail","取消定位").click();
  assert.equal(page.testLocation.hash,"");
  page.btn("detail","定位此岗").click();
  assert.equal(page.testLocation.hash,Forge.jobHash(sample.key));
  assert.ok(!page.testLocation.href.includes("draft"));
  const missing=open("#job=other:123");
  assert.equal(missing.unavailableJob.open,true);
  assert.equal(storage.get("careerforge:v1"),before);
});
test("temporary pins survive filtering, never replace a fourth role and clear without editing the notebook",()=>{
  const first=jobs.find(j=>!j.higher&&!j.limit&&!j.missing);
  const roles=Array.from({length:13},(_,n)=>({...first,company:"Example",board:"demo",id:1001+n,
    key:"demo:"+(1001+n),location:"City "+n,title:"Same Engineer"}));
  const data={jobs:roles,boards:{demo:"Example"},syncs:{}};
  const saved=Forge.visit(Forge.update(blank,roles[12].key,{status:"saved",note:"private note"},today),roles[10].key);
  const storage=new Map([["careerforge:v1",JSON.stringify(saved)]]);
  const ui=mount(storage,false,data);
  const nodes=(root,css)=>root.all().filter(x=>x.className===css);
  const pin=()=>nodes(ui.detail,"comparePin")[0];
  const search=s=>{ui.search.value=s;ui.search.oninput();};
  const candidates=()=>nodes(ui.compareList,"compareCandidate");
  const headers=()=>nodes(ui.compareSheet,"cmpHeading");
  const select=s=>{ui.compareSource.value=s;ui.compareSource.onchange();};
  const filter=s=>{ui.compareSearch.value=s;ui.compareSearch.oninput();};
  const note=ui.detail.all().find(el=>el.tag==="textarea");
  note.value="still here";note.oninput();
  const previous=[...storage];
  pin().click();
  assert.equal(pin().attrs["aria-pressed"],"true");
  assert.equal(ui.compareCount.textContent,"1");
  assert.equal(nodes(ui.list,"compareMark").filter(x=>!x.hidden).length,1);
  nodes(ui.detail,"compareQuick")[0].click();
  assert.equal(ui.comparePanel.open,true);
  assert.equal(candidates().length,7);
  ui.compareNext.click();assert.equal(candidates().length,4);
  ui.comparePrior.click();assert.equal(candidates().length,7);
  filter("no results");assert.equal(candidates().length,0);
  filter("");select("saved");assert.equal(candidates().length,1);
  candidates()[0].click();
  assert.equal(headers().length,2);
  const count=ui.compareSheet.all().filter(x=>x.tag==="tr").length;
  ui.compareDiff.checked=true;ui.compareDiff.onchange();
  assert.ok(ui.compareSheet.all().filter(x=>x.tag==="tr").length<count);
  assert.ok(ui.compareSheet.all().some(x=>x.textContent==="待投"));
  assert.ok(ui.compareSheet.all().every(x=>!String(x.textContent).includes("private note")));
  ui.comparePick.click();select("recent");filter("1011");
  candidates()[0].click();assert.equal(headers().length,3);
  ui.compareClose.click();
  assert.equal(ui.detail.all().find(el=>el.tag==="textarea"),note);
  assert.equal(note.value,"still here");
  search("1008");pin().click();
  assert.match(ui.compareNotice.textContent,/已选 3/);
  assert.equal(headers().length,3);
  assert.equal(pin().attrs["aria-pressed"],"false");
  nodes(ui.compareSheet,"cmpRemove")[1].click();
  assert.equal(headers().length,2);
  ui.compareClose.click();
  pin().click();
  assert.equal(ui.compareCount.textContent,"3");
  assert.equal(pin().attrs["aria-pressed"],"true");
  ui.compareOpen.click();
  assert.equal(mount(storage,false,data).compareCount.hidden,true);
  ui.compareClear.click();
  assert.equal(ui.comparePanel.open,false);
  assert.equal(ui.compareCount.hidden,true);
  assert.deepEqual([...storage],previous);
});
test("independent official fields retain source, original units, conflicting text and heading origin",()=>{
  const base=jobs.find(j=>!j.limit&&!j.higher&&!j.missing);
  const role={...base,source:"Lever",workplace:{mode:"conflict",evidence:[
    {mode:"onsite",source:"tag",quote:"#LI-Onsite"},{mode:"hybrid",source:"field",quote:"hybrid"}]},
    boardPay:[{currency:"USD",unit:"hour",interval:"per-hour-wage",source:"salaryRange",low:"47",high:"47"}],
    pay:[{unit:"hour",low:"46",high:"46",quote:"Our stated wage is $46/hour."}],
    technical:[{kind:"preferred",heading:"Nice to have:",headingSource:"list",skills:["Redis"],quote:"Experience with Redis."}]};
  const ui=mount(new Map(),false,{jobs:[role],boards:{[role.board]:role.company},syncs:{}});
  const lines=ui.detail.all().map(el=>el.textContent).join(" ");
  for(const piece of ["办公方式有冲突","招聘板办公方式","hybrid","#LI-Onsite","两处薪资待核",
                       "Lever 薪资字段","USD · per-hour-wage","$47 / 小时","$46/hour","招聘板栏目 · Nice to have:"]){
    assert.ok(lines.includes(piece),piece);
  }
  assert.ok(ui.list.all().some(el=>el.textContent==="两处薪资待核"));
});
test("two internship periods and both sides of a degree preference are shown as literal evidence",()=>{
  const first=jobs.find(j=>!j.higher&&!j.limit&&!j.missing);
  const quote="Bachelor’s degree in computing.";
  const role={...first,quote,reviewed:null,degree:{status:"bachelor",evidence:[
    {kind:"bachelor",source:"description",quote},{kind:"preferred",source:"description",quote:"We prefer a graduate degree."}]},
    conditions:["May 17 - August 6","May 24 - August 13"].map(quote=>({type:"schedule",quote,issue:"different"}))};
  const ui=mount(new Map(),false,{jobs:[role],boards:{[role.board]:role.company},syncs:{}});
  ui.conditionMode.value="bachelor";ui.conditionMode.oninput();
  const proof=ui.detail.all().filter(el=>el.className?.includes("studyProof"));
  assert.equal(proof.length,2);
  assert.ok(proof.every(el=>el.open));
  const notes=ui.detail.all().filter(el=>el.tag==="blockquote").map(el=>el.textContent);
  assert.equal(notes.filter(q=>q===quote).length,1);
  assert.ok(notes.includes("We prefer a graduate degree."));
  assert.ok(notes.includes("May 17 - August 6")&&notes.includes("May 24 - August 13"));
  assert.ok(ui.list.all().some(el=>el.textContent==="实习日期有不同版本"));
});
test("preview, per-record choice, pagination, separate export and undo use the original state",async()=>{
  let previous=Forge.blank(),incoming=Forge.blank();
  for(let i=1;i<=12;i++){
    previous=Forge.update(previous,"sample:"+i,{status:"applied",note:"local "+i},today);
    incoming=Forge.update(incoming,"sample:"+i,{status:"saved",note:"<point>"+i},today);
  }
  incoming=Forge.update(incoming,"demo:99",{status:"later"},today);
  const raw=JSON.stringify(previous),storage=new Map([[localKey,raw]]),ui=mount(storage);
  ui.settings.click();
  ui.restore.files=[jsonFile(incoming)];
  await ui.restore.onchange();
  assert.equal(storage.get(localKey),raw);
  assert.equal(ui.conflictList.children.length,10);
  const select=()=>{
    const checkbox=ui.conflictList.children[0].all().find(n=>n.tag==="input");
    checkbox.checked=true;checkbox.onchange();
  };
  select();ui.nextConflict.click();select();
  assert.equal(ui.conflictList.children.length,2);
  ui.prevConflict.click();
  assert.equal(ui.conflictList.children[0].all().find(n=>n.tag==="input").checked,true);
  assert.match(ui.restoreDecision.textContent,/替换 2 条/);
  ui.downloadRestore.click();
  assert.equal(storage.get(localKey),raw);
  const standalone=Forge.read(await ui.blob.text());
  assert.equal(standalone.records["sample:1"].note,"<point>1");
  assert.equal(standalone.records["sample:11"].status,"saved");
  assert.equal(standalone.records["sample:2"].date,today);
  assert.equal(standalone.records["demo:99"].status,"later");
  ui.applyRestore.click();
  assert.deepEqual(Forge.read(storage.get(localKey)),standalone);
  assert.equal(ui.undoRestore.hidden,false);
  ui.undoRestore.click();
  assert.deepEqual(Forge.read(storage.get(localKey)),previous);
});

test("cancelled reads, quota errors and an intervening writer cannot partially apply a backup",async()=>{
  const old=Forge.update(blank,jobs[0].key,{status:"saved"},today);
  const incoming=Forge.update(blank,jobs[1].key,{status:"later"},today);
  const store=new Map([[localKey,JSON.stringify(old)]]),ui=mount(store);
  ui.settings.click();
  let finish;
  ui.restore.files=[{size:100,text:()=>new Promise(resolve=>{finish=resolve;})}];
  const loading=ui.restore.onchange();
  ui.close.click();
  finish(JSON.stringify(incoming));
  await loading;
  assert.equal(ui.restoreReview.hidden,true);
  ui.settings.click();ui.restore.files=[jsonFile(incoming)];await ui.restore.onchange();
  ui.cancelRestore.click();
  assert.deepEqual(Forge.read(store.get(localKey)),old);
  ui.restore.files=[jsonFile(incoming)];await ui.restore.onchange();
  store.set=()=>{throw new Error("full");};
  ui.applyRestore.click();
  assert.match(ui.result.textContent,/没有覆盖/);
  assert.equal(ui.restoreReview.hidden,false);
  ui.export.click();
  assert.deepEqual(Forge.read(await ui.blob.text()),old);
  delete store.set;
  store.set(localKey,"another window");
  ui.applyRestore.click();
  assert.equal(store.get(localKey),"another window");
  assert.equal(ui.undoRestore.hidden,true);
});

test("undo does not overwrite a different window or revive a closed transfer",async()=>{
  const store=new Map(),ui=mount(store);
  ui.settings.click();
  ui.restore.files=[jsonFile(Forge.update(blank,jobs[0].key,{status:"later"},today))];
  await ui.restore.onchange();ui.applyRestore.click();
  store.set(localKey,"intervening");
  ui.undoRestore.click();
  assert.match(ui.result.textContent,/无法安全撤销/);
  assert.equal(store.get(localKey),"intervening");
  ui.close.click();ui.settings.click();
  assert.equal(ui.undoRestore.hidden,true);
});

test("packaged page: only this posting's application policy is shown beside local history",()=>{
  const data=JSON.parse(mount(new Map()).feed.textContent);
  const make=(id,board="sample")=>({...Forge.filter(data.jobs,blank,opt)[0],id,board,key:board+":"+id,
    company:"Sample",related:[],submission:[],url:"https://job-boards.greenhouse.io/"+board+"/jobs/"+id});
  const raw="Candidates may submit no more than 3 applications in any 90 days.";
  const limited={...make(1),submission:[{kind:"limit",count:3,span:90,unit:"day",quote:raw}]};
  const advice={...make(2),submission:[{kind:"multiple",quote:"Choose your top three roles."}]};
  const other=make(3,"other-board");
  const list=[limited,advice,other];
  assert.deepEqual(Forge.filter(list,blank,{...opt,conditionMode:"applicationLimit"}),[limited]);
  assert.deepEqual(Forge.filter(list,blank,{...opt,conditionMode:"submission"}),[limited,advice]);
  let state=Forge.update(Forge.blank(),advice.key,{status:"applied",note:"hidden"},today);
  state=Forge.update(state,other.key,{status:"applied"},today);
  state=Forge.update(state,"sample:99",{status:"saved"},today);
  const store=new Map([["careerforge:v1",JSON.stringify(state)]]);
  const ui=mount(store,false,{...data,jobs:list,syncs:{},reports:[]});
  const proof=ui.detail.all().find(x=>x.className?.includes("submissionProof"));
  const text=proof.all().map(x=>x.textContent).join(" ");
  assert.match(text,/90 天内最多 3 份申请/);
  assert.match(text,/另有 已投 1 · 待投 1/);
  assert.ok(text.includes(raw)&&!text.includes("hidden"));
  const links=proof.all().filter(x=>x.className==="otherPosting");
  assert.equal(links.length,2);
  assert.equal(links[1].disabled,true);
  links[0].click();
  assert.equal(ui.detail.all().find(x=>x.tag==="a").href,advice.url);
  assert.ok(!ui.detail.all().some(x=>x.textContent===raw));
  assert.deepEqual(Forge.read(store.get("careerforge:v1")).records,state.records);
});

test("packaged page: resolved work location keeps the original field and corroborating quote",()=>{
  const data=JSON.parse(mount(new Map()).feed.textContent);
  const location="Austin, TX, United States";
  const row={...Forge.filter(data.jobs,blank,opt)[0],location,
    locationEvidence:{primary:"In-Office",office:location,source:"title",quote:"Austin, TX"}};
  const ui=mount(new Map(),false,{...data,jobs:[row]});
  ui.search.value="Austin";ui.search.oninput();
  const proof=ui.detail.all().find(x=>x.className==="officeProof");
  assert.ok(proof.all().some(x=>x.textContent.includes("In-Office")&&x.textContent.includes(location)));
  assert.ok(proof.all().some(x=>x.textContent.includes("职位标题")&&x.textContent.includes("Austin, TX")));
});

test("packaged page: pay periods, exceptions and office warnings remain readable as text",()=>{
  const data=JSON.parse(mount(new Map()).feed.textContent);
  const quote="Active US security clearance is beneficial but not required.";
  const original="Hourly rate for NY roles $44 to $55 per hour.";
  const proof="This position is remote.";
  const row={...Forge.filter(data.jobs,blank,opt)[0],
    workplace:{mode:"conflict",evidence:[{source:"description",quote:proof,mode:"remote"},
      {source:"tag",quote:"#LI-HYBRID",mode:"hybrid"}]},
    pay:[{unit:"hour",low:"44",high:"55",quote:original,market:"NY"},{issue:"需核对",quote:"Salary $12,0000"}],
    conditions:[{type:"clearance",quote}]};
  const ui=mount(new Map(),false,{...data,jobs:[row]});
  const content=ui.detail.all().map(x=>x.textContent);
  for(const text of [quote,original,proof,"#LI-HYBRID","$44 – $55 / 小时","需核对","办公方式有冲突"])
    assert.ok(content.includes(text),text);
  ui.workMode.value="remote";ui.workMode.oninput();
  assert.equal(ui.detail.hidden,true);
  ui.resetConditions.click();
  assert.equal(ui.detail.hidden,false);
  assert.equal(ui.workMode.value,"");
});
test("packaged page: save, reload, apply manually, add note and restore into fresh browser",async()=>{
  const storage=new Map();
  let page=mount(storage);
  const first=page.detail.all().find(x=>x.tag==="a");
  const catalog=JSON.parse(page.feed.textContent);
  const visible=Forge.filter(catalog.jobs,blank,opt);
  assert.equal(first.href,visible[0].url);
  const hosts={Greenhouse:"job-boards.greenhouse.io",Lever:"jobs.lever.co",Ashby:"jobs.ashbyhq.com",
    SmartRecruiters:"jobs.smartrecruiters.com"};
  for(const j of catalog.jobs){
    const link=new URL(j.url);
    assert.equal(link.protocol,"https:");
    assert.equal(link.host,hosts[j.source]);
    assert.equal(link.username+link.password+link.search+link.hash,"");
    const parts=link.pathname.split("/");
    assert.match(parts[1],/^[a-zA-Z0-9_.-]+$/);
    assert.deepEqual(parts.slice(2),j.source==="Greenhouse"?["jobs",String(j.id)]:[String(j.id)]);
  }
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
  assert.equal(fresh.restoreReview.hidden,false);
  fresh.applyRestore.click();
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

test("US postings expose the source date, contract discrepancy and pool restriction separately",()=>{
  const example={...jobs[0],kind:"intern",source:"SmartRecruiters",window:"unknown",published:"2026-12-22",
    higher:false,missing:null,limit:"",changed:false,indexed:false,
    levelEvidence:{source:"metadata",field:"typeOfEmployment.id",quote:"permanent"}};
  assert.equal(Forge.publication(example,new Date(2026,11,27).getTime()).field,"releasedDate");
  assert.equal(Forge.contractReview(example),true);
  assert.equal(Forge.contractReview({...example,kind:"grad"}),false);
  assert.equal(Forge.contractReview({...example,source:"Greenhouse"}),false);
  assert.match(Forge.levelLabel(example.levelEvidence),/待核/);
  const pool={...example,limit:"人才储备 · 即时空缺待核"};
  assert.equal(Forge.filter([example,pool],blank,{...opt,platform:"SmartRecruiters"}).length,1);
  assert.equal(Forge.filter([example,pool],blank,{...opt,platform:"SmartRecruiters",more:true}).length,2);
});

test("overview shortcuts rotate, preserve application state and clear individual filters",()=>{
  const data=JSON.parse(mount(new Map()).feed.textContent);
  const live=Forge.filter(data.jobs,blank,opt).slice(0,3).map((row,i)=>({...row,company:"Demo "+i,
    first:today,window:"year",deadline:null,visaQuote:"Example"}));
  const reports=[{day:today,end:today,success:1,expected:1,seen:3,failed:0,duplicates:0,
    events:{new:live.map(j=>j.key)}}];
  const store=new Map(),ui=mount(store,false,{...data,jobs:live,reports,syncs:{}});
  assert.equal(ui.focusRow.hidden,false);
  assert.equal(ui.focusCount.textContent,"1 / 3");
  assert.equal(ui.reportDetails.hidden,true);
  ui.nextFocus.click();
  assert.match(ui.focusRole.textContent,/Demo 1/);
  ui.focusJob.click();
  assert.equal(ui.detail.all().find(x=>x.tag==="a").href,live[1].url);
  assert.deepEqual(Forge.read(store.get("careerforge:v1")).records,{});
  ui.priorFocus.click();
  assert.match(ui.focusRole.textContent,/Demo 0/);
  ui.reportToggle.click();
  assert.equal(ui.reportDetails.hidden,false);
  ui.quickChanges.children[0].click();
  assert.equal(ui.focusRow.hidden,true);
  assert.equal(ui.activeFilters.hidden,false);
  ui.alljobs.click();
  assert.equal(ui.focusRow.hidden,false);
  ui.area.value="backend";ui.area.oninput();
  ui.workMode.value="hybrid";ui.workMode.oninput();
  ui.activeFilters.children[0].click();
  assert.equal(ui.area.value,"");
  assert.equal(ui.workMode.value,"hybrid");
  ui.activeFilters.children.at(-1).click();
  assert.equal(ui.activeFilters.hidden,true);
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

test("a short feed warns without reporting a full success or losing the old listing",()=>{
  const j=jobs[0];
  const report={day:"2026-12-26",success:1,expected:1,seen:3,failed:0,duplicates:0,
                end:"2026-12-26",drops:{[j.board]:{before:24,now:3}},events:{}};
  const ui=mount(new Map(),false,{boards:{[j.board]:j.company},syncs:{},jobs:[j],reports:[report]});
  assert.match(ui.syncinfo.textContent,/数量异常/);
  assert.match(ui.explain.textContent,/24 → 3/);
  assert.ok(ui.detail.all().some(x=>x.textContent.includes("已保留旧记录")));
  assert.equal(ui.list.children.length,1);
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
  page.applyRestore.click();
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

const Portfolio=require("../web/profile.js");
const Reader=require("../web/reader.js");
const Documents=require("./documents.cjs");
test("DOCX reads an exact bounded main part, checking CRC and rejecting duplicate or encrypted data",async()=>{
  const bytes=await Reader.documentBytes(Documents.docx(undefined,{compress:false}));
  assert.equal(Buffer.from(bytes).toString(),Documents.sample);
  let supportsRaw=true;
  try{new DecompressionStream("deflate-raw");}catch{supportsRaw=false;}
  if(supportsRaw){
    const inflated=await Reader.documentBytes(Documents.docx());
    assert.deepEqual(Buffer.from(inflated),Buffer.from(bytes));
  }
  const bad=Documents.docx(undefined,{compress:false});
  bad[50]^=4;
  const broken=Documents.docx();
  broken.writeUInt32LE(0xfffffffe,broken.length-6);
  for(const b of [bad,broken,broken.subarray(0,12),Documents.docx("abc",{name:"../word/document.xml"}),
    Documents.docx("a".repeat(3000000)),Documents.docx("a".repeat(3000000),{size:20}),
    Documents.docx("abc",{repeat:true}),Documents.docx("abc",{flags:1})]){
    await assert.rejects(Reader.documentBytes(b));
  }
});
test("reader rejects blanks, strips controls and caps total text",()=>{
  assert.equal(Reader.normalize("中文\u202d ＪＳ\n \nTypeScript\n"),"中文 JS\nTypeScript");
  assert.throws(()=>Reader.normalize("\n • －－\n"),/没有读到/);
  assert.throws(()=>Reader.normalize("a".repeat(80001)),/过长/);
});
const Matching=require("../web/match.js");
const sampleJD=(patch={})=>({...jobs[0],skills:["Python","Java","PostgreSQL","React","Git"],
  technical:[
    {kind:"choice",skills:["Python","Java"],quote:"Proficiency in Python or Java."},
    {kind:"required",skills:["PostgreSQL"],quote:"PostgreSQL is required."},
    {kind:"preferred",skills:["React"],quote:"React is preferred."},
    {kind:"mention",skills:["Git"],quote:"We support the Git community."}
  ],...patch});
const experience=(body,title="Course project")=>({type:"项目",org:"Example",title,when:"2026",body});

test("canonical aliases and exact tokens avoid JavaScript, Go verbs and substring errors",()=>{
  assert.deepEqual(Matching.terms("JavaScript, Go, PostgreSQL / Postgres, C++17, Node.js, React Native, K8s, C#."),
    ["JavaScript","Go","PostgreSQL","C++","Node.js","React Native","Kubernetes","C#"]);
  assert.deepEqual(Matching.terms("go and react to rust. Go-to-market. Spark Fun. C-suite. Enjoy the rest."),[]);
  assert.deepEqual(Matching.terms("使用Python、Postgres和Redis实现API"),["Python","PostgreSQL","Redis"]);
  assert.deepEqual(Matching.listed("java, go, JS, Postgres, JavaScript"),["Java","Go","JavaScript","PostgreSQL"]);
  assert.deepEqual(Matching.listed("Java, No Python experience, 计划学习 Go, NodeJS"),["Java","Node.js"]);
  const js=sampleJD({skills:["JavaScript"],title:"Intern",company:"GoFundMe"});
  for(const search of ["java","go","JS","javascript"]){
    assert.equal(Forge.filter([js],blank,{...opt,search}).length,Number(["JS","javascript"].includes(search)));
  }
  assert.equal(Forge.filter([sampleJD()],blank,{...opt,search:"Postgres"}).length,1);
});
test("personal evidence keeps alternatives, explicit requirements and project quotes distinct",()=>{
  const basis=Matching.prepare({skills:"SQL,Python, Git",entries:[
    experience("Built a React app. I did not use Postgres. I want to learn Java. https://example.test/Postgres"),
    experience("用 Python 处理订单。计划学习 Java。","订单处理")
  ]});
  const result=Matching.compare(sampleJD(),basis);
  assert.equal(result.rank,0);
  assert.deepEqual(result.toCheck,["PostgreSQL"]);
  assert.deepEqual(result.fromEntries,["Python","React"]);
  assert.deepEqual(result.personal,["Python"]);
  assert.equal(result.entries[0].title,"订单处理");
  assert.equal(result.entries[0].quote,"用 Python 处理订单");
  const separate=Matching.prepare({skills:"",entries:[experience("Built in Java. Used PostgreSQL for storage.")]});
  assert.deepEqual(Matching.compare(sampleJD(),separate).entries[0].quotes,["Built in Java.","Used PostgreSQL for storage."]);
  for(const patch of [{changed:true},{missing:"2026-12-26"},{withdrawn:"2026-12-26"},{paused:true}]){
    const old=Matching.compare(sampleJD(patch),basis);
    assert.equal(old.rank,4);
    assert.deepEqual(old.overlap,[]);
  }
});
test("sorting by experience cannot promote stale or incompatible roles above active ones",()=>{
  const exact=sampleJD({window:"unknown"}),other=sampleJD({window:"year",technical:[],skills:["Redis"]});
  const basis=Matching.prepare({skills:"",entries:[experience("Built Python web services.")]});
  const match=j=>Matching.compare(j,basis);
  const input=[{...exact,changed:true},{...exact,limit:"限 2028 届"},other,exact];
  const options={...opt,more:true,order:"evidence"};
  const rows=Forge.filter(input,blank,options,match);
  assert.equal(rows[0],exact);
  assert.equal(rows[1],other);
  assert.deepEqual(Forge.filter([other,exact],blank,{...options,matchMode:"entry"},match),[exact]);
  assert.equal(Forge.filter([other,exact],blank,options)[0],other);
});
const fakeFile=(name,text)=>Object.assign(new Blob([text]),{name});
test("backup inspection validates both formats without importing either or displaying personal text",async()=>{
  const file=await Portfolio.attach(fakeFile("test.pdf","%PDF-test"),"demo v1");
  const profile={...Portfolio.empty(),name:"Private Name",primary:file.label,files:[file]};
  const record=Forge.update(blank,jobs[0].key,{status:"applied",note:"private note",resume:"missing-label"},today);
  const storage=new Map(),ui=mount(storage);
  ui.settings.click();
  async function inspect(...files){
    ui.backupFiles.files=files;
    await ui.backupFiles.onchange();
    return ui.auditSummary.all().map(n=>n.textContent).join(" ");
  }
  const text=await inspect(jsonFile(record),jsonFile(profile));
  assert.match(text,/结构检查通过/);
  assert.match(text,/1 个未找到同名文件/);
  assert.doesNotMatch(text,/Private Name|private note|missing-label|demo v1/);
  assert.match(await inspect(jsonFile(profile),jsonFile(profile)),/最多选择/);
  assert.match(await inspect(jsonFile({...profile,primary:"wrong"})),/文件不完整/);
  assert.match(await inspect(new Blob(["not json"])),/未修改/);
  assert.match(await inspect({size:40*1024*1024}),/未修改/);
  ui.restore.files=[jsonFile(profile)];
  await ui.restore.onchange();
  assert.match(ui.result.textContent,/这是个人资料备份/);
  assert.equal(ui.restoreReview.hidden,true);
  assert.equal(storage.size,0);
});
const fakeResume=fakeFile("sample.pdf","%PDF-1.4 mock data only\n%%EOF");
test("resume extraction suggests specific evidence, ignoring links, negations, and future plans",()=>{
  const found=Matching.resumeCandidates(
    "Email: java@example.test\nSkills: Python3\nBuilt Python services with Postgres.\n"+
    "Did not use Java.\nI want to learn Rust.\nhttps://example.test/React\n熟悉 TypeScript。计划学习 Go。");
  assert.deepEqual(found.map(n=>n.skill),["Python","PostgreSQL","TypeScript"]);
  assert.equal(found[0].quote,"Built Python services with Postgres.");
  const long=Matching.resumeCandidates("a ".repeat(250)+"C++ and Swift "+"t ".repeat(300));
  assert.equal(long.length,2);
  assert.ok(long.every(n=>n.quote.length<=220&&n.quote.includes(n.skill)));
});
test("comparison uses only confirmed quotes, scores alternatives once and withholds stale advice",()=>{
  const file=(label,text)=>({label,evidence:Matching.resumeCandidates(text)});
  const files=[file("Both","Python, Java"),file("One","Java"),file("Preferred","Python, React"),
               file("Required","PostgreSQL"),file("PostgreSQL","Git")];
  const basis=Matching.prepare({skills:"",entries:[],files});
  const result=Matching.compare(sampleJD(),basis);
  assert.deepEqual(result.versions.map(r=>r.label),["Required","Preferred","Both","One"]);
  assert.deepEqual(result.versions.map(r=>r.leading),[true,false,false,false]);
  assert.deepEqual(result.versions[2].counts,result.versions[3].counts);
  assert.deepEqual(result.overlap,[]);
  assert.deepEqual(result.toCheck,["PostgreSQL"]);
  const tie=Matching.compare(sampleJD(),Matching.prepare({skills:"",entries:[],files:files.slice(0,2)}));
  assert.ok(tie.versions.every(f=>f.leading));
  for(const patch of [{missing:"2026-01-01"},{withdrawn:true},{paused:true},{changed:true},{technical:[]}]){
    assert.deepEqual(Matching.compare(sampleJD(patch),basis).versions,[]);
  }
});
test("reviewed evidence is validated on backup import and old profiles still load",async()=>{
  const file=await Portfolio.attach(fakeResume,"Test");
  const base={...Portfolio.empty(),primary:file.label,files:[file]};
  assert.deepEqual(Portfolio.validate(base),base);
  const row={skill:"Python",quote:"Worked with Python",source:"manual"};
  file.evidence=[row];
  assert.deepEqual(Portfolio.validate(base),base);
  for(const bad of [null,[row,row],[{...row,skill:"Java"}],[{...row,quote:"No Python."}],
    [{...row,source:"url"}],[{...row,quote:"Python "+"A".repeat(300)}]]){
    assert.throws(()=>Portfolio.validate({...base,files:[{...file,evidence:bad}]}));
  }
});

// Minimal asynchronous IndexedDB double. The transaction is committed after the read handler.
function vault(){
  let data;
  const db={
    transaction(name,mode){
      assert.equal(name,"documents");
      let aborted=false,pending;
      const tx={
        abort(){aborted=true;},
        objectStore(){return {
          get(key){
            assert.equal(key,"personal");
            const req={result:structuredClone(data)};
            queueMicrotask(()=>{
              req.onsuccess();
              if(aborted||db.fail)return tx.onabort();
              if(pending)data=structuredClone(pending);
              tx.oncomplete();
            });
            return req;
          },
          put(next,key){assert.equal(mode,"readwrite");assert.equal(key,"personal");pending=next;}
        };}
      };
      return tx;
    },
    open(){
      const req={result:db};
      queueMicrotask(()=>req.onsuccess());
      return req;
    }
  };
  return db;
}
function write(input,text){input.value=text;input.oninput();}
async function addFile(page,file,label){
  page.goFiles.click();
  page.resumeFile.files=[file];page.resumeFile.onchange();
  write(page.resumeLabel,label);
  await page.addResume.click();
}
test("review needs confirmation, stores selected excerpts separately and never changes a job on its own",async()=>{
  const store=new Map(),db=vault(),job=sampleJD();
  const feed={boards:{[job.board]:job.company},syncs:{},jobs:[job]};
  let ui=mount(store,false,feed,db);
  await ui.personal.click();
  await addFile(ui,fakeResume,"Backend v1");
  await ui.btn("resumeRows","粘贴文字").click();
  const input=ui.resumeRows.all().find(n=>n.className==="resumeText");
  write(input,"Built Python APIs.\nUsed PostgreSQL for my private demo.\nJava");
  ui.btn("resumeRows","识别技术").click();
  await ui.saveProfile.click();
  assert.equal(ui.profile.open,true);
  assert.match(ui.pstatus.textContent,/先确认/);
  const py=ui.resumeRows.all().find(n=>n.type==="checkbox"&&n.value==="Python");
  assert.equal(py.checked,false);
  py.checked=true;py.onchange();
  ui.btn("resumeRows","确认 1 项").click();
  await ui.saveProfile.click();
  assert.equal(store.size,0);
  const saved=(await Portfolio.transaction(db)).profile;
  assert.deepEqual(saved.files[0].evidence,[{skill:"Python",quote:"Built Python APIs.",source:"manual"}]);
  assert.doesNotMatch(JSON.stringify(saved),/private demo|Java/);
  ui=mount(store,false,feed,db);
  await ui.personal.click();ui.closeProfile.click();
  write(ui.matchMode,"resume");
  assert.equal(ui.list.children.length,1);
  assert.ok(ui.detail.all().some(n=>n.textContent==="Built Python APIs."));
  assert.equal(store.size,0);
  ui.btn("detail","记录此版本").click();
  assert.equal(Forge.read(store.get("careerforge:v1")).records[job.key].resume,"Backend v1");
  ui.export.click();
  assert.doesNotMatch(await ui.blob.text(),/Built Python|private demo|%PDF/);
  await ui.personal.click();ui.goFiles.click();
  ui.btn("resumeRows","清除核对结果").click();
  ui.closeProfile.click();
  await ui.personal.click();ui.goFiles.click();
  assert.ok(ui.resumeRows.all().some(n=>n.textContent.includes("已核对 1 项")));
  ui.btn("resumeRows","清除核对结果").click();
  await ui.saveProfile.click();
  assert.equal(ui.detail.hidden,true);
  assert.equal(Forge.read(store.get("careerforge:v1")).records[job.key].resume,"Backend v1");
});
test("live profile changes update job evidence without leaking an entry into the activity backup",async()=>{
  const db=vault(),store=new Map();
  const job=sampleJD(),other=sampleJD({...jobs[1],technical:[],skills:["C#"]});
  const data={boards:{[job.board]:job.company,[other.board]:other.company},syncs:{},jobs:[job,other]};
  let ui=mount(store,false,data,db);
  const change=(node,value)=>{node.value=value;node.oninput();};
  change(ui.matchMode,"entry");
  assert.equal(ui.detail.hidden,true);
  await ui.personal.click();
  write(ui.pskills,"Python");
  ui.newEntry.click();
  write(ui.entryRows.all().find(n=>n.tag==="input"),"Only private sample");
  write(ui.entryRows.all().find(n=>n.tag==="textarea"),"Built with Postgres and React.");
  await ui.saveProfile.click();
  assert.equal(ui.list.children.length,1);
  assert.ok(ui.detail.all().some(n=>n.textContent==="Only private sample"));
  assert.ok(ui.detail.all().some(n=>n.textContent==="Proficiency in Python or Java."));
  assert.ok(ui.list.all().some(n=>n.textContent.includes("经历提及 · PostgreSQL、React")));
  assert.ok(!ui.detail.all().some(n=>n.textContent.includes("技能与经历尚未列出")));
  const note=ui.detail.all().find(n=>n.tag==="textarea");
  write(note,"Follow up");
  await ui.personal.click();
  ui.btn("entryRows","移除").click();
  await ui.saveProfile.click();
  assert.equal(ui.detail.hidden,true);
  change(ui.matchMode,"skills");
  assert.equal(ui.list.children.length,1);
  assert.ok(ui.detail.all().some(n=>n.textContent.includes("技能与经历尚未列出 · PostgreSQL")));
  assert.equal(ui.detail.all().find(n=>n.tag==="textarea").value,"Follow up");
  ui.export.click();
  assert.doesNotMatch(await ui.blob.text(),/Only private sample|Built with Postgres|Python/);
});
test("private profile, links, experience and binary resume survive reload and isolated restore",async()=>{
  const db=vault(),storage=new Map();
  let ui=mount(storage,false,null,db);
  await ui.personal.click();
  assert.equal(ui.profile.open,true);
  write(ui.pname,"Mock Candidate");
  write(ui.pemail,"mock@example.test");
  ui.newLink.click();
  const [label,url]=ui.linkRows.all().filter(n=>n.tag==="input");
  write(label,"Portfolio");write(url,"https://example.test/project");
  ui.newEntry.click();
  write(ui.entryRows.all().find(n=>n.tag==="input"),"My own project");
  write(ui.entryRows.all().find(n=>n.tag==="textarea"),"<b>plain text</b>");
  await addFile(ui,fakeResume,"Backend v1");
  await ui.saveProfile.click();
  assert.equal(ui.profile.open,false,ui.pstatus.textContent);
  assert.equal(storage.size,0);
  ui=mount(storage,false,null,db);
  await ui.personal.click();
  assert.equal(ui.pname.value,"Mock Candidate");
  assert.equal(ui.linkRows.all().filter(n=>n.tag==="input")[1].value,url.value);
  assert.equal(ui.entryRows.all().find(n=>n.tag==="textarea").value,"<b>plain text</b>");
  ui.btn("resumeRows","下载原件").click();
  assert.deepEqual(await ui.blob.arrayBuffer(),await fakeResume.arrayBuffer());
  await ui.exportProfile.click();
  const backup=ui.blob;
  ui.export.click();
  assert.doesNotMatch(await ui.blob.text(),/Mock Candidate|example\.test|sample\.pdf|My own project/);
  const fresh=vault(),page=mount(new Map(),false,null,fresh);
  await page.personal.click();
  page.profileBackup.files=[backup];await page.profileBackup.onchange();
  assert.equal(page.pname.value,"Mock Candidate");
  assert.equal((await Portfolio.transaction(fresh)).revision,0);
  await page.saveProfile.click();
  assert.equal((await Portfolio.transaction(fresh)).profile.primary,"Backend v1");
});
test("resume selection stays manual and changing defaults does not rewrite a job",async()=>{
  const storage=new Map(),db=vault();
  const ui=mount(storage,false,null,db);
  await ui.personal.click();
  await addFile(ui,fakeResume,"Backend v1");
  await ui.saveProfile.click();
  assert.equal(storage.size,0);
  ui.btn("detail","使用默认简历 · Backend v1").click();
  assert.equal(Object.values(Forge.read(storage.get("careerforge:v1")).records)[0].status,"new");
  ui.btn("detail","标记已投").click();
  await ui.personal.click();
  await addFile(ui,fakeFile("second.docx","PK\x03\x04 mock"),"Fullstack v2");
  ui.btn("resumeRows","设为默认").click();
  await ui.saveProfile.click();
  assert.equal(ui.versions.children.length,2);
  assert.equal(ui.detail.all().find(n=>n.attrs.list==="versions").value,"Backend v1");
  assert.equal(Object.values(Forge.read(storage.get("careerforge:v1")).records)[0].resume,"Backend v1");
  assert.ok(ui.btn("detail","使用默认简历 · Fullstack v2"));
});
test("bad links, tampered attachments, duplicate versions and oversized files are rejected",async()=>{
  for(const url of ["javascript:alert(1)","https://person:pass@example.test","data:,hi","http://x","https://a\\b"]){
    assert.throws(()=>Portfolio.validate({...Portfolio.empty(),links:[{label:"home",url}]}));
  }
  await assert.rejects(Portfolio.attach(fakeFile("bad.pdf","<script>"),"bad"));
  await assert.rejects(Portfolio.attach(fakeFile("bad.exe","%PDF-"),"bad"));
  await assert.rejects(Portfolio.attach({name:"huge.docx",size:5242881},"huge"),/5 MiB/);
  const f=await Portfolio.attach(fakeResume,"v1");
  const data={...Portfolio.empty(),files:[f],primary:"v1"};
  for(const patch of [{files:[f,f]},{files:[{...f,size:999}]},{primary:"v2"},{format:"other"},{links:{}},{files:[{...f,data:"--"}]}])
    assert.throws(()=>Portfolio.validate({...data,...patch}));
  assert.deepEqual(Portfolio.common("Java, go；SQL、Spring Boot",["JavaScript","Go","Spring Boot","MySQL"]),["Go","Spring Boot"]);
});
test("failed saves and concurrent tabs keep the existing profile and the draft",async()=>{
  const db=vault();
  const a=mount(new Map(),false,null,db),b=mount(new Map(),false,null,db);
  await a.personal.click();await b.personal.click();
  write(a.pname,"A");write(b.pname,"B");
  db.fail=true;
  await a.saveProfile.click();
  assert.equal(a.profile.open,true);
  assert.match(a.pstatus.textContent,/失败/);
  db.fail=false;
  await a.saveProfile.click();await b.saveProfile.click();
  assert.equal(b.profile.open,true);
  assert.match(b.pstatus.textContent,/另一窗口/);
  assert.equal((await Portfolio.transaction(db)).profile.name,"A");
  await b.exportProfile.click();
  assert.equal(JSON.parse(await b.blob.text()).name,"B");
});
test("unavailable storage allows portable export, failed imports and unadded files preserve draft",async()=>{
  const ui=mount(new Map(),true);
  await ui.personal.click();
  assert.match(ui.pstatus.textContent,/仅本页有效/);
  write(ui.pname,"Draft");
  ui.profileBackup.files=[new Blob(["{}"])];
  await ui.profileBackup.onchange();
  assert.equal(ui.pname.value,"Draft");
  ui.resumeFile.files=[fakeResume];ui.resumeFile.onchange();
  await ui.saveProfile.click();
  assert.equal(ui.profile.open,true);
  await ui.addResume.click();
  await ui.saveProfile.click();
  assert.match(ui.toast.textContent,/仅本页有效/);
  await ui.personal.click();
  await ui.exportProfile.click();
  assert.equal(JSON.parse(await ui.blob.text()).name,"Draft");
});

test("watchlist distinguishes candidates and paused boards from verified sources",()=>{
  const ui=mount(new Map(),false,{
    boards:{a:"Built-in","xgh-demo.co":"Demo",b:"Failed",c:"Paused"},
    jobs:[],custom:{"xgh-demo.co":true,b:true,c:false},
    syncs:{"xgh-demo.co":{success:"2027-01-02"},b:{error:"TimeoutError"},c:{success:"2027-01-01"}},
    watchInfo:{rejected:2,duplicates:1}
  });
  assert.match(ui.runinfo.textContent,/2 个招聘板/);
  ui.btn("runinfo","看懂数字").click();
  assert.match(ui.numbersContent.all().map(n=>n.textContent).join(" "),/自带 1 个公开招聘板.*自选并验证 1 个/);
  assert.equal(ui.numbersContent.all().filter(n=>n.className==="numbersRow").length,1);
  ui.numbersClose.click();
  assert.match(ui.watchState.textContent,/待验证 1 个，已暂停 1 个/);
  assert.match(ui.watchState.textContent,/未识别 2 行/);
  const state=Forge.visit(Forge.blank(),"xgh-demo.co:777",999);
  assert.equal(Forge.read(JSON.stringify(state)).visits["xgh-demo.co:777"],999);
});
test("snapshot time distinguishes manual, daily and retry checks without inferring the scheduler ran",()=>{
  const time=(h,m=0,day=3)=>new Date(2027,0,day,h,m);
  const report={day:"2027-01-03",trigger:"manual",end:time(4,27).toISOString()};
  const stamp=(at,patch={})=>Forge.reportStamp({...report,...patch},at.getTime());
  assert.deepEqual(stamp(time(7,59)),{label:"手动 04:27",notice:""});
  assert.match(stamp(time(8)).notice,/若已完成定时检查/);
  assert.deepEqual(stamp(time(8),{trigger:"daily"}),{label:"定时 04:27",notice:""});
  assert.equal(stamp(time(9),{end:time(8,2).toISOString()}).notice,"");
  assert.equal(stamp(time(9),{trigger:"daily",retry:{passes:1}}).label,"补查 04:27");
  assert.match(stamp(time(0,5,4)).notice,/尚未载入今天/);
  assert.deepEqual(stamp(time(0,5,4),{end:time(0,2,4).toISOString()}),{label:"手动 2027-01-04 00:02",notice:""});
  assert.equal(stamp(time(9),{end:null}).notice,"");
});
test("only the latest loaded report asks for a new snapshot and history keeps its own timestamp",()=>{
  const report={day:"2020-01-03",trigger:"daily",end:new Date(2020,0,3,8,2).toISOString(),
    success:1,failed:0,checked:1,expected:1,seen:3,duplicates:0,events:{}};
  const old={...report,day:"2020-01-02",trigger:"manual",end:new Date(2020,0,2,7,23).toISOString()};
  const page=mount(new Map(),false,{boards:{a:"Acme"},syncs:{},jobs:[],reports:[report,old]});
  assert.match(page.syncinfo.textContent,/定时 08:02/);
  assert.equal(page.snapshotHint.hidden,false);
  page.day.value=old.day;page.day.onchange();
  assert.match(page.syncinfo.textContent,/手动 07:23/);
  assert.equal(page.snapshotHint.hidden,true);
  page.healthButton.click();
  assert.match(page.healthSummary.textContent,/2020-01-02 · 手动 07:23/);
});
test("daily health details distinguish recovery, rate limits and incomplete updates",()=>{
  const d=new Date().toLocaleDateString("sv-SE");
  const period=new Date().toISOString();
  const report={day:d,success:2,failed:2,checked:4,expected:4,seen:122,duplicates:0,start:period,end:period,
    drops:{c:{before:110,now:16}},retry:{passes:1,limit:2,recovered:["a"],pending:["b"],due:period,
      errors:{b:"TimeoutError",d:"HTTP 429"}}};
  const page=mount(new Map(),false,{boards:{a:"Restored",b:"Deferred",c:"Partial",d:"Limited"},syncs:{},jobs:[],reports:[report]});
  assert.match(page.retryStatus.textContent,/已补查 1 轮，恢复 1 个来源/);
  page.healthButton.click();
  assert.equal(page.healthPanel.open,true);
  assert.match(page.healthSummary.textContent,/已检查 4 \/ 4 个招聘板，成功 2 个/);
  const text=page.healthRows.all().map(n=>n.textContent).join(" ");
  for(const value of ["接口限流","补查已恢复","最早补查时间","110 条降至 16 条"])assert.ok(text.includes(value));
  page.closeHealth.click();
  assert.equal(page.healthPanel.open,false);
});
test("dated candidate samples stay separate from the feed, counters and saved state",()=>{
  const upcoming=["Example","Sample","Tools","Later","Unknown"].map((name,i)=>({name,slug:name,source:"Greenhouse",
    ...(i<4?{url:i===1?"https://job-boards.greenhouse.io.evil.example/t/jobs/1":"https://job-boards.greenhouse.io/"+name+"/jobs/123",
      reviewed:"2026-12-27",note:"校招线索"}:{})}));
  const feed={jobs:[jobs[0]],boards:{[jobs[0].board]:jobs[0].company},syncs:{},
    discovery:{enabled:true,checked:0,tracked:[],upcoming}};
  const local=new Map(),ui=mount(local,false,feed);
  assert.equal(ui.candidatePreview.hidden,false);
  const all=ui.candidatePreview.all(),links=all.filter(n=>n.tag==="a");
  assert.equal(links.length,3);
  assert.ok(links.every(a=>a.rel==="noopener noreferrer"&&a.target==="_blank"));
  assert.equal(links[0].href,upcoming[0].url);
  assert.ok(all.some(n=>n.textContent.includes("仅有招聘板标识")));
  assert.ok(all.some(n=>n.textContent.includes("2026-12-27 查阅")));
  const button=ui.btn("candidatePreview","再看 2 个候选");
  const rows=ui.candidatePreview.children[2].children;
  assert.equal(rows.filter(n=>!n.hidden).length,3);
  button.click();assert.equal(rows.filter(n=>!n.hidden).length,5);
  assert.equal(button.attrs["aria-expanded"],"true");
  button.click();assert.equal(rows.filter(n=>!n.hidden).length,3);
  assert.match(ui.runinfo.textContent,/1 个招聘板 · 1 条记录/);
  assert.match(ui.directoryTitle.textContent,/已试查 0 个/);
  assert.equal(local.size,0);
  for(const change of [{enabled:false},{warning:"无法读取"},{upcoming:[]}]){
    const other=mount(new Map(),false,{...feed,discovery:{...feed.discovery,...change}});
    assert.equal(other.candidatePreview.hidden,true);
    assert.equal(other.candidatePreview.children.length,0);
  }
});
test("daily health keeps supplemental discoveries, failed feeds and current trials separate",()=>{
  const report={day:"2026-12-26",success:1,checked:2,expected:2,seen:50,matched:2,failed:1,duplicates:0,
    end:"2026-12-26T16:09:00Z",events:{new:[jobs[0].key,jobs[1].key],baseline:[jobs[2].key]},
    retry:{pending:[],recovered:[],errors:{x:"EmptyBoard"}}};
  const feed={jobs:[{...jobs[0],first:"2026-12-26T08:09:00-08:00"},
                    {...jobs[1],first:"2026-12-26T08:11:00-08:00"},jobs[2]],
    boards:{x:"Monitored"},syncs:{},reports:[report],discovery:{recent:[
      {name:"Candidate",slug:"trial",source:"Lever",day:report.day,result:"error",note:"unlisted"},
      {name:"Previous",slug:"old",source:"Lever",day:"2026-12-25",result:"error",note:"limit"}]}};
  const ui=mount(new Map(),false,feed);
  ui.healthButton.click();
  const text=ui.healthRows.all().map(n=>n.textContent).join(" ");
  assert.match(ui.healthSummary.textContent,/已检查 2 \/ 2 个招聘板，成功 1 个/);
  for(const phrase of ["不能据此判定岗位下架","当天新增发现 2 个","另计 1 个存量",
                       "1 个在本批结束后收录","Candidate","空列表，暂未接入"])assert.ok(text.includes(phrase),phrase);
  assert.doesNotMatch(text,/Previous|接口限流|正式来源未记录请求失败/);
  assert.ok(ui.directoryChecks.all().some(n=>n.textContent.includes("空列表")));
  assert.equal(ui.syncinfo.textContent.includes("1/2"),true);
});
test("directory probes, adopted boards and built-ins have separate counts and filters",()=>{
  const found=sampleJD({discovered:true,board:"xgh-discovered",key:"xgh-discovered:12345",id:12345,
    company:"Campus",source:"Greenhouse",url:"https://job-boards.greenhouse.io/discovered/jobs/12345"});
  const feed={jobs:[jobs[1],found],boards:{[jobs[1].board]:jobs[1].company,"xgh-discovered":"Campus"},
    platforms:{"xgh-discovered":"Greenhouse"},syncs:{"xgh-discovered":{success:"2027-01-10"}},
    discovery:{enabled:true,checked:2,tracked:[found.board],recent:[
      {name:"Campus",slug:"Discovered",source:"Greenhouse",day:"2027-01-10",seen:50,matches:1,result:"tracked"},
      {name:"Unknown",slug:"other",source:"Lever",day:"2027-01-10",result:"error",note:"limit"}]}};
  const ui=mount(new Map(),false,feed);
  assert.match(ui.runinfo.textContent,/2 个招聘板/);
  ui.btn("runinfo","看懂数字").click();
  assert.match(ui.numbersContent.all().map(n=>n.textContent).join(" "),/自带 1 个公开招聘板.*后续发现并验证 1 个/);
  ui.numbersClose.click();
  assert.match(ui.directoryTitle.textContent,/已接入 1 个招聘板 · 已试查 2 个/);
  assert.ok(ui.directoryChecks.all().some(n=>n.textContent.includes("接口限流")));
  ui.showDiscovered.click();
  assert.equal(ui.list.children.length,1);
  assert.equal(ui.detail.all().find(n=>n.tag==="a").href,found.url);
  assert.ok(ui.detail.all().some(n=>n.textContent.includes("名称来自招聘方")));
  write(ui.platform,"Lever");assert.equal(ui.detail.hidden,true);
  const paused=mount(new Map(),false,{...feed,discovery:{...feed.discovery,enabled:false},
    jobs:[{...found,paused:true,limit:"该来源已暂停"}]});
  assert.match(paused.directoryTitle.textContent,/已暂停/);
  assert.equal(paused.detail.hidden,true);
  paused.showDiscovered.click();
  assert.equal(paused.detail.hidden,false);
  assert.ok(paused.detail.all().some(n=>n.textContent.includes("历史资料")));
});

test("catalog math subtracts handled jobs first, then restrictions, without double counting",()=>{
  const rows=Array.from({length:8},(_,i)=>sampleJD({key:"test:"+String(i+1),id:i+1,company:i?"Alpha":" ALPHA ",
    higher:i===3,limit:i===4||i===5?"restricted":"",missing:i===5||i===6?"2026-12-24":"",
    visaQuote:i<=1?"support":null,changed:i===1}));
  const state={...Forge.blank(),records:{"test:6":{status:"saved"},"test:8":{status:"applied"}}};
  const totals=Forge.breakdown(rows,state);
  assert.equal(totals.handled,2);
  assert.equal(totals.hidden,3);
  assert.equal(totals.visible,3);
  assert.equal(totals.companies,1);
  assert.equal(totals.sponsor,1);
  assert.equal(totals.visible,Forge.filter(rows,state,opt).length);
  assert.equal(totals.after.count,0);
});
test("supplemental discoveries need both an intake event and a precise time following the batch",()=>{
  const times=["2026-12-26T08:00:01-08:00","2026-12-26T16:00:00Z","2026-12-26",
    "2026-12-26T18:00:00","2026-12-26T16:00:01+00:00","2026-12-26T20:00:00Z"];
  const rows=times.map((first,i)=>sampleJD({key:"sample:"+String(i+1),id:i+1,first,limit:i===4?"restricted":""}));
  const keys=rows.map(j=>j.key);
  const report={end:"2026-12-26T16:00:00Z",events:{new:[keys[0],keys[0],keys[1],keys[2]],baseline:[keys[3],keys[4]],updated:[keys[5]]}};
  const parts=Forge.breakdown(rows,blank,report);
  assert.equal(parts.new.keys.size,3);assert.equal(parts.new.count,3);
  assert.equal(parts.baseline.count,1);
  assert.deepEqual([...parts.after.keys],[keys[0],keys[4]]);
  assert.equal(parts.after.count,1);
  for(const end of [null,"2026-12-26","bad","2026-12-26T16:00:00"]){
    assert.equal(Forge.breakdown(rows,blank,{...report,end}).after.keys.size,0);
  }
  assert.equal(Forge.filter(rows,blank,{...opt,intake:parts.after}).length,1);
  assert.equal(Forge.filter(rows,blank,{...opt,intake:parts.after,more:true}).length,2);
  assert.equal(Forge.filter(rows,blank,{...opt,intake:parts.after,search:"no-match"}).length,0);
});
test("number guide links to unhandled discoveries, respects active filters and recomputes after saving",()=>{
  const first="2026-12-26T17:00:00Z";
  const rows=[0,1,2,3].map(i=>sampleJD({id:10+i,key:"sample:"+(10+i),first,company:"Demo",kind:i?"grad":"intern",
    limit:i===2?"restricted":"",visaQuote:i===1?"can sponsor":null}));
  const day={day:"2026-12-26",checked:1,success:1,expected:1,seen:25,failed:0,duplicates:0,
    end:"2026-12-26T16:00:00Z",events:{new:rows.slice(0,3).map(j=>j.key),baseline:[rows[3].key]}};
  const store=new Map();
  const ui=mount(store,false,{jobs:rows,boards:{sample:"Demo"},syncs:{},reports:[day]});
  const open=()=>ui.btn("runinfo","看懂数字").click();
  const show=label=>ui.numbersContent.all().find(n=>n.tag==="button"&&n.attrs["aria-label"]?.startsWith(label));
  open();assert.equal(ui.numbersPanel.open,true);
  assert.equal(show("新增发现").textContent,"查看 2 条");
  assert.equal(show("日报后补收").textContent,"查看 3 条");
  show("新增发现").click();
  assert.equal(ui.numbersPanel.open,false);
  assert.equal(ui.list.children.length,2);
  ui.btn("kinds","实习").click();assert.equal(ui.list.children.length,1);
  assert.equal(store.size,0);
  ui.btn("detail","加入待投").click();
  assert.equal(ui.list.children[0].className,"empty");
  assert.equal(ui.detail.hidden,true);
  open();assert.equal(show("新增发现").textContent,"查看 1 条");
  show("首次接入").click();
  assert.equal(ui.list.children[0].attrs["data-job"],rows[3].key);
  open();show("注明可担保").click();
  assert.equal(ui.list.children.length,1);
  assert.equal(ui.list.children[0].attrs["data-job"],rows[1].key);
  ui.activeFilters.children[0].click();
  assert.equal(ui.list.children.length,2);
});

test("the new-job partition requires proof and stays independent of platform publication dates",()=>{
  const rows=["","review","replay","","replay","replay"].map((kind,i)=>sampleJD({
    key:"sample:"+(i+1),id:i+1,first:"2026-12-19T10:00:00Z",source:"Greenhouse",
    published:["2026-10-17","2026-12-21","2026-12-20","2026-12-29","","2026-12-25"][i],
    intakeProof:kind?{kind,version:"0.38"}:null,limit:i===4?"restricted":""
  }));
  const ids=rows.map(j=>j.key),now=new Date(2026,11,27,12).getTime();
  const report={captured:[ids[0],ids[5]],events:{new:[...ids.slice(0,5),ids[0]],baseline:[ids[5]]}};
  const data={...Forge.blank(),records:{[ids[1]]:{status:"saved"}}};
  const result=Forge.breakdown(rows,data,report,now);
  assert.deepEqual(Object.values(result.origin).map(group=>[group.keys.size,group.count]),[[1,1],[1,0],[2,1],[1,1]]);
  assert.deepEqual(result.posted,{week:1,month:2,unknown:1});
  for(const [publishedMode,n] of Object.entries(result.posted))
    assert.equal(n,Forge.filter(rows,data,{...opt,publishedMode},undefined,now).length);
  assert.deepEqual(new Set(Object.values(result.origin).flatMap(g=>[...g.keys])),result.new.keys);
  assert.equal(Object.values(result.origin).reduce((sum,g)=>sum+g.count,0),result.new.count);
});
test("a replay opens only its rows and exposes the correction version without saving browser data",()=>{
  const rows=[1,2].map(i=>sampleJD({key:"sample:"+i,id:i,company:"Demo",source:"Lever",
    intakeProof:i===1?{kind:"replay",version:"0.32"}:null}));
  const day={day:"2026-12-26",checked:1,success:1,expected:1,seen:25,failed:0,duplicates:0,
    end:"2026-12-26T16:00:00Z",captured:[rows[1].key],events:{new:rows.map(j=>j.key)}};
  const store=new Map(),ui=mount(store,false,{jobs:rows,boards:{sample:"Demo"},syncs:{},reports:[day]});
  ui.btn("runinfo","看懂数字").click();
  ui.numbersContent.all().find(n=>n.attrs["aria-label"]==="修复后补收，查看 1 条").click();
  assert.equal(ui.list.children.length,1);
  assert.equal(ui.list.children[0].attrs["data-job"],rows[0].key);
  assert.ok(ui.detail.all().some(n=>n.textContent.includes("V0.32 · 修复后补收")));
  ui.btn("runinfo","看懂数字").click();ui.btn("numbersContent","发布日待核 · 2").click();
  assert.equal(ui.publishedMode.value,"unknown");
  assert.equal(ui.list.children.length,2);
  assert.equal(store.size,0);
});
const Preparation=require("../web/preparation.js");
const prepBase=(submission=[],extra={})=>shortJob(1,{submission,window:"year",...extra});
const prepOptions={syncs:{demo:{success:"2026-12-25"}},now:new Date(2026,11,27,12).getTime()};
const prepLimit=(span=30,unit="day",count=3)=>({kind:"limit",span,unit,count,quote:"Practice rule."});
function prepState(rows){
  let s=Forge.blank();
  for(const [key,date,status="applied"] of rows)s=Forge.update(s,key,{status,date,note:"hidden note",resume:"hidden name"},date);
  return s;
}
test("calendar checks distinguish exact days, unverified dates and out-of-scope records without importing private fields",()=>{
  const job=prepBase([prepLimit()]);
  const state=prepState([["demo:2","2026-11-28"],["demo:3","2026-11-27"],["demo:4","2026-11-26"],
    ["demo:5","2026-12-27"],["demo:6","2026-12-28"],["demo:7","2026-02-30"],
    ["demo:8","","saved"],["demo:9","","later"],["demo:1","2026-12-26"],["demo2:1","2026-12-26"]]);
  const before=JSON.stringify(state);
  const check=Preparation.windowCheck(job,state,"2026-12-27");
  assert.equal(check.rows.length,6);
  assert.deepEqual([check.inside,check.edge,check.invalid],[2,1,2]);
  assert.equal(check.rows.find(r=>r.key==="demo:4").part,"outside");
  assert.doesNotMatch(JSON.stringify(check),/hidden|还可|还剩/);
  assert.equal(JSON.stringify(state),before);
  assert.equal(Preparation.windowCheck(job,state,"2026-12-32"),null);
  assert.equal(Preparation.windowCheck({...job,missing:"2026-12-27"},state,"2026-12-27"),null);
  assert.equal(Preparation.windowCheck(prepBase([prepLimit(),prepLimit(90)]),state,"2026-12-27"),null);
  assert.equal(Preparation.windowCheck(prepBase([prepLimit(),{kind:"conflict"}]),state,"2026-12-27"),null);
});
test("month limits clamp to month end including leap years and day limits cross daylight saving transitions",()=>{
  const job=prepBase([prepLimit(6,"month",2)]);
  const state=prepState([["demo:2","2023-08-31"],["demo:3","2023-08-29"],["demo:4","2023-08-28"]]);
  const at=day=>Preparation.windowCheck(job,state,day);
  assert.equal(at("2024-02-28").inside,2);
  assert.equal(at("2024-02-28").edge,1);
  assert.match(at("2024-02-28").action,/达到原文上限/);
  assert.equal(at("2024-02-29").edge,2);
  assert.equal(at("2024-03-01").inside,0);
  const yearly=Preparation.windowCheck(prepBase([prepLimit(12,"month")]),prepState([["demo:2","2024-02-29"]]),"2025-02-28");
  assert.equal(yearly.edge,1);
  for(const [start,day] of [["2026-03-07","2026-03-09"],["2026-10-31","2026-11-02"]]){
    const r=Preparation.windowCheck(prepBase([prepLimit(2)]),prepState([["demo:2",start]]),day);
    assert.equal(r.edge,1);
  }
});
test("a saved role has one leading task and keeps role-specific limits separate from reapplication dates",()=>{
  const job=prepBase([prepLimit(),{kind:"reapply"},{kind:"transcript"}],{related:["demo:2"]});
  const state=prepState([["demo:2","2026-12-26"]]);
  const plan=Preparation.plan(job,state,prepOptions);
  assert.equal(plan.kind,"history");
  assert.match(plan.steps[0].text,/相似岗位已投 1/);
  assert.ok(plan.steps.some(s=>s.text.includes("被拒日期")));
  assert.ok(plan.steps.some(s=>s.text.includes("成绩单")));
  assert.equal(plan.window.inside,1);
  assert.doesNotMatch(JSON.stringify(plan),/hidden|下次可投|剩余/);
  for(const options of [{syncs:{}},{syncs:{demo:{success:today,error:"failed"}}},{...prepOptions,drops:{demo:{}}}]){
    const p=Preparation.plan(job,state,options);assert.equal(p.kind,"source");assert.equal(p.window,null);
  }
  const annual=Preparation.plan(prepBase([{kind:"annual"},{kind:"season"}]),state,prepOptions);
  assert.equal(annual.window,null);assert.equal(annual.kind,"history");
  assert.equal(Preparation.plan(prepBase([],{higher:true}),state,prepOptions).kind,"conditions");
  const version=prepState([["demo:1","","saved"]]);
  assert.equal(Preparation.plan(prepBase(),version,prepOptions).kind,"manual");
  assert.equal(Preparation.plan(prepBase([{kind:"pdf"}]),version,prepOptions).kind,"files");
});
test("saved preflight follows list filters and resume edits without inventing a submission",()=>{
  const jobs=[prepBase([], {kind:"grad"}),shortJob(2,{kind:"intern",submission:[{kind:"transcript",quote:"Upload transcript."}]})];
  const state=prepState([["demo:1","","saved"],["demo:2","","saved"]]);state.records["demo:1"].resume="";
  const storage=new Map([["careerforge:v1",JSON.stringify(state)]]);
  const ui=mount(storage,false,{jobs,boards:{demo:"Demo"},syncs:prepOptions.syncs});
  assert.equal(ui.prepQueue.hidden,true);
  ui.btn("nav","待投").click();
  assert.equal(ui.prepRows.children.length,2);
  assert.match(ui.prepCounts.textContent,/准备材料 2/);
  assert.doesNotMatch(ui.prepRows.all().map(n=>n.textContent).join(" "),/hidden/);
  assert.deepEqual(JSON.parse(storage.get("careerforge:v1")),state);
  ui.prepRows.children.find(n=>n.attrs["data-key"]==="demo:1").click();
  const input=ui.detail.all().find(n=>n.attrs.list==="versions");
  input.value="v2";input.oninput();
  assert.match(ui.prepCounts.textContent,/本人复核 1/);
  assert.equal(JSON.parse(storage.get("careerforge:v1")).records["demo:1"].status,"saved");
  ui.btn("kinds","实习").click();
  assert.equal(ui.prepRows.children.length,1);
  assert.match(ui.prepRows.children[0].children.at(-1).textContent,/成绩单/);
  ui.btn("nav","发现").click();assert.equal(ui.prepQueue.hidden,true);
});
test("the shortlist uses board history and includes the actual deadline evidence",()=>{
  const job=prepBase([prepLimit()],{deadline:{kind:"date",when:"2099-12-31",evidence:[
    {source:"description",quote:"Apply by December 31, 2099."}]}});
  const state=prepState([["demo:2","2026-12-26"]]);
  const store=new Map([["careerforge:v1",JSON.stringify(state)]]);
  const ui=mount(store,false,{jobs:[job],syncs:prepOptions.syncs,boards:{demo:"Demo"}});
  ui.shortOpen.click();
  const content=ui.shortDetails.all().map(n=>n.textContent).join(" ");
  assert.match(content,/30 天内最多 3 份/);
  assert.match(content,/Apply by December 31, 2099/);
  assert.doesNotMatch(content,/hidden note|hidden name/);
});
test("a contradictory posting city stays visible in the details, comparison, shortlist and preparation",()=>{
  const proof={source:"description",primary:"Sunnyvale, CA, United States",office:"Mountain View, California",
    quote:"This internship role will be based out of our headquarters in Mountain View, California."};
  const j=prepBase([],{source:"SmartRecruiters",location:proof.primary,locationEvidence:proof,kind:"intern"});
  const ui=mount(new Map(),false,{jobs:[j],boards:{demo:"Demo"},syncs:prepOptions.syncs});
  const block=ui.detail.all().find(n=>n.className==="officeProof");
  assert.equal(block.open,true);
  assert.match(block.all().map(n=>n.textContent).join(" "),/Sunnyvale.*Mountain View/);
  assert.ok(ui.list.all().some(n=>n.textContent==="办公城市待核"));
  assert.equal(Preparation.plan(j,blank,prepOptions).kind,"conditions");
  const plan=shortlistFor([j]);
  assert.ok(plan.pool[0].flags.some(n=>n.includes(proof.office)));
  const opts={state:blank,match:()=>({entries:[],versions:[],overlap:[],toCheck:[],personal:[],fromEntries:[]}),
    wage:()=>"",ruleName:()=>"",offices:{},date:x=>x,...prepOptions};
  const column=JobComparison.table([j],opts,false).rows.find(r=>r.label==="工作地点");
  assert.ok(JSON.stringify(column).includes("Mountain View"));
});
test("explicit program examples stay with the negative clause and never require guessing the applicant's status",()=>{
  const j=prepBase([],{noSponsorQuote:"Not eligible. This includes, but IS NOT LIMITED TO: F1-OPT, F1-CPT, H-1B."});
  const ui=mount(new Map(),false,{jobs:[j],boards:{demo:"Demo"},syncs:prepOptions.syncs});
  const text=ui.detail.all().map(n=>n.textContent).join(" ");
  assert.match(text,/列出了 F1-OPT 和 F1-CPT/);
  assert.doesNotMatch(text,/OPT 具体条件未核实/);
  assert.equal(Preparation.plan(j,blank,prepOptions).kind,"conditions");
  assert.equal(Forge.filter([j],blank,{...opt,sponsor:true}).length,0);
});
const Dive=require("../web/dive.js");
// Use the exact data generated by Python for the offline page, without running embedded scripts.
const exportedCases=fs.readFileSync(workbench,"utf8")
  .match(/const \{sets,change,recovery\}=(\{.+?\}),d=DiveLab,panel=/);
const labData=JSON.parse(exportedCases[1]),cases=labData.sets;
function submitLab(s,answers=s.expected,why="checked the fields",at=Date.now()){
  s.draft.answers=answers.slice();s.draft.reason=why;
  assert.equal(Dive.check(s,at),"");
}
function archiveLab(book,at=Date.now()){
  book.active.evidence="compared two runs";
  book.active.correction="store the job number separately from the label";
  assert.equal(Dive.finish(book,at),"");
}
const Interview=require("../web/interview.js");
const duty44=[{area:"full",kind:"option",quote:"Build a user-facing dashboard"},
  {area:"ai",kind:"work",quote:"Evaluate AI agents with held-out tests <literal>"}];
test("interview prompts require a usable dated responsibility and keep optional teams separate",()=>{
  const job=shortJob(121,{areas:["backend"],areaEvidence:duty44,skills:["Python"]});
  const get=(change={},sync={success:today},drop)=>Interview.directions({...job,...change},sync,drop);
  assert.deepEqual(get(),[duty44[1],duty44[0]]);
  assert.equal(job.areaEvidence[0].area,"full");
  for(const patch of [{changed:true},{missing:today},{withdrawn:today},{paused:true},{last:""},
    {key:"https://example.org"},{areaEvidence:[]},{areaEvidence:[{...duty44[1],kind:"title"}]},
    {areaEvidence:[{...duty44[1],area:"unknown"}]},{areaEvidence:[{...duty44[1],quote:"   "}]}])
    assert.deepEqual(get(patch),[]);
  assert.deepEqual(get({},{}),[]);
  assert.deepEqual(get({},{success:today,error:"incomplete"}),[]);
  assert.deepEqual(get({},undefined,{before:80,now:12}),[]);
});
test("role practice keeps the original reply, an independent follow-up and the old notebook format",()=>{
  for(const focus of Object.keys(Interview.prompts)){
    const track=Interview.prompts[focus].track,book=Dive.empty();
    const s=Dive.start(book,cases,3,Dive.route(book,3,track,cases));
    s.interview={key:"demo:44",focus,answer:"",locked:false,reply:""};
    assert.deepEqual(Dive.parse(JSON.stringify(book),cases),book);
    s.interview.locked=true;
    assert.throws(()=>Dive.parse(JSON.stringify(book),cases));
    s.interview.locked=false;
    submitLab(s);
    Object.assign(s.interview,{answer:"original reply",locked:true,reply:"different failure mode"});
    archiveLab(book);
    const raw=JSON.stringify(book),map=new Map();
    const session=Dive.notebook({getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)},cases);
    assert.equal(session.restore(raw),"");
    assert.deepEqual(session.book,book);
    delete s.interview;
    assert.deepEqual(Dive.stats(session.book),Dive.stats(book));
    assert.deepEqual(Dive.parse(JSON.stringify(book),cases),book);
    for(const patch of [{key:"demo:0"},{key:"<bad>"},{focus:"constructor"},{focus:track==="sync"?"ai":"data"},
       {answer:"z".repeat(Dive.maxText+1)},{reply:[]},{locked:"yes"},{locked:false},{body:"unexpected profile data"}]){
      const bad=JSON.parse(raw);
      Object.assign(bad.history[0].interview,patch);
      assert.throws(()=>Dive.parse(JSON.stringify(bad),cases));
    }
  }
});
test("opening a role exercise never replaces an unfinished notebook or writes on preview",()=>{
  const job=shortJob(44,{areaEvidence:duty44,skills:["Python"]});
  const feed={jobs:[job],boards:{demo:"Demo"},syncs:{demo:{success:today}}};
  const storage=new Map(),ui=mount(storage,false,feed),find=id=>ui.diveBody.all().find(n=>n.id===id);
  assert.equal(ui.btn("detail","按岗位练项目"),undefined);
  ui.settings.click();ui.btn("legacyOffer","按岗位练项目").click();
  assert.equal(ui.backup.open,false);
  assert.equal(storage.size,0);
  assert.ok(ui.diveBody.all().some(n=>n.textContent===duty44[1].quote));
  find("practice-full").click();
  assert.match(find("practice-full").textContent,/可选/);
  assert.equal(storage.size,0);
  ui.diveBody.all().filter(n=>n.className==="labLevel")[2].click();
  const record=storage.get(Dive.key),saved=Dive.parse(record,cases);
  assert.equal(saved.active.id,"scan");
  assert.deepEqual(saved.active.interview,{key:"demo:44",focus:"full",answer:"",locked:false,reply:""});
  assert.ok(!record.includes(duty44[0].quote));
  const other=mount(storage,false,{...feed,jobs:[{...job,key:"demo:45",id:45}]});
  other.settings.click();other.btn("legacyOffer","按岗位练项目").click();
  assert.match(other.diveAlert.textContent,/已保留之前的练习/);
  assert.equal(storage.get(Dive.key),record);
  assert.equal(other.diveBody.all().some(n=>n.id==="interviewFirst"),false);
  const ordinary=mount(new Map(),false,feed);
  ordinary.settings.click();ordinary.btn("legacyOffer","按岗位练项目").click();ordinary.btn("diveBody","切回普通练习").click();
  assert.equal(ordinary.diveBody.all().filter(n=>n.className==="labLevel").length,5);
  assert.ok(!ordinary.diveBody.all().some(n=>n.className==="jobPractice"));
});
test("drawing a follow-up without a first interview reply is explicit, preserved, and not graded",()=>{
  const store=new Map(),job=shortJob(44,{areaEvidence:duty44,skills:["Python"]});
  const feed={jobs:[job],boards:{demo:"Demo"},syncs:{demo:{success:today}}};
  const ui=mount(store,false,feed),find=id=>ui.diveBody.all().find(n=>n.id===id);
  ui.settings.click();ui.btn("legacyOffer","按岗位练项目").click();
  ui.diveBody.all().filter(n=>n.className==="labLevel")[2].click();
  const {expected}=JSON.parse(store.get(Dive.key)).active;
  for(let i=0;i<3;i++){
    const item=find("divePick"+i);item.value=expected[i];item.onchange();
  }
  write(find("diveReason"),"original reasoning");find("diveCheck").click();
  assert.ok(!find("interviewReply"));
  assert.match(find("interviewAsk").textContent,/暂时不会/);
  find("interviewAsk").click();
  write(find("interviewReply"),"I would test one more case");
  const active=Dive.parse(store.get(Dive.key),cases).active;
  assert.ok(active.interview.locked);
  assert.equal(active.interview.answer,"");
  assert.ok(!find("interviewFirst"));
  assert.equal(active.interview.reply,"I would test one more case");
  assert.equal(active.attempts.length,1);
  assert.ok(Dive.independent(active));
  const gone=mount(store,false,{...feed,jobs:[{...job,missing:today}]});
  gone.diveOpen.click();
  assert.ok(gone.diveBody.all().some(n=>n.textContent.includes("原岗位或职责已无法核实")));
  assert.equal(gone.diveBody.all().find(n=>n.id==="interviewReply").value,active.interview.reply);
});
test("interview explanations use the current case and never expose another case's answer",()=>{
  for(const [id,g] of Object.entries(cases)){
    const sync=g.provider==="sync",book=Dive.empty(),key="demo:23";
    const at=Date.now()-2*Dive.day;
    if(Dive.reviews.includes(id)){
      const seed=Dive.start(book,cases,3,sync?"scan":"origin",at);
      submitLab(seed,seed.expected,"previous topic",at+1);archiveLab(book,at+2);
    }
    const s=Dive.start(book,cases,3,id);
    submitLab(s);
    s.interview={key,focus:sync?"data":"ai",answer:"one",reply:"two",locked:true};
    const mem=new Map([[Dive.key,JSON.stringify(book)]]);
    const ui=mount(mem,false,{jobs:[shortJob(23)],boards:{demo:"Demo"},syncs:{demo:{success:today}}});
    ui.diveOpen.click();
    const box=ui.diveBody.all().find(n=>n.className==="labMemory practiceProof");
    assert.ok(box);
    const compared=box.all().map(n=>n.textContent).join(" ");
    const expected=g.rows.filter(r=>r.reference.original!==r.reference.masked).length;
    assert.ok(compared.includes(expected+" / 3 条结果发生变化"));
    assert.ok(compared.includes((sync?"forge.sync_lab":"forge.lab")+" --case "+id));
    for(const row of g.rows){
      if(sync){
        const {original:a,masked:b}=row.inputs,keys=Object.keys(a).filter(k=>a[k]!==b[k]);
        assert.equal(keys.length,1);
        assert.ok(compared.includes(keys[0]+" "+a[keys[0]]+" → "+b[keys[0]]));
      }else assert.ok(compared.includes("隐藏 "+g.field));
      assert.ok(compared.includes(Dive.names[row.reference.original]+" → "+Dive.names[row.reference.masked]));
    }
    assert.equal(mem.get(Dive.key),JSON.stringify(book));
  }
});
test("every initial or boundary condition occurs in a different transfer and every tag has delayed coverage",()=>{
  for(const topic of ["screen","sync"]){
    const ids=Dive.sets.filter(id=>Dive.topic(id)===topic);
    const tags=which=>new Set(which.flatMap(id=>cases[id].rows.map(r=>r.tag)));
    const reviews=ids.filter(id=>Dive.reviews.includes(id));
    const transfers=ids.filter(id=>Dive.transfers.includes(id));
    const initial=ids.filter(id=>!reviews.includes(id)&&!transfers.includes(id));
    for(const tag of tags(initial))assert.ok(tags(transfers).has(tag),tag);
    assert.deepEqual(tags(reviews),tags(ids));
  }
});
test("a repeated original, assisted and revised answers cannot fill an independent delayed or transfer slot",()=>{
  const book=Dive.empty(),t=Date.UTC(2026,11,27,6);
  const s=Dive.start(book,cases,3,"origin",t);
  s.draft.actions="looked at the title only";
  submitLab(s,["intern","grad","grad"],"the title must imply junior",t+1);
  Dive.run(s,cases.origin,"original",t+2);
  submitLab(s,s.expected,"read the level",t+3);archiveLab(book,t+4);
  const repeated=Dive.start(book,cases,3,"origin",t+5);
  submitLab(repeated,repeated.expected,"remembered",t+6);archiveLab(book,t+7);
  const helped=Dive.start(book,cases,5,"transfer",t+8);
  Dive.help(helped,"answer",t+9);submitLab(helped,helped.expected,"saw answer",t+10);archiveLab(book,t+11);
  let r=Dive.learning(book.history,cases);
  assert.deepEqual([r.unseen,r.repeat],[{total:1,correct:0},{total:1,correct:1}]);
  assert.deepEqual([r.helped,r.revised,r.afterAnswer],[1,1,1]);
  assert.equal(r.chains[0].transfer,null);assert.equal(r.chains[0].delayed,null);
  assert.equal(r.chains[0].initial.entry.attempts[0].actions,"looked at the title only");
  assert.equal(Dive.nextTransfer(book,"screen",cases),"handoff");
  const other=Dive.start(book,cases,5,"handoff",t+12);
  submitLab(other,other.expected,"checked a new one",t+13);archiveLab(book,t+14);
  const later=Dive.dueAt(book),x=Dive.start(book,cases,3,"review",later);
  submitLab(x,["grad","intern","skip"],"wrong again",later+1);
  submitLab(x,x.expected,"corrected",later+2);archiveLab(book,later+3);
  r=Dive.learning(book.history,cases);
  const path=r.chains[0];
  assert.equal(path.tag,"经验门槛");assert.deepEqual(path.transfer.wrong,[]);
  assert.deepEqual(path.delayed.wrong,[0]);assert.equal(path.delayed.entry.attempts[0].reason,"wrong again");
  assert.equal(r.revised,2);assert.equal(r.afterAnswer,1);
  const clone=JSON.parse(JSON.stringify(book));clone.history.at(-1).opened=t+50;
  assert.equal(Dive.learning(clone.history,cases).chains[0].delayed,null);
});
test("partial pages and duplicate removals are routed to a previously unseen delayed exercise",()=>{
  for(const [id,index] of [["roster",0],["shelf",1]]){
    const book=Dive.empty(),s=Dive.start(book,cases,5,id);
    const answers=s.expected.slice();answers[index]="withdrawn";
    submitLab(s,answers);submitLab(s);archiveLab(book);
    assert.equal(Dive.reviewCase(book,cases,"sync"),"recheck");
    const next=Dive.start(book,cases,3,"recheck",Dive.dueAt(book,"sync"));
    submitLab(next,next.expected,"new exercise",next.opened+1);archiveLab(book,next.opened+2);
    const r=Dive.learning(book.history,cases);
    assert.ok(r.chains[0].delayed);assert.equal(r.chains[0].transfer,null);
    assert.deepEqual(r.chains[0].delayed.wrong,[]);
  }
});
test("same-tag mistakes are grouped without merging evidence or contaminating a clean retest",()=>{
  const book=Dive.empty(),s=Dive.start(book,cases,4,"conflict");
  submitLab(s,["grad","grad","grad"]);submitLab(s);archiveLab(book);
  assert.equal(Dive.nextTransfer(book,"screen",cases),"handoff");
  const result=Dive.learning(book.history,cases);
  assert.equal(result.chains.length,1);assert.deepEqual(result.chains[0].initial.wrong,[0,1]);
  const ui=mount(new Map([[Dive.key,JSON.stringify(book)]]));
  ui.diveOpen.click();ui.diveHistory.click();
  const details=ui.diveBody.all().find(n=>n.className==="labChain");
  details.open=true;details.ontoggle();
  const text=details.all().map(n=>n.textContent).join(" ");
  for(const phrase of ["checked the fields","Backend Engineer Intern","Python Developer","compared two runs"])assert.ok(text.includes(phrase));
  const live=Dive.start(book,cases,5,"handoff");
  const storage=new Map([[Dive.key,JSON.stringify(book)]]);
  const screen=mount(storage);screen.diveOpen.click();screen.diveHistory.click();
  assert.equal(screen.diveBody.all().find(n=>n.className==="labChain"),undefined);
  assert.deepEqual(JSON.parse(storage.get(Dive.key)).active.helps,live.helps);
});
test("all 135 browser observations match Python for their inputs, independent of the answer key",()=>{
  assert.deepEqual(Object.keys(cases).sort(),[...Dive.sets].sort());
  let count=0;
  for(const g of Object.values(cases))for(const mode of Dive.modes){
    for(const observation of Dive.experiment(g,mode)){
      assert.equal(observation.result,observation.reference,g.name+" "+observation.id+" "+mode);
      count++;
    }
  }
  assert.equal(count,135);
  const syncCopy=structuredClone(cases.scan);
  syncCopy.rows[0].reference.original="returned";
  assert.equal(Dive.experiment(syncCopy,"original")[0].result,"hold");
  assert.deepEqual(["before","failed","again"].map(k=>labData.recovery[k].count),[2,2,3]);
  const copy=structuredClone(cases.origin);
  copy.rows[0].reference.original="skip";
  assert.equal(Dive.experiment(copy,"original")[0].result,"intern");
  assert.deepEqual(labData.change.after.events,["updated"]);
  assert.equal(labData.change.sameFirst,true);
  assert.equal(labData.change.sameDigest,true);
  assert.throws(()=>Dive.experiment(copy,"unknown"));
});
test("five self-selected starting points teach before asking at the first two levels",()=>{
  const routes=["origin","origin","origin","conflict","transfer"];
  for(const [index,id] of routes.entries()){
    const book=Dive.empty(),s=Dive.start(book,cases,index+1);
    assert.equal(s.id,id);
    assert.deepEqual(s.helps.map(h=>h.type),index<2?[["foundation","example"][index]]:[]);
    assert.throws(()=>Dive.start(book,cases,3));
    assert.match(Dive.check(s),/三条/);
    s.draft.answers=s.expected.slice();
    assert.match(Dive.check(s),/依据/);
    submitLab(s);archiveLab(book);
    assert.equal(Dive.independent(s),index>=2);
    assert.equal(Dive.stats(book).first.total,Number(index>=2));
  }
  assert.throws(()=>Dive.start(Dive.empty(),cases,0));
  assert.deepEqual(Dive.stats(Dive.empty()).recall,{correct:0,total:0});
});
test("revisions retain original reasoning, actions, pre-help drafts, and the incorrect independent result",()=>{
  const book=Dive.empty(),s=Dive.start(book,cases,3);
  s.draft.actions="compared titles";
  submitLab(s,["skip","skip","grad"],"titles looked the same");
  assert.match(Dive.check(s),/相同/);
  assert.match(Dive.finish(book),/修正/);
  assert.match(Dive.prompt(s,cases.origin,"hint"),/A.*雇佣/);
  assert.match(Dive.prompt(s,cases.origin,"counter"),/A.*全职/);
  s.draft.reason="looking at the ID now";
  Dive.help(s,"counter");Dive.help(s,"counter");
  s.draft.actions="compared IDs";
  for(const mode of [...Dive.modes,"masked"])Dive.run(s,cases.origin,mode);
  assert.equal(s.runs.length,3);
  assert.equal(s.helps.length,2);
  assert.equal(s.helps[0].before,1);
  assert.equal(s.helps[0].draft.reason,"looking at the ID now");
  assert.equal(s.helps[0].draft.actions,"compared titles");
  submitLab(s);
  assert.match(Dive.finish(book),/证据/);
  s.evidence="observed the same title";
  assert.match(Dive.finish(book),/总结/);
  s.draft.reason="unsubmitted change";
  assert.match(Dive.finish(book),/提交/);
  s.draft.reason=s.attempts.at(-1).reason;
  archiveLab(book);
  assert.equal(s.attempts[0].reason,"titles looked the same");
  assert.equal(s.attempts[0].answers[0],"skip");
  assert.equal(Dive.score(s),2);
  assert.equal(Dive.score(s,1),3);
  assert.deepEqual(Dive.stats(book).first,{total:1,correct:0});
  assert.deepEqual(Dive.parse(JSON.stringify(book),cases),book);
});
test("help before answering, peeking at history and repeat transfer cases never inflate new-case results",()=>{
  const book=Dive.empty(),s=Dive.start(book,cases,5);
  s.draft.reason="before reading";
  Dive.help(s,"history");
  submitLab(s);archiveLab(book);
  assert.equal(s.helps[0].draft.reason,"before reading");
  assert.equal(Dive.stats(book).transfer.total,0);
  const next=Dive.start(book,cases,5);
  assert.equal(next.id,"alternate");
  submitLab(next);archiveLab(book);
  assert.equal(Dive.nextTransfer(book),"handoff");
  const repeat=Dive.start(book,cases,5,"transfer");
  assert.equal(repeat.fresh,false);
  submitLab(repeat);archiveLab(book);
  assert.deepEqual(Dive.stats(book).transfer,{total:1,correct:1});
  const draft=Dive.start(book,cases,4);
  draft.draft.reason="unfinished";
  assert.equal(Dive.finish(book,Date.now(),true),"");
  assert.equal(Dive.stats(book).attempted,3);
  assert.equal(Dive.stats(book).finished,3);
  assert.equal(book.history.at(-1).draft.reason,"unfinished");
});
test("24-hour review favors earlier independent errors, rotates unseen cases and tracks repeated mistakes",()=>{
  const book=Dive.empty(),t=1800000000000;
  assert.throws(()=>Dive.start(book,cases,3,"review",t));
  const s=Dive.start(book,cases,3,null,t);
  submitLab(s,["grad","intern","grad"],"ignored experience",t+1);
  submitLab(s,s.expected,"considered all fields",t+2);archiveLab(book,t+3);
  const due=t+3+Dive.day;
  assert.equal(Dive.dueAt(book),due);
  assert.equal(Dive.reviewCase(book,cases),"review");
  assert.throws(()=>Dive.start(book,cases,3,"review",due-1));
  const review=Dive.start(book,cases,3,"review",due);
  assert.equal(review.delayed,true);
  submitLab(review,["intern","intern","skip"],"repeated a mistake",due+1);
  assert.equal(Dive.finish(book,due+2,true),"");
  assert.deepEqual(Dive.revisit(book.history,cases),{tested:2,repeated:1});
  assert.deepEqual(Dive.stats(book).recall,{correct:0,total:1});
  assert.equal(Dive.reviewCase(book,cases),"recall");
  const later=Dive.dueAt(book),assisted=Dive.start(book,cases,3,"recall",later);
  Dive.help(assisted,"hint",later+1);
  submitLab(assisted,assisted.expected,"after a hint",later+2);
  archiveLab(book,later+3);
  assert.deepEqual(Dive.stats(book).recall,{correct:0,total:1});
  assert.deepEqual(Dive.revisit(book.history,cases),{tested:2,repeated:1});
  assert.deepEqual(Dive.parse(JSON.stringify(book),cases),book);
});
test("both labs retain earlier attempts, reject crossed answer vocabularies and time reviews independently",()=>{
  const start=Date.UTC(2026,11,22,8),book=Dive.empty();
  const first=Dive.start(book,cases,3,"origin",start);
  submitLab(first,first.expected,"first topic",start+1);
  archiveLab(book,start+2);
  const earlier=Dive.dueAt(book);
  assert.ok(earlier);
  assert.equal(Dive.dueAt(book,"sync"),0);
  const old=JSON.stringify(book),legacy=new Map([[Dive.key,old]]);
  assert.deepEqual(Dive.notebook({getItem:k=>legacy.get(k)},cases).book,book);
  const s=Dive.start(book,cases,3,"scan",start+5000);
  s.draft.reason="one incomplete check means disappearance";
  s.draft.actions="read an incomplete list";
  s.draft.answers=["intern","missing","withdrawn"];
  assert.match(Dive.check(s,start+5010),/三条/);
  submitLab(s,["missing","missing","withdrawn"],s.draft.reason,start+5011);
  assert.match(Dive.prompt(s,cases.scan,"hint"),/A.*写库/);
  assert.match(Dive.prompt(s,cases.scan,"counter"),/第一条/);
  for(const mode of Dive.modes)Dive.run(s,cases.scan,mode,start+5012);
  assert.equal(s.helps.length,1);
  assert.match(s.helps[0].draft.actions,/incomplete list/);
  submitLab(s,s.expected,"a failed batch leaves the earlier state intact",start+5015);
  s.probe.guess="insert";s.probe.why="a single batch";
  assert.ok(Dive.predictChange(s,start+5016));
  s.probe.guess="atomic";
  assert.equal(Dive.predictChange(s,start+5017),"");
  archiveLab(book,start+5100);
  assert.equal(Dive.score(s),2);
  assert.equal(Dive.dueAt(book),earlier);
  const later=Dive.dueAt(book,"sync");
  assert.equal(later,start+5100+Dive.day);
  assert.equal(Dive.reviewCase(book,cases,"sync"),"rescan");
  assert.throws(()=>Dive.start(book,cases,3,"rescan",later-1));
  const review=Dive.start(book,cases,3,"rescan",later);
  submitLab(review,["returned","returned","missing"],"missed partial detail",later+1);
  Dive.finish(book,later+2,true);
  assert.deepEqual(Dive.revisit(book.history,cases),{tested:1,repeated:1});
  assert.equal(Dive.dueAt(book),earlier);
  assert.equal(Dive.stats(book).recall.correct,0);
  const storage=new Map();
  const restored=Dive.notebook({getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},cases);
  assert.equal(restored.restore(JSON.stringify(book)),"");
  assert.deepEqual(restored.book,book);
  const invalid=structuredClone(book);
  invalid.history[1].runs[0].rows[0].result="skip";
  assert.throws(()=>Dive.parse(JSON.stringify(invalid),cases));
  assert.equal(legacy.get(Dive.key),old);
});
test("sync teaching and first-use transfer behave independently of any earlier provider exercises",()=>{
  const book=Dive.empty();
  assert.deepEqual([1,2,3,4,5].map(level=>Dive.route(book,level,"sync")),
    ["scan","scan","scan","boundary","roster"]);
  const s=Dive.start(book,cases,1,"scan");
  assert.equal(s.helps[0].type,"foundation");
  submitLab(s);archiveLab(book);
  assert.equal(Dive.stats(book).first.total,0);
  const transfer=Dive.start(book,cases,5,Dive.nextTransfer(book,"sync"));
  submitLab(transfer);archiveLab(book);
  assert.equal(Dive.nextTransfer(book,"sync"),"shelf");
  assert.equal(Dive.nextTransfer(book),"transfer");
  assert.deepEqual(Dive.stats(book).transfer,{correct:1,total:1});
  const repeated=Dive.start(book,cases,5,"roster");
  submitLab(repeated);archiveLab(book);
  assert.deepEqual(Dive.stats(book).transfer,{correct:1,total:1});
});
test("second engineering prediction requires a reason and keeps the original prediction",()=>{
  const book=Dive.empty(),s=Dive.start(book,cases,3);
  s.probe.guess="merge";
  assert.match(Dive.predictChange(s),/为什么/);
  s.probe.why="same title";
  assert.equal(Dive.predictChange(s,200),"");
  assert.match(Dive.predictChange(s,201),/记录过/);
  assert.equal(Dive.parse(JSON.stringify(book),cases).active.probe.at,200);
});
test("practice storage guards invalid data, quota errors and simultaneous changes without touching job records",()=>{
  const map=new Map([["applications","keep"]]);
  const store={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
  const one=Dive.notebook(store,cases),two=Dive.notebook(store,cases);
  const s=Dive.start(one.book,cases,3);
  s.draft.reason="first window";
  assert.ok(one.save());
  Dive.start(two.book,cases,5);
  assert.equal(two.save(),false);
  assert.match(two.warning,/另一个窗口/);
  assert.equal(Dive.notebook(store,cases).book.active.draft.reason,"first window");
  for(const invalid of ["{",JSON.stringify({...one.book,version:99}),
        JSON.stringify({...one.book,active:{...s,level:"2"}}),
        JSON.stringify({...one.book,active:{...s,attempts:[{}]}})]){
    map.set(Dive.key,invalid);
    const failed=Dive.notebook(store,cases);
    assert.match(failed.warning,/原样保留/);
    assert.equal(failed.save(),false);
    assert.equal(map.get(Dive.key),invalid);
  }
  const full=Dive.notebook({getItem:()=>null,setItem(){throw Error("quota");}},cases);
  assert.equal(full.save(),false);
  assert.match(full.warning,/本页/);
  assert.equal(map.get("applications"),"keep");
});
test("practice backup restores into empty storage only and rejects incompatible questions or retest state",()=>{
  const map=new Map([["job-status","saved"]]);
  const store={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
  const book=Dive.empty(),s=Dive.start(book,cases,3);
  submitLab(s);archiveLab(book);
  const active=Dive.start(book,cases,5);
  active.draft.reason="my work in progress";
  const target=Dive.notebook(store,cases);
  assert.match(target.restore('{"broken":1}'),/无法识别/);
  for(const bad of [{expected:["intern","grad","grad"]},{delayed:true},{fresh:false}]){
    assert.match(target.restore(JSON.stringify({...book,active:{...active,...bad}})),/不一致/);
  }
  assert.equal(map.has(Dive.key),false);
  assert.equal(target.restore(JSON.stringify(book)),"");
  assert.deepEqual(Dive.notebook(store,cases).book,book);
  assert.match(target.restore(JSON.stringify(book)),/未覆盖/);
  assert.equal(map.get("job-status"),"saved");
  const failed=Dive.notebook({getItem:()=>null,setItem(){throw Error("quota");}},cases);
  assert.match(failed.restore(JSON.stringify(book)),/存储失败/);
  assert.deepEqual(failed.book,Dive.empty());
});
