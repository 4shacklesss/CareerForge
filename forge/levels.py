"""Separate the contract type from the job title and graduation eligibility."""
import re

from . import eligibility, experience


INTERN=re.compile(r"\bintern(?:ship)?s?\b",re.I)
GRAD=re.compile(r"\b(?:new[- ]grad(?:uate)?s?|university grad(?:uate)?s?|college grad(?:uate)?s?|"
                r"early[- ]career|entry[- ]level|(?:engineer|developer|SDE) (?:I|1)|graduate 2027|"
                r"(?:junior|jr\.?) (?:software|Python|AI|backend|full[- ]?stack|front[- ]?end|web|developer|engineer))\b",re.I)
LEVEL=re.compile(INTERN.pattern+"|"+GRAD.pattern,re.I)
EXPERIENCED=re.compile(r"\b(?:experienced|(?:engineer|developer) (?:II|III|IV|V|[2-9]))\b",re.I)
RESEARCH=re.compile(r"\b(?:researcher|research scientist)\b",re.I)
FIELD="Employment Type"
SR_CONTRACT="typeOfEmployment.id"
SR_LEVEL="experienceLevel.id"
SR_TYPES={(SR_CONTRACT,"intern"):"intern",(SR_CONTRACT,"permanent"):"intern",
          (SR_LEVEL,"internship"):"intern",(SR_LEVEL,"entry_level"):"grad"}
TYPES={"Summer Internship":"intern","Intern":"intern","Internship":"intern","Full-Time: New Grad":"grad"}

# A department, an application link, or an invitation to mentor new graduates
# says nothing about the level of this particular vacancy. Keep the whole
# qualifying phrase, including preferred qualifications and experience credits.
DESCRIPTION={
    # Keep the complete alternative. A stray mention of personal projects
    # elsewhere in the listing says nothing about a years-of-work minimum.
    "alternative":re.compile(
        r"\b[12]\+ years (?:in an infrastructure, SRE, operations, DevOps, or technical-support role|"
        r"of (?:professional )?software (?:development|engineering) experience) "
        r"[-–—] or equivalent experience from a computer[- ]science (?:\(or related\) )?degree, "
        r"a bootcamp, or substantial personal/open-source projects\b",re.I),
    "study":re.compile(
        r"\bthis position is specifically designed for recent graduates who are ready to continue "
        r"their education while beginning their professional software development careers\b",re.I),
    "experience":re.compile(
        r"\b(?:0\s*[-–—]\s*2 years of professional software engineering experience "
        r"\(internships, co-ops, and strong personal or open-source projects count\), "
        r"or a recent CS degree with equivalent hands-on work|"
        r"0\+ years of professional software development experience|"
        r"0\s*[-–—]\s*[12] years? of (?:(?:software|product) development experience|experience(?=\.|;|$))"
        r"(?: \(internships, personal projects, and bootcamps count\))?|"
        r"preferred qualifications:? 0\s*[-–—]\s*2 years of experience of software engineering, "
        r"technical consulting, or solutions architecture experience)(?=\W|$)",re.I),
    "career":re.compile(
        r"\b(?:as a junior (?:software )?engineer on the team|this is an early[- ]career role|"
        r"(?:a (?:strong )?)?opportunity for new grads and early[- ]career engineers|"
        r"(?:we are |we['’]re )?looking for a new college graduate to join (?:the|our) team)\b",re.I),
    "graduation":re.compile(
        r"\b(?:graduation timeframe between May 2026\s*[-–—]\s*June 2027|"
        r"current university student graduating between September 2026\s*[-–—]\s*July 2027)\b",re.I),
    "temporary":re.compile(r"\btypically last for twelve weeks, and are salaried roles designed for "
                           r"(?:new grads who have graduated from a four-year university\b|"
                           r"students who have already received a bachelor['’]s degree "
                           r"\(or who will have done so before working at [\w-]+\))",re.I),
}
STUDY_OUTCOME=re.compile(
    r"\bby the time you complete your degree, you['’]ll have also gained approximately "
    r"three years of professional experience developing open source software\b",re.I)
