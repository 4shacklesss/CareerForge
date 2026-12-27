"""Offline screening lab. Only hand-picked public fields and synthetic fixtures.

The build runs the same provider adapters and catalog extractor as discovery.
No feed, application history or profile is read. The browser can independently
re-run a small model of this experiment and compare it with these results.
"""
import argparse
from contextlib import closing
from functools import lru_cache
import json

from . import feeds


SUMMER="Summer Internship"
GRAD="Full-Time: New Grad"
EXPERIENCED="Full-Time: Experienced"
NY="New York, New York, United States"
SEA="Seattle, WA"
SF="San Francisco, CA"
LONDON="London, United Kingdom"
FIELDS={"gh":"Employment Type","lv":"categories.commitment","ash":"employmentType"}
MODES=("original","masked","changed")


def item(pid,title,location,values,tag,why):
    return dict(id=pid,title=title,location=location,values=values,tag=tag,why=why)


# Only the first three rows are historical job records. All other rows are
# teaching examples. Use stable IDs so an older attempt still makes sense.
CASES={
    "origin":dict(
        provider="gh",name="三条同名职位，该保留哪些？",
        source="Jane Street · 纽约 · 2026-12-26 公开招聘板样本",
        task="假设你在做美国软件工程校招初筛。请逐条预测结果，再解释只看标题会漏掉什么。",
        hint="如果隐藏岗位编号和招聘类型，这三条记录还剩下什么区别？",
        counter="假设只用公司、标题和城市去重，先读到有经验全职时，另外两条会怎样？",
        takeaway="职位编号决定是哪条记录，岗位类型决定走哪条筛选路径。实习和应届要保留各自的编号。有经验全职不进入当前列表。招聘类型本身无法证明毕业月份或担保资格。",
        rows=[
            item(8599644002,"Software Engineer",NY,[SUMMER],"实习信号","招聘类型明确写了暑期实习。"),
            item(4274288002,"Software Engineer",NY,[EXPERIENCED],"经验门槛","招聘方明确要求有经验。"),
            item(8594541002,"Software Engineer",NY,[GRAD],"校招信号","全职类型明确带有 New Grad。"),
        ]),
    "conflict":dict(
        provider="gh",name="标题和字段冲突时，信谁？",source="边界测试 · 模拟招聘板",
        task="接口升级后，同一字段可能出现两次。预测哪几条应当保留，说明你的冲突处理方式。",
        hint="把明确冲突、重复字段和缺失字段分开考虑。你能区分它们吗？",
        counter="如果把两项重复字段的顺序反过来，取第一项的规则会给出相同结论吗？",
        takeaway="已知冲突时保留待核状态，避免依靠字段顺序。缺失字段仍允许独立的标题证据。保留原始记录，等下次核查。",
        rows=[
            item(101,"Backend Engineer Intern",SEA,[GRAD],"字段冲突","标题是实习，字段写应届全职，两项证据相冲突。"),
            item(102,"Python Developer",SEA,[GRAD,SUMMER],"字段冲突","存在两个招聘类型，不能靠顺序选择。"),
            item(103,"Software Engineer I",SEA,[],"校招信号","字段缺失，但标题有初级职级 I。"),
        ]),
    "handoff":dict(
        provider="gh",name="接手另一支团队的数据，该怎么判断？",source="迁移练习 · 模拟软件岗位",
        task="三条岗位都在美国。对照职级和招聘类型，分别预测当前规则会把它们送到哪里。",
        hint="先单独用标题分类。再把合同字段加回来，两次结论有什么差别？",
        counter="如果要求招聘方在岗位标题中写清所有条件，哪些可用的结构化字段会被浪费？",
        takeaway="分别读取标题和招聘方字段。清楚的应届类型能补上缺失的职级，但与标题矛盾的实习类型需要复核。经验要求不会因为职责相关而消失。",
        rows=[
            item(701,"Backend Engineer I",SEA,[SUMMER],"字段冲突","标题是初级全职信号，字段却是暑期实习，当前规则暂停收录。"),
            item(702,"Python Developer",NY,[GRAD],"校招信号","标题没有职级，原始字段明确标记应届全职。"),
            item(703,"Full Stack Software Engineer",SEA,[EXPERIENCED],"经验门槛","工作方向相关，但这一条明确要求有经验。"),
        ]),
    "transfer":dict(
        provider="ash",name="换一个平台，还能用原来的规则吗？",source="迁移练习 · 模拟 Ashby 职位",
        task="现在收到另一种接口。全部职位都来自同一家公司，请独立判断各自的类别与保留条件。",
        hint="先推断每个原生字段表达了什么，再判断它和校招职级的关系。",
        counter="如果全职都等同于校招，工作了十年的工程师该投哪个全职入口？",
        takeaway="适配层先把平台自己的字段翻译成统一信号。FullTime 只能说明工时性质，Intern 有明确的实习含义。地点和资深职级仍需独立判断。",
        rows=[
            item(201,"AI Applications Engineer",SF,["FullTime"],"全职与校招","全职没有提供应届或初级职级的证据。"),
            item(202,"Python Developer",SF,["Intern"],"实习信号","这个平台用 employmentType 的 Intern 表示实习。"),
            item(203,"Senior Backend Engineer",SF,["Intern"],"经验门槛","职级明确写着 Senior，不能用实习字段覆盖。"),
        ]),
    "alternate":dict(
        provider="lv",name="同一家公司，三个城市",source="迁移练习 · 模拟 Lever 职位",
        task="把地点与招聘类型分开，说明哪个条件会让结论发生变化。",
        hint="先画一个地点范围，再看每条记录有没有足够的岗位类型线索。",
        counter="如果一个团队在美国和英国共用招聘模板，英国办公室也算目标地点吗？",
        takeaway="不同来源的字段名和值需要分别核对。单个有效条件无法替代其他条件。职位标题有明确职级时，即使是全职也可以识别为初级。",
        rows=[
            item(301,"Software Engineer",LONDON,["Internship"],"地点范围","职位在伦敦，超出本次美国筛选范围。"),
            item(302,"Backend Engineer I",SEA,["Full-time"],"校招信号","标题里的 I 是这里采用的初级信号。"),
            item(303,"Full Stack Developer",SF,["Internship"],"实习信号","Lever 的 commitment 明确标示实习。"),
        ]),
    "recall":dict(
        provider="gh",name="换一组字段，从头推一次",source="独立复测 · 模拟新公司",
        task="这里有三条新的职位。只依据提供的字段判断，并写下哪些信息依然不能确定。",
        hint="区分“没有证据”和“有证据但互相冲突”。",
        counter="如果一条记录没有写职位类型，你能仅凭工程师这个名字推断出应届身份吗？",
        takeaway="必须分别核对岗位、地点、职级与记录身份。不确定时等待更多证据。不能推断求职者的身份、毕业月份或工作许可。",
        rows=[
            item(401,"Full Stack Developer",SEA,[],"全职与校招","标题和字段都没有对应的初级或实习信号。"),
            item(402,"Backend Engineer",SF,[GRAD],"校招信号","招聘类型明确写了应届全职。"),
            item(403,"Python Developer Intern",SEA,[EXPERIENCED],"字段冲突","实习标题遇到明确的有经验全职字段，需要核对。"),
        ]),
    "review":dict(
        provider="lv",name="在不同地点重做一次筛选",source="独立复测 · 模拟另一家公司的 Lever 招聘板",
        task="检查实习信号、职级和地点分别起了什么作用。请先保留自己的判断，再检查实现。",
        hint="如果把三条记录都改成相同的城市，还有哪些独立的筛选条件？",
        counter="两个岗位有相同的合同类型，但一个有明确的资深职级。直接按合同类型分类会怎样？",
        takeaway="统一字段能够还原实习信息。资深职级和地点范围仍然要分别核对。单条结论不能外推给整家公司。",
        rows=[
            item(501,"Senior Python Developer",NY,["Internship"],"经验门槛","资深职级和实习信号不一致，需要核对。"),
            item(502,"Full Stack Developer",SF,["Internship"],"实习信号","平台用 commitment 字段单独说明实习。"),
            item(503,"AI Applications Engineer Intern",LONDON,["Internship"],"地点范围","实习类型成立，但工作地点在英国。"),
        ]),
}


