"""Verify configured public boards without changing any local job or application state."""
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from http.client import HTTPException
from urllib.error import HTTPError

from .feeds import SITES, ROOT, download, validate, api_url


def audit(key):
    provider,slug,company = SITES[key]
    result = dict(board=key, company=company, provider=provider, source=api_url(key),
                  checked=datetime.now(timezone.utc).isoformat(timespec="seconds"))
    try:
        data=download(key)
        rows=validate(data,provider)
        result["count"]=len(rows)
        result["display"]=(next(iter(rows.values())).get("company_name") or slug)[:90]
    except HTTPError as exc:
        result["error"]=f"HTTP {exc.code}"
    except (ValueError,OSError,HTTPException,AttributeError,KeyError,TypeError) as exc:
        result["error"]=type(exc).__name__
    time.sleep(0.4)
    return result


def main():
    keys=sys.argv[1:] or list(SITES)
    if not set(keys)<=SITES.keys():
        raise ValueError("unconfigured board")
    base=ROOT/".local"
    base.mkdir(exist_ok=True)
    path=base/"audit.jsonl"
    with ThreadPoolExecutor(3) as pool,path.open("a",encoding="utf-8") as out:
        futures=[pool.submit(audit,key) for key in keys]
        for f in as_completed(futures):
            row=f.result()
            print(json.dumps(row,ensure_ascii=False),file=out,flush=True)
            print(row["board"],row.get("error",row.get("count")),flush=True)


if __name__=="__main__":
    main()
