"use strict";
function handoffPanel({$,el,btn,download,date}){
  const dialog=$("handoff"),body=$("handoffBody"),note=$("handoffNote");
  const guide="下载后，把文件交给 CareerForge Skill，再选一个自己的项目。";
  function preview(packet,groups,localDay){
    const {job,evidence}=packet;
    const heading=el("div","packetFacts");
    const observed=localDay===job.observedOn?"最近见到 "+job.observedOn+"（原始记录日期）":
      "原始记录日期 "+job.observedOn+" · 本机日期 "+localDay+"（时区不同，仅导出原始日期）";
    heading.append(el("strong","",job.title),el("span","",job.company+" · "+job.location),
      el("small","packetDate",job.source+" · "+observed),
      el("small","packetUrl",job.url));
    body.replaceChildren(heading);
    if(!evidence.length){
      body.append(el("p","packetEmpty","仅有岗位信息。暂无可核对的职责或技术摘录，请自行补充招聘原文。"));
    }
    for(const [quote,rows] of groups){
      const entry=el("div","packetEntry");
      const labels=el("div","packetLabels");
      for(const {topic,kind} of rows){
        const label=topic==="technology"?"技术 · "+Matching.types[kind]:
          Forge.areaNames[topic]+(kind==="work"?" · 工作职责":" · 可选方向，分组待确认");
        labels.append(el("small",kind==="option"?"optional":"",label));
      }
      entry.append(labels,el("blockquote","",quote));
      body.append(entry);
    }
    note.textContent=guide;
    $("handoffDownload").onclick=()=>{
      if(!dialog.open)return;
      const file=new Blob([JSON.stringify(packet,null,2)],{type:"application/json"});
      const id=job.url.slice(job.url.lastIndexOf("/")+1);
      download(file,"interview-"+job.source+"-"+id+".jobseeker.json");
      note.textContent="已请求下载。请在下载目录核对文件，再手动交给 CareerForge Skill。";
    };
    dialog.showModal();
    body.scrollTop=0;
    dialog.scrollTop=0;
  }
  $("handoffClose").onclick=()=>dialog.close();
  dialog.onclose=()=>{
    if(dialog.open)return;
    body.replaceChildren();
    $("handoffDownload").onclick=null;
    note.textContent="";
  };
  return (panel,job,sync,dropped)=>{
    const packet=JobHandoff.create(job,sync,dropped);
    if(!packet){
      panel.append(el("small","handoffUnavailable","该岗位或来源待复核，暂不提供面试材料。"));
      return;
    }
    // One quote can support several labels. Count and display the excerpt
    // once, while preserving all label/quote associations in the download.
    const groups=new Map();
    for(const row of packet.evidence){
      if(!groups.has(row.quote))groups.set(row.quote,[]);
      groups.get(row.quote).push(row);
    }
    const strip=el("div","handoffOffer");
    const open=btn("导出面试材料","",()=>preview(packet,groups,date(job.last)));
    open.setAttribute("aria-haspopup","dialog");
    open.setAttribute("aria-controls","handoff");
    const count=groups.size;
    strip.append(el("span","","CareerForge Skill · "+(count?count+" 条公开摘录":"仅岗位信息")),open);
    panel.append(strip);
  };
}
