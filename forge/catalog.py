"""Public job snapshots. Only board identifiers and numeric job IDs form outbound URLs."""
import html
import json
import re
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.client import HTTPException
from pathlib import Path
from urllib.request import Request, build_opener, HTTPRedirectHandler

ROOT = Path(__file__).resolve().parents[1]
BOARDS = {
    "gofundme": "GoFundMe", "ziprecruiter": "ZipRecruiter",
    "authenticinsurance": "Authentic", "verkada": "Verkada",
    "c3ascend": "C3 AI", "scaleai": "Scale AI", "doordashusa": "DoorDash",
}
US = re.compile(r"\b(?:United States|USA|U\.S\.A|US|California|New York|Washington|Texas|"
                r"San Francisco|San Mateo|Seattle|Boston|Chicago|Los Angeles|Santa Monica|"
                r"Redwood City|San Jose|Denver|Austin|Sunnyvale|NYC)\b|,\s*(?:CA|NY|TX|WA|MA|CO|IL|GA|FL|PA|NJ|VA|NC|DC|AZ|OR)\b", re.I)
ROLE = re.compile(r"software|back[ -]?end|full[ -]?stack|SWE\b|AI engineer|machine learning|application engineer|platform engineer|product engineer", re.I)
LEVEL = re.compile(r"\b(?:interns?|internships?|new grad\w*|university grad\w*|college grad\w*|early career|entry[ -]level|engineer I|graduate 2027)\b", re.I)
SENIOR = re.compile(r"\b(?:principal|manager|senior|staff|director|lead|sr)\b", re.I)
SKILLS = ("Python", "Java", "Go", "React", "TypeScript", "JavaScript", "FastAPI",
          "Spring Boot", "PostgreSQL", "Postgres", "AWS", "Docker", "Kubernetes", "Redis", "Kafka", "C++")
TECH = {name: re.compile(r"(?<!\w)" + re.escape(name) + r"(?!\w)", 0 if name=="Go" else re.I) for name in SKILLS}


def connect(path):
    db = sqlite3.connect(path, timeout=8)
    db.execute("""CREATE TABLE IF NOT EXISTS listings (
        board TEXT NOT NULL, post INTEGER NOT NULL, payload TEXT NOT NULL,
        first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, missing_since TEXT,
        PRIMARY KEY(board, post))""")
    db.execute("""CREATE TABLE IF NOT EXISTS syncs(
        board TEXT PRIMARY KEY, checked TEXT NOT NULL, successful TEXT, error TEXT)""")
    return db


def seed(db, include_snapshot=False):
    """Install curated public postings once. Never resurrect a missing posting on build."""
    source = json.loads((ROOT / "data/openings.json").read_text(encoding="utf-8"))
    date = source["as_of"]
    with db:
        for j in source["jobs"]:
            assert j["board"] in BOARDS and type(j["id"]) is int
            j["reviewed"] = date
            db.execute("""INSERT INTO listings VALUES(?,?,?,?,?,NULL)
                ON CONFLICT(board,post) DO UPDATE SET payload=excluded.payload
                WHERE listings.last_seen <= excluded.last_seen AND listings.missing_since IS NULL""",
                       (j["board"], j["id"], json.dumps(j), date, date))
        if include_snapshot:
            initial = json.loads((ROOT/"data/public.json").read_text(encoding="utf-8"))
            for job in initial["jobs"]:
                board, pid = job["board"],job["id"]
                if board not in BOARDS or type(pid) is not int:
                    raise ValueError("invalid starter record")
                payload = {k:v for k,v in job.items() if k not in {"url","company","key","first","last","missing"}}
                db.execute("""INSERT INTO listings VALUES(?,?,?,?,?,?)
                    ON CONFLICT(board,post) DO UPDATE SET payload=excluded.payload,
                    last_seen=excluded.last_seen, missing_since=excluded.missing_since
                    WHERE listings.last_seen < excluded.last_seen AND listings.missing_since IS NULL""",
                    (board,pid,json.dumps(payload),job["first"],job["last"],job["missing"]))
            for board, s in initial["syncs"].items():
                db.execute("""INSERT INTO syncs VALUES(?,?,?,?)
                           ON CONFLICT(board) DO UPDATE SET checked=excluded.checked,
                           successful=excluded.successful,error=excluded.error
                           WHERE syncs.checked < excluded.checked""",
                           (board,s["checked"],s["success"],s["error"]))


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("redirect is not a public board response")


