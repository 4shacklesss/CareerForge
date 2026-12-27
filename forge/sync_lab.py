"""Offline lab: distinguish an incomplete scan from evidence of absence.

All responses below are synthetic. The read callback is the only transport
used, even for invalid pages. Replay writes exclusively to a fresh memory DB.
"""
import argparse
from contextlib import closing
from datetime import datetime
from functools import lru_cache
import json

from . import feeds, smart

BOARD="sr-cahoot"
TARGET=744000000000101
DAY=4
MODES=("original","masked","changed")


def timepoint(day,hour=9):
    # Calendar boundaries in the application follow the host. Use the same
    # local hour in every zone and never serialize the zone into the page.
    return datetime(2026,12,20+day,hour).astimezone().isoformat(timespec="seconds")


def response(count,listed,quality,requests):
    """Produce a valid list, a short page, or a failure on a later detail."""
    if not 2<=count<=100 or quality not in ("ok","page","detail"):
        raise ValueError("unknown lab input")
    def item(index):
        return dict(id=str(TARGET+index),uuid=f"003b10a5-9393-4000-8044-{index+101:012d}",
                    company=dict(identifier="Cahoot",name="Cahoot"),
                    name="Software Engineering Intern" if index<=2 else "Operations Manager",
                    releasedDate="2026-12-18T02:15:37.000Z",
                    experienceLevel={"id":"internship"},typeOfEmployment={"id":"intern"},
                    location=dict(country="us",fullLocation="San Jose, CA, United States"))
    indexes=list(range(count)) if listed else [2,1,*range(3,count+1)]
    rows=[item(i) for i in indexes]
    def read(url):
        if url==smart.list_url("Cahoot",0):
            requests.append("page")
            return dict(offset=0,limit=smart.PAGE,totalFound=count,content=rows[:-1] if quality=="page" else rows)
        job=next((r for r in rows if url==smart.detail_url("Cahoot",r["id"])),None)
        if not job:
            raise ValueError("unrecognized lab request")
        requests.append("detail")
        # This posting changes after the list response, before detail validation.
        active=quality!="detail" or job is not rows[1]
        return dict(job,active=active,visibility="PUBLIC",
                    postingUrl="https://jobs.smartrecruiters.com/Cahoot/"+job["id"],
                    jobAd={"sections":{"jobDescription":{"text":"Build and maintain backend services in Python."}}})
    return read


def scan(db,day,count,listed=True,quality="ok",hour=9):
    from . import catalog
    requests=[]
    read=response(count,listed,quality,requests)
    now=timepoint(day,hour)
    failed=catalog.refresh(db,[BOARD],loader=lambda k:feeds.fetch(k,read),now=now)
    if (quality!="ok")!=(BOARD in failed):
        raise RuntimeError("fixture no longer exercises the intended transport condition")
    if quality=="detail" and requests.count("detail")<2:
        raise RuntimeError("the later detail failure was not reached")
    first,last,since=db.execute("SELECT first_seen,last_seen,missing_since FROM listings WHERE board=? AND post=?",
                                (BOARD,TARGET)).fetchone()
    gone=db.execute("SELECT withdrawn FROM observations WHERE board=? AND post=?",
                    (BOARD,str(TARGET))).fetchone()[0]
    events=[r[0] for r in db.execute("SELECT kind FROM events WHERE board=? AND post=? AND observed=? ORDER BY kind",
                                    (BOARD,str(TARGET),now))]
    drop=db.execute("SELECT reference FROM volume_drops WHERE run=(SELECT MAX(id) FROM runs)").fetchone()
    success=db.execute("SELECT successful FROM syncs WHERE board=?",(BOARD,)).fetchone()[0]
    extra=db.execute("SELECT 1 FROM listings WHERE board=? AND post=?",(BOARD,TARGET+2)).fetchone()
    return dict(events=events,source="failed" if failed else "drop" if drop else "ok",extra=bool(extra),
                state="withdrawn" if gone else "missing" if since else "live",
                count=db.execute("SELECT COUNT(*) FROM listings").fetchone()[0],
                sameFirst=first==timepoint(1),seenNow=last==now,committed=success==now,
                detailReads=requests.count("detail"))


