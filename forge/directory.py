"""Discover relevant boards from a pinned public directory, never from supplied URLs."""
from datetime import date, timedelta
import hashlib
from http.client import HTTPException
import json
import re
from urllib.error import HTTPError
from pathlib import Path

from . import feeds, watchlist

FILE = Path(__file__).resolve().parents[1]/"data/directory.json"
PROVIDERS = {"greenhouse":"gh", "lever":"lv", "ashby":"ash"}
PROBE_LIMIT = 3
TRACK_LIMIT = 40
# Deliberate "find more" requests have their own budget. They neither consume
# Watch.txt trials nor change the scheduled scan's three-probe allowance.
EXPLORE_BATCH = 8
EXPLORE_LIMIT = 24
EXTRA = "more:"
# Dated public examples rank *untried* sources only. No URLs, feed status
# or job data are imported from search results. See docs/DIRECTORY.md.
REVIEWED = "2026-12-27"
EXAMPLES = {
    ("gh","perpay"):(4034578007,"Perpay","2027 全栈校招，Python / Django，列出 1 至 2 段全栈实习。"),
    ("gh","opensesame"):(8418272,"OpenSesame","美国远程软件实习，接受在读或毕业不超过 12 个月。"),
    ("ash","sierra"):("149f368c-52d5-408f-ba26-ad888f318a00","Sierra","2027 Agent 软件校招，旧金山或纽约，详见动态招聘页。"),
    ("gh","cognitiv"):(4567394009,"Cognitiv","机器学习基础设施，毕业窗口到 2027 年夏，另收近一年毕业生。"),
    ("gh","moloco"):(8220100003,"Moloco","美国后端方向暑期实习，须在实习期间保持在读。"),
    ("gh","singlestore"):(8205427,"SingleStore","2027 数据库引擎校招，旧金山或西雅图。"),
    ("gh","workshop"):(5237900007,"Workshop","2027 软件暑期实习，须能在奥马哈混合办公。"),
    ("gh","thebrattlegroup"):(4751955005,"The Brattle Group","数据与 AI 工程，2027 年 7 月到岗，明确无移民担保。"),
}
PRIORITY = """applied chicagotradingcampus spotify 8451university openai alltrails
    idmeuniversityrecruiting benchling veeva drwuniversityjobs belvederetrading cerebras
    alarmcom handshake quantco- addepar1 exa field-ai amplitude baseten kitware
    boxinc confluent arizeai deepgram waabi astranis mintlify bosonai
    coursera cartesia woven-by-toyota gleanwork anaplan cohere atomicmachines axon
    d-Matrix attentive crusoe asapp-2 appian astronomer shieldai""".lower().split()
SKIP = re.compile(r"(?:impltest|demo-|talentcommunity|invitationonly|earlycareer202[0-6]|^.{1,2}$)",re.I)


def install(db):
    db.execute("""CREATE TABLE IF NOT EXISTS directory_checks (
        board TEXT PRIMARY KEY, provider TEXT NOT NULL, slug TEXT NOT NULL,
        name TEXT NOT NULL, day TEXT NOT NULL, result TEXT NOT NULL,
        seen INTEGER NOT NULL, matches INTEGER NOT NULL, note TEXT NOT NULL)""")


def identity(name):
    # A campus board may publish parallel pages for its website and external
    # links with different posting IDs. Compare the campus label, preserving
    # the original name and board for display and historical links.
    name=re.sub(r"(?i)(\bcampus)\s*-\s*(?:website|external, not advertised)$",r"\1",name)
    return re.sub("[^a-z0-9]","",name.lower())