def fetch(board):
    if board not in BOARDS:
        raise ValueError("unknown employer")
    url = f"https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true"
    req = Request(url, headers={"Accept": "application/json", "User-Agent": "CareerForge/0.1 personal-job-reader"})
    with build_opener(NoRedirect).open(req, timeout=15) as response:
        body = response.read(24_000_001)
        if len(body) > 24_000_000:
            raise ValueError("board too large")
        return json.loads(body)


def clean(value):
    """Reduce an untrusted HTML field to text. Browser output always uses textContent."""
    return " ".join(html.unescape(re.sub("<[^>]*>", " ", html.unescape(value))).split())


def validate(data):
    """Reject empty, truncated or malformed listings before changing any status."""
    jobs = data.get("jobs") if isinstance(data, dict) else None
    if not isinstance(jobs, list) or not jobs or data.get("meta", {}).get("total") != len(jobs):
        raise ValueError("incomplete board")
    seen = {}
    for post in jobs:
        pid = post.get("id")
        if type(pid) is not int or not 0 < pid < 2**53 or not isinstance(post.get("title"), str) or not post["title"].strip():
            raise ValueError("bad job row")
        if pid in seen and seen[pid] != post:
            raise ValueError("conflicting job IDs")
        seen[pid] = post
    return seen


def extract(board, p, text):
    title = clean(p["title"])[:180]
    location = clean((p.get("location") or {}).get("name") or "")[:180]
    if not (US.search(location) and ROLE.search(title) and LEVEL.search(title)) or SENIOR.search(title):
        return None
    kind = "intern" if re.search(r"\bintern(?:ship)?s?\b",title,re.I) else "grad"
    skills = [name for name, pattern in TECH.items() if pattern.search(text)][:9]
    areas = [key for key, regex in [
        ("backend", r"\bback[ -]?end\b"), ("full", r"\bfull[ -]?stack\b"),
        ("ai", r"\b(?:AI|LLM|agentic)\b"), ("data",r"machine learning|big data"),
    ] if re.search(regex,title,re.I)]
    higher = re.search(r"\((?:Masters?|Ph\.?D\.?)\)",title,re.I) or re.search(
        r"open to Masters or PhD students entering their final year of study",text,re.I)
    hint = higher or re.search(r"\b(?:graduat\w*|enrolled|returning to school)\b(?:\s+\S+){1,11}",text,re.I)
    return dict(board=board,id=p["id"],title=title,location=location,kind=kind,
                areas=areas,skills=skills,window="unknown",
                reason="标题和地点符合初筛。技能来自描述中的关键词，具体要求待核对。",
                check="请确认招聘年份、毕业窗口、工作地点与经验要求。",
                quote=hint.group(0).strip() if hint else "", reviewed=None, higher=bool(higher))


