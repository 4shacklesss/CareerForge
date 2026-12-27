"use strict";
function shortlistPanel({$,el,btn,jobs,syncs,drops,get,match,date,hasProfile,inspect,save}){
  const dialog=$("shortPanel"),list=$("shortList"),pane=$("shortDetails"),audit=$("shortAudit");
  const visaLabels={yes:"明示提供担保",no:"明示不提供担保",conflict:"担保原文有冲突",
    review:"许可限制待核",unknown:"担保待核"};
  const filters=()=>({area:$("shortArea").value,kind:$("shortKind").value,period:$("shortPeriod").value,
    visa:$("shortVisa").value});
  let result,current="",review=false,lastSaved=0;
  const skipped=new Set(),undo=[];
  const input=()=>({jobs,syncs,drops,match,filters:filters(),state:get(),skipped});
  const make=()=>Shortlist.plan(input());
  const rowText=j=>j.company+" · "+j.title;
  function openJob(j){
    dialog.close();
    inspect(j);
  }
  function auditView(){
    audit.replaceChildren();
    const split=Shortlist.scenarios(input());
    function foldRows(label,group,dates=false){
      if(!group.length)return;
      const fold=el("details"),head=el("summary","",label+" · "+group.length);
      fold.append(head);
      for(const j of group){
        const extra=dates&&j.dateQuote?" · "+j.dateQuote:"";
        fold.append(btn(rowText(j)+extra,"shortExcluded",()=>openJob(j)));
      }
      audit.append(fold);
    }
    audit.append(el("h3","","从 "+jobs.length+" 条记录中选出 "+result.pool.length+" 条供核对"),
      el("p","","从所有未处理的默认岗位出发，不套用主列表的搜索和筛选。切换条件会重新开始一轮，不修改工作台设置。"),
      el("h3","","如果毕业月份变化"),
      el("p","","保持本轮其他条件不变，按 6 月毕业保留 "+(split.both.length+split.june.length)+" 条，按 12 月保留 "+
        (split.both.length+split.dec.length)+" 条。两边都保留 "+split.both.length+" 条，其中 "+split.unknown+
        " 条缺少明确窗口。保留只代表尚未发现月份冲突，学期、返校和入职要求仍需核对。"));
    foldRows("仅 6 月试算保留",split.june,true);
    foldRows("仅 12 月试算保留",split.dec,true);
    foldRows("两个月份均有冲突",split.neither,true);
    audit.append(el("h3","","排序与证据"),
      el("p","","先看 AI 应用、后端、全栈的职责原文，或 Python 的要求与工作内容。其他方向线索、备选技术和一般软件岗随后。组内先看七天内截止的岗位，再参考本机经历与技能、投递限制、毕业窗口及发布日期。每组尽量分散公司。"),
      el("p","","AI、全栈和后端包括可选团队。Python 需要有具体技术语境，排除单纯提到的记录。资料里的同名技术仅是核对线索。未知毕业月份、工作许可与担保需求都不会代填。"),
      el("h3","","未入选的记录"),
      el("p","","每条只列首个原因。展开可回工作台查看。"));
    for(const [reason,group] of Object.entries(result.groups))
      foldRows(Shortlist.reasons[reason],group,reason==="graduation");
  }
  function addProof(parent,label,copy){
    if(!copy)return;
    parent.append(el("p","shortProofLabel",label),el("blockquote","",copy));
  }
  function directionLabel(d){
    return [...d.areas.map(r=>Forge.areaNames[r.area]+(r.kind==="option"?"（可选）":"")),
      ...(d.python&&d.python.kind!=="mention"?["Python"]:[])].join(" · ")||"软件工程";
  }
  function proof(item){
    const {job:j,evidence:e,direction:d}=item;
    const block=el("div","shortProof");
    const example=d.areas[0],python=d.python;
    const heading=example?Forge.areaNames[example.area]+" · "+Forge.areaKinds[example.kind]:"";
    if(example){
      if(example.kind==="review"){
        block.append(el("p","shortProofLabel",heading+" · "+j.reviewed),
          el("p","","已有的方向标签，实际分工请看官网原文。"));
      }else addProof(block,heading,example.quote||j.title);
    }
    if(python&&python.kind!=="mention"&&python.quote!==example?.quote)
      addProof(block,"Python · "+Matching.types[python.kind],python.quote);
    if(j.roleQuote&&j.roleQuote!==example?.quote&&j.roleQuote!==python?.quote)
      addProof(block,j.roleOption?"可能的开发任务":"开发职责原文",[j.roleOption,j.roleQuote].filter(Boolean).join(" … "));
    if(!block.children.length)addProof(block,"职位标题",j.title);
    const personal=el("div","shortMatch");
    const entry=e.entries?.[0],file=e.versions?.[0];
    if(entry){
      personal.append(el("b","","经历线索 · "+entry.title),el("p","",entry.matched.join("、")));
    }else if(e.personal?.length)personal.append(el("b","","我的技能 · "+e.personal.join("、")));
    if(file){
      const tied=e.versions.filter(r=>r.leading).length;
      personal.append(el("p","","简历提及 · "+file.label+" · "+file.found.slice(0,4).map(n=>n.skill).join("、")+
        (tied>1?"（"+tied+" 个版本并列）":"")));
    }
    if(e.toCheck?.length)personal.append(el("p","","要求中尚无对应经历或技能标签 · "+e.toCheck.join("、")));
    if(!personal.children.length&&hasProfile())personal.append(el("p","","没有找到与本机资料重合的技术线索。"));
    if(personal.children.length)block.append(personal);
    return block;
  }
  function checks(item){
    const {job:j,visa,time,deadline,flags}=item;
    const box=el("div","shortChecks");
    if(deadline?.status==="upcoming")box.append(el("strong","shortUrgent",deadline.label+" · "+deadline.zone));
    box.append(el("strong","",time[1]+" · "+visaLabels[visa]));
    if(flags.length)box.append(el("p","",flags.join("。")+"。"));
    const plan=Preparation.plan(j,get(),{syncs,drops});
    const check=plan.kind==="history"||plan.kind==="files"&&j.submission?.some(r=>["pdf","transcript"].includes(r.kind));
    box.append(el("p","shortAdvice","下一步　"+(check?plan.steps[0].text:Shortlist.nextStep(item))));
    if(j.dateQuote)box.append(el("p","shortDate",j.dateQuote));
    const hint=el("details"),lines=[];
    for(const msg of [j.visaQuote,j.noSponsorQuote,j.visaCaution,...(j.visaConflict||[]),j.authQuote,
      ...(j.conditions||[]).filter(r=>["authorization","clearance","schedule"].includes(r.type)).map(r=>r.quote),
      ...(j.submission||[]).map(r=>r.quote),...(j.degree?.evidence||[]).map(r=>r.quote),
      ...(j.deadline?.evidence||[]).map(r=>r.quote)]){
      if(msg&&!lines.includes(msg))lines.push(msg);
    }
    hint.append(el("summary","","比较 6 月和 12 月"+(lines.length?" · 核对条款":"")));
    for(const period of ["june","dec"]){
      hint.append(el("p","","2027 年 "+Shortlist.seasons[period]+"毕业 · "+Shortlist.timing(j,period)[1]));
    }
    for(const msg of lines)hint.append(el("blockquote","",msg));
    if(Forge.contractReview(j))hint.append(el("blockquote","","typeOfEmployment.id = permanent"));
    box.append(hint);
    return box;
  }
  function skip(items){
    if(!items.length)return;
    const keys=items.map(r=>r.job.key);
    undo.push({keys,current});
    for(const key of keys)skipped.add(key);
    render("略过 "+keys.length+" 条，未改动投递状态。");
  }
  function addToSaved(j){
    // Do not let a repeated click save the next, newly rendered card.
    if(Date.now()-lastSaved<650)return;
    if(!make().pool.some(r=>r.job.key===j.key)){
      render("岗位或时间已变化，请重新核对。");return;
    }
    if(!save(j)){
      $("shortNote").textContent="保存失败，请检查存储权限或其他窗口的修改。本次未加入待投。";
      return;
    }
    lastSaved=Date.now();
    render(j.company+" 已加入待投，未提交申请。");
  }
  function details(item){
    const j=item.job;
    const info=el("div","shortInfo",j.company+"　/　"+Forge.kinds[j.kind]);
    const title=el("h3","",j.title);
    const location=el("p","shortPlace",[j.location,j.source,"最近见到 "+date(j.last)].filter(Boolean).join(" · "));
    const actions=el("div","shortActions");
    actions.append(btn("加入待投","primary",()=>addToSaved(j)),btn("查看详情","",()=>openJob(j)),
      btn("本轮略过","",()=>skip([item])));
    pane.replaceChildren(info,title,location,actions,checks(item),proof(item));
    pane.scrollTop=0;
  }
  function choose(position,focus=false){
    const count=result.items.length;
    if(!count)return;
    const index=(position+count)%count;
    const card=result.items[index];
    current=card.job.key;
    $("shortPosition").textContent=(index+1)+" / "+count;
    [...list.children].forEach((button,n)=>button.setAttribute("aria-pressed",String(n===index)));
    list.children[index].scrollIntoView?.({block:"nearest"});
    $("shortPosition").setAttribute("aria-label","第 "+(index+1)+" 条，"+rowText(card.job));
    details(card);
    if(focus)pane.focus?.({preventScroll:true});
  }
  function shift(by){
    const i=result.items.findIndex(r=>r.job.key===current);
    choose(i+by);
  }
  function displayMode(){
    audit.hidden=!review;
    $("shortQueue").hidden=review;
    $("shortWhy").setAttribute("aria-expanded",String(review));
    $("shortWhy").textContent=review?"返回推荐":"入选规则";
    $("shortUndo").hidden=review||!undo.length;
    $("shortReset").hidden=review||!skipped.size;
    $("shortBatch").hidden=review||result.items.length===result.pool.length;
    if(review)auditView();
  }
  function render(message=""){
    result=make();
    const items=result.items;
    $("shortCurrent").textContent="随工作台 · "+Shortlist.seasons[get().grad];
    $("shortMode").textContent=hasProfile()?"本机资料与岗位原文":"按岗位原文 · 未使用个人资料";
    $("shortTotal").textContent="候选 "+result.pool.length+" 条　当前展示 "+items.length+" 条";
    $("shortNote").textContent=message||"仅在本页试算。加入待投后仍需自己申请。";
    for(const id of ["shortPrev","shortNext","shortPosition"])$(id).hidden=items.length<2;
    list.replaceChildren();
    for(const [i,row] of items.entries()){
      const j=row.job,button=btn("","",()=>choose(i));
      button.setAttribute("data-key",j.key);
      button.append(el("span","shortNum",String(i+1).padStart(2,"0")));
      const main=el("span","shortMain");
      main.append(el("strong","",j.company),el("span","shortRole",j.title),
        el("span","shortTags",Forge.kinds[j.kind]+" · "+directionLabel(row.direction)));
      button.append(main);
      button.title=rowText(j);
      list.append(button);
    }
    if(items.length)choose(Math.max(0,items.findIndex(r=>r.job.key===current)));
    else{
      current="";
      list.append(el("p","shortEmpty","本轮没有更多岗位"));
      pane.replaceChildren(el("h3","",skipped.size?"本轮已看完":"没有符合试算条件的岗位"),
        el("p","","可调整方向、类型、毕业或担保条件，或打开「入选规则」查看原因。"));
    }
    displayMode();
  }
  function restart(){
    skipped.clear();undo.length=0;current="";
    render();
  }
  for(const id of ["shortArea","shortKind","shortPeriod","shortVisa"])$(id).onchange=restart;
  $("shortOpen").onclick=()=>{
    review=false;
    render();
    dialog.showModal();
  };
  $("shortClose").onclick=()=>dialog.close();
  $("shortNext").onclick=()=>shift(1);
  $("shortPrev").onclick=()=>shift(-1);
  $("shortWhy").onclick=()=>{
    review=!review;
    displayMode();
    if(review){audit.scrollTop=0;audit.focus?.({preventScroll:true});}
  };
  $("shortUndo").onclick=()=>{
    const last=undo.pop();
    if(!last)return;
    for(const key of last.keys)skipped.delete(key);
    current=last.current;
    render("已撤销上次略过。");
  };
  $("shortReset").onclick=restart;
  $("shortBatch").onclick=()=>skip(result.items);
  return ()=>{if(dialog.open)render();};
}
