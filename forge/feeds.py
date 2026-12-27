"""Only make GET requests to three fixed public recruiting API hosts."""
import json
import re
import time
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler

from . import __version__, board_fields, records, smart

ROOT = Path(__file__).resolve().parents[1]
PLATFORMS = {"gh":"Greenhouse","lv":"Lever","ash":"Ashby","sr":"SmartRecruiters"}
GUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
SLUG = re.compile(r"[a-zA-Z0-9_.-]{1,48}")
LIMIT = 100


def registry(entries):
    result = {}
    names = set()
    for provider, slug, name in entries:
        if (provider not in PLATFORMS or not SLUG.fullmatch(slug)
                or slug in (".","..") or not name.strip()):
            raise ValueError("invalid employer")
        key = ("" if provider=="gh" else provider+"-")+slug.lower()
        normalized = re.sub(r"\W","",name.casefold())
        if key in result or normalized in names:
            raise ValueError("duplicate company")
        names.add(normalized)
        result[key] = (provider,slug,name)
    return result


SITES = registry(json.loads((ROOT/"data/employers.json").read_text(encoding="utf-8")))
EMPLOYERS = {key: row[2] for key,row in SITES.items()}


def check_id(provider, pid):
    if provider in {"gh","sr"}:
        return type(pid) is int and 0 < pid < 2**53
    return isinstance(pid,str) and bool(GUID.fullmatch(pid))


def job_url(board, pid, sites=SITES):
    provider,slug,_ = sites[board]
    if not check_id(provider,pid):
        raise ValueError("bad public job ID")
    if provider=="gh":
        return f"https://job-boards.greenhouse.io/{slug}/jobs/{pid}"
    if provider=="sr":
        smart.root(slug)
        return f"https://jobs.smartrecruiters.com/{slug}/{pid}"
    host = "jobs.lever.co" if provider=="lv" else "jobs.ashbyhq.com"
    return f"https://{host}/{slug}/{pid}"


def api_url(board, offset=0, sites=SITES):
    provider,slug,_ = sites[board]
    if provider=="sr":
        return smart.list_url(slug,offset)
    if provider=="gh":
        return f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true"
    if provider=="ash":
        return f"https://api.ashbyhq.com/posting-api/job-board/{slug}?includeCompensation=true"
    return f"https://api.lever.co/v0/postings/{slug}?mode=json&skip={offset}&limit={LIMIT}"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("redirect outside feed")


def get_json(url):
    # Public GETs only. Never forward local data, credentials, or board-supplied links.
    allowed = {
        "boards-api.greenhouse.io":"/v1/boards/",
        "api.lever.co":"/v0/postings/",
        "api.ashbyhq.com":"/posting-api/job-board/",
    }
    u = urlsplit(url)
    if u.netloc==smart.HOST:
        if not smart.allowed(url):
            raise ValueError("outside public postings API")
        smart.throttle()
    elif u.scheme!="https" or u.netloc not in allowed or not u.path.startswith(allowed[u.netloc]):
        raise ValueError("outside public job APIs")
    req = Request(url, method="GET", headers={"Accept":"application/json",
                                            "User-Agent":f"CareerForge/{__version__} public-jobs"})
    with build_opener(NoRedirect).open(req, timeout=22) as response:
        if response.status != 200:
            raise ValueError("partial response")
        body = response.read(32_000_001)
        if len(body)>32_000_000:
            raise ValueError("board too large")
        return json.loads(body)


class EmptyBoard(ValueError):
    """A well-formed, empty list is insufficient evidence of removals."""


def validate(data, provider="gh"):
    """A feed must be complete before it is allowed to change listing states."""
    jobs = data.get("jobs") if isinstance(data,dict) else None
    meta = data.get("meta") if isinstance(data,dict) else None
    total = meta.get("total") if isinstance(meta,dict) else None
    if jobs==[] and type(total) is int and total==0:
        raise EmptyBoard("no public listings")
    if not isinstance(jobs,list) or not jobs or type(total) is not int or total!=len(jobs):
        raise ValueError("incomplete board")
    seen = {}
    for post in jobs:
        pid = post.get("id")
        if (not check_id(provider,pid) or not isinstance(post.get("title"),str)
                or not post["title"].strip()):
            raise ValueError("bad job row")
        if pid in seen and seen[pid]!=post:
            raise ValueError("conflicting job IDs")
        seen[pid] = post
    return seen


