"use strict";
// Mirror forge.catalog.page_path for the freshly built file on either side of the rename.
const path=require("node:path");
const fs=require("node:fs");
const root=path.resolve(__dirname,"..");
const previous=path.join(root,"CareerForge.html"),current=path.join(root,"jobSeeker.html");
const page=fs.existsSync(path.join(root,".local","legacy-page"))||
  (!fs.existsSync(current)&&fs.existsSync(previous))?previous:current;
module.exports={page};
