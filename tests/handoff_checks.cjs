"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {create}=require("../web/handoff.js");

const observed="2024-02-29",sync={success:observed};
const id="00112233-4455-6677-8899-aabbccddeeff";
const sourceJob={
  company:"Demo",title:"Software Engineer",location:"US",source:"Greenhouse",
  url:"https://job-boards.greenhouse.io/demo/jobs/9",last:observed
};
test("public handoff accepts only canonical provider links, with no URL normalisation",()=>{
  for(const [source,url] of [
    ["Greenhouse","https://job-boards.greenhouse.io/Team.1/jobs/9007199254740991"],
    ["SmartRecruiters","https://jobs.smartrecruiters.com/Team_1/9"],
    ["Lever","https://jobs.lever.co/team/"+id],["Ashby","https://jobs.ashbyhq.com/team/"+id]
  ]){
    const job={...sourceJob,source,url};
    assert.equal(create(job,sync).job.url,url);
    for(const bad of [url+"?",url+"#"," "+url,url+"\n",url+"/",url+"?private",url+"#draft",url+"\u0000",
      url.replace("https","http"),url.replace("https://","https://u@"),url.replace(/(https:\/\/[^/]+)/,"$1:443"),
      url.replace(/(https:\/\/[^/]+)/,"$1.evil"),url.replace(/(https:\/\/[^/]+\/)[^/]+/,"$1.."),
      url.replace(/(https:\/\/[^/]+\/)[^/]+/,"$1%20"),url.replace(/(https:\/\/[^/]+\/)[^/]+/,"$1"+"z".repeat(49)),
      url.replace(/[^/]+$/,url.endsWith(id)?"1":id)]){
      assert.equal(create({...job,url:bad},sync),null,bad);
    }
    const wrong=source==="Lever"?"Ashby":"Lever";
    assert.equal(create({...job,source:wrong},sync),null);
  }
  for(const value of ["0","01","9007199254740992","-1","1.0",id]){
    assert.equal(create({...sourceJob,url:sourceJob.url.slice(0,-1)+value},sync),null);
  }
  for(const [source,url] of [
    ["SmartRecruiters","https://jobs.smartrecruiters.com/.demo/9"],
    ["Lever","https://jobs.lever.co/team/"+id.toUpperCase()],
    ["Ashby","https://jobs.ashbyhq.com/team/jobs/"+id],
    ["Greenhouse","https://job-boards.greenhouse.io/team/9"],
    ["constructor",sourceJob.url],["toString",sourceJob.url],["__proto__",sourceJob.url]
  ])assert.equal(create({...sourceJob,source,url},sync),null);
});

test("handoff keeps the source calendar day and rejects invalid timestamps or stale source signals",()=>{
  for(const last of [observed,observed+"T23:59:59-08:00",observed+" 13:05",observed+"T03:02:01.501203Z"]){
    assert.equal(create({...sourceJob,last},{success:last}).job.observedOn,observed);
  }
  for(const bad of [null,undefined,true,1,{},"","\n",observed+"\n","2026-02-29","0000-01-01",
    "2024-2-29","2026-12-26Tgarbage",observed+"T24:00",observed+"T12:60",observed+"T11:11:60Z",
    observed+"T02:31:50+00:60",observed+"T01:12:03+24:00"]){
    assert.equal(create({...sourceJob,last:bad},sync),null);
    assert.equal(create(sourceJob,{success:bad}),null);
  }
  for(const key of ["changed","paused","withdrawn","missing"])assert.equal(create({...sourceJob,[key]:true},sync),null);
  assert.equal(create(sourceJob,null),null);
  assert.equal(create(sourceJob,{...sync,error:"offline"}),null);
  assert.equal(create(sourceJob,sync,{then:9,now:1}),null);
});

test("handoff selects original work and option quotes before technical evidence, without private fields",()=>{
  const option={area:"backend",kind:"option",quote:"Pick a team.",note:"PRIVATE"},
    work={area:"full",kind:"work",quote:"Ship changes."};
  const sample={...sourceJob,key:"demo:9",skills:["PRIVATE"],note:"PRIVATE",resume:"PRIVATE",saved:true,
    areaEvidence:[option,work,{...work},null,{area:"constructor",kind:"work",quote:"PRIVATE"},
      {area:"backend",kind:"review",quote:"PRIVATE"},{area:"data",kind:"option",quote:option.quote}],
    technical:[null,{kind:"option",quote:"PRIVATE"},{kind:"choice",quote:"Choose one language.",skills:["PRIVATE"]},
      {kind:"mention",quote:"<img>literal</img>"}]};
  const before=structuredClone(sample);
  const output=create(sample,sync);
  assert.deepEqual(output,{format:"jobseeker.interview.v1",job:{
    company:sample.company,title:sample.title,source:sample.source,url:sample.url,location:"US",observedOn:observed},
    evidence:[{topic:"full",kind:"work",quote:work.quote},{topic:"backend",kind:"option",quote:option.quote},
      {topic:"data",kind:"option",quote:option.quote},{topic:"technology",kind:"choice",quote:"Choose one language."},
      {topic:"technology",kind:"mention",quote:"<img>literal</img>"}]});
  assert.deepEqual(sample,before);
  assert.deepEqual(create({...sourceJob,areas:["backend"],skills:["Go"],quote:"not a duty"},sync).evidence,[]);
});

test("handoff bounds code points and byte size without changing or trimming an excerpt",()=>{
  for(const bad of ["",null,5,{},["x"]," leading","trailing ","a\tb","a\nb","a\u0000b","x\u0080",
    "a\u009fb","b\u007f","a\u202ec","a\u2069","a\ud800","a\udfff"]){
    assert.equal(create({...sourceJob,title:bad},sync),null);
    assert.deepEqual(create({...sourceJob,technical:[{kind:"work",quote:bad}]},sync).evidence,[]);
  }
  const c="\u{1f642}",sample={...sourceJob};
  for(const [key,max] of [["title",300],["location",300],["company",160]]){
    assert.equal(create({...sample,[key]:c.repeat(max+1)},sync),null);
    sample[key]=c.repeat(max);
  }
  const rows=Array.from({length:12},(_,i)=>({kind:"work",quote:c.repeat(599)+String.fromCharCode(65+i)}));
  sample.technical=[{kind:"work",quote:c.repeat(601)},...rows];
  const value=create(sample,sync);
  assert.deepEqual(value.evidence.map(e=>e.quote),rows.slice(0,8).map(r=>r.quote));
  assert.ok(Buffer.byteLength(JSON.stringify(value,null,2),"utf8")<=32768);
});
