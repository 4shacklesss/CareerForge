"""Recognize stated work and possible team assignments separately.

This complements the original title/manual tags. An employer's industry, a
skill listed in prerequisites or a coding assistant alone never adds an area.
"""
import re

from . import technical

AREAS = ("backend", "full", "ai", "data")
KINDS = ("work", "option")
MAX_QUOTE = 320
_TITLE = (
    ("backend", re.compile(r"\bback[ -]?end\b", re.I)),
    ("full", re.compile(r"\bfull[ -]?stack\b", re.I)),
    ("ai", re.compile(r"\b(?:AI|LLM|agentic)\b", re.I)),
    ("data", re.compile(r"machine learning|big data", re.I)),
)
# Start at an action, not a claim about what the employer or a partner does.
_ACTION = re.compile(
    r"^(?:(?:as (?:an? |the )?[^,]{1,75}|in this role|on this team),\s+)?"
    r"(?:(?:you(?:['’]ll| will)|you (?:are|would be) responsible for|"
    r"you will be responsible for|responsibilities include)\s+)?"
    r"(?:help (?:to )?|work (?:closely )?with [^,.;:]{1,42} to )?"
    r"(?:architect|build(?:ing)?|contribute|create|design(?:ing)?|develop(?:ing)?|fix|"
    r"implement(?:ing)?|improve|maintain|own|prototype|ship|support|write|"
    r"learn and contribute|work on|work across|investigate and experiment with)\b", re.I)
_EXCLUDE = re.compile(
    r"\b(?:not|never|no|without|instead of|unrelated|except|unless|if|"
    r"may not|experience (?:with|in|of|building)|preferred|bonus|nice to have|"
    r"preferred qualifications|familiarity|passion for|prior experience|"
    r"coding assistants?|apply now|application process|recruiting process)\b", re.I)
# Keep a duty verb close to the technology and its object. In particular,
# 'collaborate with backend engineers' is not a server implementation task.
_BACK = re.compile(
    r"\bdevelop APIs, microservices, serverless components\b|"
    r"\bdistributed services that back (?:the|our) model API products\b|"
    r"\bback[ -]?end (?:[\w-]+ ){0,2}(?:applications?|architectures?|code|"
    r"infrastructure|services?|systems?|APIs?|platforms?|components?|features?|workflows?)\b|"
    r"\b(?:frontend|front-end)\b.{0,72}\b(?:and|to) (?:[\w/.-]+ ){0,3}back[ -]?end\b", re.I)
_FULL = re.compile(r"\bfull[ -]?stack (?:[\w-]+ ){0,3}(?:features?|software|products?|components?|"
                   r"development|applications?|services?|experiences?|systems?|solutions?)\b|"
                   r"\bacross (?:the |our )?full[ -]?stack\b|"
                   r"\bUI components and back[- ]?end workflows\b", re.I)
_AI = re.compile(r"\b(?:agentic (?:AI )?(?:applications?|solutions?|workflows?|services?)|"
                 r"LLM[- ](?:based |powered )?(?:workflows?|integrations?|applications?|features?|pipelines?)|"
                 r"(?:AI|model)[- ]powered (?:features?|applications?|experiences?)|"
                 r"AI (?:agents?|applications?|features?)|generative AI|large language models?|"
                 r"distributed services that back (?:the|our) model API products)\b", re.I)
_ML = re.compile(r"\b(?:(?:machine[- ]learning|ML)[- ](?:models?|algorithms?|solutions?|"
                 r"frameworks?|pipelines?|systems?|infrastructure|applications?)|"
                 r"(?:training|deployment|serving) of [\w-]+ ML models?|big data pipelines?|"
                 r"data pipelines(?= \(ETL/ELT\) for API logs))\b", re.I)
_PATTERNS = (("backend", _BACK), ("full", _FULL), ("ai", _AI), ("data", _ML))
_AI_TOOL = re.compile(r"\b(?:AI[- ](?:powered |assisted )?(?:development |coding )?tools?|"
                      r"developer productivity|accelerate development|engineering workflows?|"
                      r"copilot|AI agents? can|using LLMs to (?:write|generate) code)\b", re.I)
_FULL_ROLE = re.compile(
    r"^(?:this (?:role|position) (?:is (?:primarily )?.{0,120}?expected to be |is )full[ -]?stack\b|"
    r"we(?:['’]re| are) looking for a full[ -]?stack (?:[\w-]+ ){0,2}engineer\b)", re.I)
_CHOICE = re.compile(
    r"^(?:apply once for|we(?:['’]re| are) hiring across (?:all of )?our teams, including|"
    r"we(?:['’]re| are) looking for (?:[\w-]+ and )?full[ -]?stack engineering interns|"
    r"(?:possible |potential )?(?:projects?|teams?|tracks?|assignments?) (?:could|may|can) include)\b", re.I)
_TEAM = re.compile(
    r"^(?:(?:back[ -]?end(?:/infrastructure)?|full[ -]?stack|product|AI product engineering|"
    r"machine learning)\s*:\s*)(?P<task>.+)", re.I)
_PROJECTS = (r"(?:(?:possible|sample|potential|example) (?:projects?|assignments?)|"
             r"(?:projects?|assignments?|teams?) (?:could|may|can) include)")
