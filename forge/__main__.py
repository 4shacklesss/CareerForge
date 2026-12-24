"""python -m forge [--refresh]"""
import argparse
from contextlib import closing

from .catalog import ROOT, BOARDS, connect, seed, refresh, render, snapshot


def main():
    cli = argparse.ArgumentParser(description="Build the portable CareerForge job board")
    cli.add_argument("--refresh",action="store_true",help="GET public Greenhouse boards before building")
    cli.add_argument("--pristine",action="store_true",help="build only the reviewed sample using a temporary DB")
    args = cli.parse_args()
    if args.refresh and args.pristine:
        cli.error("select only one build mode")
    path = ROOT/".local"/"jobs.sqlite"
    if not args.pristine:
        path.parent.mkdir(exist_ok=True)
    with closing(connect(":memory:" if args.pristine else path)) as db:
        seed(db, include_snapshot=not args.pristine)
        errors = refresh(db) if args.refresh else {}
        for board, error in errors.items():
            print(f"{BOARDS[board]}: {error}. Kept last available snapshot.")
        data = snapshot(db)
        render(data,ROOT/"CareerForge.html")
        print(f"CareerForge.html ready. {len(data['jobs'])} records, {len(errors)} update failures.")
        return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
