"""Explicit, verified installation for the optional Windows interview engine."""
import argparse
import hashlib
import os
from pathlib import Path
import platform
import shutil
import tempfile
from urllib.request import HTTPRedirectHandler, build_opener
from zipfile import ZipFile, BadZipFile

from .coach_model import HOME, MODEL

BUNDLE="llama-b13729-bin-win-vulkan-x64.zip"
ASSETS=(
    (BUNDLE,31196067,"7d44fb73f38344cdcf69d92e1617586d34074e32ac7ec53c9c27d924f772edb2",
     "https://github.com/ggml-org/llama.cpp/releases/download/b13729/"+BUNDLE),
    (MODEL,2497281120,"3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597",
     "https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/"
     "a06e946bb6b655725eafa393f4a9745d460374c9/"+MODEL),
)


class HTTPSOnly(HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        if not newurl.lower().startswith("https://"):
            raise ValueError("仅支持 HTTPS 下载")
        return super().redirect_request(req,fp,code,msg,headers,newurl)


def digest(stream):
    return hashlib.file_digest(stream,"sha256").hexdigest()


def verify(path,size,checksum):
    if path.is_file() and not path.is_symlink() and path.stat().st_size==size:
        with path.open("rb") as stream:
            if digest(stream)==checksum:
                return
    raise ValueError(f"{path.name} 不存在或校验失败，原文件保留。")


def asset(home,entry,install,fetch):
    name,size,checksum,url=entry
    path=home/name
    if install and not path.exists() and not path.is_symlink():
        if shutil.disk_usage(home).free<size+140_000_000:
            raise ValueError("可用磁盘空间不足。")
        print("正在下载",name,flush=True)
        with tempfile.TemporaryDirectory(dir=home) as temp:
            tmp=Path(temp)/name
            total=0
            with fetch(url,timeout=90) as response,tmp.open("xb") as out:
                while chunk:=response.read(1024*1024):
                    total+=len(chunk)
                    if total>size:
                        raise ValueError("下载大小不匹配。")
                    out.write(chunk)
                    if total%(100*1024*1024)==0:
                        print(f"{total*100//size}%",flush=True)
            verify(tmp,size,checksum)
            tmp.rename(path)
    else:
        verify(path,size,checksum)
    print("已验证",name,flush=True)
    return path


def engine(home,path,install):
    target=home/"bin"
    if target.is_symlink():
        raise ValueError("请使用独立的本机引擎目录。")
    with ZipFile(path) as archive:
        entries=[p for p in archive.namelist()
                 if p.endswith(".dll") or p.startswith("LICENSE") or p=="llama-completion.exe"]
        if ("llama-completion.exe" not in entries or "llama.dll" not in entries or
                any(Path(p).name!=p or "/" in p or "\\" in p or ":" in p for p in entries)):
            raise ValueError("引擎包布局不匹配。")
        if install and not target.exists():
            with tempfile.TemporaryDirectory(dir=home) as temp:
                directory=Path(temp)/"bin"
                directory.mkdir()
                for name in entries:
                    with archive.open(name) as source,(directory/name).open("xb") as out:
                        shutil.copyfileobj(source,out)
                directory.rename(target)
        for name in entries:
            file=target/name
            if file.is_symlink() or not file.is_file():
                raise ValueError(f"缺少引擎文件 {name}。")
            with archive.open(name) as expected,file.open("rb") as actual:
                if digest(expected)!=digest(actual):
                    raise ValueError(f"{name} 与安装包不一致。原目录保持不变。")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--install",action="store_true",help="download local model and runtime, about 2.53 GB")
    args=parser.parse_args()
    try:
        if args.install:
            if os.name!="nt" or platform.machine().lower() not in ("x86_64","amd64"):
                raise ValueError("自动安装目前只支持 Windows x64。")
            HOME.mkdir(parents=True,exist_ok=True)
        fetch=build_opener(HTTPSOnly).open
        bundle=asset(HOME,ASSETS[0],args.install,fetch)
        engine(HOME,bundle,args.install)
        asset(HOME,ASSETS[1],args.install,fetch)
        print("默认模型与引擎校验通过，可以打开 Coach.cmd。")
    except (OSError,ValueError,BadZipFile) as exc:
        print(str(exc) if isinstance(exc,ValueError) else "下载或文件读取失败，请按 docs/COACH.md 检查后重试。")
        return 1
    return 0


if __name__=="__main__":
    raise SystemExit(main())
