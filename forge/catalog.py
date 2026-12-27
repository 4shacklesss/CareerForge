"""Filter and reconcile public listings. No personal state is read by the synchronizer."""
import html
import json
import re
import sqlite3
from contextlib import nullcontext
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from functools import partial
from http.client import HTTPException
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError

from . import (__version__, board_fields, changes, closing, conditions, directory, education, eligibility, reader,
               duties, experience, intake, lab, levels, records, technical, tracks, watchlist, worksites)
from .feeds import SITES, EMPLOYERS, PLATFORMS, fetch, validate, job_url, publication_day

ROOT = Path(__file__).resolve().parents[1]


def page_path(folder):
    """Older file:// profiles can be scoped to the entire path, including the filename."""
    legacy=folder/"CareerForge.html"
    current=folder/"jobSeeker.html"
    if (folder/".local"/"legacy-page").is_file():
        return legacy
    if not legacy.exists() and not legacy.is_symlink():
        return current
    if not current.exists() and not current.is_symlink():
        return legacy
    # A release archive may put both names beside an old database. Only
    # prefer the legacy copy if it matches this installation's last receipt.
    from .health import intact
    if intact(legacy) and not intact(current):
        return legacy
    return current


PAGE_LIMIT = 64*1024*1024
# Legacy seven-board fixture. Keys are stable across upgrades.
BOARDS = {
    "gofundme": "GoFundMe", "ziprecruiter": "ZipRecruiter",
    "authenticinsurance": "Authentic", "verkada": "Verkada",
    "c3ascend": "C3 AI", "scaleai": "Scale AI", "doordashusa": "DoorDash",
}
CORE_ROLE = re.compile(r"software|back[ -]?end|full[ -]?stack|\bSWE\b|AI engineer|machine learning|application engineer|platform engineer|product engineer", re.I)
DEPLOYED = re.compile(r"\bforward[ -]deployed (?:AI )?engineer(?:ing)?\b", re.I)
# Exact specialties found in screening reviews. Avoid matching unrelated
# "program" events or a device name in a non-engineering job.
SPECIALTY = re.compile(r"\b(?:AI Programmer|(?:iOS|Android) (?:Software )?Engineer(?:ing)?|"
                       r"Python (?:Developer|Engineer)|AI Applications? Engineer(?:ing)?|SDE|"
                       r"front[- ]?end (?:web )?(?:developer|engineer(?:ing)?)|web application developer)\b", re.I)
ROLE = re.compile("|".join(rule.pattern for rule in (CORE_ROLE, DEPLOYED, SPECIALTY)), re.I)
BUILD_SOFTWARE = re.compile(r"\b(?:software (?:engineering|development)|"
                            r"(?:(?:build|develop|implement)(?:ing)?|writ(?:e|ing)|ship(?:ping)?) (?:\w+ ){0,3}"
                            r"(?:software|code|APIs?|applications?))\b", re.I)
LEVEL = levels.LEVEL
SENIOR = re.compile(r"\b(?:principal|manager|senior|staff|director|lead|sr)\b", re.I)
NON_DEVELOPER = re.compile(r"\b(?:(?:semiconductor|manufacturing|hardware|electrical|field) applications? engineer|"
                           r"software (?:sales|recruiter|account executive|support engineer)|"
                           r"manufacturing process engineer)\b",re.I)


def restriction(title,location,degree=None):
    if not worksites.is_us(location):
        return "美国地点待核"
    if re.search(r"\bhigh school\b",title,re.I):
        return "高中生项目"
    if (degree or {}).get("status")!="conflict" and education.title_kind(title)=="track":
        return "研究生岗位"
    if re.search(r"\bgrad(?:uation)? year:\s*(?:spring|summer|fall|winter)?\s*2028\b",title,re.I):
        return "限 2028 届"
    if re.search(r"\banalyst\b",title,re.I) and not re.search(r"\bengineer\b",title,re.I):
        return "非工程岗"
    return ""


