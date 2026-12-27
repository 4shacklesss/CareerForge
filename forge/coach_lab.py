"""Closed experiments. The request selects a fixture, never a program or a path."""
from contextlib import closing
import sqlite3


def batch(mode):
    """Run an actual SQLite transaction with the same three expected IDs."""
    if mode not in ("short","guard","duplicate","complete"):
        raise ValueError("unknown batch")
    rows={"short":[1,2],"guard":[1,2],"duplicate":[1,2,2],"complete":[1,2,3]}[mode]
    with closing(sqlite3.connect(":memory:")) as db:
        db.execute("CREATE TABLE items(id INTEGER PRIMARY KEY)")
        error="none"
        written=0
        try:
            with db:
                for key in rows:
                    db.execute("INSERT INTO items(id) VALUES (?)",(key,))
                    written+=1
                if mode=="guard" and len(rows)!=3:
                    raise ValueError("expected three rows")
        except sqlite3.IntegrityError:
            error="constraint"
        except ValueError:
            error="incomplete"
        actual=[i for i, in db.execute("SELECT id FROM items ORDER BY id")]
        return dict(written=written,error=error,ids=actual)


def cache(mode):
    """One loader, a mutable upstream value, and an optional invalidation."""
    if mode not in ("reuse","invalidate","version"):
        raise ValueError("unknown cache fixture")
    memo={}
    loads=0
    source="blue"

    def read(key):
        nonlocal loads
        if key not in memo:
            loads+=1
            memo[key]=source
        return memo[key]

    before=read("7")
    source="green"
    if mode=="invalidate":
        del memo["7"]
    after=read("7-v2" if mode=="version" else "7")
    return dict(before=before,after=after,loads=loads)
