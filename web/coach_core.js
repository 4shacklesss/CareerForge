"use strict";
// No I/O here. Only the chosen excerpt and bounded conversation reach the local process.
const CoachCore=(()=>{
  const key="careerforge:coach:v1";
  const levels=["","基本概念还不会","只知道基本概念","有些背景，还没串起来","大致能讲通","可以从头推导"];
  const labels={open:"开场问题",follow:"面试追问",teach:"补基础",hint:"提示",counter:"反例",
    answer:"参考思路",diagnose:"待核实的假设",experiment:"实验设计 · 未运行",transfer:"换个场景",
    student:"我的回答",lab:"本机实验",read:"查看旧答",check:"依据核对 · 项目对照",scenario:"换个场景 · 项目对照题",
    boundary:"核对前提 · 项目追问"};
  const transfer=t=>t.kind==="transfer"||t.kind==="scenario";
  function blind(s){
    const cut=s.turns.findLastIndex(transfer);
    return cut>=0&&!s.turns.slice(cut).some(t=>t.kind==="student"||t.kind==="read");
  }
  const jobs={backend:"后端",full:"全栈",ai:"AI 应用",data:"数据工程"};
  const angles={flow:"代码怎样工作",choice:"设计取舍",failure:"异常与恢复",test:"如何验证效果"};
  const caps={draft:1600,thought:800,did:800,cause:800,fix:1200,proof:800};
  const sources=/\.(?:py|js|jsx|ts|tsx|mjs|cjs|java|go|rs|rb|cs|kt|swift|c|h|cc|cpp|hpp|php|sql)$/i;
  const skip=/^(?:node_modules|venv|__pycache__|vendor|third_party|target|dist|build|out|coverage|private|generated|cache|secrets?)$/i;
  const suspect=/(?:^|[_.-])(?:secrets?|credentials?|passwords?|tokens?|api[_-]?key|service[_-]?account|private[_-]?key|settings|config|env|min|bundle|generated)(?:[_.-]|$)/i;
  const secretText=/-----BEGIN [^\r\n]*PRIVATE KEY-----|(?:password|client[_-]?secret|api[_-]?key|access[_-]?token)\s*[:=]\s*["'][^"'\r\n]{5,}|(?:gh[pousr]_|sk-)[A-Za-z0-9_-]{18,}/i;
  const validText=(s,n)=>typeof s==="string"&&s.length<=n&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]/u.test(s);
  function allowed(path){
    if(!validText(path,220)||/[\\:\r\n\t]/.test(path)||!sources.test(path))return false;
    const parts=path.split("/");
    return parts.every(p=>p&&!p.startsWith(".")&&!skip.test(p)&&!suspect.test(p));
  }
  function safeCode(text){
    return validText(text,160000)&&text.trim().length>0&&!secretText.test(text);
  }
  async function read(files){
    const rows=[],paths=new Set();
    let bytes=0;
    for(const f of files){
      const path=f.webkitRelativePath||f.name;
      if(rows.length>=120||bytes+f.size>4000000||f.size>160000||!allowed(path)||paths.has(path))continue;
      bytes+=f.size;
      try{
        const text=new TextDecoder("utf-8",{fatal:true}).decode(await f.arrayBuffer());
        if(safeCode(text)){rows.push({path,text});paths.add(path);}
      }catch{/* unreadable, binary and non-UTF-8 files are skipped */}
    }
    return rows;
  }
  // Navigation aid, deliberately not a parser. The preview is authoritative.
  function symbols(lines){
    const marks=[];
    for(let i=0;i<lines.length&&marks.length<300;i++){
      const s=lines[i].trim().slice(0,320);
      const hit=s.match(/^(?:(?:export|default|pub|async|static)\s+)*(?:class|def|function\*?|fn|func(?:\s+\([^)]*\))?|interface|struct|trait)\s+([\w$]+)/)||
        s.match(/^(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s+)?(?:function|\([^)]*\)\s*=>)/)||
        s.match(/^(?:(?:public|private|protected|static|final|async|override)\s+)*(?:[\w<>[\],.?]+\s+)?([\w$]+)\s*\([^;]*\)\s*(?:throws\s+\w+\s*)?\{/);
      if(hit&&!/^(if|switch|while|for|catch|with|try|return)$/.test(hit[1]))marks.push({name:hit[1],line:i+1});
    }
    return marks;
  }
  function excerpt(file,start,count=32,max=3600){
    if(!Number.isInteger(start)||start<1||start>500000||!Number.isInteger(count)||count<1||count>48)return null;
    const all=file.text.replace(/\r\n?/g,"\n").split("\n");
    const lines=[];
    let size=0;
    for(const s of all.slice(start-1,start-1+count)){
      if(s.length>350||size+s.length+1>max)break;
      lines.push(s);size+=s.length+1;
    }
    if(!lines.join("").trim())return null;
    return {path:file.path,start,end:start+lines.length-1,snippet:lines.join("\n")};
  }
  // Search for call-shaped references, not runtime edges. A common name
  // can have several definitions. The learner previews and chooses the match.
  function indexFiles(files){
    const definitions=new Map(),uses=new Map();
    function add(table,key,entry){
      if(!table.has(key))table.set(key,[]);
      const group=table.get(key);
      if(group.length<80)group.push(entry);
    }
    const scans=files.map(file=>{
      const lines=file.text.split(/\r\n?|\n/),marks=symbols(lines);
      for(const item of marks)add(definitions,item.name,{file,line:item.line,name:item.name});
      return {file,lines,marks};
    });
    for(const {file,lines,marks} of scans){
      const start=new Map(marks.map(m=>[m.line,m.name]));
      for(let i=0;i<lines.length;i++){
        const row=lines[i].trim();
        if(row.length>350||/^(?:#|\/\/|\/\*|\*)/.test(row))continue;
        for(const hit of row.matchAll(/([A-Za-z_$][\w$]*)\s*\(/g)){
          const name=hit[1];
          if(!definitions.has(name)||start.get(i+1)===name)continue;
          add(uses,name,{file,line:i+1,name});
        }
      }
    }
    return {definitions,uses,scans};
  }
  function links(index,code){
    if(!code)return [];
    const results=[],seen=new Set();
    function add(entry,kind){
      const {name,file,line}=entry;
      if(file.path===code.path&&line>=code.start&&line<=code.end)return;
      const id=file.path+":"+line;
      if(seen.has(id)||results.length>=18)return;
      const part=excerpt(file,kind==="use"?Math.max(1,line-3):line,14,1400);
      if(!part||part.end<line)return;
      seen.add(id);
      results.push({id,part,label:(kind==="use"?"引用 ":"定义 ")+name+"　·　"+file.path+" L"+line});
    }
    const scan=index.scans.find(f=>f.file.path===code.path);
    if(!scan)return [];
    const marks=scan.marks.filter(m=>m.line>=code.start&&m.line<=code.end);
    for(const m of marks.slice(0,3)){
      const uses=index.uses.get(m.name)||[];
      for(const entry of uses.filter(u=>u.file!==scan.file).slice(0,4))add(entry,"use");
      for(const entry of uses.filter(u=>u.file===scan.file).slice(0,2))add(entry,"use");
    }
    const names=new Set();
    for(const line of code.snippet.split("\n")){
      if(/^\s*(?:#|\/\/|\*|\/\*)/.test(line))continue;
      for(const m of line.matchAll(/([A-Za-z_$][\w$]*)\s*\(/g))names.add(m[1]);
    }
    for(const name of names){
      if(marks.some(m=>m.name===name))continue;
      for(const entry of (index.definitions.get(name)||[]).slice(0,3))add(entry,"definition");
    }
    return results;
  }
  async function fingerprint(code){
    const bytes=new TextEncoder().encode(JSON.stringify([code.path,code.start,code.snippet]));
    const hash=await crypto.subtle.digest("SHA-256",bytes);
    return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("");
  }
  const blank=()=>({version:1,current:0,sessions:[]});
  function begin(code,digest,level,job,at=Date.now()){
    return {at,path:code.path,start:code.start,end:code.end,digest,level,related:null,angle:"flow",claim:"",
      selected:-1,findings:[],
      job:job?.key||"",area:job?.area||"",date:job?.date||"",turns:[],
      draft:"",thought:"",did:"",cause:"",fix:"",proof:"",confirmed:false};
  }
  function record(s,kind,text,line=0){
    if(!Object.hasOwn(labels,kind)||!validText(text,1600)||!text.trim())throw Error("请先写下回答。");
    const turn={kind,text,line,level:s.level,thought:"",did:""};
    if(kind==="student"){
      turn.thought=s.thought;turn.did=s.did;
      s.draft=s.thought=s.did="";
    }
    s.turns.push(turn);
    if((kind==="student"||kind==="lab")&&s.selected<0)s.selected=s.turns.length-1;
    return turn;
  }
  const eligible=t=>t?.kind==="student"||t?.kind==="lab";
  function complete(s){
    return eligible(s.turns[s.selected])&&["cause","proof","fix"].every(k=>
      validText(s[k],caps[k])&&s[k].trim());
  }
  function pin(s){
    if(!s.confirmed||!complete(s))throw Error("先选择一条原话或预测，核实依据，再确认错因。");
    const {selected,cause,proof,fix}=s;
    if(s.findings.some(f=>f.selected===selected&&f.cause===cause&&f.fix===fix&&f.proof===proof)){
      throw Error("这条错因已经保存。");
    }
    s.findings.push({selected,cause,proof,fix});
    s.confirmed=false;s.cause=s.proof=s.fix="";
    s.selected=s.turns.findLastIndex(eligible);
  }
  function questionInfo(s,index){
    const prior=s.turns.slice(0,index);
    const from=prior.findLastIndex(transfer);
    const scope=prior.slice(Math.max(0,from));
    const first=!scope.some(t=>t.kind==="student");
    const helped=scope.some(t=>!["open","student","follow","boundary","transfer","scenario"].includes(t.kind));
    return (from>=0?"迁移 · ":"")+(first?"首答":"再答")+(helped?" · 已看帮助":" · 未用帮助");
  }
  // Human-authored controls only for a verified excerpt of the built-in project.
  // Select a question from the latest assertion without grading the assertion.
  function control(s,code,mode){
    if(!["follow","diagnose","transfer"].includes(mode)||code.path!=="forge/smart.py")return null;
    const lines=code.snippet.split("\n");
    const page=lines.findIndex(t=>t.includes("len(rows)!=min(PAGE,count-offset)"));
    const unique=lines.findIndex(t=>t.includes("pid in ids or uid in unique"));
    const prior=s.turns.findLast(t=>t.kind==="student");
    if(!prior||s.turns.some(transfer)&&mode==="diagnose")return null;
    const claim=[prior.text,prior.thought,prior.did].join("\n");
    if(mode==="follow"){
      if(s.turns.some(transfer)||s.turns.some(t=>t.kind==="boundary")||page<0)return null;
      if(!/(?:transaction|roll\s*back|sqlite|事务|回滚)/i.test(prior.text))return null;
      const ref=/sqlite/i.test(prior.text)?"SQLite":"a transaction";
      return {kind:"boundary",line:code.start+page,
        text:"You mentioned "+ref+". What trace would show whether a short page ever reaches a database write?"};
    }
    const completeness=/transaction|roll\s*back|sqlite|partial|missing|incomplete|事务|回滚|缺页|漏掉|不完整/i.test(claim);
    const duplicate=/\b[pu]id\b|duplicat|overlap|unique|冲突|重复|去重|唯一/i.test(claim);
    const isPage=page>=0&&(completeness||!duplicate||unique<0);
    const pos=isPage?page:unique;
    if(pos<0)return null;
    const line=code.start+pos;
    if(mode==="diagnose"){
      const text=isPage?
        "核对两件事。是谁对比了应收行数和实收行数？如果接口声明 9 条却只返回 8 条，在这段代码里会走到哪里？\n"+
        "这里的长度检查发生在读取列表时。这段代码能说明缺页被拒绝，却不能证明数据库执行了回滚。对比实验里缺页和完整响应的详情请求次数与提交状态。":
        "对照两组输入。一组只有 pid 相同，另一组只有 uid 相同。这里用 or 连接两次成员检查，任一命中都会进入异常分支。"+
        "当前的缺页实验没有制造重复编号，不能用它证明去重行为。";
      return {kind:"check",line,text};
    }
    const choices=isPage?[
      "An inventory feed promises 40 products but sends 39 with a successful response. A single database transaction can store all 39. What would you check before marking the absent product as discontinued?",
      "A weather station reports 24 hourly readings, but sends two for 09:00 and none for 10:00. What would you test before publishing a daily average?"
    ]:[
      "A concert scanner sees two tickets with different order numbers but the same seat code. What rule would you choose to prevent double admission without rejecting a legitimate replacement?",
      "Two warehouse shipments have the same tracking number but different parcel IDs. How would you test whether rejecting the second shipment loses valid data?"
    ];
    const text=choices.find(q=>!s.turns.some(t=>t.text===q));
    return text?{kind:"scenario",line,text}:null;
  }
  function history(s,action){
    const cut=s.turns.findLastIndex(transfer);
    // Never use model explanations or lab summaries as a factual source for
    // later explanations. Keep the learner's own words and actual questions.
    let turns=s.turns.slice(Math.max(0,cut)).filter(t=>
      ["open","student","follow","boundary","transfer","scenario"].includes(t.kind));
    if(["answer","hint","counter","diagnose","experiment","teach"].includes(action)){
      const from=turns.findLastIndex(t=>t.kind==="student");
      if(from>=0)turns=turns.slice(from);
    }
    const first=turns.find(t=>t.kind==="student"),recent=turns.slice(-6);
    if(first&&!recent.includes(first))recent.unshift(first);
    let left=3000;
    const rows=[];
    for(const t of recent.reverse()){
      if(left<80)break;
      const role=t.kind==="student"?"student":"coach";
      const extra=t.thought||t.did?"\n思路 "+t.thought+"\n操作 "+t.did:"";
      const limit=Math.min(left,role==="student"?1600:650);
      const text=(t.text+extra).slice(0,limit).replace(/[\ud800-\udbff]$/,"");
      rows.unshift({role,text});left-=text.length;
    }
    return rows;
  }
  function request(s,code,job,action){
    const related=code.related;
    if(action!=="transfer"&&s.turns.some(transfer)){
      return {action,level:s.level,path:"",start:1,snippet:"scenario",job:"",angle:"flow",
        related:null,claim:"",scenario:true,history:history(s,action)};
    }
    return {action,level:s.level,path:code.path,start:code.start,snippet:code.snippet,
      angle:s.angle,claim:s.claim,
      related:related?{path:related.path,start:related.start,snippet:related.snippet}:null,
      scenario:false,
      job:job?(jobs[job.area]+" "+(job.optional?"可选方向 ":"")+job.quote).slice(0,600).replace(/[\ud800-\udbff]$/,""):"",
      history:history(s,action)};
  }
  const exact=(x,keys)=>x&&typeof x==="object"&&!Array.isArray(x)&&
    Object.keys(x).sort().join(" ")===keys.split(" ").sort().join(" ");
  const level=x=>Number.isInteger(x)&&x>=1&&x<=5;
  function validSession(s){
    if(!exact(s,"at path start end digest level job area date turns draft thought did cause fix proof confirmed related angle claim selected findings")||
      !Number.isSafeInteger(s.at)||s.at<=0||s.at>8640000000000000||!allowed(s.path)||!level(s.level)||
      !Number.isInteger(s.start)||s.start<1||s.start>500000||!Number.isInteger(s.end)||s.end<s.start||s.end-s.start>=48||
      !validText(s.digest,64)||!/^[a-f0-9]{64}$/.test(s.digest)||
      !validText(s.job,150)||!validText(s.date,10)||!validText(s.area,12)||!validText(s.claim,450)||
      typeof s.angle!=="string"||!Object.hasOwn(angles,s.angle)||
      (s.job?!Object.hasOwn(jobs,s.area)||!/^\d{4}-\d\d-\d\d$/.test(s.date):s.area!==""||s.date!=="")||
      !Object.entries(caps).every(([k,n])=>validText(s[k],n))||!Array.isArray(s.turns)||
      !Number.isInteger(s.selected)||(s.selected!==-1&&!eligible(s.turns[s.selected]))||
      !Array.isArray(s.findings)||!s.findings.every(f=>exact(f,"selected cause proof fix")&&
        Number.isInteger(f.selected)&&complete({...f,turns:s.turns}))||
      typeof s.confirmed!=="boolean"||(s.confirmed&&!complete(s)))return false;
    const b=s.related;
    if(b!==null&&(!exact(b,"path start end digest")||!allowed(b.path)||!Number.isInteger(b.start)||b.start<1||
       b.start>500000||!Number.isInteger(b.end)||b.end<b.start||b.end-b.start>=14||
       !validText(b.digest,64)||!/^[a-f0-9]{64}$/.test(b.digest)))return false;
    const firstScenario=s.turns.findIndex(transfer);
    return s.turns.every((t,i)=>exact(t,"kind text line level thought did")&&level(t.level)&&
      typeof t.kind==="string"&&Object.hasOwn(labels,t.kind)&&validText(t.text,1600)&&t.text.trim()&&
      validText(t.thought,800)&&validText(t.did,800)&&Number.isInteger(t.line)&&
      (["student","read","lab"].includes(t.kind)?t.line===0:
        t.line>=s.start&&t.line<=s.end||b&&-t.line>=b.start&&-t.line<=b.end||
        firstScenario>=0&&i>firstScenario&&t.line===0));
  }
  function restore(raw){
    if(typeof raw!=="string"||raw.length>4000000)throw Error("记录过大");
    const book=JSON.parse(raw);
    if(book?.version===1&&Array.isArray(book.sessions)){
      for(const s of book.sessions){
        if(!Object.hasOwn(s,"related")&&!Object.hasOwn(s,"angle")&&!Object.hasOwn(s,"claim")){
          Object.assign(s,{related:null,angle:"flow",claim:""});
        }
        if(!Object.hasOwn(s,"selected")&&!Object.hasOwn(s,"findings")&&Array.isArray(s.turns)){
          s.selected=s.turns.findIndex(eligible);s.findings=[];
          if(s.selected===-1&&s.confirmed===true)s.confirmed=false;
        }
      }
    }
    if(!exact(book,"version current sessions")||book.version!==1||!Array.isArray(book.sessions)||
       !book.sessions.every(validSession)||new Set(book.sessions.map(s=>s.at)).size!==book.sessions.length||
       (book.current!==0&&!book.sessions.some(s=>s.at===book.current)))throw Error("记录格式错误");
    return book;
  }
  function notebook(storage){
    let previous=null,blocked=false,book=blank();
    try{
      previous=storage.getItem(key);
      if(previous!==null)book=restore(previous);
    }catch{blocked=true;}
    return {book,blocked,save(){
      if(blocked)throw Error("无法读取记录，当前仅保存在页面内。请先导出本轮记录。");
      const raw=JSON.stringify(book);
      restore(raw);
      if(storage.getItem(key)!==previous)throw Error("另一个窗口已改动记录。请先导出本页，再刷新。");
      storage.setItem(key,raw);previous=raw;
    }};
  }
  return {key,levels,labels,jobs,angles,caps,allowed,safeCode,read,symbols,excerpt,indexFiles,links,fingerprint,begin,
          record,questionInfo,history,request,restore,notebook,control,transfer,eligible,complete,pin,blind};
})();
if(typeof module!=="undefined")module.exports=CoachCore;
