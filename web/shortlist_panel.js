"use strict";
function shortlistPanel({$,el,btn,jobs,syncs,drops,get,match,date,hasProfile,inspect,save}){
  const dialog=$("shortPanel"),list=$("shortList"),pane=$("shortDetails"),audit=$("shortAudit");
  const visaLabels={yes:"明示提供担保",no:"明示不提供担保",conflict:"担保原文有冲突",
    review:"许可限制待核",unknown:"担保待核"};
  const expansion=$("shortExpansion"),scopeNames=Shortlist.scopes;
  const filters=()=>({area:$("shortArea").value,kind:$("shortKind").value,period:$("shortPeriod").value,
    visa:$("shortVisa").value,also});
  let result,current="",review=false,lastSaved=0,also="",previous="",expanding=false,options=[],shortfall;
  const skipped=new Set(),undo=[];
  const input=()=>({jobs,syncs,drops,match,filters:filters(),state:get(),skipped});
  const make=()=>Shortlist.plan(input());
  const rowText=j=>j.company+" · "+j.title;
  function openJob(j){
    dialog.close();
    inspect(j);
  }
  function shortfallText(){
    if(!shortfall)return "";
    const {reason,count,next}=shortfall;
    const limit=reason?Shortlist.reasons[reason]+" "+count+" 条。":"";
    const step=next==="undo"?"可撤销上次略过。":next==="refresh"?
      "可运行 Refresh.cmd 复查来源。":"可运行 Explore.cmd 试查更多公司。";
    return limit+step;
  }
  function scopeSummary(){
    const best=options[0],name=scopeNames[filters().area];
    const expand=$("shortExpand");
    $("shortScope").hidden=!also&&(review||!best&&!shortfall);
    $("shortRevert").hidden=!also;
    expand.hidden=!!also;
    expand.setAttribute("aria-expanded",String(expanding));
    expand.setAttribute("aria-controls",shortfall?"shortAudit":"shortExpansion");
    expand.textContent=expanding?"返回推荐":shortfall?"查看原因":"查看依据";
    let label="";
    if(also){
      const scope=also==="all"?scopeNames.all:name+" + "+scopeNames[also];
      label=scope+" · 多出 "+result.pool.filter(r=>r.added).length+" 条";
    }else if(best){
      label=(best.area==="all"?"看软件工程综合":"同时看 "+scopeNames[best.area])+
        "，可多 "+best.added.length+" 条";
      if(!best.direct&&best.area!=="all")label+="（"+(best.area==="python"?"仅备选或偏好":"方向待核")+"）";
    }else if(shortfall)label=(result.pool.length?"综合范围只有 "+result.pool.length+" 条。":"综合范围暂无候选。")+shortfallText();
    $("shortSignal").textContent=label;
  }
  function applyScope(option){
    if(!expanding||also||!options.includes(option))return;
    // Recheck the identity of all additions at the moment of confirmation,
    // so a deadline crossing cannot silently substitute a different list.
    const fresh=Shortlist.explore(input()).options.find(o=>o.area===option.area);
    if(!fresh||fresh.added.length!==option.added.length||fresh.added.some((k,i)=>k!==option.added[i])){
      render("候选已经变化，请重新核对再切换。");
      return;
    }
    previous=current;current="";also=option.area;expanding=false;
    render("已保留本轮略过。先看一条原方向以外的岗位。");
    pane.focus?.({preventScroll:true});
  }
  function previewExample(item){
    const row=el("section","scopeExample");
    const {proof:p}=item;
    const label=p.topic==="python"?"Python · "+Matching.types[p.kind]:
      scopeNames[p.topic]+" · "+(p.kind==="review"?"方向标签核对于 "+item.reviewed+"，实际职责待核":Forge.areaKinds[p.kind]);
    row.append(el("strong","",rowText(item)),el("small","",item.source+" · #"+item.key.split(":").at(-1)+
      " · 最近见到 "+date(item.last)+" · "+item.time+" · "+visaLabels[item.visa]));
    if(p.quote===item.title&&!p.lead)row.append(el("p","shortProofLabel",label));
    else addProof(row,label,[p.lead,p.quote].filter(Boolean).join(" … "));
    const notes=item.notes.slice();
    if(item.permission)notes.push("另有工作许可或安全许可条款，请先核对。");
    if(notes.length)row.append(el("p","scopeCaveat",notes.join(" ")));
    return row;
  }
  function quality(option){
    if(option.direct)return "其中 "+option.direct+" 条有职责或技术要求原文";
    if(option.area==="all")return "按软件工程综合范围试算，具体分工待核";
    if(option.area==="python")return "仅列为备选语言或加分项";
    if(!option.optional)return "仅有职位标题或方向标签";
    if(option.optional===option.added.length)return "仅有可选团队或项目";
    return "来自职位标题、方向标签或可选分工";
  }
  function expansionView(){
    const original=scopeNames[filters().area];
    const all=options.find(o=>o.area==="all"),allKeys=new Set(all.added);
    expansion.replaceChildren(el("h3","",original+" "+result.pool.length+" 条 · 综合可多看 "+all.added.length+" 条"),
      el("p","","只调整方向，保留其它筛选和本轮略过。各组编号可能重叠，数量不能相加。"));
    const grid=el("div","scopeGrid");
    for(const option of options){
      const name=scopeNames[option.area],broad=option.area==="all";
      const card=el("article","scopeCard"),head=el("div","scopeHead");
      const label=broad?"本轮看综合":"本轮也看 "+name;
      const choose=btn(label,option===options[0]?"primary":"",()=>applyScope(option));
      choose.setAttribute("data-add-area",option.area);
      head.append(el("h4","",name+"　+"+option.added.length),choose);
      const same=broad&&options.find(o=>o!==all&&o.added.length===allKeys.size&&o.added.every(k=>allKeys.has(k)));
      card.append(head,el("small","scopeQuality",same?"与上面的 "+scopeNames[same.area]+" 多出同一批岗位。":quality(option)));
      if(!same)for(const item of option.examples)card.append(previewExample(item));
      else{
        card.className+=" scopeSame";
        if(options.length===3)grid.className+=" scopeStack";
      }
      grid.append(card);
    }
    expansion.append(grid);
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
      el("p","","从所有未处理的默认岗位出发，不套用主列表的搜索和筛选。临时增加一个方向保留本轮略过，手动更改下拉条件会重开一轮。"));
    if(shortfall)audit.append(el("p","scopeCaveat","保持其他条件时，当前快照没有更多岗位。"+shortfallText()));
    if(also)audit.append(el("p","","新增岗位按编号去重，原方向命中的岗位保留原有依据。每组先展示一条原方向以外的岗位。"));
    audit.append(el("h3","","如果毕业月份变化"),
      el("p","","保持本轮其他条件不变，按 6 月毕业保留 "+(split.both.length+split.june.length)+" 条，按 12 月保留 "+
        (split.both.length+split.dec.length)+" 条。两边都保留 "+split.both.length+" 条，其中 "+split.unknown+
        " 条缺少明确窗口。保留只代表尚未发现月份冲突，学期、返校和入职要求仍需核对。"));
    foldRows("仅 6 月试算保留",split.june,true);
    foldRows("仅 12 月试算保留",split.dec,true);
    foldRows("两个月份均有冲突",split.neither,true);
    audit.append(el("h3","","排序与证据"),
      el("p","","方向试算按新增岗位中有明确职责或 Python 工作与资格原文的数量优先，再看总增量。每组最多预览两条，软件工程综合单独列在最后。"),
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
    const context=Shortlist.boundaries(j,item.direction);
    if(context.length)box.append(el("p","scopeCaveat",context.join(" ")));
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
    const info=el("div","shortInfo",(item.added?"本轮多看 · ":"")+j.company+"　/　"+Forge.kinds[j.kind]);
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
    scopeSummary();
    expansion.hidden=!expanding;
    audit.hidden=!review;
    $("shortQueue").hidden=review||expanding;
    $("shortWhy").setAttribute("aria-expanded",String(review));
    $("shortWhy").textContent=review?"返回推荐":"入选规则";
    $("shortUndo").hidden=review||expanding||!undo.length;
    $("shortReset").hidden=review||expanding||!skipped.size;
    $("shortBatch").hidden=review||expanding||result.items.length===result.pool.length;
    if(review)auditView();
    if(expanding)expansionView();
    else expansion.replaceChildren();
  }
  function render(message=""){
    ({current:result,options,shortfall}=Shortlist.explore(input()));
    if(!options.length)expanding=false;
    const items=result.items;
    $("shortCurrent").textContent="随工作台 · "+Shortlist.seasons[get().grad];
    $("shortMode").textContent=hasProfile()?"本机资料与岗位原文":"按岗位原文 · 未使用个人资料";
    $("shortTotal").textContent="候选 "+result.pool.length+" 条　当前展示 "+items.length+" 条";
    $("shortNote").textContent=message||"仅在本页试算。加入待投后仍需自己申请。";
    for(const id of ["shortPrev","shortNext","shortPosition"])$(id).hidden=items.length<2;
    list.hidden=!items.length;
    list.replaceChildren();
    for(const [i,row] of items.entries()){
      const j=row.job,button=btn("","",()=>choose(i));
      button.setAttribute("data-key",j.key);
      button.append(el("span","shortNum",String(i+1).padStart(2,"0")));
      const main=el("span","shortMain");
      main.append(el("strong","",j.company),el("span","shortRole",j.title),
        el("span","shortTags",(row.added?"本轮多看 · ":"")+Forge.kinds[j.kind]+" · "+directionLabel(row.direction)));
      button.append(main);
      button.title=rowText(j);
      list.append(button);
    }
    if(items.length)choose(Math.max(0,items.findIndex(r=>r.job.key===current)));
    else{
      current="";
      pane.replaceChildren(el("h3","",skipped.size?"本轮已看完":"没有符合试算条件的岗位"),
        el("p","",options.length?"下面是同时看 "+scopeNames[options[0].area]+" 时能多看的一例。点「查看依据」比较其它方向。":
          also?"可恢复原方向，或打开「入选规则」查看未入选原因。":"打开「入选规则」查看各项排除原因。"));
      if(options.length)pane.append(previewExample(options[0].examples[0]));
    }
    displayMode();
  }
  function restart(){
    skipped.clear();undo.length=0;current="";previous="";also="";expanding=false;
    render();
  }
  for(const id of ["shortArea","shortKind","shortPeriod","shortVisa"])$(id).onchange=restart;
  $("shortOpen").onclick=()=>{
    review=false;expanding=false;
    render();
    dialog.showModal();
  };
  $("shortClose").onclick=()=>dialog.close();
  $("shortNext").onclick=()=>shift(1);
  $("shortPrev").onclick=()=>shift(-1);
  $("shortWhy").onclick=()=>{
    expanding=false;review=!review;
    displayMode();
    if(review){audit.scrollTop=0;audit.focus?.({preventScroll:true});}
  };
  $("shortExpand").onclick=()=>{
    if(also)return;
    if(shortfall){$("shortWhy").click();return;}
    if(!options.length)return;
    expanding=!expanding;review=false;
    displayMode();
    if(expanding){expansion.scrollTop=0;expansion.focus?.({preventScroll:true});}
  };
  $("shortRevert").onclick=()=>{
    if(!also)return;
    also="";current=previous;previous="";review=false;
    render("已恢复原方向，保留本轮略过和投递记录。");
    pane.focus?.({preventScroll:true});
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