def collect(rows, blocked=()):
    """Offline release operation on CC0 data, not called by the daily scanner."""
    deny={v.strip().casefold() for v in blocked if v.strip() and not v.lstrip().startswith("#")}
    known={identity(n) for _,slug,name in feeds.SITES.values() for n in (slug,name)}
    pairs={}
    for row in rows:
        provider=row.get("provider")
        p=PROVIDERS.get(provider)
        s=row.get("slug")
        if (not p or row.get("status")!="ok" or row.get("region") or row.get("site") or
                not isinstance(s,str) or not watchlist.SLUG.fullmatch(s) or SKIP.search(s) or
                (provider+":"+s).casefold() in deny):
            continue
        if identity(s) in known or row.get("name") and identity(row["name"]) in known:
            continue
        board=watchlist.key(p,s)
        if board in feeds.SITES:
            continue
        pairs.setdefault(board,(p,s))
    # Prefer campus and software-oriented boards, then interleave the remainder
    # deterministically so one platform or alphabetic range cannot fill the queue.
    def priority(pair):
        p,s=pair
        label=s.lower()
        rank=PRIORITY.index(label) if label in PRIORITY else len(PRIORITY)
        if rank==len(PRIORITY) and not re.search(r"university|campus|intern|earlycareers",label):
            rank+=1
        return rank,hashlib.sha256(f"{p}:{s}".encode()).digest()
    return sorted(pairs.values(),key=priority)


def release_pairs(rows,blocked=()):
    """Merge independent examples without undoing opt-outs or directory exclusions."""
    rows=list(rows)
    blocked=list(blocked)
    base=collect(rows,blocked)
    known={(p,s.lower()):(p,s) for p,s in base}
    listed={(PROVIDERS.get(r.get("provider")),s.lower())
            for r in rows if isinstance(s:=r.get("slug"),str)}
    deny={v.strip().casefold() for v in blocked}
    labels={p:name for name,p in PROVIDERS.items()}
    first=[]
    for p,s in EXAMPLES:
        key=p,s.lower()
        if ((key in listed and key not in known) or key in watchlist.KNOWN or
                f"{labels[p]}:{s}".casefold() in deny):
            continue
        first.append(known.get(key,(p,s)))
    return first+[pair for pair in base if pair not in first]


def pool(path=FILE):
    items=json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(items,list) or not 1<=len(items)<=5000:
        raise ValueError("invalid directory")
    result={}
    for p,s in items:
        if p not in PROVIDERS.values() or not watchlist.SLUG.fullmatch(s):
            raise ValueError("invalid directory entry")
        key=watchlist.key(p,s)
        if key in result or key in feeds.SITES or (p,s.lower()) in watchlist.KNOWN:
            raise ValueError("duplicate or built-in directory entry")
        result[key]=(p,s)
    return result


def validate_row(row):
    board,p,slug,name,day,result,seen,matches,note=row
    if not isinstance(note,str):
        raise ValueError("invalid discovery note")
    note=note.removeprefix(EXTRA)
    if (p not in PROVIDERS.values() or not watchlist.SLUG.fullmatch(slug) or board!=watchlist.key(p,slug)
            or board in feeds.SITES or (p,slug.lower()) in watchlist.KNOWN or
            not valid_name(name) or day!=date.fromisoformat(day).isoformat() or
            result not in {"checking","tracked","empty","error","duplicate"} or
            note not in {"","network","invalid","limit","unlisted"} or
            (note=="unlisted" and (result!="error" or seen!=0 or matches!=0)) or
            type(seen) is not int or type(matches) is not int or not 0<=matches<=seen or
            (result=="tracked" and matches==0)):
        raise ValueError("invalid recorded directory check")


def valid_name(name):
    return (isinstance(name,str) and name.strip()==name and 0<len(name)<=100 and
            not re.search(r"[\x00-\x1f\x7f<>@\u202a-\u202e\u2066-\u2069]",name))


def tracked(db):
    result={}
    for row in db.execute("SELECT * FROM directory_checks WHERE result='tracked'"):
        validate_row(row)
        board,p,s,name=row[:4]
        result[board]=(p,s,name)
    return result


def registry(db):
    # Manual actions still control whether a promoted board is active. Keep
    # the spelling and identity of the verified board for historical links.
    return {**watchlist.sites(db),**tracked(db)}


def reserved(db,today):
    return db.execute("SELECT count(*) FROM directory_checks WHERE day=? AND note NOT GLOB 'more:*'",
                      (today.isoformat(),)).fetchone()[0]