def connect(path):
    db = sqlite3.connect(path, timeout=8)
    db.execute("""CREATE TABLE IF NOT EXISTS listings (
        board TEXT NOT NULL, post INTEGER NOT NULL, payload TEXT NOT NULL,
        first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, missing_since TEXT,
        PRIMARY KEY(board, post))""")
    db.execute("""CREATE TABLE IF NOT EXISTS syncs(
        board TEXT PRIMARY KEY, checked TEXT NOT NULL, successful TEXT, error TEXT)""")
    changes.install(db)
    watchlist.install(db)
    directory.install(db)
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


def clean(value):
    """Reduce an untrusted HTML field to text. Browser output always uses textContent."""
    return " ".join(html.unescape(re.sub("<[^>]*>", " ", html.unescape(value))).split())


def extract(board, p, text):
    smart_board=board.startswith(("sr-","xsr-"))
    if smart_board and (p.get("summaryOnly") or not p.get("srLevel") or not p.get("srContract") or not text):
        return None
    title = clean(p["title"])[:180]
    location,location_proof=worksites.resolve(p,title,clean,text)
    if not worksites.is_us(location) or SENIOR.search(title) or NON_DEVELOPER.search(title):
        return None
    role_quote=role_option=""
    if not ROLE.search(title):
        role_quote=duties.evidence(title,text)
        if not role_quote:
            role_option,role_quote=duties.option(title,text)
        if not role_quote:
            return None
    kind,level_proof=levels.resolve(title,p,text,smart=smart_board)
    if not kind:
        return None
    if DEPLOYED.search(title) and not re.search(r"\bsoftware\b",title,re.I):
        activity=BUILD_SOFTWARE.search(text)
        if not activity:
            return None
        start=max(text.rfind(". ",0,activity.start())+2 if ". " in text[:activity.start()] else 0,
                  activity.start()-80)
        end=text.find(". ",activity.end())
        role_quote=text[start:min(end+1 if end>=0 else len(text),activity.end()+100)].strip()
    areas = tracks.titles(title)
    degree=education.classify(title,text)
    higher=bool(degree and degree["status"]=="advanced")
    # Preserve alternatives and preference labels. Starting at "graduate" can
    # accidentally omit "undergraduate or" and reverse the apparent meaning.
    hint=eligibility.EDUCATION.search(text)
    job=dict(board=board,id=p["id"],title=title,location=location,kind=kind,
                areas=areas,skills=[],window="unknown",
                reason="标题和地点符合初筛。技能来自描述中的关键词，具体要求待核对。",
                check="请确认招聘年份、毕业窗口、工作地点与经验要求。",
                quote=hint.group(0).strip() if hint else "", reviewed=None, higher=higher)
    if degree:
        job["degree"]=degree
    facts=eligibility.extract(text)
    job.update(facts)
    if location_proof:
        job["locationEvidence"]=location_proof
    if level_proof:
        job["levelEvidence"]=level_proof
        job["reason"]=("招聘板注明了岗位类型，请另行核对毕业时间与任职条件。"
                       if level_proof["source"]=="metadata" else
                       "岗位正文包含初级招聘线索。请核对经验要求、毕业时间和实际工作内容。")
    if role_quote:
        job["roleQuote"]=role_quote
    if role_option:
        job["roleOption"]=role_option
    if facts.get("dateQuote") and not higher:
        job["quote"]=""
        job["reason"]="已从岗位描述中提取毕业条件，请对照原文确认学期和时间范围。"
    if facts.get("dateConflict"):
        job["quote"]=""
        job["check"]="原文包含多种毕业时间要求，暂不判断，请核对适用条件。"
    if kind=="experience":
        if higher or facts.get("dateConflict") or facts.get("ruleLimit") or restriction(title,location,degree):
            return None
        job["reason"]="招聘方写明了从一年起算的经验条件。请核对年限、经验类型和实习能否计入。"
        job["check"]="此岗位单列在经验拓展中，仍需核对学历、可入职时间和工作许可。"
    if level_proof and level_proof["field"]==levels.SR_CONTRACT and level_proof["quote"]=="permanent":
        job["reason"]="职位标题写实习，招聘板合同字段写长期职位。请向招聘方核对用工类型、起止时间和学籍要求。"
    technical.enrich(job,p,text)
    tracks.enrich(job,p,text)
    conditions.enrich(job,text)
    board_fields.attach(job,p)
    closing.enrich(job,p,text)
    return job


