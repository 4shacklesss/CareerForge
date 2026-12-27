"use strict";
// Recompute every increment from baseline posting IDs. No profile or browser
// history is read: both the small examples and the personal data are fictional.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const F=require("../web/model.js");
const S=require("../web/shortlist.js");
const Portfolio=require("../web/profile.js");
const Matching=require("../web/match.js");
const now=Date.parse("2026-12-27T21:00:00Z"),date="2026-12-27";
const tracks=["ai","backend","full","python"];
const keys=rows=>rows.map(r=>r.job.key);
const area=(code,kind="work")=>({area:code,kind,quote:"Public duty "+code});
const python=(kind="work")=>({kind,quote:"Python "+kind+" text",skills:["Python"]});
function job(id,props={}){
  return {id,key:"demo:"+id,board:"demo",title:"Software Engineer "+id,company:"Example "+id,
    kind:"grad",source:"Greenhouse",location:"US",first:date,last:date,window:"year",
    url:"https://job-boards.greenhouse.io/demo/jobs/"+id,skills:[],areas:[],technical:[],...props};
}
function fixture(jobs,props={}){
  return {jobs,now,syncs:{demo:{success:date}},state:F.blank(),skipped:new Set(),match:()=>({}),
    filters:{area:"ai"},...props};
}

test("108 public scenarios use the full set difference, independent of overlap and batch size",t=>{
  const html=readFileSync(require("./workbench.cjs").page,"utf8");
  const {jobs,syncs,reports}=JSON.parse(html.split('<script id="feed" type="application/json">')[1].split("</script>")[0]);
  const input=fixture(jobs,{syncs,drops:reports[0]?.drops||{}});
  const snapshot=JSON.stringify({jobs,syncs,reports});
  const totals={conditions:0,unions:0,short:0,withNamedGain:0,overlap:0};
  for(const kind of ["","grad","intern"])for(const visa of ["","omit","yes"])for(const period of ["","june","dec"]){
    const reference={};
    for(const area of ["",...tracks])reference[area||"all"]=S.plan({...input,filters:{area,kind,visa,period}}).pool;
    for(const area of tracks){
      totals.conditions++;
      const request={...input,filters:{area,kind,visa,period}};
      const {current,options,shortfall}=S.explore(request);
      const base=new Set(keys(reference[area]));
      assert.deepEqual(keys(current.pool),keys(reference[area]));
      assert.ok(!options.some(o=>o.area===area));
      if(base.size<5){
        totals.short++;
        if(options.some(o=>o.area!=="all"))totals.withNamedGain++;
      }
      assert.equal(!!shortfall,!options.length&&base.size<5);
      const named=options.filter(o=>o.area!=="all").flatMap(o=>o.added);
      if(new Set(named).size<named.length)totals.overlap++;
      for(const extra of [...tracks,"all"]){
        if(extra===area)continue;
        totals.unions++;
        const rows=reference[extra].filter(row=>!base.has(row.job.key));
        const added=keys(rows);
        const option=options.find(choice=>choice.area===extra);
        assert.deepEqual(option?.added||[],added);
        if(added.length){
          assert.equal(option.direct,rows.filter(r=>r.direction.rank===0).length);
          assert.equal(option.examples.length,Math.min(2,added.length));
          assert.equal(new Set(option.examples.map(x=>x.key)).size,option.examples.length);
          for(const example of option.examples){
            const source=rows.find(r=>r.job.key===example.key).job;
            assert.equal(example.last,source.last);
            assert.equal(example.source,source.source);
            assert.ok([source.title,source.roleQuote,...(source.areaEvidence||[]).map(r=>r.quote),
              ...(source.technical||[]).map(r=>r.quote)].includes(example.proof.quote));
          }
        }
        const active=S.explore({...request,filters:{...request.filters,also:extra}});
        assert.equal(active.options.length,0,"no stacking");
        assert.equal(active.shortfall,null);
        assert.deepEqual(new Set(keys(active.current.pool)),new Set([...base,...added]));
        assert.equal(active.current.pool.length,base.size+added.length);
        assert.deepEqual(keys(active.current.pool.filter(r=>r.added)),added);
        if(added.length)assert.equal(active.current.items[0].job.key,added[0]);
      }
    }
  }
  assert.equal(totals.conditions,108);
  assert.equal(totals.unions,432);
  assert.equal(JSON.stringify({jobs,syncs,reports}),snapshot);
  t.diagnostic(JSON.stringify(totals));
});

