"""One-shot local screening review. No HTTP client, saved feeds or user records."""
from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile

from . import catalog, feeds, levels, public_data, worksites


# A deliberately broader shortlist for human review. These patterns do NOT
# admit jobs to the catalog, change eligibility or mark a posting as new.
TECHNICAL=re.compile(r"\b(?:swe|sde|software|back[- ]?end|full[- ]?stack|front[- ]?end|web|mobile|"
                     r"application|applications|platform|machine learning|ML|AI|artificial intelligence|"
                     r"infrastructure|developer|cloud|iOS|Android|programmer)\b",re.I)
BUILD=re.compile(r"\b(?:developers?|development|engineers?|engineering|swe|sde|programmer|software|"
                 r"back[- ]?end|full[- ]?stack|front[- ]?end)\b",re.I)
EARLY=re.compile(r"\b(?:student|students|junior|jr|new[- ]?grad(?:uate)?s?|grad(?:uate)?s?|"
                 r"co[- ]?op|interns?|internships?|apprentice(?:ship)?|campus|university|"
                 r"college|entry[- ]level|early[- ](?:career|talent)|class of 2027|2027|"
                 r"engineer (?:I|1)|level 1)\b",re.I)
MAX_CANDIDATES=20


def excluded(post):
    """Return one diagnostic category and, when useful, a potential omission."""
    raw=post["title"]
    title=catalog.clean(raw)[:180]
    relevant=bool(catalog.ROLE.search(raw) and catalog.ROLE.search(title) and not catalog.NON_DEVELOPER.search(title))
    early=bool(levels.resolve(title,post)[0])
    if catalog.SENIOR.search(title):
        return "senior",None
    if not relevant:
        reason="role"
    elif not early:
        reason="level"
    else:
        reason="location"
    if not (early or EARLY.search(title) or levels.employment(post) in levels.TYPES) or not (TECHNICAL.search(title) and BUILD.search(title)):
        return reason,None
    location,_=worksites.resolve(post,title,catalog.clean)
    if not worksites.is_us(location):
        # Only unresolved office placeholders merit a location review. Country
        # references in descriptions or privacy footers do not establish a site.
        if not worksites.PLACEHOLDER.fullmatch(location):
            return reason,None
        office=" ".join(str(x.get("location") or "")[:180] for x in (post.get("offices") or [])[:8]
                        if isinstance(x,dict))
        hints=" ".join((title,office))
        if worksites.CANADA.search(hints) or worksites.OTHER.search(hints):
            return reason,None
        reason="location"
    elif reason=="location":
        reason="duties"
    try:
        public_data.safe(title)
        public_data.safe(location)
    except ValueError:
        return reason,None
    return reason,dict(id=post["id"],title=title,location=location,reason=reason)


def evidence(job,post):
    """Compare each passage only with its declared origin in this response.

    This detects missing or misplaced quotes, not semantic classification errors.
    Return booleans and public field names, never excerpts in the report.
    """
    if job.get("changed"):
        return
    clean=catalog.clean
    text=clean(post.get("content") or "")
    title=clean(post["title"])
    actual,proof=worksites.resolve(post,job["title"],clean,text)
    fields=post.get("boardFields") or {}
    sections=[(label,clean(body)) for label,body in post.get("sections") or [] if label]
    for key in ("quote","dateQuote","experienceQuote","visaQuote","noSponsorQuote","visaCaution",
                "authQuote","roleQuote","roleOption","poolQuote"):
        value=job.get(key)
        if value:
            yield key,clean(value).casefold() in text.casefold() if job.get("reviewed") else value in text
    for value in job.get("visaConflict",[]):
        yield "visaConflict",value in text
    for key in ("areaEvidence","pay","conditions","submission","technical"):
        for row in job.get(key,[]):
            yield key,row["quote"] in text
            if row.get("lead"):
                yield key+".lead",row["lead"] in text
            if row.get("heading"):
                valid=(any(heading==row["heading"] and row["quote"] in body for heading,body in sections)
                       if row.get("headingSource")=="list" else row["heading"] in text)
                yield key+".heading",valid
    for row in job.get("degree",{}).get("evidence",[]):
        yield "degree",row["quote"] in (title if row["source"]=="title" else text)
    for row in job.get("deadline",{}).get("evidence",[]):
        valid=(row["quote"]==post.get("application_deadline") if row["source"]=="field" else row["quote"] in text)
        yield "deadline",valid
    for row in job.get("workplace",{}).get("evidence",[]):
        if row["source"]=="field":
            valid=row["quote"]==fields.get("workplace")
        else:
            valid=row["quote"] in (actual if row["source"]=="location" else text)
        yield "workplace",valid
    for row in job.get("boardPay",[]):
        yield "boardPay",row in fields.get("pay",[])
    if proof or job.get("locationEvidence"):
        yield "locationEvidence",actual==job["location"] and proof==job.get("locationEvidence")
    if job.get("levelEvidence"):
        kind,proof=levels.resolve(title,post,text,smart=job["board"].startswith(("sr-","xsr-")))
        yield "levelEvidence",kind==job.get("kind") and proof==job["levelEvidence"]


