"use strict";
// The profile is a separate private document. Never put its contents in the job feed.
const Portfolio=(()=>{
  const matcher=typeof module!=="undefined"?require("./match.js"):Matching;
  const limit=5*1024*1024;
  const fields={name:80,email:160,phone:48,city:100,school:140,degree:140,skills:600};
  const types=["项目","实习","工作","课程","活动","其他"];
  function empty(){
    return {format:"careerforge.profile.v1",...Object.fromEntries(Object.keys(fields).map(k=>[k,""])),
      links:[],entries:[],files:[],primary:""};
  }
  function check(ok,message="资料格式有误，请检查内容"){
    if(!ok)throw new Error(message);
  }
  function str(value,max,required=false){
    check(typeof value==="string" && value.length<=max && !value.includes("\0"));
    const s=value.trim();
    check(!required||s.length,"请补全已添加的名称或标题");
    return s;
  }
  function address(value){
    const url=str(value,1024);
    const message="链接须为完整的 https:// 网址，不能包含用户名或密码";
    check(/^https:\/\/[^/\s\\]/i.test(url)&&!/[\\\s\x00-\x1f]/.test(url),message);
    let parsed;
    try{parsed=new URL(url);}catch{throw new Error(message);}
    check(parsed.protocol==="https:"&&!parsed.username&&!parsed.password,message);
    return url;
  }
  function filename(name){
    const file=str(name,180,true);
    check(!/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(file)&&/\.(pdf|docx)$/i.test(file),
          "请选择文件名有效的 PDF 或 DOCX 简历");
    return file;
  }
  function decode(file){
    const name=filename(file.name);
    check(typeof file.data==="string"&&file.data.length<=4*Math.ceil(limit/3),"简历过大或格式错误");
    let binary;
    try{binary=atob(file.data);}catch{throw new Error("简历编码已损坏");}
    check(binary.length<=limit && binary.length===file.size &&
          binary.startsWith(/\.pdf$/i.test(name)?"%PDF-":"PK\x03\x04"),"简历文件头或大小与格式不符");
    return binary;
  }
  async function attach(file,version){
    const name=filename(file.name);
    check(file.size>0&&file.size<=limit,"每份简历须大于 0 且不超过 5 MiB");
    const bytes=new Uint8Array(await file.arrayBuffer());
    let binary="";
    for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
    const entry={name,label:str(version,100,true),size:file.size,data:btoa(binary)};
    decode(entry);
    return entry;
  }
  function evidence(list){
    check(Array.isArray(list)&&list.length<=100,"简历核对记录格式错误");
    const seen=new Set();
    return list.map(item=>{
      const skill=str(item?.skill,60,true),quote=str(item?.quote,220,true);
      check(["file","manual"].includes(item?.source)&&!seen.has(skill)&&
        matcher.resumeCandidates(quote).some(n=>n.skill===skill),"简历技术与文字不一致，请核对备份");
      seen.add(skill);
      return {skill,quote,source:item.source};
    });
  }
  function validate(doc){
    const out=empty();
    check(doc?.format===out.format,"请选择 jobSeeker 个人资料备份，旧版备份也可使用");
    for(const [k,max] of Object.entries(fields)) out[k]=str(doc[k],max);
    check(!out.email||/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email),"请核对邮箱格式");
    check(Array.isArray(doc.links)&&doc.links.length<=30,"个人链接最多 30 条");
    out.links=doc.links.map(l=>({label:str(l.label,60,true),url:address(l.url)}));
    check(Array.isArray(doc.entries)&&doc.entries.length<=100,"经历最多 100 条");
    out.entries=doc.entries.map(e=>{
      check(types.includes(e.type),"经历类型无效");
      return {type:e.type,title:str(e.title,120,true),org:str(e.org,140),when:str(e.when,80),body:str(e.body,3000)};
    });
    check(Array.isArray(doc.files)&&doc.files.length<=20,"简历最多 20 份");
    let total=0;
    const names=new Set();
    out.files=doc.files.map(f=>{
      const label=str(f.label,100,true);
      check(!names.has(label.toLowerCase()),"简历版本名已存在，请区分不同版本");
      names.add(label.toLowerCase());
      total+=decode(f).length;
      check(total<=limit*4,"简历合计最多 20 MiB");
      const entry={name:filename(f.name),label,size:f.size,data:f.data};
      if("evidence" in f)entry.evidence=evidence(f.evidence);
      return entry;
    });
    out.primary=str(doc.primary,100);
    check(out.files.length?out.files.some(f=>f.label===out.primary):!out.primary,"默认简历与文件列表不符");
    return out;
  }
  // Compare and replace within one read-write transaction. Resolve only after durable commit.
  function transaction(db,next,expected){
    return new Promise((resolve,reject)=>{
      const tx=db.transaction("documents",next?"readwrite":"readonly");
      const store=tx.objectStore("documents");
      const read=store.get("personal");
      let result,conflict;
      read.onsuccess=()=>{
        result=read.result??{revision:0,profile:empty()};
        if(!next)return;
        if(result.revision!==expected){
          conflict=new Error("另一窗口已修改资料。请先导出草稿，再刷新页面核对。");
          tx.abort();
          return;
        }
        result={revision:expected+1,profile:next};
        store.put(result,"personal");
      };
      tx.onabort=()=>reject(conflict||new Error("本地写入失败，请检查浏览器权限和剩余空间。"));
      tx.oncomplete=()=>resolve(result);
    });
  }
  async function open(){
    const db=await new Promise((resolve,reject)=>{
      const request=indexedDB.open("careerforge-personal",1);
      request.onupgradeneeded=()=>request.result.createObjectStore("documents");
      request.onsuccess=()=>resolve(request.result);
      request.onerror=request.onblocked=()=>reject(new Error("无法打开资料库"));
    });
    db.onversionchange=()=>db.close();
    return {load:()=>transaction(db),save:(profile,revision)=>transaction(db,validate(profile),revision)};
  }
  function common(skills,tags){
    const listed=new Set(skills.toLowerCase().split(/[,，;；、\n]/).map(v=>v.trim()).filter(Boolean));
    return tags.filter(t=>listed.has(t.toLowerCase().trim()));
  }
  return {empty,validate,attach,decode,fields,types,open,transaction,common};
})();
if(typeof module!=="undefined")module.exports=Portfolio;
