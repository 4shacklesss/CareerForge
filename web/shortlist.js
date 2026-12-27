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
      .sort((a,b)=>areaOrder.indexOf(a.kind)-areaOrder.indexOf(b.kind));
    const python=(!area||area==="python")&&(j.technical||[])
      .filter(r=>r.quote&&r.skills.includes("Python")&&techOrder.includes(r.kind))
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
    const pool=[],period=filters.period||state.grad;
    for(const j of jobs){
      if(F.info(state,j.key).status!=="new"){groups.handled.push(j);continue;}
      const sync=syncs[j.board];
      if(j.changed||j.missing||j.paused||j.withdrawn||sync?.error||!sync?.success||drops[j.board]){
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
      const direction=signals(j,filters.area);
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
      pool.push({job:j,direction,deadline,schedule,time,visa,flags,restrictions,evidence,order});
    }
    pool.sort(compare);
    return {groups,period,pool,items:nextFive(pool)};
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
  return {plan,reasons,seasons,timing,sponsor,signals,nextStep,scenarios};
})();
if(typeof module!=="undefined")module.exports=Shortlist;
