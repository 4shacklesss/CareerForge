"use strict";
const Forge = (() => {
  const matcher=typeof module!=="undefined"?require("./match.js"):Matching;
  const tabs = {new: "发现", saved: "待投", applied: "已投", later: "暂缓"};
  const kinds={intern:"实习",grad:"校招 / 初级",experience:"1 年起"};
  const contractReview=j=>j.source==="SmartRecruiters"&&j.kind==="intern"&&
    j.levelEvidence?.field==="typeOfEmployment.id"&&j.levelEvidence.quote==="permanent";
  const experienceLabels={internCredit:"明确允许计入实习",workYear:"要求职业、行业或毕业后经验",
    yearUnclear:"未确认实习能否计入"};
  function experienceOpen(j){
    return j.kind==="experience"&&!j.higher&&!j.ruleLimit&&!j.missing&&!j.withdrawn&&!j.paused&&!j.changed&&
      j.levelEvidence?.source==="description"&&Object.hasOwn(experienceLabels,j.levelEvidence.field);
  }
  function inDiscovery(j,filters){
    if(filters.more)return true;
    if(j.kind==="experience")return filters.kind==="experience"&&experienceOpen(j);
    return !(j.limit||j.higher||j.missing);
  }
  const periods = ["year","spring","summer","fall","dec"];
  const windows = {spring:["spring"],summer:["spring","summer"],summerTerm:["summer"],
                   fall:["fall","dec"],fallTerm:["fall"],dec:["dec"]};
  const blank = () => ({version:1,grad:"year",records:{},visits:{},remember:true});
  const validKey = key=>/^[a-z0-9_.-]{1,50}:(?:[1-9]\d{0,15}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(key);
  // Only the verified board and its posting ID travel in a local bookmark.
  // Other fragments belong to the document. An invalid job fragment must
  // never become a search query, application URL, or a different posting.
  function jobHash(key){
    return typeof key==="string"&&validKey(key)?"#job="+key:"";
  }
  function linkedJob(hash,index){
    if(typeof hash!=="string"||!hash.startsWith("#job="))return undefined;
    if(hash.length>220)return null;
    try{
      const key=decodeURIComponent(hash.slice(5));
      return validKey(key)&&index.has(key)?index.get(key):null;
    }catch{return null;}
  }
  function visit(state,key,time=Date.now()){
    if(!state.remember||!validKey(key))return state;
    return {...state,visits:{...state.visits,[key]:time}};
  }
  function importPlan(current,backup){
    const conflicts=[],additions=[],same=[];
    for(const [key,row] of Object.entries(backup.records)){
      const local=current.records[key];
      if(!local){additions.push(key);continue;}
      const fields=["status","date","resume","note"].filter(k=>local[k]!==row[k]);
      if(fields.length)conflicts.push({key,fields});
      else same.push(key);
    }
    const visits=Object.keys(backup.visits).filter(k=>backup.visits[k]>(current.visits[k]||0));
    return {conflicts,additions,same,visits};
  }
  function merge(current,backup,choices={}){
    const visits={...current.visits};
    if(choices.visits!==false){
      for(const [key,time] of Object.entries(backup.visits))visits[key]=Math.max(visits[key]||0,time);
    }
    const records={...current.records};
    for(const [key,row] of Object.entries(backup.records)){
      if(!Object.hasOwn(records,key)||choices.replace?.has(key))records[key]={...row};
    }
    const useGrad=choices.grad??(current.grad==="year"&&backup.grad!=="year");
    return {...current,grad:useGrad?backup.grad:current.grad,records,visits,
      remember:current.remember&&backup.remember};
  }
  const info = (state, key) => state.records[key] || {status:"new",date:"",resume:"",note:""};
  function fit(j, grad) {
    if (j.withdrawn) return [7,"来源已下架"];
    if (j.missing) return [6,"来源暂未列出"];
    if (j.changed) return [4,"原文有变"];
    if (j.limit) return [5,j.limit];
    if (j.higher) return [5,"研究生岗位"];
    if (j.degree?.status==="conflict") return [3,"学历条件待核"];
    return graduation(j,grad);
  }
  function graduation(j,grad){
    if(j.window==="june"||j.window==="july"){
      const month=j.window==="june"?"6":"7";
      if(grad==="spring")return [0,"毕业窗口符合"];
      if(grad==="fall"||grad==="dec")return [5,"毕业时间不符"];
      return [2,"最晚 "+month+" 月毕业，核对月份"];
    }
    if (j.window === "year") return [0,"面向 2027 届"];
    if (j.window === "recent") return [0,"在读或近期毕业"];
    if (j.window === "student") return [1,"需核对在读时间"];
    if (j.window === "winter") return [2,"需核对冬季学期"];
    if (j.window === "fallTerm" && grad === "dec") return [2,"需核对秋季学期"];
    if (j.window === "summerTerm" && grad === "spring") return [2,"需核对夏季学期"];
    const valid = windows[j.window];
    if (!valid) return [3,"毕业要求待核"];
    if (grad === "year") return [2,"需核对毕业季"];
    return valid.includes(grad) ? [0,"毕业窗口符合"] : [5,"毕业时间不符"];
  }
  function levelLabel(proof){
    if(!proof)return "";
    if(proof.source!=="description")return proof.field==="typeOfEmployment.id"&&proof.quote==="permanent"?
      "标题写实习，合同类型待核 · "+proof.field:proof.field;
    if(Object.hasOwn(experienceLabels,proof.field))return experienceLabels[proof.field];
    if(proof.field==="experience"&&/^preferred /i.test(proof.quote))return "经验偏好，非硬性门槛";
    return {experience:"经验范围",career:"初级岗位线索",graduation:"毕业时间范围",
      alternative:"允许用学业或项目证明同等经验",study:"面向近期毕业生，需要同时进修",
      temporary:"面向已毕业者的短期岗位，通常约 12 周"}[proof.field]||"岗位正文";
  }
  function roundRobin(rows,rank){
    // Work from the already ordered list. Every company gets a first appearance
    // before its second, while known conflicts and old records stay at the end.
    const seen=new Map(),rounds=[],rest=[];
    for(const job of rows){
      if(rank(job)>=4){rest.push(job);continue;}
      const name=(job.company||job.board).trim().toLowerCase();
      const count=seen.get(name)||0;
      (rounds[count]??=[]).push(job);
      seen.set(name,count+1);
    }
    return rounds.flat().concat(rest);
  }
  const two=n=>String(n).padStart(2,"0");
  const calendar=d=>d.getFullYear()+"-"+two(d.getMonth()+1)+"-"+two(d.getDate());
  function publication(job,now=Date.now()){
    if(job.changed||job.missing||job.withdrawn||job.paused||job.indexed)return null;
    const day=job.published;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day))return null;
    const stamp=Date.parse(day);
    if(!Number.isFinite(stamp)||new Date(stamp).toISOString().slice(0,10)!==day)return null;
    const ash=job.source==="Ashby",smart=job.source==="SmartRecruiters";
    if(!ash&&!smart&&job.source!=="Greenhouse")return null;
    // The source calendar day is intentional. UTC midnight must not turn a
    // date-only field into the previous day in western time zones.
    const age=(Date.parse(calendar(new Date(now)))-stamp)/86400000;
    const field=smart?"releasedDate":ash?"publishedAt":"first_published";
    const label=smart?"平台发布":ash?"最近发布":"首次发布";
    return {day,field,age,label,known:age>=0,text:(age<0?"平台日期待核":label)+" "+day};
  }
  function discovered(job){
    const first=job.first||"";
    const stamp=Date.parse(first.length===10?first+"T00:00:00":first);
    return Number.isFinite(stamp)?stamp:0;
  }
  function reportStamp(report,now=Date.now()){
    const current=new Date(now),today=calendar(current);
    const kind=report?.retry?.passes?"补查":report?.trigger==="daily"?"定时":
      report?.trigger==="manual"?"手动":"检查";
    const end=new Date(report?.end);
    if(!report?.end||!Number.isFinite(end.getTime()))return {label:kind,notice:""};
    const day=calendar(end);
    const label=kind+" "+(day===report.day?"":day+" ")+two(end.getHours())+":"+two(end.getMinutes());
    // The local HTML cannot know whether a background run succeeded. Only
    // describe the loaded snapshot. Never reload over drafts or volatile data.
    const notice=day<today?"本页尚未载入今天的检查结果。检查结束后请刷新页面。":
      day===today&&current.getHours()>=8&&end.getHours()<8&&report.trigger==="manual"?
        "本页显示早于 08:00 的手动检查。若已完成定时检查，请刷新页面。":"";
    return {label,notice};
  }
  function deadline(job,now=Date.now()){
    const info=job.deadline;
    if(!info||job.changed||job.missing||job.paused||job.withdrawn)return null;
    if(info.kind==="ongoing")return {status:"ongoing",label:"滚动接收"};
    const review={status:"review",label:"截止信息待核"};
    if(!["time","date"].includes(info.kind))return review;
    const exact=info.kind==="time";
    if(exact&&!/(?:Z|[+-]\d\d:\d\d)$/.test(info.when))return review;
    const stamp=new Date(info.when);
    if(!Number.isFinite(stamp.getTime()))return review;
    if(!exact&&stamp.toISOString().slice(0,10)!==info.when)return review;
    // Day-only dates are floating dates. Parsing them as midnight UTC and
    // then displaying local time can shift the day for users west of UTC.
    const day=exact?calendar(stamp):info.when;
    const remaining=exact?stamp.getTime()-now:Date.parse(day)-Date.parse(calendar(new Date(now)));
    const expired=remaining<0||(exact&&remaining===0);
    const soon=!expired&&remaining<=7*86400000;
    const clock=exact?" "+two(stamp.getHours())+":"+two(stamp.getMinutes())+
      (stamp.getSeconds()?":"+two(stamp.getSeconds()):""):"";
    const shift=stamp.getTimezoneOffset(),abs=Math.abs(shift);
    const zone=exact?"本机 UTC"+(shift<=0?"+":"−")+two(Math.floor(abs/60))+":"+two(abs%60):"时刻和时区待核";
    const label=expired?"截止信息待复核":day+clock+" 截止";
    return {status:expired?"elapsed":"upcoming",soon,day,clock,zone,label,instant:exact?stamp.getTime():null};
  }
  // Only redraw time-sensitive content at a local day boundary, a timezone
  // change or a precise deadline crossing. Read calendar days in local time.
  function clockWindow(jobs,now=Date.now()){
    const current=new Date(now);
    let next=new Date(current.getFullYear(),current.getMonth(),current.getDate()+1).getTime();
    let key=calendar(current)+"/"+current.getTimezoneOffset()+"/";
    for(const job of jobs){
      if(job.deadline?.kind!=="time")continue;
      const due=deadline(job,now);
      if(due?.instant==null)continue;
      key+=due.status==="elapsed"?"x":due.soon?"s":"u";
      const change=due.soon?due.instant:due.instant-7*86400000;
      if(change>now)next=Math.min(next,change);
    }
    return {key,delay:Math.min(60000,Math.max(50,next-now))};
  }
  function closingOrder(a,b){
    const weight=row=>row?.status==="upcoming"?0:row?.status==="elapsed"?2:1;
    const diff=weight(a)-weight(b);
    if(diff||weight(a)!==0)return diff;
    return a.day.localeCompare(b.day)||(a.instant??0)-(b.instant??0);
  }
  function scheduleStatus(job,now=Date.now()){
    if(job.changed||job.missing||job.withdrawn||job.paused)return "";
    const rows=(job.conditions||[]).filter(row=>row.type==="schedule");
    if(rows.some(row=>row.issue==="different"))return "different";
    if(rows.some(row=>row.issue==="review"))return "review";
    const starts=rows.map(row=>row.startMonth).filter(month=>/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month));
    const month=calendar(new Date(now)).slice(0,7);
    return starts.length&&starts.every(m=>m<month)?"past":"";
  }
  function payInfo(job){
    const text=job.pay||[],fields=job.boardPay||[];
    const valid=text.filter(r=>r.low&&!r.issue);
    const cents=value=>Math.round(Number(String(value).replaceAll(",",""))*100);
    const equal=(a,b)=>a.unit===b.unit&&cents(a.low)===cents(b.low)&&cents(a.high)===cents(b.high);
    const rows=[...text];
    for(const row of fields){
      if(!valid.some(other=>equal(row,other)&&!other.degree&&!other.prorated&&
         (other.market||"")===(row.tier||"")))rows.push(row);
    }
    const overlap=!!(fields.length&&text.length);
    const different=overlap&&(valid.length!==text.length||fields.some(row=>!valid.some(item=>equal(row,item)))||
      valid.some(item=>!fields.some(row=>equal(item,row))));
    const review=different||rows.some(row=>!!row.issue||row.unit==="unknown");
    return {rows,different,review};
  }
  function meetsConditions(j,f,now){
    if(!f.workMode&&!f.payMode&&!f.conditionMode&&!f.closingMode&&!f.publishedMode)return true;
    if(j.changed||j.missing||j.paused||j.withdrawn)return false;
    if(f.publishedMode){
      const pub=publication(j,now);
      if(f.publishedMode==="unknown"){if(pub?.known)return false;}
      else if(!pub?.known||f.publishedMode==="week"&&pub.age>=7||f.publishedMode==="month"&&pub.age>=30)return false;
    }
    if(f.closingMode){
      const item=deadline(j,now);
      if(f.closingMode==="soon"?!item?.soon:f.closingMode!==(item?.status||"unknown"))return false;
    }
    if(f.workMode&&(j.workplace?.mode||"unknown")!==f.workMode)return false;
    if(f.payMode){
      const {rows:pay,review}=payInfo(j);
      if(f.payMode==="stated"){if(!pay.some(p=>p.low&&!p.issue))return false;}
      else if(f.payMode==="review"){if(!review)return false;}
      else if(f.payMode==="unknown"){if(pay.length)return false;}
      else if(!pay.some(p=>!p.issue&&p.unit===f.payMode))return false;
    }
    if(f.conditionMode==="graduation")return !!j.dateQuote&&!j.dateConflict;
    if(f.conditionMode==="bachelor")return j.degree?.status==="bachelor";
    if(f.conditionMode==="education"&&j.degree)return true;
    if(f.conditionMode==="scheduleReview")return !!scheduleStatus(j,now);
    if(f.conditionMode==="authorization"&&j.authQuote)return true;
    if(f.conditionMode==="experience"&&(j.experienceQuote||experienceOpen(j)||
       ["experience","alternative"].includes(j.levelEvidence?.field)))return true;
    if(f.conditionMode==="submission")return !!j.submission?.length;
    if(f.conditionMode==="applicationLimit")return !!j.submission?.some(row=>["limit","annual"].includes(row.kind));
    return !f.conditionMode||!!j.conditions?.some(item=>item.type===f.conditionMode);
  }
  const areaNames={backend:"后端",full:"全栈",ai:"AI 应用",data:"数据 / ML"};
  const areaKinds={work:"职责原文",option:"可选方向",review:"已有核对记录",title:"职位标题"};
  function jobAreas(job){
    if(job.changed||job.missing||job.paused||job.withdrawn)return [];
    const items=new Map((job.areas||[]).map(area=>[area,{area,kind:job.reviewed?"review":"title"}]));
    for(const row of job.areaEvidence||[])items.set(row.area,row);
    return [...items.values()];
  }
  function selectedArea(job,filter){
    const [mode,area]=filter.split(":");
    return jobAreas(job).find(row=>row.area===(area||mode)&&(!area||mode===row.kind));
  }
  function areaGroups(rows){
    const groups=new Map();
    for(const {area,kind,lead,quote} of rows){
      const key=JSON.stringify([kind,lead,quote]);
      if(!groups.has(key))groups.set(key,{names:[],kind,lead,quote});
      groups.get(key).names.push(areaNames[area]);
    }
    return [...groups.values()];
  }
  function searchJob(j,terms){
    if(!terms.length)return true;
    const content = [j.company,j.title,j.location,j.id,j.source,...j.skills].join(" ").toLowerCase();
    return terms.every(t=>{
      const name=matcher.canonical(t);
      if(!name)return content.includes(t);
      return j.skills.some(s=>(matcher.canonical(s)||s)===name)||
             matcher.terms(j.title).includes(name)||j.company.toLowerCase()===t;
    });
  }
  function filter(jobs,state,f,match=()=>({rank:4,entries:[],overlap:[]}),now=Date.now()){
    const terms = f.search.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const matches = jobs.filter(j => {
      if(f.intake&&!f.intake.keys.has(j.key))return false;
      if(f.extraBoards&&!f.extraBoards.has(j.board))return false;
      if (f.platform==="directory"&&!j.discovered) return false;
      if (f.platform&&f.platform!=="directory"&&j.source!==f.platform) return false;
      if (f.keys ? !f.keys.has(j.key) : info(state,j.key).status !== f.tab) return false;
      if (!f.keys && f.tab==="new" && !inDiscovery(j,f)) return false;
      if (f.kind && j.kind!==f.kind) return false;
      if (f.area && !selectedArea(j,f.area)) return false;
      if (f.sponsor && (!j.visaQuote || j.changed || j.missing)) return false;
      if (!meetsConditions(j,f,now)) return false;
      if (f.matchMode==="entry" && !match(j).entries.length) return false;
      if (f.matchMode==="skills" && !match(j).overlap.length) return false;
      if (f.matchMode==="resume" && !match(j).versions?.length) return false;
      return searchJob(j,terms);
    });
    const dates=f.order==="closing"?new Map(matches.map(j=>[j,deadline(j,now)])):null;
    const published=f.order==="published"?new Map(matches.map(j=>{
      const info=publication(j,now);
      return [j,info?.known?info.day:""];
    })):null;
    // Sort within the opt-in pool without lifting its limit in the main feed.
    const rank=j=>f.kind==="experience"&&experienceOpen(j)?graduation(j,state.grad)[0]:fit(j,state.grad)[0];
    matches.sort((a,b) => {
      const left=rank(a),right=rank(b),diff=left-right;
      const recent=discovered(b)-discovered(a);
      if (f.order==="time") return recent || diff;
      if(published){
        if(left>=4||right>=4)return diff||recent;
        return published.get(b).localeCompare(published.get(a))||diff||recent;
      }
      if (dates){
        if(left>=4||right>=4)return diff||recent;
        return closingOrder(dates.get(a),dates.get(b))||diff||recent;
      }
      if (f.order==="evidence"){
        // Keep known conflicts and stale postings below active opportunities regardless of overlap.
        if(left>=4||right>=4)return diff||recent;
        return match(a).rank-match(b).rank || diff || recent;
      }
      if(f.kind==="experience"&&left<4&&right<4&&experienceOpen(a)&&experienceOpen(b)){
        const priority={internCredit:0,yearUnclear:1,workYear:2};
        return (priority[a.levelEvidence.field]-priority[b.levelEvidence.field])||diff||recent;
      }
      return diff || recent;
    });
    return f.order==="company"?roundRobin(matches,rank):matches;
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
    if("remember" in raw && typeof raw.remember!=="boolean") throw new Error("浏览偏好无效");
    out.remember=raw.remember??true;
    if("visits" in raw && !obj(raw.visits)) throw new Error("浏览记录无效");
    for(const [key,time] of Object.entries(raw.visits||{})){
      if(!validKey(key)||!Number.isSafeInteger(time)||time<=0||time>8640000000000000)
        throw new Error("浏览记录无效");
      out.visits[key]=time;
    }
    for (const [key,r] of Object.entries(raw.records)) {
      if (!validKey(key) || !obj(r) ||
          typeof r.status!=="string" || !Object.hasOwn(tabs,r.status) || typeof r.date!=="string" ||
          (r.status==="applied" ? (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) ||
           !Number.isFinite(Date.parse(r.date)) || new Date(r.date).toISOString().slice(0,10)!==r.date) : r.date!=="") ||
          typeof r.resume!=="string" || r.resume.length>100 || typeof r.note!=="string" || r.note.length>1500)
        throw new Error("记录不完整，未导入");
      out.records[key]={status:r.status,date:r.date,resume:r.resume,note:r.note};
    }
    return out;
  }
  function changes(report,jobs){
    const events=report?.events||{};
    return {
      new:new Set(events.new),updated:new Set(events.updated),returned:new Set(events.returned),
      missing:new Set(events.missing),withdrawn:new Set(events.withdrawn),
      baseline:new Set(events.baseline),
      related:new Set(jobs.filter(j=>j.related?.length&&!j.missing).map(j=>j.key))
    };
  }
  function breakdown(jobs,state,report,now=Date.now()){
    // Account for each snapshot row once. An applied role can also be missing.
    const visible=[],companies=new Set();
    let handled=0,hidden=0;
    for(const job of jobs){
      if(info(state,job.key).status!=="new"){handled++;continue;}
      if(!inDiscovery(job,{})){hidden++;continue;}
      visible.push(job);
      companies.add(job.company.trim().toLowerCase());
    }
    const groups=changes(report,jobs);
    const precise=value=>typeof value==="string"&&/T\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(value)?Date.parse(value):NaN;
    const end=precise(report?.end);
    // A supplement can overlap both intake groups. Never derive a time
    // ordering from a release or report containing only the calendar day.
    const after=new Set(jobs.filter(j=>(groups.new.has(j.key)||groups.baseline.has(j.key))&&
      precise(j.first)>end).map(j=>j.key));
    const subset=keys=>({keys,count:visible.filter(j=>keys.has(j.key)).length});
    // Partition existing-board discoveries only, independent of their posting
    // date. A successful check must be evidenced, never guessed by day or time.
    const sources={batch:new Set(),review:new Set(),replay:new Set(),unverified:new Set()};
    const captured=new Set(report?.captured),records=new Map(jobs.map(j=>[j.key,j]));
    for(const key of groups.new){
      const kind=records.get(key)?.intakeProof?.kind;
      if(kind==="review"||kind==="replay")sources[kind].add(key);
      else if(captured.has(key))sources.batch.add(key);
      else sources.unverified.add(key);
    }
    const origin=Object.fromEntries(Object.entries(sources).map(([k,v])=>[k,subset(v)]));
    const posted=Object.fromEntries(["week","month","unknown"].map(publishedMode=>
      [publishedMode,visible.filter(j=>meetsConditions(j,{publishedMode},now)).length]));
    return {visible:visible.length,companies:companies.size,handled,hidden,origin,posted,
      new:subset(groups.new),baseline:subset(groups.baseline),after:subset(after),
      sponsor:visible.filter(j=>j.visaQuote&&!j.changed).length};
  }
  // The overview is a shortcut, not an application status or an eligibility
  // score. Do not surface unavailable sources or roles the user put aside.
  function focus(jobs,state,report,syncs={},now=Date.now()){
    const groups=changes(report,jobs),options=[];
    for(const job of jobs){
      const status=info(state,job.key).status;
      if(!["new","saved"].includes(status)||job.kind==="experience"||job.paused||syncs[job.board]?.error||report?.drops?.[job.board])continue;
      const [rank,reason]=fit(job,state.grad);
      if(rank>=4||job.degree?.status==="conflict"||scheduleStatus(job,now)==="past")continue;
      const due=deadline(job,now);
      if(due?.status==="elapsed")continue;
      const saved=status==="saved";
      let category="";
      if(due?.soon)category="closing";
      else if(groups.updated.has(job.key)&&saved)category="savedChange";
      else if(groups.new.has(job.key)&&!saved)category="new";
      else if(groups.returned.has(job.key))category="returned";
      if(category)options.push({job,category,saved,rank,reason,due});
    }
    const order={closing:0,savedChange:1,new:2,returned:3};
    options.sort((a,b)=>order[a.category]-order[b.category]||closingOrder(a.due,b.due)||
      Number(b.saved)-Number(a.saved)||a.rank-b.rank||b.job.first.localeCompare(a.job.first));
    return options;
  }
  function boardHistory(job,state){
    // Only status and date are relevant here. Never copy personal notes,
    // filenames or resume excerpts into the other job's display.
    const rows=[];
    for(const [key,record] of Object.entries(state.records)){
      if(key===job.key||!key.startsWith(job.board+":")||!["applied","saved"].includes(record.status))continue;
      rows.push({key,status:record.status,date:record.date});
    }
    return rows.sort((a,b)=>b.date.localeCompare(a.date)||a.key.localeCompare(b.key));
  }
  return {blank,info,fit,graduation,filter,searchJob,jobAreas,selectedArea,areaGroups,areaNames,areaKinds,
          read,update,tabs,changes,visit,merge,deadline,publication,focus,boardHistory,importPlan,reportStamp,scheduleStatus,payInfo,
          jobHash,linkedJob,clockWindow,levelLabel,breakdown,kinds,experienceOpen,inDiscovery,contractReview};
})();
if (typeof module!=="undefined") module.exports=Forge;
