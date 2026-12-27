"""Trace past corrections without mutating the local catalog or the run log."""
from datetime import datetime
import json
import re


def proof(path):
    # A posting ID alone is insufficient. A fresh install may independently
    # observe the same posting in a later run. Only label the audited snapshot.
    out={}
    for batch in json.loads(path.read_text(encoding="utf8")):
        kind=batch["kind"]
        version=batch["version"]
        if (set(batch)!={"kind","version","records"} or kind not in ("review","replay")
                or not re.fullmatch(r"[0-9]+[.][0-9]+",version)):
            raise ValueError("invalid intake audit")
        for key,first in batch["records"]:
            if (not re.fullmatch(r"[a-z0-9_-]+:[a-zA-Z0-9_-]+",key)
                    or "T" not in first or datetime.fromisoformat(first).tzinfo is None or (key,first) in out):
                raise ValueError("invalid intake observation")
            out[key,first]={"kind":kind,"version":version}
    return out