def variants(provider,values):
    """Mask or replace exactly the contract field; keep the ID and JD fixed."""
    pos,neg={"gh":(SUMMER,EXPERIENCED),"lv":("Internship","Full-time"),"ash":("Intern","FullTime")}[provider]
    return dict(original=values,masked=[],changed=[neg if values==[pos] else pos])


def fixture(provider,row,values):
    board=("janestreet" if row["id"]>1000000 else "sample") if provider=="gh" else provider+"-lab"
    sites={board:(provider,"janestreet" if provider=="gh" else "lab","Lab")}
    title,place=row["title"],row["location"]
    if provider=="gh":
        raw=dict(id=row["id"],title=title,location={"name":place},content="",
                 metadata=[dict(name=FIELDS["gh"],value_type="single_select",value=value) for value in values])
    else:
        pid=f"00000000-0000-4000-8000-{row['id']:012d}"
        url=feeds.job_url(board,pid,sites)
        if provider=="lv":
            raw=dict(id=pid,text=title,hostedUrl=url,categories=dict(location=place))
            if values:
                raw["categories"]["commitment"]=values[0]
        else:
            raw=dict(id=pid,title=title,location=place,jobUrl=url)
            if values:
                raw["employmentType"]=values[0]
    return board,feeds.adapt(board,raw,sites)