def available(db,today,expand):
    day=today.isoformat()
    if db.execute("SELECT 1 FROM directory_checks WHERE day=? AND note='more:limit'",(day,)).fetchone():
        return 0
    if expand:
        if db.execute("SELECT 1 FROM directory_checks WHERE day=? AND note='limit'",(day,)).fetchone():
            return 0
        used=db.execute("SELECT count(*) FROM directory_checks WHERE day=? AND note GLOB 'more:*'",(day,)).fetchone()[0]
        return max(0,min(EXPLORE_BATCH,EXPLORE_LIMIT-used))
    used=reserved(db,today)
    personal=db.execute("SELECT count(*) FROM watch_sources WHERE probe_day=?",(day,)).fetchone()[0]
    return max(0,min(PROBE_LIMIT-used,watchlist.BUDGET-used-personal))


def unclaimed(db,items):
    """Exclude active, paused and same-name sources from both preview and discovery."""
    sites=registry(db)
    known={identity(n) for _,slug,name in sites.values() for n in (slug,name)}
    for b,(p,slug) in items.items():
        if b not in sites and identity(slug) not in known:
            yield b


def preview(db,items):
    """Read-only shortlist of first attempts. No reservations, clock or requests."""
    checked={row[0] for row in db.execute("SELECT board FROM directory_checks")}
    result=[]
    for b in unclaimed(db,items):
        if b in checked:
            continue
        p,s=items[b]
        row=dict(slug=s,name=s,source=feeds.PLATFORMS[p])
        if (p,s) in EXAMPLES:
            pid,name,note=EXAMPLES[p,s]
            row.update(name=name,note=note,reviewed=REVIEWED,url=feeds.job_url(b,pid,{b:(p,s,name)}))
        result.append(row)
        if len(result)>=EXPLORE_BATCH:
            break
    return result


def select(db,items,today,*,expand=False):
    """Skip active, paused and recently checked boards in either mode."""
    left=available(db,today,expand)
    if left<=0 or len(tracked(db))>=TRACK_LIMIT:
        return []
    prior={b:(date.fromisoformat(d),r) for b,d,r in
           db.execute("SELECT board,day,result FROM directory_checks")}
    fresh,repeat=[],[]
    for b in unclaimed(db,items):
        if b not in prior:
            fresh.append(b)
        else:
            stamp,status=prior[b]
            wait={"checking":1,"error":14,"empty":45}.get(status)
            if wait and today>=(due:=stamp+timedelta(days=wait)):
                repeat.append((due,b))
    # A long directory can otherwise postpone every recheck until all fresh
    # slugs are exhausted. Prioritize one due board, keeping the same cap.
    overdue=[b for _,b in sorted(repeat)]
    return (overdue[:1]+fresh+overdue[1:])[:left]


def read_board(board,sites):
    # Even paginated boards have a firm cap during discovery, including retries.
    attempts=0
    def bounded(url):
        nonlocal attempts
        if attempts>=4:
            raise ValueError("discovery request cap")
        attempts+=1
        return feeds.get_json(url)
    return feeds.fetch(board,read=bounded,sites=sites)


def evaluate(board,provider,slug,data,sites,qualifies):
    posts=feeds.validate(data,provider)
    name=slug
    if provider=="gh":
        # Only ordinary outer spaces are formatting. Control characters,
        # ambiguous identities and invalid types still fail closed.
        names=set()
        for r in posts.values():
            raw=r.get("company_name")
            if not isinstance(raw,str) or len(raw)>120 or not valid_name(raw.strip(" ")):
                raise ValueError("invalid company identity")
            names.add(raw.strip(" "))
        if len(names)!=1 or not valid_name(name:=names.pop()):
            raise ValueError("inconsistent company identity")
    # Lever and Ashby hosts and paths are verified by feeds.adapt. Their
    # public payload need not identify a company; retain the exact board slug.
    identities={identity(t) for _,s,n in sites.values() for t in (s,n)}
    if {identity(name),identity(slug)} & identities:
        return name,"duplicate",len(posts),0
    if re.search(r"\b(?:not advertised|internal only|do not publish)\b",name,re.I):
        raise ValueError("not a public discovery board")
    matched=sum(1 for post in posts.values() if qualifies(board,post))
    return name,"tracked" if matched else "empty",len(posts),matched


