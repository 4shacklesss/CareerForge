"use strict";
// Read-only checks for the next action on a saved posting. No personal text
// or readiness score is returned. Dates are local calendar dates, not instants.
const Preparation=(()=>{
  const F=typeof module!=="undefined"?require("./model.js"):Forge;
  const labels={source:"先查官网",history:"核对投递",conditions:"核对条件",files:"准备材料",manual:"本人复核"};
  const units={day:" 天",month:" 个月"};
  function shift(start,span,unit){
    if(!/^\d{4}-\d\d-\d\d$/.test(start)||!Number.isInteger(span)||span<1||span>999||!Object.hasOwn(units,unit))return null;
    const d=new Date(start+"T00:00:00Z");
    if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==start)return null;
    if(unit==="day")d.setUTCDate(d.getUTCDate()+span);
    else{
      // Keep a calendar-month period as months, clamping to the last
      // real day when the destination month lacks the original date.
      const day=d.getUTCDate();
      d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+span+1);d.setUTCDate(0);
      d.setUTCDate(Math.min(day,d.getUTCDate()));
    }
    return d.getUTCFullYear()>9999?null:d.toISOString().slice(0,10);
  }
  function windowCheck(job,state,day){
    if(job.changed||job.missing||job.paused||job.withdrawn||job.indexed)return null;
    const rules=job.submission||[],limits=rules.filter(r=>r.kind==="limit");
    if(!limits.length||rules.some(r=>r.kind==="conflict"))return null;
    const {count,span,unit}=limits[0];
    if(!Number.isInteger(count)||count<1||count>99||!shift(day,span,unit)||
       limits.some(r=>r.count!==count||r.span!==span||r.unit!==unit))return null;
    const rows=[];
    for(const record of F.boardHistory(job,state)){
      if(record.status!=="applied")continue;
      const end=shift(record.date,span,unit);
      const part=!end||record.date>day?"invalid":end===day?"edge":end>day?"inside":"outside";
      rows.push({key:record.key,date:record.date,part});
    }
    const total=part=>rows.filter(r=>r.part===part).length;
    const inside=total("inside"),edge=total("edge"),invalid=total("invalid");
    const summary=span+units[unit]+"内最多 "+count+" 份。本机在同一招聘板有 "+inside+" 条其他已投记录落在期内"+
      (edge?"，另有 "+edge+" 条在边界日":"")+(invalid?"，"+invalid+" 条日期待核":"")+"。";
    const action=inside>=count?"本机期内条数已达到原文上限，先核对适用范围。":
      edge||invalid?"请先核对边界、日期和其他渠道的申请记录。":"请补查其他渠道的记录和原文适用范围。";
    return {count,span,unit,inside,edge,invalid,rows,summary,action};
  }
  const cautions={
    annual:"同一岗位每年一次，请查该岗位本轮及往年申请。",
    season:"重新申请要看招聘季和上次结果，请核对原文。",
    reapply:"请查同岗是否仍在处理中，以及上次被拒日期。不能用投递日推算。",
    recommend:"招聘方建议集中申请一个岗位。先比较其他方向。",
    multiple:"有意多个方向时需要分别申请。请核对招聘方建议。",
    sameRole:"芝加哥和纽约属于同一岗位，选一处申请。",
    once:"请先核对美国和加拿大的提交记录，避免重复。",
    route:"一次申请需选择方向，先确认最想做的方向。",
    delay:"多次提交可能延迟审核。先比较其他方向。",
    conflict:"申请次数的原文有冲突，请以官网最新政策为准。"
  };
  function plan(job,state,{syncs={},drops={},now=Date.now()}={}){
    const current=new Date(now);
    const day=[String(current.getFullYear()),String(current.getMonth()+1).padStart(2,"0"),
               String(current.getDate()).padStart(2,"0")].join("-");
    const due=F.deadline(job,now),schedule=F.scheduleStatus(job,now);
    const result={key:job.key,day,due,steps:[],window:null};
    const add=(kind,text)=>{
      if(!result.steps.length)result.kind=kind;
      result.steps.push({kind,text});
    };
    const sourceProblem=job.withdrawn||job.missing||job.changed||job.paused||job.indexed||
      syncs[job.board]?.error||drops[job.board]||!syncs[job.board]?.success;
    if(sourceProblem){
      add("source","职位或来源待复核，先到官网确认是否还开放、要求是否改变。");
      return result;
    }
    if(due?.status==="elapsed")add("source","记录的截止时间已过，先查官网是否延期。");
    if(schedule==="past")add("source","原文的开始月份已过，先确认是否仍有合适批次。");
    if(result.kind)return result;
    const rules=job.submission||[],has=kind=>rules.some(r=>r.kind===kind);
    const history=F.boardHistory(job,state);
    const similar=history.filter(r=>job.related?.includes(r.key));
    const submitted=similar.filter(r=>r.status==="applied").length;
    if(similar.length)add("history","相似岗位已投 "+submitted+" 条，待投 "+(similar.length-submitted)+" 条。核对岗位编号和团队。");
    const window=windowCheck(job,state,day);
    result.window=window;
    if(window)add("history",window.summary+window.action);
    else if(has("limit")&&!has("conflict"))add("history","次数或时间范围无法可靠计算，请核对申请说明。");
    if(has("limit")&&rules.some(r=>r.kind==="limit"&&/each role only once/i.test(r.quote)))
      add("history","该期限内同一岗位只能申请一次，请比对岗位编号。");
    for(const [kind,text] of Object.entries(cautions))if(has(kind))add("history",text);
    const [rank,reason]=F.fit(job,state.grad);
    if(rank>=5||job.dateConflict||job.degree?.status==="conflict")
      add("conditions",job.dateConflict?"毕业时间表述有冲突，请逐项核对。":reason+"，请核对职位要求。");
    if(F.contractReview(job))add("conditions","实习标题和合同类型不同，先确认聘用类型。");
    if(job.locationEvidence?.source==="description")
      add("conditions","招聘板写 "+job.location+"，正文写 "+job.locationEvidence.office+"，请确认实际办公城市。");
    if(schedule)add("conditions","原文的开始时间或实习安排需确认。");
    if(job.roleOption)add("conditions","开发工作可能只是可选任务，请确认具体职责。");
    const listedPrograms=/\bF1-OPT, F1-CPT\b/i.test(job.noSponsorQuote||"");
    if(listedPrograms)add("conditions","招聘方在限制中列出 F1-OPT 和 F1-CPT，请先复核原文。");
    if(has("transcript"))add("files","准备最新成绩单，和简历一起提交。");
    if(has("pdf"))add("files","按招聘方说明准备最新版 PDF 简历。");
    if(!F.info(state,job.key).resume?.trim())add("files","核实简历中的经历并记下版本。");
    if(rank>0&&rank<5&&!job.dateConflict&&job.degree?.status!=="conflict")add("manual",reason+"。");
    if(!listedPrograms&&(job.noSponsorQuote||job.authQuote||job.visaCaution||job.visaConflict?.length))
      add("manual","核对招聘方的工作许可和担保原文。");
    if(has("untilFilled"))add("manual","招满可能提前结束，尽快确认申请入口仍然开放。");
    if(!result.steps.length)add("manual","去官网逐项确认岗位、资格和附件，再自行决定是否提交。");
    return result;
  }
  return {labels,windowCheck,plan};
})();
if(typeof module!=="undefined")module.exports=Preparation;
