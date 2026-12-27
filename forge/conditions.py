"""Small, auditable role-specific excerpts for the applicant to check.

Office policy, compensation and application requirements are independent. They
never imply the applicant's legal status, eligibility or willingness to relocate.
"""
import re

from . import compensation, internship, submission


FIELDS=("workplace","pay","conditions","submission")
LOCATION=re.compile(r"(?<!\w)(?:remote(?![- ]first)|hybrid|on[- ]?site)(?!\w)",re.I)
TAG=re.compile(r"(?<!\w)#LI-(remote|hybrid|on[- ]?site)\b",re.I)
ROLE=r"(?:this (?:position|role|internship|job)|the (?:position|role|internship|job))"
CUES=[
    ("hybrid",r"\b(?:this (?:is|will be) a hybrid (?:onsite )?(?:internship(?: position)?|role|position|job)"
              r"(?: that requires in-office collaboration [a-z\d]{1,6} days per week)?"
              r"|"+ROLE+r" (?:is|will be) hybrid|(?:in|join) our hybrid early career program"
              r"|working a hybrid schedule from our headquarters in [A-Za-z]+(?: [A-Za-z]+){0,2}(?=\.)"
              r"|follow(?:ing)? the (?:team|internship)[’']s hybrid schedule)\b"),
    ("remote",r"\b(?:"+ROLE+r" (?:is|will be) (?:fully |100% )?remote"
              r"|this is a (?:fully |100% )?remote (?:role|position|job|internship))\b"),
    ("onsite",r"\b(?:"+ROLE+r" (?:is|will be|requires (?:that )?you (?:to )?be) (?:fully )?on[- ]?site"
              r"(?: at our HQ in [A-Za-z ,]{2,42}(?=\.|$))?"
              r"|this is an? on[- ]?site (?:position|job|internship|role)"
              r"|our new grad roles are in-person and located within [A-Za-z ,]{2,66}(?=\.|$))\b"),
    ("attendance",r"\b(?:in-person attendance (?:is )?(?:expected|required) (?:at least )?"
                  r"[a-z\d]{1,6} days (?:per|a) week|ability to work (?:on[- ]?site|in[- ]person) "
                  r"in our [a-z ]{1,38} office(?: for the summer)?"
                  r"|in office [1-5](?:[-–][1-5])? days (?:a|per) week in [a-z ,]{2,42}(?=\.|$)"
                  r"|you (?:will )?need to be able to work out of our [a-z ]{1,38} office during this time"
                  r"|(?:must|are required to) (?:work|be) (?:in|from) (?:our|the) office "
                  r"(?:at least )?[a-z\d]{1,6} days (?:per|a) week)\b"),
]
CUES=[(kind,re.compile(pattern,re.I)) for kind,pattern in CUES]
HEDGE=re.compile(r"\b(?:if|unless|not|except|example|whether|unlikely|although|even if|asking if)\s*$",re.I)
VARIANT=re.compile(r"^\s*(?:[,/]?\s*(?:or|unless|except|depending|only if)\b|\?|[- ](?:friendly|eligible|optional)\b)",re.I)


def mode(value):
    return "onsite" if value.lower().startswith("on") else value.lower()


def workplace(location,text):
    """Only the role, its location and explicit recruiter tags can establish a mode."""
    evidence=[]
    for match in LOCATION.finditer(location):
        before=location[:match.start()]
        if (HEDGE.search(before) or re.search(r"(?:\sor|/)\s*$",before,re.I)
                or VARIANT.search(location[match.end():])):
            continue
        item=dict(mode=mode(match.group()),source="location",quote=location)
        if item not in evidence:
            evidence.append(item)
    for kind,rule in CUES:
        for match in rule.finditer(text):
            if (HEDGE.search(text[max(0,match.start()-24):match.start()]) or
                    VARIANT.search(text[match.end():match.end()+45])):
                continue
            evidence.append(dict(mode=kind,source="description",quote=match.group()))
            break
    for match in TAG.finditer(text):
        kind=mode(match.group(1))
        if not any(e["mode"]==kind for e in evidence):
            evidence.append(dict(mode=kind,source="tag",quote=match.group()))
    if not evidence:
        return None
    kinds={e["mode"] for e in evidence}
    if kinds in ({"hybrid","attendance"},{"onsite","attendance"}):
        kinds.remove("attendance")
    return dict(mode=next(iter(kinds)) if len(kinds)==1 else "conflict",evidence=evidence)


