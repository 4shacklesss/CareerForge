"use strict";
// Small generated input files for offline tests. Never use a real resume here.
const {gzipSync,deflateRawSync}=require("node:zlib");
const word="http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const wordXml=(body)=>'<?xml version="1.0" encoding="UTF-8"?>'+
  '<w:document xmlns:w="'+word+'"><w:body>'+body+'</w:body></w:document>';
const sample=wordXml('<w:p><w:r><w:t>Sample University</w:t></w:r></w:p>'+
  '<w:p><w:r><w:t>项目经历</w:t></w:r></w:p>'+
  '<w:p><w:r><w:t>Implemented Type</w:t></w:r><w:r><w:t>Script with React.</w:t></w:r></w:p>'+
  '<w:del><w:r><w:t>Removed: Ruby.</w:t></w:r></w:del>'+
  '<w:r><w:rPr><w:vanish/></w:rPr><w:t>Hidden: Kotlin</w:t></w:r>'+
  '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>C++ and SQL</w:t></w:r></w:p></w:tc></w:tr></w:tbl>');

function docx(xml=sample,{name="word/document.xml",compress=true,flags=0,size,repeat=false}={}){
  const raw=Buffer.from(xml),path=Buffer.from(name);
  const packed=compress?deflateRawSync(raw):raw;
  const checksum=gzipSync(raw).subarray(-8).readUInt32LE();
  const local=Buffer.alloc(30),index=Buffer.alloc(46),end=Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20,4);
  local.writeUInt16LE(flags,6);
  local.writeUInt16LE(compress?8:0,8);
  local.writeUInt32LE(checksum,14);
  local.writeUInt32LE(packed.length,18);
  local.writeUInt32LE(size??raw.length,22);
  local.writeUInt16LE(path.length,26);
  index.writeUInt32LE(0x02014b50);
  index.writeUInt16LE(20,4);
  local.copy(index,6,4,30);
  const body=Buffer.concat([local,path,packed]);
  const directory=Buffer.concat(repeat?[index,path,index,path]:[index,path]);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(repeat?2:1,8);
  end.writeUInt16LE(repeat?2:1,10);
  end.writeUInt32LE(directory.length,12);
  end.writeUInt32LE(body.length,16);
  return Buffer.concat([body,directory,end]);
}

function pdf(sentence="Built Python APIs with FastAPI and Redis."){
  const text=sentence.replace(/[()\\]/g,"\\$&");
  const stream=text?"BT /F1 12 Tf 50 750 Td ("+text+") Tj ET\n":"";
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    "<< /Length "+stream.length+" >>\nstream\n"+stream+"endstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
  ];
  let doc="%PDF-1.4\n",xref="xref\n0 6\n0000000000 65535 f \n";
  for(const [i,obj] of objects.entries()){
    xref+=String(doc.length).padStart(10,"0")+" 00000 n \n";
    doc+=(i+1)+" 0 obj\n"+obj+"\nendobj\n";
  }
  return Buffer.from(doc+xref+"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+doc.length+"\n%%EOF\n","ascii");
}
module.exports={docx,pdf,sample,wordXml};