def discover(db,today,items,qualifies,loader=None,progress=None,*,adopt=None):
    """Prefetch for a daily run, or save each extra board on explicit request."""
    ready={}
    sites=registry(db)
    room=max(0,TRACK_LIMIT-len(tracked(db)))
    tag=EXTRA if adopt is not None else ""
    for board in select(db,items,today,expand=adopt is not None):
        if len(ready)>=room:
            break
        p,s=items[board]
        checking=(board,p,s,s,today.isoformat(),"checking",0,0,tag)
        validate_row(checking)
        with db:
            db.execute("INSERT OR REPLACE INTO directory_checks VALUES(?,?,?,?,?,?,?,?,?)",checking)
        note=""
        try:
            data=loader(board) if loader else read_board(board,{board:(p,s,s)})
            name,result,seen,matches=evaluate(board,p,s,data,sites,qualifies)
            row=(board,p,s,name,today.isoformat(),result,seen,matches,tag)
            validate_row(row)
            proposed={**sites,board:(p,s,name)}
            with db:
                db.execute("INSERT OR REPLACE INTO directory_checks VALUES(?,?,?,?,?,?,?,?,?)",row)
                if result=="tracked" and adopt is not None:
                    # One board and all its listings share a transaction. A
                    # malformed posting rolls back to the reserved trial.
                    adopt(board,data,proposed)
            if result=="tracked":
                ready[board]=data if adopt is None else matches
                sites=proposed
        except (OSError,HTTPException,ValueError,TypeError,AttributeError,KeyError,RuntimeError) as exc:
            name,result,seen,matches=s,"error",0,0
            note=("limit" if isinstance(exc,HTTPError) and exc.code==429 else
                  "unlisted" if isinstance(exc,feeds.EmptyBoard) else
                  "network" if isinstance(exc,(OSError,HTTPException)) else "invalid")
            row=(board,p,s,name,today.isoformat(),result,seen,matches,tag+note)
            validate_row(row)
            with db:
                db.execute("INSERT OR REPLACE INTO directory_checks VALUES(?,?,?,?,?,?,?,?,?)",row)
        if progress:
            progress(board,"Discovery: "+result)
        if note=="limit":
            break
    return ready


def summary(db,enabled=True):
    history=db.execute("SELECT * FROM directory_checks ORDER BY day DESC,rowid DESC").fetchall()
    for r in history:
        validate_row(r)
    recent=[dict(board=b,source=feeds.PLATFORMS[p],slug=s,name=n,day=d,result=r,seen=v,
                 matches=m,note=note.removeprefix(EXTRA),extra=note.startswith(EXTRA))
            for b,p,s,n,d,r,v,m,note in history[:12]]
    extra=[r for r in history if r[8].startswith(EXTRA)]
    last=None
    if extra:
        day=extra[0][4]
        batch=[r for r in extra if r[4]==day]
        last=dict(day=day,tried=len(batch),boards=[r[0] for r in batch if r[5]=="tracked"],
                  seen=sum(r[6] for r in batch),matches=sum(r[7] for r in batch),
                  failures=sum(r[5] in ("error","checking") for r in batch),
                  limited=any(r[8]==EXTRA+"limit" for r in batch))
    active=list(tracked(db))
    upcoming=[]
    if enabled and len(active)<TRACK_LIMIT:
        try:
            upcoming=preview(db,pool())
        except (OSError,TypeError,ValueError):
            # An unavailable directory must never block offline access to existing jobs.
            pass
    return dict(enabled=enabled,checked=len(history),tracked=active,recent=recent,upcoming=upcoming,
                maxProbes=PROBE_LIMIT,maxTracked=TRACK_LIMIT,extraBatch=EXPLORE_BATCH,extraLimit=EXPLORE_LIMIT,
                lastExplore=last)
