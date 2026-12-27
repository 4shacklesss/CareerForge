"use strict";
(() => {
  const $ = id=>document.getElementById(id);
  const {jobs,boards,syncs,reports=[],platforms={},verified={},custom={},watchInfo={},discovery={}}=JSON.parse($("feed").textContent);
  const automated=new Set((discovery.tracked||[]).filter(k=>!Object.hasOwn(custom,k)));
  const storageKey="careerforge:v1";
  const letters={verkada:"V",doordashusa:"DD",gofundme:"G",c3ascend:"C3",authenticinsurance:"A",ziprecruiter:"Z",scaleai:"S"};
  const kinds={"":"全部",...Forge.kinds};
  const f={tab:"new",kind:"",area:"",search:"",order:"fit",sponsor:false,more:false};
  const extraFilters=["workMode","payMode","conditionMode","closingMode","publishedMode"];
  const officeNames={remote:"远程",hybrid:"混合办公",onsite:"现场办公",attendance:"有出勤要求",conflict:"办公方式有冲突"};
  const conditionNames={experience:"经验条件",schedule:"实习或入职时间",education:"学历与在读要求",
    authorization:"工作许可原文",clearance:"安全许可条款"};
  const scheduleNotes={different:"实习日期有不同版本",review:"实习日期待核",past:"原文开始月份已过"};
  let state=Forge.blank(), selected="", timer, writable=true, lastSaved=null;
  const date=d=>d ? (d.length===10 ? d : new Date(d).toLocaleDateString("sv-SE")) : "未更新";
  const today=()=>date(new Date().toISOString());
  function el(tag,cls="",text=""){
    const node=document.createElement(tag);
    if(cls) node.className=cls;
    node.textContent=text;
    return node;
  }
  function btn(label,cls,click){
    const b=el("button",cls,label);
    b.type="button"; b.onclick=click;
    return b;
  }
  function toast(msg){
    $("toast").textContent=msg;
    clearTimeout(timer);
    timer=setTimeout(()=>{$("toast").textContent="";},3800);
  }
  function download(blob,filename){
    const url=URL.createObjectURL(blob);
    const link=el("a");link.href=url;link.download=filename;
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),5000);
  }
  let refreshProfile=()=>{},refreshShortlist=()=>{},basis=Matching.prepare(Portfolio.empty());
  const comparisons=new Map(),cardEvidence=new Map();
  function compare(j){
    if(!comparisons.has(j.key))comparisons.set(j.key,Matching.compare(j,basis));
    return comparisons.get(j.key);
  }
  function noteMatch(node,j){
    const {fromEntries,personal,versions}=compare(j);
    if(versions.length&&(f.matchMode==="resume"||(!fromEntries.length&&!personal.length))){
      node.hidden=false;
      node.textContent="简历提及 · "+versions[0].found.slice(0,3).map(n=>n.skill).join("、");
      return;
    }
    const names=fromEntries.length?fromEntries:personal;
    node.hidden=!names.length;
    node.textContent=names.length?(fromEntries.length?"经历提及 · ":"技能交集 · ")+names.slice(0,3).join("、")+
      (names.length>3?" 等":""):"";
  }
  const personal=profileEditor({$,el,btn,toast,today,download,refresh:()=>{
    basis=Matching.prepare(personal.get());
    comparisons.clear();
    refreshShortlist();
    if(f.order==="evidence"||f.matchMode){draw();return;}
    for(const [job,node] of cardEvidence)noteMatch(node,job);
    refreshProfile();
  }});
  function warn(){
    writable=false;
    $("memory").hidden=false;
    $("memory").textContent="本页无法安全写入浏览器，可能有其他窗口已修改记录。新操作仅在本页有效，请在关闭前导出备份。";
  }
  try {
    lastSaved=localStorage.getItem(storageKey);
    if(lastSaved!==null) state=Forge.read(lastSaved);
  } catch {warn();}
  function writeLocal(next){
    if(localStorage.getItem(storageKey)!==lastSaved)throw new Error("storage changed");
    const serialized=JSON.stringify(next);
    localStorage.setItem(storageKey,serialized);
    lastSaved=serialized;
  }
  function persist(next){
    state=next;
    if(!writable)return;
    try{writeLocal(next);}catch{warn();}
  }
  function replaceFromBackup(expected,next){
    if(!writable||state!==expected)return false;
    try{writeLocal(next);}catch{return false;}
    state=next;
    return true;
  }
  function record(j,patch){
    persist(Forge.update(state,j.key,patch,today()));
  }
  function pill(j){
    const [n,label]=Forge.fit(j,state.grad);
    return el("span","pill "+(n>=5?"bad":n>0?"checkup":"ok"),label);
  }
  function company(j){
    const node=el("span","company");
    const logo=el("span","monogram "+j.board,letters[j.board]||j.company.slice(0,2).toUpperCase());
    logo.setAttribute("aria-hidden","true");
    node.append(logo,el("strong","",j.company),el("span","type",kinds[j.kind]));
    return node;
  }

  const labels={new:"新增发现",updated:"内容更新",returned:"重新出现",missing:"暂未列出",withdrawn:"来源下架",baseline:"首次接入",related:"当前疑似重复"};
  const origins={batch:"当天同步",review:"单独复核",replay:"修复后补收",unverified:"收录方式待核"};
  function intakeNote(job){
    const proof=job.intakeProof;
    return proof&&(proof.kind==="review"||proof.kind==="replay")?"V"+proof.version+" · "+origins[proof.kind]:"";
  }
  const hints={
    new:"已有来源中新发现的岗位，发布日期以官网为准。",
    updated:"岗位标题、地点或描述有变化，打开官网核对最新条件。",
    returned:"一度从来源消失的岗位再次出现。",
    missing:"本次完整列表没有该岗位。暂时保留，不据此认定已关闭。",
    withdrawn:"至少两个不同日期的完整列表都未列出该岗位，可能已下架。",
    baseline:"公司首次接入时发现的岗位，可能早于这份日报发布。",
    related:"同公司、同标题、同地点的不同编号，包含可能的重发。请比较原文再决定。"
  };
  let daily=reports[0], segment="", focusKey="", expandedReport=false;
  const index=new Map(jobs.map(j=>[j.key,j]));
  const localTime=stamp=>new Date(stamp).toLocaleTimeString("zh-CN",{hourCycle:"h23",hour:"2-digit",minute:"2-digit"});
  function retryText(report){
    const plan=report.retry;
    if(!plan)return "";
    const words=[];
    if(plan.passes)words.push("已补查 "+plan.passes+" 轮，恢复 "+plan.recovered.length+" 个来源");
    if(plan.due&&report.day===today()){
      const deferred=new Date(plan.due).getTime()<=Date.now();
      words.push(plan.pending.length+" 个来源"+(deferred?"已到补查时间，请核对最新日报":
        "最早 "+localTime(plan.due)+" 补查")+"，需保持本机检查程序运行");
    }
    return words.join("。");
  }
  function reason(error){
    if(error==="EmptyBoard")return "公开接口返回空列表。已保留旧记录，不能据此判定岗位下架。";
    if(error==="HTTP 429")return "接口限流，本轮停止请求。";
    if(["HTTP 401","HTTP 403","HTTP 404","HTTP 410"].includes(error))
      return "公开接口不可用。请核对招聘板地址和官网。";
    if(["ValueError","KeyError","TypeError","AttributeError","JSONDecodeError","UnicodeDecodeError"].includes(error))
      return "响应不完整或格式异常，暂时保留历史数据。";
    return "本次读取没有成功，若持续出现请检查网络及该公司招聘页面。";
  }
  function health(){
    const plan=daily.retry||{errors:{},pending:[],recovered:[]};
    const target=$("healthRows");
    target.replaceChildren();
    $("healthSummary").textContent=daily.day+" · "+(daily.end?Forge.reportStamp(daily).label+" 更新":"同步未完成")+
      "。已检查 "+daily.checked+" / "+daily.expected+" 个招聘板，成功 "+daily.success+
      " 个。计入 "+daily.seen.toLocaleString("en-US")+" 条原始职位。每个来源只计最近一次结果。";
    const row=(key,title,message,ok=false)=>{
      const line=el("div","healthRow"+(ok?" restored":""));
      const head=el("div","line");
      head.append(el("strong","",boards[key]||key),el("span","",title));
      line.append(head,el("p","",message));
      target.append(line);
    };
    const when=key=>plan.pending.includes(key)&&plan.due&&daily.day===today()?
      " 本次最早补查时间 "+localTime(plan.due)+"。":"";
    for(const [key,error] of Object.entries(plan.errors))
      row(key,"未更新 · "+error,reason(error)+when(key));
    for(const [key,drop] of Object.entries(daily.drops||{}))
      row(key,"返回数量骤降",drop.before+" 条降至 "+drop.now+" 条。未出现的岗位不会据此判定下架。"+when(key));
    for(const key of plan.recovered)
      row(key,"补查已恢复","已合并最新结果，原失败记录保留在本机。",true);
    if(!daily.end)target.append(el("p","notice","本次未完成。重启本地检查程序后，仍在当天的定时批次可以继续检查。"));
    if(!target.children.length)target.append(el("p","healthOK","正式来源未记录请求失败或数量异常。"));
    const groups=Forge.changes(daily,jobs);
    const end=Date.parse(daily.end);
    const later=jobs.filter(j=>groups.new.has(j.key)&&j.first?.includes("T")&&Date.parse(j.first)>end);
    const counts=el("div","intake");
    counts.append(el("strong","","当天变动"),
      el("p","",(Number.isInteger(daily.matched)?"本批收录 "+daily.matched+" 条。":"")+
        "当天新增发现 "+groups.new.size+" 个岗位，首次接入另计 "+groups.baseline.size+" 个存量岗位。"+
        (later.length?"新增中有 "+later.length+" 个在本批结束后收录。":"")));
    target.append(counts);
    const probes=(discovery.recent||[]).filter(item=>item.day===daily.day);
    if(probes.length){
      target.append(el("strong","intakeTitle","当天的候选来源试查"),
        el("small","intakeHint","仅显示近期试查记录。接入后才计入正式来源。"));
      for(const item of probes)target.append(directoryCheck(item));
    }
    const note=retryText(daily);
    $("healthFoot").textContent=(note?note+"。":"")+
      "这是一份本地快照。Start.cmd 运行期间才会定时补查，刷新页面查看新结果。手动全量刷新会取代之前的补查计划。";
    $("healthPanel").showModal();
    $("healthPanel").scrollTop=0;
  }
  function initReport(){
    if (!daily) return;
    expandedReport=!daily.end||!!daily.failed||!!Object.keys(daily.drops||{}).length;
    for(const item of reports){
      const opt=el("option","",item.day+(item.day===today()?" · 今天":""));
      opt.value=item.day;
      $("day").append(opt);
    }
    $("day").onchange=()=>{
      daily=reports.find(item=>item.day===$("day").value)||reports[0];
      expandedReport=true; selected=""; clearFilters(); draw();
    };
    $("alljobs").onclick=()=>setTab("new");
    $("reportToggle").onclick=()=>{expandedReport=!expandedReport;drawReport();};
    $("healthButton").onclick=health;
    $("closeHealth").onclick=()=>$("healthPanel").close();
  }
  function watchClock(last){
    let handle;
    function tick(){
      clearTimeout(handle);
      if(document.hidden)return;
      const clock=Forge.clockWindow(jobs);
      if(daily)refreshClock();
      if(clock.key!==last){
        last=clock.key;
        draw("clock");
        refreshShortlist();
      }
      handle=setTimeout(tick,clock.delay);
    }
    document.addEventListener?.("visibilitychange",tick);
    globalThis.addEventListener?.("pageshow",tick);
    tick();
  }
  function refreshClock(){
    const stamp=Forge.reportStamp(daily);
    const hint=daily===reports[0]?stamp.notice:"";
    const retry=retryText(daily);
    for(const [id,text] of [["snapshotHint",hint],["retryStatus",retry]]){
      const node=$(id);
      if(node.textContent!==text)node.textContent=text;
      node.hidden=!text;
    }
    const day=today();
    for(const item of $("day").children){
      const label=item.value+(item.value===day?" · 今天":"");
      if(item.textContent!==label)item.textContent=label;
    }
  }
  function selectSegment(key,groups){
    const next=key===segment?"":key;
    selected="";clearFilters();
    segment=next;
    f.keys=segment?groups[segment]:null;
    if(segment)expandedReport=true;
    draw();
  }
  function renderFocus(groups){
    const bar=$("focusRow"),shortcut=$("focusJob"),quick=$("quickChanges");
    bar.hidden=daily!==reports[0]||!!segment||!!f.intake;
    if(bar.hidden)return;
    const options=Forge.focus(jobs,state,daily,syncs);
    const slot=Math.max(0,options.findIndex(item=>item.job.key===focusKey));
    const current=options[slot];
    shortcut.hidden=!current;
    $("focusNav").hidden=options.length<2;
    bar.setAttribute("data-focus",String(!!current));
    if(current){
      const {job,category,saved,reason,due}=current;
      const causes={closing:"七天内截止",savedChange:"待投有更新",new:"新增发现",returned:"重新出现"};
      $("focusCause").textContent=causes[category];
      $("focusInfo").textContent=category==="closing"?due.day+due.clock+
        (due.clock?" · 本机时间":" · 时刻待核"):daily.day+" · "+(saved?"待投":"发现");
      if(category==="new"){
        const published=Forge.publication(job);
        $("focusInfo").textContent=daily.day+" 发现 · "+(published?.text||"发布日待核");
      }
      $("focusRole").textContent=job.company+" · "+job.title;
      $("focusCaption").textContent=(saved?"待投 · ":"")+reason+"　/　"+job.location;
      shortcut.onclick=()=>{
        jump(job);
        $("detail").scrollIntoView({block:"start"});
      };
      $("focusCount").textContent=(slot+1)+" / "+options.length;
      const move=step=>{focusKey=options[(slot+step+options.length)%options.length].job.key;renderFocus(groups);};
      $("priorFocus").onclick=()=>move(-1);
      $("nextFocus").onclick=()=>move(1);
    }
    quick.replaceChildren();
    function metric(label,n,click){
      if(!n||quick.children.length>=3)return;
      const card=btn("","quickAction",click);
      card.append(el("span","",label),el("strong","",n));
      quick.append(card);
    }
    const catalog=Forge.filter(jobs,state,{tab:"new",search:"",order:"fit"});
    const shortcuts={new:"新增待看",updated:"更新待看",returned:"重新出现",baseline:"新来源待看"};
    for(const key of ["new","updated","returned","baseline"]){
      const keys=groups[key];
      metric(shortcuts[key],catalog.filter(j=>keys.has(j.key)).length,()=>{
        clearFilters();f.intake={keys,name:daily.day+" · "+shortcuts[key]};selected="";draw();
      });
    }
    metric("注明可担保",catalog.filter(j=>j.visaQuote&&!j.changed&&!j.missing).length,()=>{
      clearFilters();f.sponsor=$("sponsor").checked=true;selected="";draw();
    });
    metric("公司轮看",new Set(catalog.map(j=>j.company.toLowerCase().trim())).size,()=>{
      clearFilters();f.order=$("order").value="company";selected="";draw();
    });
    bar.hidden=!current&&!quick.children.length;
  }
  function drawReport(){
    $("brief").hidden=f.tab!=="new"||!daily;
    if($("brief").hidden) return;
    const groups=Forge.changes(daily,jobs);
    const previous=daily.day!==today();
    const drops=Object.entries(daily.drops||{});
    const status=!daily.end?"同步中断":Forge.reportStamp(daily).label+(daily.failed?" · 部分失败":drops.length?" · 数量异常":"");
    renderFocus(groups);
    $("reportDetails").hidden=!expandedReport;
    $("reportToggle").setAttribute("aria-expanded",String(expandedReport));
    $("reportToggle").textContent=expandedReport?"收起变化":"全部变化";
    $("syncinfo").textContent=status+" · 成功 "+daily.success+"/"+daily.expected+
      " 个招聘板 · 检查 "+daily.seen.toLocaleString("en-US")+" 条"+(daily.failed?" · "+daily.failed+" 个失败":"");
    refreshClock();
    $("changes").replaceChildren();
    for(const [key,label] of Object.entries(labels)){
      const tile=btn("","metric",()=>selectSegment(key,groups));
      tile.append(el("span","metriclabel",label),el("strong","",groups[key].size));
      tile.setAttribute("aria-pressed",String(segment===key));
      if(!groups[key].size) tile.className+=" zero";
      if(key==="new") tile.className+=" lead";
      $("changes").append(tile);
    }
    const m=segment ? hints[segment]+" 下方包含已处理及受限岗位，详情显示最新状态。" :
      "选择上方数字查看记录。首次接入单列，同编号重复返回已合并 "+daily.duplicates+" 条。";
    const warning=drops.length?"以下来源返回的职位数骤降，本轮暂停判断缺失和下架。"+
      drops.map(([b,v])=>(boards[b]||b)+"（"+v.before+" → "+v.now+"）").join("、")+"。 ":"";
    let sourceNote="";
    if(segment==="new"){
      const parts=Forge.breakdown(jobs,state,daily).origin;
      const numbers=Object.entries(parts).filter(([,v])=>v.keys.size).map(([k,v])=>origins[k]+" "+v.keys.size);
      if(numbers.length)sourceNote=numbers.join(" · ")+"。";
    }
    $("explain").textContent=warning+(!daily.end?"本轮仅统计已提交的公司，其余来源可能尚无数据。 ":
      previous?"所选日期的历史记录。 ":"")+sourceNote+m;
    $("alljobs").hidden=!segment&&!f.intake;
  }
  function jump(target,markVisit=true){
    if(!target) return;
    if(markVisit)remember(target);
    clearFilters();
    selected=target.key;
    f.tab=Forge.info(state,target.key).status;
    if(Forge.experienceOpen(target)&&f.tab==="new") f.kind="experience";
    else if(target.limit||target.higher||target.missing) f.more=$("more").checked=true;
    draw();
    $("list").querySelector?.('[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
  }
  function remember(j){
    if(state.remember) persist(Forge.visit(state,j.key));
  }
  function linked(){
    return Forge.linkedJob(globalThis.location?.hash,index);
  }
  function changeAddress(hash){
    // File URLs cannot be rewritten in every browser. Do not navigate or
    // reload the page if changing the local fragment is blocked.
    try{
      const address=location.href.split("#")[0]+hash;
      history.replaceState(history.state,"",address);
      return location.hash===hash;
    }catch{return false;}
  }
  function labelAddress(action,j){
    const active=!!j&&linked()===j;
    action.textContent=active?"取消定位":"定位此岗";
    action.setAttribute("aria-pressed",String(active));
    action.title=active?"从地址移除编号，已保存的书签不变":"在本机地址中加入招聘板及岗位编号，方便保存书签";
  }
  function addressButton(j){
    const hash=Forge.jobHash(j.key);
    if(!hash)return null;
    const action=btn("","jobAddress",()=>{
      const clear=linked()===j;
      if(!changeAddress(clear?"":hash)){
        toast("浏览器无法更改本机地址，当前页面已保留。");
        return;
      }
      labelAddress(action,j);
      toast(clear?"已取消本机定位。":"地址已定位到此岗位。可用浏览器书签保存，链接仅限本机当前路径。");
    });
    labelAddress(action,j);
    return action;
  }
  function openAddress(){
    const job=linked();
    const warning=$("unavailableJob");
    if(warning.open&&job!==null)warning.close();
    if(job===undefined)return false;
    if(!job){
      if(!warning.open)warning.showModal();
      return false;
    }
    // Restoring a bookmark or reloading a page is not a new recorded visit.
    jump(job,false);
    const panel=$("detail");
    panel.focus?.({preventScroll:true});
    panel.scrollIntoView({block:"start"});
    return true;
  }
  $("recent").onclick=()=>{
    $("remember").checked=state.remember;
    const trail=$("trail");
    trail.replaceChildren();
    const entries=Object.entries(state.visits).sort((a,b)=>b[1]-a[1]);
    if(!entries.length) trail.append(el("p","","还没有浏览记录。点击列表中的岗位，以后就能从这里找回。"));
    for(const [key,time] of entries){
      const j=index.get(key);
      const item=btn("","visit",()=>{$("history").close();jump(j);});
      item.disabled=!j;
      item.append(el("strong","",j?j.company+" · "+j.title:key+" · 不在当前快照"),
        el("small","",new Date(time).toLocaleString("zh-CN",{hour12:false})+"　·　"+Forge.tabs[Forge.info(state,key).status]+(j?"　·　#"+j.id:"")));
      trail.append(item);
    }
    $("history").showModal();
  };
  $("backHistory").onclick=()=>$("history").close();
  $("remember").onchange=()=>persist({...state,remember:$("remember").checked});
  function resetConditions(){
    for(const id of extraFilters)f[id]=$(id).value="";
  }
  function clearFilters(){
    resetConditions();
    segment=""; f.keys=null; f.intake=null; f.extraBoards=null; f.platform=$("platform").value="";
    f.matchMode=$("matchMode").value="";
    f.kind=""; f.search=$("search").value=""; f.area=$("area").value="";
    f.sponsor=$("sponsor").checked=false; f.more=$("more").checked=false;
  }
  function setTab(key,focus=""){
    f.tab=key; selected=focus; clearFilters(); draw();
  }
  function activeFilters(){
    const panel=$("activeFilters");
    panel.replaceChildren();
    const chip=(name,remove)=>{
      const action=btn(name+" ×","clearOne",()=>{remove();selected="";draw();});
      action.setAttribute("aria-label","取消筛选 "+name);
      panel.append(action);
    };
    if(segment)chip(labels[segment],()=>{segment="";f.keys=null;});
    if(f.intake)chip(f.intake.name,()=>{f.intake=null;});
    if(f.extraBoards)chip("手动扩展 · "+discovery.lastExplore.day,()=>{f.extraBoards=null;});
    if(f.kind)chip(kinds[f.kind],()=>{f.kind="";});
    if(f.sponsor)chip("注明可担保",()=>{f.sponsor=$("sponsor").checked=false;});
    for(const id of ["area","platform","matchMode",...extraFilters]){
      if(f[id])chip($(id).selectedOptions?.[0]?.textContent||f[id],()=>{f[id]=$(id).value="";});
    }
    if(f.more)chip("含受限岗位",()=>{f.more=$("more").checked=false;});
    panel.hidden=!panel.children.length;
    if(!panel.hidden)panel.append(btn("清除筛选","quiet",()=>{clearFilters();selected="";draw();}));
  }
  function drawNav(){
    $("nav").replaceChildren();
    $("heading").textContent={new:"岗位发现",saved:"待投清单",applied:"投递记录",later:"暂缓考虑"}[f.tab];
    for(const [key,label] of Object.entries(Forge.tabs)){
      const count=jobs.filter(j=>Forge.info(state,j.key).status===key &&
        (key!=="new"||Forge.inDiscovery(j,{more:f.more}))).length;
      const b=btn(label,"",()=>setTab(key));
      b.append(el("span","count",count));
      b.setAttribute("aria-pressed",String(f.tab===key)); $("nav").append(b);
    }
    $("kinds").replaceChildren();
    for(const [key,label] of Object.entries(kinds)){
      const b=btn(label,"",()=>{ f.kind=key; selected=""; draw(); });
      if(key==="experience"){
        b.setAttribute("data-kind",key);
        b.title="单独查看经验要求从一年起算的岗位。默认发现未计入这些岗位。";
      }
      b.setAttribute("aria-pressed",String(f.kind===key)); $("kinds").append(b);
    }
  }
  let refreshPrep=()=>{},prepJobs=[];
  const preparation=(job,now)=>Preparation.plan(job,state,{syncs,drops:reports[0]?.drops,now});
  function prepQueue(visible,now){
    const box=$("prepQueue"),list=$("prepRows");
    prepJobs=f.tab==="saved"?visible:[];
    box.hidden=!prepJobs.length;
    list.replaceChildren();
    if(box.hidden){box.open=false;return;}
    const tasks=prepJobs.map(j=>({j,plan:preparation(j,now)}));
    const counts=[];
    for(const [kind,label] of Object.entries(Preparation.labels)){
      const group=tasks.filter(t=>t.plan.kind===kind);
      if(!group.length)continue;
      counts.push(label+" "+group.length);
      for(const {j,plan} of group){
        const open=btn("","prepTask",()=>{
          box.open=false;selected=j.key;remember(j);draw();
          $("list").querySelector?.('[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
          $("detail").focus?.({preventScroll:true});
          $("detail").scrollIntoView({block:"nearest"});
        });
        open.append(el("span","",label),el("strong","",j.company+" · "+j.title),el("small","",plan.steps[0].text));
        open.setAttribute("data-key",j.key);
        list.append(open);
      }
    }
    $("prepCounts").textContent="投前核对　"+counts.join(" · ");
  }
  function prepareDetail(panel,j){
    const section=el("section","prepareDetail"),title=el("strong"),items=el("ul"),note=el("small");
    const actions=el("div","prepActions");
    if(!j.changed&&j.submission?.length)actions.append(btn("看申请原文","",()=>{
      const evidence=panel.querySelector?.(".submissionProof");
      if(evidence){
        evidence.open=true;evidence.querySelector("summary")?.focus({preventScroll:true});
        evidence.scrollIntoView({block:"nearest"});
      }
    }));
    actions.append(btn("核对简历版本","",()=>{
      const field=panel.querySelector?.('input[list="versions"]');
      field?.focus({preventScroll:true});field?.scrollIntoView({block:"center"});
    }));
    section.append(title,items,note,actions);
    panel.append(section);
    refreshPrep=()=>{
      const plan=preparation(j);
      title.textContent="投前核对 · "+Preparation.labels[plan.kind];
      items.replaceChildren(...plan.steps.map(s=>el("li","",s.text)));
      note.textContent=plan.window?"截至 "+plan.day+" 按本机日历估算。到期当天单列，目标月份没有同一天时取月末。请核对官网和其他渠道。":
        "依据岗位快照和本机记录。请自行核对资格、其他渠道和最终提交。";
    };
    refreshPrep();detailClock.push(refreshPrep);
  }
  let detailClock=[];
  function draw(mode){
    const timed=mode==="clock";
    const retained=timed&&index.get(selected);
    const oldScroll=$("list").scrollTop;
    const focused=timed&&document.activeElement?.getAttribute?.("data-job");
    let restoreFocus;
    if(timed){
      if(daily&&f.tab==="new")renderFocus(Forge.changes(daily,jobs));
    }else{
      drawNav(); drawReport(); activeFilters();
    }
    const n=extraFilters.filter(id=>f[id]).length;
    $("filtersToggle").textContent="更多筛选"+(n?" · "+n:"");
    $("filtersToggle").setAttribute("data-active",String(!!n));
    $("grad").value=state.grad;
    $("extras").hidden=f.tab!=="new"||!!segment;
    const now=Date.now();
    const filtered=Forge.filter(jobs,state,f,compare,now);
    prepQueue(filtered,now);
    const exp=$("experienceNote");
    exp.hidden=f.kind!=="experience";
    if(!exp.hidden){
      const credit=filtered.filter(j=>Forge.experienceOpen(j)&&j.levelEvidence.field==="internCredit").length;
      exp.textContent="经验拓展 · 默认发现数不含这组岗位。当前结果中 "+credit+
        " 条明确允许计入实习。其他岗位请核对全职、行业或毕业后的年限要求。";
    }
    jobComparison.reset(filtered,!!retained);
    const chosen=retained||filtered.find(j=>j.key===selected)||filtered[0];
    selected=chosen?.key||"";
    const count=filtered.filter(j=>j.reviewed&&!j.changed&&!j.missing&&!j.indexed).length;
    $("summary").textContent=filtered.length+" 个岗位 · "+(f.order==="published"?
      filtered.filter(j=>Forge.publication(j,now)?.known).length+" 个有发布日":f.area?
      filtered.filter(j=>Forge.selectedArea(j,f.area).kind==="work").length+" 个有职责原文":f.order==="closing"?
      filtered.filter(j=>Forge.deadline(j,now)?.soon).length+" 个七天内截止":f.order==="company"?
      new Set(filtered.map(j=>j.company.toLowerCase().trim())).size+" 家公司":f.order==="evidence"?
      basis.active?filtered.filter(j=>compare(j).entries.length).length+" 个有经历依据":"请先填写技能或经历":
      f.kind==="experience"?new Set(filtered.map(j=>j.company.trim().toLowerCase())).size+" 家公司":
      count+" 个已核对原文");
    $("list").replaceChildren();
    cardEvidence.clear();
    if(!selected||filtered[0]===chosen) $("list").scrollTop=0;
    for(const j of filtered){
      const b=btn("","card",()=>{
        remember(j);
        selected=j.key;
        for(const row of $("list").children) row.setAttribute("aria-pressed",String(row===b));
        detail(j);
        if(matchMedia("(max-width: 850px)").matches) $("detail").scrollIntoView({block:"start"});
      });
      b.setAttribute("aria-pressed",String(selected===j.key));
      b.setAttribute("data-job",j.key);
      if(focused===j.key)restoreFocus=b;
      const head=el("span","line"); head.append(company(j),pill(j));
      const meta=el("span","meta");
      meta.append(el("span","location",j.location),jobComparison.badge(j));
      if(segment) meta.append(el("span","status",Forge.tabs[Forge.info(state,j.key).status]));
      if(j.related?.length) meta.append(el("span","status","可能重复"));
      if(j.levelEvidence?.field==="temporary")meta.append(el("span","status","短期 · 约 12 周"));
      if(j.levelEvidence?.field==="alternative")meta.append(el("span","status","可用项目证明经验"));
      if(j.levelEvidence?.field==="study")meta.append(el("span","status","在职进修"));
      if(j.roleOption)meta.append(el("span","status","开发任务待确认"));
      if(j.locationEvidence?.source==="description")meta.append(el("span","visa restricted","办公城市待核"));
      if(Forge.contractReview(j))meta.append(el("span","visa restricted","合同类型待核"));
      if(j.visaQuote&&!j.missing&&!j.changed) meta.append(el("span","visa","注明可担保"));
      if(j.noSponsorQuote&&!j.missing) meta.append(el("span","visa restricted","不提供担保"));
      if((j.visaCaution||j.visaConflict)&&!j.missing) meta.append(el("span","visa restricted","担保待核"));
      if(f.tab==="applied") meta.append(el("span","applied",Forge.info(state,j.key).date));
      b.append(head,el("strong","role",j.title),meta);
      const factsForRow=terms(j);
      if(f.publishedMode||["published","time"].includes(f.order)||segment==="new"||f.intake){
        const pub=Forge.publication(j,now);
        factsForRow.unshift([pub?.text||"发布日待核",!pub?.known]);
        if(f.order==="time"||segment==="new"||f.intake)factsForRow.unshift(
          [(intakeNote(j)?intakeNote(j)+" · 采集 ":"首次发现 ")+date(j.first),false]);
      }
      const track=f.area&&Forge.selectedArea(j,f.area);
      if(track)factsForRow.unshift([Forge.areaNames[track.area]+" · "+Forge.areaKinds[track.kind],track.kind==="option"]);
      const timing=scheduleNotes[Forge.scheduleStatus(j,now)];
      if(timing)factsForRow.unshift([timing,true]);
      if(j.degree?.status==="preferred")factsForRow.push(["招聘方偏好硕博",true]);
      else if(j.degree?.status==="conflict")factsForRow.push(["学历表述有不同说法",true]);
      const due=Forge.deadline(j,now);
      if(due)factsForRow.unshift([due.label,!!due.soon||["review","elapsed"].includes(due.status)]);
      if(j.conditions?.some(row=>row.type==="authorization"&&row.quote.includes("Refugee/Asylee")))
        factsForRow.unshift(["有身份限制，核对原文",true]);
      else if(j.conditions?.some(row=>row.type==="clearance"))factsForRow.push(["提及安全许可",true]);
      else if(j.authQuote||j.conditions?.some(row=>row.type==="authorization"))factsForRow.push(["提及工作许可",false]);
      if(j.submission?.some(item=>["limit","annual"].includes(item.kind)))factsForRow.push(["有申请次数上限",true]);
      if(!j.missing&&!j.paused&&!j.changed&&factsForRow.length){
        const facts=el("span","cardFacts");
        for(const [text,flag] of factsForRow)facts.append(el("span",flag?"verifyFact":"",text));
        b.append(facts);
      }
      const relation=el("span","cardMatch");
      cardEvidence.set(j,relation);
      noteMatch(relation,j);
      b.append(relation);
      $("list").append(b);
    }
    if(retained){
      const removed=!filtered.includes(retained);
      for(const update of detailClock)update(removed);
    }else detail(chosen);
    if(!filtered.length){
      const box=el("div","empty");
      box.append(el("h2","","暂无符合条件的岗位"),el("p","",f.tab==="new"?"可以调整关键词或筛选条件。":"在岗位详情里更改状态后，就能在这里看到记录。"),
        btn(f.tab==="new"?"清除筛选":"回到发现","primary",()=>setTab("new")));
      if(f.matchMode)box.append(el("p","",f.matchMode==="resume"?
        "在「我的资料 → 简历」里读取并核对技术，保存资料后再试。":
        "可以在「我的资料」里填写技能，或给项目、实习经历补充实际用过的技术。"),
        btn("编辑我的资料","",()=>$("personal").click()));
      $("list").append(box);
    }
    if(timed){
      jobComparison.refreshClock();
      $("list").scrollTop=oldScroll;
      restoreFocus?.focus?.({preventScroll:true});
    }
  }
  function versionComparison(box,j,match,choose){
    const total=personal.get().files.length;
    if(!total)return;
    const section=el("div","resumeAdvice");
    section.append(el("h4","","简历版本对照"));
    if(!basis.files.length){
      section.append(el("small","","在我的资料里选择简历，点击“读取并核对”，保存后即可比较。"));
    }else if(!match.versions.length){
      section.append(el("small","",j.technical?.length?
        "这份 JD 与已核对的简历暂时没有共同技术词。":"缺少可核对的技术原文，暂不比较版本。"));
    }else{
      const leaders=match.versions.filter(r=>r.leading);
      const limited=Forge.fit(j,state.grad)[0]>=4;
      section.append(el("small","","已核对 "+basis.files.length+" / "+total+" 份。"+
        (limited?"请先核实岗位限制，以下只列技术交集。":
          "依次比较明确要求、资格或备选、加分项、工作内容。同组备选只计一次。")));
      for(const v of match.versions){
        const version=el("details","experienceHit versionHit");
        const summary=el("summary");
        const heading=!limited&&v.leading&&basis.files.length>1?
          (leaders.length>1?"并列 · ":"优先核对 · "):"";
        summary.append(el("strong","",heading+v.label),el("span","",v.found.map(x=>x.skill).join("、")));
        version.append(summary);
        for(const item of v.found){
          const proof=el("div","resumeProof");
          proof.append(el("strong","",Matching.types[item.kind]+" · "+item.skill),
            el("small","",item.source==="file"?"简历摘录":"粘贴摘录"),el("p","ownQuote",item.quote));
          version.append(proof);
        }
        version.append(btn("记录此版本","smallAction",()=>choose(v.label)));
        section.append(version);
      }
      section.append(el("small","","仅展示有技术交集的版本。记录版本只会修改本机的岗位记录。"));
    }
    box.append(section);
  }
  function comparison(box,j,choose){
    const match=compare(j);
    box.replaceChildren();
    box.hidden=match.unusable||!j.skills.length;
    if(box.hidden)return;
    const head=el("div","line");
    head.append(el("h3","","技术与经历"),btn(match.active?"编辑资料":"添加我的经历","quiet smallAction",()=>{
      $("personal").click();
    }));
    box.append(head);
    const tags=el("div","tags");
    for(const name of j.skills){
      const key=Matching.canonical(name)||name;
      const hit=match.overlap.includes(key);
      tags.append(el("span",hit?"tag matched":"tag",(hit?"✓ ":"")+name));
    }
    box.append(tags);
    if(match.active){
      if(match.overlap.length){
        box.append(el("p","compareCaption","✓ 你的技能或经历中也提到这些技术。"));
      }else box.append(el("p","compareCaption","资料中暂未找到可对应的技术词，仍可核对原文。"));
      if(match.toCheck.length)box.append(el("p","reviewLine","要求中提到、技能与经历尚未列出 · "+match.toCheck.join("、")));
      if(match.entries.length){
        const examples=el("div","experienceHits");
        for(const item of match.entries.slice(0,3)){
          const row=el("details","experienceHit");
          const title=el("summary");
          title.append(el("strong","",item.title),el("span","",item.matched.join("、")));
          const extra=[item.type,item.org,item.when].filter(Boolean).join(" · ");
          row.append(title,el("small","",extra));
          for(const quote of item.quotes)row.append(el("p","ownQuote",quote));
          examples.append(row);
        }
        box.append(el("small","",match.entries.length>3?"相关经历 · 显示前 3 条":"相关经历 · 点击查看自己的记录"),examples);
      }
    }else{
      box.append(el("p","compareCaption","填写技能与项目后，这里会列出能对应的经历。"));
    }
    versionComparison(box,j,match,choose);
    if(j.technical?.length){
      const details=el("details","techProof");
      details.append(el("summary","","核对 JD 技术原文 · "+j.technical.length+" 条"));
      details.append(el("small","",j.source+" · "+date(j.last)+" · 规则初筛，列举的语言可能只需掌握一种。"));
      for(const group of j.technical){
        const block=el("div","techClause");
        block.append(el("strong","",Matching.types[group.kind]+" · "+group.skills.join("、")));
        if(group.heading)block.append(el("small","",(group.headingSource==="list"?"招聘板栏目 · ":"")+group.heading));
        block.append(el("blockquote","",group.quote));
        details.append(block);
      }
      box.append(details);
    }else box.append(el("small","","仅有技术标签，具体要求请打开官网核对。"));
  }
  function practiceFor(key){
    const job=index.get(key);
    if(!job)return null;
    const rows=ProjectInterview.directions(job,syncs[job.board],reports[0]?.drops?.[job.board]);
    if(!rows.length)return null;
    return {job,rows,day:date(job.last),example:compare(job).entries[0]};
  }
  function showAreas(panel,job){
    const entries=Forge.jobAreas(job);
    if(!entries.length)return;
    const selected=f.area&&Forge.selectedArea(job,f.area);
    if(selected)entries.sort((a,b)=>Number(b.area===selected.area)-Number(a.area===selected.area));
    const section=el("details","jobAreas");
    section.open=!!selected;
    const summary=el("summary");
    summary.append(el("strong","","岗位方向"));
    for(const entry of entries){
      const label=Forge.areaNames[entry.area]+(entry.kind==="option"?" · 可选":"");
      summary.append(el("span",entry.kind==="option"?"areaOption":"areaItem",label));
    }
    section.append(summary);
    for(const row of Forge.areaGroups(entries)){
      const proof=el("div","areaProof");
      const kind=Forge.areaKinds[row.kind];
      proof.append(el("small","",row.names.join("、")+" · "+kind+" · "+
        (row.kind==="review"?job.reviewed:date(job.last))));
      if(row.lead)proof.append(el("small","areaLead",row.lead));
      if(row.quote)proof.append(el("blockquote","",row.quote));
      else if(row.kind==="title")proof.append(el("blockquote","",job.title));
      else proof.append(el("p","","已有的方向标签，具体分工请从岗位原文核对。"));
      section.append(proof);
    }
    if(entries.some(row=>row.kind==="option")){
      section.append(el("p","areaNote","可选方向来自团队清单或项目示例，实际分组待招聘方确认。"));
    }
    panel.append(section);
    const offer=practiceFor(job.key);
    if(offer){
      const strip=el("div","practiceOffer");
      const pick=btn("按岗位练项目","",()=>openPractice(job.key,selected?.area));
      pick.setAttribute("aria-haspopup","dialog");
      pick.setAttribute("aria-controls","dive");
      strip.append(el("span","",(offer.rows.every(r=>r.kind==="option")?"可选团队":"职责原文")+
        " · "+offer.rows.map(r=>Forge.areaNames[r.area]).join(" / ")+" · 模拟追问"),pick);
      panel.append(strip);
    }
  }
  function wage(row){
    if(row.issue)return "薪资数字待核";
    const show=value=>row.currency==="USD"?Number(value).toLocaleString("en-US",{maximumFractionDigits:2}):value;
    const amount="$"+show(row.low)+(show(row.high)===show(row.low)?"":" – $"+show(row.high));
    const suffix={hour:" / 小时",month:" / 月",year:" / 年",unknown:" · 周期待核"};
    return amount+suffix[row.unit]+(row.prorated?" · 按时长折算":"");
  }
  function terms(j){
    const list=[],office=j.workplace,{rows:pay,different}=Forge.payInfo(j);
    if(office){
      const tag=office.evidence.every(x=>x.source==="tag");
      const field=office.evidence.every(x=>x.source==="field");
      list.push([officeNames[office.mode]+(tag?"（标签）":field?"（招聘板）":""),office.mode==="conflict"]);
    }
    if(different)list.push(["两处薪资待核",true]);
    else if(pay.length===1){
      const row=pay[0],scope=row.degree?row.degree+" · ":row.market?"限地区 · ":row.tier?"分档 · ":"";
      list.push([scope+wage(row),!!row.issue||row.unit==="unknown"]);
    }else if(pay.length>1){
      const issue=pay.some(row=>row.issue);
      list.push([pay.length+" 档薪资"+(issue?" · 数字待核":""),issue]);
    }
    return list;
  }
  function showTerms(panel,j){
    const facts=terms(j);
    if(!facts.length)return;
    const section=el("details","jobTerms"),summary=el("summary");
    for(const [text,flag] of facts)summary.append(el("span",flag?"verifyFact":"",text));
    summary.append(el("small","","核对原文"));
    section.append(summary);
    const sources={tag:"招聘标签",description:"岗位描述",location:"工作地点",field:"招聘板办公方式"};
    if(j.workplace?.mode==="conflict")section.append(el("p","verifyFact","招聘信息有不同说法，请向招聘方确认出勤安排。"));
    for(const piece of j.workplace?.evidence||[]){
      section.append(el("small","",sources[piece.source]+" · "+officeNames[piece.mode]),el("blockquote","",piece.quote));
    }
    if(Forge.payInfo(j).different)section.append(el("p","verifyFact","岗位正文与招聘板薪资字段中的金额、周期或适用范围需核对。请向招聘方确认。"));
    for(const row of j.boardPay||[]){
      const entry=el("div","payRow");
      entry.append(el("strong","",wage(row)));
      if(row.tier)entry.append(el("span","",row.tier));
      const field=["salaryRange","compensation"].includes(row.source)?row.source:"compensation."+row.source;
      const limits=row.low===row.high?row.low:row.low+" – "+row.high;
      const values=el("div","fieldValues",row.currency+" · "+row.interval+" · "+limits);
      section.append(entry,el("small","",(j.source||"招聘板")+" 薪资字段 · "+field),values);
    }
    for(const row of j.pay||[]){
      const scope=[row.market,row.degree].filter(Boolean);
      const entry=el("div","payRow");
      entry.append(el("strong",row.issue?"verifyFact":"",row.issue||wage(row)));
      if(scope.length)entry.append(el("span","",scope.join(" · ")));
      section.append(entry);
      if(row.lead)section.append(el("blockquote","",row.lead));
      section.append(el("blockquote","",row.quote));
    }
    section.append(el("small","","招聘信息 · 最近见到 "+date(j.last)+
      (j.pay?.length||j.boardPay?.length?"。金额按来源列出，未换算周期或实习总额。":"")));
    panel.append(section);
  }
  function showConditions(box,items){
    for(const item of items){
      box.append(el("small","conditionLabel",conditionNames[item.type]),el("blockquote","",item.quote));
    }
  }
  function showEducation(box,j){
    const degree=j.degree;
    const study=(j.conditions||[]).filter(item=>item.type==="education");
    if(!degree&&!study.length)return;
    const notes=degree?.evidence||[];
    const preferred=notes.some(item=>item.kind==="preferred");
    const titles={
      bachelor:preferred?"列出本科，另有硕博偏好":"原文提及本科或大学年级",
      advanced:notes.some(item=>item.kind==="required")?"必需条件写有硕博在读要求":"面向研究生的岗位",
      preferred:"招聘方偏好硕博，需核实本科能否申请",
      conflict:"学历条件有不同说法",review:"学历要求待核"
    };
    const labels={bachelor:"提及本科或大学年级",track:"研究生方向",required:"必需条件",
      preferred:"招聘方偏好",review:"需核实"};
    const caution=degree&&degree.status!=="bachelor";
    const block=el("details","studyProof"+(caution?" caution":""));
    block.open=!!caution||["education","bachelor"].includes(f.conditionMode);
    block.append(el("summary","",titles[degree?.status]||"在读与学历条件"));
    for(const item of notes){
      block.append(el("small","conditionLabel",(item.source==="title"?"岗位标题":"职位原文")+" · "+labels[item.kind]),
        el("blockquote","",item.quote));
    }
    showConditions(block,study.filter(item=>!notes.some(n=>n.quote.includes(item.quote))));
    block.append(el("small","","最近见到 "+date(j.last)+"。请同时核对在读状态、专业和毕业时间。"));
    box.append(block);
  }
  function showSchedule(box,j){
    const rows=(j.conditions||[]).filter(item=>item.type==="schedule");
    if(!rows.length)return;
    const note=scheduleNotes[Forge.scheduleStatus(j)];
    const block=el("details","studyProof scheduleProof"+(note?" caution":""));
    block.open=!!note||f.conditionMode==="schedule";
    const heading=el("summary"),warning=el("p","","请向招聘方核实适用的批次和申请截止时间。");
    const refresh=()=>{
      const status=scheduleNotes[Forge.scheduleStatus(j)];
      heading.textContent=status||"实习时间与时长";
      warning.hidden=!status;
      block.className="studyProof scheduleProof"+(status?" caution":"");
    };
    block.append(heading,warning);
    refresh();
    detailClock.push(refresh);
    for(const row of rows)block.append(el("blockquote","",row.quote));
    block.append(el("small","","职位原文 · 最近见到 "+date(j.last)+"。未注明的年份不作推断。"));
    box.append(block);
  }
  function showDeadline(panel,j){
    const due=Forge.deadline(j);
    if(!due)return;
    const block=el("details"),heading=el("summary");
    const refresh=()=>{
      const status=Forge.deadline(j);
      const near=status.soon||["review","elapsed"].includes(status.status);
      block.className="closingProof"+(near?" near":"");
      const summary=status.day?"申请截止 "+status.day+status.clock+" · "+status.zone:status.label;
      heading.textContent=summary+(status.status==="elapsed"?" · 日期已过，核对官网":"");
    };
    block.append(heading);
    refresh();
    detailClock.push(refresh);
    for(const item of j.deadline.evidence){
      block.append(el("small","",item.source==="field"?"招聘板截止字段":"职位原文"),el("blockquote","",item.quote));
    }
    const caution=due.status==="ongoing"?"可能在招满后提前结束。":
      due.status==="review"?"时间、格式或不同来源需要核对，未参与倒计时。":
      due.instant===null?"未给出具体时刻，筛选仅按本机日历比较。":"已根据原始时区换算。";
    block.append(el("small","",caution+"是否仍可申请请以官网为准。最近见到 "+date(j.last)));
    panel.append(block);
  }
  function ruleName(item){
    if(item.kind==="limit"){
      const rolling=/\brolling\b/i.test(item.quote)?"滚动 ":"";
      return rolling+item.span+(item.unit==="day"?" 天":" 个月")+"内最多 "+item.count+" 份申请"+
        (/each role only once/i.test(item.quote)?" · 同岗仅一次":"");
    }
    const labels={reapply:"再次申请条件",annual:"同一岗位每年一次",season:"招聘季与再次申请",
      recommend:"建议集中申请一个岗位",multiple:"多岗提交建议",once:"一次申请的适用范围",
      route:"一次申请时选择方向",delay:"多次提交可能延迟审核",pdf:"招聘方提到 PDF 简历",
      transcript:"请随简历附上最新成绩单",untilFilled:"招满为止 · 请核对当前申请状态",
      sameRole:"芝加哥和纽约是同一岗位，选一处申请",
      conflict:"申请次数的说明有冲突"};
    return labels[item.kind]||"申请说明";
  }
  function submissions(panel,j){
    const rules=j.changed?[]:j.submission||[];
    const history=Forge.boardHistory(j,state);
    if(!rules.length&&!history.length)return;
    const applied=history.filter(row=>row.status==="applied").length,saved=history.length-applied;
    const limit=rules.some(item=>["limit","annual","conflict"].includes(item.kind));
    const block=el("details","submissionProof"+(limit?" hasLimit":""));
    const summary=el("summary");
    if(rules.length)summary.append(el("strong","",ruleName(rules[0])+(rules.length>1?" 等 "+rules.length+" 条":"")));
    if(history.length){
      const counts=[applied?"已投 "+applied:"",saved?"待投 "+saved:""].filter(Boolean);
      summary.append(el("span","","同一招聘板另有 "+counts.join(" · ")));
    }
    block.append(summary);
    const historyLabels=new Map(),period=el("p","prepPeriod");
    const refreshPeriod=()=>{
      const check=limit?preparation(j).window:null;
      period.hidden=!check||Forge.info(state,j.key).status!=="new";
      if(!period.hidden)period.textContent=check.summary+check.action+"按本机日历估算，边界日单列。";
      const names={inside:"期内",outside:"期外",edge:"边界日",invalid:"日期待核"};
      for(const node of historyLabels.values())node.hidden=true;
      for(const r of check?.rows||[]){
        const node=historyLabels.get(r.key);
        if(node){node.textContent=names[r.part];node.hidden=false;}
      }
    };
    if(limit)block.append(period);
    if(rules.length){
      block.append(el("small","","本岗位申请说明 · 最近见到 "+date(j.last)));
      for(const item of rules){
        block.append(el("strong","ruleTitle",ruleName(item)),el("blockquote","",item.quote));
      }
    }
    if(history.length){
      block.append(el("small","","同一招聘板的其他职位 · 本机记录"));
      const rows=el("div","previousApplications");
      for(const record of history){
        const other=index.get(record.key);
        const b=btn("","otherPosting",()=>{if(other)jump(other);});
        b.disabled=!other;
        const id=record.key.slice(j.board.length+1);
        const label=other?other.title:"当前快照未收录";
        b.append(el("strong","",label),el("small","",Forge.tabs[record.status]+
          (record.date?" · "+record.date:"")+" · #"+id));
        if(limit&&record.status==="applied"){
          const status=el("small","periodMark");status.hidden=true;
          historyLabels.set(record.key,status);b.append(status);
        }
        rows.append(b);
      }
      block.append(rows);
    }
    if(limit||history.length)block.append(el("small","","仅含本机标记，不含其他渠道或不同招聘板。请按原文核对适用范围和提交时间。"));
    if(limit&&Forge.info(state,j.key).status!=="applied"){
      refreshPeriod();detailClock.push(refreshPeriod);
    }
    panel.append(block);
  }
  function detail(j){
    const panel=$("detail");
    detailClock=[];
    refreshPrep=()=>{};
    const pinned=linked();
    if(pinned&&pinned!==j&&!changeAddress(""))toast("浏览器未能清除上一个岗位的定位。");
    refreshProfile=()=>{};
    panel.replaceChildren();
    panel.hidden=!j;
    if(!j) return;
    panel.scrollTop=0;
    const row=Forge.info(state,j.key);
    const top=el("div","line detailHeading");
    const outside=el("div","clockNotice");
    outside.hidden=true;
    outside.setAttribute("role","status");
    outside.append(el("span","","时间已变化，此岗已不在当前筛选内。详情仍保留。"),
      btn("回到当前列表","",()=>{
        selected="";
        draw();
        $("list").scrollIntoView({block:"start"});
      }));
    panel.append(outside);
    detailClock.push(removed=>{outside.hidden=!removed;});
    top.append(company(j),btn("返回列表","back",()=>$("list").scrollIntoView({block:"start"})),
               el("span","source",j.indexed?"公开索引 · "+j.reviewed:j.changed?"需重新核对":j.reviewed?"原文核对于 "+j.reviewed:"规则初筛 · "+date(j.last)));
    const place=el("p","place",j.location+"　·　"+(j.source||"Greenhouse")+"　·　#"+j.id);
    const link=addressButton(j);
    if(link)place.append(link);
    panel.append(top,el("h2","title",j.title),place);
    const pub=Forge.publication(j);
    const stamps=el("p","postDates");
    const published=el("span","",pub?.text||"发布日待核");
    published.title=pub?j.source+" · "+pub.field+" · 招聘板日期":"没有经过核对的招聘板发布日期";
    detailClock.push(()=>{published.textContent=Forge.publication(j)?.text||"发布日待核";});
    stamps.append(published,el("span","","首次发现 "+date(j.first)),el("span","","最近见到 "+date(j.last)));
    panel.append(stamps);
    if(intakeNote(j))panel.append(el("small","discoveryTag",intakeNote(j)+"。首次发现沿用当时的招聘板采集时间，发布日期请看招聘方字段。"));
    if(j.levelEvidence?.source==="metadata"){
      const proof=j.levelEvidence;
      panel.append(el("p",Forge.contractReview(j)?"verifyFact":"place",
        (Forge.contractReview(j)?"实习标题 · 合同类型待核":kinds[j.kind])+"　·　"+
        proof.field+" · "+proof.quote+"　/　"+j.source+" · "+date(j.last)));
    }
    if(j.locationEvidence){
      const proof=j.locationEvidence,block=el("details","officeProof");
      const conflict=proof.source==="description";
      block.append(el("summary",conflict?"verifyFact":"",conflict?"招聘板与正文的办公城市不同 · 请核对":"办公城市来自招聘板的办公室信息"),
        el("small","","主地点 · "+(proof.primary||"空白")+"　/　"+(conflict?"正文":"办公室")+" · "+proof.office),
        el("small","",(conflict?"职位正文":proof.source==="title"?"职位标题":"发布地点")+" · "+proof.quote+"　/　最近见到 "+date(j.last)));
      if(conflict)block.open=true;
      panel.append(block);
    }
    showDeadline(panel,j);
    if(j.discovered)panel.append(el("small","discoveryTag","自动发现 · "+
      (j.source==="Greenhouse"?"名称来自招聘方公开数据。":"显示招聘板标识，公司全名请核对官网。")));
    if(j.indexed) panel.append(el("p","notice","来自公司招聘页的公开搜索索引，尚未与本地同步结果核对。请先打开官网确认仍可申请。"));
    if(j.paused) panel.append(el("p","notice","该招聘板已暂停同步，以下为历史资料。"));
    if(reports[0]?.drops?.[j.board]) panel.append(el("p","notice","该公司本轮返回的职位数骤降。已保留旧记录，请打开官网核对。"));
    if(j.withdrawn) panel.append(el("p","notice","自 "+date(j.missing)+" 起，多次完整同步未列出该岗位。保留历史，是否关闭以公司为准。"));
    else if(j.missing||syncs[j.board]?.error) panel.append(el("p","notice",j.missing?"最近成功获取的列表中未找到该岗位，以下为历史资料。":"该公司最近一次更新失败，正在使用上次快照。"));
    const action=el("div","actions");
    const a=el("a","primary","查看官网 ↗");
    a.href=j.url; a.target="_blank"; a.rel="noopener noreferrer";
    a.onclick=()=>remember(j);
    action.append(a);
    const choices=row.status==="applied" ? [["saved","改回待投"]] :
       [[row.status==="saved"?"new":"saved",row.status==="saved"?"移回发现":"加入待投"],
        ["applied","标记已投"],[row.status==="later"?"new":"later",row.status==="later"?"移回发现":"暂缓"]];
    for (const [key,label] of choices) {
      action.append(btn(label,key==="later"?"quiet":"",()=>{
        if(row.status==="applied"&&!confirm("改回待投将清空当前投递日期。保留简历版本与备注，继续吗？")) return;
        record(j,{status:key});
        if(key==="applied") setTab("applied",j.key);
        else draw();
        toast(j.company+" 已移至「"+Forge.tabs[key]+"」"+(key==="applied"?"，请核对日期和简历版本。":""));
        if(key!=="applied"&&matchMedia("(max-width: 850px)").matches) $("list").scrollIntoView({block:"start"});
      }));
    }
    panel.append(action,jobComparison.attach(top,j));
    if(row.status==="saved")prepareDetail(panel,j);
    showAreas(panel,j);
    submissions(panel,j);
    showTerms(panel,j);
    if(j.related?.length){
      const links=el("div","related");
      links.append(el("span","","同公司同名同地点，请核对编号"));
      for(const k of j.related){
        const other=index.get(k);
        if(other)links.append(btn("#"+String(other.id).slice(-10)+" · "+Forge.tabs[Forge.info(state,k).status],"",()=>jump(other)));
      }
      panel.append(links);
    }
    const defaults=btn("","pickDefault",null);
    const {group:recordForm,choose}=form(j,row,defaults);
    if(row.status==="applied") panel.append(recordForm);
    const evidence=el("section","section");
    const skills=el("section","section skillsAndExperience");
    const label=el("div","line");label.append(el("h3","","岗位与毕业要求"),pill(j));
    evidence.append(label,el("p","",j.reason),el("p","",j.check));
    refreshProfile=()=>{
      const profile=personal.get();
      comparison(skills,j,choose);
      defaults.hidden=!profile.primary;
      defaults.textContent="使用默认简历 · "+profile.primary;
    };
    refreshProfile();
    if(j.roleQuote){
      evidence.append(el("small","",(j.roleOption?"可能的团队或项目，具体分配待核":"软件开发职责依据")+
        " · 岗位正文 · "+date(j.last)));
      if(j.roleOption)evidence.append(el("blockquote","",j.roleOption));
      evidence.append(el("blockquote","",j.roleQuote));
    }
    if(j.levelEvidence?.source==="description"&&j.levelEvidence.quote!==j.dateQuote){
      evidence.append(el("small","",Forge.levelLabel(j.levelEvidence)+" · 岗位正文 · "+date(j.last)),
        el("blockquote","",j.levelEvidence.quote));
    }
    const quoted=[...(j.degree?.evidence||[]),...(j.conditions||[])];
    if(j.poolQuote)evidence.append(el("small","verifyFact","人才储备 · 岗位正文 · "+date(j.last)),
      el("blockquote","",j.poolQuote));
    for(const q of [j.dateQuote,j.experienceQuote,j.quote]){
      if(q&&(q!==j.quote||j.reviewed||!quoted.some(item=>item.quote.includes(q))))evidence.append(el("blockquote","",q));
    }
    showEducation(evidence,j);
    showSchedule(evidence,j);
    const permission=row=>["authorization","clearance"].includes(row.type);
    showConditions(evidence,(j.conditions||[]).filter(item=>!permission(item)&&!["schedule","education"].includes(item.type)));
    panel.append(evidence,skills);
    const visa=el("section","section");
    visa.append(el("h3","","工作许可与签证担保"));
    const visaText=j.visaConflict?"担保条款不一致，请核对官网。":
      j.visaCaution?"公司提示部分签证类别可能受限，请核对适用范围。":
      j.noSponsorQuote?"该岗位明确写明不提供签证担保。":
      j.visaQuote?"该岗位明确提及提供签证担保，个人资格仍需另核。":"签证担保情况待核实。没有足够证据判断是否提供。";
    visa.append(el("p","",visaText));
    const rules=(j.conditions||[]).filter(permission);
    const auth=j.authQuote&&!rules.some(item=>item.quote.includes(j.authQuote))?j.authQuote:"";
    for(const q of [j.visaQuote,j.noSponsorQuote,j.visaCaution,auth,...(j.visaConflict||[])])
      if(q) visa.append(el("blockquote","",q));
    showConditions(visa,rules);
    const programs=/\bF1-OPT, F1-CPT\b/i.test(j.noSponsorQuote||"");
    visa.append(el("small","",programs?"招聘方在这条限制中列出了 F1-OPT 和 F1-CPT。请核对官网的最新说明。":
      "OPT / STEM OPT 具体条件未核实。以公司原文及个人情况为准。"));
    panel.append(visa);
    if(row.status!=="applied") panel.append(recordForm);
  }
  function form(j,row,defaults){
    const group=el("section","section record");
    const title=el("div","line");
    const saved=el("small","","");
    title.append(el("h3","",row.status==="applied"?"已投递 · 手动记录":"我的准备记录"),saved);
    group.append(title);
    const fields=el("div","fields");
    let choose;
    function field(name,key,type,limit){
      const label=el("label","",name);
      const input=el(type==="area"?"textarea":"input");
      if(type!=="area") input.type=type;
      input.value=row[key];
      if(type==="date"){
        input.max=today();
        detailClock.push(()=>{input.max=today();});
      }
      else input.maxLength=limit;
      input.placeholder=key==="resume"?"如 backend-v2":key==="note"?"记录要核对的条件、后续动作或官网回执":"";
      if(key==="resume"){
        input.setAttribute("list","versions");
        choose=name=>{
          if(!name||input.value===name)return;
          if((input.value||row.status==="applied")&&
             !confirm("将此岗位的简历记录改为「"+name+"」？请确认与实际使用的版本一致。"))return;
          input.value=name;
          input.oninput();
          toast(writable?"已记录简历版本 · "+name:"版本仅在本页有效，请导出记录。");
        };
        defaults.onclick=()=>choose(personal.get().primary);
        defaults.hidden=true;
      }
      input.oninput=()=>{
        if(type==="date"&&(!input.value||!input.validity.valid)){saved.textContent="请填写有效日期";return;}
        const oldResume=Forge.info(state,j.key).resume;
        record(j,{[key]:input.value});
        if(key==="resume"&&row.status==="saved"&&!!oldResume.trim()!==!!input.value.trim()){
          refreshPrep();prepQueue(prepJobs,Date.now());
        }
        saved.textContent=writable?"已保存到浏览器":"仅本页有效";
        if(key==="date"){
          const item=$("list").querySelector('[aria-pressed="true"] .applied');
          if(item) item.textContent=input.value;
        }
      };
      label.append(input); return label;
    }
    if(row.status==="applied") fields.append(field("投递日期","date","date"));
    fields.append(field("简历版本","resume","text",100));
    group.append(fields,defaults,field("备注","note","area",1500));
    return {group,choose};
  }
  function directoryCheck(item){
    const states={tracked:"已接入",checking:"本次未完成",empty:"无目标岗位",duplicate:"可能重复"};
    const notes={network:"网络或接口异常",invalid:"响应未通过检查",limit:"接口限流",unlisted:"空列表，暂未接入"};
    const row=el("div","directoryCheck"+(item.result==="error"?" failedProbe":""));
    const state=states[item.result]||notes[item.note]||"未通过";
    row.append(el("strong","",item.name),el("span","",state+(item.matches?" · "+item.matches+" 条符合初筛":"")),
      el("small","",item.day+(item.extra?" · 手动扩展":" · 日报")+" · "+item.source+" · "+item.slug+(item.seen?" · "+item.seen+" 条原始职位":"")));
    return row;
  }
  function showUpcoming(active){
    const box=$("candidatePreview"),rows=discovery.upcoming||[];
    box.replaceChildren();
    box.hidden=!active||!!discovery.warning||!rows.length;
    if(box.hidden)return;
    box.append(el("strong","","优先试查的公司 · 尚未接入"),
      el("p","","以下只列首次试查候选，不计入岗位数。到期复查、自选来源和剩余名额会影响实际顺序。样例可能已关闭，点开前不会联网。"));
    const list=el("div");
    list.id="candidateRows";
    const cards=rows.map(item=>{
      const line=el("div","candidateRow"),copy=el("div");
      copy.append(el("strong","",item.name),el("small","",item.source+(item.reviewed?" · "+item.reviewed+" 查阅":" · 仅有招聘板标识")));
      if(item.note)copy.append(el("div","",item.note));
      line.append(copy);
      if(/^https:\/\/(?:job-boards\.greenhouse\.io\/[\w.-]+\/jobs\/[1-9]\d*|jobs\.(?:ashbyhq\.com|lever\.co)\/[\w.-]+\/[a-f0-9-]{36})$/.test(item.url)){
        const a=el("a","","官网样例 ↗");
        a.setAttribute("aria-label","查看 "+item.name+" 的官网样例（新窗口）");
        a.href=item.url;a.target="_blank";a.rel="noopener noreferrer";line.append(a);
      }
      list.append(line);
      return line;
    });
    box.append(list);
    const count=discovery.maxProbes||3;
    if(cards.length>count){
      let open=false;
      const more=btn("","",()=>{open=!open;renderMore();});
      function renderMore(){
        for(const row of cards.slice(count))row.hidden=!open;
        more.textContent=open?"收起其余候选":"再看 "+(cards.length-count)+" 个候选";
        more.setAttribute("aria-expanded",String(open));
      }
      more.setAttribute("aria-controls",list.id);renderMore();box.append(more);
    }
  }
  function showDirectory(){
    const checked=discovery.checked||0;
    const active=discovery.enabled!==false;
    const total=automated.size;
    $("directoryTitle").textContent="自动发现 · "+(active?"已接入 "+total+" 个招聘板":"已暂停")+" · 已试查 "+checked+" 个";
    $("directoryState").textContent=discovery.warning||(active?
      "日报每天最多试查 "+(discovery.maxProbes||3)+" 个。Explore.cmd 每次另查最多 "+(discovery.extraBatch||8)+
      " 个，每天最多 "+(discovery.extraLimit||24)+" 个。两种方式累计最多接入 "+(discovery.maxTracked||40)+
      " 个。有美国目标岗位才接入。这里显示最近 12 个入口的试查记录，日常更新结果见下方来源列表。":
      "自动来源已暂停。已有岗位可以从包含受限记录的视图中找到。");
    const latest=discovery.lastExplore,extra=$("extraReport");
    extra.replaceChildren();
    if(latest){
      extra.append(el("strong","","手动扩展 · "+latest.day+" 当日累计"),
        el("p","","试查 "+latest.tried+" 个候选，接入 "+latest.boards.length+" 个招聘板。读取 "+
          latest.seen.toLocaleString("en-US")+" 条公开职位，其中 "+latest.matches+" 条通过初筛。"+
          (latest.failures?"有 "+latest.failures+" 个来源未完成核验。":"")+
          (latest.limited?"当日触发接口限流，已暂停当天的扩展。":
            latest.tried>=discovery.extraLimit?"当天手动名额已用完，从下一个本机日开始可继续。刷新已有来源不受影响。":"")));
      if(active&&latest.boards.length)extra.append(btn("查看当天手动接入的公司岗位","",()=>{
        $("backup").close();clearFilters();selected="";f.tab="new";
        f.extraBoards=new Set(latest.boards);
        draw();
      }));
    }
    showUpcoming(active);
    $("directoryChecks").replaceChildren();
    for(const item of discovery.recent||[])$("directoryChecks").append(directoryCheck(item));
    $("showDiscovered").hidden=!jobs.some(j=>j.discovered);
    $("showDiscovered").onclick=()=>{
      $("backup").close();clearFilters();selected="";f.tab="new";
      f.platform=$("platform").value="directory";
      if(!active)f.more=$("more").checked=true;
      draw();
    };
  }
  function showNumbers(base,found,passed){
    const panel=$("numbersPanel"),box=$("numbersContent");
    const tally=Forge.breakdown(jobs,state,daily);
    const note=text=>el("p","",text);
    const title=text=>el("h3","",text);
    function go(action){
      panel.close();clearFilters();selected="";f.tab="new";
      action();draw();
      $("summary").scrollIntoView?.({block:"nearest"});
    }
    box.replaceChildren();
    const overview=el("div","numbersHero");
    overview.append(el("strong","","发现 "+tally.visible+" 个岗位 · "+tally.companies+" 家公司"),
      note("按当前求职进度计算，暂不套用搜索和筛选条件。每个招聘板的职位编号单独计数，仍需核对个人资格。"));
    const totals=el("div","numbersGrid");
    for(const [name,n] of [["库内记录",jobs.length],["已处理",tally.handled],["默认隐藏",tally.hidden]]){
      const cell=el("div","");
      cell.append(el("small","",name),el("strong","",n));totals.append(cell);
    }
    box.append(overview,totals,note("已处理包括待投、已投和暂缓。受限、要求研究生学历或暂未列出的岗位默认隐藏。"),
      title("招聘方最近发布了哪些？"));
    const dates=el("div","numbersDates");
    for(const [key,name] of [["week","近 7 天"],["month","近 30 天"],["unknown","发布日待核"]]){
      const open=btn(name+" · "+tally.posted[key],"",()=>go(()=>{
        f.publishedMode=$("publishedMode").value=key;
        f.order=$("order").value=key==="unknown"?"time":"published";
      }));
      open.disabled=!tally.posted[key];dates.append(open);
    }
    box.append(dates,note("按本机今天往前数，30 天包含近 7 天。招聘板有时给出最近一次发布日，可能是重发。这里查全部待看的默认岗位。"),
      title("从哪里找岗位？"),
      note("项目自带 "+base+" 个公开招聘板，后续发现并验证 "+found+" 个，自选并验证 "+passed+" 个。有的公司有多个招聘板，也有公司暂时没有合适的岗位。"));
    if(daily)box.append(title(daily.day+" 的日报"),
      note("该批检查 "+(daily.checked??daily.success+daily.failed)+" / "+daily.expected+" 个招聘板。批次结束后接入的来源不会改写当时的检查数量。下方按钮只看仍在默认「发现」里的岗位。"));
    const actionRow=(name,body,count,apply)=>{
      const line=el("div","numbersRow"),copy=el("div","");
      copy.append(el("strong","",name),note(body));
      const open=btn("查看 "+count+" 条","",()=>go(apply));
      open.disabled=!count;
      open.setAttribute("aria-label",name+"，查看 "+count+" 条");
      line.append(copy,open);box.append(line);
    };
    function intake(key,name,text){
      const {keys,count}=tally[key];
      const excluded=keys.size-count;
      actionRow(name+" · "+keys.size,text+(excluded?" 其中 "+excluded+" 条已处理或不在默认列表。":""),count,()=>{
        f.intake={keys,name:daily.day+" · "+name};
      });
    }
    if(daily){
      intake("new","新增发现","从已有招聘板首次收录。按采集日归档，可能早已发布。");
      if(tally.new.keys.size){
        const parts=el("div","numbersParts");
        parts.append(note("这 "+tally.new.keys.size+" 条从哪里来？右侧只看尚未处理的默认岗位。"));
        for(const [key,{keys,count}] of Object.entries(tally.origin)){
          if(!keys.size)continue;
          const name=origins[key],line=el("div","line");
          const open=btn("查看 "+count+" 条","",()=>go(()=>{f.intake={keys,name:daily.day+" · "+name};}));
          open.disabled=!count;open.setAttribute("aria-label",name+"，查看 "+count+" 条");
          line.append(el("span","",name+" · "+keys.size),open);parts.append(line);
        }
        box.append(parts);
      }
      intake("baseline","首次接入","新招聘板第一次接入时已有的职位。和新增发现分开统计。");
      if(tally.after.keys.size)intake("after","日报后补收","上面两组中，在本批结束后才收录的部分，不要重复相加。");
    }
    const extra=jobs.filter(j=>Forge.experienceOpen(j)&&Forge.info(state,j.key).status==="new");
    if(extra.length)actionRow("经验拓展 · 1 年起","这组在默认发现之外。其中 "+
      extra.filter(j=>j.levelEvidence.field==="internCredit").length+" 条明确允许将实习计入年限。",extra.length,()=>{
      f.kind="experience";
    });
    box.append(title("招聘方是否提供签证担保？"));
    actionRow("注明可担保","招聘原文明确写了可提供担保，个人资格还需确认。只在申请表询问是否需要担保的岗位不会计入。",tally.sponsor,()=>{
      f.sponsor=$("sponsor").checked=true;
    });
    panel.showModal();panel.scrollTop=0;
  }
  $("numbersClose").onclick=()=>$("numbersPanel").close();
  function sources(){
    const dates=Object.values(syncs).map(s=>s.success).filter(Boolean).sort((a,b)=>Date.parse(a)-Date.parse(b));
    const paused=key=>custom[key]===false||(automated.has(key)&&discovery.enabled===false);
    const failed=Object.keys(syncs).filter(k=>syncs[k].error&&!paused(k)).length;
    const base=Object.keys(boards).length-Object.keys(custom).length-automated.size;
    const found=discovery.enabled===false?0:[...automated].filter(k=>syncs[k]?.success).length;
    const active=Object.keys(custom).filter(k=>custom[k]);
    const passed=active.filter(k=>syncs[k]?.success).length;
    $("runinfo").textContent=(base+found+passed)+" 个招聘板 · "+jobs.length+" 条记录 · 最近数据 "+date(dates.at(-1))+(failed?" · "+failed+" 个来源失败":"");
    const explain=btn("看懂数字","exploreGuide",()=>showNumbers(base,found,passed));
    explain.id="numbersOpen";explain.setAttribute("aria-haspopup","dialog");
    explain.setAttribute("aria-controls","numbersPanel");
    const how=btn("找更多公司","exploreGuide",()=>{
      $("settings").click();
      const section=$("directoryTitle").parentElement;
      section.open=true;
      $("directoryTitle").focus();
      section.scrollIntoView({block:"start"});
    });
    how.setAttribute("aria-haspopup","dialog");
    $("runinfo").append(explain,how);
    $("watchState").textContent=watchInfo.warning||("自选招聘板 · 已通过 "+passed+" 个，待验证 "+(active.length-passed)+" 个，已暂停 "+(Object.keys(custom).length-active.length)+" 个。"+
      (watchInfo.duplicates?"已跳过重复链接 "+watchInfo.duplicates+" 条。":"")+(watchInfo.rejected?"未识别 "+watchInfo.rejected+" 行，请核对 Watch.txt。":""));
    $("sources").replaceChildren();
    const verifiedRows=Object.values(verified);
    $("coverage").textContent=verifiedRows.length?
      "接入验证 · "+verifiedRows.length+" 家 / "+verifiedRows.reduce((n,r)=>n+r.count,0).toLocaleString("en-US")+" 条原始岗位（含非目标岗）。验证与本地日报分开统计。":"";
    const term=($("findSource").value||"").trim().toLowerCase();
    for(const [key,name] of Object.entries(boards).sort((a,b)=>a[1].localeCompare(b[1]))){
      const s=syncs[key];
      const line=el("div","line");
      const status=paused(key)?"已暂停":s ? (s.error?(s.success?"更新失败，保留旧数据 · ":"首次验证失败 · ")+s.error:"最近成功 "+date(s.success)) : "尚未同步";
      const verifiedInfo=verified[key]?" · 验证时 "+verified[key].count+" 条":"";
      const title=(Object.hasOwn(custom,key)?"自选 · ":automated.has(key)?"自动发现 · ":"")+name+" · "+(platforms[key]||"Greenhouse");
      if(term&&!(title+status).toLowerCase().includes(term)) continue;
      line.append(el("strong","",title),el("span","",status+verifiedInfo)); $("sources").append(line);
    }
  }
  const jobComparison=JobComparison.create({$,el,btn,jobs,index,get:()=>state,match:compare,wage,ruleName,
    offices:officeNames,syncs,drops:reports[0]?.drops,date,jump,toast});
  refreshShortlist=shortlistPanel({$,el,btn,jobs,syncs,drops:reports[0]?.drops,get:()=>state,match:compare,date,
    hasProfile:()=>basis.active||basis.files.length>0,
    inspect:j=>{jump(j);$("detail").scrollIntoView({block:"start"});},
    save:j=>{
      if(Forge.info(state,j.key).status!=="new")return false;
      if(!replaceFromBackup(state,Forge.update(state,j.key,{status:"saved"},today())))return false;
      draw();
      return true;
    }});
  showDirectory();
  $("findSource").oninput=sources;
  $("filtersToggle").onclick=()=>{
    $("filtersPanel").hidden=!$("filtersPanel").hidden;
    $("filtersToggle").setAttribute("aria-expanded",String(!$("filtersPanel").hidden));
    $("basicOptions").setAttribute("data-open",String(!$("filtersPanel").hidden));
  };
  $("resetConditions").onclick=()=>{resetConditions();selected="";draw();};
  for(const id of ["search","area","order","sponsor","more","platform","matchMode",...extraFilters]){
    $(id).oninput=()=>{ f[id]=$(id).type==="checkbox"?$(id).checked:$(id).value; selected=""; draw(); };
  }
  $("grad").onchange=()=>{persist({...state,grad:$("grad").value}); selected=""; draw();};
  backupPanel({$,el,index,draw,today,download,get:()=>state,commit:replaceFromBackup,canWrite:()=>writable});
  const openPractice=practicePanel({$,el,btn,download,today,practiceFor});
  sources();
  initReport();
  $("dismissLink").onclick=()=>$("unavailableJob").close();
  $("unavailableJob").onclose=()=>{if(linked()===null)changeAddress("");};
  globalThis.addEventListener?.("hashchange",()=>{
    if(!openAddress()){
      const address=$("detail").querySelector?.(".jobAddress");
      if(address)labelAddress(address,index.get(selected));
    }
  });
  const initialClock=Forge.clockWindow(jobs).key;
  if(!openAddress())draw();
  watchClock(initialClock);
})();