def is_target(board, post):
    """Use the same public screening rules to decide which trial boards to keep."""
    if not (ROLE.search(post["title"]) or duties.TITLE.search(post["title"])):
        return False
    job=extract(board,post,clean(post.get("content") or ""))
    return bool(job and job["kind"]!="experience" and not (job["higher"] or job.get("ruleLimit") or
                             restriction(job["title"],job["location"],job.get("degree"))))


def apply_board(db, board, data, now, run=None, sites=SITES, *, outer_transaction=False):
    """Update one employer atomically. Missing from the feed does not mean closed."""
    posts = validate(data,sites[board][0])
    baseline = not db.execute("SELECT 1 FROM syncs WHERE board=? AND successful IS NOT NULL",(board,)).fetchone()
    rows = db.execute("""SELECT l.post,l.payload,l.missing_since,o.digest FROM listings l
                         LEFT JOIN observations o ON l.board=o.board AND CAST(l.post AS TEXT)=o.post
                         WHERE l.board=?""",(board,)).fetchall()
    saved={pid:records.parse(payload) for pid,payload,_,_ in rows}
    missing={pid:since for pid,_,since,_ in rows}
    hashes={pid:d for pid,_,_,d in rows}
    retained={}
    if outer_transaction and not db.in_transaction:
        raise ValueError("missing enclosing transaction")
    with nullcontext() if outer_transaction else db:
        for pid, p in posts.items():
            previous = saved.get(pid)
            # Discard irrelevant titles before decoding large HTML descriptions.
            if not previous and not (ROLE.search(p["title"]) or duties.TITLE.search(p["title"])):
                continue
            text = clean(p.get("content") or "")
            if previous and previous.get("reviewed"):
                job = previous.copy()
                job.pop("indexed",None)
                # A changed quote invalidates the corresponding recommendation.
                job["changed"] = (not text or any(clean(q).casefold() not in text.casefold()
                                    for q in [job.get(k) for k in ("quote","dateQuote","visaQuote","authQuote")] if q)
                                  or not clean(p["title"]).casefold().startswith(job["title"].casefold()))
                if job.get("visaQuote") and (eligibility.NO_SPONSOR.search(text) or eligibility.CAUTION.search(text)):
                    job["changed"]=True
                job.pop("levelEvidence",None)
                if levels.employment(p):
                    kind,proof=levels.resolve(clean(p["title"])[:180],p)
                    if kind!=job["kind"]:
                        job["changed"]=True
                    elif proof:
                        job["levelEvidence"]=proof
                if job["changed"]:
                    job["sourceTitle"] = clean(p["title"])[:180]
                    job["sourceLocation"] = clean((p.get("location") or {}).get("name") or "")[:180]
                else:
                    job.pop("sourceTitle",None)
                    job.pop("sourceLocation",None)
                    place,proof=worksites.resolve(p,job["title"],clean)
                    job.pop("locationEvidence",None)
                    job["location"]=place or "地点待核对"
                    if proof:
                        job["locationEvidence"]=proof
                education.enrich(job,text)
                technical.enrich(job,p,text)
                tracks.enrich(job,p,text)
                conditions.enrich(job,text)
                board_fields.attach(job,p)
                closing.enrich(job,p,text)
            else:
                job = extract(board,p,text)
                if job is None and previous:
                    job = dict(previous,changed=True,sourceTitle=clean(p["title"])[:180],
                               sourceLocation=clean((p.get("location") or {}).get("name") or "")[:180])
                if not job:
                    continue
            retained[pid]=job
            if job.get("changed"):
                # Old provider fields and the evidence derived from them must
                # be invalidated together, even when extraction no longer matches.
                for field in ("areaEvidence","technical","locationEvidence","levelEvidence","roleQuote","roleOption","poolQuote","deadline",
                              "degree","boardPay","fieldsChecked",*conditions.FIELDS):
                    job.pop(field,None)
            # Keep legacy content digests stable while tracking structured
            # fields that can change independently of the location label.
            extra_changed=bool(previous and (board_fields.changed(previous,job) or
                (previous.get("levelEvidence") and previous["levelEvidence"]!=job.get("levelEvidence")) or
                previous["kind"]!=job["kind"] or previous.get("changed",False)!=job.get("changed",False) or
                any(previous.get(k)!=job.get(k) for k in ("locationEvidence","deadline"))))
            published=publication_day(p,sites[board][0])
            job.pop("published",None)
            if published:
                job["published"]=published
                if previous and previous.get("published") and previous["published"]!=published:
                    extra_changed=True
            payload=records.stored(job,board,pid)
            changes.observe(db,board,pid,now,previous,hashes.get(pid),changes.digest(p,text),
                            missing.get(pid),baseline,extra_changed=extra_changed)
            if job==previous:
                db.execute("UPDATE listings SET last_seen=?,missing_since=NULL WHERE board=? AND post=?",
                           (now,board,pid))
            else:
                db.execute("""INSERT INTO listings VALUES(?,?,?,?,?,NULL)
                    ON CONFLICT(board,post) DO UPDATE SET payload=excluded.payload,
                    last_seen=excluded.last_seen,missing_since=NULL""",
                           (board,pid,payload,now,now))
        if changes.check(db,run,board,len(posts),len(retained),len(data["jobs"])-len(posts)):
            for pid in saved.keys()-posts.keys():
                changes.absent(db,board,pid,now,missing[pid])
        db.execute("INSERT OR REPLACE INTO syncs VALUES(?,?,?,NULL)",(board,now,now))
    # Expose the same validated response to an optional one-off local review.
    # Callers do not need a second network request or a cache of entire feeds.
    return posts,retained


