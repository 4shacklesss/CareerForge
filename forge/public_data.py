"""Strict schema for the public starter only. Never inspect browser backups here."""
import re
import unicodedata

from . import directory, feeds, records, recovery
from .records import day, parse, stamp


COLUMNS={
    "listings":"board post payload first_seen last_seen missing_since",
    "syncs":"board checked successful error",
    "observations":"board post digest withdrawn",
    "events":"day board post kind observed",
    "runs":"id day started finished expected trigger",
    "checks":"run board seen matches duplicates error",
    "volume_drops":"run board reference",
    "directory_checks":"board provider slug name day result seen matches note",
}
TABLES={table:len(columns.split()) for table,columns in COLUMNS.items()}
MAX_BYTES=32*1024*1024
PRIVATE=re.compile(
    r"[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]|"
    r"[\w.%+-]{1,90}@[\w.-]{1,100}\.[a-z]{2,24}\b|"
    r"(?:(?<!\w)[A-Z]:[\\/]|file://|/(?:home|users)/[^/ ]+/)|"
    r"(?:data:(?:[^,\s]{0,100},|application/)|;base64,|[a-z0-9+/]{170,})|"
    r"(?:-----BEGIN [\w ]*PRIVATE KEY-----|github_pat_[\w-]{12,}|gh[oprsu]_[\w-]{16,}|"
    r"sk-[a-z0-9_-]{20,}|AKIA[A-Z0-9]{16}|https?://[^\s/]+:[^/\s]+@)|"
    r"(?:password|api[_ -]?key|access[_ -]?token|client[_ -]?secret|authorization)\s*[:=]\s*\S{6,}",
    re.I)
ERRORS=recovery.TRANSIENT|frozenset("""
    ValueError EmptyBoard TypeError KeyError AttributeError RuntimeError JSONDecodeError UnicodeDecodeError
    UnicodeError InvalidURL BadStatusLine HTTPException LineTooLong UnknownProtocol HTTPError
    UnsupportedOperation SSLError SSLCertVerificationError PermissionError FileNotFoundError
    OverflowError RecursionError EOFError
""".split())


def require(ok,section="structure"):
    # Do not echo a value, unknown field name, path or personal board on error.
    if not ok:
        raise ValueError("public snapshot rejected: "+section)


def safe(value):
    require(type(value) is str and len(value)<=1600,"text")
    normalized=unicodedata.normalize("NFKC",value)
    require(not PRIVATE.search(normalized) and not re.search(r"[\ud800-\udfff]",value),"sensitive text")


def error_kind(value):
    require(value is None or (type(value) is str and (value in ERRORS or
            re.fullmatch(r"HTTP [1-5]\d\d",value))),"unexpected error detail")


def posting(job,board,pid):
    # Never relax this check for a public snapshot, including custom input files.
    records.posting(job,board,pid,text=safe)


def _validate(data,pool):
    """Check every field before restoring a fresh checkout or exporting a file."""
    require(type(data) is dict and data.keys()==TABLES.keys(),"table list")
    for table,size in TABLES.items():
        rows=data[table]
        require(type(rows) is list and all(isinstance(row,(tuple,list)) and len(row)==size for row in rows),table)
    sites=dict(feeds.SITES)
    for row in data["directory_checks"]:
        key,provider,slug,name=row[:4]
        directory.validate_row(row)
        safe(name)
        if pool is not None:
            require(pool.get(key)==(provider,slug),"unlisted discovery source")
        if row[5]=="tracked":
            sites[key]=(provider,slug,name)
    ids=set()
    for board,pid,payload,first,last,missing in data["listings"]:
        require(board in sites and feeds.check_id(sites[board][0],pid),"source or ID")
        require(type(payload) is str and len(payload)<=records.MAX_PAYLOAD,"posting size")
        posting(parse(payload),board,pid)
        stamp(first)
        stamp(last)
        stamp(missing,True)
        ids.add((board,str(pid)))
    require(len(ids)==len(data["listings"]) and ids,"missing or duplicate posting")
    for board,checked,success,error in data["syncs"]:
        require(board in sites,"source")
        stamp(checked)
        stamp(success,True)
        error_kind(error)
    for board,pid,digest,withdrawn in data["observations"]:
        require((board,pid) in ids and type(digest) is str and
                (digest=="" or re.fullmatch(r"[a-f0-9]{64}",digest)),"observation")
        stamp(withdrawn,True)
    for observed_day,board,pid,kind,observed in data["events"]:
        require((board,pid) in ids and kind in ("new","updated","baseline","missing","returned","withdrawn"),"event")
        day(observed_day)
        stamp(observed)
    runs={}
    for rid,run_day,start,end,total,trigger in data["runs"]:
        require(type(rid) is int and rid>0 and rid not in runs and type(total) is int and total>0 and
                trigger in ("manual","daily","retry"),"run")
        day(run_day)
        stamp(start)
        stamp(end,True)
        runs[rid]=(total,end,set())
    for rid,board,seen,matched,duplicates,error in data["checks"]:
        require(type(rid) is int and rid in runs and board in sites and board not in runs[rid][2],"check")
        require(all(type(n) is int and n>=0 for n in (seen,matched,duplicates)) and matched<=seen,"count")
        error_kind(error)
        runs[rid][2].add(board)
    for total,end,checked in runs.values():
        require(len(checked)==total if end else len(checked)<=total,"run coverage")
    for rid,board,reference in data["volume_drops"]:
        require(type(rid) is int and rid in runs and board in runs[rid][2] and
                type(reference) is int and reference>0,"volume guard")


def validate(data,*,pool=None):
    try:
        _validate(data,pool)
    except (TypeError,AttributeError,IndexError,KeyError,OverflowError):
        raise ValueError("public snapshot rejected: unexpected data type") from None
    except ValueError as exc:
        if str(exc).startswith("public snapshot rejected:"):
            raise
        raise ValueError("public snapshot rejected: malformed data") from None


def read(path,*,pool=None):
    require(path.is_file() and not path.is_symlink() and 0<path.stat().st_size<=MAX_BYTES,"file")
    data=parse(path.read_text(encoding="utf8"))
    require(type(data) is dict)
    for key in ("directory_checks","volume_drops"):
        data.setdefault(key,[])  # Older snapshots predate these checks.
    validate(data,pool=pool)
    return data
