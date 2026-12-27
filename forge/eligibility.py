"""Conservative evidence for the 2027 view. All quotes come from normalized JD text."""
import re


# Only these observed patterns affect graduation ordering. A recruiting year,
# an internship date or a preferred qualification alone cannot exclude a role.
START = r"(?:graduating|graduat(?:e|ion) date|graduate)"
DATE_RULES = (
    ("other", "限 2028 届", r"must be (?:planning on )?graduating in 2028(?=\.|$)"),
    ("other", "需在 2026 年底前毕业",
     r"(?:you need to|must) graduate (?:in|by) dec(?:ember)? 2026(?= and be able to start|\.|$)"),
    ("year", "", r"must be (?:planning on )?graduating in 2027(?=\.|$)"),
    ("year", "", r"planning to graduate in 2027 or 2028(?=, all backgrounds are welcome|\.|$)"),
    ("spring", "", r"be completing a bachelor['’]s degree in Computer Science(?: or Computer Engineering)? "
                   r"in Spring 2027(?=\s*\.|$)"),
    ("other", "限 2028 届", r"graduating in the 2028 calendar year(?=\.|$)"),
    ("year", "", r"expected graduation date between Spring 2027 and Spring 2028(?=\.|$| - Pursuing\b)"),
    ("dec", "", r"expected graduation date between Dec(?:ember)? 2027 and Summer 2028(?=\.|$)"),
    ("dec", "", r"graduation date between december 2027\s*[-–—]\s*june 2028"
                r"(?= must be enrolled in university the semester following your internship\b)"),
    ("dec", "", r"expected graduation date between Dec(?:ember)? 2027\s*[-–—]\s*2029(?=\.|$)"),
    ("other", "限 2028 届", r"college junior with an expected graduation year of 2028(?=, currently pursuing|\.|$)"),
    ("june", "", r"graduation timeframe between May 2026\s*[-–—]\s*June 2027(?=\.|$| You have\b)"),
    ("july", "", r"current university student graduating between September 2026\s*[-–—]\s*July 2027(?=\.|$| that is pursuing\b)"),
    ("spring", "", START+r" in (?:fall|december) 2026 or spring 2027"),
    ("summer", "", r"graduating in summer (?:of )?2027 or earlier"),
    ("summer", "", r"graduating by december 2026 or summer 2027"),
    ("summerTerm", "", r"graduating (?:in )?december 2026 or summer 2027"),
    ("fallTerm", "", START+r" in fall 2027 or spring 2028"),
    ("fall", "", START+r" between (?:fall|september) 2027 (?:and|to|[-–]) (?:summer|july) 2028"),
    ("fall", "", r"bachelor[’']s degree expected between fall 2027 and spring 2028"),
    ("dec", "", START+r" in december 2027 or spring 2028"),
    # Of the 2027 options, only December belongs to this cross-year range.
    # Require a graduation anchor so that program duration is never enough.
    ("dec", "", r"(?:you (?:will|must) graduate|expected graduation date|graduating) between "
                r"december 2027(?:\s*[-–—]\s*| (?:and|to) )june 2028"
                r"(?=\.|$|[; ]+(?:you (?:have|are|will|can)|required skills|must have)\b)"),
    ("dec", "", r"graduating (?:in )?december 2027 or later"),
    ("student", "", r"(?:must graduate before summer|graduating by june) 2028"),
    ("student", "", r"must be returning to school following the completion of the Summer 2027 internship "
                    r"to continue degree requirements(?=\.|$)"),
    ("student", "", r"on track to graduate with a bachelor[’']s in computer science or a related "
                     r"technical field by june 2028"),
    ("winter", "", r"graduation (?:date of|year:) winter 2027 or spring(?:/summer)? 2028"),
    ("other", "要求 2028 年毕业", r"graduate date in early to mid 2028"),
)
DATES = [(window,limit,re.compile(r"\b"+pattern+r"\b",re.I)) for window,limit,pattern in DATE_RULES]
EXPERIENCE = re.compile(r"\bthis role requires ([3-9])(?:[-–][4-9])? years of full-time,? "
                        r"post-graduation work experience\b",re.I)
WORK_MINIMUM = re.compile(
    r"\b([2-9])\+ years (?:experience developing software in a professional environment|"
    r"of full[- ]stack development(?: \([^()]{1,68}\))?|of professional software engineering experience)"
    r"(?!\w|\s*\()",re.I)
WORK_HEADING=re.compile(r"\b(?:you have|what you bring|required qualifications|minimum qualifications|"
                        r"minimum requirements|what you need)\b",re.I)
# Two alternative minimums. Never turn the master's route into a lower
# minimum for a bachelor's applicant, even when the board says entry-level.
DEGREE_ROUTES=re.compile(
    r"\brequired: bachelor['’]s degree in computer science, information systems, engineering, "
    r"or a related field with ([2-9]) years of relevant experience;\s*or a master['’]s degree "
    r"with ([2-9]) years of relevant experience\.(?!\s*(?:or\b|alternatively\b|equivalent\b|unless\b))",re.I)
SPONSOR = re.compile(
    r"\b(?:we do sponsor and take over sponsorship of employment visas for this role\.|"
    r"we['’]re happy to sponsor international candidates \(e\.g\., STEM OPT, OPT, H1B, O1, TN\)\.)",re.I)
