"""Separate the contract type from the job title and graduation eligibility."""
import re


INTERN=re.compile(r"\bintern(?:ship)?s?\b",re.I)
GRAD=re.compile(r"\b(?:new grad\w*|university grad\w*|college grad\w*|early career|entry[ -]level|engineer I|graduate 2027)\b",re.I)
LEVEL=re.compile(INTERN.pattern+"|"+GRAD.pattern,re.I)
EXPERIENCED=re.compile(r"\b(?:experienced|(?:engineer|developer) (?:II|III|IV|V|[2-9]))\b",re.I)
RESEARCH=re.compile(r"\b(?:researcher|research scientist)\b",re.I)
FIELD="Employment Type"
TYPES={"Summer Internship":"intern","Intern":"intern","Internship":"intern","Full-Time: New Grad":"grad"}


def employment(post):
    """Read one Greenhouse single-select field. Never mine unrelated metadata."""
    rows=post.get("metadata")
    if type(post.get("id")) is not int or not isinstance(rows,list) or len(rows)>80:
        return ""
    values=[r for r in rows if isinstance(r,dict) and r.get("name")==FIELD]
    if not values:
        return ""
    # Duplicates are ambiguous even when one value looks conclusive.
    if len(values)!=1:
        return "conflict"
    item=values[0]
    value=item.get("value")
    if item.get("value_type")!="single_select" or type(value) is not str:
        return ""
    if value=="Full-Time: Experienced":
        return "experienced"
    return value if value in TYPES else ""


def resolve(title,post):
    """Return (kind, public evidence). Missing type alone never means new grad."""
    value=employment(post)
    intern=bool(post.get("internship") or INTERN.search(title))
    grad=bool(GRAD.search(title))
    if value in ("experienced","conflict") or EXPERIENCED.search(title):
        return None,None
    if value:
        kind=TYPES[value]
        if (kind=="grad" and intern) or (kind=="intern" and grad and not intern):
            return None,None
        # A generic ML researcher does not become an engineering role merely
        # because the employer also publishes a separate internship field.
        if not (intern or grad) and RESEARCH.search(title):
            return None,None
        return kind,dict(source="metadata",field=FIELD,quote=value)
    return ("intern" if intern else "grad" if grad else None),None