test("a synthetic candidate's strongest matches cannot override source, seniority, timing, sponsorship or progress",()=>{
  const portfolio=Portfolio.empty();
  portfolio.skills="Python";
  portfolio.entries.push({type:"项目",title:"PRIVATE-DETAIL",org:"",when:"",body:"Implemented Python services."});
  const basis=Matching.prepare(portfolio);
  const tech={skills:["Python"],technical:[python()],visaQuote:"Sponsorship available."};
  const valid=job(1,{...tech,areaEvidence:[area("ai")]}),allowed=job(2,{...tech,
    authQuote:"Work authorization required.",conditions:[{type:"clearance",quote:"Clearance required."}]});
  const excluded=[{key:""},{last:""},{changed:true},{missing:date},{withdrawn:date},{paused:true},{board:"broken"},
    {board:"drop"},{board:"unknown"},{limit:"Not an engineering role"},{higher:true},{kind:"experience"},
    {kind:"intern"},{deadline:{kind:"date",when:"2026-12-10"}},{conditions:[{type:"schedule",startMonth:"2026-11"}]},
    {window:"june"},{visaQuote:""},{visaCaution:"review"},{noSponsorQuote:"No sponsorship"},
    {visaConflict:["Conflicting policies."]},...Array(4).fill({})].map((row,i)=>job(i+3,{...tech,...row}));
  const state=F.blank();
  for(const [i,status] of ["saved","applied","later"].entries()){
    state.records[excluded.at(-i-1).key]={status,resume:"PRIVATE-VERSION",note:"PRIVATE-NOTE",date};
  }
  const input=fixture([valid,allowed,...excluded],{match:j=>Matching.compare(j,basis),state,
    syncs:{demo:{success:date},drop:{success:date},broken:{success:date,error:"partial"}},
    drops:{drop:{before:80,now:1}},filters:{area:"ai",kind:"grad",period:"dec",visa:"yes"},
    skipped:new Set([excluded.at(-4).key])});
  const before=structuredClone({jobs:input.jobs,skipped:input.skipped,state,portfolio});
  const {current,options}=S.explore(input);
  assert.deepEqual(keys(current.pool),[valid.key]);
  assert.deepEqual(options.map(o=>o.area),["python","all"]);
  assert.ok(!JSON.stringify(options).includes("PRIVATE-"));
  for(const option of options){
    assert.deepEqual(option.added,[allowed.key]);
    assert.equal(option.examples[0].permission,true);
    const union=S.plan({...input,filters:{...input.filters,also:option.area}});
    assert.deepEqual(new Set(keys(union.pool)),new Set([valid.key,allowed.key]));
    const item=union.pool.find(r=>r.added);
    assert.match(item.flags.join(" "),/工作许可/);
    assert.match(S.nextStep(item),/许可条款/);
  }
  assert.deepEqual({jobs:input.jobs,skipped:input.skipped,state,portfolio},before);
});

test("direction evidence stays separate from preferred languages, titles, options and firmware work",()=>{
  const input=fixture([
    job(1,{areaEvidence:[area("ai"),area("backend")],technical:[python()]}),
    job(2,{areaEvidence:[area("backend","option")]}),
    job(3,{technical:[python("choice")]}),job(4,{technical:[python("preferred")]}),
    job(5,{areas:["full"],title:"Full Stack Software Engineer"}),
    job(6,{technical:[python("mention")]}),job(7,{skills:["Python"]}),
    job(8,{technical:[{...python(),quote:" "}]}),
    job(9,{areaEvidence:[{...area("backend"),quote:""}]})
  ]);
  const choices=S.explore(input).options;
  assert.deepEqual(new Set(choices.find(o=>o.area==="python").added),new Set(["demo:3","demo:4"]));
  assert.match(JSON.stringify(choices.find(o=>o.area==="python").examples),/加分项/);
  assert.match(JSON.stringify(choices.find(o=>o.area==="python").examples),/选项/);
  assert.equal(choices.find(o=>o.area==="full").examples[0].proof.kind,"title");
  assert.deepEqual(choices.find(o=>o.area==="backend").added,["demo:2"]);
  assert.equal(choices.find(o=>o.area==="backend").examples[0].proof.kind,"option");
  assert.ok(choices.every(o=>o.direct===0));
  assert.equal(choices.at(-1).area,"all");
  assert.equal(choices.at(-1).added.length,8);
  const firmware=job(10,{title:"Embedded Software Engineer",technical:[python()]});
  input.jobs.push(firmware,structuredClone(firmware),job(11,{areaEvidence:[area("backend")]}));
  const added=S.explore(input).options;
  assert.equal(added[0].area,"python");
  assert.equal(added[0].direct,1);
  assert.equal(added[0].added.filter(k=>k===firmware.key).length,1);
  assert.match(added[0].examples[0].notes.join(" "),/嵌入式或固件/);
  assert.equal(added.at(-1).added.length,10);
  const refreshed=S.plan({...input,filters:{area:"ai",also:"python"}});
  assert.equal(refreshed.pool.length,4);
  assert.equal(refreshed.items[0].job.key,firmware.key);
  assert.equal(refreshed.pool.find(r=>r.job.id===1).added,false);
  for(const also of ["","ai","constructor","unknown",["python","full"],null]){
    assert.deepEqual(keys(S.plan({...input,filters:{area:"ai",also}}).pool),["demo:1"]);
  }
});

test("no incremental posting yields a concrete exclusion and respects a deadline crossing",()=>{
  const job1=job(1,{technical:[python()],deadline:{kind:"time",when:"2026-12-27T21:00:01Z"}});
  const query=fixture([job1]);
  assert.equal(S.explore(query).options[0].area,"python");
  const expired=S.explore({...query,now:now+1000});
  assert.deepEqual(expired.options,[]);
  assert.deepEqual(expired.shortfall,{reason:"timing",count:1,next:"explore"});
  const skipped=S.explore({...query,skipped:new Set([job1.key])});
  assert.deepEqual(skipped.shortfall,{reason:"skipped",count:1,next:"undo"});
  const broken=S.explore({...query,syncs:{demo:{error:"timeout"}}});
  assert.deepEqual(broken.shortfall,{reason:"source",count:1,next:"refresh"});
  const unavailable=S.explore({...query,filters:{area:"ai",visa:"yes"}});
  assert.deepEqual(unavailable.shortfall,{reason:"sponsor",count:1,next:"explore"});
  assert.deepEqual(S.explore(fixture([])).shortfall,{reason:"",count:0,next:"explore"});
});
