"""Local scheduling, portable startup state and single-writer protection."""
from contextlib import closing, contextmanager
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sqlite3
import time
from tempfile import NamedTemporaryFile

from .catalog import ROOT, connect, render, seed, snapshot, refresh, is_target, apply_board, page_path
from . import directory, health, public_data, recovery, watchlist
from .feeds import EMPLOYERS
from .public_data import TABLES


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
    insert_public(db,public_data.read(starter))


def insert_public(db,data):
    with db:
        for table,n in TABLES.items():
            db.executemany(f"INSERT INTO {table} VALUES({','.join(['?']*n)})",data[table])


def check_public(target):
    """Verify a distributable catalog in memory, without reading local history."""
    data=public_data.read(target,pool=directory.pool())
    with closing(connect(":memory:")) as clean:
        insert_public(clean,data)
        health.validate_database(clean)
        return snapshot(clean)


def export_public(db, target):
    """Explicit release operation on a public-only catalog, never invoked on refresh."""
    # Read the watchlist and all public tables from one consistent view. A
    # savepoint also works when the caller already has an open transaction.
    db.execute("SAVEPOINT public_export")
    try:
        _export_public(db,target)
    finally:
        db.execute("RELEASE public_export")


def _export_public(db,target):
    if watchlist.status(db):
        raise ValueError("refusing to publish a personal watchlist")
    if target.suffix.lower()!=".json" or target.is_symlink():
        raise ValueError("invalid public export target")
    data={}
    for table,columns in public_data.COLUMNS.items():
        rows=db.execute("SELECT * FROM "+table+" ORDER BY rowid")
        public_data.require([f[0] for f in rows.description]==columns.split(),"table layout")
        data[table]=rows.fetchall()
    public_data.validate(data,pool=directory.pool())
    body=(json.dumps(data,ensure_ascii=False,indent=1,allow_nan=False)+"\n").encode("utf8")
    public_data.require(len(body)<=public_data.MAX_BYTES,"file size")
    with NamedTemporaryFile(dir=target.parent,suffix=".tmp",delete=False) as stream:
        temp=Path(stream.name)
    try:
        temp.write_bytes(body)
        public_data.require(check_public(temp)==snapshot(db),"round trip")
        temp.replace(target)
    finally:
        temp.unlink(missing_ok=True)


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
            raise BlockingIOError("another jobSeeker process is active") from exc
        yield


def due(db, now, hour):
    """Catch up on the same day after wake. Ignore interrupted attempts."""
    day=now.date().isoformat()
    if now.hour<hour:
        return False
    return not db.execute("""SELECT 1 FROM runs WHERE day=? AND trigger='daily'
        AND finished IS NOT NULL LIMIT 1""",(day,)).fetchone()


def active_sources(db,boards,enabled):
    custom=watchlist.status(db)
    active=set(boards)|{b for b in custom if custom[b]}
    if enabled:
        active.update(b for b in directory.tracked(db) if b not in custom)
    return active


def publish(data,page):
    render(data,page)
    health.remember_page(page)
    if page.name=="CareerForge.html":
        # A subsequent repair should keep the old browser origin even if the HTML is lost.
        marker=page.parent/".local"/"legacy-page"
        if not marker.exists():
            marker.touch(exist_ok=False)


def repair_page(folder):
    """Rebuild only the generated file, with a read-only database and no network."""
    local=folder/".local"
    path=local/"jobs.sqlite"
    if not path.is_file():
        raise health.IntegrityError("没有可用的本地岗位库，未改动页面。")
    health.require_original(local)
    with exclusive(local/"update.lock"),health.readonly(path) as db:
        db.execute("BEGIN")
        health.validate_database(db)
        data=snapshot(db,not (folder/"Discovery.off").exists())
        page=page_path(folder)
        if (local/"pending-report").exists() or not health.matches_source(page,data):
            publish(data,page)
            if not health.matches_source(page,data):
                raise health.IntegrityError("重建后未通过校验，请保留原始数据库。")
            (local/"pending-report").unlink(missing_ok=True)
            print("已用现有岗位库离线重建并校验页面。")
        else:
            print("页面已是有效版本，无需改动。")


