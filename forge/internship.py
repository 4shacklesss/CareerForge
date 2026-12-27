"""Read internship periods without treating them as application or degree dates."""
from datetime import date
import re


MONTHS="january february march april may june july august september october november december".split()
MONTH_NUMBER={label:i for i,name in enumerate(MONTHS,1) for label in (name,name[:3])}
MONTH_NUMBER["sept"]=9
MONTH="(?:"+"|".join(sorted(MONTH_NUMBER,key=len,reverse=True))+r")\.?"
DAY=MONTH+r" \d{1,2}(?:st|nd|rd|th)?(?:,? 20\d\d)?\b"
PERIOD=re.compile(r"("+DAY+r")\s*(?:[-–—]|through|to)\s*("+DAY+r")",re.I)
PARTS=re.compile(r"([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (20\d\d))?",re.I)
ANCHOR=re.compile(
    r"\b(?:(?:(?:the|this|our) )?internship(?: program)? (?:will |is scheduled to )?"
    r"(?:take(?:s)? place|run(?:s)?) from|(?:we offer )?(?P<count>[1-5]|two) internship start dates?:|"
    r"our internships are \d{1,2} weeks in length and offer (?P<sessions>two) summer 20\d\d session options:)\s+",re.I)
SEP=re.compile(r"(?:,?\s+(?:(?:or|and)\s+)?|\s*[/;]\s*)",re.I)
UNCERTAIN=re.compile(r"^(?:\s*(?:[,/]\s*)?(?:or\b|unless\b|except\b|depending\b|\?|"+MONTH+r" \d))",re.I)
OLD=re.compile(r"\b(?:example|prior|previous|last (?:year|summer)|formerly|if|unless|not|tentative)\b",re.I)
START=re.compile(r"(?:fellowships will begin|must be able to start internship on|this internship will start in) "
                 r"("+MONTH+r") (?:of )?(?:(\d{1,2}), )?(20\d\d)\.?",re.I)


def parts(stamp):
    month,day,year=PARTS.fullmatch(stamp).groups()
    # Use a leap year only to validate the month/day. Missing years stay unknown.
    check=date(int(year or 2000),MONTH_NUMBER[month.lower()],int(day))
    return check.month,check.day,int(year) if year else None


def start_month(quote):
    match=START.fullmatch(quote)
    if not match:
        return None
    month,day,year=match.groups()
    try:
        return date(int(year),MONTH_NUMBER[month.lower().rstrip(".")],int(day or 1)).strftime("%Y-%m")
    except ValueError:
        return None


def compatible(first,second):
    """Month abbreviations, the order of alternatives and omitted years are not conflicts."""
    if len(first)!=len(second):
        return False
    def same(a,b):
        return a[:2]==b[:2] and (not a[2] or not b[2] or a[2]==b[2])
    if not first:
        return True
    a,b=first[0]
    return any(same(a,c) and same(b,d) and compatible(first[1:],second[:i]+second[i+1:])
               for i,(c,d) in enumerate(second))


def periods(text):
    results=[]
    for anchor in ANCHOR.finditer(text):
        before=re.split(r"[.!?;]\s+",text[max(0,anchor.start()-55):anchor.start()])[-1]
        if OLD.search(before):
            continue
        position=anchor.end()
        found=[]
        review=False
        while len(found)<5:
            window=PERIOD.match(text,position)
            if not window:
                break
            position=window.end()
            try:
                start,end=map(parts,window.groups())
                if start[2] and end[2]:
                    if (end[2],*end[:2])<(start[2],*start[:2]):
                        review=True
                elif end[:2]<start[:2]:
                    review=True
                found.append((start,end))
            except ValueError:
                review=True
                break
            sep=SEP.match(text,position)
            if not sep or not PERIOD.match(text,sep.end()) or len(found)==5:
                break
            position=sep.end()
        if not found and not review:
            continue
        count=anchor["count"] or anchor["sessions"]
        if count and len(found)!=(2 if count.lower()=="two" else int(count)):
            review=True
        tail=text[position:position+110]
        if UNCERTAIN.match(tail):
            review=True
            position+=len(re.split(r"[.!?](?:\s|$)",tail,1)[0])
        else:
            qualifier=re.match(r" \(based on your summer schedule\)",tail,re.I)
            if qualifier:
                position+=qualifier.end()
        quote=text[anchor.start():position].strip()
        if not review:
            # Prefer the more detailed passage when an equivalent one includes years.
            duplicate=next((i for i,(old,row) in enumerate(results)
                            if "issue" not in row and compatible(found,old)),None)
            if duplicate is not None:
                present=lambda windows:sum(bool(d[2]) for pair in windows for d in pair)
                if present(found)>present(results[duplicate][0]):
                    results[duplicate]=(found,dict(type="schedule",quote=quote))
                continue
        row=dict(type="schedule",quote=quote)
        if review:
            row["issue"]="review"
        if quote not in {item["quote"] for _,item in results}:
            results.append((found,row))
        if len(results)>=3:
            break
    rows=[row for _,row in results]
    if sum("issue" not in row for row in rows)>1:
        for row in rows:
            row.setdefault("issue","different")
    return rows
