
"""Build, manually refresh, or keep a local daily schedule."""
import argparse
from contextlib import closing
import os
import sqlite3

from . import health
from .catalog import ROOT, connect, seed, render, snapshot, page_path
from .daily import build, check_public, repair_page, watch


def open_page():
    """Only called after a successful publication or a verified repair."""
    page=page_path(ROOT)
    if page.is_symlink() or not page.is_file():
        raise health.IntegrityError("工作台没有生成，请运行 Check.cmd。")
    try:
        if os.name=="nt":
            os.startfile(str(page))
        else:
            import webbrowser
            if not webbrowser.open(page.resolve().as_uri()):
                raise OSError("no browser")
    except OSError:
        print(f"Browser unavailable. Open {page.name} manually.",flush=True)


def main():
    cli=argparse.ArgumentParser(description="jobSeeker local job discovery")
    mode=cli.add_mutually_exclusive_group()
    mode.add_argument("--offline",action="store_true",help="build from local data without network access (default)")
    mode.add_argument("--pristine",action="store_true",help="rebuild only the original reviewed fixtures")
    mode.add_argument("--refresh",action="store_true",help="fetch all configured public boards now")
    mode.add_argument("--explore",action="store_true",help="try a limited batch of additional public boards only")
    mode.add_argument("--startup",action="store_true",help="catch up if due, otherwise rebuild offline")
    mode.add_argument("--daily",action="store_true",help="run if today's scheduled scan is due")
    mode.add_argument("--watch",action="store_true",help="keep the daily scheduler running")
    mode.add_argument("--doctor",action="store_true",help="read-only local database, page and reader checks")
    mode.add_argument("--check-public",action="store_true",help="verify the bundled public snapshot entirely in memory")
    mode.add_argument("--repair-page",action="store_true",help="regenerate a stale page offline from verified local data")
    cli.add_argument("--hour",type=int,default=8,choices=range(24),metavar="0-23")
    cli.add_argument("--open-page",action="store_true",help="open the completed offline, startup, refresh, discovery or repair page")
    cli.add_argument("--review-screening",action="store_true",
                     help="review the same public responses during a single --daily or --refresh run")
    args=cli.parse_args()
    if args.open_page and not (args.offline or args.startup or args.refresh or args.repair_page or args.explore):
        cli.error("--open-page requires --offline, --startup, --refresh, --explore or --repair-page")
    if args.review_screening and not (args.daily or args.refresh):
        cli.error("--review-screening requires --daily or --refresh")
    try:
        if args.check_public:
            data=check_public(ROOT/"data/starter.json")
            print(f"Public snapshot OK. {len(data['jobs'])} listings, {len(data['syncs'])} sources.")
            return 0
        if args.doctor:
            code,messages=health.diagnose(ROOT)
            for message in messages:
                print(message)
            return code
        if args.repair_page:
            repair_page(ROOT)
            if args.open_page:
                open_page()
            return 0
        if args.pristine:
            with closing(connect(":memory:")) as db:
                seed(db)
                render(snapshot(db),page_path(ROOT))
            return 0
        if args.watch:
            watch(ROOT,args.hour)
            return 0
        action=("startup" if args.startup else "daily" if args.daily else "manual" if args.refresh else
                "explore" if args.explore else "offline")
        checked=0
        def progress(key,err):
            nonlocal checked
            checked+=1
            if not args.startup or err or checked==1 or checked%10==0:
                print(checked,key,err or "OK",flush=True)
        options={}
        if args.review_screening:
            from .screening import Review
            options["review"]=Review()
        result=build(ROOT,action,args.hour,progress=progress,**options)
        if args.review_screening:
            options["review"].publish(ROOT/".local")
        if args.open_page and result in (0,1):
            open_page()
        return result
    except BlockingIOError:
        if args.watch:
            print("Daily scheduler already running in another window.")
            return 0
        print("An update is in progress. Try again after it finishes.")
        return 2
    except health.IntegrityError as exc:
        print(str(exc))
        return 2
    except (sqlite3.DatabaseError,OSError) as exc:
        print(f"Local storage error ({type(exc).__name__}). Run python -m forge --doctor before retrying.")
        return 2
    except (ValueError,TypeError,KeyError,IndexError) as exc:
        print(f"Invalid local input ({type(exc).__name__}). Check the project files before retrying.")
        return 2
    except KeyboardInterrupt:
        print("Stopped. Completed company checks have been saved.")
        return 130


if __name__=="__main__":
    raise SystemExit(main())
