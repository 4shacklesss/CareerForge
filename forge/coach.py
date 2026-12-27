"""Run the optional project interview on loopback. The workbench stays offline."""
import argparse
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import secrets
import sqlite3
import threading
import time
import webbrowser

from . import __version__, catalog, coach_lab, coach_model, daily, sync_lab

ROOT=Path(__file__).resolve().parents[1]
HOST="127.0.0.1"
PORT=18427
FILES=("forge/smart.py","forge/catalog.py","forge/screening.py","web/profile.js",
       "web/shortlist.js","forge/feeds.py","forge/sync_lab.py","tests/test_smart.py")
ASSETS=("/coach.js","/coach.css","/coach_core.js")
MAX_BYTES=48000
IDLE=60*60


def duties(root=ROOT):
    """Only pass dated public duties to this isolated origin, never the user's profile."""
    path=root/".local"/"jobs.sqlite"
    if path.is_file():
        with closing(sqlite3.connect(path.as_uri()+"?mode=ro",uri=True,timeout=2)) as db:
            db.execute("BEGIN")
            data=catalog.snapshot(db,not (root/"Discovery.off").exists())
    else:
        with closing(catalog.connect(":memory:")) as db:
            daily.initialize(db)
            data=catalog.snapshot(db)
    drops=data["reports"][0].get("drops",{}) if data["reports"] else {}
    rows=[]
    for job in data["jobs"]:
        board=job["board"]
        sync=data["syncs"].get(board,{})
        if (not job.get("last") or not sync.get("success") or sync.get("error") or
                drops.get(board) or any(job.get(field) for field in ("changed","missing","withdrawn","paused"))):
            continue
        for item in job.get("areaEvidence",[]):
            if (item.get("area") in ("ai","backend","full","data") and
                    item.get("kind") in ("work","option") and item.get("quote","").strip()):
                rows.append(dict(key=job["key"],company=job["company"],title=job["title"],
                                 date=job["last"][:10],source=job["source"],area=item["area"],
                                 optional=item["kind"]=="option",quote=item["quote"]))
    return sorted(rows,key=lambda r:(r["company"].lower(),r["title"],r["optional"],r["area"]))


def bootstrap():
    try:
        jobs=duties()
        problem=False
    except (sqlite3.Error,OSError,ValueError,KeyError,TypeError,RuntimeError):
        jobs=[]
        problem=True
    name,cpu=coach_model.settings()
    return dict(version=__version__,ready=coach_model.ready(),jobs=jobs,problem=problem,
                model=("Qwen3 4B" if name==coach_model.MODEL else "自选 GGUF")+(" · CPU" if cpu else ""),
                files=[dict(path=p,text=(ROOT/p).read_text(encoding="utf8")) for p in FILES])


def experiment(request):
    """Only run the built-in fixtures, with exact enums."""
    if isinstance(request,dict) and set(request)=={"batch"}:
        return coach_lab.batch(request["batch"])
    if isinstance(request,dict) and set(request)=={"cache"}:
        return coach_lab.cache(request["cache"])
    coach_model.check(isinstance(request,dict) and set(request)=={"quality"} and
                      request["quality"] in ("page","detail","ok"))
    with closing(catalog.connect(":memory:")) as db:
        before=sync_lab.scan(db,1,10)
        after=sync_lab.scan(db,2,9,False,request["quality"])
    return {"before":before,"after":after}


class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def send(self,status,body=b"",content_type="application/json"):
        if not isinstance(body,bytes):
            body=json.dumps(body,ensure_ascii=False).encode("utf8")
        self.send_response(status)
        self.send_header("Content-Type",content_type+"; charset=utf-8")
        self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Cross-Origin-Resource-Policy","same-origin")
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("Content-Security-Policy","default-src 'none'; script-src 'self'; "
                         "style-src 'self'; connect-src 'self'; img-src data:; frame-ancestors 'none'; "
                         "form-action 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(body)

    def valid_host(self):
        return self.headers.get_all("Host")==[self.server.address]

    def do_GET(self):
        if not self.valid_host():
            return self.send(403)
        if self.path=="/":
            text=(ROOT/"web"/"coach.html").read_text(encoding="utf8")
            return self.send(200,text.replace("__SESSION__",self.server.nonce).encode(),"text/html")
        if self.path in ASSETS:
            mime="text/css" if self.path.endswith(".css") else "text/javascript"
            return self.send(200,(ROOT/"web"/self.path[1:]).read_bytes(),mime)
        self.send(404)

    def do_POST(self):
        if (not self.valid_host() or self.headers.get_all("Origin")!=["http://"+self.server.address]
                or self.headers.get_all("X-Forge-Session")!=[self.server.nonce]
                or self.headers.get_all("Content-Type")!=["application/json"]
                or "Transfer-Encoding" in self.headers):
            return self.send(403)
        if self.path not in ("/start","/turn","/lab"):
            return self.send(404)
        try:
            length,=self.headers.get_all("Content-Length",[])
            size=int(length)
            if not 1<=size<=MAX_BYTES:
                return self.send(413)
            body=json.loads(self.rfile.read(size).decode("utf8"))
            self.server.touched=time.monotonic()
            if self.path=="/start":
                result=bootstrap()
            elif self.path=="/lab":
                result=experiment(body)
            else:
                if not self.server.inference.acquire(blocking=False):
                    return self.send(429,{"error":"本机正在处理另一轮回答，稍后可以重试。"})
                try:
                    result=self.server.generate(body)
                finally:
                    self.server.inference.release()
        except (ValueError,TypeError,RecursionError):
            return self.send(400,{"error":"输入超出范围。请缩短代码片段或回答再试。"})
        except coach_model.Unavailable as exc:
            return self.send(503,{"error":str(exc)})
        except Exception:
            return self.send(500,{"error":"本机读取或实验失败。请检查项目版本与文件完整性。"})
        self.send(200,result)


class LocalServer(ThreadingHTTPServer):
    allow_reuse_address=False
    daemon_threads=False

    def __init__(self,port=PORT,generate=coach_model.generate):
        super().__init__((HOST,port),Handler)
        self.address=f"{HOST}:{self.server_port}"
        self.nonce=secrets.token_urlsafe(32)
        self.inference=threading.Lock()
        self.generate=generate
        self.touched=time.monotonic()
        self.timeout=2


def main():
    cli=argparse.ArgumentParser(description="jobSeeker legacy local project interview")
    cli.add_argument("--open",action="store_true",help="open the interview page")
    args=cli.parse_args()
    try:
        if not coach_model.ready():
            print("当前没有检测到本地模型。安装默认模型请运行 python -m forge.coach_setup --install。")
    except coach_model.Unavailable as exc:
        print(str(exc))
        return 1
    try:
        server=LocalServer()
    except OSError:
        print("无法启动本地面试。请检查 18427 端口是否已有 Coach.cmd 在运行。")
        return 1
    with server:
        url="http://"+server.address+"/"
        print("项目面试已启动",url,flush=True)
        print("请保留此窗口。按 Ctrl+C 退出，连续一小时没有请求也会退出。",flush=True)
        if args.open:
            webbrowser.open(url)
        try:
            while time.monotonic()-server.touched<IDLE:
                server.handle_request()
        except KeyboardInterrupt:
            pass
    return 0


if __name__=="__main__":
    raise SystemExit(main())
