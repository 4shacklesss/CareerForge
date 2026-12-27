"""Recognize US work locations in recruiting fields, never from an employer HQ in prose."""
import re


# Fifty states and the District of Columbia. Require a delimiter and an uppercase
# two-letter postal code, so ordinary words such as "or" and "in" are not states.
STATES=("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE "
        "NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC").split()
STATE=re.compile(r",\s*(?:"+"|".join(STATES)+r")(?=\s*(?:$|,|\(|\)|-|·|/|\d{5}\b))")
# Full state names are only evidence after a city and at the end of a
# location segment. Georgia alone can also be a country.
STATE_NAME=re.compile(
    r"^[A-Za-z][A-Za-z .’'-]{1,65},\s*(?:Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|"
    r"Delaware|Florida|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|"
    r"Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|"
    r"New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|"
    r"Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|"
    r"West Virginia|Wisconsin|Wyoming|District of Columbia)(?:\s*\((?:hybrid|onsite|remote)\))?$",re.I)
USA=re.compile(r"(?i:\bUnited States\b|\bUSA\b|(?<!\w)U\.S\.?(?:A\.?)?(?!\w))|\bUS\b")
PLACE=re.compile(r"\b(?:California|New York|Washington|Texas|San Francisco|San Mateo|Seattle|Boston|"
                 r"Chicago|Los Angeles|Santa Monica|Redwood City|San Jose|Denver|Austin|Sunnyvale|NYC)\b",re.I)
# ", CA" can mean Canada, a suffix shared by several Greenhouse boards.
CANADA=re.compile(r"\b(?:Canada|Canadian|Toronto|Montreal|Vancouver|Ottawa|Calgary|Waterloo|Quebec|"
                  r"Vancouver Island|Edmonton|Winnipeg|Halifax|Kitchener|Mississauga|Victoria|Ontario|"
                  r"British Columbia|Alberta)\b|,\s*(?:AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT)\b",re.I)
OTHER=re.compile(r"\b(?:United Kingdom|(?<!New )London|UK|Singapore|Australia|Western Australia|Portugal|"
                 r"New Zealand|(?<!New )Mexico|Costa Rica|Brazil|India|France|Germany|Spain)\b",re.I)
NEGATIVE=re.compile(r"\b(?:except|excluding|outside(?: of)?|not in|non[- ])\s*(?:the )?"
                    r"(?:U\.?S\.?(?:A\.?)?|United States)(?!\w)",re.I)
PLACEHOLDER=re.compile(r"(?:(?:in[- ]office|on[- ]?site|hybrid)|(?:blank,){2}multiple locations|"
                       r"multiple locations|various locations|tbd)?",re.I)
COUNTRY_END=re.compile(r",\s*(?:United States(?: of America)?|US|USA|U\.S\.(?:A\.)?)$",re.I)


def is_us(location):
    for part in re.split(r"\s*(?:[;|/]|\s+•\s+)\s*",location):
        if NEGATIVE.search(part):
            continue
        if USA.search(part):
            return True
        if re.fullmatch(r"(?:Remote|Hybrid|Virtual)\s*,\s*CA",part.strip(),re.I):
            continue
        if CANADA.search(part) and not re.fullmatch(
                r"(?:Vancouver,\s*WA|Victoria,\s*TX)(?:\s+-\s+(?:Remote|Hybrid))?",part):
            continue
        if OTHER.search(part):
            continue
        if STATE.search(part) or PLACE.search(part) or STATE_NAME.fullmatch(part.strip()):
            return True
    return False


def single_office(post,primary,title,clean):
    """Resolve a placeholder only if city, country and a second posting field agree.

    Mixed, missing or malformed offices are not reliable signals. Never use this
    fallback for an explicit foreign location or a bare remote location.
    """
    if not PLACEHOLDER.fullmatch(primary):
        return None
    offices=post.get("offices")
    if not isinstance(offices,list) or len(offices)!=1 or not isinstance(offices[0],dict):
        return None
    value=offices[0].get("location")
    if not isinstance(value,str) or not 4<len(value)<=180:
        return None
    office=clean(value)
    if not COUNTRY_END.search(office) or not is_us(office):
        return None
    city=office.partition(",")[0].strip()
    if len(city)<3 or not re.fullmatch(r"[A-Za-z][A-Za-z.' -]{1,46}[A-Za-z.]",city):
        return None
    # A company-wide office alone is insufficient. A city named in this
    # posting's title or its designated posting locations corroborates it.
    in_title=re.search(r"(?<!\w)"+re.escape(city)+r",\s*(?:"+"|".join(STATES)+r"|US|USA)(?!\w)",title)
    if in_title and is_us(in_title.group()):
        code=in_title.group().rsplit(",",1)[1].strip()
        if code in ("US","USA") or re.search(r",\s*"+code+r"\b",office):
            return dict(primary=primary,office=office,source="title",quote=in_title.group())
        return None
    if STATE.search(title) or CANADA.search(title) or OTHER.search(title):
        return None
    metadata=post.get("metadata")
    if isinstance(metadata,list):
        for field in metadata[:80]:
            if not isinstance(field,dict) or field.get("name")!="Job Posting Location":
                continue
            values=field.get("value")
            if isinstance(values,list) and len(values)==1 and isinstance(values[0],str):
                label=clean(values[0])
                if COUNTRY_END.sub("",label)==city and COUNTRY_END.search(label) and len(label)<=90:
                    return dict(primary=primary,office=office,source="metadata",quote=label)
    return None


def resolve(post,title,clean,text=""):
    name=(post.get("location") or {}).get("name") or ""
    primary=clean(name)[:180]
    proof=single_office(post,primary,title,clean)
    if proof:
        return proof["office"],proof
    # Keep the board location intact. A role-specific location in the JD
    # may name another city. Never infer it from a generic company bio.
    if post.get("srContract") and is_us(primary):
        match=re.search(r"(?:^|(?<=\. ))This internship role will be based out of our headquarters in "
                        r"(?P<office>[A-Z][a-z]+(?: [A-Z][a-z]+){0,2}, California)\.",text)
        if match and match["office"].split(",")[0].casefold()!=primary.split(",")[0].casefold():
            return primary,dict(primary=primary,office=match["office"],quote=match.group(),source="description")
    return primary,None
