"""Read employer pay statements without estimating, annualizing or correcting a wage."""
from heapq import merge
import re

# Deliberately consume a whole malformed number, such as $12,5000. Never
# display its valid prefix as a real salary. A bare dollar amount is insufficient.
NUMBER = r"\d+(?:[,.]\d+)*"
UNIT = (r"(?:/\s*(?:hr|hour|mo|month|yr|year)s?\b|"
        r"(?:per|an?|each)\s+(?:hour|month|year)\b|hourly\b|monthly\b|annually\b)")
SPEC = r"(?:\s*(?:(?:\(USD\)|USD\b)\s*)?"+UNIT+r"|\s*\(USD\)|\s*USD\b)"
MONEY = re.compile(
    r"\$\s*(?P<low>"+NUMBER+r")(?P<unit1>"+SPEC+r")?"
    r"(?:\s*(?:-|–|—|to\b|in our lowest geographic market up to\b)\s*"
    r"\$?\s*(?P<high>"+NUMBER+r")(?P<unit2>"+SPEC+r")?)?"
    r"(?P<education>\s+for (?:Bachelor[’']?s|Master[’']?s|Ph\.?D\.?))?"
    r"(?P<prorated>,?\s+(?:which will be |to be )?pro-?rated (?:based on|for) [^;.!?]{1,72})?",re.I)
USD_BLOCK = re.compile(
    r"\bUSA base pay range \((?P<market>[A-Za-z,. ]{2,70})\) per (?P<unit>year|hour|month): "
    r"(?P<low>[\d,. ]{1,18}?)\s*[-–—]\s*(?P<high>[\d,. ]{1,18}?) USD\b",re.I)
VALID = re.compile(r"(?:[1-9]\d{0,6}|[1-9]\d{0,2}(?:,\d{3}){1,2})(?:\.\d{1,2})?")
ANCHOR = re.compile(
    r"\b(?:(?:estimated|US|USA|national)\s+){0,2}"
    r"(?:(?:(?:hourly|annual|monthly)\s+)?(?:base\s+)?(?:salary|pay|wage)(?:\s+(?:range|rate))?"
    r"|(?:hourly|monthly)\s+(?:rate|range|(?:bachelor[’']?s|master[’']?s|Ph\.?D\.?)\s+pay)"
    r"|(?:minimum and maximum|annual base)\s+salary"
    r"|(?:annual|monthly|hourly) compensation|annually)\b",re.I)
EXCLUDED = re.compile(
    r"\b(?:valuation|revenue|sales|funding|raised|investment|bookings|trillion|billion|million|"
    r"benefits?|stipend|bonus(?:es)?|equity|relocation|reimbursement|coverage|allowance|deductible|"
    r"health|insurance|fertility|tuition|retirement|credit|sign[- ]on|one[- ]time|donation|"
    r"not|unpaid|for example|Canada|Canadian|CAD|AUD|EUR|GBP)\b",re.I)
MARKET = re.compile(
    r"(?:US,\s*[A-Z]{2},\s*[A-Za-z. ]{2,32}?|SF Bay Area|Bellevue,\s*Washington|"
    r"(?:For )?roles? based in [A-Za-z,. ]{2,55}?)\s*(?:-|, the|,)?\s*$")
DEFERRED = (
    (re.compile(r"\b(?:the )?base salary range for this position is listed below\.",re.I),
     re.compile(r"\bUS,\s*[A-Z]{2}, [A-Za-z. ]{2,32}$")),
    (re.compile(r"\b(?:the )?hourly base pay rate stated below\.",re.I),re.compile(r"\bInternship$")),
    (re.compile(r"\b(?:(?:the )?expected (?:hourly|monthly|annual) range for this role is based on "
                r"the location where the work will be performed and is aligned to )?"
                r"(?:one of )?\d compensation zones\.",re.I),
     re.compile(r"\bZone \d+ \([A-Za-z,; .]{2,96}\)$")),
)
DEGREE = re.compile(r"\b(Bachelor[’']?s|Master[’']?s|Ph\.?D\.?)\b",re.I)
UNSUPPORTED = re.compile(
    r"^\s*(?:(?:[kmb]|thousand|million|billion|trillion|CAD|AUD|EUR|GBP|NZD|weekly|daily)\b|"
    r"/|(?:per|an?|each)\s+(?:weeks?|days?|shift|quarter)\b|"
    r"(?:-|–|—|to\b)\s*(?:[£€¥$]|\d|(?:CA?|AU?|NZ)\$)|"
    r"(?:housing |one[- ]time |sign[- ]on |referral |retention |application |relocation )?"
    r"(?:bonus|stipend|allowance|credit|fee|reimbursement)\b)",re.I)
EXCLUDED_MODIFIER = re.compile(
    r"\b(?:canada|canadian|australia|CAD|AUD|GBP|one[- ]time|sign[- ]on|bonus|relocation|"
    r"overtime|hazard|holiday|sick|severance|not|without|no|example|except)\s+(?:a |the )?$",re.I)
