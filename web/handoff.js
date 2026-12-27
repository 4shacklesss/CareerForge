"use strict";
// The complete public export is built here. Never pass a profile, a match or
// an application record across this boundary, even in an optional extension.
const JobHandoff=(()=>{
  const hosts={
    Greenhouse:"job-boards.greenhouse.io",Lever:"jobs.lever.co",
    Ashby:"jobs.ashbyhq.com",SmartRecruiters:"jobs.smartrecruiters.com"
  };
  const topics=new Set(["backend","full","ai","data"]);
  const techKinds=new Set(["work","required","qualification","choice","preferred","mention"]);
  const forbidden=/[\x00-\x1f\x7f-\x9f\ud800-\udfff\u202a-\u202e\u2066-\u2069]/u;
  function clean(value,max){
    return typeof value==="string"&&!!value&&value.length<=2*max&&value.trim()===value&&
      !forbidden.test(value)&&[...value].length<=max;
  }
  function publicLink(source,url){
    if(typeof source!=="string"||!Object.hasOwn(hosts,source)||!clean(url,160))return false;
    // Match the wire representation, without normalising away credentials,
    // port numbers, dot segments, a query, or an empty fragment.
    const parts=/^https:\/\/([a-z.-]+)\/([A-Za-z0-9_.-]{1,48})\/(jobs\/)?([a-f0-9-]+)$/.exec(url);
    if(!parts)return false;
    const [,host,slug,section,id]=parts;
    if(host!==hosts[source]||slug==="."||slug===".."||!!section!==(source==="Greenhouse"))return false;
    if(source==="SmartRecruiters"&&!/^[A-Za-z0-9]/.test(slug))return false;
    if(source==="Greenhouse"||source==="SmartRecruiters"){
      return /^[1-9]\d{0,15}$/.test(id)&&Number.isSafeInteger(Number(id));
    }
    return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
  }
  // Accept the same date or timestamp shapes as forge.records.stamp. Keep the
  // calendar day from the source, independently of the browser's time zone.
  const observed=/^\d{4}-\d\d-\d\d(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/;
  function dayOf(value){
    if(typeof value!=="string"||value.length>40||!observed.test(value))return null;
    const day=value.slice(0,10),stamp=Date.parse(day+"T00:00:00Z");
    if(day.startsWith("0000")||!Number.isFinite(stamp)||new Date(stamp).toISOString().slice(0,10)!==day)return null;
    return day;
  }
  function create(job,sync,dropped){
    if(!job||dropped||job.changed||job.missing||job.paused||job.withdrawn||
      !dayOf(sync?.success)||sync.error)return null;
    const {company,title,location,source,url}=job,observedOn=dayOf(job.last);
    if(!observedOn||!clean(company,160)||!clean(title,300)||!clean(location,300)||!publicLink(source,url))return null;

    const evidence=[];
    function add(topic,kind,quote){
      if(evidence.length===8||!clean(quote,600))return;
      if(!evidence.some(r=>r.topic===topic&&r.kind===kind&&r.quote===quote))evidence.push({topic,kind,quote});
    }
    if(Array.isArray(job.areaEvidence)){
      for(const kind of ["work","option"])for(const row of job.areaEvidence){
        if(row?.kind===kind&&topics.has(row.area))add(row.area,kind,row.quote);
      }
    }
    if(Array.isArray(job.technical))for(const row of job.technical){
      if(techKinds.has(row?.kind))add("technology",row.kind,row.quote);
    }
    // Even four-byte code points in every field leave room for pretty JSON
    // under the v1 cap of 32 KiB. No truncation, derived skills or filenames.
    return {format:"jobseeker.interview.v1",job:{company,title,location,source,url,observedOn},evidence};
  }
  return {create};
})();
if(typeof module!=="undefined")module.exports=JobHandoff;
