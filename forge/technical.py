"""Short, traceable technical clauses from public postings.

A list of examples is one piece of evidence, not a set of individual requirements.
"""
import html
import json
from pathlib import Path
import re


TECHNOLOGIES = json.loads((Path(__file__).resolve().parents[1] /
                           "data/technologies.json").read_text(encoding="utf8"))
ALIASES = {alias.casefold(): name for name, aliases in TECHNOLOGIES.items()
           for alias in [name, *aliases]}
TECH = re.compile(
    r"(?<![a-z0-9_+#.])(?:" +
    "|".join(re.escape(key) for key in sorted(ALIASES, key=len, reverse=True)) +
    r")(?![a-z0-9_+#])", re.I | re.ASCII)
BLOCK = re.compile(r"</?(?:li|ol|ul|p|div|section|tr|td|h[1-6]|br)\b[^<>]*>|\r?\n",re.I)
MARKUP = re.compile(r"<[^<>]*>")
IGNORE = re.compile(r"<(script|style|noscript)\b[^<>]*>.*?</\1\s*>",re.I | re.S)
BREAK = re.compile(r"(?<=[.!?])(?<!e\.g\.)(?<!i\.e\.)\s+(?=[A-Z])")
KINDS = ("required", "choice", "qualification", "preferred", "work", "mention")
HEADINGS = (
    ("preferred", r"preferred (?:qualifications|experience|skills)|nice to haves?|bonus(?: points| qualifications)?|"
                  r"we prefer|what sets you apart|desirable candidates|optional|preferred \(optional\)"),
    ("required", r"minimum (?:qualifications|requirements)|required (?:qualifications|skills|experience)|"
                 r"what we require|must haves?|(?:internship )?requirements|what you(?:'ll)? need"),
    ("qualification", r"qualifications|your qualifications|technical qualifications|about you|skills and experience|"
                      r"what we(?:'re| are)? look(?:ing)? for|you (?:are|have)|who you are|"
                      r"what you bring|what you(?:'ll)? bring|skills you(?:'ll)? need to bring|"
                      r"we're excited about you because you have|what makes you a fit"),
    ("work", r"(?:core |key )?responsibilities|your impact|(?:about )?the (?:job|role)|"
             r"what you(?:'ll| will) (?:do|achieve|work on)|(?:in this role, )?you will|technologies we use|our (?:tech )?stack"),
    ("mention", r"about (?!you\b|the (?:job|role)\b).+|who we are|additional job details"),
    ("ignore", r"(?:our )?benefits|perks|(?:pay |salary )?range|salary|compensation(?: and benefits)?|"
               r"(?:our )?commitment to .+|equal (?:employment )?opportunity.*|privacy notice|"
               r"(?:please )?note on ai|accommodations|referral instructions|other notices"),
)
HEADING = [(name, re.compile(pattern,re.I)) for name,pattern in HEADINGS]
NEGATIVE = re.compile(r"\b(?:not (?:needed|necessary|required)|(?:no|without) (?:prior )?"
                      r"(?:knowledge|experience|background)|do(?:es)? not (?:need|require)|"
                      r"don't (?:need|require)|need not|not a requirement)\b",re.I)
BONUS = re.compile(r"\b(?:nice[- ]to[- ]have|bonus|a plus|preferred|desirable|optional|"
                   r"would be (?:great|helpful))\b",re.I)
WORK = re.compile(r"\b(?:we (?:use|build|work (?:mostly |primarily )?(?:in|with))|"
                  r"you(?: will|'ll) (?:use|build|design|create|implement)|our (?:tech )?stack)\b",re.I)
EXPLICIT = re.compile(r"\b(?:must (?:have|know|be|demonstrate|bring)|(?:is|are) required|"
                      r"requires? (?:prior |hands-on )?(?:knowledge|experience|proficiency)|"
                      r"required (?:skills|languages|experience|qualifications))\b",re.I)
SKILL = re.compile(r"\b(?:experience (?:with|in|using|developing|writing|building|working|programming)"
                   r"|familiar(?:ity)? with|fluency|fluent|proficiency|proficient|proficienct|"
                   r"knowledge|expertise|exposure|strong|comfortable|hands[- ]on|skills?)\b",re.I)
OPTIONS = re.compile(r"\b(?:one (?:of|or more)|at least (?:one|1)|or|either|such as|"
                     r"for example|including|e\.g\.|etc\.)|[/|]",re.I)
# A single bullet may contain a baseline and a separately qualified bonus.
# Preserve the connector and the qualifier in the second verbatim passage.
BONUS_TAIL = re.compile(
    r",\s+(with [^,;!?]{1,72} (?:experience|skills?|knowledge|proficiency) "
    r"(?:(?:is |being )?considered |(?:is |being ))?(?:a plus|a bonus|preferred|optional)\.?)$",re.I)