UNITS = (
    ("hour",re.compile(r"\bhour(?:ly|s)?\b|/\s*hrs?\b",re.I)),
    ("month",re.compile(r"\bmonth(?:ly|s)?\b|/\s*mo\b",re.I)),
    ("year",re.compile(r"\b(?:years?|annual(?:ly)?)\b|/\s*yrs?\b",re.I)),
)


def cents(value):
    if not value or not VALID.fullmatch(value):
        return None
    major,_,minor=value.replace(",","").partition(".")
    return int(major)*100+int(minor.ljust(2,"0"))


def period(anchor,match):
    text=" ".join([anchor,match["unit1"] or "",match["unit2"] or ""])
    units=[key for key,pattern in UNITS if pattern.search(text)]
    return units[0] if len(units)==1 else "conflict" if units else "unknown"


def deferred(text,start,stop):
    """An explicit forward reference and a recognizable location block are both necessary."""
    pre=text[max(start,stop-1400):stop].rstrip()
    for target,ending in DEFERRED:
        market=ending.search(pre)
        if not market:
            continue
        lead=target.search(pre)
        if lead and lead.end()<market.start() and not re.search(
                r"\b(?:not|no|without|example)\s*$",pre[:lead.start()],re.I):
            return lead.group(),market.group()
    return "",""


def amount(quote,low,high,unit):
    a,b=cents(low),cents(high)
    if a is None or b is None or a>b or unit=="conflict":
        return {"quote":quote,"issue":"薪资数字或单位需要核对"}
    return {"quote":quote,"unit":unit,"low":low,"high":high}


def dollar_statements(text):
    previous=0
    prior=None
    for match in MONEY.finditer(text):
        start=max(previous,match.start()-175)
        left=text[start:match.start()]
        anchor=next(reversed(list(ANCHOR.finditer(left))),None)
        followup=bool(prior and match["education"] and re.fullmatch(r"\s*(?:and|or|,)\s*",left,re.I))
        lead,place=("","")
        if not anchor and not followup and match["high"] and "USD" in match.group():
            lead,place=deferred(text,previous,match.start())
        previous=match.end()
        linked=prior if followup else None
        prior=None
        if not anchor and not followup and not lead:
            continue
        prefix=left[anchor.start():] if anchor else ""
        before=left[:anchor.start()] if anchor else ""
        if (EXCLUDED.search(prefix) or EXCLUDED_MODIFIER.search(before)
                or re.search(r"\b(?:CA?|AU?|NZ|HK|S)$",prefix,re.I)
                or UNSUPPORTED.search(text[match.end():match.end()+40])
                or re.search(r"[!?;]|\.\s+[A-Z]",prefix)):
            continue
        # Bare "pay" can be a verb directed at a candidate or employee.
        if anchor and anchor.group().lower()=="pay" and not re.match(
                r"pay\s*(?:[:\-]|\bfor this\b|\bis\b)",prefix,re.I):
            continue
        market=MARKET.search(before)
        if anchor and anchor.group().lower()=="annually" and not market:
            continue
        if anchor and re.search(r"(?:\$\s*$|[=<>])",prefix):
            continue
        if anchor:
            quote_start=start+(market.start() if market else anchor.start())
        elif linked:
            quote_start=linked[0]
        elif lead:
            quote_start=text.rfind(place,0,match.start())
        else:
            continue
        quote=text[quote_start:match.end()].strip()
        unit=period(lead or (anchor.group() if anchor else ""),match)
        if linked and unit=="unknown":
            unit=linked[1]["unit"]
        low,high=match["low"],match["high"] or match["low"]
        item=amount(quote,low,high,unit)
        if "issue" not in item:
            if lead:
                item["lead"]=lead
            if market:
                place=market.group().strip(" -,").removesuffix(", the")
            if linked:
                place=linked[1].get("market","")
            if place and place!="Internship":
                item["market"]=re.sub(r"^(?:For )?roles? based in ","",place)
            degree=DEGREE.search((anchor.group() if anchor else "")+(match["education"] or ""))
            if degree:
                item["degree"]=degree.group()
                prior=(quote_start,item)
            if match["prorated"]:
                item["prorated"]=True
        yield match.start(),item


def usd_statements(text):
    """Some ATS HTML inserts a space before a thousands separator and omits the dollar sign."""
    for match in USD_BLOCK.finditer(text):
        if EXCLUDED_MODIFIER.search(text[max(0,match.start()-32):match.start()]):
            continue
        low,high=(re.sub(r"(?<=\d) +(?=,)", "",match[k]) for k in ("low","high"))
        item=amount(match.group(),low,high,match["unit"].lower())
        if "issue" not in item:
            item["market"]=match["market"]
        yield match.start(),item


def extract(text):
    """Keep independent locations and education levels separate, each with a direct quote."""
    results=[]
    for _,item in merge(dollar_statements(text),usd_statements(text),key=lambda pair:pair[0]):
        if item not in results:
            results.append(item)
        if len(results)==8:
            break
    return results
