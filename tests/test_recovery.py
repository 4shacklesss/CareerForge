"""A simulated clock and offline failures exercise the existing daily poller."""
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from forge import catalog, daily, recovery
from test_catalog import post, board
from test_offline_flow import read_page


def fail(code):
    return HTTPError("https://example.test/board",code,"mock",None,None)


class RetryTests(unittest.TestCase):
    def setUp(self):
        tmp=TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder=Path(tmp.name)
        local=self.folder/".local"
        local.mkdir()
        self.path=local/"jobs.sqlite"
        with closing(catalog.connect(self.path)) as db:
            catalog.seed(db)
        self.t=datetime(2027,2,4,8)
        self.boards=["stripe","figma","twitch"]
        self.calls=[]
        self.responses={}

    def fetch(self,key):
        self.calls.append(key)
        value=self.responses.get(key,board(post(101)))
        if isinstance(value,BaseException):
            raise value
        return value

    def run_at(self,minutes,mode="daily",**kw):
        self.calls.clear()
        return daily.build(self.folder,mode,now=self.t+timedelta(minutes=minutes),
                           boards=self.boards,include_directory=False,loader=self.fetch,**kw)

    def summary(self):
        return read_page(self.folder)["reports"][0]

    def test_reopening_neither_bypasses_retry_delay_nor_loses_pending_board(self):
        self.responses={"figma":TimeoutError("offline")}
        self.assertEqual(self.run_at(0,mode="startup"),1)
        self.assertCountEqual(self.calls,self.boards)
        self.assertEqual(self.run_at(4,mode="startup"),0)
        self.assertFalse(self.calls)
        self.assertEqual(self.summary()["retry"]["pending"],["figma"])
        self.responses={}
        self.assertEqual(self.run_at(5,mode="startup"),0)
        self.assertEqual(self.calls,["figma"])
        self.assertEqual(self.summary()["retry"]["recovered"],["figma"])
        self.run_at(6,mode="startup")
        self.assertFalse(self.calls)

    def test_recover_only_transient_keep_full_denominator_and_one_notification(self):
        self.responses={"figma":TimeoutError("offline"),"twitch":fail(502)}
        self.assertEqual(self.run_at(0),1)
        self.assertCountEqual(self.calls,self.boards)
        first=self.summary()
        self.assertEqual((first["expected"],first["success"],first["failed"]),(3,1,2))
        self.assertEqual(first["retry"]["pending"],["figma","twitch"])
        self.assertEqual(datetime.fromisoformat(first["retry"]["due"]).minute,5)
        self.run_at(4)
        self.assertFalse(self.calls)
        self.responses={"twitch":fail(503)}
        self.assertEqual(self.run_at(5),1)
        self.assertCountEqual(self.calls,["figma","twitch"])
        second=self.summary()
        self.assertEqual((second["expected"],second["success"],second["seen"]),(3,2,2))
        self.assertEqual(second["retry"]["recovered"],["figma"])
        self.assertEqual(second["retry"]["pending"],["twitch"])
        self.run_at(24)
        self.assertFalse(self.calls)
        self.responses={}
        self.assertEqual(self.run_at(25),0)
        self.assertEqual(self.calls,["twitch"])
        final=self.summary()
        self.assertEqual((final["expected"],final["success"],final["seen"],final["matched"]),(3,3,3,3))
        self.assertEqual(final["retry"]["recovered"],["figma","twitch"])
        self.assertEqual(final["retry"]["passes"],2)
        self.assertIsNone(final["retry"]["due"])
        self.assertEqual(final["attempts"],3)
        self.assertCountEqual(final["events"]["baseline"],[key+":101" for key in self.boards])
        self.run_at(55)
        self.assertFalse(self.calls)
        with closing(catalog.connect(self.path)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM checks").fetchone()[0],6)
            self.assertEqual(db.execute("SELECT count(*) FROM checks WHERE error IS NOT NULL").fetchone()[0],3)

    def test_no_daily_retry_for_blocked_invalid_or_rate_limited_sources(self):
        self.responses={"stripe":fail(429),"figma":fail(404),"twitch":board()}
        self.run_at(0)
        self.assertIsNone(self.summary()["retry"]["due"])
        self.run_at(100)
        self.assertFalse(self.calls)
        self.responses={}
        self.run_at(24*60-1)
        self.assertFalse(self.calls)
        self.run_at(24*60)
        self.assertCountEqual(self.calls,self.boards)

    def test_two_passes_are_a_hard_daily_ceiling_even_across_restarts(self):
        self.responses={"stripe":TimeoutError(),"figma":fail(429)}
        self.run_at(0)
        self.run_at(5)
        self.assertEqual(self.calls,["stripe"])
        self.run_at(25)
        self.assertEqual(self.calls,["stripe"])
        self.run_at(90)
        self.assertFalse(self.calls)
        report=self.summary()
        self.assertEqual(report["failed"],2)
        self.assertFalse(report["retry"]["pending"])
        with closing(catalog.connect(self.path)) as db:
            other=catalog.connect(":memory:")
            self.addCleanup(other.close)
            target=self.folder/"public.json"
            daily.export_public(db,target)
            daily.restore(other,target)
            self.assertEqual(catalog.snapshot(db)["reports"],catalog.snapshot(other)["reports"])

    def test_volume_anomaly_is_rechecked_once_without_marking_missing(self):
        self.responses["stripe"]=board(*(post(i) for i in range(1,31)))
        self.run_at(-2,"manual")
        self.responses["stripe"]=board(post(1))
        self.run_at(0)
        self.assertEqual(self.summary()["retry"]["pending"],["stripe"])
        self.run_at(5)
        self.assertEqual(self.calls,["stripe"])
        report=self.summary()
        self.assertEqual(report["drops"]["stripe"],{"before":30,"now":1})
        self.assertNotIn("missing",report["events"])
        self.assertIsNone(report["retry"]["due"])
        self.run_at(40)
        self.assertFalse(self.calls)
        self.assertTrue(all(not j["missing"] for j in read_page(self.folder)["jobs"] if j["board"]=="stripe"))

    def test_recovered_volume_restores_full_totals(self):
        all_jobs=board(*(post(i) for i in range(1,31)))
        self.responses["stripe"]=all_jobs
        self.run_at(-2,"manual")
        self.responses["stripe"]=board(post(1))
        self.run_at(0)
        self.responses["stripe"]=all_jobs
        self.run_at(5)
        report=self.summary()
        self.assertEqual(report["drops"],{})
        self.assertEqual(report["seen"],32)
        self.assertEqual(report["retry"]["recovered"],["stripe"])
        self.assertNotIn("new",report["events"])

    def test_manual_refresh_supersedes_the_scheduled_recovery(self):
        self.responses={"stripe":TimeoutError()}
        self.run_at(0)
        self.run_at(3,"manual")
        self.assertFalse(self.summary()["retry"]["pending"])
        self.run_at(8)
        self.assertFalse(self.calls)
        self.assertEqual(self.summary()["trigger"],"manual")

    def test_never_carry_late_retries_past_local_midnight(self):
        self.t=self.t.replace(hour=23,minute=58)
        self.responses={"figma":fail(500)}
        self.run_at(0)
        self.assertIsNone(self.summary()["retry"]["due"])
        self.run_at(7)
        self.assertFalse(self.calls)

    def test_failed_retry_publication_rebuilds_without_fetching_twice(self):
        self.responses={"stripe":TimeoutError()}
        self.run_at(0)
        self.responses={}
        with patch("forge.daily.render",side_effect=PermissionError()),self.assertRaises(PermissionError):
            self.run_at(5)
        self.assertEqual(self.calls,["stripe"])
        self.run_at(6)
        self.assertFalse(self.calls)
        self.assertEqual(self.summary()["success"],3)

    def test_interrupted_retry_resumes_only_unresolved_sources(self):
        self.responses={"figma":TimeoutError(),"twitch":TimeoutError()}
        self.run_at(0)
        self.responses={}
        commits=[]
        def stop(key,error):
            commits.append(key)
            raise KeyboardInterrupt
        with self.assertRaises(KeyboardInterrupt):
            self.run_at(5,progress=stop)
        self.run_at(6)
        self.assertFalse(self.calls)
        self.assertIsNone(self.summary()["end"])
        self.run_at(25)
        self.assertEqual(set(self.calls),{"figma","twitch"}-set(commits))
        self.assertEqual(self.summary()["success"],3)

    def test_removed_watch_targets_are_not_retried(self):
        watch=self.folder/"Watch.txt"
        watch.write_text("https://job-boards.greenhouse.io/extra",encoding="utf8")
        self.responses={"xgh-extra":TimeoutError()}
        self.run_at(0)
        watch.write_text("",encoding="utf8")
        self.run_at(5)
        self.assertFalse(self.calls)
        self.assertFalse(self.summary()["retry"]["pending"])
        self.assertFalse(read_page(self.folder)["custom"]["xgh-extra"])
        self.run_at(25)
        self.assertFalse(self.calls)

    def test_watch_recovers_from_sqlite_busy_but_surfaces_schema_errors(self):
        calls=[]
        busy=sqlite3.OperationalError("locked")
        busy.sqlite_errorcode=sqlite3.SQLITE_BUSY
        def run(*_):
            calls.append(1)
            if len(calls)==1:
                raise busy
            raise KeyboardInterrupt
        with self.assertRaises(KeyboardInterrupt):
            daily.watch(self.folder,sleep=lambda s:self.assertEqual(s,60),run=run)
        self.assertEqual(len(calls),2)
        def schema(*_):
            raise sqlite3.OperationalError("bad query")
        with self.assertRaises(sqlite3.OperationalError):
            daily.watch(self.folder,sleep=lambda _:None,run=schema)

    def test_no_retry_allowed_without_original_batch(self):
        with closing(catalog.connect(self.path)) as db:
            db.execute("INSERT INTO runs(day,started,expected,trigger) VALUES(?,?,1,'retry')",
                       (self.t.date().isoformat(),self.t.isoformat()))
            with self.assertRaisesRegex(ValueError,"original batch"):
                recovery.batch(db,self.t.date().isoformat())
