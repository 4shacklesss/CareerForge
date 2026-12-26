"""Bounded, same-day retries derived entirely from the committed run ledger."""
from datetime import datetime, timedelta, timezone

# The network adapter already handles one immediate transient retry. Additional
# passes only happen on future polls from the existing daily entry point.
DELAYS = (5, 20)
TRANSIENT = frozenset({
    "HTTP 408", "HTTP 500", "HTTP 502", "HTTP 503", "HTTP 504",
    "TimeoutError", "URLError", "ConnectionError", "ConnectionRefusedError",
    "ConnectionAbortedError", "ConnectionResetError", "RemoteDisconnected",
    "IncompleteRead", "BrokenPipeError", "gaierror", "OSError",
})


def batch(db, day):
    """Keep the latest full run as the denominator, overlaying only its retries.

    Earlier full runs of the same day may have a different set of sources.
    A later manual refresh supersedes the pending daily recovery plan.
    """
    runs=db.execute("""SELECT id,started,finished,expected,trigger FROM runs
                       WHERE day=? ORDER BY id DESC""",(day,)).fetchall()
    if not runs:
        return None
    anchor=next((r for r in runs if r[4]!="retry"),None)
    if not anchor:
        raise ValueError("retry without an original batch")
    rid,start,original_end,expected,trigger=anchor
    last=runs[0]
    passes=sum(1 for r in runs if r[0]>rid)
    current={}
    original_failures=set()
    original_drops=set()
    for run,board,seen,matched,dupes,error,reference in db.execute("""
            SELECT c.run,c.board,c.seen,c.matches,c.duplicates,c.error,d.reference
            FROM checks c JOIN runs r ON r.id=c.run
            LEFT JOIN volume_drops d ON c.run=d.run AND c.board=d.board
            WHERE r.day=? AND r.id>=? ORDER BY r.id,c.board""",(day,rid)):
        if run==rid:
            if error is not None:
                original_failures.add(board)
            if reference is not None:
                original_drops.add(board)
        elif board not in current:
            raise ValueError("retry outside the original board set")
        current[board]=(seen,matched,dupes,error,reference)

    errors={b:v[3] for b,v in current.items() if v[3] is not None}
    drops={b:{"before":v[4],"now":v[0]} for b,v in current.items() if v[4] is not None}
    recovered=(original_failures|original_drops)-errors.keys()-drops.keys()
    eligible=[]
    due_at=None
    if trigger=="daily" and original_end and passes<len(DELAYS):
        eligible=sorted(b for b,err in errors.items() if err in TRANSIENT)
        # A disproportionate count decrease warrants one independent recheck.
        # The same-day high-water mark still protects the missing-job ledger.
        if passes==0:
            eligible.extend(sorted(drops))
        if eligible:
            finished=datetime.fromisoformat(last[2] or last[1]).astimezone(timezone.utc)
            planned=(finished+timedelta(minutes=DELAYS[passes])).astimezone()
            if planned.date().isoformat()==day:
                due_at=planned.isoformat(timespec="seconds")
            else:
                eligible=[]
    retry=dict(passes=passes,limit=len(DELAYS),recovered=sorted(recovered),pending=eligible,
               due=due_at,errors=errors)
    return dict(day=day,attempts=len(runs),start=start,end=last[2],expected=expected,
                checked=len(current),success=len(current)-len(errors),failed=len(errors),
                trigger=trigger,seen=sum(v[0] for v in current.values()),
                matched=sum(v[1] for v in current.values()),duplicates=sum(v[2] for v in current.values()),
                drops=drops,retry=retry)


def ready(db, now, hour):
    """Before the configured hour, on a new day or after both passes, stay idle."""
    local=now.astimezone()
    if local.hour<hour:
        return []
    report=batch(db,local.date().isoformat())
    if not report or not report["retry"]["due"]:
        return []
    info=report["retry"]
    return info["pending"] if local>=datetime.fromisoformat(info["due"]) else []
