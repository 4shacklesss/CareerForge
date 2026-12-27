"""Narrow admission for adjacent titles with direct evidence of software work."""
import re


def pattern(value):
    return re.compile(r"\b(?:"+value+r")\b",re.I)


# Both the title and a matching duty are required. Generic phrases such as
# 'our engineers build software' or a list of preferred languages do not suffice.
RULES=(
    (pattern(r"applied scientist|applied science"),
     pattern(r"leverage (?:the latest )?large language models \(LLMs\) to solve novel problems "
             r"and create new product capabilities(?: for our customers)?")),
    (pattern(r"enterprise security"),
     pattern(r"write code and documentation, participate in code reviews, "
             r"and learn established engineering practices(?: from your mentors)?")),
    (pattern(r"systems (?:and|&) safety engineer(?:ing)?|safety methodologies"),
     pattern(r"develop Python-based automation and data analysis scripts to extract metrics, "
             r"validate system requirements, and automate safety analysis workflows|"
             r"develop Python scripts and tools to calculate quantitative metrics "
             r"and visualize complex data for collision assessment")),
    (pattern(r"analytics data product|analytics engineer(?:ing)?|data product engineer(?:ing)?"),
     pattern(r"(?:design and )?build AI agents that automate (?:data |analytics )?workflows"
             r"(?:, including scanning, validating, and reconciling downstream dashboard metrics against upstream log data)?")),
    (pattern(r"mission applications?|web applications?"),
     pattern(r"(?:design and )?implement UI components and back[- ]?end workflows "
             r"of (?:[\w-]+ ){1,5}software")),
    (pattern(r"IT engineer(?:ing)?"),
     pattern(r"you will work on meaningful projects and frequently ship code")),
    (pattern(r"(?:application |product )?security engineer(?:ing)?|application security"),
     pattern(r"build and improve security tools and automation|"
             r"build and test tooling that uses (?:frontier )?AI models")),
    (pattern(r"information security engineer(?:ing)?"),
     pattern(r"write scripts and automations \(Python, Go, or similar\) "
             r"that speed up triage, enrichment, or remediation")),
    (pattern(r"cybersecurity engineer(?:ing)?"),
     pattern(r"cybersecurity engineers are responsible for developing and using monitoring tools|"
             r"(?:building|developing) tools and automation to streamline, automate, and enhance workflows")),
    (pattern(r"analytics engineer(?:ing)?"),
     pattern(r"(?:you['’]ll )?build conversational analytics chatbots, automate data pipelines, "
             r"and create detection agents")),
    (pattern(r"product security engineer(?:ing)?"),
     pattern(r"build or improve automation that brings security checks into CI/CD pipelines "
             r"and developer workflows")),
    (pattern(r"data engineer(?:ing)?|quant performance engineer"),
     pattern(r"(?:you['’]ll |you will )?write code to (?:ingest|transform|process) and (?:transform|validate|monitor) data"
             r"(?: and to monitor its quality)?|develop ETL pipelines and algorithms in Python|"
             r"write (?:well-tested |production )?data pipeline code(?: and contribute to process improvements)?")),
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
# For these roles software development is one team or project option. Keep
# the qualifying introduction as well as the verbatim task, never just the task.
OPTIONS=(
    (pattern(r"windows engineer(?:ing)?"),r"your projects may vary in scope and content, they could include things like::?",
     pattern(r"developing and maintaining tools and applications related to Windows automation "
             r"and configuration management")),
    (pattern(r"trading desk operations engineer(?:ing)?"),r"on a given day, a \w+ might\b",
     pattern(r"write code, (?:often with AI tools, )?to automate an error-prone process")),
    (pattern(r"information technology (?:&|and) applications"),
     r"interns in this pipeline may be considered for opportunities across a range of teams, including:",
     pattern(r"enterprise data & AI: builds data pipelines, monitoring and production-ready dashboards"
             r"(?: on the company data platform using Airflow, Databricks and Streamlit)?")),
    (pattern(r"Linux engineer(?:ing)?"),r"that might mean:",
     pattern(r"building (?:the )?in-house tools and systems that make up our platform")),
    (pattern(r"Linux engineer(?:ing)?"),r"(?:this (?:might|could) mean|projects (?:might|could) include|"
             r"projects could involve|on any given day, we might be|you (?:may|might|could) (?:find yourself|be))\b",
     pattern(r"building robust automation to tackle a previously manual workflow")),
)
TITLE=re.compile("|".join(t.pattern for t,*_ in RULES+OPTIONS),re.I)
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
                         r"our (?:team|engineers)|preferred|ability|familiarity|marketing|"
                         r"past interns|optionally|previously|instead of|opportunity to|"
                         r"you may|you might|former interns|other (?:teams|jobs)|"
                         r"preferred qualifications|example projects?)\b",before,re.I):
                continue
            if re.match(r"\s*(?:(?:is not|isn['’]t|is optional|not required|only if|unless)\b|\?)",
                        text[match.end():match.end()+38],re.I):
                continue
            return match.group()
    return ""


def option(title,text):
    if not IRRELEVANT.search(title):
        for role,lead,action in OPTIONS:
            if not role.search(title):
                continue
            for intro in re.finditer(r"\b"+lead,text,re.I):
                start=intro.end()
                prefix=text[max(0,intro.start()-55):intro.start()].rsplit(".",1)[-1]
                if re.search(r"\b(?:not|never|example|ignore|other (?:jobs|teams))\b",prefix,re.I):
                    continue
                if m:=action.search(text,start,start+430):
                    between=text[start:m.start()]
                    if not re.search(r"\b(?:not|no|never|without|skills required|qualifications|"
                                     r"previously|instead of|other positions|other roles?)\b",between,re.I) and not re.match(
                            r"\s*(?:(?:is not|isn['’]t|not required|unless)\b|\?)",text[m.end():m.end()+38],re.I):
                        return intro.group(),m.group()
    return "",""
