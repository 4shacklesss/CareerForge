"use strict";
// Optional offline release comparison. Use a trusted jobSeeker v0.46 checkout
// as the independent baseline and the new workbench's own public snapshot.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {page}=require("./workbench.cjs");
const Matching=require("../web/match.js");
const Portfolio=require("../web/profile.js");
const Forge=require("../web/model.js");
const current=require("../web/shortlist.js");

function run(previous){
  const html=fs.readFileSync(page,"utf8");
  const {jobs,syncs,reports}=JSON.parse(html.split('<script id="feed" type="application/json">')[1].split("</script>")[0]);
  const drops=reports[0]?.drops||{};
  const tracks=["ai","python","backend","full"];
  const summary={profiles:0,scenarios:0,unions:0,limited:0,limitedWithGain:0,overlapping:0};
  const ids=result=>result.pool.map(row=>row.job.key);
  const unique=values=>new Set(values);
  const jobMap=new Map(jobs.map(j=>[j.key,j]));
  const initial=JSON.stringify({jobs,syncs,drops});
  for(const setting of ["empty","profile","history"]){
    const profile=Portfolio.empty(),state=Forge.blank(),skipped=new Set();
    if(setting!=="empty"){
      profile.skills="Python, SQL, React";
      profile.entries.push({type:"项目",title:"PRIVATE-CONTEXT",org:"",when:"",body:"Created a Python and SQL report."});
    }
    if(setting==="history"){
      state.grad="spring";
      jobs.forEach((j,i)=>{
        if(i%4===1)skipped.add(j.key);
        if(i%4===2)state.records[j.key]={status:"applied",resume:"PRIVATE-VERSION",date:"2026-12-21",note:"PRIVATE-NOTE"};
        if(i%8===7)state.records[j.key]={status:"saved",resume:"",date:"",note:"PRIVATE-NOTE"};
      });
    }
    const saved=structuredClone({state,profile,skipped});
    const basis=Matching.prepare(profile);
    const scores=new Map(jobs.map(j=>[j.key,Matching.compare(j,basis)]));
    const input={jobs,syncs,drops,state,skipped,match:j=>scores.get(j.key),
      now:Date.parse(setting==="history"?"2027-01-15T18:00:00Z":"2026-12-27T21:00:00Z")};
    for(const visa of ["","omit","yes"])for(const period of ["","june","dec"])for(const kind of ["","grad","intern"]){
      const baseline={};
      for(const area of [...tracks,"all"])
        baseline[area]=previous.plan({...input,filters:{kind,period,visa,area:area==="all"?"":area}});
      const all=unique(ids(baseline.all));
      for(const area of tracks){
        summary.scenarios++;
        const filters={kind,period,visa,area},base=unique(ids(baseline[area]));
        const {current:result,options}=current.explore({...input,filters});
        assert.deepEqual(ids(result),ids(baseline[area]),"original ranking changed");
        assert.equal(unique(options.map(row=>row.area)).size,options.length);
        assert(!options.some(row=>row.area===area));
        assert(!JSON.stringify(options).includes("PRIVATE-"));
        if(base.size<5){
          summary.limited++;
          if(options.some(r=>r.area!=="all"))summary.limitedWithGain++;
        }
        const expanded=[];
        for(const other of [...tracks,"all"]){
          if(other===area)continue;
          const extra=baseline[other].pool.filter(row=>!base.has(row.job.key));
          const gain=unique(extra.map(row=>row.job.key));
          if(other!=="all")expanded.push(...gain);
          const choice=options.find(x=>x.area===other);
          if(!gain.size)assert.equal(choice,undefined);
          else {
            assert(choice,"missing alternative");
            assert.equal(choice.added.length,gain.size);
            assert.deepEqual(unique(choice.added),gain);
            assert.equal(choice.direct,extra.filter(row=>row.direction.rank===0).length);
            assert(choice.examples.length>0);
            for(const item of choice.examples){
              assert(gain.has(item.key));
              const source=jobMap.get(item.key);
              assert.equal(item.source,source.source);
              assert.equal(item.last,source.last);
              assert([source.title,source.roleQuote,...(source.technical||[]).map(r=>r.quote),
                ...(source.areaEvidence||[]).map(r=>r.quote)].includes(item.proof.quote));
            }
          }
          const applied=current.plan({...input,filters:{...filters,also:other}});
          const combined=unique([...base,...gain]);
          assert.deepEqual(unique(ids(applied)),combined,"expanded pool uses new hard constraints");
          assert.equal(ids(applied).length,combined.size);
          for(const row of applied.pool){
            const key=row.job.key;
            assert(all.has(key) && !skipped.has(key) && !Object.hasOwn(state.records,key));
            assert.equal(!!row.added,gain.has(key));
          }
          assert.deepEqual(ids(current.plan({...input,filters:{...filters,also:""}})),ids(baseline[area]));
          summary.unions++;
        }
        if(unique(expanded).size<expanded.length)summary.overlapping++;
      }
    }
    assert.deepEqual({state,profile,skipped},saved,"exploration modified user state");
    assert.equal(JSON.stringify({jobs,syncs,drops}),initial,"exploration rewrote public records");
    summary.profiles++;
  }
  console.log(JSON.stringify(summary));
}

if(!process.argv[2])throw Error("Supply the trusted v0.46 checkout directory");
run(require(path.resolve(process.argv[2],"web","shortlist.js")));
