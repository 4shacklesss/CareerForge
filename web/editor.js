"use strict";
function profileEditor({$,el,btn,toast,today,download,refresh}){
  const tabs=["Basic","Files","Entries","Transfer"];
  const panel=$("profile");
  $("readerTitle").textContent=ResumeReader.version?
    "本地读取与许可说明 · PDF.js "+ResumeReader.version:"本地读取说明 · PDF 模块暂不可用";
  $("readerLicense").textContent=ResumeReader.license?"Copyright Mozilla Foundation\n"+ResumeReader.license:"";
  let profile=Portfolio.empty(),draft,revision=0,store,dirty=false,busy=false,unavailable=false;
  const status=(message,bad=false)=>{
    $("pstatus").textContent=message;
    $("pstatus").className=bad?"problem":"";
  };
  function pages(section){
    for(const key of tabs){
      $("go"+key).setAttribute("aria-pressed",String(section===key));
      $("p"+key).hidden=section!==key;
    }
    $("profileBody").scrollTop=0;
  }
  for(const key of tabs)$("go"+key).onclick=()=>pages(key);
  const changed=()=>{
    dirty=true;
    status("修改待保存"+(unavailable?" · 当前仅本页有效":""));
  };
  const review=resumeReview({el,btn,status,changed,redraw:drawFiles,insert:(key,value)=>{
    if(key==="entry"){
      if(value.length>3000||draft.entries.length>=100){
        status("每条经历最多 3000 字，共 100 条。请缩短选区或整理经历。",true);return;
      }
      draft.entries.unshift({type:"项目",title:"",org:"",when:"",body:value});
      drawRows("entries");changed();
      status("已摘录到个人经历。请确认或关闭核对区，到个人经历补充标题和类型。");
    }else if(key==="school"||key==="degree"){
      if(value.length>Portfolio.fields[key]||/[\r\n]/.test(value)){
        status("请选择单行文字，最多 "+Portfolio.fields[key]+" 字。",true);return;
      }
      if(draft[key]&&!confirm("替换基础资料中的原有内容？"))return;
      draft[key]=value;$("p"+key).value=value;changed();
      status("已填入基础资料草稿，保存前可以修改。");
    }
  }});
  function populate(){
    $("versions").replaceChildren();
    for(const file of profile.files){
      const option=el("option","",file.label===profile.primary?"默认简历":file.name);
      option.value=file.label;
      $("versions").append(option);
    }
  }
  // Loading must not replace uncommitted notes in the job detail panel.
  const ready=(async()=>{
    try{
      store=await Portfolio.open();
      const saved=await store.load();
      const loaded=Portfolio.validate(saved.profile);
      revision=saved.revision;
      profile=loaded;
      populate();
      refresh();
    }catch{unavailable=true;store=null;}
  })();
  function clearFile(){
    $("resumeFile").value="";
    $("resumeLabel").value="";
  }
  function show(data){
    review.reset();
    draft=structuredClone(data);
    for(const key of Object.keys(Portfolio.fields))$("p"+key).value=draft[key];
    clearFile();
    drawRows("links");
    drawRows("entries");
    drawFiles();
  }
  function snapshot(){
    if(review.active()){pages("Files");review.requireClosed();}
    if($("resumeFile").files?.length||$("resumeLabel").value.trim()){
      pages("Files");
      throw new Error("请先将简历加入列表，或清空文件和版本名。");
    }
    return Portfolio.validate(draft);
  }
  function rowInput(item,key,label,max,hint="",type="input"){
    const wrap=el("label","",label);
    const input=el(type);
    if(type==="select"){
      for(const t of Portfolio.types){
        const option=el("option","",t);option.value=t;input.append(option);
      }
    }else{
      input.maxLength=max;input.placeholder=hint;
      if(type==="textarea")input.rows=4;
    }
    input.value=item[key];
    input.oninput=()=>{item[key]=input.value;changed();};
    wrap.append(input);
    if(key==="body")wrap.className="wide";
    return wrap;
  }
  function removeRow(key,i){
    if(!confirm("从当前草稿移除这项？保存资料后生效，已有岗位记录保持原样。"))return;
    draft[key].splice(i,1);
    changed();
    if(key==="files"){
      if(!draft.files.some(f=>f.label===draft.primary))draft.primary=draft.files[0]?.label||"";
      drawFiles();
    }else drawRows(key);
  }
  function drawRows(key){
    const links=key==="links",target=$(links?"linkRows":"entryRows");
    target.replaceChildren();
    if(!draft[key].length)target.append(el("p","vacant",links?"添加 GitHub、LinkedIn、个人网站或作品集。":"还没有经历，先试着记下一次自己解决的问题。"));
    draft[key].forEach((item,i)=>{
      const box=el("div",links?"pLink":"pEntry");
      const remove=btn("移除","quiet",()=>removeRow(key,i));
      if(links){
        box.append(rowInput(item,"label","名称",60,"GitHub"),rowInput(item,"url","链接",1024,"https://…"),remove);
      }else{
        const head=el("div","line");
        head.append(el("strong","","经历 "+(i+1)),remove);
        const grid=el("div","pgrid");
        grid.append(rowInput(item,"type","类别",0,"","select"),rowInput(item,"title","项目名或职位",120),
                    rowInput(item,"org","公司、学校或团队",140),rowInput(item,"when","时间",80,"起止时间"),
                    rowInput(item,"body","经历与成果",3000,"问题、你的行动、可验证的结果或相关链接","textarea"));
        box.append(head,grid);
      }
      target.append(box);
    });
  }
  function drawFiles(){
    $("resumeRows").replaceChildren();
    function whenClosed(action){
      if(busy)return;
      try{review.requireClosed();action();}
      catch(e){status(e.message,true);}
    }
    for(const [i,file] of draft.files.entries()){
      const row=el("div","pEntry");
      const tools=el("div","tools");
      const primary=file.label===draft.primary;
      const pick=btn(primary?"默认简历":"设为默认",primary?"current":"",()=>whenClosed(()=>{
        draft.primary=file.label;changed();drawFiles();
      }));
      pick.disabled=primary;
      tools.append(btn("读取并核对","readResume",()=>perform(()=>review.start(file,row))),
        btn("粘贴文字","",()=>perform(()=>review.start(file,row,true))),pick,btn("下载原件","",()=>{
        const bytes=Uint8Array.from(Portfolio.decode(file),c=>c.charCodeAt(0));
        download(new Blob([bytes],{type:"application/octet-stream"}),file.name);
      }),btn("移除","quiet",()=>whenClosed(()=>removeRow("files",i))));
      row.append(el("strong","",file.label),el("small","",file.name+" · "+Math.ceil(file.size/1024)+" KiB"),tools);
      if(file.evidence?.length){
        const checked=el("details","checkedResume");
        const names=file.evidence.map(n=>n.skill);
        checked.append(el("summary","","已核对 "+names.length+" 项 · "+names.slice(0,5).join("、")+(names.length>5?" 等":"")));
        for(const item of file.evidence){
          const evidence=el("div","resumeProof");
          evidence.append(el("strong","",item.skill),el("small","",item.source==="manual"?"来自粘贴":"来自文件"),
            el("p","ownQuote",item.quote));
          checked.append(evidence);
        }
        checked.append(btn("清除核对结果","quiet",()=>whenClosed(()=>{
          if(!confirm("只清除此版本的技术与摘录？保留文件原件，保存资料后生效。"))return;
          delete file.evidence;changed();drawFiles();
        })));
        row.append(checked);
      }
      $("resumeRows").append(row);
    }
  }
  for(const [key,n] of Object.entries(Portfolio.fields)){
    const input=$("p"+key);
    input.maxLength=n;
    input.oninput=()=>{draft[key]=input.value;changed();};
  }
  $("newLink").onclick=()=>{
    draft.links.push({label:"",url:""});drawRows("links");changed();
    $("linkRows").lastElementChild?.querySelector("input")?.focus();
  };
  $("newEntry").onclick=()=>{
    draft.entries.unshift({type:"项目",title:"",org:"",when:"",body:""});
    drawRows("entries");changed();
    $("entryRows").querySelector?.("input")?.focus();
  };
  $("resumeFile").onchange=()=>{
    const file=$("resumeFile").files[0];
    $("resumeLabel").value=file?file.name.replace(/\.(pdf|docx)$/i,"").slice(0,100):"";
    changed();
  };
  $("resumeLabel").oninput=changed;
  async function perform(action){
    if(busy)return;
    busy=true;
    $("profileBody").inert=true;
    $("saveProfile").disabled=true;
    try{await action();}
    catch(e){status(e instanceof Error?e.message:"操作失败，请检查文件与存储权限。",true);}
    finally{busy=false;$("profileBody").inert=false;$("saveProfile").disabled=false;}
  }
  $("addResume").onclick=()=>perform(async()=>{
    review.requireClosed();
    const file=$("resumeFile").files[0];
    if(!file)throw new Error("请先选择本机简历。");
    const entry=await Portfolio.attach(file,$("resumeLabel").value);
    const next=Portfolio.validate({...Portfolio.empty(),files:[...draft.files,entry],primary:draft.primary||entry.label});
    draft.files=next.files;
    draft.primary=next.primary;
    clearFile();drawFiles();changed();
    status("已加入列表。可点“读取并核对”，或直接保存资料。");
    $("resumeRows").lastElementChild?.scrollIntoView({block:"nearest"});
  });
  $("exportProfile").onclick=()=>perform(()=>{
    const data=snapshot();
    download(new Blob([JSON.stringify(data)],{type:"application/json"}),"careerforge-profile-"+today()+".backup.json");
    status("已请求下载，请确认明文备份保存到私人目录。");
  });
  $("importProfile").onclick=()=>$("profileBackup").click();
  $("profileBackup").onchange=()=>perform(async()=>{
    try{
      const file=$("profileBackup").files[0];
      if(!file)return;
      if(file.size>32*1024*1024)throw new Error("资料备份超过 32 MiB");
      const data=Portfolio.validate(JSON.parse(await file.text()));
      if(!confirm("导入 "+data.entries.length+" 条经历、"+data.files.length+" 份简历和个人信息，将替换当前草稿。保存前可以关闭并放弃。仅导入可信备份，继续吗？"))return;
      show(data);pages("Basic");changed();status("备份已载入，核对后请保存。");
    }finally{$("profileBackup").value="";}
  });
  $("personal").onclick=async()=>{
    await ready;
    show(profile);
    pages("Basic");
    dirty=false;
    status(unavailable?"浏览器存储不可用。仅本页有效，请导出资料。":"资料可选填，所有分类一起保存。",unavailable);
    $("saveProfile").textContent=unavailable?"仅在本页使用":"保存资料";
    panel.showModal();
  };
  function close(){
    panel.close();
    show(Portfolio.empty());
    draft=null;
    dirty=false;
  }
  $("closeProfile").onclick=()=>{
    if(!busy&&(!(dirty||review.active())||confirm("放弃本次未保存的修改？")))close();
  };
  panel.oncancel=e=>{e.preventDefault();$("closeProfile").onclick();};
  $("saveProfile").onclick=()=>perform(async()=>{
    const data=snapshot();
    if(store)revision=(await store.save(data,revision)).revision;
    profile=data;populate();refresh();close();
    toast(store?"个人资料已保存到此浏览器。":"仅本页有效，关闭前请导出个人资料。");
  });
  return {get:()=>profile,ready};
}
