"use strict";
// The working text and unchecked suggestions live only in this temporary panel.
// Only deliberately selected quotes and excerpts are copied into the profile draft.
function resumeReview({el,btn,status,changed,redraw,insert}){
  let current=null;
  function reset(){current=null;}
  function requireClosed(){
    if(!current)return;
    current.scrollIntoView({block:"nearest"});
    throw new Error("请先确认简历技术或关闭核对区，再继续。");
  }
  async function start(file,host,manual=false){
    requireClosed();
    const box=el("div","reviewBox");
    current=box;
    host.append(box);
    box.append(el("h4","",manual?"粘贴文字核对":"在本机读取中…"));
    box.scrollIntoView({block:"nearest"});
    let text="",problem="";
    if(!manual){
      try{text=await ResumeReader.extract(file);}
      catch(e){
        manual=true;
        problem=e instanceof Error?e.message:"读取失败，可粘贴文字。";
      }
    }
    box.replaceChildren(el("h4","",manual?"粘贴文字核对":"核对简历正文"));
    if(problem)box.append(el("p","problem",problem));
    box.append(el("p","",manual?"粘贴这份简历中的相关原文，再点“识别技术”。":
      "多栏、字体或换行可能导致错位。请对照原件，核实每条摘录。"));
    const source=el("textarea","resumeText");
    source.setAttribute("aria-label","简历正文");
    source.placeholder="可只粘贴项目和技能部分";
    source.rows=5;source.maxLength=ResumeReader.maxText;source.readOnly=!manual;source.value=text;
    box.append(source);
    const actions=el("div","tools excerptTools");
    const destination=el("select");
    destination.setAttribute("aria-label","选中文字的用途");
    for(const [type,label] of [["entry","新增项目经历"],["school","学校"],["degree","学位与专业"]]){
      const option=el("option","",label);option.value=type;destination.append(option);
    }
    destination.value="entry";
    const clip=btn("摘录选中文字","",()=>{
      const value=source.value.slice(source.selectionStart,source.selectionEnd).trim();
      if(!value){status("请先在正文里选中要摘录的那一段。",true);return;}
      insert(destination.value,value);
    });
    actions.append(destination,clip);
    const list=el("div","reviewChoices");
    const tools=el("div","tools reviewActions");
    const cancel=btn("关闭核对区","quiet",()=>{
      reset();box.remove();status("已关闭，简历技术保持原样。已摘录到草稿的内容会保留。");
    });
    const consent=btn("确认所选","primary",()=>{
      const selected=rows.filter(r=>r.input.checked).map(r=>({...r.note,source:manual?"manual":"file"}));
      if(!selected.length)return;
      if(file.evidence?.length&&!confirm("用选中的 "+selected.length+" 项替换此版本的核对记录？保存资料后生效。"))return;
      file.evidence=selected;reset();changed();redraw();
      status("已核对 "+selected.length+" 项。点击“保存资料”后，在岗位详情中对照。");
    });
    let rows=[];
    function update(){
      const count=rows.filter(r=>r.input.checked).length;
      consent.textContent="确认 "+count+" 项";
      consent.disabled=!count;
      all.textContent=count===rows.length?"清空选择":"全选";
    }
    const all=btn("全选","",()=>{
      const on=rows.some(r=>!r.input.checked);
      for(const r of rows)r.input.checked=on;
      update();
    });
    function suggest(){
      rows=[];
      list.replaceChildren();
      let candidates;
      try{candidates=Matching.resumeCandidates(ResumeReader.normalize(source.value));}
      catch(e){status(e.message,true);candidates=[];}
      if(candidates.length){
        list.append(el("small","","只保存勾选的技术和下方摘录。请排除未实际使用的技术，检查是否含有不想保存的信息。"));
      }else list.append(el("p","","没有识别到可用技术。可手动把经历或技能填在我的资料中。"));
      for(const note of candidates){
        const label=el("label","reviewChoice");
        const input=el("input");
        input.type="checkbox";input.value=note.skill;
        input.checked=!!file.evidence?.some(e=>e.skill===note.skill&&e.quote===note.quote);
        input.onchange=update;
        const words=el("span");
        words.append(el("strong","",note.skill),el("small","",note.quote));
        label.append(input,words);list.append(label);
        rows.push({input,note});
      }
      all.hidden=consent.hidden=!rows.length;
      update();
    }
    if(manual){
      source.oninput=()=>{
        rows=[];list.replaceChildren();all.hidden=consent.hidden=true;
        update();
      };
      source.oninput();
      actions.append(btn("识别技术","",suggest));
    }else suggest();
    tools.append(all,consent,cancel);
    box.append(actions,list,tools);
    status("正文不自动写入资料。可选中文字摘录，或勾选技术后确认。");
    box.scrollIntoView({block:"nearest"});
  }
  return {start,reset,requireClosed,active:()=>!!current};
}
