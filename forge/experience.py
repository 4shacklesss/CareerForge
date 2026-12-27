"""An opt-in, separate list of software jobs asking for about a year of experience.

Never infer eligibility, graduation status or internship credit from a title.
"""
import re

from . import eligibility


FIELDS={"internCredit","workYear","yearUnclear"}
LIMITS={"internCredit":"经验 1 年起 · 实习可计入",
        "workYear":"经验 1 年起 · 有工作经历要求",
        "yearUnclear":"经验 1 年起 · 实习折算待核"}
TITLE=re.compile(
    r"\b(?:(?:software|back[- ]?end|full[- ]?stack|front[- ]?end|iOS|Android|Python|AI|"
    r"machine learning|forward[- ]deployed) (?:engineer|developer)|SWE|SDE)\b",re.I)
AVOID=re.compile(
    r"\b(?:embedded|hardware|semiconductor|manufacturing|ASIC|firmware|electrical|sales|"
    r"operations specialist|QA|technical support|researcher|senior|staff|lead|principal|"
    r"manager|director|sr|experienced|(?:engineer|developer) (?:II|III|IV|V|[2-9]))\b",re.I)
# Capture a coherent requirement including explicit credit. A lone "1 year",
# the upper end of a range, or a single technology minimum is not enough.
LINE=re.compile(
    r"(?<![-–—./])(?<!\d[-–—/] )(?<!\d [-–—/] )\b(?:(?:minimum(?: of)?|at least) )?"
    r"(?:1|one)(?:\s*\+|\s*(?:[-–—]|to)\s*[23])?\s+years? (?:of )?"
    r"(?:(?:full[- ]time |professional |industry )?"
    r"(?:software (?:engineering|development) |backend engineering |machine learning )?experience"
    r"(?: in (?:software (?:engineering|development)(?:/computer science| or quantitative research|"
    r" or data science/analytics)?|mobile development|shipping complex software in (?:Python|C\+\+11 and above)|"
    r"a production environment)| on cloud infrastructure or backend systems|"
    r" working in web development| building (?:production web or mobile frontends|"
    r"(?:Android|iOS) applications using (?:Kotlin or Java|Swift)|highly available, distributed systems in production|"
    r"web or mobile applications|large-scale backend or infrastructure systems)|"
    r" using Python, Go, or Rust to build and deploy backend services)?"
    r"|relevant, post[- ]college work experience)\b"
    r"(?: \((?:internships (?:included|count|excluded)|including internships|excluding internships)\))?",re.I)
SOFTWARE=re.compile(r"\b(?:software|backend|engineering|mobile|android|iOS|machine learning|"
                    r"web|cloud infrastructure|industry|post[- ]college)\b",re.I)
CREDIT=re.compile(r"\((?:internships (?:included|count)|including internships)\)$",re.I)
WORK=re.compile(r"\b(?:industry|professional|full[- ]time|post[- ]college|internships excluded|excluding internships)\b",re.I)
CONFLICT=re.compile(
    r"\b(?:(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)\s*"
    r"(?:\+|[-–—]\s*\d+)?\s*(?:years?|yrs?|months?) (?:of |in )?(?:[\w-]+ ){0,5}"
    r"(?:experience|development|engineering|working|building|shipping|programming)|"
    r"internships? (?:do not|don['’]t|are not|will not|won['’]t) (?:count|be considered|qualify)|"
    r"(?:not open to|do not accept) new grad(?:uates)?s?)\b",re.I)


def classify(quote):
    if not LINE.fullmatch(quote) or not SOFTWARE.search(quote):
        return ""
    if CREDIT.search(quote):
        return "internCredit" if not WORK.search(quote) else ""
    return "workYear" if WORK.search(quote) else "yearUnclear"


def find(title,text):
    if not text or not TITLE.search(title) or AVOID.search(title):
        return None
    for match in LINE.finditer(text):
        quote=match.group()
        before,after=text[:match.start()],text[match.end():]
        if (eligibility.contextual(text,match.start()) or
                re.search(r"\b(?:to|up to|less than|under|only|mentoring|nice to have|other roles?|bonus|"
                          r"preferred qualifications|for example|would be helpful|no more than)\s*:?\s*$",before[-80:],re.I)
                or re.match(r"\s*(?:[,;]?\s*(?:or|unless|except|is not|not required|preferred|is preferred|"
                            r"would be|excluding|including internships)\b|[/?(])",after,re.I)):
            continue
        if CONFLICT.search(before) or CONFLICT.search(after):
            return None
        if len(quote)<=220 and (field:=classify(quote)):
            return dict(source="description",field=field,quote=quote)
    return None