def inspect(board,site,batch):
    posts,saved=batch
    reasons,counts=Counter(),Counter()
    candidates=[]
    issues=[]
    omitted=0
    changed=0
    for pid,post in posts.items():
        if pid not in saved:
            reason,candidate=excluded(post)
            reasons[reason]+=1
            if candidate:
                if len(candidates)<MAX_CANDIDATES:
                    candidate["url"]=feeds.job_url(board,pid,{board:site})
                    candidates.append(candidate)
                else:
                    omitted+=1
            continue
        job=saved[pid]
        if job.get("changed"):
            changed+=1
            continue
        if job.get("published"):
            counts["published"]+=1
            if job["published"]!=feeds.publication_day(post,site[0]):
                issues.append(dict(id=pid,field="published"))
        for field,ok in evidence(job,post):
            counts[field]+=1
            if not ok:
                issues.append(dict(id=pid,field=field))
    return dict(seen=len(posts),retained=len(saved),changed=changed,excluded=dict(reasons),
                checked=dict(counts),unverified=issues,candidates=candidates,omitted=omitted)


class Review:
    """A diagnostic failure cannot roll back a checked board or fail publication."""
    def __init__(self):
        self.time=datetime.now(timezone.utc).isoformat(timespec="seconds")
        self.sources={}
        self.failed=[]
        self.unreadable=[]

    def __call__(self,board,site,batch):
        if batch is None:
            self.failed.append(board)
            return
        try:
            self.sources[board]=inspect(board,site,batch)
        except Exception:
            # Do not include feed text, exception messages or file paths.
            self.unreadable.append(board)

    def report(self):
        totals=Counter()
        for result in self.sources.values():
            for key in ("seen","retained","changed","omitted"):
                totals[key]+=result[key]
            for key in ("unverified","candidates"):
                totals[key]+=len(result[key])
            totals["checked"]+=sum(result["checked"].values())
        return dict(started=self.time,sources=dict(sorted(self.sources.items())),totals=dict(totals),
                    failed=sorted(self.failed),unreadable=sorted(self.unreadable))

    def publish(self,local):
        if not (self.sources or self.failed or self.unreadable):
            print("No public boards checked in this invocation. No screening review written.")
            return
        try:
            if local.is_symlink() or not local.is_dir():
                raise OSError("review directory unavailable")
            report=self.report()
            body=(json.dumps(report,ensure_ascii=False,sort_keys=True,indent=2)+"\n").encode("utf-8")
            # Never overwrite an earlier review, including another attempt on this day.
            with NamedTemporaryFile(dir=local,prefix="screening-"+self.time[:10]+"-",suffix=".tmp",
                                    delete=False) as stream:
                tmp=Path(stream.name)
            try:
                if tmp.write_bytes(body)!=len(body) or tmp.read_bytes()!=body:
                    raise OSError("incomplete review")
                target=tmp.with_suffix(".json")
                if target.exists() or target.is_symlink():
                    raise FileExistsError("review target exists")
                tmp.rename(target)
            finally:
                tmp.unlink(missing_ok=True)
            totals=Counter(report["totals"])
            print(f"Screening review .local/{target.name}: {len(self.sources)} boards, "
                  f"{totals['checked']} evidence checks, {totals['unverified']} unverified, "
                  f"{totals['candidates']} candidates, {totals['omitted']} over the sample cap, "
                  f"{len(self.failed)} failed sources, {len(self.unreadable)} review errors.")
        except (OSError,ValueError,TypeError):
            print("Screening review could not be saved. The regular update result is unchanged.")
