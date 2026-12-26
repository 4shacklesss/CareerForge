"use strict";
// Extract text only at the user's request. Never render a PDF, open a link or run a macro.
const ResumeReader=(()=>{
  const library=/*PDFJS*/null;
  const maxBytes=5*1024*1024,maxXml=2*1024*1024,maxText=80000,maxPages=12;
  const unsupported="这个浏览器不支持本地读取，可粘贴正文核对。";
  const badZip="无法读取 DOCX 正文，请使用未加密的标准 DOCX 或粘贴文字。";
  const tooLong="简历过长，请粘贴要核对的部分。";
  const empty="没有读到可核对的文字。扫描件需要先转成文字，也可手动粘贴。";
  function check(ok,reason=badZip){
    if(!ok)throw new Error(reason);
  }
  function normalize(text){
    check(text.length<=maxText,tooLong);
    const clean=text.normalize("NFKC").replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g," ")
      .split("\n").map(s=>s.replace(/\s+/g," ").trim()).filter(Boolean).join("\n");
    check(clean.length<=maxText,tooLong);
    check(/[\p{L}\p{N}]/u.test(clean),empty);
    return clean;
  }
  // Stop the stream at its verified bound instead of allocating an unbounded buffer.
  async function inflate(source,format,limit){
    check(typeof DecompressionStream!=="undefined",unsupported);
    let stream;
    try{stream=new DecompressionStream(format);}catch{throw new Error(unsupported);}
    const reader=new Blob([source]).stream().pipeThrough(stream).getReader();
    const out=new Uint8Array(limit);
    let pos=0;
    try{
      while(true){
        const {value,done}=await reader.read();
        if(done)return out.subarray(0,pos);
        check(pos+value.byteLength<=limit);
        out.set(value,pos);pos+=value.byteLength;
      }
    }finally{await reader.cancel().catch(()=>{});}
  }
  function crc32(data){
    let crc=-1;
    for(const x of data){
      crc^=x;
      for(let j=0;j<8;j++)crc=(crc>>>1)^(-(crc&1)&0xedb88320);
    }
    return (crc^-1)>>>0;
  }
  // Read just word/document.xml. Reject multi-disk, encrypted, duplicate and ZIP64 parts.
  // No member path is ever passed to the filesystem.
  async function documentBytes(bytes){
    check(bytes.length>=22&&bytes.length<=maxBytes);
    const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const u16=pos=>v.getUint16(pos,true),u32=pos=>v.getUint32(pos,true);
    let end=bytes.length-22;
    const start=Math.max(0,end-65535);
    while(end>=start&&(u32(end)!==0x06054b50||end+22+u16(end+20)!==bytes.length))end--;
    check(end>=start&&u32(end+4)===0);
    const count=u16(end+10),directory=u32(end+16);
    check(count>0&&count<=2048&&count===u16(end+8)&&directory+u32(end+12)===end);
    const name="word/document.xml";
    const isBody=(p,n)=>n===name.length&&String.fromCharCode(...bytes.subarray(p,p+n))===name;
    let p=directory,part=null;
    for(let i=0;i<count;i++){
      check(p+46<=end&&u32(p)===0x02014b50);
      const n=u16(p+28),next=p+46+n+u16(p+30)+u16(p+32);
      check(next<=end&&u16(p+34)===0);
      if(isBody(p+46,n)){
        const size=u32(p+24),packed=u32(p+20),method=u16(p+10),flags=u16(p+8);
        check(!part&&size>0&&size<=maxXml&&packed>0&&!(flags&0x2041)&&[0,8].includes(method));
        const local=u32(p+42);
        check(local+30<=directory&&u32(local)===0x04034b50&&u16(local+6)===flags&&u16(local+8)===method);
        const len=u16(local+26),at=local+30+len+u16(local+28);
        check(at+packed<=directory&&isBody(local+30,len));
        const crc=u32(p+16);
        if(!(flags&8))check(u32(local+14)===crc&&u32(local+18)===packed&&u32(local+22)===size);
        part={size,method,crc,body:bytes.subarray(at,at+packed)};
      }
      p=next;
    }
    check(p===end&&part);
    const xml=part.method===0?part.body:await inflate(part.body,"deflate-raw",part.size);
    check(part.size===xml.length&&crc32(xml)===part.crc);
    return xml;
  }
  function xmlText(bytes){
    const type=bytes[0]===0xff&&bytes[1]===0xfe?"utf-16le":
               bytes[0]===0xfe&&bytes[1]===0xff?"utf-16be":"utf-8";
    const source=new TextDecoder(type,{fatal:true}).decode(bytes);
    check(!/<!(DOCTYPE|ENTITY)|<\?xml-stylesheet/i.test(source)&&!source.includes("\0"));
    const doc=new DOMParser().parseFromString(source,"application/xml");
    const root=doc.documentElement,w=root.namespaceURI;
    check(root.localName==="document"&&
          ["http://schemas.openxmlformats.org/wordprocessingml/2006/main",
           "http://purl.oclc.org/ooxml/wordprocessingml/main"].includes(w));
    const bodies=root.getElementsByTagNameNS(w,"body");
    check(bodies.length===1&&!doc.getElementsByTagName("parsererror").length);
    const pieces=[];
    let chars=0,nodes=0;
    function add(s){chars+=s.length;check(chars<=maxText,tooLong);pieces.push(s);}
    function visit(node,depth){
      check(depth<64&&++nodes<=45000);
      if(node.namespaceURI!==w)return;
      const tag=node.localName;
      if(["del","moveFrom","instrText","delText","txbxContent","pPr","rPr"].includes(tag))return;
      if(tag==="r"&&["vanish","webHidden"].some(t=>node.getElementsByTagNameNS(w,t).length))return;
      if(tag==="t"){add(node.textContent);return;}
      if(tag==="tab"){add(" ");return;}
      if(tag==="br"||tag==="cr"){add("\n");return;}
      for(const child of node.children)visit(child,depth+1);
      if(tag==="p")add("\n");
    }
    visit(bodies[0],0);
    return pieces.join("");
  }
  async function docx(bytes){
    let text;
    try{text=xmlText(await documentBytes(bytes));}
    catch(e){throw new Error([tooLong,unsupported].includes(e.message)?e.message:badZip);}
    return normalize(text);
  }
  async function moduleBytes(encoded,limit){
    const packed=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
    return inflate(packed,"gzip",limit);
  }
  function scriptURL(code){
    return URL.createObjectURL(new Blob([code],{type:"text/javascript"}));
  }
  // Chrome gives double-clicked file: pages an opaque origin. A module worker
  // cannot open that page's blob URL. Start a classic worker and import the
  // verified library bytes from a URL created inside that same worker.
  function bootPDF(){
    self.onmessage=async event=>{
      self.onmessage=null;
      const url=URL.createObjectURL(new Blob([event.data],{type:"text/javascript"}));
      try{await import(url);self.postMessage("pdf-ready");}
      catch{self.postMessage("pdf-unavailable");}
      finally{URL.revokeObjectURL(url);}
    };
  }
  let api;
  async function pdfAPI(){
    if(api)return api;
    check(library,"本机 PDF 模块缺失或未通过校验，请粘贴文字或重新构建。");
    const url=scriptURL(await moduleBytes(library.display,1024*1024));
    try{
      const lib=await import(url);
      check(lib.version===library.version,unsupported);
      api=lib;
      return api;
    }catch{throw new Error(unsupported);}
    finally{URL.revokeObjectURL(url);}
  }
  async function pdf(bytes){
    const lib=await pdfAPI();
    const code=await moduleBytes(library.worker,2*1024*1024);
    const url=scriptURL("("+bootPDF.toString()+")();");
    let port,worker,task,timer;
    const timedOut="读取时间过长，请粘贴要核对的文字。";
    const locked="PDF 已加密，请使用未加密副本或粘贴文字。";
    try{
      port=new Worker(url,{name:"CareerForge PDF"});
      const signal=new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(new Error(timedOut)),12000);
        port.onerror=()=>reject(new Error(unsupported));
      });
      async function read(){
        await new Promise((resolve,reject)=>{
          port.onmessage=({data})=>{
            if(data==="pdf-ready"){port.onmessage=null;resolve();}
            if(data==="pdf-unavailable")reject(new Error(unsupported));
          };
          port.postMessage(code,[code.buffer]);
        });
        worker=new lib.PDFWorker({port});
        task=lib.getDocument({data:bytes,worker,isEvalSupported:false,useWasm:false,useWorkerFetch:false,
          disableFontFace:true,useSystemFonts:false,disableWorkerRendering:true,isOffscreenCanvasSupported:false,
          isImageDecoderSupported:false,disableAutoFetch:true,disableStream:true,disableRange:true,
          enableXfa:false,verbosity:0,maxImageSize:0,stopAtErrors:true});
        const doc=await task.promise;
        check(doc.numPages>0&&doc.numPages<=maxPages,tooLong);
        const pieces=[];
        let chars=0,items=0;
        for(let pageNo=1;pageNo<=doc.numPages;pageNo++){
          const page=await doc.getPage(pageNo);
          const stream=page.streamTextContent().getReader();
          while(true){
            const {value,done}=await stream.read();
            if(done)break;
            for(const item of value.items){
              check(++items<=30000,tooLong);
              if(typeof item.str!=="string")continue;
              chars+=item.str.length+(item.hasEOL?1:0);
              check(chars<=maxText,tooLong);
              pieces.push(item.str);
              if(item.hasEOL)pieces.push("\n");
            }
          }
          pieces.push("\n");
          page.cleanup();
        }
        return normalize(pieces.join(""));
      }
      return await Promise.race([read(),signal]);
    }catch(e){
      if(e.name==="PasswordException")throw new Error(locked);
      throw new Error([empty,timedOut,tooLong,unsupported].includes(e.message)?e.message:
                      "无法读取这份 PDF，请换用文字版 PDF 或粘贴文字。");
    }finally{
      clearTimeout(timer);
      // The port belongs to this read alone. Do not wait on a stalled worker during cleanup.
      if(task)task.destroy().catch(()=>{});
      worker?.destroy();port?.terminate();URL.revokeObjectURL(url);
    }
  }
  async function extract(file){
    const bytes=Uint8Array.from(Portfolio.decode(file),c=>c.charCodeAt(0));
    return /\.pdf$/i.test(file.name)?pdf(bytes):docx(bytes);
  }
  return {extract,documentBytes,normalize,maxText,license:library?.license,version:library?.version};
})();
if(typeof module!=="undefined")module.exports=ResumeReader;
