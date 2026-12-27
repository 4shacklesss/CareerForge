"use strict";
// Browser-only transfer review. No attachment reader and no network access.
// A file can be inspected independently of a merge. The only writes are an
// explicitly confirmed merge or undo, both guarded against stale local state.
function backupPanel({$,el,index,draw,today,download,get,commit,canWrite,onOpen}){
  const panel=$("backup"),review=$("restoreReview"),pageSize=10;
  const grades={year:"2027 年 · 月份待定",spring:"春季",summer:"夏季",fall:"秋季",dec:"12 月"};
  const names={status:"状态",date:"投递日期",resume:"简历版本",note:"备注"};
  let pending=null,undo=null,loading=0,auditing=0;
  const result=message=>{$("result").textContent=message;};
  function counts(state){
    const rows=Object.values(state.records),n=key=>rows.filter(row=>row.status===key).length;
    return "已投 "+n("applied")+" · 待投 "+n("saved")+" · 暂缓 "+n("later")+
      " · 浏览 "+Object.keys(state.visits).length;
  }
  function updateCounts(){$("backupCount").textContent=counts(get());}
  function saveCopy(data,prefix){
    download(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}),prefix+today()+".backup.json");
  }
  function cancel(){
    loading++;
    pending=null;
    review.hidden=true;
    $("conflictList").replaceChildren();
    $("restore").value="";
    $("import").disabled=false;
  }
  function reset(){
    cancel();
    undo=null;
    auditing++;
    $("auditSummary").replaceChildren();
    $("auditSummary").hidden=true;
    $("backupFiles").value="";
    $("auditFiles").disabled=false;
    $("undoRestore").hidden=true;
    result("");
  }
  $("settings").onclick=()=>{
    reset();updateCounts();onOpen();panel.showModal();panel.scrollTop=0;
  };
  $("close").onclick=()=>{reset();panel.close();};
  panel.oncancel=reset;
  $("toProfileBackup").onclick=async()=>{
    $("close").click();
    await $("personal").onclick();
    $("goTransfer").click();
  };
  $("export").onclick=()=>{
    saveCopy(get(),"jobSeeker-");
    result("已请求下载，请确认记录备份保存在私人目录。");
  };

  const recordLimit=12*1024*1024,profileLimit=32*1024*1024;
  async function readFile(file,allowProfile){
    if(!file.size||file.size>(allowProfile?profileLimit:recordLimit))throw new Error("size");
    const text=await file.text(),raw=JSON.parse(text);
    if(raw?.format==="careerforge.profile.v1"){
      if(!allowProfile)throw new Error("profile");
      return {profile:Portfolio.validate(raw)};
    }
    if(file.size>recordLimit)throw new Error("size");
    return {records:Forge.read(text)};
  }
  $("auditFiles").onclick=()=>$("backupFiles").click();
  $("backupFiles").onchange=async()=>{
    const files=Array.from($("backupFiles").files||[]);
    if(!files.length)return;
    const ticket=++auditing,box=$("auditSummary");
    $("auditFiles").disabled=true;
    box.replaceChildren(el("p","","正在检查文件格式与记录…"));box.hidden=false;
    try{
      if(files.length>2)throw new Error("count");
      let records=null,profile=null;
      for(const file of files){
        const item=await readFile(file,true);
        if(ticket!==auditing)return;
        if(item.records?records:profile)throw new Error("duplicate");
        if(item.records)records=item.records;
        else profile=item.profile;
      }
      box.replaceChildren(el("strong","","结构检查通过，未导入"));
      if(records)box.append(el("p","","求职记录 · "+counts(records)));
      if(profile)box.append(el("p","","个人资料 · "+profile.entries.length+" 条经历 · "+profile.files.length+
        " 份简历 · "+profile.links.length+" 个链接"));
      if(records&&profile){
        const used=new Set(Object.values(records.records).map(row=>row.resume).filter(Boolean));
        const labels=new Set(profile.files.map(file=>file.label));
        const unmatched=[...used].filter(name=>!labels.has(name));
        if(used.size)box.append(el("p","","引用 "+used.size+" 个简历版本名，"+unmatched.length+
          " 个未找到同名文件。手填版本名也会计入。"));
      }
      box.append(el("small","","检查格式、字段和文件头。请另外核对内容与文件来源。"));
    }catch(e){
      if(ticket===auditing)box.replaceChildren(el("p","verifyFact",
        e.message==="count"||e.message==="duplicate"?"每次最多选择一份求职记录和一份个人资料。":
        "文件不完整、格式不兼容或超过大小限制。请分别检查两份原始备份。未修改本机数据。"));
    }finally{
      if(ticket===auditing){$("auditFiles").disabled=false;$("backupFiles").value="";}
    }
  };

  function decision(){
    if(!pending)return;
    const {plan,replace,base,data}=pending;
    const grad=$("useGrad").checked&&base.grad!==data.grad;
    const pause=base.remember&&!data.remember;
    const visits=$("useVisits").checked?plan.visits.length:0;
    const n=plan.additions.length+replace.size+visits+Number(grad)+Number(pause);
    $("restoreDecision").textContent="将新增 "+plan.additions.length+" 条，替换 "+replace.size+
      " 条，保留 "+(plan.conflicts.length-replace.size)+" 条本机冲突记录，更新 "+visits+" 条浏览记录。"+
      (grad?"同步毕业季。":"")+(!canWrite()?"本机暂时无法写入，可单独导出合并副本。":"");
    $("applyRestore").disabled=!n||!canWrite();
  }
  function compare(row,fields,title){
    const cell=el("div","recordSide");
    cell.append(el("strong","",title));
    for(const key of fields){
      const value=key==="status"?Forge.tabs[row.status]:row[key]||"（空）";
      cell.append(el("small","",names[key]),el("p","",value));
    }
    return cell;
  }
  function renderPage(page){
    const {plan,base,data,replace}=pending,box=$("conflictList");
    const pages=Math.ceil(plan.conflicts.length/pageSize);
    pending.page=page;
    $("conflicts").hidden=!pages;
    $("conflictPages").hidden=pages<2;
    $("prevConflict").disabled=page===0;
    $("nextConflict").disabled=page+1>=pages;
    $("conflictPage").textContent=(page+1)+" / "+pages;
    box.replaceChildren();box.scrollTop=0;
    box.setAttribute("data-single",String(plan.conflicts.length===1));
    for(const {key,fields} of plan.conflicts.slice(page*pageSize,(page+1)*pageSize)){
      const j=index.get(key),a=base.records[key],b=data.records[key];
      const block=el("section","mergeRow");
      const label=el("label","useBackup"),pick=el("input");
      pick.type="checkbox";pick.checked=replace.has(key);
      pick.onchange=()=>{if(pick.checked)replace.add(key);else replace.delete(key);decision();};
      label.append(pick,el("span","","采用备份 · "+(j?j.company+" · "+j.title:"未收录职位")));
      const diff=el("details","changeDetails");
      diff.append(el("summary","",Forge.tabs[a.status]+" → "+Forge.tabs[b.status]+" · "+
        fields.map(k=>names[k]).join("、")+"有差异"));
      const sides=el("div","changeSides");
      sides.append(compare(a,fields,"本机"),compare(b,fields,"备份"));
      diff.append(sides);
      block.append(label,el("small","",key),diff);
      box.append(block);
    }
  }
  function preview(base,data){
    const plan=Forge.importPlan(base,data);
    const absent=Object.keys(data.records).filter(key=>!index.has(key)).length;
    pending={base,data,plan,absent,page:0,replace:new Set()};
    $("restoreSummary").textContent="新增 "+plan.additions.length+" 条 · 相同 "+plan.same.length+" 条 · 存在差异 "+
      plan.conflicts.length+" 条。"+(absent?absent+" 条对应岗位不在当前快照，记录仍可保留。":"");
    $("useGrad").checked=base.grad==="year"&&data.grad!=="year";
    $("gradOption").hidden=$("useGrad").disabled=base.grad===data.grad;
    $("gradChoice").textContent="使用备份毕业季 "+grades[data.grad]+"（本机为 "+grades[base.grad]+"）";
    $("visitOption").hidden=$("useVisits").disabled=plan.visits.length===0;
    $("useVisits").checked=plan.visits.length>0&&base.remember&&data.remember;
    $("visitChoice").textContent="合并 "+plan.visits.length+" 条新增或较新的浏览记录";
    $("rememberChoice").hidden=base.remember&&data.remember;
    $("rememberChoice").textContent="本机或备份曾暂停浏览记录，合并后保持暂停。可在“最近看过”里开启。";
    $("undoRestore").hidden=true;
    renderPage(0);decision();
    review.hidden=false;
    review.scrollIntoView({block:"nearest"});
  }
  function merged(){
    return Forge.merge(pending.base,pending.data,{
      replace:pending.replace,grad:$("useGrad").checked,visits:$("useVisits").checked
    });
  }
  $("useGrad").onchange=$("useVisits").onchange=decision;
  $("prevConflict").onclick=()=>{if(pending&&pending.page>0)renderPage(pending.page-1);};
  $("nextConflict").onclick=()=>{
    if(pending&&(pending.page+1)*pageSize<pending.plan.conflicts.length)renderPage(pending.page+1);
  };
  $("cancelRestore").onclick=()=>{cancel();$("undoRestore").hidden=!undo;result("已取消导入，本机记录未变。");};
  $("downloadRestore").onclick=()=>{
    if(!pending)return;
    saveCopy(merged(),"jobSeeker-merged-");
    result("已请求下载合并副本，未修改本机记录。");
  };
  $("applyRestore").onclick=()=>{
    if(!pending||$("applyRestore").disabled)return;
    const {base,replace,absent}=pending;
    if(replace.size&&!confirm("将用备份替换选中的 "+replace.size+" 条本机记录，未勾选的冲突记录保留。确认继续吗？"))return;
    const next=merged();
    if(!commit(base,next)){
      result("写入未完成，本次没有覆盖本机记录。请核对其他窗口和可用空间，可先导出合并副本。");
      return;
    }
    undo={before:base,after:next};
    cancel();updateCounts();draw();
    $("undoRestore").hidden=false;
    result("已合并并保存。"+(absent?absent+" 条岗位不在当前快照，已保留记录。":"")+"关闭窗口前可撤销本次合并。");
    $("undoRestore").scrollIntoView({block:"nearest"});
  };
  $("undoRestore").onclick=()=>{
    if(!undo)return;
    if(!commit(undo.after,undo.before)){
      result("无法安全撤销，可能另一个窗口已写入新内容。没有覆盖当前记录。");
      return;
    }
    undo=null;$("undoRestore").hidden=true;
    updateCounts();draw();result("已撤销本次合并。");
  };
  $("import").onclick=()=>$("restore").click();
  $("restore").onchange=async()=>{
    const file=$("restore").files[0];
    if(!file)return;
    cancel();
    $("undoRestore").hidden=!undo;
    const ticket=++loading,base=get();
    $("import").disabled=true;
    result("正在检查求职记录…");
    try{
      const {records}=await readFile(file,false);
      if(ticket!==loading)return;
      result("");
      preview(base,records);
    }catch(e){
      if(ticket!==loading)return;
      result(e.message==="profile"?"这是个人资料备份，请点“前往资料备份”。":
        "无法读取，请使用本应用导出的完整求职记录 JSON 文件（最大 12 MiB）。");
    }finally{
      if(ticket===loading){$("restore").value="";$("import").disabled=false;}
    }
  };
}
