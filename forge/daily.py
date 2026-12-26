"""Local scheduling, portable startup state and single-writer protection."""
from contextlib import closing, contextmanager
from datetime import datetime
import json
import os
import time

from .catalog import ROOT, connect, render, seed, snapshot, refresh
from . import watchlist
from .feeds import EMPLOYERS, check_id, SITES

TABLES={"listings":6,"syncs":4,"observations":4,"events":5,"runs":6,"checks":6,"volume_drops":3}


def initialize(db, starter=ROOT/"data/starter.json"):
    """Keep indexed examples independent from complete API snapshots and daily events."""
    restore(db,starter)
    with db:
        for row in json.loads((ROOT/"data/reviewed-v02.json").read_text(encoding="utf8")):
            stamp=row["reviewed"]
            row["indexed"]=True
            db.execute("INSERT OR IGNORE INTO listings VALUES(?,?,?,?,?,NULL)",
                       (row["board"],row["id"],json.dumps(row,ensure_ascii=False),stamp,stamp))


def restore(db, starter):
    """Only a fresh checkout gets the public release snapshot. Never replace live history."""
    if db.execute("SELECT 1 FROM listings LIMIT 1").fetchone():
        return
    if not starter.exists():
        seed(db,include_snapshot=True)
        return
    data=json.loads(starter.read_text(encoding="utf8"))
    for b,pid,payload,*_ in data["listings"]:
        record=json.loads(payload)
        if not check_id(SITES[b][0],pid) or record["board"]!=b or record["id"]!=pid:
            raise ValueError("invalid release data")
    with db:
        data.setdefault("volume_drops",[])  # Pre-guard public snapshots.
        for table,n in TABLES.items():
            db.executemany(f"INSERT INTO {table} VALUES({','.join(['?']*n)})",data[table])


def export_public(db, target):
    """Explicit release operation on a public-only catalog, never invoked on refresh."""
    if watchlist.status(db):
        raise ValueError("refusing to publish a personal watchlist")
    data={k:db.execute("SELECT * FROM "+k+" ORDER BY rowid").fetchall() for k in TABLES}
    target.write_text(json.dumps(data,ensure_ascii=False,indent=1)+"\n",encoding="utf8",newline="\n")


@contextmanager
def exclusive(path):
    """OS lock is released on termination, including an interrupted sync."""
    with path.open("a+b") as f:
        if not f.tell():
            f.write(b"0")
            f.flush()
        f.seek(0)
        try:
            if os.name=="nt":
                import msvcrt
                msvcrt.locking(f.fileno(),msvcrt.LK_NBLCK,1)
            else:
                import fcntl
                fcntl.flock(f.fileno(),fcntl.LOCK_EX|fcntl.LOCK_NB)
        except OSError as exc:
            raise BlockingIOError("another CareerForge process is active") from exc
        yield


def due(db, now, hour):
    """Catch up on the same day after wake. Ignore interrupted attempts."""
    day=now.date().isoformat()
    if now.hour<hour:
        return False
    return not db.execute("""SELECT 1 FROM runs WHERE day=? AND trigger='daily'
        AND finished IS NOT NULL LIMIT 1""",(day,)).fetchone()


def build(folder, mode, hour=8, now=None, boards=EMPLOYERS, **kwargs):
    """Guard both the database and HTML. Daily checks do not fetch before the chosen hour."""
    local=folder/".local"
    local.mkdir(exist_ok=True)
    with exclusive(local/"update.lock"), closing(connect(local/"jobs.sqlite")) as db:
        initialize(db)
        page=folder/"CareerForge.html"
        marker=local/"pending-report"
        if mode=="daily" and not due(db,now or datetime.now(),hour):
            if not page.exists() or marker.exists():
                render(snapshot(db),page)
                marker.unlink(missing_ok=True)
            return 0
        summary_info=watchlist.configure(db,folder/"Watch.txt")
        errors={}
        if mode in ("manual","daily"):
            marker.touch()
            boards=[*boards,*watchlist.select(db,(now or datetime.now()).astimezone().date())]
            print(f"Reading {len(boards)} public job boards...",flush=True)
            errors=refresh(db,boards=boards,now=now.astimezone().isoformat() if now else None,
                           trigger=mode,**kwargs)
        data=snapshot(db)
        data["watchInfo"]=summary_info
        render(data,page)
        marker.unlink(missing_ok=True)
        for board,error in errors.items():
            print(f"{board}: {error}. Previous listings retained.")
        if mode in ("manual","daily"):
            for board,counts in data["reports"][0]["drops"].items():
                print(f"{board}: {counts['before']} -> {counts['now']} posts. Absence checks deferred.")
        summary="offline" if mode=="offline" else f"{len(errors)} source errors"
        print(f"CareerForge ready: {len(data['jobs'])} records, {summary}.",flush=True)
        return int(bool(errors))


def watch(folder, hour=8, sleep=time.sleep, run=build):
    """Run until the console is closed. File lock stops duplicate watch processes."""
    (folder/".local").mkdir(exist_ok=True)
    with exclusive(folder/".local"/"watch.lock"):
        print(f"Daily refresh at {hour:02d}:00 local time. Keep this window open. Ctrl+C stops it.",flush=True)
        while True:
            try:
                run(folder,"daily",hour)
            except BlockingIOError:
                print("Already updating. Will check again.",flush=True)
            except OSError as exc:
                # The daily ledger and pending-report marker let us retry publication
                # without refetching boards after an interrupted file replacement.
                print(f"Local I/O error ({type(exc).__name__}). Retrying in 60 seconds.",flush=True)
            sleep(60)