def run(provider,row,values):
    from .catalog import extract
    board,post=fixture(provider,row,values)
    job=extract(board,post,"")
    return job["kind"] if job else "skip"


def build():
    result={}
    for key,case in CASES.items():
        source=case["provider"]
        rows=[]
        for item_data in case["rows"]:
            options=variants(source,item_data["values"])
            reference={mode:run(source,item_data,values) for mode,values in options.items()}
            rows.append(dict(**item_data,changed=options["changed"],reference=reference))
        result[key]={**case,"platform":feeds.PLATFORMS[source],"field":FIELDS[source],"rows":rows}
    return result


def reconcile():
    """Reproduce a type-only edit. All observations live in a private memory DB."""
    from . import catalog, changes
    rows=CASES["origin"]["rows"]
    board="janestreet"
    pid=rows[0]["id"]
    key=f"{board}:{pid}"
    # The second response is a controlled intervention, not an observed
    # change to either of the original listings.
    with closing(catalog.connect(":memory:")) as db:
        def step(change,when):
            posts=[fixture("gh",r,[GRAD] if change and r["id"]==pid else r["values"])[1] for r in rows]
            batch=dict(jobs=posts,meta=dict(total=len(posts)))
            catalog.apply_board(db,board,batch,when)
            jobs=[]
            for number,body,first in db.execute("SELECT post,payload,first_seen FROM listings ORDER BY post"):
                jobs.append(dict(json.loads(body),key=f"{board}:{number}",first=first,missing=None))
            changes.related(jobs)
            current=next(j for j in jobs if j["key"]==key)
            events=[kind for kind, in db.execute(
                "SELECT kind FROM events WHERE board=? AND post=? AND observed=? ORDER BY kind",
                (board,str(pid),when))]
            digest=db.execute("SELECT digest FROM observations WHERE board=? AND post=?",
                              (board,str(pid))).fetchone()[0]
            return (dict(count=len(jobs),kind=current["kind"],events=events,
                         related=len(current.get("related",[]))),current["first"],digest)
        before,first,a=step(False,"2026-12-26T18:00:00+00:00")
        after,again,b=step(True,"2026-12-27T18:00:00+00:00")
    return dict(key=key,before=before,after=after,sameFirst=first==again,sameDigest=a==b)


@lru_cache(maxsize=1)
def bundle():
    # Static, public cases only. Exclude browser answers and local data files.
    from . import sync_lab
    return json.dumps(dict(sets={**build(),**sync_lab.build()},change=reconcile(),recovery=sync_lab.recovery()),ensure_ascii=False,
                      separators=(",",":")).replace("<",r"\u003c")


def main():
    parser=argparse.ArgumentParser(description="Run an offline CareerForge screening experiment.")
    parser.add_argument("--case",choices=list(CASES),default="origin")
    parser.add_argument("--mode",choices=MODES+("all",),default="all")
    parser.add_argument("--reconcile",action="store_true",help="test a type-only change in a fresh in-memory database")
    args=parser.parse_args()
    if args.reconcile:
        print(json.dumps(reconcile(),ensure_ascii=False,indent=2))
        return
    case=CASES[args.case]
    src=case["provider"]
    print(case["source"],feeds.PLATFORMS[src])
    for row in case["rows"]:
        for mode,values in variants(src,row["values"]).items():
            if args.mode in (mode,"all"):
                print(row["id"],mode,FIELDS[src],values,"->",run(src,row,values))


if __name__=="__main__":
    main()