# Keep both sides of "or", exceptions, and optional vs. required wording.
# These are review prompts, not pass/fail or sponsorship evidence.
US=r"(?:U\.?S\.?|United States)"
CLEARANCE=r"active (?:Full Scope Poly level )?"+US+r" security clearance"
ALTERNATIVE=r",? or eligibility and willingness to obtain (?:a "+US+r" security clearance|one)"
REQUIREMENTS=[
    ("education",r"must be enrolled in university the semester following your internship "
                 r"and graduate within 1-year post internship(?= preferred qualifications:|\.|$)"),
    ("education",r"current junior, senior, or master[’']s student pursuing a degree in computer science, "
                 r"computer engineering, management information systems, data science, software engineering, "
                 r"data engineering, or a related field(?=\.|$)"),
    ("education",r"current junior or senior student purs(?:u)?ing a bachelor[’']s degree in computer science, "
                 r"MIS, or related field(?= knowledge of|\.|$)"),
    ("schedule",r"this internship will start in [A-Za-z]{3,9} of 20\d ?\d(?=, working a hybrid schedule)"),
    ("education",r"currently pursuing a BS or MS in computer science, cyber security, information security, "
                 r"or a related technical field(?= experience programming in|\.|$)"),
    ("experience",r"experience programming in at least one language such as Python, Go, Bash, or Java "
                  r"\(coursework, projects, or prior internships count\)"),
    ("schedule",r"ability to commit to a full-time \(40 hours/week\) schedule for the duration of "
                r"the 10-week summer program\."),
    ("schedule",r"the duration of the internship is 12 weeks\."),
    ("experience",r"strong experience with Kubernetes in production and container technologies\b"),
    ("authorization",r"this position requires U\.S\. citizenship and a willingness and ability to "
                     r"obtain and maintain a security clearance\."),
    ("education",r"complete your master['’]s degree in Computer Science while gaining professional "
                 r"software development experience\."),
    ("education",r"(?:with )?one academic year or less remaining after the internship\b"),
    ("education",r"enrolled at an accredited college or university throughout the internship\b"),
    ("experience",r"demonstrated experience \(coursework, projects, or internships\) building AI agents "
                  r"or working with agentic frameworks, or a strong ability and eagerness to ramp up quickly\."),
    ("experience",r"have demonstrable programming experience through undergraduate projects, internships, "
                  r"or similar experience\."),
    ("schedule",r"available for a \d{1,2}-week summer internship \(June[-–]August 2027\) and able to "
                r"work in person at our New York City office\b"),
    ("schedule",r"able to commit to a full-time, 12-week internship beginning in May/June 2027\b"),
    ("schedule",r"the summer internship is expected to start May/June 2027 and continue on a "
                r"full-time basis \(40 hours/week\) to August/September 2027\."),
    ("schedule",r"December 2026 graduates will also be considered, though the anticipated start date "
                r"for this role is late Spring/early Summer 2027\b"),
    ("authorization",r"U\.S\. Citizenship, Lawful Permanent Residency, or Refugee/Asylee Status Required "
                     r"\(To comply with U\.S\. Government space technology export regulations, applicant must be "
                     r"a U\.S\. citizen, lawful permanent resident of the United States, or other protected "
                     r"individual as defined by 8 U\.S\.C\. 1324b\(a\)\(3\)\)"),
    ("education",r"hourly roles designed for students who are currently enrolled at a four-year university\."
                 r"(?: If you have already graduated from a four-year university, please apply to be an Associate Engineer\.)?"),
    ("experience",r"desired capabilities - 1-3 years of full-stack engineering experience\."),
    ("experience",r"a prior software engineering internship or similar experience\."),
    ("schedule",r"dates are currently set for June - (?:August|September) 2027 but please advise "
                r"your recruiter if you have any timing constraints\."),
    ("schedule",r"expected start date: June 14, 2027 - candidates must be available to begin "
                r"full-time employment on this date\."),
    ("schedule",r"willing to take off a semester to work full time in SF\. "
                r"Remote and part-time interns are not accepted\."),
    ("authorization",r"applicants must be legally authorized to work in the posting location "
                     r"for the duration of the internship(?=\.|$)"),
    ("authorization",r"applicants must be authorized to work in the U\.S\. to be considered for this position\."
                     r"(?: F-1 students are eligible if they are using Curricular Practical Training \(CPT\)\.)?"
                     r"(?: \w+ does not support students on J-1 visas (?:for internships )?at this time\.)?"),
    ("authorization",r"(?:for this role, applicants|you) must be (?:currently )?(?:legally )?authorized "
                     r"to work in the "+US+r"(?: on a full-time basis)?(?=\.|$| Visa sponsorship)"),
    ("clearance",r"for USG: an "+CLEARANCE+ALTERNATIVE+r", is required "
                 r"for all other roles: an "+CLEARANCE+ALTERNATIVE+r", is a plus but not required"),
    ("clearance",CLEARANCE+r"(?:"+ALTERNATIVE+r")?(?:, is beneficial but not required)?(?=\.|$)"),
    ("experience",r"(?:new grad candidates should have )?no more than (?:two|2|18) (?:years|months) of "
                  r"(?:full-time )?(?:professional|work) experience(?: \(excluding internship experience\))?"),
    ("experience",r"\d\+ years of (?:professional engineering|software engineering|industry software development) "
                  r"experience(?: building consumer-facing products at scale)?(?: \(internships do not count toward this\))?"),
    ("experience",r"(?:you have )?less than two years of engineering experience"),
    ("experience",r"one to two years of software engineering experience\. "
                  r"internships, co-ops, and substantial personal projects count\."),
    ("experience",r"1[-–]3 years of experience in software engineering, customer engineering, "
                  r"solutions engineering, founding engineering, or a similarly technical role"
                  r"(?:, ideally at a startup or high-growth company)?(?=\.| - |$)"),
    ("experience",r"previous internship experience(?: or equivalent practical experience)?(?=\.|$| Fluency)"),
    ("education",r"a bachelor[’']s or master[’']s degree in computer science or a directly related field, "
                 r"obtained by summer 2027, or equivalent work experience"),
    ("education",r"one or less academic year remaining after your \w+ internship"),
    ("education",r"currently pursuing a degree in computer science, software engineering, or a related "
                 r"technical field, or equivalent hands-on engineering experience(?=\.|$)"),
    ("education",r"currently pursuing a degree or program in computer science, engineering, "
                 r"mathematics, statistics or relevant field to the role(?=\.|$)"),
    ("education",r"you should not be enrolled in classes, which would conflict with full-time commitment(?=\.|$)"),
    ("education",r"this should be your final internship before graduating\."),
    ("education",r"candidates can participate in the fellowship during Grandes Écoles[’'] gap year, "
                 r"as a 3rd year internship, or within 12-months of graduation\."),
    ("education",r"co-ops are only available to students enrolled in a co-op program(?=\.|$)"),
    ("education",r"currently enrolled as a 2nd or 3rd year student at a leading Grande École, or recently graduated"),
    ("education",r"cannot be enrolled in university classes during the internship period"),
    ("education",r"applicants must be a recent graduate \(within the last \d{1,2} months\)"),
    ("education",r"(?:university )?students entering their final year before graduating with a computer science or related major"),
    ("schedule",r"summer \d{1,2}-week co-op, or summer \d{1,2}-week internship(?=\.|$)"),
    ("schedule",r"this paid, (?:ten|\d{1,2})-week internship is planned for early [A-Za-z]+ through early "
                r"[A-Za-z]+ 20\d\d, with a schedule of up to \d{1,2} hours per week(?=\.|$)"),
    ("schedule",r"as a summer intern, you[’']ll join our \d{1,2}-\d{1,2} week program"),
    ("schedule",r"interns \(\d{1,2} or \d{1,2}(?:-week co-ops| weeks)\)"),
    ("schedule",r"with a (?:\d{1,2}/\d{1,2}, ){1,4}\d{1,2}/\d{1,2} or \d{1,2}/\d{1,2} start date(?=\.|$)"),
    ("schedule",r"able to commit to a full-time, \d{1,2}-week internship beginning in [A-Za-z]+/[A-Za-z]+ 20\d\d"),
    ("schedule",r"(?:this is a |during our )?\d{1,2}-week (?:software engineer )?internship"
                r"(?: during summer 20\d\d)?(?=\.|$|, interns)"),
    ("schedule",r"ability to work full-time for the duration of the internship(?=\.|$)"),
    ("schedule",r"available to relocate to [A-Za-z ]{2,40} for \d{1,2}-\d{1,2} months starting [A-Za-z]+ 20\d\d"),
    ("schedule",r"fellowships will begin [A-Za-z]{3,9} 20\d\d\."),
    ("schedule",r"this internship has a flexible start date in 20\d\d(?=\.|$)"),
    ("schedule",r"ability to commit to a full-time \([1-9]\d hours/week monday [-–] friday\) "
                r"for a minimum [1-9]\d?[- ]week internship(?=\.|$)"),
    ("schedule",r"you can participate in the full duration of the [1-9]\d?-week program "
                r"from mid-june to early august 20\d\d(?=\.|$| why should you)"),
    ("schedule",r"must be able to start internship on [A-Za-z]{3,9} \d{1,2}, 20\d\d"),
    ("schedule",r"available for a (?:summer 2027 internship \(may/june start dates\) in San Francisco or New York"
                r"|may or june 2027 start date|10 week internship between june and august)"),
    ("schedule",r"available terms winter/spring \(january - may 2027\) summer \(may - september 2027\)"),
]
REQUIREMENTS=[(kind,re.compile(r"\b"+pattern,re.I)) for kind,pattern in REQUIREMENTS]