_OPTION_CONTEXT = re.compile(_PROJECTS + r"\s*[:.]?", re.I)
_INTRO = re.compile(r"^(?P<lead>"+_PROJECTS+r":)\s+(?P<task>.+)$",re.I)
_POSSIBLE = re.compile(r"^you (?:might|may|could|will have the opportunity to) (.+)$",re.I)
_EXPLICIT_PAIR = re.compile(r"\b(?:back[ -]?end|full[ -]?stack)\b", re.I)


def titles(value):
    return [name for name, pattern in _TITLE if pattern.search(value)]


def _classify(clause, option):
    if _EXCLUDE.search(clause):
        return {}
    if re.fullmatch(r"full[- ]stack development opportunities for new features\.?",clause,re.I):
        return {"full":"option"}
    if possible:=_POSSIBLE.match(clause):
        option=True
        clause=possible.group(1)
    # Listing multiple potential routes is deliberately kept below a work clause.
    if _CHOICE.search(clause) and _EXPLICIT_PAIR.search(clause):
        return {name:"option" for name in titles(clause) if name in ("backend", "full")}
    if _FULL_ROLE.search(clause):
        result={"full":"option" if option else "work"}
        if re.search(r"\b(?:creating|maintaining|developing) backend (?:services|systems)\b",clause,re.I):
            result["backend"]=result["full"]
        return result
    team=_TEAM.match(clause)
    task=team.group("task") if team else clause
    match=_ACTION.match(task)
    if not match:
        return {}
    kind="option" if option or team else "work"
    result={}
    if team:
        for name in titles(clause[:team.start("task")]):
            result[name]=kind
    scope=task[:match.end()+148]
    for name,pattern in _PATTERNS:
        hit=pattern.search(scope)
        if not hit:
            continue
        prefix=scope[:hit.start()]
        if re.search(r"\b(?:partner|collaborat\w*|coordinate|liaise|interface|integrat\w* with|"
                     r"consum\w*|calling|call|rely on|access|talk to)\b",prefix,re.I):
            continue
        if name=="ai" and _AI_TOOL.search(task):
            continue
        if name=="backend" and team and clause.lower().startswith("full"):
            continue
        result[name]=kind
    return result


def extract(raw, text, sections=None):
    """Return at most one verbatim quotation per area, preferring stated duties."""
    if not raw or not text:
        return []
    found={}
    context=""
    section=None
    for new_list,line in technical.lines(raw,sections):
        if new_list:
            section=None
            context=""
        heading=line.strip(" \t:….-•").replace("’","'").replace("‑","-")
        if len(line)<90 and (kind:=next((k for k,r in technical.HEADING if r.fullmatch(heading)),None)):
            section=kind
            context=""
            continue
        if _OPTION_CONTEXT.fullmatch(line):
            context=line
            continue
        if new_list or section in ("preferred","required","qualification","ignore"):
            continue
        for clause in technical.BREAK.split(line):
            if _OPTION_CONTEXT.fullmatch(clause):
                context=clause
                continue
            if len(clause)>MAX_QUOTE or clause not in text:
                continue
            intro=_INTRO.match(clause)
            if intro:
                context=intro.group("lead")
            for area,kind in _classify(intro.group("task") if intro else clause,bool(context)).items():
                if area not in found or found[area]["kind"]=="option" and kind=="work":
                    result=dict(area=area,kind=kind,quote=clause)
                    if context and len(context)<=90 and not intro and context in text:
                        result["lead"]=context
                    found[area]=result
    return [found[a] for a in AREAS if a in found]


def enrich(job,post,text):
    job.pop("areaEvidence",None)
    if job.get("changed"):
        return
    sections=post.get("sections") if job["board"].startswith(("lv-","xlv-")) else None
    evidence=extract(post.get("content") or "",text,sections)
    # A directly verified duty can be embedded in a single long unstructured
    # paragraph. Reuse only the action itself, never its neighbouring keywords.
    duty=job.get("roleQuote","")
    if duty and duty in text and len(duty)<=MAX_QUOTE:
        for area,pattern in (
            ("ai",r"^(?:(?:design and |co-architect and co-)?build (?:production(?:-ready)? )?(?:AI )?agents|"
                  r"build and test tooling that uses (?:frontier )?AI models|"
                  r"leverage (?:the latest )?large language models \(LLMs\) to solve novel problems "
                  r"and create new product capabilities)\b"),
            ("data",r"^(?:(?:you['’]ll |you will )?write code to ingest and transform data|develop ETL pipelines in Python|"
                    r"develop ETL pipelines and algorithms in Python|write (?:well-tested |production )?data pipeline code|"
                    r"enterprise data & AI: builds data pipelines)\b"),
            ("backend",r"^(?:design and )?implement UI components and back[- ]?end workflows\b"),
            ("full",r"^(?:design and )?implement UI components and back[- ]?end workflows\b"),
        ):
            if re.search(pattern,duty,re.I) and not any(e["area"]==area and e["kind"]=="work" for e in evidence):
                evidence=[e for e in evidence if e["area"]!=area]
                evidence.append(dict(area=area,kind="work",quote=duty))
    if job.get("roleOption"):
        # Team placement is unresolved. A declarative sentence under a possible
        # team name does not make that assignment a guaranteed job duty.
        for row in evidence:
            row["kind"]="option"
            prefix=job["roleOption"]
            if prefix in text and len(prefix)<=90:
                row.setdefault("lead",prefix)
    if evidence:
        job["areaEvidence"]=evidence