def _location(primary, others):
    names = [primary] + [e.get("location") if isinstance(e,dict) else e for e in others]
    return "; ".join(dict.fromkeys(t.strip() for t in names if t and t.strip()))


def adapt(board, raw, sites=SITES):
    provider = sites[board][0]
    pid = raw["id"]
    if provider=="gh":
        return raw
    canonical = job_url(board,pid,sites)
    url = raw["hostedUrl" if provider=="lv" else "jobUrl"]
    # Never use the URL in the payload as a link or fetch target.
    parsed = urlsplit(url)
    if (parsed.scheme!="https" or parsed.netloc!=urlsplit(canonical).netloc or
            parsed.path.rstrip("/").casefold()!=urlsplit(canonical).path.casefold()):
        raise ValueError("foreign posting URL")
    if provider=="lv":
        cats = raw.get("categories") or {}
        location = _location(cats.get("location"),cats.get("allLocations") or [])
        if raw.get("country")=="US" and not location.endswith("United States"):
            location += ", United States"
        title = raw["text"]
        sections=[("",raw.get("descriptionPlain") or "")]
        for entry in raw.get("lists") or []:
            title_text=entry.get("text")
            label=title_text.strip() if isinstance(title_text,str) and len(title_text)<90 else ""
            sections.append((label,entry.get("content") or ""))
        sections.append(("",raw.get("additionalPlain") or ""))
        # Keep the stable body used for cross-version change detection.
        content = " ".join(body for _,body in sections if body)
        # createdAt is creation time, not necessarily a public release.
        publication = {}
        internship = (cats.get("commitment") or "").lower()=="internship"
    else:
        location = _location(raw.get("location"),raw.get("secondaryLocations") or [])
        title = raw["title"]
        content = raw.get("descriptionPlain") or raw.get("descriptionHtml") or ""
        # Ashby exposes its LAST publication time. Never treat it as a
        # Greenhouse first_published value or a local discovery timestamp.
        publication = {"publishedAt":raw.get("publishedAt")}
        internship = raw.get("employmentType")=="Intern"
    adapted=dict(id=pid,title=title,location={"name":location},content=content,
                 internship=internship,boardFields=board_fields.read(provider,raw),**publication)
    if provider=="lv":
        adapted["sections"]=sections
    return adapted


def publication_day(post,provider):
    """Keep the calendar date of the provider field, not another date in the JD."""
    key={"gh":"first_published","ash":"publishedAt","sr":"releasedDate"}.get(provider)
    value=post.get(key) if key else None
    if not isinstance(value,str):
        return None
    try:
        records.stamp(value)
    except ValueError:
        return None
    return value[:10]


def download(board, read=get_json, sites=SITES):
    """Fetch all pages. Reject overlapping pages instead of mistaking them for removals."""
    provider = sites[board][0]
    if provider=="gh":
        data=read(api_url(board,sites=sites))
    elif provider=="sr":
        data=smart.download(sites[board][1],read)
    elif provider=="ash":
        raw=read(api_url(board,sites=sites))["jobs"]
        if not isinstance(raw,list) or any(type(row.get("isListed")) is not bool for row in raw):
            raise ValueError("missing listing visibility")
        jobs=[adapt(board,p,sites) for p in raw if p["isListed"]]
        data={"jobs":jobs,"meta":{"total":len(jobs)}}
    else:
        jobs=[]
        prior=set()
        for page in range(50):
            rows=read(api_url(board,page*LIMIT,sites))
            if not isinstance(rows,list) or len(rows)>LIMIT:
                raise ValueError("invalid page")
            ids={p["id"] for p in rows}
            if ids & prior:
                raise ValueError("overlapping pages")
            prior.update(ids)
            jobs.extend(adapt(board,p,sites) for p in rows)
            if len(rows)<LIMIT:
                break
        else:
            raise ValueError("pagination limit")
        data={"jobs":jobs,"meta":{"total":len(jobs)}}
    validate(data,provider)
    return data


def fetch(board, read=get_json, sleep=time.sleep, sites=SITES):
    """One retry on transient problems only. A 429 ends this board for this run."""
    if board not in sites:
        raise ValueError("unknown employer")
    for attempt in range(2):
        try:
            return download(board,read,sites)
        except HTTPError as exc:
            if attempt or exc.code not in {408,500,502,503,504}:
                raise
        except (OSError,HTTPException):
            if attempt:
                raise
        sleep(1)
