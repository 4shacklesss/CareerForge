"""Short verbatim degree passages for the undergraduate view.

Titles, mandatory clauses and preferences carry different weight. A mention of
a bachelor's degree is useful for reading, not proof of eligibility.
"""
import re


BACHELOR = (r"(?:bachelor(?:['’]?s)?(?: of (?:science|arts|engineering))?|"
            r"undergrad(?:uate)?s?|b\.?s(?:c)?\.?|b\.?a\.?|b\.?eng\.?)")
GRAD = (r"(?:ph\.?\s?d\.?|doctor(?:ate|al)|master(?:['’]?s)?"
        r"(?! (?:data|class|plan|schedule|branch)\b))")
TITLE_BA = re.compile(r"\b"+BACHELOR+r"(?!\w)",re.I)
TITLE_GRAD = re.compile(r"\b"+GRAD+r"(?!\w)",re.I)
SOFT = re.compile(r"\b(?:prefer(?:red|ably|ence)?|ideal(?:ly)?|desirable|nice[- ]to[- ]have|"
                  r"optional|bonus|a plus|not required|no degree|not necessary)\b",re.I)
NEGATED = re.compile(r"\b(?:no|not|never|excluding|except|unless|if|example|without|instead of)\b",re.I)

# Use contextual continuations to avoid standalone abbreviations, pay bands,
# employee biographies and references to work with other students.
BA_CLAUSE = re.compile(
    r"\b(?:(?:desirable candidates|preferred qualifications):? )?"
    r"(?:(?:currently |actively )?(?:pursuing|working towards?|enrolled in|completing|"
    r"pursuing or in possession of|possessing or pursuing|pursuing or recently completed)"
    r"\s+(?:an? )?|(?:an? )?)"+BACHELOR+
    r"(?!\w)(?: \((?:bachelor['’]?s|b\.?s\.?|b\.?a\.?)\))?"
    r"(?:(?:\s*,\s*(?:(?:and|or)\s+)?|\s*/\s*|\s+(?:and|or)\s+)(?:an? )?"
    r"(?:graduate|advanced|"+GRAD+r"(?: of science)?|[mb]\.?(?:s|a)\.?)){0,4}"
    r"(?: or higher)?\s+(?:degree|program|students?|candidates?|graduation year|in)\b",re.I)
COLLEGE = re.compile(
    r"\b(?:this opportunity is )?open to freshmen and sophomores, as well as juniors and seniors in college\b",re.I)
REQUIRED = re.compile(
    r"\b(?:(?:required (?:skills and experience|qualifications)|minimum (?:qualifications|requirements))"
    r"\s*:\s*(?:[-•]\s*)?(?:currently )?(?:pursuing|enrolled in|working towards?)"
    r"|must be (?:currently )?(?:pursuing|enrolled in|working towards?))"
    r"\s+(?:an? )?(?:"+GRAD+r"|graduate (?:degree|program) \((?:master['’]?s or )?ph\.?d\.?\))"
    r"(?!\w)(?:(?: or |/)(?:"+GRAD+r"|m\.?s\.?)(?!\w))?(?: (?:degree|program))?",re.I)
TRACK = re.compile(r"\b(?:open to masters or PhD students entering their final year of study|"
                   r"what you bring:? currently pursuing a graduate degree in\b|"
                   r"currently pursuing a master['’]?s or ph\.?d\.? degree in\b)",re.I)
GRAD_PREFERRED = re.compile(r"\bgraduate degrees are preferred, but not a must(?=\.|$)",re.I)
# A published graduate research requirement spells "pursuing" as "pursing".
# Keep the entire alternative in the quote. The typo alone is not a degree rule.
GRAD_RESEARCH=re.compile(
    r"\brequired qualifications:? currently purs(?:u)?ing a master['’]s degree with peer-reviewed "
    r"publication\(s\) in machine learning, deep learning, or computer vision, or a ph\.d\. "
    r"in computer science or a related discipline(?=\.)",re.I)
PREFERENCE = re.compile(
    r"\b(?:we prefer|preferred qualifications|desirable candidates|nice[- ]to[- ]have)\b"
    r"[: -]{1,6}(?:(?:currently )?(?:pursuing|(?:students )?enrolled in|working towards?) )?"
    r"(?:an? )?(?:"+GRAD+r"|graduate degree \((?:master['’]?s or )?ph\.?d\.?\))"
    r"(?!\w)(?: (?:degree|program))?",re.I)
ALTERNATIVE = re.compile(
    r"(?:\bor\b|/|,)\s+(?:an? )?(?:"+BACHELOR+r"|equivalent|comparable|similar experience|"
    r"relevant (?:work )?experience)(?!\w)|\b(?:also (?:welcome|accepted)|in lieu of)\b",re.I)


