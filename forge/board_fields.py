"""Public posting metadata kept separate from the free-text job description."""
import re

from . import compensation


INTERVALS={
    "lv":{"per-hour-wage":"hour","per-month-salary":"month","per-year-salary":"year"},
    "ash":{"1 HOUR":"hour","1 MONTH":"month","1 YEAR":"year"},
    "sr":{"HOURLY":"hour","MONTHLY":"month","YEARLY":"year"},
}
MODES={"remote":"remote","hybrid":"hybrid","on-site":"onsite","onsite":"onsite"}


def salary(provider,source,row,tier=""):
    if not isinstance(row,dict):
        return None
    if provider=="ash":
        if row.get("compensationType")!="Salary":
            return None
        keys=("currencyCode","minValue","maxValue")
    else:
        keys=("currency","min","max")
    currency,low,high=(row.get(k) for k in keys)
    period=row.get("period" if provider=="sr" else "interval")
    if currency!="USD" or not isinstance(period,str) or period not in INTERVALS[provider]:
        return None
    # Do not coerce strings, booleans, missing endpoints or malformed ranges.
    if any(type(n) not in (int,float) or not 0<n<10_000_000 for n in (low,high)) or high<low:
        return None
    left,right=str(low),str(high)
    if any(compensation.cents(n) is None for n in (left,right)):
        return None
    result=dict(source=source,unit=INTERVALS[provider][period],interval=period,
                currency=currency,low=left,high=right)
    if tier:
        result["tier"]=tier
    return result


def salaries(provider,raw):
    if provider=="sr":
        item=salary(provider,"compensation",raw.get("compensation"))
        return [item] if item else []
    if provider=="lv":
        item=salary(provider,"salaryRange",raw.get("salaryRange"))
        return [item] if item else []
    info=raw.get("compensation")
    if not isinstance(info,dict):
        return []
    tiers=info.get("compensationTiers") or []
    if not isinstance(tiers,list) or len(tiers)>20:
        return []
    result=[]
    has_salary_tier=False
    for tier in tiers:
        if not isinstance(tier,dict):
            continue
        rows=tier.get("components") or []
        name=tier.get("title") or ""
        if not isinstance(rows,list) or len(rows)>30:
            return []
        has_salary_tier|=any(isinstance(row,dict) and row.get("compensationType")=="Salary" for row in rows)
        if not isinstance(name,str) or len(name)>100 or re.search(r"[\x00-\x1f<>@]",name):
            continue
        for row in rows:
            item=salary(provider,"compensationTiers",row,name.strip())
            if item and item not in result:
                result.append(item)
    # Combining a cross-market summary with the tiers would count pay twice.
    if not has_salary_tier:
        rows=info.get("summaryComponents")
        if isinstance(rows,list):
            for row in rows[:30]:
                item=salary(provider,"summaryComponents",row)
                if item and item not in result:
                    result.append(item)
    return result if len(result)<=16 else []


def read(provider,raw):
    fields={"provider":provider}
    label=raw.get("workplaceType")
    if isinstance(label,str) and label.lower() in MODES:
        fields["workplace"]=label
    pay=salaries(provider,raw)
    if pay:
        fields["pay"]=pay
    return fields


def attach(job,post):
    """A marker distinguishes 'no fields supplied' from a pre-upgrade observation."""
    job.pop("fieldsChecked",None)
    job.pop("boardPay",None)
    fields=post.get("boardFields")
    if (job.get("changed") or not fields or
            not job["board"].startswith(("ash-","xash-","lv-","xlv-","sr-","xsr-"))):
        return
    job["fieldsChecked"]=True
    if fields.get("pay"):
        job["boardPay"]=fields["pay"]
    label=fields.get("workplace")
    if label:
        office=job.setdefault("workplace",{"evidence":[]})
        evidence=office["evidence"]
        evidence.append(dict(source="field",mode=MODES[label.lower()],quote=label))
        modes={e["mode"] for e in evidence}
        if modes in ({"hybrid","attendance"},{"onsite","attendance"}):
            modes.remove("attendance")
        office["mode"]=next(iter(modes)) if len(modes)==1 else "conflict"


def signature(job):
    office=sorted(e["mode"] for e in job.get("workplace",{}).get("evidence",[]) if e["source"]=="field")
    pay=sorted((row.get("tier",""),row["unit"],compensation.cents(row["low"]),compensation.cents(row["high"]))
               for row in job.get("boardPay",[]))
    headings=sorted((item["heading"],item["quote"]) for item in job.get("technical",[]) if item.get("headingSource")=="list")
    return office,pay,headings


def changed(old,new):
    return bool(old and old.get("fieldsChecked") and new.get("fieldsChecked") and signature(old)!=signature(new))
