"""Damage only temporary copies. Tests must never open the real application database."""
from contextlib import closing, redirect_stdout
from datetime import datetime, timedelta
from hashlib import sha256
import io
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from forge import catalog, daily, health
from test_catalog import board, post


class HealthTests(unittest.TestCase):
    def setUp(self):
        tmp=TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder=Path(tmp.name)
        self.local=self.folder/".local"
        self.db=self.local/"jobs.sqlite"
        self.page=self.folder/"CareerForge.html"
        self.now=datetime(2027,1,17,8)
        self.calls=[]

    def fetch(self,board_key):
        self.calls.append(board_key)
        return board(post(20270117))

    def build(self,mode="offline",offset=0):
        return daily.build(self.folder,mode,now=self.now+timedelta(minutes=offset),
                           boards=["stripe"],loader=self.fetch,include_directory=True)

    def test_doctor_never_initializes_missing_state_or_contacts_the_network(self):
        with patch("forge.feeds.get_json",side_effect=AssertionError("network")):
            status,messages=health.diagnose(self.folder)
            self.assertEqual(status,2)
            self.assertFalse(self.local.exists())
            with self.assertRaises(health.IntegrityError):
                daily.repair_page(self.folder)
            self.assertFalse(self.page.exists())
            self.build()
            before={f:f.read_bytes() for f in self.local.rglob("*") if f.is_file()}
            self.assertEqual(health.diagnose(self.folder)[0],0)
            self.assertEqual(before,{f:f.read_bytes() for f in self.local.rglob("*") if f.is_file()})
            self.assertFalse(self.calls)

    def test_a_truncated_page_recovers_before_the_hour_with_no_requests(self):
        self.build()
        good=self.page.read_text(encoding="utf8")
        self.page.write_text("<invalid>",encoding="utf8")
        self.assertFalse(health.intact(self.page))
        self.assertEqual(health.diagnose(self.folder)[0],1)
        self.build("daily",-1)
        self.assertFalse(self.calls)
        self.assertEqual(health.diagnose(self.folder)[0],0)
        self.assertIn("id=\"feed\"",self.page.read_text(encoding="utf8"))
        self.assertTrue(health.intact(self.page))
        self.assertIn("<!doctype html>",good.lower())

    def test_repaired_page_matches_db_without_touching_the_private_watchlist(self):
        self.build()
        private="private-local-board"
        (self.folder/"Watch.txt").write_text("https://jobs.lever.co/"+private,encoding="utf8")
        self.page.write_text("broken",encoding="utf-8")
        digest=sha256(self.db.read_bytes()).digest()
        daily.repair_page(self.folder)
        self.assertEqual(digest,sha256(self.db.read_bytes()).digest())
        self.assertNotIn(private,self.page.read_text(encoding="utf-8"))
        first=self.page.stat().st_mtime_ns
        daily.repair_page(self.folder)
        self.assertEqual(self.page.stat().st_mtime_ns,first)
        self.assertTrue(health.intact(self.page))
        self.assertNotIn(private," ".join(health.diagnose(self.folder)[1]))

    def test_a_stale_page_fails_diagnostics_even_if_receipt_was_replaced(self):
        self.build()
        self.page.write_text(self.page.read_text(encoding="utf8")+"<!-- stale -->",encoding="utf8")
        health.remember_page(self.page)
        self.assertTrue(health.intact(self.page))
        self.assertEqual(health.diagnose(self.folder)[0],1)
        daily.repair_page(self.folder)
        self.assertEqual(health.diagnose(self.folder)[0],0)

    def test_bad_record_protects_page_and_daily_run(self):
        self.build()
        original=self.page.read_bytes()
        with closing(sqlite3.connect(self.db)) as db,db:
            db.execute("UPDATE listings SET payload='{}' WHERE rowid=(SELECT min(rowid) FROM listings)")
        self.assertEqual(health.diagnose(self.folder)[0],2)
        with self.assertRaises(health.IntegrityError):
            self.build("daily")
        with self.assertRaises(health.IntegrityError):
            daily.repair_page(self.folder)
        self.assertEqual(self.page.read_bytes(),original)
        self.assertFalse(self.calls)

    def test_sqlite_damage_is_detected_and_never_overwritten(self):
        self.build()
        original=self.page.read_bytes()
        self.db.write_bytes(b"invalid database")
        self.assertEqual(health.diagnose(self.folder)[0],2)
        with self.assertRaises(sqlite3.DatabaseError):
            daily.repair_page(self.folder)
        self.assertEqual(self.db.read_bytes(),b"invalid database")
        self.assertEqual(self.page.read_bytes(),original)

    def test_missing_historical_database_is_not_reseeded(self):
        self.build()
        original=self.page.read_bytes()
        self.db.rename(self.local/"unavailable.sqlite")
        with self.assertRaises(health.IntegrityError):
            self.build()
        self.assertFalse(self.db.exists())
        self.assertEqual(original,self.page.read_bytes())

    def test_empty_tables_cannot_silently_replace_known_history(self):
        self.build()
        original=self.page.read_bytes()
        with closing(sqlite3.connect(self.db)) as db,db:
            db.execute("DELETE FROM listings")
        with self.assertRaises(health.IntegrityError):
            self.build()
        self.assertEqual(self.page.read_bytes(),original)
        self.assertEqual(health.diagnose(self.folder)[0],2)

    def test_daily_checkpoint_precedes_writes_and_never_replaces_an_older_day(self):
        self.build()
        self.assertIsNone(health.latest_checkpoint(self.local))
        with patch.object(daily.directory,"pool",return_value={}):
            self.build("daily")
        saved=health.latest_checkpoint(self.local)
        self.assertEqual(saved.name,"2027-01-17.sqlite")
        initial=sha256(saved.read_bytes()).digest()
        with health.readonly(saved) as copy:
            self.assertIsNone(copy.execute("SELECT 1 FROM listings WHERE post=20270117").fetchone())
        with health.readonly(self.db) as live:
            self.assertIsNotNone(live.execute("SELECT 1 FROM listings WHERE post=20270117").fetchone())
        self.build("manual",2)
        self.assertEqual(sha256(saved.read_bytes()).digest(),initial)
        self.build("manual",1440)
        self.assertEqual(health.latest_checkpoint(self.local).name,"2027-01-18.sqlite")
        self.assertEqual(sha256(saved.read_bytes()).digest(),initial)
        with (self.local/"checkpoints"/"2027-01-19.sqlite").open("wb") as f:
            f.write(b"bad checkpoint")
        self.assertEqual(health.latest_checkpoint(self.local).name,"2027-01-18.sqlite")

    def test_checkpoint_failure_does_not_delete_existing_healthy_data(self):
        self.build()
        with patch("forge.health.checkpoint",side_effect=PermissionError()),redirect_stdout(io.StringIO()) as out:
            self.build("manual")
        self.assertIn("checkpoint unavailable",out.getvalue())
        self.assertTrue(health.intact(self.page))
        self.assertEqual(self.calls,["stripe"])

    def test_a_missing_or_tampered_reader_is_an_offline_warning(self):
        self.build()
        with patch("forge.reader.bundle",return_value="null"):
            status,items=health.diagnose(self.folder)
            self.assertEqual(status,1)
            self.assertTrue(any("PDF" in line for line in items))

    def test_finished_batches_cannot_claim_more_checks_than_exist(self):
        self.build("manual")
        with closing(sqlite3.connect(self.db)) as db,db:
            db.execute("UPDATE runs SET expected=expected+1 WHERE finished IS NOT NULL")
        self.assertEqual(health.diagnose(self.folder)[0],2)
        with self.assertRaises(health.IntegrityError):
            daily.repair_page(self.folder)