@lru_cache(maxsize=128)
def simulate(prior="live",base=10,count=9,listed=False,quality="ok"):
    from . import catalog
    with closing(catalog.connect(":memory:")) as db:
        scan(db,1,base)
        if prior=="today":
            scan(db,DAY,base,False)
        elif prior in ("earlier","gone"):
            scan(db,2,base,False)
            if prior=="gone":
                scan(db,3,base,False)
        elif prior!="live":
            raise ValueError("invalid prior state")
        result=scan(db,DAY,count,listed,quality,14)
    if len(result["events"])>1 or not result["sameFirst"]:
        raise RuntimeError("lab reference changed")
    return result


def recovery():
    """The old job is absent in a partial scan. A valid new row precedes
    a failed detail. On retry, the original job is present again."""
    from . import catalog
    with closing(catalog.connect(":memory:")) as db:
        before=scan(db,1,2)
        failed=scan(db,2,3,False,"detail")
        again=scan(db,3,3)
        return dict(before=before,failed=failed,again=again)


# Each control edits exactly one input. These are fixed observations about
# the current implementation, not a universal policy for data feeds.
def situation(prior="live",base=10,count=9,listed=False,quality="ok"):
    return dict(prior=prior,base=base,count=count,listed=listed,quality=quality)


def row(title,tag,why,initial,control,other):
    return title,tag,why,initial,control,other


STATES={"live":"之前可见","today":"今天早些时候首次未见",
        "earlier":"前天首次未见","gone":"此前已标记下架"}
QUALITY={"ok":"列表与详情校验通过","detail":"第 2 条详情校验失败","page":"列表比声明的总数少 1 条"}
QUESTIONS={
    "详情失败":("当前这批数据有没有完整地交给写库函数？","先读到一条新记录，下一条详情却失效了。允许只交付第一条会有什么后果？"),
    "首次缺失":("哪一次成功检查首次提供了缺失证据？","发布方临时撤回一天，第二天又放回。第一次未见就判下架会怎样？"),
    "跨日缺失":("第一条缺失证据来自哪一个本地日期？","把第二次检查挪到第一次的同一天，还能算两天的证据吗？"),
    "重复检查":("相同状态在同一天被检查了几次？","把手工刷新次数加到一百，能让两个观察日期变得不同吗？"),
    "总量骤降":("这次确实完成了校验，但总数和上次相比怎样？","如果少掉的是整页，单条不在结果中能证明什么？用 20 条变 5 条和变 6 条对照。"),
    "重新出现":("这一行的编号在本次有效的返回值里吗？","真正看见一行和列表里没找到一行，需要同样强的完整性证明吗？"),
    "列表缺页":("声明总数与实际收到的行数相符吗？","假如缺掉的那一行恰好就是目标，当前判断还成立吗？"),
    "重复下架":("这次检查之前，记录已经处于什么状态？","同一个旧状态持续十天，每天都应再次发出相同事件吗？")
}

