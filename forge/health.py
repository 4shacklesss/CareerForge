"""Read-only diagnostics, protected pre-sync checkpoints and offline page verification."""
from contextlib import closing
from datetime import date
import hashlib
import json
from pathlib import Path
import sqlite3
from tempfile import NamedTemporaryFile
from time import monotonic

from . import catalog, directory, feeds, reader, records


class IntegrityError(RuntimeError):
    """The local state is unsafe to replace. Preserve the previous working page."""


def validate_database(db, *,allow_empty=False):
    """Check file consistency as well as invariants SQLite cannot infer from JSON."""
    result=db.execute("PRAGMA quick_check(1)").fetchone()
    if not result or result[0]!="ok":
        raise IntegrityError("SQLite 检查未通过。保留数据库和上一次页面。")
    if not allow_empty and not db.execute("SELECT 1 FROM listings LIMIT 1").fetchone():
        raise IntegrityError("岗位库缺少原有记录，未用公开样例覆盖。请先核对同步前副本。")
    try:
        sites=directory.registry(db)
        for board,pid,payload,first,last,missing in db.execute(
                "SELECT board,post,payload,first_seen,last_seen,missing_since FROM listings"):
            if (board not in sites or not feeds.check_id(sites[board][0],pid)
                    or type(payload) is not str or len(payload)>records.MAX_PAYLOAD):
                raise ValueError("inconsistent posting")
            try:
                records.posting(records.parse(payload),board,pid)
                records.stamp(first)
                records.stamp(last)
                records.stamp(missing,True)
            except ValueError as exc:
                raise IntegrityError("岗位字段、原文依据或日期损坏。保留原数据库和上一次页面，暂停写入。") from exc
        invalid=db.execute("""SELECT 1 FROM runs r LEFT JOIN checks c ON c.run=r.id
            GROUP BY r.id HAVING typeof(r.expected)<>'integer' OR r.expected<0
            OR count(c.board)>r.expected OR (r.finished IS NOT NULL AND count(c.board)<>r.expected)
            LIMIT 1""").fetchone()
        if invalid:
            raise ValueError("invalid batch count")
        orphan=db.execute("""SELECT 1 FROM checks c LEFT JOIN runs r ON c.run=r.id
                             WHERE r.id IS NULL LIMIT 1""").fetchone()
        if orphan:
            raise ValueError("unlinked board check")
        # SQLite's INTEGER affinity still permits text. The report reader needs
        # non-negative integers even for partial batches and failed requests.
        malformed=db.execute("""SELECT 1 FROM checks WHERE
            typeof(seen)<>'integer' OR seen<0 OR typeof(matches)<>'integer' OR matches<0
            OR typeof(duplicates)<>'integer' OR duplicates<0 LIMIT 1""").fetchone()
        if malformed:
            raise ValueError("invalid board counters")
        # Validate every retry, including days no longer shown in the summary
        # and passes superseded by a later manual run. An interrupted retry
        # can be resumed, but its parent must already have finished.
        detached=db.execute("""SELECT 1 FROM runs r LEFT JOIN runs a ON a.id=(
                SELECT max(prev.id) FROM runs prev
                WHERE prev.day=r.day AND prev.id<r.id AND prev.trigger<>'retry')
            WHERE r.trigger='retry' AND (a.id IS NULL OR a.finished IS NULL OR EXISTS (
                SELECT 1 FROM checks c LEFT JOIN checks original
                ON original.run=a.id AND original.board=c.board
                WHERE c.run=r.id AND original.run IS NULL)) LIMIT 1""").fetchone()
        if detached:
            raise ValueError("retry detached from original run")
        for table in ("events","observations"):
            missing=db.execute(f"""SELECT 1 FROM {table} e LEFT JOIN listings l
                ON e.board=l.board AND e.post=CAST(l.post AS TEXT) WHERE l.post IS NULL LIMIT 1""").fetchone()
            if missing:
                raise ValueError("unlinked job history")
        for row in db.execute("SELECT * FROM directory_checks"):
            directory.validate_row(row)
    except (ValueError,TypeError,AttributeError,KeyError,IndexError) as exc:
        raise IntegrityError("岗位编号、来源或批次记录不一致。保留原文件，暂停写入。") from exc
    return True


def readonly(path):
    return closing(sqlite3.connect(path.resolve().as_uri()+"?mode=ro",uri=True,timeout=4))


def require_original(local):
    """Do not silently replace lost history with the public starter."""
    path=local/"jobs.sqlite"
    if local.is_symlink() or path.is_symlink():
        raise IntegrityError("本地岗位库路径异常，未替换原有资料。")
    if not path.is_file() or path.stat().st_size==0:
        if ((local/"page.sha256").exists() or (local/"pending-report").exists() or
                any((local/"checkpoints").glob("*.sqlite"))):
            raise IntegrityError("已有历史的岗位库缺失或为空，未使用样例覆盖。请先运行本地检查。")


def checkpoint(db,local,day):
    """Once per local day, save a consistent SQLite copy before network writes.

    The caller holds the project-wide update lock. Keep older checkpoints private
    and intact. Never copy an active WAL database by reading the main file alone.
    """
    directory_path=local/"checkpoints"
    if directory_path.is_symlink():
        raise IntegrityError("检查点目录不能是链接。")
    directory_path.mkdir(exist_ok=True)
    target=directory_path/(day.isoformat()+".sqlite")
    if target.exists():
        if target.is_symlink() or not target.is_file():
            raise IntegrityError("检查点路径异常。")
        with readonly(target) as saved:
            validate_database(saved)
        return target
    start=monotonic()
    def bound(status,left,total):
        if monotonic()-start>15:
            raise TimeoutError("SQLite checkpoint timed out")
    with NamedTemporaryFile(dir=directory_path,suffix=".tmp",delete=False) as stream:
        temp=Path(stream.name)
    try:
        with closing(sqlite3.connect(temp)) as saved:
            db.backup(saved,pages=128,progress=bound,sleep=.1)
            validate_database(saved)
        if target.exists():
            raise FileExistsError("checkpoint already exists")
        temp.rename(target)
    finally:
        temp.unlink(missing_ok=True)
    return target


