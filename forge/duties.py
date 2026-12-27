"""Narrow admission for adjacent titles with direct evidence of software work."""
import re


def pattern(value):
    return re.compile(r"\b(?:"+value+r")\b",re.I)


# Both the title and a matching duty are required. Generic phrases such as
# 'our engineers build software' or a list of preferred languages do not suffice.
RULES=(
    (pattern(r"analytics engineer(?:ing)?"),
     pattern(r"(?:you['’]ll )?build conversational analytics chatbots, automate data pipelines, "
             r"and create detection agents")),
    (pattern(r"product security engineer(?:ing)?"),
     pattern(r"build or improve automation that brings security checks into CI/CD pipelines "
             r"and developer workflows")),
    (pattern(r"data engineer(?:ing)?|quant performance engineer"),
     pattern(r"(?:you['’]ll |you will )?write code to (?:ingest|transform|process) and (?:transform|validate|monitor) data"
             r"(?: and to monitor its quality)?|develop ETL pipelines and algorithms in Python")),
    (pattern(r"associate engineer"),
     pattern(r"software engineers to join our engineering teams in designing, coding, and testing "
             r"(?:[\w-]+ ){0,8}(?:applications|software|systems)")),
    (pattern(r"demo engineer"),
     pattern(r"(?:you['’]ll |you will )?build (?:the )?demo applications(?: and hands-on workshops)?|"
             r"design, build, and maintain demo apps")),
    (pattern(r"deployed engineer|associate applied AI|AI applications? developer"),
     pattern(r"(?:co-architect and co-)?build (?:production(?:-ready)? )?(?:AI )?agents"
             r"(?: with customer engineering teams and customers|, Skills, and solutions using [\w’']+ SDK and API)?|"
             r"(?:develop|implement|build) (?:production )?(?:AI applications|LLM-powered features)")),
    (pattern(r"ML engineer(?:ing)?"),
     pattern(r"(?:develop|build|deploy|implement) (?:production )?(?:ML|machine learning) "
             r"(?:systems|models|pipelines|services)")),
)
TITLE=re.compile("|".join(title.pattern for title,_ in RULES),re.I)
IRRELEVANT=pattern(r"manufacturing|semiconductor|hardware|sales development|mechanical|electrical|support")


def evidence(title,text):
    if IRRELEVANT.search(title):
        return ""
    for role,action in RULES:
        if not role.search(title):
            continue
        for match in action.finditer(text):
            before=text[max(0,match.start()-76):match.start()].rsplit(".",1)[-1]
            if re.search(r"\b(?:not|no|never|without|don['’]t|do not|experience|"
                         r"our (?:team|engineers)|preferred|ability|familiarity|marketing)\b",before,re.I):
                continue
            return match.group()
    return ""
