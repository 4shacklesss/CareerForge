
"""Build, manually refresh, or keep a local daily schedule."""
import argparse
from contextlib import closing
import sqlite3

from . import health
from .catalog import ROOT, connect, seed, render, snapshot
from .daily import build, repair_page, watch


def main():
    cli=argparse.ArgumentParser(description="CareerForge local job discovery")
    mode=cli.add_mutually_exclusive_group()
    mode.add_argument("--pristine",action="store_true",help="rebuild only the original reviewed fixtures")
    mode.add_argument("--refresh",action="store_true",help="fetch all configured public boards now")
    mode.add_argument("--daily",action="store_true",help="run if today's scheduled scan is due")
    mode.add_argument("--watch",action="store_true",help="keep the daily scheduler running")
    mode.add_argument("--doctor",action="store_true",help="read-only local database, page and reader checks")
    mode.add_argument("--repair-page",action="store_true",help="regenerate a stale page offline from verified local data")
    cli.add_argument("--hour",type=int,default=8,choices=range(24),metavar="0-23")
    args=cli.parse_args()
    try:
        if args.doctor:
            code,messages=health.diagnose(ROOT)
            for message in messages:
                print(message)
            return code
        if args.repair_page:
            repair_page(ROOT)
            return 0
        if args.pristine:
            with closing(connect(":memory:")) as db:
                seed(db)
                render(snapshot(db),ROOT/"CareerForge.html")
            return 0
        if args.watch:
            watch(ROOT,args.hour)
            return 0
        action="daily" if args.daily else "manual" if args.refresh else "offline"
        return build(ROOT,action,args.hour,progress=lambda key,err: print(key,err or "OK",flush=True))
    except BlockingIOError:
        print("An update or daily scheduler is already running.")
        return 2
    except health.IntegrityError as exc:
        print(str(exc))
        return 2
    except (sqlite3.DatabaseError,OSError) as exc:
        print(f"Local storage error ({type(exc).__name__}). Run python -m forge --doctor before retrying.")
        return 2
    except KeyboardInterrupt:
        print("Stopped. Completed company checks have been saved.")
        return 130


if __name__=="__main__":
    raise SystemExit(main())
