"""Validate the public job record consumed by the offline UI.

Run before accepting a source and when checking a local database. The stricter
privacy filter for a distributable starter is supplied by public_data only.
"""
from datetime import date, datetime
import json
import re

from . import board_fields, experience, levels, submission, technical, tracks

MAX_PAYLOAD=131072
MODE={"attendance","hybrid","onsite","remote","conflict"}
JOB={
    **dict.fromkeys(("board title location reason check quote dateQuote experienceQuote roleQuote roleOption poolQuote "
                     "visaQuote noSponsorQuote visaCaution authQuote ruleLimit sourceTitle sourceLocation").split(),str),
    "id":"id","kind":{"intern","grad","experience"},"areas":[set(tracks.AREAS)],"skills":[str],
    "areaEvidence":[{"area":set(tracks.AREAS),"kind":set(tracks.KINDS),"quote":str,"lead":str}],
    "window":{"recent","year","spring","summer","summerTerm","fallTerm","fall","dec","student","winter","june","july","unknown"},
    "reviewed":"day?","published":"day","changed":bool,"indexed":bool,"higher":bool,
    "dateConflict":bool,"visaConflict":[str],"fieldsChecked":bool,
    "locationEvidence":{"primary":str,"office":str,"quote":str,"source":{"title","metadata","description"}},
    "levelEvidence":{"source":{"metadata","description"},
                     "field":{levels.FIELD,levels.SR_CONTRACT,levels.SR_LEVEL,*levels.DESCRIPTION,*experience.FIELDS},"quote":str},
    "technical":[{"kind":set(technical.KINDS),"quote":str,"heading":str,"headingSource":{"list"},"skills":[str]}],
    "boardPay":[{"source":{"salaryRange","compensationTiers","summaryComponents","compensation"},"tier":str,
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
    "locationEvidence":("primary","office","source","quote"),"levelEvidence":("source","field","quote")
}
ROW_FIELDS={
    "areaEvidence":("area","kind","quote"),
    "technical":("kind","skills","quote"),"conditions":("type","quote"),"submission":("kind","quote"),
    "pay":("quote",),"workplace":("source","mode","quote"),"degree":("kind","quote","source"),
    "deadline":("source","quote"),
}


def require(ok,section):
    if not ok:
        raise ValueError("invalid posting: "+section)


def local_text(value):
    # A recruiting contact may be legitimate in a local JD. It must still fail
    # the independent, stricter export policy in public_data.safe().
    require(type(value) is str and len(value)<=8192 and not re.search(r"[\ud800-\udfff]",value),"text")


def unique(pairs):
    obj=dict(pairs)
    require(len(obj)==len(pairs),"duplicate key")
    return obj


def parse(text):
    try:
        return json.loads(text,object_pairs_hook=unique)
    except (json.JSONDecodeError,TypeError,RecursionError):
        raise ValueError("invalid posting: invalid JSON") from None


def stored(job,board,pid):
    """Only commit a payload a later local integrity check can read."""
    posting(job,board,pid)
    body=json.dumps(job,allow_nan=False)
    require(len(body)<=MAX_PAYLOAD,"posting size")
    return body


def day(value):
    require(type(value) is str and bool(re.fullmatch(r"\d{4}-\d\d-\d\d",value)),"day")
    try:
        date.fromisoformat(value)
    except ValueError:
        raise ValueError("invalid posting: invalid day") from None


def stamp(value,optional=False):
    if value is None and optional:
        return
    require(type(value) is str and len(value)<=40 and
            re.fullmatch(r"\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?",value),"timestamp")
    try:
        datetime.fromisoformat(value)
    except ValueError:
        raise ValueError("invalid posting: invalid timestamp") from None


def shape(value,rule,text):
    if rule is str:
        text(value)
    elif rule in (bool,int):
        require(type(value) is rule,"value type")
    elif isinstance(rule,set):
        require(type(value) is str and value in rule,"category")
    elif isinstance(rule,list):
        require(type(value) is list and len(value)<=256,"list")
        for item in value:
            shape(item,rule[0],text)
    elif isinstance(rule,dict):
        require(type(value) is dict and value.keys()<=rule.keys(),"unexpected field")
        for key,item in value.items():
            shape(item,rule[key],text)
    elif rule=="day?" and value is None:
        return
    elif rule in ("day","day?"):
        day(value)
    elif rule=="month":
        require(type(value) is str,"month")
        day(value+"-01")
    else:
        require(rule=="id" and type(value) in (int,str),"identifier")


def posting(job,board,pid,*,text=local_text):
    shape(job,JOB,text)
    require(BASE<=job.keys() and job["board"]==board and job["id"]==pid and
            type(job["id"]) is type(pid) and job["title"].strip(),"posting")
    for key in job.keys() & OBJECT_FIELDS.keys():
        require(set(OBJECT_FIELDS[key])<=job[key].keys(),"incomplete evidence")
    if job.get("locationEvidence",{}).get("source")=="description":
        office=job["locationEvidence"]
        require(board.startswith(("sr-","xsr-")) and not job.get("changed") and
                office["primary"]==job["location"] and office["office"].strip() and
                office["office"] in office["quote"] and len(office["quote"])<=180,"description location")
    if "roleOption" in job:
        require(not job.get("changed") and 0<len(job["roleOption"].strip())<=140 and
                job.get("roleQuote","").strip(),"incomplete optional role evidence")
    if job["kind"]=="experience" and not job.get("changed"):
        require("levelEvidence" in job and not job.get("higher") and not job.get("ruleLimit"),"experience opening")
    if "poolQuote" in job:
        require(not job.get("changed") and 0<len(job["poolQuote"].strip())<=300 and
                job.get("ruleLimit"),"anticipated openings")
    if "levelEvidence" in job:
        proof=job["levelEvidence"]
        require(not job.get("changed") and len(proof["quote"])<=220,"stale or excessive level proof")
        if proof["source"]=="metadata" and board.startswith(("sr-","xsr-")):
            require(type(pid) is int and
                    levels.SR_TYPES.get((proof["field"],proof["quote"]))==job["kind"] and
                    (proof["quote"]!="permanent" or levels.INTERN.search(job["title"])),"public posting level")
        elif proof["source"]=="metadata":
            require(type(pid) is int and not board.startswith(("lv-","xlv-","ash-","xash-")) and
                    proof["field"]==levels.FIELD and levels.TYPES.get(proof["quote"])==job["kind"],"employment type")
        elif job["kind"]=="experience":
            require(proof["field"] in experience.FIELDS and
                    experience.classify(proof["quote"])==proof["field"],"experience passage")
        else:
            rule=levels.DESCRIPTION.get(proof["field"])
            require(job["kind"]=="grad" and rule and rule.fullmatch(proof["quote"]),"entry passage")
    for key in job.keys() & ROW_FIELDS.keys():
        rows=job[key]["evidence"] if key in OBJECT_FIELDS else job[key]
        require(rows and all(set(ROW_FIELDS[key])<=r.keys() and r["quote"].strip() for r in rows),"incomplete passage")
    for row in job.get("pay",[]):
        require("issue" in row or {"low","high","unit"}<=row.keys(),"incomplete pay")
    for row in job.get("boardPay",[]):
        require({"source","low","high","unit","currency","interval"}<=row.keys(),"incomplete pay field")
        provider={"salaryRange":"lv","compensation":"sr"}.get(row["source"],"ash")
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
