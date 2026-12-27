"use strict";
// Optional interview practice keeps only a job key, topic and user response.
// No clock or storage access until a user actually opens the practice panel.
const DiveLab=(()=>{
  const interview=typeof module!=="undefined"?require("./interview.js"):ProjectInterview;
  const key="careerforge:deepdive:v1",day=86400000,maxText=2400;
  const tracks={
    screen:{main:"origin",edge:"conflict",transfer:["transfer","alternate","handoff"],review:["recall","review"]},
    sync:{main:"scan",edge:"boundary",transfer:["roster","shelf","delivery"],review:["rescan","repeat","recheck"]}
  };
  const reviews=Object.values(tracks).flatMap(t=>t.review);
  const sets=Object.values(tracks).flatMap(t=>[t.main,t.edge,...t.transfer,...t.review]);
  const transfers=Object.values(tracks).flatMap(t=>t.transfer);
  const topic=id=>["scan","boundary",...tracks.sync.transfer,...tracks.sync.review].includes(id)?"sync":"screen";
  const choices=["intern","grad","skip"];
  const options=id=>topic(id)==="sync"?["hold","missing","withdrawn","returned"]:choices;
  const modes=["original","masked","changed"];
  const helpTypes=["foundation","example","hint","counter","experiment","answer","history"];
  const names={intern:"实习",grad:"应届或初级",skip:"暂不收录",
    hold:"无新增事件",missing:"首次未见",withdrawn:"标记下架",returned:"重新出现"};
  const assistance={foundation:"补基础",example:"看例子",hint:"提示",counter:"反例",
    experiment:"运行实验",answer:"参考答案",history:"查旧记录"};
  const predictions={silent:"只凭摘要，判断为无变化",update:"原编号更新，仍保留两条",
    insert:"另外插入一条，变成三条",merge:"和同名岗位合并，只剩一条"};
  const probeOptions=id=>topic(id)==="sync"?{partial:"失败时写入第一条新记录，重试后共 3 条",
    atomic:"失败后仍为 2 条，重试成功后才有 3 条",erased:"失败后清掉原记录，重试后重建",
    double:"重试会把相同编号重复插入"}:predictions;
  const levels=["","基本概念还不会","只知道基本概念","有些背景，还没串起来","大致能讲通","可以从头推导"];
  const empty=()=>({version:1,active:null,history:[]});
  const draft=()=>({answers:["","",""],reason:"",actions:""});
  const copy=d=>({answers:[...d.answers],reason:d.reason,actions:d.actions});
  const mark=(answers,expected)=>answers.reduce((score,a,i)=>score+Number(a===expected[i]),0);
  const score=(s,index=0)=>s.attempts[index]?mark(s.attempts[index].answers,s.expected):null;
  const first=s=>s.attempts[0];
  const firstHelp=s=>s.helps.filter(h=>h.before===0);
  const independent=s=>!!first(s)&&firstHelp(s).length===0;
  const fresh=(book,id)=>!book.history.some(s=>s.id===id);
  function nextTransfer(book,track="screen",cases){
    return suggest(book,cases,track,"transfer");
  }
  function route(book,level,track="screen",cases){
    return level===5?nextTransfer(book,track,cases):level===4?tracks[track].edge:tracks[track].main;
  }
  function dueAt(book,track="screen"){
    const history=book.history.filter(s=>topic(s.id)===track);
    if(!history.some(s=>s.finished))return 0;
    const last=history.reverse().find(s=>s.attempts.length||s.helps.length);
    return last?last.end+day:0;
  }
  function misses(history,cases){
    const result=new Map();
    for(const s of history){
      if(!independent(s))continue;
      for(const [i,row] of cases[s.id].rows.entries()){
        if(s.attempts[0].answers[i]!==s.expected[i])result.set(row.tag,(result.get(row.tag)||0)+1);
      }
    }
    return result;
  }
  // Keep the user's actual first explanation. A later, assisted correction,
  // or seeing the same exercise twice, cannot prove transfer to a new case.
  function learning(history,cases){
    const chains=new Map(),seen=new Set();
    const unseen={correct:0,total:0},repeat={correct:0,total:0};
    let helped=0,revised=0,afterAnswer=0;
    for(const entry of history){
      const fresh=entry.fresh&&!seen.has(entry.id);
      seen.add(entry.id);
      if(!first(entry))continue;
      if(!independent(entry)){helped++;continue;}
      const stats=fresh?unseen:repeat;
      stats.total++;
      if(score(entry)===3)stats.correct++;
      else{
        const fixed=entry.attempts.findIndex((a,i)=>i>0&&score(entry,i)===3);
        if(fixed>0){
          revised++;
          if(entry.helps.some(h=>["answer","experiment"].includes(h.type)&&h.before<=fixed))afterAnswer++;
        }
      }
      // One condition can occur twice in the same set. Test the condition
      // once per set and keep all contributing rows for review.
      const tagged=new Map();
      for(const [i,row] of cases[entry.id].rows.entries()){
        if(!tagged.has(row.tag))tagged.set(row.tag,[]);
        tagged.get(row.tag).push(i);
      }
      for(const [tag,rows] of tagged){
        const wrong=rows.filter(i=>first(entry).answers[i]!==entry.expected[i]);
        const item={entry,rows,wrong};
        let chain=chains.get(tag);
        if(chain&&fresh&&chain.initial.entry.id!==entry.id){
          if(entry.delayed&&entry.opened>=chain.initial.entry.end+day)chain.delayed=item;
          if(transfers.includes(entry.id))chain.transfer=item;
        }
        if(wrong.length&&!chain){
          chain={tag,initial:item,transfer:null,delayed:null};
          chains.set(tag,chain);
        }
      }
    }
    return {unseen,repeat,helped,revised,afterAnswer,chains:[...chains.values()]};
  }
  function suggest(book,cases,track,kind){
    const history=book.history.filter(s=>topic(s.id)===track);
    const pool=tracks[track][kind];
    const paths=cases?learning(history,cases).chains:[];
    const used=id=>history.filter(s=>s.id===id).length;
    const weight=id=>paths.reduce((n,p)=>{
      if(!cases[id].rows.some(r=>r.tag===p.tag))return n;
      const last=kind==="review"?p.delayed:p.transfer;
      return n+(!last||last.wrong.length?2:1);
    },0);
    return [...pool].sort((a,b)=>used(a)-used(b)||weight(b)-weight(a))[0];
  }
  function reviewCase(book,cases,track="screen"){
    return suggest(book,cases,track,"review");
  }
  function revisit(history,cases){
    let tested=0,repeated=0;
    const prior=new Set();
    for(const s of history){
      if(!independent(s))continue;
      const wrong=new Set();
      for(const [i,row] of cases[s.id].rows.entries()){
        const bad=s.attempts[0].answers[i]!==s.expected[i];
        if(s.delayed&&prior.has(row.tag)){
          tested++;
          if(bad)repeated++;
        }
        if(bad)wrong.add(row.tag);
      }
      for(const tag of wrong)prior.add(tag);
    }
    return {tested,repeated};
  }
  function prompt(s,g,type){
    const last=s.attempts.at(-1);
    const i=last?last.answers.findIndex((value,k)=>value!==s.expected[k]):-1;
    if(i<0)return g[type];
    const questions={
      "实习信号":["哪一列只描述这次雇佣的性质？把它原样读一遍。","如果把同样的岗位换成全职合同，却不改标题，哪个输入发生了变化？"],
      "校招信号":["找一个能直接说明职级的词。它来自标题还是其他字段？","去掉职级标记后，一名已经工作五年的人能否有同样的职位名？"],
      "经验门槛":["哪条证据单独就能让初级筛选暂停？","如果保留同一类合同，分别给标题加上和去掉 Senior，你的规则还会给出同一个结论吗？"],
      "字段冲突":["分别读两条信号。两条证据有没有同时成立的可能？","交换两项证据的读取顺序。如果结论跟着改变，你应当保存哪一种状态？"],
      "全职与校招":["现在能确定的是工作时间，还是招聘对象的经验水平？","想象一位实习结束的应届生和一位资深工程师。他们能否签相同的全职合同？"],
      "地点范围":["先不看职级，岗位的城市符合这轮求职范围吗？","同一团队也可能在两个国家发岗位。职位名称能证明工作地点吗？"]
    };
    const next=g.rows[i][type]||questions[g.rows[i].tag]?.[type==="hint"?0:1]||g[type];
    return "你把 "+"ABC"[i]+" 判为「"+names[last.answers[i]]+"」。"+next;
  }
  function help(s,type,now=Date.now()){
    if(!helpTypes.includes(type))throw Error("unknown support");
    if(!s.helps.some(h=>h.type===type&&h.before===s.attempts.length)){
      s.helps.push({type,at:now,before:s.attempts.length,draft:copy(s.draft)});
    }
  }
  function start(book,cases,level,id,now=Date.now()){
    if(book.active||!Number.isInteger(level)||!levels[level])throw Error("invalid start");
    id=id||route(book,level,"screen",cases);
    if(!sets.includes(id))throw Error("invalid case");
    const due=dueAt(book,topic(id));
    if(reviews.includes(id)&&(!due||now<due))throw Error("retest not due");
    const s={id,level,opened:now,end:0,finished:false,
      expected:cases[id].rows.map(r=>r.reference.original),fresh:fresh(book,id),
      delayed:reviews.includes(id)&&!!due&&now>=due,draft:draft(),attempts:[],helps:[],runs:[],
      evidence:"",correction:"",probe:{guess:"",why:"",at:0}};
    if(level<=2)help(s,level===1?"foundation":"example",now);
    book.active=s;
    return s;
  }
  function check(s,now=Date.now()){
    if(s.draft.answers.length!==3||s.draft.answers.some(a=>!options(s.id).includes(a)))return "请给三条记录各选一个判断。";
    if(!s.draft.reason.trim())return "请先用自己的话写一句判断依据。";
    const last=s.attempts.at(-1);
    if(last&&JSON.stringify(copy(last))===JSON.stringify(copy(s.draft)))return "和上次相同。改一下判断或补充新的思路，再提交。";
    s.attempts.push({...copy(s.draft),at:now});
    return "";
  }
  function finish(book,now=Date.now(),park=false){
    const s=book.active;
    if(!s)throw Error("no active attempt");
    if(!park){
      const last=s.attempts.at(-1);
      if(!last||JSON.stringify(copy(last))!==JSON.stringify(copy(s.draft)))return "先提交当前判断，保留这次修改。";
      if(score(s,s.attempts.length-1)!==3)return "还有不同的判断。可以修正后再试，或存为待复习。";
      if(!s.evidence.trim())return "请写下你看到的具体证据或做过的尝试。";
      if(!s.correction.trim())return "请用自己的话总结原来的思路和现在的解释。";
    }
    s.finished=!park;
    s.end=now;
    book.history.push(s);
    book.active=null;
    return "";
  }
  function predictChange(s,now=Date.now()){
    if(s.probe.at)return "已经记录过本次预测。";
    if(!Object.hasOwn(probeOptions(s.id),s.probe.guess)||!s.probe.why.trim())return "先选一个预测，写一句为什么。";
    s.probe.at=now;
    return "";
  }
  // This intentionally small, runnable JS model covers only the bundled cases.
  // It does not invoke Python, fetch live postings, or look up the expected label.
  function predict(provider,row,values){
    const title=row.title;
    if(row.location.endsWith("United Kingdom")||/\bsenior\b/i.test(title))return "skip";
    const intern=/\bintern\b/i.test(title);
    const grad=/\bengineer I\b/i.test(title);
    const [value]=values;
    if(provider==="gh"){
      if(values.length>1||value==="Full-Time: Experienced")return "skip";
      if(value==="Summer Internship")return grad&&!intern?"skip":"intern";
      if(value==="Full-Time: New Grad")return intern?"skip":"grad";
    }else if((provider==="ash"&&value==="Intern")||
        (provider==="lv"&&value?.toLowerCase()==="internship"))return "intern";
    return intern?"intern":grad?"grad":"skip";
  }
  function predictSync({prior,base,count,listed,quality}){
    if(quality!=="ok")return "hold";
    if(listed)return prior==="live"?"hold":"returned";
    if(base>=20&&count*4<=base)return "hold";
    if(prior==="live")return "missing";
    return prior==="earlier"?"withdrawn":"hold";
  }
  function experiment(group,mode){
    if(!modes.includes(mode))throw Error("unknown variant");
    return group.rows.map(row=>{
      if(group.provider==="sync"){
        const inputs=row.inputs[mode];
        return {id:row.id,values:[JSON.stringify(inputs)],result:predictSync(inputs),reference:row.reference[mode]};
      }
      const values=mode==="masked"?[]:mode==="changed"?row.changed:row.values;
      const result=predict(group.provider,row,values);
      return {id:row.id,values:[...values],result,reference:row.reference[mode]};
    });
  }
  function run(s,group,mode,now=Date.now()){
    const rows=experiment(group,mode);
    help(s,"experiment",now);
    // Keep the observations as made, including disagreements with the build.
    if(!s.runs.some(r=>r.mode===mode)){
      s.runs.push({mode,at:now,before:s.attempts.length,rows});
    }
    return rows;
  }
  function stats(book){
    const attempts=book.history.filter(first);
    const clean=attempts.filter(independent);
    const transfer=clean.filter(s=>s.fresh&&transfers.includes(s.id));
    const recall=clean.filter(s=>s.delayed);
    const tally=xs=>({total:xs.length,correct:xs.filter(s=>score(s)===3).length});
    return {attempted:attempts.length,finished:book.history.filter(s=>s.finished).length,
      first:tally(clean),transfer:tally(transfer),recall:tally(recall)};
  }
  function parse(raw,cases){
    // Reject unsupported or damaged data before replacing any saved record.
    const require=b=>{if(!b)throw Error("invalid practice record");};
    const exact=(o,keys)=>o&&typeof o==="object"&&!Array.isArray(o)&&
      Object.keys(o).sort().join("|")===keys.split(" ").sort().join("|");
    const string=x=>typeof x==="string"&&x.length<=maxText;
    const stamp=x=>Number.isSafeInteger(x)&&x>0&&x<8640000000000000;
    const count=x=>Number.isSafeInteger(x)&&x>=0;
    require(typeof raw==="string"&&raw.length<=2400000);
    const book=JSON.parse(raw);
    require(exact(book,"version active history")&&book.version===1&&Array.isArray(book.history));
    function validate(s,active){
      const linked=Object.hasOwn(s,"interview");
      require(exact(s,"id level opened end finished expected fresh delayed draft attempts helps runs evidence correction probe"+
        (linked?" interview":"")));
      if(linked)require(interview.valid(s.interview,topic(s.id),maxText));
      const allowed=options(s.id);
      const answers=(a,blank)=>Array.isArray(a)&&a.length===3&&a.every(v=>allowed.includes(v)||blank&&v==="");
      const hasDraft=(d,submitted=false)=>exact(d,"reason actions answers"+(submitted?" at":""))&&
        string(d.reason)&&string(d.actions)&&answers(d.answers,!submitted)&&(!submitted||stamp(d.at)&&d.reason.trim());
      require(exact(s.probe,"guess why at")&&string(s.probe.why)&&
        (s.probe.guess===""||Object.hasOwn(probeOptions(s.id),s.probe.guess))&&
        (s.probe.at===0||stamp(s.probe.at)&&s.probe.guess&&s.probe.why.trim()));
      require(sets.includes(s.id)&&Number.isInteger(s.level)&&!!levels[s.level]&&stamp(s.opened)&&
        typeof s.finished==="boolean"&&typeof s.fresh==="boolean"&&typeof s.delayed==="boolean"&&
        (active?s.end===0&&!s.finished:stamp(s.end))&&hasDraft(s.draft)&&string(s.evidence)&&string(s.correction));
      require(answers(s.expected,false)&&Array.isArray(s.attempts)&&s.attempts.every(a=>hasDraft(a,true)));
      if(linked&&(s.interview.locked||s.interview.answer))
        require(s.attempts.some(a=>mark(a.answers,s.expected)===3));
      const event=h=>stamp(h.at)&&count(h.before)&&h.before<=s.attempts.length;
      require(Array.isArray(s.helps)&&s.helps.length<=helpTypes.length*(s.attempts.length+1)&&s.helps.every(h=>
        exact(h,"type before at draft")&&helpTypes.includes(h.type)&&event(h)&&hasDraft(h.draft)));
      require(Array.isArray(s.runs)&&s.runs.length<=modes.length&&s.runs.every(r=>
        exact(r,"mode before rows at")&&modes.includes(r.mode)&&event(r)&&Array.isArray(r.rows)&&r.rows.length===3&&
        r.rows.every((v,i)=>exact(v,"id values result reference")&&v.id===cases[s.id].rows[i].id&&
          Array.isArray(v.values)&&v.values.length<=2&&v.values.every(string)&&
          allowed.includes(v.result)&&allowed.includes(v.reference))));
      if(s.finished)require(score(s,s.attempts.length-1)===3&&s.evidence.trim()&&s.correction.trim());
    }
    if(book.active!==null)validate(book.active,true);
    for(const s of book.history)validate(s,false);
    return book;
  }
  function notebook(store,cases){
    let base=null,book=empty(),warning="";
    const blocked="浏览器阻止了读写，当前练习只留在本页。请先导出记录。";
    try{
      base=store.getItem(key);
      if(base!==null)book=parse(base,cases);
    }catch{
      warning=base===null?blocked:"旧记录无法读取，已原样保留。当前练习只留在本页，可以另行导出。";
    }
    function save(){
      if(warning)return false;
      try{
        if(store.getItem(key)!==base){
          warning="另一个窗口已修改记录，未覆盖。请先导出本页记录，再重新打开。";
          return false;
        }
        const body=JSON.stringify(book);
        if(body.length>2400000){
          warning="练习记录较大，当前更改只保留在本页。请导出备份。";
          return false;
        }
        store.setItem(key,body);
        base=body;
        return true;
      }catch{warning=blocked;return false;}
    }
    function restore(raw){
      // Never merge or replace another person's work. Recheck after the file read.
      if(warning||book.active||book.history.length)return "当前已有练习或无法保存，未覆盖任何记录。";
      let loaded;
      try{
        loaded=parse(raw,cases);
        if(!loaded.active&&!loaded.history.length)return "这份文件里还没有练习。";
        // Derive the metrics from the actual attempt sequence. A stale answer key,
        // a forged first encounter or an early review must not change the scores.
        const previous=empty();
        for(const s of [...loaded.history,...(loaded.active?[loaded.active]:[])]){
          const due=dueAt(previous,topic(s.id));
          if(s.expected.some((v,i)=>v!==cases[s.id].rows[i].reference.original)||
            s.fresh!==fresh(previous,s.id)||reviews.includes(s.id)!==s.delayed||
            s.delayed&&(!due||s.opened<due)||
            s.level<=2&&!firstHelp(s).some(h=>h.type===(s.level===1?"foundation":"example"))){
            return "练习题或复测条件与当前版本不一致，未恢复。";
          }
          previous.history.push(s);
        }
      }catch{return "无法识别练习备份，请选择本页导出的 JSON 文件。";}
      book.active=loaded.active;book.history=loaded.history;
      if(save())return "";
      book.active=null;book.history=[];
      return "存储失败，未恢复。请保留原备份。";
    }
    return {book,save,restore,get warning(){return warning;}};
  }
  return {key,day,maxText,sets,reviews,choices,modes,names,levels,assistance,predictions,predictChange,empty,
    route,nextTransfer,dueAt,help,misses,reviewCase,revisit,prompt,transfers,topic,options,predictSync,probeOptions,
    score,independent,firstHelp,start,check,finish,predict,experiment,run,stats,learning,parse,notebook};
})();
if(typeof module!=="undefined")module.exports=DiveLab;