def conditions(text):
    results=internship.periods(text)
    for kind,rule in REQUIREMENTS:
        for match in rule.finditer(text):
            before=text[max(0,match.start()-50):match.start()]
            after=text[match.end():match.end()+50]
            negative=re.search(r"\b(?:no|without|prefer(?:red)?|optional|not require|not required)"
                               r"[: ]*(?:an? )?$",before,re.I)
            # List headings often collapse into the preceding bullet when
            # HTML is flattened. A separate "Must" can start a new clause.
            if match.group().startswith("Must ") and re.search(r"\b(?:is|are) not required\s+$",before,re.I):
                negative=None
            if (HEDGE.search(before) or VARIANT.search(after) or negative
                    or re.match(r"\s*(?:(?:is|are) )?(?:not (?:required|needed)|optional|"
                                r"preferred(?! qualifications:))\b",after,re.I)):
                continue
            quote=match.group()
            if any(quote.casefold() in result["quote"].casefold() for result in results):
                continue
            results=[row for row in results if row["quote"].casefold() not in quote.casefold()]
            row=dict(type=kind,quote=quote)
            month=internship.start_month(quote) if kind=="schedule" else None
            if month:
                row["startMonth"]=month
            elif kind=="schedule" and re.search(r"\b20\d \d\b",quote):
                row["issue"]="review"
            results.append(row)
            if len(results)>=8:
                return results
    return results


def enrich(job,text):
    for key in FIELDS:
        job.pop(key,None)
    if job.get("changed"):
        return
    for key,value in (("workplace",workplace(job["location"],text)),
                      ("pay",compensation.extract(text)),("conditions",conditions(text)),
                      ("submission",submission.extract(text))):
        if value:
            job[key]=value
