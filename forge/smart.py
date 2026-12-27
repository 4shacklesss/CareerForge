"""Public US postings from the SmartRecruiters Posting API.

Read every list page before selecting details. Missing or ambiguous data fails
the board, so an incomplete response cannot turn into apparent withdrawals.
"""
import re
from threading import Lock
import time
from urllib.parse import urlsplit

from . import board_fields, levels, records


HOST="api.smartrecruiters.com"
BASE="/v1/companies/"
PAGE=100
MAX_PAGES=20
MAX_DETAILS=25
NUMERIC=re.compile(r"[1-9][0-9]{0,15}")
TOKEN=re.compile(r"[a-z][a-z0-9_]{0,47}")
UUID=re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
TECH=re.compile(
    r"\b(?:software|SWE|SDE|(?:web|Python|iOS|Android|data|platform|security|application|"
    r"AI|product|analytics|machine learning|forward[- ]deployed) (?:engineer(?:ing)?|developer)|"
    r"full[- ]?stack|back[- ]?end|front[- ]?end|machine learning|AI applications?|AI programmer)\b",re.I)
SENIOR=re.compile(r"\b(?:staff|principal|senior|sr|director|lead|manager|internship coordinator)\b",re.I)
_pace=Lock()
_next=0.0


def throttle():
    """Share a small request budget across the board workers of one run."""
    global _next
    with _pace:
        pause=_next-time.monotonic()
        if pause>0:
            time.sleep(pause)
        _next=time.monotonic()+0.8


def root(slug):
    if not isinstance(slug,str) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,47}",slug):
        raise ValueError("invalid company identifier")
    return "https://"+HOST+BASE+slug+"/postings"


def list_url(slug,offset):
    if type(offset) is not int or offset<0 or offset%PAGE or offset>=PAGE*MAX_PAGES:
        raise ValueError("invalid posting offset")
    return root(slug)+f"?limit={PAGE}&offset={offset}&country=us"


def number(value):
    if type(value) is not str or not NUMERIC.fullmatch(value) or int(value)>=2**53:
        raise ValueError("invalid numeric posting ID")
    return int(value)


def detail_url(slug,value):
    return root(slug)+"/"+str(number(value))


def allowed(url):
    """The only network operations supported here are list and detail GETs."""
    try:
        parsed=urlsplit(url)
        slug=parsed.path.split("/")[3]
        if parsed.query:
            return url==list_url(slug,int(parsed.query.split("offset=")[1].split("&")[0]))
        return url==detail_url(slug,parsed.path.split("/")[-1])
    except (ValueError,IndexError):
        return False


def mapping(value):
    if not isinstance(value,dict):
        raise ValueError("invalid posting object")
    return value


def label(value):
    if (not isinstance(value,str) or not value.strip() or len(value)>500 or
            re.search(r"[\x00-\x1f\x7f<>\u202a-\u202e\u2066-\u2069]",value)):
        raise ValueError("invalid posting field")
    return value.strip()


def identity(row,slug):
    """Validate the identity on both responses, including the US country filter."""
    row=mapping(row)
    company=mapping(row.get("company"))
    place=mapping(row.get("location"))
    uid=row.get("uuid")
    if (not isinstance(uid,str) or not UUID.fullmatch(uid) or
            label(company.get("identifier")).casefold()!=slug.casefold() or
            place.get("country")!="us"):
        raise ValueError("wrong employer, ID or job location")
    level=mapping(row.get("experienceLevel")).get("id")
    contract=mapping(row.get("typeOfEmployment")).get("id")
    if (not isinstance(level,str) or not TOKEN.fullmatch(level) or not isinstance(contract,str)
            or not (TOKEN.fullmatch(contract) or contract in {"part-time","full-time"})):
        raise ValueError("invalid public level fields")
    records.stamp(row.get("releasedDate"))
    return (number(row.get("id")),uid,label(company.get("name")),label(row.get("name")),
            label(place.get("fullLocation")),row["releasedDate"],level,contract)


def shortlisted(title,level,contract):
    return (not SENIOR.search(title) and bool(TECH.search(title)) and
            (contract=="intern" or level in ("entry_level","internship") or bool(levels.LEVEL.search(title))))


def content(detail):
    sections=mapping(mapping(detail.get("jobAd")).get("sections"))
    parts=[]
    for key in ("jobDescription","qualifications","additionalInformation"):
        if key not in sections and key!="jobDescription":
            continue
        text=mapping(sections.get(key)).get("text")
        if (not isinstance(text,str) or len(text)>300_000 or
                (key=="jobDescription" and not re.sub("<[^>]*>"," ",text).strip())):
            raise ValueError("incomplete job description")
        parts.append(text)
    return " ".join(parts)


def download(slug,read):
    items=[]
    ids=set()
    unique=set()
    companies=set()
    total=None
    for page in range(MAX_PAGES):
        offset=page*PAGE
        chunk=mapping(read(list_url(slug,offset)))
        count=chunk.get("totalFound")
        rows=chunk.get("content")
        if (type(count) is not int or not 0<=count<=MAX_PAGES*PAGE or
                (total is not None and total!=count) or not isinstance(rows,list) or
                type(chunk.get("offset")) is not int or chunk["offset"]!=offset or
                type(chunk.get("limit")) is not int or chunk["limit"]!=PAGE or
                len(rows)!=min(PAGE,count-offset)):
            raise ValueError("incomplete posting page")
        total=count
        for row in rows:
            item=identity(row,slug)
            pid,uid,company=item[:3]
            if pid in ids or uid in unique:
                raise ValueError("overlapping postings")
            ids.add(pid)
            unique.add(uid)
            companies.add(company)
            items.append(item)
        if len(items)==total:
            break
    if total!=len(items) or len(companies)>1:
        raise ValueError("unverified company or incomplete result")
    if sum(shortlisted(row[3],row[6],row[7]) for row in items)>MAX_DETAILS:
        raise ValueError("too many details for one complete scan")
    jobs=[]
    for item in items:
        pid,uid,company,title,location,released,level,contract=item
        post=dict(id=pid,title=title,location={"name":location},releasedDate=released)
        if not shortlisted(title,level,contract):
            # Retain the identifier so a changed title cannot look like removal.
            post["summaryOnly"]=True
        else:
            raw=mapping(read(detail_url(slug,str(pid))))
            if (identity(raw,slug)!=item or raw.get("active") is not True or raw.get("visibility")!="PUBLIC"):
                raise ValueError("posting changed during scan or no longer public")
            url=urlsplit(label(raw.get("postingUrl")))
            path=r"/"+re.escape(slug)+"/"+str(pid)+r"(?:-[a-zA-Z0-9._%-]+)?"
            if (url.scheme!="https" or url.netloc!="jobs.smartrecruiters.com" or
                    url.query or url.fragment or not re.fullmatch(path,url.path,re.I)):
                raise ValueError("mismatched official posting link")
            post.update(content=content(raw),srLevel=level,srContract=contract,
                        boardFields=board_fields.read("sr",raw))
        jobs.append(post)
    return {"jobs":jobs,"meta":{"total":total}}
