"use strict";
// The old notebook remains reachable under Data & backup on its original
// file:// origin. Nothing in the job browser reads it, including the export.
function legacyPracticeLauncher({$,el,btn,download,today,date,index,syncs,drops,compare}){
  let launch;
  function directions(job){
    return job?ProjectInterview.directions(job,syncs[job.board],drops?.[job.board]):[];
  }
  function practiceFor(key){
    const job=index.get(key),rows=directions(job);
    return rows.length?{job,rows,day:date(job.last),example:compare(job).entries[0]}:null;
  }
  function open(key,area){
    if(!launch)launch=practicePanel({$,el,btn,download,today,practiceFor});
    if($("backup").open)$("close").click();
    launch(key,area);
  }
  $("diveOpen").onclick=()=>open();
  return (key,filter)=>{
    const box=$("legacyOffer"),job=index.get(key),rows=directions(job);
    box.replaceChildren();
    if(!rows.length)return;
    const area=filter&&Forge.selectedArea(job,filter)?.area;
    const strip=el("div","practiceOffer");
    const pick=btn("按岗位练项目","",()=>open(key,area));
    pick.setAttribute("aria-haspopup","dialog");
    pick.setAttribute("aria-controls","dive");
    strip.append(el("span","",job.company+" · "+job.title+" · "+
      (rows.every(r=>r.kind==="option")?"可选团队":"职责原文")+" · 模拟追问"),pick);
    box.append(strip);
  };
}

