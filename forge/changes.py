"""Local daily ledger. A board result and its observations commit together."""
from collections import defaultdict
from datetime import datetime
import hashlib
import json
import re


def install(db):
    db.executescript("""
      CREATE TABLE IF NOT EXISTS observations (
        board TEXT NOT NULL, post TEXT NOT NULL, digest TEXT NOT NULL,
        withdrawn TEXT, PRIMARY KEY(board,post));
      CREATE TABLE IF NOT EXISTS events (
        day TEXT NOT NULL, board TEXT NOT NULL, post TEXT NOT NULL,
        kind TEXT NOT NULL, observed TEXT NOT NULL,
        PRIMARY KEY(day,board,post,kind));
      CREATE TABLE IF NOT EXISTS runs (
        id INTEGER PRIMARY KEY, day TEXT NOT NULL, started TEXT NOT NULL,
        finished TEXT, expected INTEGER NOT NULL, trigger TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS checks (
        run INTEGER NOT NULL, board TEXT NOT NULL, seen INTEGER NOT NULL,
        matches INTEGER NOT NULL, duplicates INTEGER NOT NULL, error TEXT,
        PRIMARY KEY(run,board));
      CREATE INDEX IF NOT EXISTS runs_day ON runs(day,id);
      CREATE INDEX IF NOT EXISTS checks_by_board ON checks(board,run) WHERE error IS NULL;
      CREATE TABLE IF NOT EXISTS volume_drops (
        run INTEGER NOT NULL, board TEXT NOT NULL, reference INTEGER NOT NULL,
        PRIMARY KEY(run,board));
    """)


def local_day(timestamp):
    if len(timestamp)==10:
        return timestamp
    return datetime.fromisoformat(timestamp).astimezone().date().isoformat()


def digest(post, text):
    fields=[post["title"],(post.get("location") or {}).get("name"),text,post.get("internship",False)]
    return hashlib.sha256(json.dumps(fields,ensure_ascii=False).encode("utf8")).hexdigest()


def event(db, board, pid, now, kind):
    db.execute("INSERT OR IGNORE INTO events VALUES(?,?,?,?,?)",
               (local_day(now),board,str(pid),kind,now))


def observe(db, board, pid, now, previous, old_digest, new_digest, missing, baseline):
    if not previous:
        event(db,board,pid,now,"baseline" if baseline else "new")
    elif missing:
        event(db,board,pid,now,"returned")
    if old_digest and old_digest!=new_digest:
        event(db,board,pid,now,"updated")
    if old_digest!=new_digest or missing:
        db.execute("INSERT OR REPLACE INTO observations VALUES(?,?,?,NULL)",
                   (board,str(pid),new_digest))


def absent(db, board, pid, now, since):
    if not since:
        db.execute("UPDATE listings SET missing_since=? WHERE board=? AND post=?",
                   (now,board,pid))
        event(db,board,pid,now,"missing")
    elif local_day(since)<local_day(now):
        # Two complete observations on different calendar days, never a failed fetch.
        result=db.execute("""INSERT INTO observations VALUES(?,?,?,?)
                 ON CONFLICT(board,post) DO UPDATE SET withdrawn=excluded.withdrawn
                 WHERE observations.withdrawn IS NULL""",(board,str(pid),"",now))
        if result.rowcount:
            event(db,board,pid,now,"withdrawn")


def check(db, run, board, count=0, matches=0, duplicates=0, error=None):
    """Return whether a successful response can be used as evidence of absence."""
    if run is None:
        return True
    db.execute("INSERT INTO checks VALUES(?,?,?,?,?,?)",
               (run,board,count,matches,duplicates,error))
    if error is not None:
        return False
    # Even a well-formed feed can lose a page. Keep a same-day retry or a
    # resumed run from turning the suspect count into a new baseline.
    last=db.execute("""SELECT c.seen, d.reference, prev.day=cur.day
        FROM checks c JOIN runs prev ON prev.id=c.run JOIN runs cur ON cur.id=?
        LEFT JOIN volume_drops d ON d.run=c.run AND d.board=c.board
        WHERE c.board=? AND c.run<? AND c.error IS NULL
        ORDER BY c.run DESC LIMIT 1""",(run,board,run)).fetchone()
    if last:
        seen,reference,same_day=last
        base=reference if same_day and reference else seen
        if base>=20 and count*4<=base:
            db.execute("INSERT INTO volume_drops VALUES(?,?,?)",(run,board,base))
            return False
    return True


def related(jobs):
    """Possible reposts only. Two teams can advertise the same title and city."""
    def norm(s):
        return re.sub(r"\s+"," ",s.casefold().strip())
    groups=defaultdict(list)
    for row in jobs:
        if row["location"] and not row.get("changed"):
            groups[(row["board"],norm(row["title"]),norm(row["location"]))].append(row)
    for group in groups.values():
        if len(group)>1 and any(not j["missing"] for j in group):
            for row in group:
                row["related"]=[j["key"] for j in group if j["key"]!=row["key"]][:10]


def reports(db):
    """Group by local observation day. A retry won't reset the first run's changes."""
    items=[]
    days=db.execute("SELECT DISTINCT day FROM runs ORDER BY day DESC LIMIT 14").fetchall()
    for (day,) in days:
        runs=db.execute("""SELECT id,started,finished,expected,trigger FROM runs
                           WHERE day=? ORDER BY id DESC""",(day,)).fetchall()
        rid,start,end,expected,trigger=runs[0]
        stats=db.execute("""SELECT count(*),coalesce(sum(seen),0),coalesce(sum(matches),0),
                          coalesce(sum(duplicates),0),count(error) FROM checks WHERE run=?""",(rid,)).fetchone()
        checked,total,matched,dupes,failed=stats
        drops={b:{"before":prior,"now":seen} for b,prior,seen in db.execute("""
            SELECT c.board,d.reference,c.seen FROM checks c JOIN volume_drops d
            ON c.run=d.run AND c.board=d.board WHERE c.run=? ORDER BY c.board""",(rid,))}
        events=defaultdict(list)
        for b,pid,kind in db.execute("SELECT board,post,kind FROM events WHERE day=? ORDER BY observed DESC",(day,)):
            events[kind].append(f"{b}:{pid}")
        items.append(dict(day=day,attempts=len(runs),start=start,end=end,expected=expected,
                          checked=checked,success=checked-failed,failed=failed,trigger=trigger,
                          seen=total,matched=matched,duplicates=dupes,drops=drops,events=dict(events)))
    return items
