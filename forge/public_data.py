"""Strict schema for the public starter only. Never inspect browser backups here."""
from datetime import date, datetime
import json
import re
import unicodedata

from . import board_fields, directory, feeds, recovery, submission, technical, tracks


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
    ValueError TypeError KeyError AttributeError RuntimeError JSONDecodeError UnicodeDecodeError
    UnicodeError InvalidURL BadStatusLine HTTPException LineTooLong UnknownProtocol HTTPError
    UnsupportedOperation SSLError SSLCertVerificationError PermissionError FileNotFoundError
    OverflowError RecursionError EOFError
""".split())
MODE={"attendance","hybrid","onsite","remote","conflict"}
JOB={
    **dict.fromkeys(("board title location reason check quote dateQuote experienceQuote roleQuote "
                     "visaQuote noSponsorQuote visaCaution authQuote ruleLimit sourceTitle sourceLocation").split(),str),
    "id":"id","kind":{"intern","grad"},"areas":[set(tracks.AREAS)],"skills":[str],
    "areaEvidence":[{"area":set(tracks.AREAS),"kind":set(tracks.KINDS),"quote":str,"lead":str}],
    "window":{"recent","year","spring","summer","summerTerm","fallTerm","fall","dec","student","winter","unknown"},
    "reviewed":"day?","published":"day","changed":bool,"indexed":bool,"higher":bool,
    "dateConflict":bool,"visaConflict":[str],"fieldsChecked":bool,
    "locationEvidence":{"primary":str,"office":str,"quote":str,"source":{"title","metadata"}},
    "technical":[{"kind":set(technical.KINDS),"quote":str,"heading":str,"headingSource":{"list"},"skills":[str]}],
    "boardPay":[{"source":{"salaryRange","compensationTiers","summaryComponents"},"tier":str,
                 "low":str,"high":str,"interval":str,"currency":{"USD"},"unit":{"hour","month","year"}}],
    "pay":[{"quote":str,"lead":str,"market":str,"degree":str,"issue":str,"prorated":bool,
            "low":str,"high":str,"unit":{"hour","month","year","unknown"}}],
    "conditions":[{"type":{"authorization","clearance","education","experience","schedule"},
                   "quote":str,"issue":{"different","review"},"startMonth":"month"}],
    "submission":[{"kind":set(submission.RULES)|{"conflict"},"quote":str,"count":int,"span":int,"unit":{"day","month"}}],
    "workplace":{"mode":MODE,"evidence":[{"source":{"description","location","tag","field"},"mode":MODE,"quote":str}]},
    "degree":{"status":{"preferred","bachelor","advanced","conflict","review"},
              "evidence":[{"quote":str,"source":{"title","description"},
                           "kind":{"preferred","bachelor","required","track","review"}}]},
    "deadline":{"kind":{"date","time","ongoing","review"},"when":str,
                "evidence":[{"source":{"description","field"},"quote":str}]},
}
BASE=set("board id title location kind areas skills window reason check quote".split())
OBJECT_FIELDS={
    "workplace":("mode","evidence"),"degree":("status","evidence"),"deadline":("kind","when","evidence"),
    "locationEvidence":("primary","office","source","quote")
}
ROW_FIELDS={
    "areaEvidence":("area","kind","quote"),
    "technical":("kind","skills","quote"),"conditions":("type","quote"),"submission":("kind","quote"),
    "pay":("quote",),"workplace":("source","mode","quote"),"degree":("kind","quote","source"),
    "deadline":("source","quote"),
}


def require(ok,section="structure"):
    # Do not echo a value, unknown field name, path or personal board on error.
    if not ok:
        raise ValueError("public snapshot rejected: "+section)


def unique(pairs):
    obj=dict(pairs)
    require(len(obj)==len(pairs),"duplicate key")
    return obj


def parse(text):
    try:
        return json.loads(text,object_pairs_hook=unique)
    except (json.JSONDecodeError,TypeError,RecursionError):
        raise ValueError("public snapshot rejected: invalid JSON") from None


def safe(value):
    require(type(value) is str and len(value)<=1600,"text")
    normalized=unicodedata.normalize("NFKC",value)
    require(not PRIVATE.search(normalized) and not re.search(r"[\ud800-\udfff]",value),"sensitive text")


def day(value):
    require(type(value) is str and bool(re.fullmatch(r"\d{4}-\d\d-\d\d",value)),"day")
    try:
        date.fromisoformat(value)
    except ValueError:
        raise ValueError("public snapshot rejected: invalid day") from None


def stamp(value,optional=False):
    if value is None and optional:
        return
    require(type(value) is str and len(value)<=40 and
            re.fullmatch(r"\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?",value),"timestamp")
    try:
        datetime.fromisoformat(value)
    except ValueError:
        raise ValueError("public snapshot rejected: invalid timestamp") from None


def shape(value,rule):
    if rule is str:
        safe(value)
    elif rule in (bool,int):
        require(type(value) is rule,"value type")
    elif isinstance(rule,set):
        require(type(value) is str and value in rule,"category")
    elif isinstance(rule,list):
        require(type(value) is list and len(value)<=256,"list")
        for item in value:
            shape(item,rule[0])
    elif isinstance(rule,dict):
        require(type(value) is dict and value.keys()<=rule.keys(),"unexpected field")
        for key,item in value.items():
            shape(item,rule[key])
    elif rule=="day?" and value is None:
        return
    elif rule in ("day","day?"):
        day(value)
    elif rule=="month":
        require(type(value) is str,"month")
        day(value+"-01")
    else:
        require(rule=="id" and type(value) in (int,str),"identifier")


def error_kind(value):
    require(value is None or (type(value) is str and (value in ERRORS or
            re.fullmatch(r"HTTP [1-5]\d\d",value))),"unexpected error detail")


def posting(job,board,pid):
    shape(job,JOB)
    require(BASE<=job.keys() and job["board"]==board and job["id"]==pid and job["title"].strip(),"posting")
    for key in job.keys() & OBJECT_FIELDS.keys():
        require(set(OBJECT_FIELDS[key])<=job[key].keys(),"incomplete evidence")
    for key in job.keys() & ROW_FIELDS.keys():
        rows=job[key]["evidence"] if key in OBJECT_FIELDS else job[key]
        require(rows and all(set(ROW_FIELDS[key])<=r.keys() and r["quote"].strip() for r in rows),"incomplete passage")
    for row in job.get("pay",[]):
        require("issue" in row or {"low","high","unit"}<=row.keys(),"incomplete pay")
    for row in job.get("boardPay",[]):
        require({"source","low","high","unit","currency","interval"}<=row.keys(),"incomplete pay field")
        provider="lv" if row["source"]=="salaryRange" else "ash"
        require(board.startswith((provider+"-","x"+provider+"-")) and job.get("fieldsChecked") and
                board_fields.INTERVALS[provider].get(row["interval"])==row["unit"],"pay field origin")
        a,b=(board_fields.compensation.cents(row[k]) for k in ("low","high"))
        require(a and b and a<=b,"pay field amount")
    for row in job.get("workplace",{}).get("evidence",[]):
        if row["source"]=="field":
            require(job.get("fieldsChecked") and board_fields.MODES.get(row["quote"].lower())==row["mode"],"workplace field")
    areas=job.get("areaEvidence",[])
    require(len({r["area"] for r in areas})==len(areas) and
            all(len(row["quote"])<=tracks.MAX_QUOTE and
                ("lead" not in row or row["kind"]=="option" and 0<len(row["lead"].strip())<=90)
                for row in areas),"direction evidence")
    for row in job.get("technical",[]):
        if row.get("headingSource"):
            require(board.startswith(("lv-","xlv-")) and job.get("fieldsChecked") and row.get("heading"),"section title")
    for row in job.get("submission",[]):
        if row["kind"]=="limit":
            require({"count","span","unit"}<=row.keys() and row["count"]>0 and row["span"]>0,"incomplete limit")
    if "deadline" in job:
        end=job["deadline"]
        if end["kind"]=="date":
            day(end["when"])
        elif end["kind"]=="time":
            stamp(end["when"])
            require(datetime.fromisoformat(end["when"]).tzinfo is not None,"missing time zone")
        else:
            require(end["when"]=="","unconfirmed deadline")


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
        require(type(payload) is str and len(payload)<=131072,"posting size")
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
