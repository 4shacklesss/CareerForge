from datetime import datetime,timedelta
from contextlib import closing
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from forge.catalog import connect, render, seed, snapshot
from forge.daily import build, due, watch, initialize, exclusive, export_public
from test_catalog import post,board


class DailyTests(unittest.TestCase):
    def setUp(self):
        root=tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.folder=Path(root.name)
        # An older real snapshot can make a one-job clock fixture look like a
        # volume collapse. Test clean scheduling independently of live volumes.
        local=self.folder/".local"
        local.mkdir()
        with closing(connect(local/"jobs.sqlite")) as db:
            seed(db)
        self.day=datetime(2026,12,29,8)
        self.calls=[]

    def fetch(self,key):
        self.calls.append(key)
        return board(post(pid=12288))

    def run_at(self,t):
        return build(self.folder,"daily",now=t,boards=["gofundme"],loader=self.fetch,include_directory=False)

    def startup(self,t):
        return build(self.folder,"startup",now=t,boards=["gofundme"],loader=self.fetch,include_directory=False)

    def test_startup_uses_current_code_and_late_open_returns_updated_page(self):
        page=self.folder/"CareerForge.html"
        self.assertEqual(self.startup(self.day-timedelta(seconds=1)),0)
        self.assertTrue(page.is_file())
        self.assertFalse(self.calls)
        before=page.read_bytes()
        self.startup(self.day+timedelta(hours=2))
        self.assertNotEqual(page.read_bytes(),before)
        self.assertIn("12288",page.read_text(encoding="utf8"))
        with patch("forge.daily.render",wraps=render) as renderer:
            self.startup(self.day+timedelta(hours=3))
            renderer.assert_called_once()
        self.run_at(self.day+timedelta(hours=4))
        self.assertEqual(self.calls,["gofundme"])

    def test_open_after_manual_scan_still_respects_the_daily_ledger(self):
        build(self.folder,"manual",now=self.day-timedelta(minutes=1),boards=["gofundme"],
              loader=self.fetch,include_directory=False)
        self.startup(self.day)
        self.startup(self.day+timedelta(minutes=1))
        self.assertEqual(self.calls,["gofundme"]*2)

    def test_watch_catches_up_once_after_suspended_ticks(self):
        times=[self.day-timedelta(minutes=1),self.day+timedelta(hours=4),
               self.day+timedelta(hours=4,minutes=1),self.day+timedelta(days=1,hours=1)]
        def tick(seconds):
            self.assertEqual(seconds,60)
            if not times:
                raise KeyboardInterrupt
        with self.assertRaises(KeyboardInterrupt):
            watch(self.folder,sleep=tick,run=lambda *_:self.run_at(times.pop(0)))
        self.assertEqual(self.calls,["gofundme"]*2)

    def test_midnight_probe_keeps_original_day_and_real_finish(self):
        start=self.day.replace(hour=23,minute=59,second=58)
        finish=(start+timedelta(seconds=9)).astimezone().isoformat()
        with patch("forge.daily.datetime") as localclock,patch("forge.catalog.clock",return_value=finish), \
                patch("forge.daily.directory.discover",return_value={}):
            localclock.now.return_value=start
            build(self.folder,"startup",boards=["gofundme"],loader=self.fetch)
        with closing(connect(self.folder/".local/jobs.sqlite")) as db:
            day,began,finished=db.execute("SELECT day,started,finished FROM runs ORDER BY id DESC LIMIT 1").fetchone()
            self.assertEqual(day,start.date().isoformat())
            self.assertEqual(datetime.fromisoformat(began),start.astimezone())
            self.assertEqual(finished,finish)
            self.assertTrue(due(db,start+timedelta(days=1),8))

    def test_invalid_modes_do_not_spawn_an_unscheduled_pass(self):
        for mode,hour in (("retry",8),("startup",24),("manul",8)):
            with self.assertRaises(ValueError):
                build(self.folder,mode,hour=hour,boards=["gofundme"],loader=self.fetch)
        self.assertFalse(self.calls)

    def test_clock_same_day_and_next_day_after_restart(self):
        self.run_at(self.day-timedelta(seconds=1))
        self.assertEqual(self.calls,[])
        self.run_at(self.day)
        self.run_at(self.day+timedelta(hours=7))
        self.assertEqual(self.calls,["gofundme"])
        self.run_at(self.day+timedelta(days=1,hours=6))
        self.assertEqual(self.calls,["gofundme","gofundme"])
        self.assertIn("12288",(self.folder/"CareerForge.html").read_text(encoding="utf8"))

    def test_lock_released_after_failure(self):
        path=self.folder/"test.lock"
        with exclusive(path):
            with self.assertRaises(BlockingIOError):
                with exclusive(path):
                    self.fail("second writer entered")
        with exclusive(path):
            pass

    def test_interrupted_batch_retries_and_keeps_history(self):
        with self.assertRaises(KeyboardInterrupt):
            build(self.folder,"daily",now=self.day,boards=["stripe"],loader=lambda _:board(post()),include_directory=False,
                  progress=lambda *args: (_ for _ in ()).throw(KeyboardInterrupt()))
        self.run_at(self.day)
        self.assertEqual(self.calls,["gofundme"])
        db=connect(self.folder/".local/jobs.sqlite")
        self.addCleanup(db.close)
        self.assertFalse(due(db,self.day,8))
        report=snapshot(db)["reports"][0]
        self.assertEqual(report["attempts"],2)
        self.assertIn("stripe:12",report["events"].get("new",[])+report["events"].get("baseline",[]))

    def test_two_poll_cycles_in_one_process(self):
        ticks=[]
        def sleep(n):
            if len(ticks)>=2:
                raise KeyboardInterrupt
        with self.assertRaises(KeyboardInterrupt):
            watch(self.folder,8,sleep=sleep,run=lambda *args:ticks.append(args))
        self.assertEqual(ticks,[(self.folder,"daily",8)]*2)

    def test_failed_publication_rebuilds_without_a_second_fetch(self):
        self.run_at(self.day-timedelta(seconds=2))
        with patch("forge.daily.render",side_effect=PermissionError):
            with self.assertRaises(PermissionError):
                self.run_at(self.day)
        self.assertTrue((self.folder/".local/pending-report").exists())
        self.run_at(self.day)
        self.assertFalse((self.folder/".local/pending-report").exists())
        self.assertEqual(self.calls,["gofundme"])
        self.assertIn("12288",(self.folder/"CareerForge.html").read_text(encoding="utf8"))

    def test_live_watch_recovers_after_html_is_temporarily_locked(self):
        from forge.catalog import render
        attempts=[]
        def publish(data,path):
            attempts.append(path)
            if len(attempts)==1:
                raise PermissionError("simulated file lock")
            render(data,path)
        def tick(seconds):
            self.assertEqual(seconds,60)
            if len(attempts)>=2:
                raise KeyboardInterrupt
        with patch("forge.daily.render",side_effect=publish),self.assertRaises(KeyboardInterrupt):
            watch(self.folder,sleep=tick,run=lambda *_:self.run_at(self.day))
        self.assertEqual(self.calls,["gofundme"])
        self.assertEqual(len(attempts),2)
        self.assertFalse((self.folder/".local/pending-report").exists())
        self.assertIn("12288",attempts[-1].read_text(encoding="utf8"))

    def test_resume_skips_already_committed_companies_on_same_day_only(self):
        keys=["stripe","figma","gofundme"]
        finished=[]
        def stop_after_one(key,err):
            finished.append(key)
            raise KeyboardInterrupt
        with self.assertRaises(KeyboardInterrupt):
            build(self.folder,"daily",now=self.day,boards=keys,loader=self.fetch,progress=stop_after_one,include_directory=False)
        self.calls.clear()
        build(self.folder,"daily",now=self.day,boards=keys,loader=self.fetch,include_directory=False)
        self.assertCountEqual(self.calls,[key for key in keys if key not in finished])
        db=connect(self.folder/".local/jobs.sqlite")
        self.addCleanup(db.close)
        self.assertEqual(snapshot(db)["reports"][0]["success"],3)
        self.calls.clear()
        build(self.folder,"daily",now=self.day+timedelta(days=1),boards=keys,loader=self.fetch,include_directory=False)
        self.assertCountEqual(self.calls,keys)

    def test_starter_roundtrip_on_fresh_checkout_only(self):
        self.run_at(self.day)
        db=connect(self.folder/".local/jobs.sqlite")
        self.addCleanup(db.close)
        path=self.folder/"starter.json"
        export_public(db,path)
        self.assertNotIn(b"\r",path.read_bytes())
        other=connect(":memory:")
        self.addCleanup(other.close)
        initialize(other,path)
        self.assertEqual(snapshot(db),snapshot(other))
        initialize(other,path)
        self.assertEqual(snapshot(db),snapshot(other))