def checked_checkpoint(local):
    """Only recommend a database from which the current reader can build a snapshot."""
    folder=local/"checkpoints"
    if folder.is_symlink() or not folder.is_dir():
        return None
    for path in sorted(folder.glob("????-??-??.sqlite"),reverse=True):
        if not path.is_file() or path.is_symlink():
            continue
        try:
            date.fromisoformat(path.stem)
            with readonly(path) as db:
                db.execute("BEGIN")
                validate_database(db)
                return path,catalog.snapshot(db)
        except (ValueError,TypeError,AttributeError,KeyError,IndexError,OverflowError,
                OSError,sqlite3.Error,IntegrityError):
            continue
    return None


def latest_checkpoint(local):
    chosen=checked_checkpoint(local)
    return chosen[0] if chosen else None


def fingerprint(path):
    if path.is_symlink() or not path.is_file() or not 0<path.stat().st_size<=catalog.PAGE_LIMIT:
        return None
    with path.open("rb") as stream:
        return hashlib.file_digest(stream,"sha256").hexdigest()


def receipt(page):
    return page.parent/".local"/"page.sha256"


def remember_page(page):
    digest=fingerprint(page)
    if not digest:
        raise IntegrityError("生成的页面为空、过大或不可用。")
    target=receipt(page)
    with NamedTemporaryFile(dir=target.parent,suffix=".tmp",delete=False) as stream:
        temp=Path(stream.name)
    try:
        temp.write_text(digest+"\n",encoding="ascii",newline="\n")
        temp.replace(target)
    finally:
        temp.unlink(missing_ok=True)


def intact(page):
    target=receipt(page)
    try:
        if not target.is_file() or target.is_symlink() or target.stat().st_size>80:
            return False
        expected=target.read_text(encoding="ascii").strip()
        return bool(expected and expected==fingerprint(page))
    except (OSError,UnicodeError):
        return False


def matches_source(page,data):
    """Check the shipped code and current public data, not browser storage."""
    if not intact(page):
        return False
    try:
        doc=page.read_text(encoding="utf-8")
        body=doc.split('id="feed" type="application/json">',1)[1].split("</script>",1)[0]
        embedded=json.loads(body)
        if not isinstance(embedded,dict) or catalog.document(embedded)!=doc:
            return False
        # These optional diagnostics describe the last scan, not persistent job data.
        embedded.pop("watchInfo",None)
        embedded.get("discovery",{}).pop("warning",None)
        return embedded==data
    except (OSError,ValueError,IndexError,TypeError,AttributeError):
        return False


def diagnose(folder):
    """Read-only report, with counts instead of private filenames or watchlist content."""
    local=folder/".local"
    path=local/"jobs.sqlite"
    page=folder/"CareerForge.html"
    messages=[]
    code=0
    live_keys=None
    if not path.is_file() or path.is_symlink():
        messages.append("本地岗位库不存在或路径异常。首次使用请先离线构建。")
        code=2
    else:
        try:
            with readonly(path) as db:
                db.execute("BEGIN")
                validate_database(db)
                data=catalog.snapshot(db,not (folder/"Discovery.off").exists())
                live_keys={job["key"] for job in data["jobs"]}
                messages.append(f"岗位库正常，共 {len(data['jobs'])} 条记录。")
                if matches_source(page,data) and not (local/"pending-report").exists():
                    messages.append("页面内容与本机代码、岗位库一致。")
                else:
                    messages.append("页面缺失、过期或写入中断。可运行 python -m forge --repair-page 离线重建。")
                    code=1
                if data["reports"]:
                    last=data["reports"][0]
                    messages.append(f"最近批次 {last['day']}，成功 {last['success']}/{last['expected']}，"
                                    f"失败 {last['failed']}，数量异常 {len(last['drops'])}。")
                    if not last["end"] or last["failed"] or last["drops"]:
                        messages.append("有来源待核对，请在日报打开同步详情。")
                        code=max(code,1)
                    if last["retry"]["due"]:
                        messages.append("该批次最早补查时间 "+last["retry"]["due"])
        except IntegrityError as exc:
            messages.append(str(exc))
            code=2
        except (sqlite3.Error,OSError,ValueError,TypeError,AttributeError,KeyError,IndexError,OverflowError):
            messages.append("岗位库未通过检查或被占用。保留原文件，先退出其他写入进程再检查。")
            code=2
    if reader.bundle()=="null":
        messages.append("PDF 模块未通过校验，仍可粘贴文字。")
        code=max(code,1)
    try:
        directory.pool()
    except (OSError,TypeError,ValueError):
        messages.append("公开候选目录不可用，已有招聘板仍可检查。")
        code=max(code,1)
    saved=checked_checkpoint(local)
    if saved:
        file,snapshot=saved
        saved_keys={job["key"] for job in snapshot["jobs"]}
        messages.append(f"已只读验证同步前副本 .local/checkpoints/{file.name}，共 {len(saved_keys)} 条记录。")
        if live_keys is not None:
            messages.append(f"当前有 {len(live_keys-saved_keys)} 个岗位编号未包含在此副本中。"
                            "相同编号的内容和状态也可能有变化。")
    elif code==2:
        messages.append("未找到已验证的同步前副本。")
    return code,messages