CONFLICT=re.compile(
    r"(?<![-–—])(?<![-–—] )\b(?:[1-9]\d+|[2-9])\s*(?:\+|[-–—]\s*\d+)?\s*(?:years?|yrs?) (?:of |in )"
    r"(?:[\w-]+ ){0,4}(?:experience|engineering|development)\b|"
    r"\b(?:not (?:intended|suitable|eligible) for|do not (?:apply(?! to both\b)|accept)|"
    r"(?:interns?|new grads?|graduates?) (?:are not|should not|please do not)|"
    r"(?:minimum of |at least )?(?:three|four|five|six|seven|eight|nine|ten) years? of "
    r"(?:[\w-]+ ){0,4}(?:experience|engineering|development))\b",re.I)


def description(text):
    if not text:
        return None
    for field,rule in DESCRIPTION.items():
        for hit in rule.finditer(text):
            before=text[max(0,hit.start()-72):hit.start()].split(".")[-1]
            after=text[hit.end():hit.end()+70]
            if (eligibility.contextual(text,hit.start()) or
                    re.search(r"\b(?:mentoring|hiring for another|alternative|e\.g|other roles?|instead|"
                              r"without|excluding|isn['’]t|don['’]t)\b",before,re.I) or
                    re.match(r"\s*(?:,?\s*(?:or|unless|except|is not|are not|not eligible|is insufficient)\b|/|\?)",after,re.I)):
                continue
            if field=="graduation" and eligibility.extract(text).get("dateQuote")!=hit.group():
                continue
            if field=="alternative" and re.search(
                    r"\b(?:projects?|bootcamps?|degrees?) (?:alone )?(?:are not|do not|cannot|will not|"
                    r"aren['’]t|won['’]t|don['’]t)\b|\b(?:professional experience (?:is )?required|"
                    r"(?:minimum of |at least )?(?:\d+\+?|one|two) years? of (?:paid|professional) work)\b",
                    text[:hit.start()]+" "+text[hit.end():],re.I):
                continue
            # A range ending in 2 years must not conflict with its own upper bound.
            before_hit,after_hit=text[:hit.start()],text[hit.end():]
            if field=="study":
                # Credit earned by graduation is not an entry requirement.
                before_hit=STUDY_OUTCOME.sub("",before_hit)
                after_hit=STUDY_OUTCOME.sub("",after_hit)
            if len(hit.group())>220 or CONFLICT.search(before_hit) or CONFLICT.search(after_hit):
                return None
            return dict(source="description",field=field,quote=hit.group())
    return None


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


def resolve(title,post,text="",*,smart=False):
    """Return (kind, public evidence). Missing type alone never means new grad."""
    value=employment(post)
    intern=bool(post.get("internship") or INTERN.search(title))
    grad=bool(GRAD.search(title))
    if value in ("experienced","conflict") or EXPERIENCED.search(title):
        return None,None
    if smart:
        level,contract=post.get("srLevel"),post.get("srContract")
        if level in {"executive","director","mid_senior_level"} or value:
            return None,None
        field,quote=SR_LEVEL,level
        if contract=="intern" or (intern and contract=="permanent"):
            # A permanent contract under an internship title is a conflict
            # displayed in the interface. It must never imply a graduate job.
            field,quote=SR_CONTRACT,contract
        kind=SR_TYPES.get((field,quote))
        if (kind=="intern" and grad and not intern) or (kind=="grad" and intern):
            return None,None
        if kind:
            return kind,dict(source="metadata",field=field,quote=quote)
    if value:
        kind=TYPES[value]
        if (kind=="grad" and intern) or (kind=="intern" and grad and not intern):
            return None,None
        # A generic ML researcher does not become an engineering role merely
        # because the employer also publishes a separate internship field.
        if not (intern or grad) and RESEARCH.search(title):
            return None,None
        return kind,dict(source="metadata",field=FIELD,quote=value)
    if intern or grad:
        return ("intern" if intern else "grad"),None
    proof=description(text) if not RESEARCH.search(title) else None
    if proof and proof["field"]=="temporary" and not re.search(r"\bassociate\b",title,re.I):
        return None,None
    if not proof and not RESEARCH.search(title):
        extra=experience.find(title,text)
        if extra:
            return "experience",extra
    return ("grad" if proof else None),proof
