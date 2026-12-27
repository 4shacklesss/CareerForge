"""Capture application limits, advice and file instructions for this posting only."""
import re


# Only short, explicit statements. Keep a rolling period separate from a
# per-role rule and from a recommendation to concentrate on a few openings.
NUM=r"[1-9][0-9]?"
RULES={
    "limit":(
        r"(?:These limits apply to all roles: |Application Limit: )?"
        r"Candidates may submit (?:a maximum of|up to|no more than) (?P<count>"+NUM+r") applications "
        r"(?:during any rolling|within a|in any) (?P<span>[1-9][0-9]{0,2})[- ](?P<unit>day|month)s?(?: period)?\."
        r"(?: Within that time, they may apply to each role only once\.)?"),
    "reapply":(
        r"Candidates may not reapply to the same role while an application is active or "
        r"within [1-9]\d{0,2} days of receiving a rejection\."),
    "annual":r"You may submit one application per role each year\.",
    "season":(
        r"If you have already applied for this position during the current recruitment season "
        r"and were not selected, you may reapply when the next recruitment season begins in 20\d\d\."),
    "recommend":(
        r"We strongly encourage you to focus on applying to a single role that best matches your skills and interests\."
        r"(?: Though you may apply to multiple roles, [^.!?]{1,160}\.)?"),
    "multiple":(
        r"To be in consideration for multiple roles, you will need to apply to each one individually "
        r"[-–] please apply to the top "+NUM+r" roles you are interested in\."),
    "once":r"Please only apply once within the USA or Canada as multiple applications may delay our recruitment process\.",
    "sameRole":(r"The Chicago and New York job posts are the same job\. Please do not apply to both\."
                r"(?: Pick one and select your location preferences in the application\.)?"),
    "route":(r"Apply once for [A-Za-z, ()/-]{4,104}\. In your application, "
             r"select the discipline that interests you most [^.!?]{1,129}\."),
    "delay":(
        r"Please only apply to the internship role that best fits your interest / experience\. "
        r"Multiple applications may result in delayed review of your application\."),
    "pdf":r"An updated resume / CV [-–] please do so in PDF format\.",
    "transcript":(r"To be considered for an internship/co-op, please add your most up to date "
                  r"academic transcripts alongside your resume for further review\."),
    # Hiring until filled does not say when applications close or whether
    # a posting is still accepting them. Never manufacture a due date.
    "untilFilled":(r"We will be hiring interns on a rolling basis until all roles are filled\."
                   r"|Recruitment will be ongoing until teams find an ideal match\."),
}
RULES={kind:re.compile(r"\b(?:"+pattern+r")",re.I) for kind,pattern in RULES.items()}
NEGATED=re.compile(
    r"\b(?:not|no|no longer|old|prior|previous|formerly|unless|if|example|e\.g\.|"
    r"does not apply|not applicable|exception|hypothetical|expired)(?: policy| rule| limit)?[: ,]*$",re.I)
EXCEPTION=re.compile(r"^\s*(?:exceptions?\b|unless\b|however\b|except\b|this (?:does not|no longer) appl)",re.I)


def extract(text):
    out=[]
    for kind,pattern in RULES.items():
        for match in pattern.finditer(text):
            if (NEGATED.search(text[max(0,match.start()-48):match.start()]) or
                    EXCEPTION.search(text[match.end():match.end()+70])):
                continue
            item=dict(kind=kind,quote=match.group())
            if kind=="limit":
                item.update(count=int(match["count"]),span=int(match["span"]),unit=match["unit"].lower())
            if item not in out:
                out.append(item)
            if len(out)>=6:
                break
        if len(out)>=6:
            break
    # Do not publish a numerical recommendation when two limits disagree.
    if len({(item["count"],item["span"],item["unit"]) for item in out if item["kind"]=="limit"})>1:
        out=[dict(kind="conflict",quote=item["quote"]) if item["kind"]=="limit" else item for item in out]
    return out