CASES={
    "scan":("官网没找到，能判定下架吗？","招聘板","三轮独立同步。每轮只预测目标编号会新增哪一种事件。",[
        row("详情中断","详情失败","读取详情未完成。整个来源保留先前成功的快照，本轮不产生目标事件。",
            situation(quality="detail"),{"quality":"ok"},{"listed":True}),
        row("首次检查","首次缺失","完整返回 9 条，之前可见的目标第一次缺失。记录首次未见日期。",
            situation(),{"quality":"page"},{"prior":"earlier"}),
        row("隔日核实","跨日缺失","前天已留下首次未见证据。不同日期再次完整检查仍未见，新增下架标记，保留历史记录。",
            situation("earlier"),{"prior":"today"},{"listed":True})]),
    "boundary":("校验通过，数量却突然减少","招聘板","甄别缺失证据的可靠性。三轮都按同一个版本的同步规则运行。",[
        row("整页缩减","总量骤降","原有 20 条，本次只有四分之一。触发骤降保护，不使用这次缺失作为下架证据。",
            situation("earlier",20,5),{"count":6},{"listed":True}),
        row("再次检查","重复检查","首次未见就在今天。同一天多次完整检查也不能提供跨日证据。",
            situation("today",20,6),{"prior":"earlier"},{"listed":True}),
        row("少量返回","重新出现","总量骤降限制缺失判断。已实际看到同一编号，仍会写入重新出现事件。",
            situation("gone",24,4,True),{"listed":False},{"quality":"detail"})]),
    "roster":("换到课程目录，哪些提醒值得发？","课程目录","把同一规则迁到课程目录。目标是一个课程班号，标记下架表示目录多日未列出。",[
        row("候补班","列表缺页","虽声称返回 17 条，实际只收到 16 条。不完整响应无法证明该班号缺失。",
            situation("earlier",18,17,False,"page"),{"quality":"ok"},{"listed":True}),
        row("专题班","重新出现","连续未见之后，这个班号在完整批次中再次出现。清除未见与下架标记。",
            situation("gone",18,16,True),{"listed":False},{"quality":"detail"}),
        row("讨论班","首次缺失","原有 19 条，小于当前骤降保护的最低基数 20。校验完整，首次记录未见。这也暴露了小样本的局限。",
            situation("live",19,4),{"base":20},{"prior":"earlier"})]),
    "shelf":("换到库存目录，什么时候标为不可见？","库存目录","将目标编号换成商品编号。仍然沿用同一套证据和去重规则。",[
        row("条目甲","跨日缺失","21 条变 6 条，大于四分之一。跨日第二次完整未见，可以触发下架事件。",
            situation("earlier",21,6),{"count":5},{"prior":"today"}),
        row("条目乙","重复下架","之前已经标记下架。本次没有恢复后再消失，不重复发出下架事件。",
            situation("gone",21,9),{"listed":True},{"prior":"earlier"}),
        row("条目丙","重新出现","目标首次未见后，今天稍晚又被确实读到。同一天也能记录重新出现。",
            situation("today",17,14,True),{"quality":"page"},{"listed":False})]),
    "delivery":("换到配送站目录，什么时候通知用户？","配送站点","把同一套观察规则用于配送站。站点列表每天更新，订阅者只关心自己的站点编号。",[
        row("站点甲","详情失败","列表里有目标编号，但另一个站点的详情校验失败。未完成整批校验，旧状态保持不变。",
            situation("gone",37,26,True,"detail"),{"quality":"ok"},{"listed":False}),
        row("站点乙","总量骤降","44 条变成 11 条，达到四分之一保护阈值。保护机制限制的是负面推断，已取回相同编号仍能证明重新出现。",
            situation("earlier",44,11,True),{"listed":False},{"quality":"page"}),
        row("站点丙","重复检查","上午已经记录过首次未见，下午的成功检查不会把同一天算成第二天。",
            situation("today",28,15),{"prior":"earlier"},{"listed":True})]),
    "recheck":("复测 · 接口恢复后的三条记录","招聘板","逐行判断本轮是否应发出新事件。先解释哪些事实足以改变之前的状态。",[
        row("条目甲","列表缺页","目标编号曾经可见，但本轮实际条数少于声明值。无法确认是目标消失还是分页缺失。",
            situation("live",29,22,False,"page"),{"quality":"ok"},{"listed":True}),
        row("条目乙","重复下架","此前已标记下架，本轮依然不在完整列表里，不能再次生成下架事件。",
            situation("gone",26,19),{"prior":"earlier"},{"listed":True}),
        row("条目丙","重新出现","本轮完整取回相同编号，之前已下架的岗位可以重新出现。",
            situation("gone",27,17,True),{"quality":"detail"},{"listed":False})]),
    "rescan":("复测 · 一个失败和两次重查","招聘板","只依据三段观察记录，预测新增事件。",[
        row("重查甲","重新出现","此前未见，这次完整数据里读到了相同编号。无需等待新的一天即可记录重新出现。",
            situation("earlier",40,25,True),{"quality":"detail"},{"listed":False}),
        row("重查乙","详情失败","列表里看到了目标，但同一批次稍后的详情失败。未完成的响应不能更新原有记录。",
            situation("earlier",40,35,True,"detail"),{"quality":"ok"},{"listed":False}),
        row("重查丙","首次缺失","40 条变 11 条，大于四分之一。之前可见且本轮首次完整未见。",
            situation("live",40,11),{"count":10},{"prior":"earlier"})]),
    "repeat":("复测 · 多次同步与边界条件","招聘板","在相邻日期和不同规模的批次上核对结论。",[
        row("批次甲","总量骤降","从 32 条下降到 8 条，正好是保护阈值。本次不能把前天的未见升级为下架。",
            situation("earlier",32,8),{"count":9},{"listed":True}),
        row("批次乙","跨日缺失","数据完整，8 条相对 31 条超过四分之一。本次与首次缺失不在同一天。",
            situation("earlier",31,8),{"base":32},{"quality":"page"}),
        row("批次丙","重复检查","同一天重复检查。首次未见仍然有效，但没有新的下架事件。",
            situation("today",31,23),{"prior":"earlier"},{"listed":True})])
}


