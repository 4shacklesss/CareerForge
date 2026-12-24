"use strict";
const Forge = (() => {
  const tabs = {new: "发现", saved: "待投", applied: "已投", later: "暂缓"};
  const periods = ["year","spring","summer","fall","dec"];
  const windows = {spring:["spring"],summer:["spring","summer"],fall:["fall","dec"],dec:["dec"]};
  const blank = () => ({version:1,grad:"year",records:{}});
  const info = (state, key) => state.records[key] || {status:"new",date:"",resume:"",note:""};
  function fit(j, grad) {
    if (j.missing) return [6,"来源暂未列出"];
    if (j.changed) return [4,"原文有变"];
    if (j.higher) return [5,"研究生岗位"];
    if (j.window === "year") return [0,"面向 2027 届"];
    if (j.window === "recent") return [0,"在读或近期毕业"];
    if (j.window === "student") return [1,"需核对在读时间"];
    const valid = windows[j.window];
    if (!valid) return [3,"毕业要求待核"];
    if (grad === "year") return [2,"需核对毕业季"];
    return valid.includes(grad) ? [0,"毕业窗口符合"] : [5,"毕业时间不符"];
  }
  function filter(jobs, state, f) {
    const terms = f.search.toLowerCase().trim().split(/\s+/);
    const matches = jobs.filter(j => {
      if (info(state,j.key).status !== f.tab) return false;
      if (f.tab==="new" && !f.more && (j.higher || j.missing)) return false;
      if (f.kind && j.kind!==f.kind) return false;
      if (f.area && !j.areas.includes(f.area)) return false;
      if (f.sponsor && (!j.visaQuote || j.changed || j.missing)) return false;
      const content = [j.company,j.title,j.location,j.id,...j.skills].join(" ").toLowerCase();
      return terms.every(t=>content.includes(t));
    });
    return matches.sort((a,b) => {
      const diff = fit(a,state.grad)[0]-fit(b,state.grad)[0];
      const recent = b.first.localeCompare(a.first);
      if (f.order==="time") return recent || diff;
      return diff || recent;
    });
  }
  function update(s,key,patch,today) {
    const row = {...info(s,key),...patch};
    if (row.status==="applied" && !row.date) row.date=today;
    if (row.status!=="applied") row.date="";
    return {...s,records:{...s.records,[key]:row}};
  }
  function read(json) {
    const raw=JSON.parse(json);
    const obj=x=>x!==null && typeof x==="object" && !Array.isArray(x);
    if (!obj(raw) || raw.version!==1 || !periods.includes(raw.grad) || !obj(raw.records))
      throw new Error("备份格式或版本不兼容");
    const out=blank();
    out.grad=raw.grad;
    for (const [key,r] of Object.entries(raw.records)) {
      if (!/^[a-z0-9_-]{1,50}:[1-9]\d{0,15}$/.test(key) || !obj(r) ||
          typeof r.status!=="string" || !Object.hasOwn(tabs,r.status) || typeof r.date!=="string" ||
          (r.status==="applied" ? (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) ||
           !Number.isFinite(Date.parse(r.date)) || new Date(r.date).toISOString().slice(0,10)!==r.date) : r.date!=="") ||
          typeof r.resume!=="string" || r.resume.length>100 || typeof r.note!=="string" || r.note.length>1500)
        throw new Error("记录不完整，未导入");
      out.records[key]={status:r.status,date:r.date,resume:r.resume,note:r.note};
    }
    return out;
  }
  return {blank,info,fit,filter,read,update,tabs};
})();
if (typeof module!=="undefined") module.exports=Forge;