NO_SPONSOR = re.compile(
    r"\b(?:applicants must be legally authorized to work in the United States for any employer without "
    r"requiring current or future visa sponsorship(?: \(for example, employment-based visas such as H-1B, "
    r"F-1/OPT, or similar\), and must be authorized to begin work in the U\.S\. on their first day of employment)?"
    r"|sponsorship of new applicants for employment authorization, or any other immigration-related support, "
    r"is not available for this position at this time"
    r"|this (?:role|position) is not eligible for (?:immigration|visa) sponsorship"
    r"|visa sponsorship is not available for (?:this (?:role|position)|our new grad positions)"
    r"|employment visa sponsorship is not offered for this position"
    r"|at this time, [A-Za-z][\w-]{1,28} is not considering applicants for this position that require "
    r"any type of immigration sponsorship \(additional work authorization or permanent work authorization\) "
    r"now or in the future to work in the United States"
    r"|at this time, [A-Za-z][\w-]{1,28} will not sponsor a new applicant for employment authorization for this position"
    r"|we (?:do not|cannot) (?:provide|offer) (?:visa|immigration) sponsorship for this (?:role|position))"
    r"(?=\.|$| Location:)",re.I)
CAUTION = re.compile(r"\bthe company may not be able to employ candidates\b.{0,160}?"
                     r"support future H-1B sponsorship at this time\b",re.I)
POOL = re.compile(
    r"\bthis posting supports current and anticipated early-career hiring needs\. "
    r"applying allows our recruiting team to consider you for opportunities that align with "
    r"your qualifications, preferences, and availability\. An immediate opening or interview is not guaranteed\.",re.I)
AUTH = re.compile(r"\b(?:U\.S\. Person Required|F-1 students are eligible if they are using "
                  r"Curricular Practical Training \(CPT\)\.)",re.I)
EDUCATION = re.compile(
    r"\b(?:undergraduate\s*(?:or|/)\s*graduate (?:degree|candidates)"
    r"|students entering their final year before graduating"
    r"|currently enrolled in a degree or education program working toward a bachelor[’']s"
    r"|must be a recent graduate \(within the last \d+ months\)"
    r"|students and recent graduates of the Grandes Écoles"
    r"|we prefer: currently pursuing a graduate degree \(master[’']s or PhD\)"
    r"|desirable candidates students enrolled in a PhD program)",re.I)


def contextual(text, start):
    """Do not elevate an exception, example, preference or negation to a hard rule."""
    prefix=text[max(0,start-80):start].rsplit(".",1)[-1]
    return bool(re.search(r"\b(?:no|not|never|except|unless|prefer(?:red)?|ideally|example|if)\b",prefix,re.I))


def extract(text):
    facts={}
    matches={}
    for window,limit,rule in DATES:
        for match in rule.finditer(text):
            if contextual(text,match.start()):
                continue
            tail=text[match.end():match.end()+30]
            if re.match(r"\s*(?:,?\s*or\b|/|\?|,?\s*unless\b)",tail,re.I):
                continue
            matches.setdefault((window,limit),match.group())
    if len(matches)==1:
        (window,limit),quote=next(iter(matches.items()))
        facts["dateQuote"]=quote
        facts["window"]="unknown" if limit else window
        if limit:
            facts["ruleLimit"]=limit
    elif matches:
        facts["dateConflict"]=True
    routes=next((m for m in DEGREE_ROUTES.finditer(text) if not contextual(text,m.start())),None)
    if routes:
        facts["experienceQuote"]=routes.group()
        facts.setdefault("ruleLimit",f"本科需 {routes.group(1)} 年或硕士需 {routes.group(2)} 年相关经验")
    exp=EXPERIENCE.search(text) if not routes else None
    if exp and not contextual(text,exp.start()):
        facts["experienceQuote"]=exp.group()
        facts.setdefault("ruleLimit",f"毕业后全职经验 ≥ {exp.group(1)} 年")
    if not exp and not routes:
        for work in WORK_MINIMUM.finditer(text):
            before=text[max(0,work.start()-130):work.start()]
            tail=text[work.end():work.end()+80]
            if (not WORK_HEADING.search(before) or contextual(text,work.start()) or
                    re.search(r"\b(?:equivalent|degree|preferred|optional|not required)\b",work.group(),re.I) or
                    re.search(r"\b(?:preferred|example|nice to have|bonus|team has|combined|up to|"
                              r"less than|no more than|other positions?)\b",before,re.I) or
                    re.match(r"\s*[,;]?\s*(?:or\b|/|unless\b|optional\b|preferred\b|is (?:not|preferred)\b|\?)",tail,re.I)):
                continue
            facts["experienceQuote"]=work.group()
            facts.setdefault("ruleLimit",f"相关开发经验 ≥ {work.group(1)} 年")
            break
    yes,no,maybe=SPONSOR.search(text),NO_SPONSOR.search(text),CAUTION.search(text)
    if maybe:
        facts["visaCaution"]=maybe.group()
    if yes and no:
        facts["visaConflict"]=[yes.group(),no.group()]
    elif yes and not maybe and not contextual(text,yes.start()):
        facts["visaQuote"]=yes.group()
    elif no and not maybe and not contextual(text,no.start()):
        facts["noSponsorQuote"]=no.group()
        # Preserve the employer's own examples with the preceding refusal.
        # The list on its own could have an entirely different meaning.
        examples=re.match(r"\. This includes, but is not limited to: F1-OPT, F1-CPT, H-1B, TN, L-1, J-1, etc\.",
                          text[no.end():],re.I)
        if examples:
            facts["noSponsorQuote"]+=examples.group()
    auth=AUTH.search(text)
    if auth and not contextual(text,auth.start()):
        facts["authQuote"]=auth.group()
    pool=POOL.search(text)
    if pool and not contextual(text,pool.start()):
        facts["poolQuote"]=pool.group()
        facts.setdefault("ruleLimit","人才储备 · 即时空缺待核")
    return facts