def build(folder, mode, hour=8, now=None, boards=EMPLOYERS, *, include_directory=True, **kwargs):
    """Guard both the database and HTML. Daily checks do not fetch before the chosen hour."""
    if mode not in ("startup","offline","manual","daily","explore") or hour not in range(24):
        raise ValueError("unknown build mode or hour")
    local=folder/".local"
    local.mkdir(exist_ok=True)
    health.require_original(local)
    with exclusive(local/"update.lock"), closing(connect(local/"jobs.sqlite")) as db:
        prior=any((local/name).exists() for name in ("page.sha256","pending-report","checkpoints"))
        health.validate_database(db,allow_empty=not prior)
        initialize(db)
        enabled=include_directory and not (folder/"Discovery.off").exists()
        page=page_path(folder)
        marker=local/"pending-report"
        current=(now or datetime.now()).astimezone()
        started_at=current.astimezone(timezone.utc).isoformat(timespec="seconds")
        retry=[]
        opening=mode=="startup"
        if opening:
            mode="daily"
        if mode=="daily" and not due(db,current,hour):
            retry=recovery.ready(db,current,hour)
            if retry and not active_sources(db,boards,enabled).intersection(retry):
                retry=[]
            if retry:
                mode="retry"
            elif opening:
                # Opening after an upgrade must include the current templates
                # even if the previous release's HTML fingerprint is intact.
                mode="offline"
            else:
                if marker.exists() or not health.intact(page):
                    publish(snapshot(db,enabled),page)
                    marker.unlink(missing_ok=True)
                return 0
        if mode in ("manual","daily","retry","explore"):
            try:
                health.checkpoint(db,local,current.date())
            except (health.IntegrityError,OSError,sqlite3.Error) as exc:
                print(f"Pre-sync checkpoint unavailable ({type(exc).__name__}). Previous copies retained.",flush=True)
        summary_info=watchlist.configure(db,folder/"Watch.txt")
        errors={}
        warning=""
        if mode=="explore":
            if not enabled:
                print("Discovery is paused. Existing listings retained.",flush=True)
            else:
                candidates=directory.pool()
                marker.touch()
                attempts=[]
                def record(board,status):
                    attempts.append(board)
                    if status=="Discovery: error":
                        errors[board]="candidate check failed"
                    if kwargs.get("progress"):
                        kwargs["progress"](board,status)
                def adopt(board,data,sites):
                    apply_board(db,board,data,started_at,sites=sites,outer_transaction=True)
                added=directory.discover(db,current.date(),candidates,is_target,loader=kwargs.get("loader"),
                                         progress=record,adopt=adopt)
                print(f"Exploration: {len(attempts)} candidates checked, {len(added)} boards added, "
                      f"{sum(added.values())} target listings. No full refresh.",flush=True)
                if not attempts:
                    print("No available candidates or trial allowance. Check the directory panel.",flush=True)
        elif mode=="retry":
            # A paused or removed source must not be brought back by a retry.
            active=active_sources(db,boards,enabled)
            targets=[b for b in retry if b in active]
            if targets:
                marker.touch()
                print(f"Rechecking {len(targets)} affected boards only...",flush=True)
                errors=refresh(db,boards=targets,now=current.isoformat() if now else None,started_at=started_at,
                               trigger="retry",**kwargs)
        elif mode in ("manual","daily"):
            marker.touch()
            today=current.date()
            personal=watchlist.select(db,today,directory.reserved(db,today))
            prefetched={}
            if mode=="daily" and enabled:
                try:
                    candidates=directory.pool()
                except (OSError,ValueError,TypeError):
                    warning="无法读取候选目录，本次仅检查已有来源。"
                else:
                    prefetched=directory.discover(db,today,candidates,is_target,
                        loader=kwargs.get("loader"),progress=kwargs.get("progress"))
            manual=watchlist.status(db)
            tracked=[b for b in directory.tracked(db) if b not in manual] if enabled else []
            boards=[*boards,*personal,*tracked]
            print(f"Reading {len(boards)} public job boards...",flush=True)
            errors=refresh(db,boards=boards,now=current.isoformat() if now else None,started_at=started_at,
                           trigger=mode,prefetched=prefetched,**kwargs)
        data=snapshot(db,enabled)
        if warning:
            data["discovery"]["warning"]=warning
        data["watchInfo"]=summary_info
        health.validate_database(db)
        publish(data,page)
        marker.unlink(missing_ok=True)
        for board,error in errors.items():
            print(f"{board}: {error}. Previous listings retained.")
        if mode in ("manual","daily","retry"):
            for board,counts in data["reports"][0]["drops"].items():
                print(f"{board}: {counts['before']} -> {counts['now']} posts. Absence checks deferred.")
            plan=data["reports"][0]["retry"]
            if plan["due"]:
                print(f"Pending: {len(plan['pending'])} sources. Next eligible daily check: {plan['due']}.")
            if mode=="retry":
                errors=plan["errors"]
        summary="offline" if mode=="offline" else f"{len(errors)} source errors"
        print(f"jobSeeker ready: {len(data['jobs'])} records, {summary}.",flush=True)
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
            except sqlite3.OperationalError as exc:
                if (getattr(exc,"sqlite_errorcode",0)&255) not in {
                    sqlite3.SQLITE_BUSY,sqlite3.SQLITE_LOCKED,sqlite3.SQLITE_IOERR,sqlite3.SQLITE_FULL,
                    sqlite3.SQLITE_CANTOPEN,sqlite3.SQLITE_READONLY}:
                    raise
                print("Local database temporarily unavailable. Retrying in 60 seconds.",flush=True)
            sleep(60)
