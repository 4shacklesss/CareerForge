"""Application deadlines only. An elapsed timestamp never closes or removes a job."""
from datetime import date, datetime
import re


NUMERIC_DATE=r"\d{4}-\d{2}-\d{2}"
DATE=re.compile(NUMERIC_DATE)
TIMESTAMP=re.compile(NUMERIC_DATE+r"T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?"
                     r"(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))")
MONTHS="January February March April May June July August September October November December".lower().split()
CLOSING=re.compile(
    r"\b(?:applications (?:will )?close(?: on)?|applications (?:are )?due(?: by)?|"
    r"application deadline(?: is|:)?|last day to apply(?: is|:)?|please apply by) "
    r"(?P<month>"+"|".join(MONTHS)+r") (?P<day>\d{1,2})(?:st|nd|rd|th)?,? (?P<year>20\d\d)\b"
    r"(?P<time>(?:,?\s+(?:at|by)\s+|,\s*|\s+(?=\d{1,2}:))\d{1,2}(?::\d{2})?"
    r"(?:\s*[ap]\.?m\.?)?(?:\s+(?:[ECPM][SD]?T|UTC|GMT))?)?",re.I)
ONGOING=re.compile(
    r"\b(?:we (?:will )?accept (?:resumes|applications)|applications (?:for this position )?are accepted)"
    r" on (?:a rolling|an ongoing) basis(?: until the (?:role|position) is filled)?\b",re.I)
IGNORE_PREFIX=re.compile(r"\b(?:no|if|not|unless|whether|for example|previous|original|formerly|example)[:, ]+$",re.I)
UNFINISHED=re.compile(r"^\s*(?:\?|(?:but|or|unless|except|until|at|by|extended|has been|was)\b|[,-]\s*\d)",re.I)


def field(value):
    if not isinstance(value,str) or not value or len(value)>40:
        return None
    kind="review"
    try:
        if DATE.fullmatch(value):
            if 2000<=date.fromisoformat(value).year<=2099:
                kind="date"
        elif TIMESTAMP.fullmatch(value) and not value.endswith("-00:00"):
            stamp=datetime.fromisoformat(value)
            if 2000<=stamp.year<=2099:
                kind="time"
        elif not re.fullmatch(r"[0-9T:.+Z -]{8,40}",value):
            return None
    except ValueError:
        pass
    return kind,value if kind!="review" else "",dict(source="field",quote=value)


def from_text(text):
    for pattern in (CLOSING,ONGOING):
        for match in pattern.finditer(text):
            if (IGNORE_PREFIX.search(text[max(0,match.start()-48):match.start()]) or
                    UNFINISHED.search(text[match.end():match.end()+36])):
                continue
            evidence=dict(source="description",quote=match.group())
            if pattern is ONGOING:
                yield "ongoing","",evidence
                continue
            try:
                day=date(int(match["year"]),MONTHS.index(match["month"].lower())+1,int(match["day"]))
            except ValueError:
                yield "review","",evidence
                continue
            # Preserve free-form clock text. It cannot be mapped to an instant
            # reliably without a source timezone, so it never feeds a countdown.
            yield ("review","",evidence) if match["time"] else ("date",day.isoformat(),evidence)


def extract(post,text):
    items=[]
    official=field(post.get("application_deadline"))
    if official:
        items.append(official)
    for item in from_text(text):
        if item not in items:
            items.append(item)
        if len(items)==4:
            break
    if not items:
        return None
    kind,when,_=items[0]
    if any(k=="review" or stamp[:10]!=when[:10] for k,stamp,_ in items):
        kind,when="review",""
    return dict(kind=kind,when=when,evidence=[proof for _,_,proof in items])


def enrich(job,post,text):
    job.pop("deadline",None)
    if not job.get("changed"):
        deadline=extract(post,text)
        if deadline:
            job["deadline"]=deadline
