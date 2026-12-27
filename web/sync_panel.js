"use strict";
// Presentation of the controlled in-memory scans. Browser predictions use
// the input fields alone. The bundled traces are only used for comparison.
function syncPractice({el,btn,note,save,paint,recovery}){
  const d=DiveLab,runName={original:"原条件",masked:"对照一",changed:"对照二"};
  const prior={live:"之前可见",today:"今天首次未见",earlier:"前天首次未见",gone:"已标记下架"};
  const quality={ok:"校验通过",page:"少一行",detail:"第二条详情失效"};
  const statuses={live:"可见",missing:"暂时未见",withdrawn:"标记下架"};
  const source={failed:"未提交这批数据",ok:"通过校验并提交",drop:"已提交，缺失证据受限"};
  function teach(target,type){
    if(type==="foundation"){
      target.append(el("h4","","先记住三件事"),
        el("p","","快照是上一次成功读取的岗位清单。事件是这次新增的变化。一次检查可以没有新增事件。"),
        el("p","","读到一半中断，就沿用上次快照。完整检查第一次没看见，记下首次未见日期。另一天再做完整检查仍没看见，才标记下架。下架后仍然保留历史。"),
        el("div","labSample","示例　周一看见 → 周二两次完整未见 → 周三完整未见。周二只有一次首次未见事件，周三才新增下架事件。"),
        el("p","","如果相同编号后来出现，就记录重新出现。只要这个批次本身失败，连已读取的部分也不会提交。"),
        note("特殊情况　上次至少有 20 条、本次数量降到四分之一或更少，暂不根据缺失做判断，实际收到的行仍可更新。"));
    }else{
      target.append(el("h4","","一条检查记录"),
        el("div","labSample","周一可见。周二列表缺了最后一页。周三第一次完整读到清单，里面没有该编号。"),
        el("p","","周二还不能作出缺失判断。周三才有第一条完整证据，记录首次未见。"),
        note("同一天再查和第二天再查，会得到相同结果吗？"));
    }
  }
  function inputs(g){
    const box=el("details","labMemory");
    box.append(el("summary","","自行研究 · 查看模拟输入与代码位置"),
      note("各行独立。prior 是旧状态，base 是上次条数，count 是本次声明条数，listed 表示是否读到目标，quality 描述响应完整性。"),
      note("按顺序看 forge/smart.py 的 download、forge/catalog.py 的 refresh 与 apply_board、forge/changes.py 的 check、absent 与 observe。"),
      note("课程、库存是同一同步策略的类比。实验把场景转换成模拟招聘响应，不读取其他服务。"));
    for(const [i,row] of g.rows.entries()){
      box.append(el("pre","","ABC"[i]+"　"+row.title+"\n"+JSON.stringify(row.inputs.original,null,2)));
    }
    return box;
  }
  function modification(original,test){
    const key=Object.keys(original).find(k=>original[k]!==test[k]);
    const label={prior:"旧状态",base:"上次数量",count:"本次数量",listed:"目标在列表",quality:"完整性"};
    const show=v=>key==="prior"?prior[v]:key==="quality"?quality[v]:key==="listed"?(v?"是":"否"):String(v);
    return label[key]+"　"+show(original[key])+" → "+show(test[key]);
  }
  function observations(s,g,target){
    const modes=s.runs.some(r=>r.mode==="changed")?d.modes:d.modes.slice(0,2);
    const output=modes.map(mode=>d.experiment(g,mode));
    const all=output.flat(),ok=all.every(x=>x.result===x.reference);
    target.append(el("h4","","对照实验 · 每次只改一个条件"),
      note("浏览器重新计算事件。提交情况和最终状态来自构建时对模拟响应执行的 Python 与 SQLite 同步。"));
    for(const [i,row] of g.rows.entries()){
      const group=el("div","labTrials");
      group.append(el("strong","","ABC"[i]+"　"+row.title+" · "+row.location));
      for(const [n,mode] of modes.entries()){
        const run=output[n][i],trace=row.traces[mode],trial=el("div","labTrial");
        const input=mode==="original"?row.values.join("，"):modification(row.inputs.original,row.inputs[mode]);
        trial.append(el("span","",runName[mode]+"　"+input),
          el("strong",run.result===run.reference?"":"labWarn",d.names[run.result]),
          el("small","","Python　"+d.names[run.reference]+" · "+source[trace.source]+" · 最终状态　"+statuses[trace.state]));
        group.append(trial);
      }
      target.append(group);
    }
    target.append(el("p",ok?"labVerified":"labWarn",ok?
      "已运行 "+all.length+" 组输入，浏览器预测与数据库事件逐项一致。":"浏览器与 Python 的事件不同，请先核对输入与实现。"));
    if(modes.length<3)target.append(btn("再改一个条件","",()=>{d.run(s,g,"changed");save();paint("diveHelp");}));
    const code=el("details","labCode");
    code.append(el("summary","","看运行代码与本机复现方法"),
      note("在项目根目录运行命令。每次重新构造模拟响应，经过正式的抓取校验与数据库写入函数，不访问互联网和工作库。"),
      el("pre","",".\\Python.cmd -B -m forge.sync_lab --case "+s.id),
      note("下方是本页刚运行的 JavaScript，只覆盖题目中的受控输入。"),el("pre","",d.predictSync.toString()));
    target.append(code);
  }
  function probeQuestion(box){
    box.append(el("summary","","工程追问 · 已经读到一条新记录，能先写进去吗？"),
      note("库里原有 A、B 两个岗位。这次目录没有 A，先成功读取新岗位 C，再读取 B 时发现详情已失效。隔天重试完整读到了 A、B、C。失败后和重试后的库里各有几条？"));
  }
  function probeResult(){
    const {before,failed,again}=recovery;
    return "库中记录 "+before.count+" → "+failed.count+" → "+again.count+
      "。失败轮读取 "+failed.detailReads+" 条详情，C "+(failed.extra?"已入库":"未入库")+"，A "+
      (failed.events.length?"产生事件":"没有新增事件")+"。重试后 C "+(again.extra?"已入库":"未入库")+
      "，A 的首次发现时间"+(again.sameFirst?"保持不变":"已改变")+"。";
  }
  function probeFeedback(box,s){
    const {before,failed,again}=recovery;
    const atomic=before.count===2&&failed.count===2&&!failed.extra&&!failed.committed&&
      again.count===3&&again.extra&&again.sameFirst;
    box.append(el("p","","你的预测　"+d.probeOptions(s.id)[s.probe.guess]),el("p","labOriginal",s.probe.why),
      el("strong","",s.probe.guess==="atomic"&&atomic?"预测与本次运行一致":"再对照一下提交边界"),
      el("p","",probeResult()),
      note("本例在下载校验阶段就失败，写入函数还没有接到成功批次。重试时按招聘板和编号更新既有记录，新增 C。写入开始后出错则由数据库事务回滚。"),
      note("三次模拟同步在同一份临时内存库里执行。可以在项目目录离线复现。"),
      el("pre","",".\\Python.cmd -B -m forge.sync_lab --recovery"));
    box.open=true;
  }
  return {runName,teach,inputs,observations,probeQuestion,probeResult,probeFeedback};
}