def refresh(db, boards=EMPLOYERS, loader=None, now=None, trigger="manual", progress=None,
            prefetched=None, *, started_at=None, review=None):
    """Commit per board, never hold a database lock while waiting for the network."""
    boards = list(dict.fromkeys(boards))
    sites=directory.registry(db)
    private=set(watchlist.status(db)) if review is not None else set()
    if loader is None:
        loader=partial(fetch,sites=sites)
    def load(board):
        return prefetched[board] if prefetched and board in prefetched else loader(board)
    if not boards or not set(boards).issubset(sites):
        raise ValueError("empty or unknown employer")
    # A directory probe can cross midnight. Keep this scan on the day that
    # accepted it, but use the real completion time for recovery deadlines.
    start = now or started_at or clock()
    errors = {}
    with db:
        # Only reuse a successful commit from an interrupted daily run of this local day.
        # A manual refresh or a later, conflicting observation invalidates the checkpoint.
        prior=db.execute("""SELECT id,expected,finished,trigger,day FROM runs
                            ORDER BY id DESC LIMIT 1""").fetchone()
        run=db.execute("INSERT INTO runs(day,started,expected,trigger) VALUES(?,?,?,?)",
                       (changes.local_day(start),start,len(boards),trigger)).lastrowid
        if (trigger=="daily" and prior and prior[2] is None and prior[3]=="daily"
                and prior[1]==len(boards) and prior[4]==changes.local_day(start)):
            saved=db.execute("""SELECT c.board,c.seen,c.matches,c.duplicates FROM checks c
                JOIN syncs s ON c.board=s.board WHERE c.run=? AND c.error IS NULL
                AND s.error IS NULL AND s.successful IS NOT NULL""",(prior[0],)).fetchall()
            done=set()
            for board,count,matches,duplicates in saved:
                if board in boards:
                    changes.check(db,run,board,count,matches,duplicates)
                    done.add(board)
            boards=[board for board in boards if board not in done]
    # Keep at most four complete employer feeds in memory, even on a slow disk.
    with ThreadPoolExecutor(max_workers=4) as pool:
        pending = {}
        queue=iter(boards)
        def submit():
            key=next(queue,None)
            if key is not None:
                pending[pool.submit(load,key)]=key
        for _ in range(4):
            submit()
        while pending:
            future=next(as_completed(pending))
            board=pending.pop(future)
            batch=None
            try:
                batch=apply_board(db,board,future.result(),start,run=run,sites=sites)
            except (OSError,HTTPException,ValueError,TypeError,AttributeError,KeyError,RuntimeError) as exc:
                error=f"HTTP {exc.code}" if isinstance(exc,HTTPError) else type(exc).__name__
                errors[board]=error
                with db:
                    db.execute("""INSERT INTO syncs VALUES(?,?,NULL,?)
                        ON CONFLICT(board) DO UPDATE SET checked=excluded.checked,error=excluded.error""",
                               (board,start,error))
                    changes.check(db,run,board,error=error)
            if review is not None and board not in private:
                review(board,sites[board],batch)
            del batch
            if progress:
                progress(board,errors.get(board))
            submit()
    with db:
        db.execute("UPDATE runs SET finished=? WHERE id=?",(now or clock(),run))
    return errors


