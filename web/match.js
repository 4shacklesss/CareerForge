"use strict";
// All matching is local. The shipped page and the offline tests use the same vocabulary.
const Matching=(()=>{
  const vocabulary=typeof module!=="undefined"?require("../data/technologies.json"):/*VOCAB*/{};
  const aliases=new Map();
  for(const [term,names] of Object.entries(vocabulary)){
    for(const name of [term,...names]) aliases.set(name.toLowerCase(),term);
  }
  const escape=s=>s.replace(/[.*+?^$()|[\]\\]/g,"\\$&");
  const vocabularyPattern=[...aliases.keys()].sort((a,b)=>b.length-a.length).map(escape).join("|");
  const findTech=new RegExp("(?<![a-z0-9_+#.])("+vocabularyPattern+")(?![a-z0-9_+#])","gi");
  const cautious=/^(go|c|js|ts|rest|rag|react|swift|rust|spark|rails)$/i;
  const uncertain=/\b(no|without|never|not|haven't|didn't|planning to|want to|would like to|interested in|hope to|will learn)\b|(?:没用过|未使用|尚未|不熟悉|计划学习|想学|打算|没有使用|不会用)/i;
  const canonical=text=>aliases.get(text.trim().toLowerCase());
  const unique=values=>[...new Set(values)];
  const types={required:"明确要求",choice:"列举或备选",qualification:"资格条件",
               preferred:"加分项",work:"工作内容",mention:"其他提及"};
  function terms(text){
    const found=[];
    for(const match of text.matchAll(findTech)){
      const word=match[0],name=canonical(word);
      if(cautious.test(word)&&![name,"JS","TS"].includes(word)) continue;
      const next=text.slice(match.index+word.length);
      if(name==="Go"&&/^(?:-| (?:live|ahead|beyond|through|out|to|above|further)\b)/i.test(next))continue;
      if(name==="C"&&(/^(?:-)/.test(next)||/(?:objective-|series |class |level )$/i.test(text.slice(0,match.index))))continue;
      if(name==="Spark"&&/^ fun/i.test(next))continue;
      found.push(name);
    }
    return unique(found);
  }
  function listed(text){
    return unique(text.split(/[,，;；、\n]/).flatMap(part=>{
      const exact=canonical(part);
      if(exact)return [exact];
      if(uncertain.test(part))return [];
      const recognized=terms(part);
      return recognized.length?recognized:part.trim()?[part.trim()]:[];
    }));
  }
  function entryTerms(entry){
    const source=entry.title+"\n"+entry.body;
    const notes=new Map();
    // Ignore links and prospective or negated statements. Leave ambiguous cases for review.
    for(const part of source.split(/[\n。；;!?！？]+|(?<=\.)\s+/)){
      const clean=part.replace(/https?:\/\/\S+/gi," ").trim();
      if(!clean||uncertain.test(clean)) continue;
      for(const name of terms(clean)){
        if(!notes.has(name))notes.set(name,clean);
      }
    }
    return notes;
  }
  function prepare(profile){
    const skills=new Set(listed(profile.skills));
    const entries=profile.entries.map(entry=>({entry,notes:entryTerms(entry)}));
    return {skills,entries,active:!!skills.size||entries.some(e=>e.notes.size)};
  }
  const condition=g=>["required","choice","qualification"].includes(g.kind);
  function compare(job,basis){
    const unusable=!!(job.changed||job.missing||job.withdrawn||job.paused);
    const groups=unusable?[]:job.technical||[];
    const relevant=new Set(groups.filter(g=>g.kind!=="mention").flatMap(g=>g.skills));
    if(!groups.length&&!unusable){
      for(const skill of job.skills) relevant.add(canonical(skill)||skill);
    }
    const personal=[...relevant].filter(t=>basis.skills.has(t));
    const conditions=new Set(groups.filter(condition).flatMap(g=>g.skills));
    const entries=[];
    for(const {entry,notes} of basis.entries){
      const matched=[...notes.keys()].filter(t=>relevant.has(t));
      if(!matched.length)continue;
      const direct=matched.filter(t=>conditions.has(t));
      const quote=notes.get(direct[0]||matched[0]);
      const quotes=unique(matched.map(t=>notes.get(t)));
      entries.push({title:entry.title,org:entry.org,when:entry.when,type:entry.type,
                    matched,quote,quotes,direct:direct.length>0});
    }
    entries.sort((a,b)=>Number(b.direct)-Number(a.direct)||b.matched.length-a.matched.length);
    const fromEntries=unique(entries.flatMap(e=>e.matched));
    const overlap=unique([...fromEntries,...personal]);
    const toCheck=unique(groups.filter(g=>g.kind==="required").flatMap(g=>g.skills)
                               .filter(t=>!overlap.includes(t)));
    const rank=entries.some(e=>e.direct)?0:personal.some(t=>conditions.has(t))?1:
               entries.length?2:personal.length?3:4;
    return {active:basis.active,unusable,personal,entries,fromEntries,overlap,toCheck,rank};
  }
  return {canonical,types,terms,listed,prepare,compare};
})();
if(typeof module!=="undefined")module.exports=Matching;
