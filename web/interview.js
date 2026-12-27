"use strict";
// Fixed practice prompts, not questions attributed to an employer. A topic
// requires a dated duty excerpt, never a technology tag or a CV alone.
const ProjectInterview=(()=>{
  const F=typeof module!=="undefined"?require("./model.js"):Forge;
  const prompts={
    ai:{track:"screen",label:"AI 应用 · 判断质量",
      ask:"How did you decide whether your system's output was trustworthy?",
      goal:"从一次具体误判讲起。你如何知道自己的改动真的有效？",
      bridge:"先用岗位筛选的漏报练习设计对照，再说哪些结论不能直接套用到模型上。",
      limit:"字段对结果的影响可以测出来。要评估模型，还需独立标注的样本，分别统计误收和漏收，事先约定两种错误的代价。",
      follow:"漏掉一个正确结果和多接收一个错误结果，哪个代价更大？如果代价反过来，你会怎样调整评测？",
      check:"给出一个失败输入、一个独立对照和一个仍会失败的例子。区分规则实验和模型评测。"},
    backend:{track:"sync",label:"后端 · 请求重试",
      ask:"What happens if a request succeeds but the client never receives the response?",
      goal:"沿着一次请求讲清楚数据何时写入，失败后客户端和服务端分别知道什么。",
      bridge:"先复现同步中断与重试，再讨论客户端没收到响应时，服务端如何处理第二次请求。",
      limit:"一次同步只能说明这次写入发生了什么。下一步可以在提交后模拟丢失响应，让两个客户端重试同一请求，核对最终记录和副作用各发生几次。",
      follow:"如果两个客户端同时重试，你如何用一次实验区分重复执行和重复返回？",
      check:"画出一次失败的时间线，指出保证来自哪里，再说出单线程实验没有验证什么。"},
    full:{track:"sync",label:"全栈 · 前后端状态",
      ask:"How do you keep the UI honest when a refresh only partially succeeds?",
      goal:"把一次操作从页面追踪到存储。失败时用户看到什么，还能相信哪些信息？",
      bridge:"先从同步实验里找出最后一次有效数据，再解释页面如何提示用户部分更新失败。",
      limit:"数据库实验无法证明页面的显示顺序。下一步可以控制两个请求的完成顺序，比较最后显示的版本号、错误提示和数据库版本。",
      follow:"两次刷新按相反顺序返回时，旧响应会覆盖新页面吗？如何稳定复现这个问题？",
      check:"区分页面状态、已经提交的数据和仍待核实的结果。说明还需要哪项浏览器测试。"},
    data:{track:"sync",label:"数据工程 · 批次完整性",
      ask:"How would you prove a data pipeline can recover from a partial batch?",
      goal:"解释怎样判断一个批次是否完整，以及重跑后怎样核对结果。",
      bridge:"先区分接口缺页和真实下架，再设计能发现缺行与重复行的校验。",
      limit:"总行数相同仍可能丢数据。可以构造 A、B、C 和 A、A、C 两批输入，分别比较总数、唯一编号数和缺失编号。",
      follow:"两批数据总数相同，却有一行被重复、另一行被遗漏。你会加什么检查来发现它？",
      check:"选出能识别记录的字段，描述输入、可观察结果和一次会推翻结论的测试。"}
  };
  function directions(job,sync,dropped){
    if(!job||!F.jobHash(job.key)||!job.last||!sync?.success||sync.error||dropped||
        job.changed||job.missing||job.withdrawn||job.paused)return [];
    return (job.areaEvidence||[]).filter(r=>Object.hasOwn(prompts,r.area)&&
      ["work","option"].includes(r.kind)&&typeof r.quote==="string"&&r.quote.trim())
      .sort((a,b)=>Number(a.kind==="option")-Number(b.kind==="option"));
  }
  function valid(item,track,max){
    return !!item&&typeof item==="object"&&!Array.isArray(item)&&
      Object.keys(item).sort().join(" ")==="answer focus key locked reply"&&!!F.jobHash(item.key)&&
      typeof item.focus==="string"&&Object.hasOwn(prompts,item.focus)&&prompts[item.focus].track===track&&
      typeof item.answer==="string"&&item.answer.length<=max&&typeof item.locked==="boolean"&&
      typeof item.reply==="string"&&item.reply.length<=max&&(item.locked||item.reply==="");
  }
  return {prompts,directions,valid};
})();
if(typeof module!=="undefined")module.exports=ProjectInterview;
