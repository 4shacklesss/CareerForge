"""Expand from explicitly supplied public ATS links without following the URLs."""
from datetime import timedelta
import re
from urllib.parse import urlsplit

from .changes import local_day
from .feeds import SITES, GUID

HOSTS = {"job-boards.greenhouse.io":"gh", "boards.greenhouse.io":"gh",
         "jobs.lever.co":"lv", "jobs.ashbyhq.com":"ash",
         "jobs.smartrecruiters.com":"sr","careers.smartrecruiters.com":"sr"}
SLUG = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,43}")
KNOWN = {(p,slug.lower()) for p,slug,_ in SITES.values()}
BUDGET = 5


def install(db):
    db.execute("""CREATE TABLE IF NOT EXISTS watch_sources(
        board TEXT PRIMARY KEY, provider TEXT NOT NULL, slug TEXT NOT NULL,
        active INTEGER NOT NULL, probe_day TEXT)""")


def parse(link):
    """Accept board and job URLs. Discard query, fragment, and individual job ID."""
    if len(link)>2048 or any(ord(c)<33 or c=="\\" for c in link):
        raise ValueError("invalid URL")
    url=urlsplit(link)
    provider=HOSTS.get(url.netloc.lower())
    if url.scheme!="https" or not provider:
        raise ValueError("unknown host")
    slug,*tail=url.path.removeprefix("/").removesuffix("/").split("/")
    if not SLUG.fullmatch(slug):
        raise ValueError("invalid board")
    if tail:
        if provider=="gh":
            ok=len(tail)==2 and tail[0]=="jobs" and re.fullmatch(r"[1-9][0-9]{0,15}",tail[1])
        elif provider=="sr":
            ok=(url.netloc.lower()=="jobs.smartrecruiters.com" and len(tail)==1 and
                re.fullmatch(r"[1-9][0-9]{0,15}(?:-[a-zA-Z0-9._-]+)?",tail[0]) and
                int(tail[0].split("-",1)[0])<2**53)
        else:
            ok=len(tail) in (1,2) and GUID.fullmatch(tail[0].lower()) and tail[1:] in ([],["apply"])
        if not ok:
            raise ValueError("invalid job link")
    return provider,slug


def key(provider,slug):
    return f"x{provider}-{slug.lower()}"


def configure(db,path):
    """Watch.txt is an optional, editable list. A read error leaves prior settings intact."""
    try:
        if path.is_symlink():
            raise ValueError("not a regular watchlist")
        with path.open("rb") as source:
            raw=source.read(524289)
        if len(raw)>524288:
            raise ValueError("too large")
        lines=raw.decode("utf-8-sig").splitlines()
    except FileNotFoundError:
        lines=[]
    except (OSError,ValueError):
        return {"warning":"无法读取 Watch.txt，保留原有配置。请使用小于等于 512 KiB 的 UTF-8 文本。"}
    added={}
    rejected=duplicates=0
    for line in lines:
        link=line.strip()
        if not link or link.startswith("#"):
            continue
        try:
            provider,slug=parse(link)
        except ValueError:
            rejected+=1
            continue
        board=key(provider,slug)
        if (provider,slug.lower()) in KNOWN or board in added or board in SITES:
            duplicates+=1
            continue
        added[board]=(provider,slug)
    with db:
        db.execute("UPDATE watch_sources SET active=0 WHERE active=1")
        for board,(provider,slug) in added.items():
            db.execute("""INSERT INTO watch_sources(board,provider,slug,active) VALUES(?,?,?,1)
                        ON CONFLICT(board) DO UPDATE SET active=1""",(board,provider,slug))
    return {"rejected":rejected,"duplicates":duplicates}


def sites(db):
    """Paused boards remain addressable so historical listings survive restarts."""
    registry=dict(SITES)
    for board,p,slug in db.execute("SELECT board,provider,slug FROM watch_sources"):
        if (p not in HOSTS.values() or not SLUG.fullmatch(slug) or
                board!=key(p,slug) or board in SITES):
            raise ValueError("invalid stored source")
        registry[board]=(p,slug,slug)
    return registry


def select(db,today,reserved=0):
    """Always refresh successful boards. Probe up to five new or failed boards per local day."""
    day=today.isoformat()
    retry=(today-timedelta(days=7)).isoformat()
    left=BUDGET-reserved-db.execute("SELECT count(*) FROM watch_sources WHERE probe_day=?",(day,)).fetchone()[0]
    rows=db.execute("""SELECT w.board,w.probe_day,s.successful,s.checked FROM watch_sources w
                      LEFT JOIN syncs s ON s.board=w.board WHERE w.active=1
                      ORDER BY w.probe_day,w.rowid""").fetchall()
    result=[]
    with db:
        for board,probe,success,checked in rows:
            if success:
                result.append(board)
            elif checked and local_day(checked)>retry:
                continue
            elif probe==day or left>0:
                if probe!=day:
                    db.execute("UPDATE watch_sources SET probe_day=? WHERE board=?",(day,board))
                    left-=1
                result.append(board)
    return result


def status(db):
    return {b:bool(active) for b,active in db.execute("SELECT board,active FROM watch_sources")}