def terms(text):
    """Return canonical names in source order, respecting overlapping tokens."""
    found={}
    for m in TECH.finditer(text):
        token=m.group()
        name=ALIASES[token.casefold()]
        if token.lower() in {"go","c","js","ts","rest","rag","react","swift","rust","spark","rails"}:
            if token!=name and token not in ("JS","TS"):
                continue
        if name=="Go" and re.match(r"(?:[- ](?:to|live|ahead|out|beyond|through|from|above|further)\b)",
                                    text[m.end():],re.I):
            continue
        if name=="C" and re.search(r"(?:objective-|series |class |level )$",text[:m.start()],re.I):
            continue
        if name in ("C","Go") and text[m.end():].startswith("-"):
            continue
        if name=="Spark" and text[m.end():].lower().startswith(" fun"):
            continue
        found[name]=None
    return list(found)


def blocks(raw):
    """Recover paragraph and list boundaries from Greenhouse HTML or plain text."""
    decoded=IGNORE.sub(" ",html.unescape(raw[:300_000]))
    for part in BLOCK.split(decoded):
        text=" ".join(html.unescape(MARKUP.sub(" ",part)).split()).lstrip("-•* ")
        if text:
            yield text


def classify(clause, section, names):
    if NEGATIVE.search(clause):
        return "preferred" if BONUS.search(clause) else None
    if BONUS.search(clause):
        return "preferred"
    if WORK.search(clause) and not (SKILL.search(clause) or EXPLICIT.search(clause)):
        return "work"
    if section=="work" and re.search(r"\b(?:you will|you'll|learn how|exposure to)\b",clause,re.I):
        return "work"
    if section=="preferred":
        return "preferred"
    required=bool(EXPLICIT.search(clause)) or section=="required"
    if required or section=="qualification" or SKILL.search(clause) or re.search(r"\bprogramming experience\b",clause,re.I):
        # Do not treat CI/CD, a single technology, as a list.
        if OPTIONS.search(clause.replace("CI/CD","")) or (len(names)>1 and
            (" and " not in clause.lower() or re.search(r"\([^()]+,[^()]+\)",clause))):
            return "choice"
        if required:
            return "required"
        return "qualification"
    if section=="work" or WORK.search(clause):
        return "work"
    return "mention"


def lines(raw,sections):
    """Start each Lever list independently, even if its heading is unknown."""
    if sections:
        budget=300_000
        for name,part in sections:
            if budget<=0:
                return
            yield True,name
            for line in blocks(part[:budget]):
                yield False,line
            budget-=len(part)
    else:
        for line in blocks(raw):
            yield False,line


def clauses(line):
    for clause in BREAK.split(line):
        if len(clause)>280:
            continue
        tail=BONUS_TAIL.search(clause)
        if tail:
            main=clause[:tail.start()]
            if ((SKILL.search(main) or EXPLICIT.search(main)) and
                    not (NEGATIVE.search(main) or BONUS.search(main)) and
                    not re.search(r"\b(?:if|unless|except|without|not)\b",clause,re.I) and
                    terms(main) and terms(tail[1])):
                yield main
                yield tail[1]
                continue
        yield clause


def extract(raw, text,sections=None):
    """Only retain literal substrings of the normalized text used for change tracking."""
    if not raw or not text:
        return []
    section="mention"
    label=""
    list_heading=False
    groups=[]
    seen=set()
    for new_list,line in lines(raw,sections):
        if new_list:
            section="mention"
            label=""
            list_heading=False
        if len(line)<90:
            title=line.strip(" \t:….-•").replace("’","'").replace("‑","-")
            heading=next((kind for kind,pattern in HEADING if pattern.fullmatch(title)),None)
            if heading:
                section=heading
                label=line if new_list or line in text else ""
                list_heading=new_list
                continue
            if title.isupper() and len(title.split())>1 and not terms(title):
                section="mention"
                label=""
        if new_list or section=="ignore":
            continue
        for clause in clauses(line):
            names=terms(clause)
            if not names or clause not in text:
                continue
            kind=classify(clause,section,names)
            key=(kind,tuple(names))
            if not kind or key in seen:
                continue
            seen.add(key)
            group={"kind":kind,"skills":names,"quote":clause}
            if label and (section==kind or kind=="choice" and section in ("required","qualification")):
                group["heading"]=label
                if list_heading:
                    group["headingSource"]="list"
            groups.append(group)
            if len(groups)==32:
                break
        if len(groups)==32:
            break
    groups.sort(key=lambda g:KINDS.index(g["kind"]))
    return groups[:10]


def enrich(job, post, text):
    """Recalculate evidence from this exact posting; never reuse old evidence on changes."""
    job.pop("technical",None)
    if job.get("changed"):
        return
    sections=post.get("sections") if job["board"].startswith(("lv-","xlv-")) else None
    groups=extract(post.get("content") or "",text,sections)
    if groups:
        job["technical"]=groups
    names=dict.fromkeys(s for g in groups for s in g["skills"])
    if job.get("reviewed"):
        available=terms(text)
        for name in job.get("skills",[]):
            if name in available:
                names[name]=None
    job["skills"]=list(names)