def clock():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def snapshot(db, directory_enabled=True):
    """Only public data is shipped. Preferences and application history stay in the browser."""
    jobs = []
    sites=directory.registry(db)
    custom=watchlist.status(db)
    discovery=directory.summary(db,directory_enabled)
    automatic=set(discovery["tracked"])-custom.keys()
    withdrawn={(b,p):t for b,p,t in db.execute("SELECT board,post,withdrawn FROM observations WHERE withdrawn IS NOT NULL")}
    audited=intake.proof(ROOT/"docs/intake-audit.json")
    for b,pid,payload,first,last,missing in db.execute("SELECT * FROM listings ORDER BY rowid"):
        record = json.loads(payload)
        record.pop("fieldsChecked",None)
        record.update(key=f"{b}:{pid}",company=sites[b][2],first=first,last=last,missing=missing,
                      source=PLATFORMS[sites[b][0]],url=job_url(b,pid,sites),withdrawn=withdrawn.get((b,str(pid))))
        if (record["key"],first) in audited:
            record["intakeProof"]=audited[record["key"],first]
        if record.get("changed"):
            for field in ("ruleLimit","experienceQuote","roleQuote","roleOption","poolQuote","noSponsorQuote","visaCaution",
                          "visaConflict","dateConflict","technical","areaEvidence","locationEvidence","levelEvidence","deadline","degree","boardPay",*conditions.FIELDS):
                record.pop(field,None)
            record.update(window="unknown",title=record.get("sourceTitle",record["title"]),
                          location=record.get("sourceLocation") or "地点待核对",skills=[],areas=[],
                          reason="原文或职位标题有变化，已暂停使用旧判断。",
                          check="请重新查看公司招聘页。",quote="",dateQuote="",visaQuote="",authQuote="",higher=False)
        degree=record.get("degree")
        if degree and degree["status"] in ("advanced","conflict"):
            record["higher"]=degree["status"]=="advanced"
        record["limit"]=restriction(record["title"],record["location"],degree) or record.get("ruleLimit","")
        if record["kind"]=="experience" and not record["limit"]:
            field=record.get("levelEvidence",{}).get("field")
            record["limit"]=experience.LIMITS.get(field,"经验条件待重新核对")
        if b in automatic:
            record["discovered"]=True
        if custom.get(b) is False or (b in automatic and not directory_enabled):
            record["paused"]=True
            record["limit"]="该来源已暂停"
        jobs.append(record)
    # REPLACE can move an unchanged board to the end of the table. A restored
    # public catalog and an in-place refresh must still render identical bytes.
    syncs = {b:{"checked":t,"success":s,"error":e} for b,t,s,e in db.execute("SELECT * FROM syncs ORDER BY board")}
    changes.related(jobs)
    audits=json.loads((ROOT/"docs/source-audit.json").read_text(encoding="utf8"))
    verified={v["board"]:dict(checked=v["checked"],count=v["count"]) for v in audits
              if v["board"] in EMPLOYERS and "error" not in v}
    reports=changes.reports(db)
    if reports:
        plan=reports[0]["retry"]
        plan["pending"]=[key for key in plan["pending"] if custom.get(key) is not False
                         and (directory_enabled or key not in automatic)]
        if not plan["pending"]:
            plan["due"]=None
    return dict(jobs=jobs,boards={k:s[2] for k,s in sites.items()},custom=custom,discovery=discovery,
                syncs=syncs,reports=reports,verified=verified,
                platforms={key:PLATFORMS[site[0]] for key,site in sites.items()})


