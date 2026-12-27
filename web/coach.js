"use strict";
(()=>{
  const c=CoachCore, $=id=>document.getElementById(id);
  const node=(tag,text="",cls="")=>{
    const n=document.createElement(tag);n.textContent=text;n.className=cls;return n;
  };
  const opt=(select,value,label)=>{const n=node("option",label);n.value=value;select.append(n);};
  const note=(id,msg="")=>{$(id).textContent=msg;$(id).hidden=!msg;};
  const issue=msg=>{
    note("problem",msg);
    if(msg)$("problem").scrollIntoView({block:"nearest"});
  };
  const stamp=n=>new Date(n).toLocaleString("zh-CN",{hour12:false});
  const modes=Array.from(document.querySelectorAll("[data-mode]"));
  const nonce=document.querySelector('meta[name="session"]').content;
  const store=(()=>{try{return localStorage;}catch{return null;}})();
  const journal=c.notebook(store),book=journal.book;
  let data,files=[],index,pairs=[],chosen,code,session,activeJob,working=false,relink=false;
  const findJob=s=>data.jobs.find(j=>j.key===s.job&&j.area===s.area&&j.date===s.date);
  const label=j=>j.company+" · "+c.jobs[j.area]+(j.optional?"（可选）":"")+" · "+j.title;
  const quote=j=>j.source+" · "+j.date+(j.optional?" · 可选团队":"")+"\n"+j.quote;
  const where=s=>s.path+"　L"+s.start+"–"+s.end;
  const builtin=s=>data.files.find(f=>f.path===s.path);
  const isLab=()=>code?.path==="forge/smart.py"&&code.start<=155&&code.end>=136&&
      builtin(code)&&c.excerpt(builtin(code),code.start,code.end-code.start+1)?.snippet===code.snippet;
  function experiments(){
    if(!code)return [];
    if(session.turns.some(c.transfer))return [];
    const sample=[code.snippet,code.related?.snippet,session.turns.findLast(t=>t.kind==="student")?.text].join("\n");
    const options=[];
    if(isLab())options.push(["sync","官网缺页与岗位状态"]);
    if(isLab()||/transaction|sqlite|rollback|commit|事务|回滚/i.test(sample))options.push(["batch","SQLite 事务与完整性"]);
    if(/cache|memoiz|缓存/i.test(sample))options.push(["cache","缓存命中与更新"]);
    return options;
  }
  function chooseLab(){
    for(const id of ["sync","batch","cache"])$(id+"Lab").hidden=$("labMode").value!==id;
    for(const id of ["prediction","batchGuess","cacheGuess"])$(id).value="";
  }
  function loadLabs(){
    const choices=experiments(),prev=$("labMode").value;
    $("labMode").replaceChildren();
    for(const [k,v] of choices)opt($("labMode"),k,v);
    if(choices.some(([k])=>k===prev))$("labMode").value=prev;
    $("labMode").disabled=choices.length<2;
    $("try").textContent=choices.length?"动手实验":"设计实验";
    if(!choices.length)$("lab").hidden=true;
    chooseLab();
  }
  function save(){
    try{
      journal.save();
      $("saved").textContent="已保存至当前浏览器";
      note("warning");return true;
    }catch(err){
      $("saved").textContent="暂未保存";
      note("warning",err.message.includes("另一个窗口")?err.message:"保存失败或原记录不可读。请保留本页并导出记录。");
      return false;
    }
  }
  async function api(path,body){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),115000);
    try{
      const res=await fetch(path,{method:"POST",body:JSON.stringify(body),signal:controller.signal,
        credentials:"omit",redirect:"error",headers:{"Content-Type":"application/json","X-Forge-Session":nonce}});
      if(res.status===403)throw Error("本地服务已重启。请确认记录已保存，再刷新页面。");
      const value=await res.json();
      if(!res.ok)throw Error(value.error||"本机请求未完成。");
      return value;
    }catch(err){
      if(err instanceof TypeError||err.name==="AbortError"){
        throw Error("本机面试服务未响应。请重新打开 Coach.cmd，再从复盘记录继续。");
      }
      throw err;
    }finally{clearTimeout(timer);}
  }
  function showCode(id,excerpt,highlight=0){
    const box=$(id);box.replaceChildren();
    if(!excerpt)return;
    for(const [i,t] of excerpt.snippet.split("\n").entries()){
      const n=excerpt.start+i;
      const row=node("div","","line"+(highlight===n?" active":""));
      row.append(node("span",n),node("code",t||" "));box.append(row);
    }
    const current=box.querySelector(".active");
    if(current)box.scrollTop+=current.getBoundingClientRect().top-box.getBoundingClientRect().top-
      (box.clientHeight-current.offsetHeight)/2;
  }
  function pickPair(){
    const related=pairs.find(p=>p.id===$("related").value)?.part;
    if(chosen)chosen.related=related||null;
    $("second").hidden=!related;
    $("preview").parentElement.classList.toggle("paired",!!related);
    $("secondLabel").textContent=related?"B　"+related.path:"";
    $("secondRange").textContent=related?"L"+related.start+"–"+related.end:"";
    $("fileLabel").textContent=(related?"A　":"")+(chosen?.path||"未选择片段");
    $("regionInfo").textContent="调整行号和关联代码"+(related?"　·　已选两段":pairs.length?"　·　"+pairs.length+" 处线索":"");
    showCode("secondPreview",related);
  }
  function preview(){
    const f=files[Number($("source").value)];
    chosen=f&&c.excerpt(f,$("from").valueAsNumber,$("span").valueAsNumber);
    const previous=$("related").value;
    pairs=c.links(index,chosen);
    $("related").replaceChildren();
    opt($("related"),"",pairs.length?"仅使用主片段":"未找到同名调用或定义");
    for(const pair of pairs)opt($("related"),pair.id,pair.label);
    if(pairs.some(p=>p.id===previous))$("related").value=previous;
    $("related").disabled=working||!pairs.length;
    $("linkHint").textContent=pairs.length?"按函数名找到 "+pairs.length+" 处线索，请核对是否真的有关联。":"";
    pickPair();
    $("range").textContent=chosen?"L"+chosen.start+"–"+chosen.end:"";
    showCode("preview",chosen);$("preview").scrollTop=0;
    $("limit").textContent=chosen?
      "实际使用 "+(chosen.end-chosen.start+1)+" 行。最多 48 行，遇到超长行或达到字符上限提前截断。":
      "请选择有效的起始行和 1 至 48 行非空白代码。单行上限 350 个字符。";
    $("begin").disabled=working||!chosen||!data.ready;
  }
  function selectFile(){
    const f=files[Number($("source").value)];
    if(!f)return;
    $("related").value="";
    const lines=f.text.split(/\r\n?|\n/);
    const symbols=c.symbols(lines);
    $("symbol").replaceChildren();opt($("symbol"),"","手动选择行号");
    for(const item of symbols)opt($("symbol"),item.line,item.name+"　·　L"+item.line);
    const featured={"forge/smart.py":"download","forge/catalog.py":"apply_board","forge/screening.py":"excluded",
      "web/profile.js":"transaction","web/shortlist.js":"plan"};
    const first=symbols.find(i=>i.name===featured[f.path])||symbols[0];
    $("from").max=lines.length;$("from").value=first?.line||1;
    $("symbol").value=first?String(first.line):"";
    preview();
  }
  function loadFiles(rows,total){
    files=rows;index=c.indexFiles(files);
    $("claim").value="";
    $("demo").setAttribute("aria-pressed",String(rows===data.files));
    $("fileStats").textContent=rows===data.files?"从实际的翻页检查、数据写入或简历保存逻辑入手。":
      "读到 "+rows.length+" 份源码，"+index.definitions.size+" 个函数或类名，跳过 "+(total-rows.length)+" 份。只在本页暂存。";
    $("source").replaceChildren();
    rows.forEach((r,i)=>opt($("source"),i,r.path));
    selectFile();
  }
  function changeLevel(){
    const level=Number($("level").value);
    $("plan").textContent=["","先听一句定义，再看这段代码的例子。","从具体输入和输出开始。",
      "先独立讲一遍，再按需看提示。","练习边界情况和设计取舍。","直接推导故障场景和替代方案。"][level];
    $("begin").textContent=level===1?"先教我基础　→":"开始面试　→";
  }
  function changeJob(){
    const row=data.jobs[$("role").value];
    note("duty",row?row.company+" · "+c.jobs[row.area]+" · "+quote(row):"");
  }
  function linkJob(){
    const fragments=new URLSearchParams(location.hash.slice(1));
    const linked=fragments.get("job"),direction=fragments.get("area");
    if(!linked)return false;
    history.replaceState(null,"",location.pathname);
    const i=data.jobs.findIndex(j=>j.key===linked&&(!direction||j.area===direction));
    $("role").value=i>=0?String(i):"";
    changeJob();
    if(i<0)issue("未找到可核对的岗位职责，可以继续练项目。");
    return true;
  }
  function setup(){
    session=null;code=null;book.current=0;
    $("setup").hidden=false;$("new").hidden=true;$("practice").hidden=true;
    $("evidence").replaceChildren();$("dialogue").replaceChildren();
    if(data)preview();window.scrollTo(0,0);
  }
  function busy(on){
    working=on;
    for(const id of ["new","history","send","try","run","finish","currentLevel","bind","bindFolder","begin",
        "demo","folderPick","filePick","source","symbol","from","span","role","level","quality","prediction",
        "angle","claim","related","inspect","inspectOther","cache","batch","cacheGuess","batchGuess"])$(id).disabled=on;
    if(session){
      const answers=session.turns.slice(Math.max(0,session.turns.findLastIndex(c.transfer))).some(t=>t.kind==="student");
      for(const button of modes){
        const needsAnswer=["transfer","diagnose"].includes(button.dataset.mode);
        button.disabled=on||!code||!data.ready||(needsAnswer&&!answers);
      }
      $("labMode").disabled=on||$("labMode").options.length<2;
      $("try").disabled=on||!code||(!data.ready&&!experiments().length);
      $("send").disabled=on||!code||!data.ready;
      $("keep").disabled=on||!session.draft.trim();
      $("inspect").disabled=on||!code;
    }
    if(!on&&data)preview();
  }
  function inspect(line=0,other=false){
    $("evidence").hidden=false;
    const secondary=other||line<0;
    showCode("evidence",secondary?code.related:code,Math.abs(line));
    $("evidence").dataset.source=secondary?"B":"A";
    $("inspect").textContent=secondary?"查看主代码":"收起代码";
    $("evidence").scrollIntoView({block:"nearest"});
  }
  function message(t,i){
    const row=node("article","","turn "+t.kind);
    const own=t.kind==="student";
    const title=node("div","","author");
    title.append(node("span",own?c.questionInfo(session,i):c.labels[t.kind]));
    if(t.line&&code&&!session.turns.slice(0,i+1).some(c.transfer)){
      const ref=node("button",(session.related?(t.line<0?"B":"A"):"L")+Math.abs(t.line),"ref");
      ref.title="查看这行代码";
      ref.onclick=()=>inspect(t.line);title.append(ref);
    }
    row.append(title,node("p",t.text));
    if(t.thought||t.did){
      const notes=node("details");
      notes.append(node("summary","当时的思路与操作"));
      if(t.thought)notes.append(node("p",t.thought));
      if(t.did)notes.append(node("p",t.did));
      row.append(notes);
    }
    return row;
  }
  function appendOriginal(box,t){
    if(!t)return;
    box.append(node("p",(t.kind==="lab"?"预测与实测　":"原话　")+t.text));
    if(t.thought)box.append(node("p","当时的推理　"+t.thought));
    if(t.did)box.append(node("p","当时的操作　"+t.did));
  }
  function finding(s,f){
    const box=node("div","","finding"),turn=s.turns[f.selected];
    box.append(node("strong","已核对 · 第 "+(f.selected+1)+" 条对话"));
    appendOriginal(box,turn);
    box.append(node("p","假设　"+f.cause),node("p","证据　"+f.proof),node("p","修正　"+f.fix));
    return box;
  }
  function review(){
    const target=$("original"),s=session;
    const blind=c.blind(s);
    $("basis").hidden=blind;$("reviewNotes").hidden=blind;$("blindNotice").hidden=!blind;
    target.replaceChildren();
    s.turns.forEach((t,i)=>{
      if(c.eligible(t))opt(target,i,(i+1)+" · "+(t.kind==="lab"?"实验预测":t.text.slice(0,36)));
    });
    if(s.selected===-1)opt(target,-1,"先提交一次回答或实验预测");
    target.value=String(s.selected);target.disabled=s.selected===-1;
    $("originalDetail").hidden=s.selected===-1;
    $("originalText").replaceChildren();appendOriginal($("originalText"),s.turns[s.selected]);
    $("pin").disabled=!s.confirmed;
    $("pins").hidden=!s.findings.length;
    $("pinsLabel").textContent="已记下的错因 · "+s.findings.length;
    $("findings").replaceChildren(...s.findings.map(f=>finding(s,f)));
  }
  function readPrevious(){
    if(session&&c.blind(session)){
      c.record(session,"read","回答前查看了原场景对话");save();review();
    }
  }
  function turns(){
    const items=session.turns,box=$("dialogue");
    box.replaceChildren();
    const cut=items.findLastIndex(c.transfer);
    let prior;
    if(cut>0){
      prior=node("details","","earlier");prior.append(node("summary","查看换场景前的对话"));box.append(prior);
      prior.ontoggle=()=>{
        if(prior.open&&prior.isConnected)readPrevious();
      };
    }
    items.forEach((t,i)=>(i<cut?prior:box).append(message(t,i)));
    $("count").textContent=items.filter(t=>t.kind==="student").length+" 次回答";
    box.scrollTop=box.scrollHeight;
    const last=items.at(-1);
    $("writeLabel").textContent=last&&c.transfer(last)?"不看旧答案，试着迁移":"说说你的判断";
    review();sendLabel();loadLabs();
  }
  function sendLabel(){
    if(!session)return;
    const last=session.turns.at(-1);
    const empty=!$("draft").value.trim();
    $("keep").disabled=working||empty;
    $("length").textContent=$("draft").value.length+" / 1600";
    $("send").textContent=empty&&!last?(session.level===1?"补基础":"生成开场问题"):
      empty&&last.kind==="student"?"继续追问":empty&&last.kind==="teach"?"开始提问":"保留回答并追问　↑";
  }
  function showSession(s,excerpt){
    session=s;code=excerpt;activeJob=findJob(s);book.current=s.at;
    $("setup").hidden=true;$("new").hidden=false;$("practice").hidden=false;$("lab").hidden=true;
    $("topic").textContent="PROJECT DEEP DIVE　/　"+(activeJob?c.jobs[s.area]:"软件工程")+"　·　"+stamp(s.at);
    $("focus").textContent=code?c.symbols(code.snippet.split("\n"))[0]?.name||s.path.split("/").pop():s.path;
    $("target").textContent=c.angles[s.angle]+"　·　"+(activeJob?label(activeJob):s.job?"岗位原文已变化，继续时只用源码。":"根据所选片段模拟追问");
    $("jobDetail").hidden=!activeJob;
    $("jobQuote").textContent=activeJob?quote(activeJob):"";
    $("location").textContent=(s.related?"A　":"")+where(s);
    $("myClaim").hidden=!s.claim;$("claimText").textContent=s.claim;
    $("inspectOther").hidden=!code?.related;
    note("secondLocation",s.related?"B　"+where(s.related):"");
    $("evidence").hidden=true;$("evidence").replaceChildren();$("inspect").textContent="查看代码";
    $("unbound").hidden=!!code;
    $("currentLevel").value=s.level;$("confirmed").checked=s.confirmed;
    for(const k in c.caps)$(k).value=s[k];
    $("scratch").open=!!(s.thought||s.did);
    $("reviewForm").open=!!(s.cause||s.proof||s.fix);
    for(const id of ["myClaim","pins","originalDetail","jobDetail"])$(id).open=false;
    $("labMode").replaceChildren();
    turns();busy(false);issue("");window.scrollTo(0,0);
  }
  async function choose(input){
    if(!input.files.length||working)return;
    const total=input.files.length;
    busy(true);issue("");
    try{
      const rows=await c.read(input.files);
      if(!rows.length)throw Error("没有可用的 UTF-8 源码。请选择较小的项目或单个非敏感文件。");
      if(relink){
        const match=await matchCode(session,rows);
        if(!match)throw Error("代码片段或相对路径已变，原记录保持不变。请选择原目录或开始新面试。");
        showSession(session,match);
      }else loadFiles(rows,total);
    }catch(err){issue(err.message);}
    finally{input.value="";busy(false);}
  }
  async function matchCode(s,options){
    for(const f of options.filter(r=>r.path===s.path)){
      const part=c.excerpt(f,s.start,s.end-s.start+1);
      if(!part||await c.fingerprint(part)!==s.digest)continue;
      if(s.related){
        part.related=await matchCode(s.related,options);
        if(!part.related)return null;
      }
      return part;
    }
    return null;
  }
  async function ask(mode){
    if(working||!session||!code)return;
    if(mode==="transfer"&&(session.draft.trim()||session.did.trim()||session.thought.trim())){
      issue("还有未提交的文字。请先点「先留原话」，再切换题目。");$("draft").focus();return;
    }
    busy(true);issue("");
    note("status","本机模型正在阅读代码与回答…");
    try{
      const control=isLab()&&c.control(session,code,mode);
      const item=control||await api("/turn",c.request(session,code,activeJob,mode));
      if(mode==="transfer"){
        $("evidence").hidden=true;$("inspect").textContent="查看代码";$("lab").hidden=true;
      }
      c.record(session,control?control.kind:mode,item.text,item.line);
      save();turns();
      $("dialogue").scrollIntoView({block:"nearest"});
    }catch(err){issue(err.message);}
    finally{note("status");busy(false);}
  }
  async function begin(){
    if(working||!chosen)return;
    busy(true);
    try{
      const digest=await c.fingerprint(chosen);
      const s=c.begin(chosen,digest,Number($("level").value),data.jobs[$("role").value]);
      s.angle=$("angle").value;s.claim=$("claim").value;
      if(chosen.related){
        const {path,start,end}=chosen.related;
        s.related={path,start,end,digest:await c.fingerprint(chosen.related)};
      }
      book.sessions.unshift(s);showSession(s,chosen);save();
      await ask(s.level===1?"teach":"open");
    }catch(err){issue(err.message);busy(false);}
  }
  function keep(){
    if(working||!session.draft.trim())return false;
    c.record(session,"student",session.draft);
    for(const k of ["draft","thought","did"])$(k).value="";
    $("scratch").open=false;issue("");
    save();turns();busy(false);return true;
  }
  function send(){
    if(working||!code)return;
    if(!session.draft.trim()){
      const last=session.turns.at(-1);
      if(!last)return ask(session.level===1?"teach":"open");
      if(last.kind==="student")return ask("follow");
      if(last.kind==="teach")return ask("open");
      $("draft").focus();return;
    }
    if(keep())return ask("follow");
  }
  async function runLab(){
    const mode=$("labMode").value;
    if(working||!experiments().some(([id])=>id===mode))return;
    const pick=mode==="sync"?$("prediction"):$(mode+"Guess");
    const quality=mode==="sync"?$("quality"):$(mode);
    if(!pick.value){pick.focus();return;}
    busy(true);issue("");
    try{
      const result=await api("/lab",{[mode==="sync"?"quality":mode]:quality.value});
      let context,outcome,fact,why;
      if(mode==="sync"){
        const {after}=result;
        const states={live:"保留上次可见状态",missing:"记录首次未见",withdrawn:"标记下架"};
        context="列表原有 10 条，今天声明 9 条且目标未列出。";
        outcome=after.state;fact=states[outcome];
        why="详情请求 "+after.detailReads+" 次 · 本批次"+(after.committed?"已提交":"未提交")+" · 目标事件 "+(after.events.join("、")||"无");
      }else if(mode==="batch"){
        context="SQLite 内存表，预期 3 条。";
        outcome=String(result.ids.length);fact=outcome+" 行";
        why="事务中插入成功 "+result.written+" 次 · "+
          ({none:"无异常，已提交",constraint:"违反主键约束，已回滚",incomplete:"数量检查失败，已回滚"})[result.error]+
          " · 最终编号 "+(result.ids.join("、")||"无");
      }else{
        context="Python 缓存示例，源数据从 blue 改为 green。";
        outcome=result.after;fact=result.after;
        why="首次读取 "+result.before+" · 两次读取合计加载 "+result.loads+" 次";
      }
      const details=context+quality.selectedOptions[0].textContent+"。\n我的预测　"+pick.selectedOptions[0].textContent+
        "\n实测　"+fact+"（"+(pick.value===outcome?"相符":"与预测不同")+"）\n"+why;
      c.record(session,"lab",details);save();turns();pick.value="";
      $("dialogue").scrollIntoView({block:"nearest"});
    }catch(err){issue(err.message);}
    finally{busy(false);}
  }
  async function resume(s){
    $("journal").close();busy(true);
    try{showSession(s,await matchCode(s,[...files,...data.files]));save();}
    catch(err){issue(err.message);busy(false);}
  }
  function list(){
    readPrevious();
    const box=$("books");box.replaceChildren();
    $("import").disabled=journal.blocked||book.sessions.length>0;$("export").disabled=!book.sessions.length;
    if(!book.sessions.length)box.append(node("p","还没有面试记录。","fine"));
    for(const s of book.sessions){
      const item=node("section","","record");
      const first=s.turns.find(t=>t.kind==="student");
      item.append(node("strong",where(s)),node("p",stamp(s.at)+" · "+
        (s.confirmed||s.findings.length?"已确认 "+(s.findings.length+Number(s.confirmed))+" 条错因":"待自行核对"),"fine"));
      if(first)item.append(node("p","首答　"+first.text));
      if(s.cause)item.append(node("p","假设　"+s.cause));
      if(s.proof)item.append(node("p","依据　"+s.proof));
      if(s.fix)item.append(node("p","修正　"+s.fix));
      for(const f of s.findings)item.append(finding(s,f));
      const link=node("button","查看与继续");link.onclick=()=>resume(s);
      item.append(link);box.append(item);
    }
    if(!$("journal").open)$("journal").showModal();
  }
  function pick(id,bind=false){relink=bind;$(id).click();}
  function wire(){
    for(const [k,v] of Object.entries(c.angles))opt($("angle"),k,v);
    for(const id of ["level","currentLevel"]){
      c.levels.forEach((item,i)=>{if(i)opt($(id),i,i+"　"+item);});
      $(id).value=3;
    }
    $("level").onchange=changeLevel;changeLevel();
    $("source").onchange=selectFile;
    $("related").onchange=pickPair;
    $("symbol").onchange=()=>{if($("symbol").value)$("from").value=$("symbol").value;preview();};
    $("from").oninput=()=>{$("symbol").value="";preview();};
    $("span").oninput=preview;
    $("role").onchange=changeJob;
    $("begin").onclick=begin;
    $("demo").onclick=()=>{issue("");loadFiles(data.files);};
    $("filePick").onclick=()=>pick("files");$("folderPick").onclick=()=>pick("folders");
    $("bind").onclick=()=>pick("files",true);$("bindFolder").onclick=()=>pick("folders",true);
    for(const id of ["files","folders"])$(id).onchange=()=>choose($(id));
    $("send").onclick=send;$("keep").onclick=keep;
    $("draft").onkeydown=e=>{
      if(e.key==="Enter"&&!e.isComposing&&(e.ctrlKey||e.metaKey)){e.preventDefault();send();}
    };
    for(const k in c.caps)$(k).oninput=()=>{
      session[k]=$(k).value;
      if(["cause","proof","fix"].includes(k)){
        session.confirmed=$("confirmed").checked=false;$("pin").disabled=true;
      }
      if(k==="draft")sendLabel();
      save();
    };
    $("confirmed").onchange=()=>{
      if($("confirmed").checked&&!c.complete(session)){
        $("confirmed").checked=false;issue("请选择一次回答，写下假设、证据和修正再确认。");return;
      }
      issue("");session.confirmed=$("confirmed").checked;$("pin").disabled=!session.confirmed;save();
    };
    $("original").onchange=()=>{
      session.selected=Number($("original").value);
      session.confirmed=$("confirmed").checked=false;review();save();
    };
    $("pin").onclick=()=>{
      try{
        c.pin(session);
        $("confirmed").checked=false;
        for(const k of ["cause","fix","proof"])$(k).value="";
        issue("");review();$("pins").open=true;save();
      }catch(err){issue(err.message);}
    };
    $("currentLevel").onchange=()=>{
      session.level=Number($("currentLevel").value);save();
      if(session.level===1)ask("teach");
    };
    for(const button of modes)button.onclick=()=>ask(button.dataset.mode);
    $("try").onclick=()=>{
      if(!experiments().length)return ask("experiment");
      $("lab").hidden=!$("lab").hidden;
      if(!$("lab").hidden)$("lab").scrollIntoView({block:"nearest"});
    };
    $("labMode").onchange=chooseLab;
    $("run").onclick=runLab;
    $("inspectOther").onclick=()=>inspect(0,true);
    $("inspect").onclick=()=>{
      if(!$("evidence").hidden&&$("evidence").dataset.source==="B"){
        inspect();return;
      }
      if(!$("evidence").hidden){$("evidence").hidden=true;$("inspect").textContent="查看代码";return;}
      inspect();
    };
    $("history").onclick=list;$("close").onclick=()=>$("journal").close();
    $("new").onclick=$("finish").onclick=()=>{
      if(!save())return;
      issue("");$("claim").value="";setup();save();
    };
    $("export").onclick=()=>{
      const a=node("a"),url=URL.createObjectURL(new Blob([JSON.stringify(book)],{type:"application/json"}));
      a.href=url;a.download="CareerForge-coach-"+Date.now()+".backup.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
    };
    $("import").onclick=()=>$("restore").click();
    $("restore").onchange=async()=>{
      const file=$("restore").files[0];if(!file||book.sessions.length||journal.blocked)return;
      try{
        if(file.size>12000000)throw Error();
        const saved=c.restore(await file.text());
        if(book.sessions.length)throw Error();
        book.sessions=saved.sessions;book.current=0;
        if(save())list();else $("journal").close();
      }catch{$("journal").close();issue("没有导入，文件过大或格式不匹配。");}
      $("restore").value="";
    };
  }
  async function init(){
    wire();
    data=await api("/start",{});
    $("model").textContent=data.ready?"本机模型 · "+data.model:"模型未安装";
    $("version").textContent="CareerForge "+data.version+"　·　127.0.0.1";
    $("saved").textContent="面试记录仅保存在当前浏览器";
    if(journal.blocked)note("warning","本机记录受到限制或无法读取。不会覆盖原记录，请及时导出。");
    loadFiles(data.files);
    opt($("role"),"","仅练项目，不关联岗位");
    data.jobs.forEach((j,i)=>opt($("role"),i,label(j)));
    const linked=linkJob();
    window.addEventListener("hashchange",()=>{if(!working&&!session)linkJob();});
    const s=book.sessions.find(r=>r.at===book.current);
    if(s&&!linked)showSession(s,await matchCode(s,data.files));
    else setup();
    if(data.problem)issue("未找到可核对的岗位职责，可以继续练项目。");
    if(!data.ready)issue("缺少本地模型。Windows x64 可在项目目录运行 python -m forge.coach_setup --install，完成后刷新。已有面试仍可查看和导出。");
  }
  init().catch(err=>issue(err.message));
})();
