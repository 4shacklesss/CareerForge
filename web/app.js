"use strict";
(() => {
  const $ = id=>document.getElementById(id);
  const {jobs,boards,syncs}=JSON.parse($("feed").textContent);
  const storageKey="careerforge:v1";
  const letters={verkada:"V",doordashusa:"DD",gofundme:"G",c3ascend:"C3",authenticinsurance:"A",ziprecruiter:"Z",scaleai:"S"};
  const kinds={"":"全部",intern:"实习",grad:"校招 / 初级"};
  const f={tab:"new",kind:"",area:"",search:"",order:"fit",sponsor:false,more:false};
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
  function warn(){
    writable=false;
    $("memory").hidden=false;
    $("memory").textContent="本页无法安全写入浏览器，可能有其他窗口已修改记录。新操作仅在本页有效，请在关闭前导出备份。";
  }
  try {
    lastSaved=localStorage.getItem(storageKey);
    if(lastSaved!==null) state=Forge.read(lastSaved);
  } catch {warn();}
  function persist(next){
    state=next;
    if(!writable) return;
    try {
      if(localStorage.getItem(storageKey)!==lastSaved) return warn();
      const serialized=JSON.stringify(state);
      localStorage.setItem(storageKey,serialized);
      lastSaved=serialized;
    } catch {warn();}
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
    const logo=el("span","monogram "+j.board,letters[j.board]);
    logo.setAttribute("aria-hidden","true");
    node.append(logo,el("strong","",j.company),el("span","type",kinds[j.kind]));
    return node;
  }
  function clearFilters(){
    f.kind=""; f.search=$("search").value=""; f.area=$("area").value="";
    f.sponsor=$("sponsor").checked=false; f.more=$("more").checked=false;
  }
  function setTab(key,focus=""){
    f.tab=key; selected=focus; clearFilters(); draw();
  }
  function drawNav(){
    $("nav").replaceChildren();
    $("heading").textContent={new:"岗位发现",saved:"待投清单",applied:"投递记录",later:"暂缓考虑"}[f.tab];
    for(const [key,label] of Object.entries(Forge.tabs)){
      const count=jobs.filter(j=>Forge.info(state,j.key).status===key && (key!=="new"||f.more||!(j.higher||j.missing))).length;
      const b=btn(label,"",()=>setTab(key));
      b.append(el("span","count",count));
      b.setAttribute("aria-pressed",String(f.tab===key)); $("nav").append(b);
    }
    $("kinds").replaceChildren();
    for(const [key,label] of Object.entries(kinds)){
      const b=btn(label,"",()=>{ f.kind=key; selected=""; draw(); });
      b.setAttribute("aria-pressed",String(f.kind===key)); $("kinds").append(b);
    }
  }
  function draw(){
    drawNav();
    $("grad").value=state.grad;
    $("extras").hidden=f.tab!=="new";
    const filtered=Forge.filter(jobs,state,f);
    const chosen=filtered.find(j=>j.key===selected)||filtered[0];
    selected=chosen?.key||"";
    $("summary").textContent=filtered.length+" 个岗位 · "+filtered.filter(j=>j.reviewed&&!j.changed&&!j.missing).length+" 个已核对原文";
    $("list").replaceChildren();
    for(const j of filtered){
      const b=btn("","card",()=>{
        selected=j.key;
        for(const row of $("list").children) row.setAttribute("aria-pressed",String(row===b));
        detail(j);
        if(matchMedia("(max-width: 850px)").matches) $("detail").scrollIntoView({block:"start"});
      });
      b.setAttribute("aria-pressed",String(selected===j.key));
      const head=el("span","line"); head.append(company(j),pill(j));
      const meta=el("span","meta");
      meta.append(el("span","location",j.location));
      if(j.visaQuote&&!j.missing) meta.append(el("span","visa","明确担保"));
      if(f.tab==="applied") meta.append(el("span","applied",Forge.info(state,j.key).date));
      b.append(head,el("strong","role",j.title),meta);
      $("list").append(b);
    }
    detail(chosen);
    if(!chosen){
      const box=el("div","empty");
      box.append(el("h2","","暂无符合条件的岗位"),el("p","",f.tab==="new"?"可以调整关键词或筛选条件。":"在岗位详情里更改状态后，就能在这里看到记录。"),
        btn(f.tab==="new"?"清除筛选":"回到发现","primary",()=>setTab("new")));
      $("list").append(box);
    }
  }
  function detail(j){
    const panel=$("detail");
    panel.replaceChildren();
    panel.hidden=!j;
    if(!j) return;
    panel.scrollTop=0;
    const row=Forge.info(state,j.key);
    const top=el("div","line");
    top.append(company(j),btn("返回列表","back",()=>$("list").scrollIntoView({block:"start"})),
               el("span","source",j.changed?"需重新核对":j.reviewed?"原文核对于 "+j.reviewed:"关键词初筛"));
    panel.append(top,el("h2","title",j.title),el("p","place",j.location+"　·　#"+j.id));
    if(j.missing||syncs[j.board]?.error) panel.append(el("p","notice",j.missing?"最近成功获取的列表中未找到该岗位，以下为历史资料。":"该公司最近一次更新失败，正在使用上次快照。"));
    const action=el("div","actions");
    const a=el("a","primary","查看官网 ↗");
    a.href=j.url; a.target="_blank"; a.rel="noopener noreferrer";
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
    panel.append(action);
    if(row.status==="applied") panel.append(form(j,row));
    const evidence=el("section","section");
    const label=el("div","line");label.append(el("h3","","岗位与毕业要求"),pill(j));
    evidence.append(label,el("p","",j.reason),el("p","",j.check));
    if(j.skills.length){
      const tags=el("div","tags");
      for(const t of j.skills) tags.append(el("span","tag",t));
      evidence.append(tags,el("small","","JD 提及的技术，部分可能是可选项。"));
    }
    for(const q of [j.dateQuote,j.quote]) if(q) evidence.append(el("blockquote","",q));
    panel.append(evidence);
    const visa=el("section","section");
    visa.append(el("h3","","工作许可与签证担保"));
    visa.append(el("p","",j.visaQuote?"该岗位明确提及提供签证担保，个人资格仍需另核。":"签证担保情况待核实。没有足够证据判断是否提供。"));
    for(const q of [j.visaQuote,j.authQuote]) if(q) visa.append(el("blockquote","",q));
    visa.append(el("small","","OPT / STEM OPT 具体条件未核实。以公司原文及个人情况为准。"));
    panel.append(visa);
    if(row.status!=="applied") panel.append(form(j,row));
    panel.append(el("p","stamp","Greenhouse　·　最近见到 "+date(j.last)+(j.published?"　·　首发 "+j.published:"")));
  }
  function form(j,row){
    const group=el("section","section record");
    const title=el("div","line");
    const saved=el("small","","");
    title.append(el("h3","",row.status==="applied"?"已投递 · 手动记录":"我的准备记录"),saved);
    group.append(title);
    const fields=el("div","fields");
    function field(name,key,type,limit){
      const label=el("label","",name);
      const input=el(type==="area"?"textarea":"input");
      if(type!=="area") input.type=type;
      input.value=row[key];
      if(type==="date") input.max=today();
      else input.maxLength=limit;
      input.placeholder=key==="resume"?"如 backend-v2":key==="note"?"记录要核对的条件、后续动作或官网回执":"";
      input.oninput=()=>{
        if(type==="date"&&(!input.value||!input.validity.valid)){saved.textContent="请填写有效日期";return;}
        record(j,{[key]:input.value});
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
    group.append(fields,field("备注","note","area",1500));
    return group;
  }
  function sources(){
    const dates=jobs.map(j=>j.last).sort();
    const failed=Object.values(syncs).filter(s=>s.error).length;
    $("runinfo").textContent=Object.keys(boards).length+" 家公司　·　"+jobs.length+" 条记录　·　最近数据 "+date(dates.at(-1))+(failed?"　·　"+failed+" 家更新失败":"");
    for(const [key,name] of Object.entries(boards)){
      const s=syncs[key];
      const line=el("div","line");
      const status=s ? (s.error?"更新失败，保留旧数据 · "+s.error:"最近成功 "+date(s.success)) : "离线原文快照";
      line.append(el("strong","",name),el("span","",status)); $("sources").append(line);
    }
  }
  for(const id of ["search","area","order","sponsor","more"]){
    $(id).oninput=()=>{ f[id]=$(id).type==="checkbox"?$(id).checked:$(id).value; selected=""; draw(); };
  }
  $("grad").onchange=()=>{persist({...state,grad:$("grad").value}); selected=""; draw();};
  $("settings").onclick=()=>{$("result").textContent=""; $("backup").showModal();};
  $("close").onclick=()=>$("backup").close();
  $("export").onclick=()=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:"application/json"}));
    const link=el("a"); link.href=url; link.download="careerforge-"+today()+".backup.json";
    document.body.append(link); link.click(); link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),5000);
  };
  $("import").onclick=()=>$("restore").click();
  $("restore").onchange=async()=>{
    const file=$("restore").files[0];
    if(!file) return;
    try{
      if(file.size>5000000) throw new Error("文件超过 5 MB");
      const data=Forge.read(await file.text());
      const keys=Object.keys(data.records);
      const overlap=keys.filter(k=>Object.hasOwn(state.records,k)).length;
      if(!confirm("合并 "+keys.length+" 条记录，并恢复毕业设置。将用备份覆盖其中 "+overlap+" 条同编号记录。继续吗？")) return;
      persist({...data,records:{...state.records,...data.records}});
      const absent=keys.filter(k=>!jobs.some(j=>j.key===k)).length;
      $("result").textContent="已合并。"+(absent?absent+" 条对应岗位不在当前快照中，记录已保留。":"")+(writable?"":"当前仅在本页有效。");
      draw();
    }catch{$("result").textContent="无法读取该备份，请选择本应用导出的完整 JSON 文件（最大 5 MB）。";}
    finally{$("restore").value="";}
  };
  sources();
  draw();
})();