def document(data):
    """Render a deterministic document for both publication and diagnostics."""
    def read(file):
        text=(ROOT/"web"/file).read_text(encoding="utf-8")
        if not text.strip():
            raise ValueError("empty page source")
        return text
    def insert(file,key,value):
        text=read(file)
        if text.count(key)!=1:
            raise ValueError("incomplete page component")
        return text.replace(key,value)
    encoded = json.dumps(data,ensure_ascii=False,separators=(",",":"),allow_nan=False).replace("<",r"\u003c")
    vocabulary=json.dumps(technical.TECHNOLOGIES,separators=(",",":")).replace("<",r"\u003c")
    template=read("template.html")
    parts={
        "<!--VERSION-->":__version__, "<!--CATALOG-->":encoded,
        "/*STYLE*/":read("style.css"), "/*MATCH*/":insert("match.js","/*VOCAB*/{}",vocabulary),
        "/*LOGIC*/":read("model.js"), "/*PROFILE*/":read("profile.js"),
        "/*PREPARATION*/":read("preparation.js"),
        "/*READER*/":insert("reader.js","/*PDFJS*/null",reader.bundle()),
        "/*REVIEW*/":read("review.js"), "/*EDITOR*/":read("editor.js"),
        "/*BACKUP*/":read("backup.js"), "/*COMPARE*/":read("compare.js"), "/*VIEW*/":read("app.js"),
        "/*SHORT_STYLE*/":read("shortlist.css"),"/*SHORT_CORE*/":read("shortlist.js"),
        "/*SHORT_PANEL*/":read("shortlist_panel.js"),
        "/*HANDOFF*/":read("handoff.js"),"/*HANDOFF_PANEL*/":read("handoff_panel.js"),
        "/*DIVE_STYLE*/":read("dive.css"),"/*DIVE_CORE*/":read("dive.js"),
        "/*INTERVIEW*/":read("interview.js"),
        "/*SYNC_PANEL*/":read("sync_panel.js"),
        "/*DIVE_PANEL*/":insert("dive_panel.js","/*CASES*/{}",lab.bundle())
    }
    if (any(template.count(key)!=1 for key in parts) or not template.rstrip().endswith("</html>") or
            '<script id="feed" type="application/json"><!--CATALOG--></script>' not in template):
        raise ValueError("incomplete page template")
    # Replace markers only in the template, never inside a quotation or a module.
    return re.sub("|".join(map(re.escape,parts)),lambda hit:parts[hit.group()],template)


def render(data, target):
    """Publish in one replace step. Keep the old page if a write is interrupted."""
    if target.is_symlink():
        raise OSError("refusing to replace a linked page")
    body=document(data).encode("utf-8")
    if not 0<len(body)<=PAGE_LIMIT:
        raise ValueError("unexpected page size")
    with NamedTemporaryFile(dir=target.parent,suffix=".html.tmp",delete=False) as stream:
        tmp=Path(stream.name)
    try:
        if tmp.write_bytes(body)!=len(body) or tmp.read_bytes()!=body:
            raise OSError("page write verification failed")
        tmp.replace(target)
    finally:
        tmp.unlink(missing_ok=True)