def apply_board(db, board, data, now):
    """Update one employer atomically. Missing from the feed does not mean closed."""
    posts = validate(data)
    saved = {pid: json.loads(payload) for pid,payload in db.execute(
        "SELECT post,payload FROM listings WHERE board=?", (board,))}
    with db:
        for pid, p in posts.items():
            text = clean(p.get("content") or "")
            previous = saved.get(pid)
            if previous and previous.get("reviewed"):
                job = previous.copy()
                # A changed quote invalidates the corresponding recommendation.
                job["changed"] = (not text or any(clean(q).casefold() not in text.casefold()
                                    for q in [job.get(k) for k in ("quote","dateQuote","visaQuote","authQuote")] if q)
                                  or not clean(p["title"]).casefold().startswith(job["title"].casefold()))
                if job["changed"]:
                    job["sourceTitle"] = clean(p["title"])[:180]
                    job["sourceLocation"] = clean((p.get("location") or {}).get("name") or "")[:180]
                else:
                    job.pop("sourceTitle",None)
                    job.pop("sourceLocation",None)
                    job["location"] = clean((p.get("location") or {}).get("name") or "")[:180] or job["location"]
            else:
                job = extract(board,p,text)
                if job is None and previous:
                    job = dict(previous,changed=True,sourceTitle=clean(p["title"])[:180],
                               sourceLocation=clean((p.get("location") or {}).get("name") or "")[:180])
                if not job:
                    continue
            published = p.get("first_published")
            if isinstance(published,str) and re.match(r"^\d{4}-\d\d-\d\d",published):
                job["published"] = published[:10]
            db.execute("""INSERT INTO listings VALUES(?,?,?,?,?,NULL)
                ON CONFLICT(board,post) DO UPDATE SET payload=excluded.payload,
                last_seen=excluded.last_seen,missing_since=NULL""",
                       (board,pid,json.dumps(job),now,now))
        for pid in saved.keys()-posts.keys():
            db.execute("""UPDATE listings SET missing_since=COALESCE(missing_since,?)
                       WHERE board=? AND post=?""",(now,board,pid))
        db.execute("INSERT OR REPLACE INTO syncs VALUES(?,?,?,NULL)",(board,now,now))


def refresh(db, boards=BOARDS, loader=fetch, now=None):
    """Fetch in a small pool. Each board uses an independent single-writer commit."""
    now = now or datetime.now(timezone.utc).isoformat(timespec="seconds")
    errors = {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        tasks = {b:pool.submit(loader,b) for b in boards}
        for board,future in tasks.items():
            try:
                apply_board(db,board,future.result(),now)
            except (OSError,HTTPException,ValueError,TypeError,AttributeError,KeyError,RuntimeError) as exc:
                errors[board] = type(exc).__name__
                with db:
                    db.execute("""INSERT INTO syncs VALUES(?,?,NULL,?)
                        ON CONFLICT(board) DO UPDATE SET checked=excluded.checked,error=excluded.error""",
                               (board, now, errors[board]))
    return errors


def snapshot(db):
    """Only public data is shipped. Preferences and application history stay in the browser."""
    jobs = []
    for b,pid,payload,first,last,missing in db.execute("SELECT * FROM listings ORDER BY rowid"):
        record = json.loads(payload)
        record.update(key=f"{b}:{pid}",company=BOARDS[b],first=first,last=last,missing=missing,
                      url=f"https://job-boards.greenhouse.io/{b}/jobs/{pid}")
        if record.get("changed"):
            record.update(window="unknown",title=record.get("sourceTitle",record["title"]),
                          location=record.get("sourceLocation") or "地点待核对",skills=[],areas=[],
                          reason="原文或职位标题有变化，已暂停使用旧判断。",
                          check="请重新查看公司招聘页。",quote="",dateQuote="",visaQuote="",authQuote="",higher=False)
        jobs.append(record)
    syncs = {b:{"checked":t,"success":s,"error":e} for b,t,s,e in db.execute("SELECT * FROM syncs")}
    return dict(jobs=jobs,boards=BOARDS,syncs=syncs)


def render(data, target):
    """Build a self-contained page using an atomic replacement in the same directory."""
    def read(file):
        return (ROOT/"web"/file).read_text(encoding="utf-8")
    encoded = json.dumps(data,ensure_ascii=False,separators=(",",":")).replace("<",r"\u003c")
    doc = (read("template.html").replace("/*STYLE*/",read("style.css"))
           .replace("/*LOGIC*/",read("model.js")).replace("/*VIEW*/",read("app.js"))
           .replace("<!--CATALOG-->",encoded))
    tmp = target.with_suffix(".html.tmp")
    tmp.write_text(doc,encoding="utf-8")
    tmp.replace(target)