def describe(input_row):
    membership="目标在列表内" if input_row["listed"] else "列表未见目标"
    return [f'{input_row["base"]} → {input_row["count"]} 条 · {membership}',QUALITY[input_row["quality"]]]


def build():
    output={}
    for idx,(key,(name,domain,task,rows)) in enumerate(CASES.items(),start=1):
        group=dict(provider="sync",platform="同步可靠性 · "+domain,field="上次 → 本次声明总数",
                   source="模拟"+domain+" · 2026-12-27 · 使用 CareerForge 的同一套同步代码",
                   name=name,task=task,hint="先判断批次能否用作证据，再看旧状态和日期。",
                   counter="如果同样的目标编号在下一次完整响应中再次出现，之前的判断需要怎样调整？",
                   takeaway="同一轮能否写库、能否从缺失推断变化、是否需要新增事件，是三个独立的问题。下架标记不会删除原记录。",
                   rows=[])
        for number,(title,tag,why,initial,control,other) in enumerate(rows):
            inputs=dict(original=initial,masked={**initial,**control},changed={**initial,**other})
            traces={mode:simulate(**item) for mode,item in inputs.items()}
            reference={mode:(trace["events"] or ["hold"])[0] for mode,trace in traces.items()}
            hint,counter=QUESTIONS[tag]
            group["rows"].append(dict(id=idx*10+number+1,title=title,location=STATES[initial["prior"]],
                                      values=describe(initial),inputs=inputs,traces=traces,tag=tag,why=why,
                                      hint=hint,counter=counter,reference=reference))
        output[key]=group
    return output


def main():
    parser=argparse.ArgumentParser(description="Replay offline sync cases in isolated in-memory databases.")
    parser.add_argument("--case",choices=list(CASES),default="scan")
    parser.add_argument("--recovery",action="store_true")
    args=parser.parse_args()
    if args.recovery:
        print(json.dumps(recovery(),indent=2))
        return
    for name,_,_,initial,control,other in CASES[args.case][3]:
        print(name)
        for mode,edits in zip(MODES,({},control,other)):
            trial={**initial,**edits}
            print(mode,trial,"->",simulate(**trial))


if __name__=="__main__":
    main()