function practicePanel({$,el,btn,download,today,practiceFor}){
  const {sets,change,recovery}=/*CASES*/{},d=DiveLab,panel=$("dive"),body=$("diveBody");
  const at=stamp=>new Date(stamp).toLocaleString("zh-CN",{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",year:"numeric"});
  const note=text=>el("p","labNote",text);
  const group=(...nodes)=>{const line=el("div","labActions");line.append(...nodes);return line;};
  const cap=text=>el("div","labCap",text);
  const head=text=>el("h3","labTitle",text);
  const keyName=(s,i)=>d.names[s[i]]||"未选择";
  const values=items=>items.length?items.join("  /  "):"字段缺失";
  const caseNo=i=>"ABC"[i];
  const runName={original:"原字段",masked:"隐藏类型",changed:"替换类型"};
  const sync=syncPractice({el,btn,note,save,paint,recovery});
  let track="screen";
  let pending=null;
  const prompts=ProjectInterview.prompts;
  let session,book,page="learn",aid="",intro=false,completed=null;
  function alert(text=""){
    $("diveAlert").hidden=!text;
    $("diveAlert").textContent=text;
  }
  function status(){
    const saved=$("diveSaved");
    saved.textContent=session.warning||(!book.active&&!book.history.length?
      "仅存当前浏览器，不上传":"已存当前浏览器 · 单独备份");
    saved.className=session.warning?"labWarn":"";
    $("diveExport").disabled=!book.history.length&&!book.active;
  }
  function save(){session.save();status();}
  function jump(node){
    if(node?.scrollIntoView)node.scrollIntoView({block:"nearest"});
  }
  function begin(level,id){
    try{
      const s=d.start(book,sets,level,id||d.route(book,level,track,sets));
      if(pending&&!id&&prompts[pending.focus].track===d.topic(s.id)){
        s.interview={key:pending.key,focus:pending.focus,answer:"",locked:false,reply:""};
      }
      pending=null;
      track=d.topic(s.id);
      page="learn";completed=null;intro=level<=2;
      aid=level<=2?s.helps[0].type:"";
      save();paint();
    }catch{alert("本次题目暂不可用，请回到练习查看复测时间。");}
  }
  function retest(node){
    const due=d.dueAt(book,track);
    if(!due)return;
    const box=el("div","labDue");
    if(Date.now()>=due&&!book.active){
      box.append(el("strong","","已间隔至少 24 小时"),note("先独立重做，再决定是否查看帮助。"),
        btn("开始间隔复测","primary",()=>begin(3,d.reviewCase(book,sets,track))));
    }else{
      box.append(el("strong","","下次间隔复测"),note(at(due)+" 起可在这里练习。不会自动启动或发通知。"));
    }
    node.append(box);
  }
  function topicTabs(){
    const menu=el("div","labTopics");
    menu.setAttribute("role","group");menu.setAttribute("aria-label","练习主题");
    for(const [id,label] of [["screen","01　同名岗位漏报"],["sync","02　同步可靠性"]]){
      const pick=btn(label,"",()=>{track=id;completed=null;paint();$("topic"+id)?.focus?.();});
      pick.setAttribute("aria-pressed",String(id===track));
      pick.id="topic"+id;
      menu.append(pick);
    }
    body.append(menu);
  }
  function jobContext(current){
    const {job,rows,day,example}=current,focus=pending.focus;
    const row=rows.find(r=>r.area===focus),prompt=prompts[focus];
    const box=el("section","jobPractice");
    box.append(cap("岗位项目深挖　/　模拟面试"),head(job.company+" · "+job.title));
    const tabs=group();
    for(const entry of rows){
      const id=entry.area;
      const pick=btn(prompts[id].label+(entry.kind==="option"?"（可选）":""),"",()=>{
        pending.focus=id;track=prompts[id].track;paint();$("practice-"+id)?.focus?.();
      });
      pick.id="practice-"+id;pick.setAttribute("aria-pressed",String(id===focus));tabs.append(pick);
    }
    box.append(tabs,note(job.source+" · "+day+" · "+(row.kind==="option"?"可选团队，实际分工待确认":"工作内容原文")));
    if(row.lead)box.append(note(row.lead));
    box.append(el("blockquote","",row.quote),el("h4","",prompt.ask),el("p","",prompt.goal));
    if(example){
      const own=el("details","labMemory");
      own.append(el("summary","","可参考的个人经历 · "+example.matched.join("、")),
        el("strong","",example.title),el("p","",example.quote),
        note("这些技术同时出现在岗位和个人记录中。请自己确认项目是否适合回答这道题。"));
      box.append(own);
    }
    box.append(note("以下问题是旧版练习中的模拟题。"+prompt.bridge),
      note("选起点后，练习备份会包含岗位编号、方向和你写的内容。不会自动复制简历或经历。"),
      btn("切回普通练习","quiet",()=>{pending=null;paint();}));
    body.append(box);
  }
  function home(){
    if(pending)jobContext(practiceFor(pending.key));
    else topicTabs();
    const hero=el("div","labHero");
    if(track==="sync")hero.append(cap("JOBSEEKER　/　02　 ·　PROJECT DEEP DIVE"),head("官网少了一个岗位，什么时候能判定下架？"),
      el("p","","从接入 SmartRecruiters 时的故障测试出发。用模拟响应和真实的数据库写入逻辑，比较详情读取失败、重复检查与跨日未见。"));
    else hero.append(cap("JOBSEEKER　/　01　 ·　PROJECT DEEP DIVE"),head("同名职位，为什么会漏掉？"),
      el("p","","纽约有三条同名的 Software Engineer，筛选器最初把它们全排除了。用这个真实案例，试着解释代码、设计反例和验证修复。"));
    body.append(hero);
    const section=el("section","labStart");
    section.append(el("h3","","你现在能把这个问题讲到哪一步？"),
      note("选择后直接开始。中途可以随时补基础、要提示或看答案。"));
    const paths=["","看完整例子，再合上复述","给一个小例子，剩下的自己试","先保留原始推理，独立排查",
      track==="sync"?"先处理岗位数量骤降的边界条件":"先处理证据矛盾的边界条件",
      track==="sync"?"换到课程、库存或配送站目录，独立推演":"换一份招聘数据，独立推演"];
    const list=el("div","labLevels");
    for(const n of [5,4,3,2,1]){
      const pick=btn("","labLevel",()=>begin(n));
      pick.append(el("span","labLevelNum",String(n)),el("strong","",d.levels[n]),
        el("span","labPath",paths[n]),el("span","labArrow","→"));
      list.append(pick);
    }
    section.append(list);body.append(section);
    if(!pending)retest(body);
  }
  function teaching(target,type){
    if(track==="sync")return sync.teach(target,type);
    if(type==="foundation"){
      target.append(el("h4","","先记住三个概念"),
        el("p","","岗位编号用来区分职位。标题说的是工作内容。招聘类型有时会单独写实习、应届或有经验。"),
        el("div","labSample","例子　Seattle · Backend Engineer · Employment Type = Summer Internship"),
        el("p","","这条记录位于美国，工作方向符合，招聘类型写明暑期实习，所以归到实习。隐藏类型后，单看 Backend Engineer，就没有足够的初级证据，先不收录。"),
        el("p","","先确认岗位和地点，再看标题与招聘类型。信息冲突时留待复核。"));
    }else{
      target.append(el("h4","","先看一个例子"),
        el("p","","Seattle 的 Python Developer 只说明方向。如果该岗位的 Employment Type 写了 Intern，就多出一条直接的实习证据。"),
        note("如果一个字段只写全职，它还缺少哪条信息？"));
    }
  }
  function textarea(label,placeholder,record,field,id,edited){
    const wrap=el("label","labInput"),area=el("textarea");
    area.id=id;area.rows=2;area.maxLength=d.maxText;area.placeholder=placeholder;
    area.value=record[field];area.autocomplete="off";area.spellcheck=false;
    area.oninput=()=>{record[field]=area.value;edited?.();alert();save();};
    wrap.append(el("span","",label),area);
    return wrap;
  }
  function record(s,group,i){
    const row=group.rows[i],box=el("div","labRow");
    const info=el("div","labRole");
    info.append(el("strong","",caseNo(i)+"　"+row.title),
      el("small","",(group.provider==="sync"?"起点　":"#"+row.id+"　·　")+row.location));
    const signal=el("div","labField");
    signal.append(el("small","",group.field),el("code","",values(row.values)));
    const choice=el("select");
    choice.setAttribute("aria-label",caseNo(i)+" 的判断");choice.id="divePick"+i;
    for(const type of ["",...d.options(s.id)]){
      const option=el("option","",d.names[type]||"选择判断");
      option.value=type;choice.append(option);
    }
    choice.value=s.draft.answers[i];
    choice.onchange=()=>{s.draft.answers[i]=choice.value;alert();save();};
    box.append(info,signal,choice);
    return box;
  }
  function observations(s,g,target){
    if(g.provider==="sync")return sync.observations(s,g,target);
    const baseline=d.experiment(g,"masked"),normal=d.experiment(g,"original");
    const changed=s.runs.some(r=>r.mode==="changed")?d.experiment(g,"changed"):null;
    const all=[...baseline,...normal,...(changed||[])];
    const ok=all.every(x=>x.result===x.reference);
    target.append(el("h4","","对照实验 · 每次只改招聘类型"),
      note("岗位编号、标题和地点保持不变。浏览器运行简化规则，逐行对照构建页面时 Python 筛选器的输出。"));
    for(const [i,row] of g.rows.entries()){
      const line=el("div","labRun");
      line.append(el("strong","",caseNo(i)+"　"+row.title),el("span","","隐藏类型　"+d.names[baseline[i].result]),
        el("span","labObserved","原字段　"+d.names[normal[i].result]));
      if(changed)line.append(el("small","labChanged","替换为 "+values(changed[i].values)+"　→　"+d.names[changed[i].result]));
      target.append(line);
    }
    target.append(el("p",ok?"labVerified":"labWarn",ok?
      "已运行 "+all.length+" 组输入，浏览器输出与 Python 参考值逐项一致。":"两种实现出现差异，以 Python 参考值为准。"));
    if(!ok)for(const row of all.filter(x=>x.reference!==x.result))
      target.append(note("#"+row.id+"　Python 结果为"+d.names[row.reference]));
    if(!changed)target.append(btn("替换类型再跑一次","",()=>{d.run(s,g,"changed");save();paint("diveHelp");}));
    const code=el("details","labCode");
    code.append(el("summary","","看运行代码与本机复现方法"),note("在项目根目录运行下面的命令。会调用正式适配和筛选函数，使用固定样本，不联网、不写岗位库。"),
      el("pre","",".\\Python.cmd -B -m forge.lab --case "+s.id),
      note("下方是页面刚运行的 JavaScript。它只覆盖本题的受控输入。完整路径见 forge/feeds.py、forge/catalog.py 和 forge/levels.py。"),
      el("pre","",d.predict.toString()));
    target.append(code);
  }
  function guidance(s,g){
    const wrap=el("section","labAssist");
    const tools=el("div","labActions");
    for(const type of ["hint","counter","experiment","answer","foundation"]){
      const show=btn(d.assistance[type],"",()=>{
        if(aid===type){aid="";paint("diveTools");return;}
        if(type==="experiment"){
          d.run(s,g,"masked");d.run(s,g,"original");
        }else d.help(s,type);
        aid=type;save();paint("diveHelp");
      });
      show.setAttribute("aria-pressed",String(type===aid));
      tools.append(show);
    }
    tools.id="diveTools";wrap.append(tools);
    if(!s.attempts.length)wrap.append(note(s.helps.length?
      "已用帮助 · "+s.helps.map(h=>d.assistance[h.type]).join("、")+"。本次会标记为有帮助的首答。":
      "可以先独立研究。提交前使用帮助，会保留此刻的草稿并单独标记。"));
    if(aid){
      const area=el("div","labHelp");area.id="diveHelp";
      if(aid==="foundation"||aid==="example")teaching(area,aid);
      else if(aid==="experiment")observations(s,g,area);
      else if(aid==="answer"){
        area.append(el("h4","","对照答案"));
        for(const [i,r] of g.rows.entries()){
          const line=el("p","");
          line.append(el("strong","",caseNo(i)+"　"+d.names[r.reference.original]+"　"),el("span","",r.why));
          area.append(line);
        }
        area.append(note(g.takeaway));
      }else area.append(el("h4","",aid==="counter"?"换个条件想一想":"先回答这一个问题"),el("p","",d.prompt(s,g,aid)));
      area.append(btn("收起，继续自己想","quiet",()=>{aid="";paint("diveQuestions");}));
      wrap.append(area);
    }
    return wrap;
  }
  function trace(target,s){
    const g=sets[s.id];
    const block=(title,text)=>{
      if(!text.trim())return;
      const textBox=el("div","labQuote");
      textBox.append(el("strong","",title),el("p","",text));target.append(textBox);
    };
    target.append(note(g.source+"　·　自评「"+d.levels[s.level]+"」"));
    const first=s.attempts[0];
    if(first){
      target.append(el("h4","","第一次判断"));
      for(const [i,r] of g.rows.entries()){
        const row=el("p","labAttempt");
        row.append(el("strong","",caseNo(i)+"　"+r.title+"　·　"+values(r.values)),
          el("span",first.answers[i]===s.expected[i]?"":"labMiss",keyName(first.answers,i)+
            (first.answers[i]===s.expected[i]?" ✓":" → "+d.names[s.expected[i]])));
        target.append(row);
      }
    }
    for(const [i,attempt] of s.attempts.entries()){
      const names=attempt.answers.map(x=>d.names[x]).join(" / ");
      block((i?"第 "+(i+1)+" 次判断 · "+names:"首答原话")+"　·　"+at(attempt.at),attempt.reason);
      block("当时的尝试",attempt.actions);
    }
    if(!first||JSON.stringify(s.draft.answers)!==JSON.stringify(s.attempts.at(-1).answers)||
       s.draft.reason!==s.attempts.at(-1).reason||s.draft.actions!==s.attempts.at(-1).actions){
      block("未提交的判断　"+s.draft.answers.map(x=>d.names[x]||"未选").join(" / "),s.draft.reason);
      block("还在研究的尝试",s.draft.actions);
    }
    if(s.helps.length){
      target.append(el("h4","","用过的帮助"));
      for(const h of s.helps){
        const when=h.before?"第 "+h.before+" 次提交后":"首答前";
        const values=h.draft.answers.map(x=>d.names[x]||"未选").join(" / ");
        const section=el("details","labMemory");
        section.append(el("summary","",when+" · "+d.assistance[h.type]+"　"+at(h.at)),
          note("当时的选择　"+values),el("p","",h.draft.reason||"当时还没写下判断依据。"));
        if(h.draft.actions)section.append(el("p","",h.draft.actions));
        target.append(section);
      }
    }
    if(s.runs.length){
      target.append(el("h4","","实验记录"));
      for(const run of s.runs){
        target.append(note((g.provider==="sync"?sync.runName:runName)[run.mode]+"　"+run.rows.map((r,i)=>caseNo(i)+" "+d.names[r.result]).join("　")+
          "　·　"+(run.rows.every(r=>r.result===r.reference)?"与 Python 一致":"出现差异")));
      }
    }
    if(s.probe.at){
      block("工程追问 · "+d.probeOptions(s.id)[s.probe.guess],s.probe.why);
      target.append(note("实验记录　"+(g.provider==="sync"?sync.probeResult():probeResult())));
    }
    block("证据和尝试",s.evidence);block("我的解释",s.correction);
    if(s.interview){
      const i=s.interview,p=prompts[i.focus];
      target.append(el("h4","","岗位模拟 · "+p.label),note(interviewLabel(i)),el("p","",p.ask));
      block(i.locked?"看追问前的原话":"我的回答草稿",i.answer);
      if(i.locked){
        if(!i.answer.trim())target.append(note("未写首答，直接查看了追问。"));
        target.append(el("p","",p.follow));block("追问后的解释",i.reply);
        target.append(practiceProof(s,p));
      }
    }
  }
  function interviewLabel(i){
    const latest=practiceFor(i.key);
    return latest?.rows.some(row=>row.area===i.focus)?
      "当前岗位 · "+latest.job.company+" · "+latest.job.title+" · "+i.key:
      "原岗位或职责已无法核实 · "+i.key+" · 保留原模拟题";
  }
  function practiceProof(s,p){
    const source=sets[s.id],box=el("details","labMemory practiceProof");
    const syncCase=source.provider==="sync";
    const delta=source.rows.filter(r=>r.reference.original!==r.reference.masked).length;
    box.append(el("summary","","对照本题实验，看看结论能说到哪一步"),
      note("构建时的 Python 对照 · "+(syncCase?"每行改变一个输入":"每行隐藏招聘类型")+"，"+delta+" / "+source.rows.length+" 条结果发生变化。"));
    source.rows.forEach((row,n)=>{
      const pair=row.reference;
      let action="隐藏 "+source.field;
      if(syncCase){
        const {original:a,masked:b}=row.inputs;
        action=Object.keys(a).filter(k=>a[k]!==b[k]).map(k=>k+" "+a[k]+" → "+b[k]).join("、");
      }
      box.append(note(caseNo(n)+"　"+action+"　·　"+d.names[pair.original]+" → "+d.names[pair.masked]));
    });
    box.append(el("p","",p.limit),note("在完整项目根目录可离线复现本题。上面的延伸测试需要另行设计。"),
      el("pre","",".\\Python.cmd -B -m forge."+(syncCase?"sync_lab":"lab")+" --case "+s.id));
    return box;
  }
  function interviewAnswer(s,correct){
    const i=s.interview;
    const p=prompts[i.focus],box=el("section","jobPractice");
    box.id="interviewAnswer";
    box.append(cap("岗位模拟　/　"+p.label),note(interviewLabel(i)),el("h4","",p.ask),el("p","",p.goal),
      note("先试着讲 60 秒。只记真实经历和实验结果。文字不计入判断成绩。"));
    if(!correct&&!i.locked&&!i.answer){
      box.append(note("先完成三条判断，随后可以记录岗位回答和追问。"));
    }else if(i.locked){
      box.append(el("strong","","看追问前的原话"),el("p","answerCopy",i.answer.trim()?i.answer:"未填写，直接查看了追问。"),
        el("h4","","换一个条件"),el("p","",p.follow),note(p.check),
        textarea("追问后的解释（可选）","哪项原假设会失效？怎样用证据修正？",i,"reply","interviewReply"),
        practiceProof(s,p));
    }else{
      const ask=btn(i.answer.trim()?"保留原话，查看追问":"暂时不会，先看追问","",()=>{
        i.locked=true;save();paint("interviewAnswer");$("interviewReply")?.focus?.();
      });
      ask.id="interviewAsk";
      const field=textarea("我的项目回答（可选）","我的实现、当时的取舍、一次失败和验证方式。",i,"answer","interviewFirst",
        ()=>{ask.textContent=i.answer.trim()?"保留原话，查看追问":"暂时不会，先看追问";});
      box.append(field,ask);
    }
    return box;
  }
  function probeResult(){
    const a=change.before,b=change.after;
    return "库中行数 "+a.count+" → "+b.count+"，原编号从"+d.names[a.kind]+"变为"+d.names[b.kind]+
      "。事件 "+b.events.join("、")+"。首次发现时间"+(change.sameFirst?"不变":"已变")+
      "，内容摘要"+(change.sameDigest?"不变":"已变")+"，可能重复的关联数 "+a.related+" → "+b.related+"。";
  }
  function followUp(s){
    const box=el("details","labProbe");box.id="diveProbe";
    const reliability=d.topic(s.id)==="sync",options=d.probeOptions(s.id);
    if(reliability)sync.probeQuestion(box);
    else box.append(el("summary","","工程追问 · 只有招聘类型变了，系统能发现吗？"),
      note("模拟下一次同步。Jane Street 原先保留两条同名纽约岗位。将 #8599644002 从暑期实习改成应届全职，其他字段都不变。你预期数据库会发生什么？"));
    if(!s.probe.at){
      const which=el("select");which.id="diveGuess";which.setAttribute("aria-label","数据库变化预测");
      for(const [value,label] of Object.entries({"":"选择变化",...options})){
        const option=el("option","",label);option.value=value;which.append(option);
      }
      which.value=s.probe.guess;
      which.onchange=()=>{s.probe.guess=which.value;alert();save();};
      box.append(which,textarea("我为什么这么预测",reliability?"哪一步决定整批可以提交？重试怎样识别同一岗位？":
          "尝试解释招聘板编号、内容摘要和去重的关系。",s.probe,"why","diveProbeWhy"),
        btn("对照数据库实测结果","",()=>{
          const problem=d.predictChange(s);
          if(problem){alert(problem);return;}
          save();paint("diveProbe");$("diveProbe").open=true;jump($("diveProbe"));
        }));
    }else{
      if(reliability){sync.probeFeedback(box,s);return box;}
      const actual=change.after.events.includes("updated")&&change.before.count===change.after.count&&change.sameFirst;
      box.append(el("p","","你的预测　"+d.predictions[s.probe.guess]),el("p","labOriginal",s.probe.why),
        el("strong","",s.probe.guess==="update"&&actual?"预测与本次运行一致":"再对照一下存储逻辑"),
        el("p","",probeResult()),
        note("招聘板和职位编号组成存储键。旧内容摘要没有覆盖这个字段，单看摘要会漏掉更新。同步时还要比较招聘类型。两条记录现在类型相同，系统可以提醒可能重复，但不会自动合并。"),
        note("以上为构建时在内存数据库运行两次同步的结果。第二次是假设变化。可在项目目录复现，不会改动工作库。"),
        el("pre","",".\\Python.cmd -B -m forge.lab --reconcile"));
      box.open=true;
    }
    return box;
  }
  function inputs(g){
    if(g.provider==="sync")return sync.inputs(g);
    const box=el("details","labMemory");
    box.append(el("summary","","自行研究 · 查看最小输入与代码位置"),
      note("以下是用于复现的字段节选。分别看 forge/feeds.py 的 adapt、forge/catalog.py 的 extract 和 forge/levels.py 的 resolve。"));
    for(const row of g.rows){
      const fields=g.provider==="gh"?{metadata:row.values.map(value=>({name:g.field,value_type:"single_select",value}))}:
        g.provider==="lv"?{categories:{location:row.location,commitment:row.values[0]}}:{employmentType:row.values[0]};
      const source=g.provider==="lv"?{text:row.title,...fields}:
        {title:row.title,location:g.provider==="gh"?{name:row.location}:row.location,...fields};
      box.append(el("pre","","#"+row.id+"\n"+JSON.stringify(source,null,2)));
    }
    return box;
  }
  function solve(){
    const s=book.active,g=sets[s.id];
    const first=s.attempts[0],last=s.attempts.at(-1),turns=s.attempts.length;
    const section=el("div","labQuestion");
    section.append(cap(g.platform+"　/　"+d.levels[s.level]),head(g.name),note(g.source));
    if(s.interview)section.append(note("关联追问 · "+prompts[s.interview.focus].label+"。完成判断后可用自己的项目回答。"));
    body.append(section);
    if(intro){
      const basics=el("div","labHelp labBasics");
      teaching(basics,s.level===1?"foundation":"example");
      basics.append(btn(s.level===1?"合上讲解，试着复述":"换一组数据自己试","primary",()=>{intro=false;aid="";paint();}));
      body.append(basics);
      return;
    }
    section.append(el("p","",g.task),inputs(g));
    const rows=el("div","labRows");rows.id="diveQuestions";
    for(let i=0;i<g.rows.length;i++)rows.append(record(s,g,i));
    body.append(rows);
    if(first){
      const info=el("div","labFirst");
      info.id="diveFirst";
      const result=d.score(s,turns-1);
      info.append(el("strong","",result===3?(track==="sync"?"三轮预测都与数据库事件一致。":"三条分类都与筛选器一致。"):"第 "+turns+" 次核对，"+(3-result)+" 条判断不同。"),
        note(result===3?"现在请用具体证据解释为什么。系统只核对分类。":
          "先自己查一下。可以在下面改判断，或按需调用提示和反例。"));
      const locked=el("details","labMemory");
      locked.append(el("summary","","首答已保留　·　"+(d.independent(s)?"独立":"用过帮助")+"　·　"+d.score(s)+" / 3 相符"),
        note(first.answers.map(a=>d.names[a]).join(" / ")),el("p","",first.reason));
      if(first.actions)locked.append(el("p","",first.actions));
      info.append(locked);body.append(info);
    }
    const form=el("div","labForm");
    form.append(textarea(first?"更新判断依据（修改时填写）":"我是怎么想的",
      track==="sync"?"哪些观察能作为证据？上一次状态如何影响这次写入？":"我先看了哪个字段？为什么据此保留或排除？",s.draft,"reason","diveReason"),
      textarea("我做过的尝试（可选）",track==="sync"?"例如画出事件时间线，或阅读同步函数。":"例如对照两个编号，或者检查了筛选函数。",s.draft,"actions","diveActions"));
    body.append(form);
    const check=btn(first?"再次核对":"保存首答并核对","primary",()=>{
      const result=d.check(s);
      if(result){alert(result);return;}
      aid="";save();paint("diveFirst");
    });
    check.id="diveCheck";
    const park=btn("存为待复习","quiet",()=>{
      d.finish(book,Date.now(),true);save();page="history";completed=null;paint();
    });
    const ctrl=group(check,park);
    const answer=last&&d.score(s,turns-1)===3;
    if(answer)ctrl.append(btn("写下复盘","",()=>{$("diveEvidence").focus();}));
    body.append(ctrl,guidance(s,g));
    if(answer||s.probe.at)body.append(followUp(s));
    if(first){
      const reflection=el("section","labReflection");
      reflection.append(el("h3","","把思路的变化记下来"),
        note("想清楚哪里发生了变化，下次遇到相似问题才有东西可核对。"),
        textarea("哪条证据支持或推翻了原判断？","记录你看到了什么或运行了哪个实验。",s,"evidence","diveEvidence"),
        textarea(d.score(s)===3?"能从头解释规则和一个边界条件吗？":"最初哪里想错了？你现在会怎么解释？",
          "我原来以为…… 现在会先…… 因为……",s,"correction","diveCorrection"));
      if(s.interview)reflection.append(interviewAnswer(s,answer));
      const done=btn("保存复盘","primary",()=>{
        const problem=d.finish(book);
        if(problem){alert(problem);return;}
        completed=s;aid="";save();paint();
      });
      done.id="diveFinish";reflection.append(done);body.append(reflection);
    }
  }
  function finished(){
    const s=completed,target=el("section","labFinish"),g=sets[s.id];
    const wasRight=d.score(s)===3;
    const description=!d.independent(s)?"有帮助的首答":s.delayed?"间隔复测首答":
      s.fresh&&d.transfers.includes(s.id)?"陌生场景独立首答":"独立首答";
    target.append(cap("已记录　/　"+g.platform),head(wasRight?"完成本次复盘":"纠正了首次判断"),
      el("p","",description+" "+d.score(s)+" / 3，最后一次核对 3 / 3。"),
      note("分类结果可以复查。文字解释由你自己判断，完成复盘不会自动标记为掌握。"));
    const review=el("details","labMemory");
    review.append(el("summary","","对照最初的思路与现在的解释"));
    trace(review,s);target.append(review);
    const next=d.nextTransfer(book,track,sets);
    const title=book.history.some(h=>h.id===next)?(track==="sync"?"再练一组迁移题":"再练一组平台题"):"换一组陌生题";
    target.append(group(btn(title,"primary",()=>begin(5,next)),btn("选择练习起点","",()=>{completed=null;paint();}),
      btn("查看复盘记录","quiet",()=>{page="history";paint();})));
    body.append(target);retest(body);
  }
  function compareMistakes(history){
    const report=d.learning(history,sets);
    const section=el("section","labLearning");
    const ratio=r=>r.total?r.correct+" / "+r.total:"暂无记录";
    section.append(el("strong","","首次见题和重做分开看"),
      note("独立首答　新题 "+ratio(report.unseen)+"　·　重做 "+ratio(report.repeat)),
      note("首答前用过帮助 "+report.helped+" 组。独立首答后改对 "+report.revised+" 组，其中 "+report.afterAnswer+" 组在改对前看过实验或答案。"));
    if(report.chains.length&&!book.active){
      section.append(el("h4","","当时怎么想，换题后怎样？"),
        note("从首次独立判断有误的条件开始，分别看最近一次新迁移题和间隔新题。只看本组首答前没用帮助的记录。"));
      for(const path of report.chains){
        const box=el("details","labChain"),summary=el("summary");
        const label=item=>!item?"待测":item.wrong.length?"仍有误":"相符";
        const status=(name,item)=>el("span",!item?"pending":item.wrong.length?"missed":"matched",name+" · "+label(item));
        summary.append(el("strong","",path.tag),status("换题",path.transfer),status("间隔",path.delayed));
        box.append(summary);
        box.ontoggle=()=>{
          if(!box.open||box.children.length>1)return;
          const render=(heading,item,origin=false)=>{
            if(!item)return;
            const s=item.entry,first=s.attempts[0],g=sets[s.id];
            const block=el("div","labQuote");
            const text=(name,value)=>{
              if(value?.trim())block.append(el("strong","",name),el("p","",value));
            };
            block.append(el("small","",heading+"　·　"+at(first.at)+"　/　"+g.name));
            for(const i of (origin?item.wrong:item.rows)){
              const row=g.rows[i];
              block.append(el("p","",caseNo(i)+"　"+row.title+"　·　"+values(row.values)),
                el("p","", "我选了「"+d.names[first.answers[i]]+"」　实测「"+d.names[s.expected[i]]+"」"),
                note(row.why));
            }
            text("首答原话",first.reason);
            text("当时的尝试",first.actions);
            text("我的证据",s.evidence);text("我的解释",s.correction);
            const support=[...new Set(s.helps.map(h=>d.assistance[h.type]))];
            if(support.length)block.append(note("交卷后用过　"+support.join(" · ")));
            box.append(block);
          };
          render("最早的不同判断",path.initial,true);
          render("换题独立首答",path.transfer);render("间隔独立首答",path.delayed);
          if(!path.transfer||!path.delayed)box.append(note("待测表示暂时没有对应的新题独立记录。重做原题和查看帮助后的答案不填补这一项。"));
        };
        section.append(box);
      }
    }
    section.append(note("本页只核对判断结果，不能验证自由表述、记忆保持或面试表现。"));
    body.append(section);
  }
  function history(){
    topicTabs();
    const history=book.history.filter(s=>d.topic(s.id)===track);
    const stats=d.stats({history});
    body.append(cap("只在本机　/　独立表现"),head("回看我当时怎么想的"));
    const metrics=el("div","labMetrics");
    for(const [kind,label] of [["first","无帮助首答"],["transfer","陌生题迁移"],["recall","间隔复测"]]){
      const {correct,total}=stats[kind];
      const stat=el("div","");
      stat.append(el("small","",label),el("strong","",total?correct+" / "+total:"暂无记录"));
      metrics.append(stat);
    }
    body.append(metrics,note("数字按题组计算，三条都判断一致记作一次通过。仅统计归档练习的首答。开始本题后，先用帮助再答和后来的纠正另行记录。"));
    if(book.active){
      body.append(group(btn("继续当前练习","primary",()=>{page="learn";paint();})));
      if(!book.active.attempts.length&&book.history.length)body.append(note("首答前展开旧记录会计入使用帮助。"));
    }else retest(body);
    if(!history.length){
      body.append(note("这个主题还没有归档记录。先做一次预测，看看实验会不会改变你的想法。"));
      if(!book.active){
        const tools=group(btn("选一道练习","primary",()=>{completed=null;page="learn";paint();}));
        if(!session.warning&&!book.history.length){
          const picker=el("input");
          picker.type="file";picker.accept=".json,application/json";picker.hidden=true;picker.id="diveFile";
          const source=session;
          const restore=btn("恢复练习记录","",()=>picker.click());
          picker.onchange=async()=>{
            const file=picker.files?.[0];picker.value="";
            if(!file)return;
            if(file.size>7200000){alert("文件过大，请选择本页导出的练习记录。");return;}
            restore.disabled=true;
            try{
              const raw=await file.text();
              if(source!==session||!picker.isConnected||!panel.open)return;
              const issue=source.restore(raw);
              if(issue){alert(issue);status();return;}
              resume();paint();
              alert("已恢复 "+book.history.length+" 组归档练习"+(book.active?"和当前草稿":"")+"。");
            }catch{if(source===session&&picker.isConnected)alert("文件读取失败，未恢复记录。");}
            finally{restore.disabled=false;}
          };
          tools.append(restore,picker);
        }
        body.append(tools,note("可在空白浏览器中恢复单独导出的练习备份，不会覆盖已有练习。"));
      }
      return;
    }
    compareMistakes(history);
    const miss=d.misses(history,sets);
    const repeat=d.revisit(history,sets);
    if(!book.active&&miss.size)body.append(note("按行累计的独立首答错误　"+
      [...miss].sort((a,b)=>b[1]-a[1]).map(([t,n])=>t+" "+n+" 条").join("　")));
    if(repeat.tested)body.append(note("独立间隔复测中，"+repeat.tested+" 条记录涉及以前出错的条件，其中 "+
      repeat.repeated+" 条再次判断不同。按题目涉及的条件归类，具体原因以你的复盘原话为准。"));
    for(const s of [...history].reverse()){
      const g=sets[s.id],detail=el("details","labEntry");
      const summary=el("summary","");
      summary.append(el("strong","",g.name+(s.interview?" · "+prompts[s.interview.focus].label:"")),el("small","",at(s.end)+"　·　"+(s.finished?"已复盘":"待复习")+"　·　"+
        (!s.attempts.length?"未提交首答":(d.independent(s)?"独立":"有帮助")+"首答 "+d.score(s)+" / 3")));
      detail.append(summary);
      detail.ontoggle=()=>{
        if(!detail.open||detail.children.length>1)return;
        if(book.active){d.help(book.active,"history");save();}
        trace(detail,s);
        if(!book.active&&!d.reviews.includes(s.id))detail.append(group(btn("重练这组","",()=>begin(3,s.id))));
      };
      body.append(detail);
    }
  }
  function paint(target=""){
    alert();
    const offset=body.scrollTop;
    body.replaceChildren();status();
    $("diveLearn").setAttribute("aria-pressed",String(page==="learn"));
    $("diveHistory").setAttribute("aria-pressed",String(page==="history"));
    const current=pending||book.active?.interview;
    const link=el("a","","打开本机面试 ↗");
    link.id="coachLink";
    link.href="http://127.0.0.1:18427/"+(current?
      "#job="+encodeURIComponent(current.key)+"&area="+encodeURIComponent(current.focus):"");
    link.target="_blank";link.rel="noopener noreferrer";
    const studio=el("div","coachEntry");
    const help=el("div");
    help.append(el("strong","","AI 项目面试 · 英文动态追问"),
      el("small","","先双击项目目录里的 Coach.cmd 启动本地模型。"+
        (current?"再点此链接带入当前岗位方向。":"可以选择自己的代码，问答单独保存。")));
    studio.append(help,link);
    body.append(studio);
    if(page==="history")history();
    else if(book.active){track=d.topic(book.active.id);solve();}
    else if(completed)finished();
    else home();
    body.scrollTop=target?offset:0;
    if(target)jump($(target));
  }
  function resume(){
    const s=book.active;
    if(s||book.history.length)track=d.topic((s||book.history.at(-1)).id);
    completed=null;aid="";intro=false;
    if(s&&!s.attempts.length&&!s.draft.reason&&!s.draft.answers.some(Boolean)&&s.level<=2){
      intro=true;aid=s.level===1?"foundation":"example";
    }
  }
  function open(key,area){
    if(!session||!session.warning){
      session=d.notebook({getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v)},sets);
      book=session.book;
    }
    pending=null;page="learn";resume();
    const offer=key&&practiceFor(key);
    if(offer&&!book.active){
      const focus=offer.rows.find(r=>r.area===area)?.area||offer.rows[0].area;
      pending={key,focus};track=prompts[focus].track;
    }
    panel.showModal();paint();$("diveLearn").focus();
    if(offer&&book.active&&book.active.interview?.key!==key)
      alert("已保留之前的练习。请先完成，或点「存为待复习」，再从目标岗位进入。");
  }
  $("diveHistory").onclick=()=>{pending=null;page="history";paint();};
  $("diveLearn").onclick=()=>{page="learn";paint();};
  $("diveClose").onclick=()=>panel.close();
  $("diveExport").onclick=()=>{
    const file=new Blob([JSON.stringify(book)],{type:"application/json"});
    download(file,"jobSeeker-DeepDive-"+today()+".backup.json");
  };
  return open;
}
