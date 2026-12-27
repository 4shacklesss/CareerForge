"use strict";
// Offline triage. Each retained record has exactly one destination. The
// ordering below prioritizes what to read next, never predicts an interview.
const Shortlist=(()=>{
  const F=typeof module!=="undefined"?require("./model.js"):Forge;
  const reasons={handled:"待投、已投或暂缓",source:"来源或原文待复核",restricted:"经验或学历等限制",
    kind:"其他招聘类型",timing:"截止或开始时间待复核",graduation:"毕业窗口不同",
    sponsor:"不符合担保筛选",area:"缺少该方向的证据",skipped:"本轮已略过"};
  const seasons={year:"月份待定",spring:"春季",summer:"夏季",fall:"秋季",dec:"12 月",june:"6 月"};
  const techOrder=["required","qualification","work","choice","preferred","mention"];
  const areaOrder=["work","title","review","option"];
  const tracks=["ai","backend","full","python"];
  const scopes={ai:"AI 应用",backend:"后端",full:"全栈",python:"Python",all:"软件工程综合"};
  function timing(j,period){
    if(j.dateConflict)return [3,"毕业日期有冲突"];
    if(j.window==="student")return [2,"核对学籍与返校要求"];
    if(period==="june"){
      // June can belong to spring or summer depending on the institution.
      if(["spring","summerTerm"].includes(j.window))return [2,"核对 6 月所属学期"];
      if(["june","july"].includes(j.window))return [0,"在毕业月份上限内"];
      period="summer";
    }
    const [rank,text]=F.graduation(j,period);
    return [rank,rank===3?"毕业时间待核":text];
  }
  function sponsor(j){
    if(j.visaConflict?.length||(j.visaQuote&&j.noSponsorQuote))return "conflict";
    if(j.noSponsorQuote)return "no";
    if(j.visaCaution)return "review";
    return j.visaQuote?"yes":"unknown";
  }
  function signals(j,area){
    const areas=F.jobAreas(j).filter(r=>["ai","backend","full"].includes(r.area)&&(!area||area===r.area))
      .filter(r=>r.kind==="title"||r.kind==="review"||(["work","option"].includes(r.kind)&&
        typeof r.quote==="string"&&r.quote.trim()))
      .sort((a,b)=>areaOrder.indexOf(a.kind)-areaOrder.indexOf(b.kind));
    const python=(!area||area==="python")&&(j.technical||[])
      .filter(r=>typeof r?.quote==="string"&&r.quote.trim()&&Array.isArray(r.skills)&&
        r.skills.includes("Python")&&techOrder.includes(r.kind))
      .sort((a,b)=>techOrder.indexOf(a.kind)-techOrder.indexOf(b.kind))[0];
    if(area==="python"&&(!python||python.kind==="mention"))return null;
    if(area&&area!=="python"&&!areas.length)return null;
    const work=areas.some(r=>r.kind==="work");
    const direct=python&&["required","qualification","work"].includes(python.kind);
    const rank=work||direct?0:areas.some(r=>r.kind!=="option")?1:
      areas.length||(python&&python.kind!=="mention")?2:3;
    return {areas,python:python||null,rank};
  }
  function compare(a,b){
    for(let i=0;i<a.order.length;i++){
      const diff=a.order[i]-b.order[i];
      if(diff)return diff;
    }
    return a.job.key.localeCompare(b.job.key);
  }
  function nextStep({job:j,restrictions,schedule,time,visa,evidence:e,direction:d}){
    if(restrictions.length)return "核对投递次数、渠道和已有记录，再决定投哪个方向。";
    if(F.contractReview(j))return "向招聘方确认这是否为实习，以及具体起止时间。";
    if(j.roleOption)return "核对可选项目和团队分配，确认有多少时间能用于写代码。";
    if(j.submission?.some(r=>r.kind==="transcript"))return "准备最新成绩单和简历，再核对实习起止时间。";
    if(schedule)return "对照原文中的时间范围，确认自己能参加完整周期。";
    if(j.authQuote||j.conditions?.some(r=>["authorization","clearance"].includes(r.type)))
      return "先读许可条款，单独确认工作授权和入职条件。";
    if(["review","conflict","no"].includes(visa))return "先核对签证条款和个人是否需要担保。";
    if(j.degree?.status==="conflict")return "核对学位类型和在读要求，确认本科生是否可申请。";
    if(j.window==="student")return "确认实习结束时是否仍在读，以及是否必须返校。";
    if(time[0])return j.kind==="intern"?"核对实习起止时间、毕业窗口和返校要求。":"确认该岗位何时入职，以及是否接受你的毕业月份。";
    if(e.toCheck?.length)return "找一段能证明 "+e.toCheck[0]+" 的经历，核对是否达到原文要求。";
    if(e.entries?.length)return "准备讲清「"+e.entries[0].title+"」里你如何使用 "+e.entries[0].matched[0]+"，以及如何验证结果。";
    if(d.python&&d.python.kind!=="mention")return "核对 Python 在团队中的实际用途，准备一个可以演示的项目。";
    return "对照官网中的核心职责，选一段能说明你具体贡献的项目经历。";
  }
  function nextFive(ranked){
    const used=new Set(),group=[],rest=[];
    for(const item of ranked){
      const company=item.job.company.trim().replace(/\s+/g," ").toLowerCase();
      if(used.has(company))rest.push(item);
      else {used.add(company);group.push(item);}
      if(group.length===5)return group;
    }
    return group.concat(rest.slice(0,5-group.length));
  }
  function plan({jobs,state,syncs,drops={},match,filters={},skipped=new Set(),now=Date.now()}){
    const groups=Object.fromEntries(Object.keys(reasons).map(k=>[k,[]]));
    const pool=[],period=filters.period||state.grad,seen=new Set();
    // A temporary union can add exactly one scope to a named base direction.
    // A malformed extra must never turn into the unrestricted direction.
    const also=tracks.includes(filters.area)&&filters.also!==filters.area&&
      (tracks.includes(filters.also)||filters.also==="all")?filters.also:"";
    for(const j of jobs){
      if(typeof j.key!=="string"||!j.key){groups.source.push(j);continue;}
      if(seen.has(j.key))continue;
      seen.add(j.key);
      if(F.info(state,j.key).status!=="new"){groups.handled.push(j);continue;}
      const sync=syncs[j.board];
      if(!j.last||j.changed||j.missing||j.paused||j.withdrawn||sync?.error||!sync?.success||drops[j.board]){
        groups.source.push(j);continue;
      }
      if(!F.inDiscovery(j,{})||!["intern","grad"].includes(j.kind)){
        groups.restricted.push(j);continue;
      }
      if(filters.kind&&filters.kind!==j.kind){groups.kind.push(j);continue;}
      const deadline=F.deadline(j,now),schedule=F.scheduleStatus(j,now);
      if(deadline?.status==="elapsed"||schedule==="past"){groups.timing.push(j);continue;}
      const time=timing(j,period);
      if(time[0]>=4){groups.graduation.push(j);continue;}
      const visa=sponsor(j);
      if((filters.visa==="omit"&&visa==="no")||(filters.visa==="yes"&&visa!=="yes")){
        groups.sponsor.push(j);continue;
      }
      // The union is applied at the direction gate only. A dual match keeps
      // its original label, rank and evidence. A skip survives scope changes.
      const original=signals(j,filters.area);
      const direction=original||(also&&signals(j,also==="all"?"":also));
      if(!direction){groups.area.push(j);continue;}
      if(skipped.has(j.key)){groups.skipped.push(j);continue;}
      const evidence=match(j),history=F.boardHistory(j,state);
      const previous=history.filter(r=>r.status==="applied").length;
      const restrictions=(j.submission||[]).filter(r=>["limit","annual","route","sameRole","reapply","season","once","conflict"].includes(r.kind));
      const flags=[];
      if(restrictions.length)flags.push("先核对投递次数或渠道");
      if(F.contractReview(j))flags.push("标题写实习，合同字段为长期");
      if(j.locationEvidence?.source==="description")flags.push("办公城市另有说法，正文写 "+j.locationEvidence.office);
      if(j.roleOption)flags.push("示例开发任务，实际分工待确认");
      if(schedule)flags.push("核对实际起止时间");
      if(j.degree?.status==="conflict")flags.push("学历条件有冲突");
      if(j.authQuote||j.conditions?.some(r=>["clearance","authorization"].includes(r.type)))
        flags.push("另有工作许可或安全许可条款");
      if(previous)flags.push("同一招聘板已投 "+previous+" 条");
      const profileRank=evidence.rank??4;
      const urgent=deadline?.soon;
      const order=[
        direction.rank,urgent?0:1,urgent?(deadline.instant??Date.parse(deadline.day)):0,
        profileRank,previous&&restrictions.length?1:0,
        time[0],flags.length,visa==="yes"?0:1,evidence.versions?.length?0:1,
        -(Date.parse(F.publication(j,now)?.day)||0)
      ];
      pool.push({job:j,direction,deadline,schedule,time,visa,flags,restrictions,evidence,order,added:!original});
    }
    pool.sort(compare);
    // Make at least one of the newly previewed candidates visible when the
    // original top five would otherwise hide every addition.
    const first=also&&pool.find(row=>row.added);
    const items=nextFive(first?[first,...pool.filter(row=>row!==first)]:pool);
    return {groups,period,pool,items,also};
  }
  function boundaries(j,direction){
    const notes=[];
    if(/\b(?:embedded|firmware)\b/i.test(j.title)){
      notes.push("嵌入式或固件方向，请核对设备开发与应用开发的比重。");
    }else if(j.roleQuote&&!j.roleOption){
      notes.push("开发任务来自正文，先核对编程在日常工作中的占比。");
    }
    if(direction.python?.kind==="choice")notes.push("Python 仅列为选项，主语言需核实。");
    if(direction.python?.kind==="preferred")notes.push("Python 是加分项，实际使用频率待核。");
    if(direction.python?.kind==="work"&&direction.python.skills.length>1)
      notes.push("工作内容涉及多种技术，Python 的使用比重待核。");
    if(j.roleOption||direction.areas.some(a=>a.kind==="option"))notes.push("可选团队或项目，分工待确认。");
    return notes;
  }
  function sample({job:j,direction:d,time,visa}){
    // Keep examples free of personal matches and application history.
    const area=d.areas[0],tech=d.python;
    const leadTech=tech&&tech.kind!=="mention"&&(!area||area.kind!=="work"&&d.rank===0);
    const proof=leadTech?{topic:"python",kind:tech.kind,quote:tech.quote}:
      area?{topic:area.area,kind:area.kind,quote:area.quote||j.title,lead:area.lead||""}:
      {topic:"all",kind:j.roleQuote?(j.roleOption?"option":"work"):"title",
        quote:j.roleQuote||j.title,lead:j.roleOption||""};
    return {key:j.key,company:j.company,title:j.title,source:j.source,last:j.last,proof,visa,time:time[1],
      reviewed:proof.kind==="review"?j.reviewed:"",
      notes:boundaries(j,d),permission:!!(j.authQuote||j.conditions?.some(r=>["clearance","authorization"].includes(r.type)))};
  }
  function shortage(groups,filters){
    // These are first-exclusion counts, never a claim about hiring odds.
    const keys=Object.keys(groups).filter(k=>groups[k].length&&k!=="area")
      .sort((a,b)=>groups[b].length-groups[a].length);
    const reason=groups.skipped.length?"skipped":filters.visa&&groups.sponsor.length?"sponsor":keys[0]||"";
    const next=reason==="skipped"?"undo":reason==="source"?"refresh":"explore";
    return {reason,count:reason?groups[reason].length:0,next};
  }
  function explore(input){
    // Use exactly the same clock instant, personal state, exclusions and
    // selection pipeline for each counterfactual. Compare complete candidate
    // pools by posting key, never displayed batches or sums across tracks.
    const now=input.now??Date.now(),filters=input.filters||{};
    const current=plan({...input,now}),options=[];
    let excluded=current.groups;
    if(!current.also&&tracks.includes(filters.area)){
      const base=new Set(current.pool.map(r=>r.job.key));
      for(const area of [...tracks,"all"]){
        if(area===filters.area)continue;
        const trial=plan({...input,now,filters:{...filters,area:area==="all"?"":area,also:""}});
        if(area==="all")excluded=trial.groups;
        const rows=trial.pool.filter(r=>!base.has(r.job.key));
        if(!rows.length)continue;
        const examples=nextFive(rows).slice(0,2);
        if(area==="all"){
          // Keep a general software example visible when every top-ranked
          // posting is already represented by a more specific alternative.
          const named=new Set(options.flatMap(o=>o.added));
          const other=rows.find(r=>!named.has(r.job.key));
          if(other&&examples.every(r=>named.has(r.job.key)))examples[1]=other;
        }
        options.push({area,added:rows.map(r=>r.job.key),direct:rows.filter(r=>r.direction.rank===0).length,
          optional:rows.filter(r=>r.direction.rank===2).length,examples:examples.map(sample)});
      }
      // Keep the full software pool as a separate fallback, not a competing
      // speciality that would always win just by being larger.
      options.sort((a,b)=>Number(a.area==="all")-Number(b.area==="all")||
        b.direct-a.direct||b.added.length-a.added.length);
    }
    const shortfall=!current.also&&!options.length&&current.pool.length<5?shortage(excluded,filters):null;
    return {current,options,shortfall};
  }
  function scenarios(input){
    // Partition one month-neutral pool. Timing is the only input allowed
    // to change, so unrelated exclusions can never appear as month conflicts.
    const {pool}=plan({...input,filters:{...input.filters,period:"year"}});
    const out={both:[],june:[],dec:[],neither:[],unknown:0};
    for(const {job} of pool){
      const june=timing(job,"june")[0]<4,dec=timing(job,"dec")[0]<4;
      out[june?(dec?"both":"june"):(dec?"dec":"neither")].push(job);
      if(job.window==="unknown"||!job.window||job.dateConflict)out.unknown++;
    }
    return out;
  }
  return {plan,explore,scopes,boundaries,reasons,seasons,timing,sponsor,signals,nextStep,scenarios};
})();
if(typeof module!=="undefined")module.exports=Shortlist;
