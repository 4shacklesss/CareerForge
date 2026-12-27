"""Optional isolated browser checks. Invoke python -m tests.coach_smoke from checkout."""
from pathlib import Path
import subprocess
import threading
from unittest.mock import patch

from forge import coach


def fixture(request):
    _,schema=coach.coach_model.prompt(request)
    line=schema["properties"]["line"]["enum"][0]
    if isinstance(line,str):
        line=-request["related"]["start"]
    action=request["action"]
    if action=="follow" and request["history"][-1]["text"]=="Fail this turn":
        raise coach.coach_model.Unavailable("模拟失败，原话已保留。")
    return {"line":line,"text":f"{action} · 同一条代码在输入变化时会怎样？ <img src=x>"}


def main():
    content=coach.bootstrap()
    content["ready"]=True
    assert content["jobs"]
    with patch.object(coach,"bootstrap",return_value=content),coach.LocalServer(0,fixture) as server:
        worker=threading.Thread(target=server.serve_forever)
        worker.start()
        try:
            script=Path(__file__).with_suffix(".cjs")
            subprocess.run(["node",str(script),"http://"+server.address+"/"],check=True,timeout=120)
        finally:
            server.shutdown()
            worker.join(5)


if __name__=="__main__":
    main()