def title_kind(title):
    """A split BS/MS/PhD title must never be treated as graduate-only."""
    if TITLE_BA.search(title):
        return "review" if NEGATED.search(title) else "bachelor"
    grad=TITLE_GRAD.search(title)
    if not grad or re.search(r"\bscrum master\b",title,re.I):
        return ""
    if SOFT.search(title) or NEGATED.search(title) or "?" in title:
        return "preferred" if SOFT.search(title) and not NEGATED.search(title) else "review"
    return "track"


def excerpt(text,match):
    """Retain the full anchor, short subject and any immediate alternative."""
    # Inspect a few more characters than we emit, so a new list item or
    # graduation clause that crosses the excerpt boundary cannot leak in.
    tail=text[match.end():match.end()+200]
    stop=re.search(r"[!?;]|\.(?=\s+(?:[A-Z]|#LI-|[-•] [A-Z0-9])|$)|(?<=field)\s+(?=[A-Z])|(?<=study)\s+(?=[A-Z])|"
                   r"(?<=degree)\s+(?=Strong proficiency in )|(?<=20\d\d)\s+(?=Proficient understanding |Available for )|"
                   r"(?<=fields)\s+(?=with an expected graduation date)|(?<=or later)\s+(?=Past hands on exposure)|"
                   r"(?<=discipline)\s+(?=Foundational |Strong |Experience |Proficiency )|"
                   r"\s+(?=[A-Z][a-z]+(?: [A-Z][a-z]+)?:\s+|Bonus Points |We understand |"
                   r"Internship experience |Prior internship |Strong programming |Good academic standing |"
                   r"Ability to demonstrate |Publications in |Proficiency in |Experience building |"
                   r"Significant experience |Serious interest )",tail)
    if stop and stop.end()<=155:
        end=stop.end()
    elif len(tail)>155:
        end=max(0,tail.rfind(" ",0,155))
    else:
        end=len(tail)
    return text[match.start():match.end()+end].strip()


def classify(title,text):
    pieces=[]
    def add(kind,quote,source="description"):
        if quote and not any(p["kind"]==kind and p["source"]==source for p in pieces):
            pieces.append(dict(kind=kind,source=source,quote=quote))
    title_label=title_kind(title)
    if title_label:
        add(title_label,title,"title")
    for rule,kind in ((GRAD_RESEARCH,"required"),(REQUIRED,"required"),(TRACK,"track"),(BA_CLAUSE,"bachelor"),
                      (COLLEGE,"bachelor"),(PREFERENCE,"preferred"),(GRAD_PREFERRED,"preferred")):
        for match in rule.finditer(text):
            before=text[max(0,match.start()-85):match.start()]
            before=re.split(r"[.!?;]\s+",before)[-1]
            # A new, explicit sentence can follow a flattened list whose
            # previous item ended in "not required" without any punctuation.
            if (rule is COLLEGE and match.group().lower().startswith("this opportunity")
                    and re.search(r"\bNote:?\s+$",before)):
                before=""
            after=text[match.end():match.end()+155]
            quote=match.group() if rule is GRAD_PREFERRED else excerpt(text,match)
            # Never quote a negated requirement as affirmative. Abstain even
            # when the modifier comes from a preceding list header.
            if NEGATED.search(before) or "?" in quote or SOFT.search(before):
                continue
            if kind=="bachelor":
                if re.fullmatch(r"undergrad(?:uate)?s? in",match.group(),re.I):
                    continue
                if re.search(r"\b(?:pay|salary|hourly|stipend|compensation|mentor(?:ing)?)\b",before[-40:],re.I):
                    continue
                if re.match(r"\s+(?:are |is )?(?:not (?:eligible|accepted|sufficient)|excluded)",after,re.I):
                    continue
            if kind in ("required","track"):
                if rule is GRAD_RESEARCH:
                    after=after.split(".",1)[0]
                if kind=="track" and re.search(r"\b(?:mentors?|mentoring|team members?|working with|"
                                               r"colleagues|former interns?|collaborate with)\b",before,re.I):
                    continue
                if SOFT.search(after) or ALTERNATIVE.search(after) or TITLE_BA.search(after) or "?" in after[:45]:
                    continue
                if re.match(r"\s*(?:or\b|/|,?\s*unless\b)",after,re.I):
                    # An explicit alternative should not be clipped off.
                    continue
            add(kind,quote)
            break
    if not pieces:
        return None
    kinds={piece["kind"] for piece in pieces}
    hard=bool({"required","track"}&kinds)
    if hard and ("bachelor" in kinds or "review" in kinds):
        status="conflict"
    elif hard:
        status="advanced"
    elif "bachelor" in kinds:
        status="bachelor"
    elif "preferred" in kinds:
        status="preferred"
    else:
        status="review"
    return dict(status=status,evidence=pieces)


def enrich(job,text):
    job.pop("degree",None)
    if not job.get("changed"):
        info=classify(job["title"],text)
        if info:
            job["degree"]=info
