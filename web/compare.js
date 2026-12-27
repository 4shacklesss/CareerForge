"use strict";
// A comparison is temporary. Only the stable job keys live in the selection.
// No private free text, resume names, or application dates go into the table.
const JobComparison=(()=>{
  const model=typeof module!=="undefined"?require("./model.js"):Forge;
  const terms=typeof module!=="undefined"?require("./match.js"):Matching;
  const MAX=3,SIZE=7;
  const id=n=>"ABC"[n];
  const unique=items=>[...new Set(items.filter(Boolean))];
  const join=items=>unique(items).join("、");
  const text=items=>unique(items).join(" · ");
  const quotes=items=>(items||[]).map(item=>item.quote);
  const brief=(value,proof=[],warn=false)=>({value:value||"待核实",proof:unique(proof),warn:!!warn});

  function candidates(all,pins,state,source,query,shown,selected){
    const terms=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let items=source==="all"?all:source==="saved"?all.filter(j=>model.info(state,j.key).status==="saved"):
      source==="recent"?all.filter(j=>state.visits[j.key]).sort((a,b)=>state.visits[b.key]-state.visits[a.key]):
      shown;
    if(source==="shown"&&selected){
      const row=items.find(j=>j.key===selected);
      if(row)items=[row,...items.filter(j=>j!==row)];
    }
    return items.filter(j=>!pins.includes(j.key)&&model.searchJob(j,terms));
  }

  function column(job,{state,match,wage,ruleName,offices,date,syncs={},drops={},now=Date.now()}){
    const unavailable=job.missing||job.withdrawn||job.paused||job.changed;
    const [rank,fit]=model.graduation(job,state.grad);
    const restriction=job.limit||(job.higher?"研究生岗位":"");
    const dates=model.deadline(job,now);
    const published=model.publication(job,now);
    const dateLabel=dates?.status==="elapsed"?dates.day+dates.clock+" · 已过原文时间":dates?.label;
    const conditions=(...types)=>(job.conditions||[]).filter(x=>types.includes(x.type));
    const study=job.degree,office=job.workplace;
    const schedule=conditions("schedule");
    const timing=model.scheduleStatus(job,now);
    const schools={bachelor:"提及本科或大学年级",advanced:"面向研究生",conflict:"学历条件不一致",
      preferred:"偏好硕博",review:"学历待核"};
    const assess=study?.status==="bachelor"&&study.evidence.some(x=>x.kind==="preferred");
    const limitations=conditions("authorization","clearance");
    const visa=job.visaConflict?"条款不一致":job.visaCaution?"部分情形受限":
      job.noSponsorQuote?"明确不提供":job.visaQuote?"明确提及提供":"担保待核";
    const money=model.payInfo(job);
    const amount=money.different?"两处薪资待核":money.rows.map(r=>
      text([r.tier,r.market,r.degree,wage(r)])).join("\n");
    const salaries=[
      ...(job.boardPay||[]).map(row=>text([job.source,row.tier,row.currency,row.interval,
        row.low===row.high?row.low:row.low+" – "+row.high])),
      ...(job.pay||[]).flatMap(row=>[row.lead,row.quote])
    ];
    const groups=job.technical||[];
    const evidence=match(job);
    const resumeTerms=unique((evidence.versions||[]).flatMap(v=>(v.found||[]).map(n=>n.skill)));
    const skills=unique(groups.filter(g=>g.kind!=="mention").flatMap(g=>g.skills));
    const experience=unique([job.experienceQuote,model.experienceOpen(job)||
      ["experience","alternative"].includes(job.levelEvidence?.field)?job.levelEvidence.quote:"",
      ...quotes(conditions("experience"))]);
    const permit=unique([job.authQuote,...quotes(limitations)]);
    const directions=model.jobAreas(job);
    const degreeProof=unique([...quotes(study?.evidence),...quotes(conditions("education"))]);
    const reason=job.paused?"来源已暂停":job.withdrawn?"来源已下架":job.missing?"来源暂未列出":
      job.changed?"原文有变":syncs[job.board]?.error?"最近同步失败":drops[job.board]?"来源数量异常":
      job.indexed?"仅有索引":"";
    const record=model.info(state,job.key);
    const rows=[
      ["我的进度",brief(model.tabs[record.status])],
      ["岗位类型",brief(model.kinds[job.kind]+(model.contractReview(job)?" · 合同类型待核":""),
        job.levelEvidence?[text([model.levelLabel(job.levelEvidence),job.levelEvidence.quote])]:[],model.contractReview(job))],
      ["岗位方向",brief(text([directions.map(d=>model.areaNames[d.area]+" · "+model.areaKinds[d.kind]).join("\n"),
        job.roleOption?"开发任务待确认":""]),
        unique([job.roleOption,job.roleQuote,...model.areaGroups(directions).filter(d=>d.quote)
          .map(d=>text([d.names.join("、"),d.lead,d.quote]))]))],
      ["初筛限制",brief(restriction||"—",unique([job.poolQuote]),restriction)],
      ["毕业窗口",brief(job.dateConflict?"毕业条件待复核":fit,[job.dateQuote,job.quote],rank>=2||job.dateConflict)],
      ["学历与在读",brief(text([schools[study?.status],assess?"另有硕博偏好":"",
        !study&&degreeProof.length?"有在读条件":""]),degreeProof,study&&study.status!=="bachelor")],
      ["申请截止",brief(text([dateLabel,dates?.zone]),quotes(job.deadline?.evidence),
        dates?.soon||dates?.status==="elapsed"||dates?.status==="review")],
      ["招聘板日期",brief(published?.text,published?[text([job.source,published.field,published.day])]:[],published&&!published.known)],
      ["工作地点",brief(job.location,[job.locationEvidence?.quote,job.locationEvidence?.office],
        job.locationEvidence?.source==="description")],
      ["办公方式",brief(offices[office?.mode],office?.evidence.map(e=>
        text([{field:"招聘板",location:"地点",description:"正文",tag:"招聘标签"}[e.source],e.quote])),office?.mode==="conflict")],
      ["薪资",brief(amount,salaries,money.review)],
      ["实习安排",brief(({past:"开始月份已过",review:"实习日期待核",different:"日期有不同版本"})[timing]||
        (schedule.length?schedule[0].quote:job.kind==="intern"?"":"—"),quotes(schedule),timing)],
      ["签证担保",brief(visa,[job.visaQuote,job.noSponsorQuote,job.visaCaution,...(job.visaConflict||[])],
        job.visaConflict||job.noSponsorQuote||job.visaCaution)],
      ["许可与审查",brief(text([job.authQuote||conditions("authorization").length?"提及工作许可":"",
        conditions("clearance").length?"提及安全许可":""]),permit,permit.length)],
      ["经验条件",brief(experience[0],experience)],
      ["技术线索",brief(text([!groups.length&&job.skills.length?"仅有标签":"",join(skills.length?skills:job.skills)]),groups.map(g=>
        text([terms.types[g.kind],g.heading,g.quote])))],
      ["我的技术交集",brief(evidence.unusable?"暂不对照":evidence.active?
        join(evidence.overlap)||"未找到相同技术词":"尚未填写技能或经历")],
      ["简历提及",brief(join(resumeTerms)||"未找到相同技术词")],
      ["申请说明",brief((job.submission||[]).map(ruleName).join("\n"),quotes(job.submission),
        job.submission?.some(x=>["limit","annual"].includes(x.kind)))],
      ["来源",brief(text([job.source,date(job.last),reason]),[],reason)]
    ];
    // Old snapshots can be opened in detail. Never present them as current
    // conditions in a direct comparison with an active role.
    if(unavailable){
      for(const row of rows.slice(2,-1))row[1]=brief("查看历史详情");
    }
    return {key:job.key,reason,hasLimit:!!restriction&&!unavailable,hasResumeMatch:!!resumeTerms.length&&!unavailable,rows};
  }

  function table(jobs,context,onlyDifferences){
    const now=context.now??Date.now();
    const columns=jobs.map(job=>column(job,{...context,now}));
    const rows=[];
    let same=0;
    for(const [index,[label]] of (columns[0]?.rows||[]).entries()){
      if(label==="初筛限制"&&!columns.some(c=>c.hasLimit))continue;
      if(label==="简历提及"&&!columns.some(c=>c.hasResumeMatch))continue;
      const values=columns.map(c=>c.rows[index][1]);
      const identical=new Set(values.map(v=>JSON.stringify(v))).size===1;
      if(identical&&values.length>1)same++;
      if(onlyDifferences&&identical)continue;
      rows.push({label,values,identical});
    }
    return {columns,rows,same};
  }

  function create({$,el,btn,jobs,index,get,match,wage,ruleName,offices,syncs,drops,date,jump,toast}){
    const pins=[],badges=new Map(),small=matchMedia("(max-width: 720px)");
    const panel=$("comparePanel"),sheet=$("compareSheet"),search=$("compareSearch"),source=$("compareSource");
    let shown=[],selected="",currentButton,quick,page=0,picking=false,pair=[0,1];
    const position=key=>pins.indexOf(key);
    function sync(){
      const count=pins.length;
      $("compareCount").hidden=!count;
      $("compareCount").textContent=String(count);
      $("compareOpen").setAttribute("aria-label","岗位对比"+(count?"，已选 "+count+" 个":""));
      for(const [key,badge] of badges){
        const n=position(key);
        badge.hidden=n<0;
        badge.textContent=n<0?"":"对比 "+id(n);
      }
      if(currentButton){
        const n=position(selected);
        currentButton.textContent=n<0?"＋ 加入对比":"✓ 对比 "+id(n);
        currentButton.setAttribute("aria-pressed",String(n>=0));
        currentButton.setAttribute("aria-label",n<0?"加入对比":"移出对比 "+id(n));
      }
      if(quick){
        quick.hidden=!count;
        quick.textContent=count===1?"已选 1 个 · 选择另一岗位对比":"查看岗位对比 · "+count+" 个";
      }
    }
    function resetPicker(){
      source.value="shown";search.value="";page=0;
    }
    function remove(key){
      const n=position(key);
      if(n===-1)return;
      pins.splice(n,1);
      pair=[0,1];
      picking=pins.length<2;
      if(picking)resetPicker();
      sync();
      if(panel.open){
        render();
        (picking?search:$("compareDiff")).focus?.({preventScroll:true});
      }
    }
    function add(key){
      if(position(key)>=0||!index.has(key))return;
      if(pins.length===MAX){
        open("已选 3 个岗位。移除一个后可以加入其他岗位。");
        return;
      }
      pins.push(key);
      sync();
      if(panel.open){
        picking=pins.length<2;
        if(pins.length===MAX)pair=[0,2];
        render();
        (picking?search:$("compareDiff")).focus?.({preventScroll:true});
      }else{
        toast("已加入对比 "+id(position(key))+" · "+pins.length+" / 3");
      }
    }
    function badge(job){
      const tag=el("span","compareMark");
      badges.set(job.key,tag);
      return tag;
    }
    function reset(shownJobs,keepDetail=false){
      shown=shownJobs;
      badges.clear();
      if(!keepDetail){currentButton=null;quick=null;selected="";}
    }
    function attach(top,job){
      selected=job.key;
      currentButton=btn("","comparePin",()=>{
        if(position(job.key)>=0)remove(job.key);
        else add(job.key);
      });
      top.append(currentButton);
      quick=btn("","compareQuick",()=>open());
      sync();
      return quick;
    }
    function open(message=""){
      if(panel.open)return;
      resetPicker();
      picking=pins.length<2;
      pair=[0,1];
      $("compareDiff").checked=false;
      render(message);
      panel.showModal();
      if(picking)search.focus?.({preventScroll:true});
    }
    function clear(){
      pins.length=0;
      sync();
      panel.close();
    }
    function picker(){
      const selectedBox=$("compareChosen"),list=$("compareList");
      selectedBox.replaceChildren();
      for(const [n,key] of pins.entries()){
        const job=index.get(key);
        const tag=btn("","comparePicked",()=>remove(key));
        tag.title=job.company+" · "+job.title;
        tag.setAttribute("aria-label","移出对比 "+id(n)+" "+job.company+" "+job.title);
        tag.append(el("b","",id(n)),el("span","",tag.title),el("span","removeMark","×"));
        selectedBox.append(tag);
      }
      selectedBox.hidden=!pins.length;
      const state=get(),items=candidates(jobs,pins,state,source.value,search.value,shown,selected);
      const pages=Math.max(1,Math.ceil(items.length/SIZE));
      page=Math.min(Math.max(page,0),pages-1);
      list.replaceChildren();
      for(const job of items.slice(page*SIZE,page*SIZE+SIZE)){
        const item=btn("","compareCandidate",()=>add(job.key));
        const main=el("span","compareCandidateText"),[rank,why]=model.fit(job,state.grad);
        const reason=job.paused?"来源已暂停":job.indexed?"仅有索引":why;
        const status=model.info(state,job.key).status;
        main.append(el("strong","",job.company+" · "+job.title),
          el("small","",text([job.location,model.kinds[job.kind],status!=="new"?model.tabs[status]:"",
            "#"+job.id])),el("span",rank>=4||job.paused||job.indexed?"candidateAlert":"candidateHint",reason));
        item.append(main,el("span","candidateAdd","＋ 加入"));
        list.append(item);
      }
      if(!items.length){
        const hint=source.value==="recent"&&!state.remember?"浏览记录已暂停，可切换到其他范围。":
          "没有其他匹配岗位。试试清空关键词或切换范围。";
        list.append(el("p","compareEmpty",hint));
      }
      list.scrollTop=0;
      $("comparePage").textContent=items.length?items.length+" 个候选 · "+(page+1)+" / "+pages:"0 个候选";
      $("comparePrior").disabled=page===0;
      $("compareNext").disabled=page+1>=pages;
    }
    function heading(job,n,reason){
      const cell=el("th","cmpHeading");
      cell.setAttribute("scope","col");
      const brand=el("div","cmpBrand"),drop=btn("×","cmpRemove",()=>remove(job.key));
      drop.setAttribute("aria-label","移出对比 "+id(n)+" "+job.company+" "+job.title);
      brand.append(el("b","",id(n)),el("span","",job.company),drop);
      const detail=btn(job.title,"cmpTitle",()=>{
        panel.close();
        jump(job);
        if(matchMedia("(max-width: 850px)").matches)$("detail").scrollIntoView({block:"start"});
      });
      detail.title="查看详情 · "+job.title+" #"+job.id;
      const identifier=String(job.id);
      const code=el("small","cmpId","#"+(identifier.length>16?"…"+identifier.slice(-12):identifier));
      code.title="#"+identifier;
      cell.append(brand,detail,code);
      if(reason)cell.append(el("small","cmpWarn",reason));
      return cell;
    }
    function cellFor(value){
      const cell=el("td",value.warn?"cmpWarn":"");
      cell.append(el("span","cmpValue",value.value));
      const proof=value.proof.filter(line=>line!==value.value);
      if(proof.length){
        const block=el("details","cmpProof");
        block.append(el("summary","","核对依据"+(proof.length>1?" · "+proof.length:"")));
        for(const line of proof)block.append(el("blockquote","",line));
        cell.append(block);
      }
      return cell;
    }
    function view(){
      const pairOnly=small.matches&&pins.length===3;
      const indices=pairOnly?pair:pins.map((_,n)=>n);
      const visible=indices.map(i=>index.get(pins[i]));
      const pairs=$("comparePairs");
      pairs.hidden=!pairOnly;
      pairs.replaceChildren();
      if(pairOnly){
        for(const indices of [[0,1],[0,2],[1,2]]){
          const name=indices.map(id).join(" / ");
          const b=btn(name,"",()=>{
            pair=indices;view();
            pairs.querySelector?.('[aria-pressed="true"]')?.focus?.({preventScroll:true});
          });
          b.setAttribute("aria-pressed",String(indices.join()===pair.join()));
          pairs.append(b);
        }
      }
      const different=$("compareDiff").checked;
      const data=table(visible,{state:get(),match,wage,ruleName,offices,syncs,drops,date},different);
      const grid=el("table","compareTable");
      grid.setAttribute("aria-label","岗位条件对比");
      const head=el("thead"),headers=el("tr"),name=el("th","cmpCorner","核对项目");
      name.setAttribute("scope","col");
      headers.append(name);
      for(const [n,job] of visible.entries())headers.append(heading(job,indices[n],data.columns[n].reason));
      head.append(headers);
      const body=el("tbody");
      for(const row of data.rows){
        const tr=el("tr"),label=el("th","",row.label);
        label.setAttribute("scope","row");
        tr.append(label);
        for(const [n,value] of row.values.entries()){
          const cell=cellFor(value);
          cell.querySelector?.("details")?.setAttribute("data-proof",row.label+"/"+indices[n]);
          tr.append(cell);
        }
        body.append(tr);
      }
      grid.append(head,body);
      sheet.replaceChildren(grid);
      if(!data.rows.length)sheet.append(el("p","compareEmpty","已列出的条件与依据一致。可取消「只看差异」查看完整表格。"));
      sheet.append(el("p","cmpEnd","对比仅依据当前快照。未提及的条件请查官网，技术词交集无法证明符合要求。"+
        (data.columns.some(c=>c.hasResumeMatch)?"简历提及汇总了所有已确认版本的技术词。":"")));
      sheet.scrollTop=0;
      $("compareHint").textContent=different?"已隐藏 "+data.same+" 个相同项目，差异包含原文依据。":
        "点岗位名看详情。选择仅在当前页面保留。";
    }
    function refreshClock(){
      sync();
      if(!panel.open)return;
      if(picking){
        const top=$("compareList").scrollTop;
        picker();
        $("compareList").scrollTop=top;
        return;
      }
      const top=sheet.scrollTop,left=sheet.scrollLeft,dialogTop=panel.scrollTop;
      const open=new Set([...sheet.querySelectorAll("details[open]")].map(d=>d.dataset.proof));
      const focused=document.activeElement?.closest?.("details")?.dataset.proof;
      view();
      for(const node of sheet.querySelectorAll("details")){
        node.open=open.has(node.dataset.proof);
        if(focused&&node.dataset.proof===focused)node.querySelector("summary").focus({preventScroll:true});
      }
      sheet.scrollTop=top;
      sheet.scrollLeft=left;
      panel.scrollTop=dialogTop;
    }
    function render(message=""){
      panel.scrollTop=0;
      $("compareNotice").hidden=!message;
      $("compareNotice").textContent=message;
      $("compareClear").hidden=!pins.length;
      $("compareDiffLabel").hidden=picking;
      $("comparePairs").hidden=true;
      $("comparePick").hidden=pins.length<2||pins.length===MAX;
      $("comparePick").textContent=picking?"返回对比":"＋ 加入第三个";
      $("comparePicker").hidden=!picking;
      sheet.hidden=picking;
      $("compareActions").hidden=!pins.length;
      if(picking){
        $("compareHint").textContent=pins.length?"已选 "+pins.length+" / 3，选择下一岗位。":"从下方选两个或三个岗位。仅当前页面有效。";
        picker();
      }else view();
    }
    $("compareOpen").onclick=()=>open();
    $("compareClose").onclick=()=>panel.close();
    $("compareClear").onclick=clear;
    $("compareDiff").onchange=view;
    $("comparePick").onclick=()=>{
      picking=!picking;
      if(picking)resetPicker();
      render();
      if(picking)search.focus?.({preventScroll:true});
    };
    search.oninput=source.onchange=()=>{page=0;picker();};
    function changePage(delta){
      page+=delta;
      picker();
      if(panel.scrollHeight>panel.clientHeight)search.scrollIntoView({block:"start"});
    }
    $("comparePrior").onclick=()=>changePage(-1);
    $("compareNext").onclick=()=>changePage(1);
    small.addEventListener?.("change",()=>{if(panel.open&&!picking)view();});
    panel.onclose=()=>{
      if(panel.open)return;
      resetPicker();
      sheet.replaceChildren();
      $("compareList").replaceChildren();
      $("compareChosen").replaceChildren();
    };
    return {reset,badge,attach,refreshClock};
  }
  return {table,candidates,create};
})();
if(typeof module!=="undefined")module.exports=JobComparison;
