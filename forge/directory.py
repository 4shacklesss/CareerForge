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


def select(db,items,today,*,expand=False):
    """Skip active, paused and recently checked boards in either mode."""
    sites=registry(db)
    left=available(db,today,expand)
    if left<=0 or len(tracked(db))>=TRACK_LIMIT:
        return []
    prior={b:(date.fromisoformat(d),r) for b,d,r in
           db.execute("SELECT board,day,result FROM directory_checks")}
    known={identity(n) for _,slug,name in sites.values() for n in (slug,name)}
    fresh,repeat=[],[]
    for b,(p,slug) in items.items():
        if b in sites or identity(slug) in known:
            continue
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
    return dict(enabled=enabled,checked=len(history),tracked=list(tracked(db)),recent=recent,
                maxProbes=PROBE_LIMIT,maxTracked=TRACK_LIMIT,extraBatch=EXPLORE_BATCH,extraLimit=EXPLORE_LIMIT,
                lastExplore=last)
