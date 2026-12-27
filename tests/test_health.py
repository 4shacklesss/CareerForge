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
        self.page=self.folder/"jobSeeker.html"
        self.now=datetime(2027,1,17,8)
        self.calls=[]

    def fetch(self,board_key):
        self.calls.append(board_key)
        return board(post(20270117))

    def seed_checkpoint_fixture(self):
        # These tests simulate a single Greenhouse source. An exported starter
        # can already include tracked Ashby/Lever boards with different ID types.
        self.local.mkdir()
        with closing(catalog.connect(self.db)) as db:
            catalog.seed(db)

    def build(self,mode="offline",offset=0):
        return daily.build(self.folder,mode,now=self.now+timedelta(minutes=offset),
                           boards=["stripe"],loader=self.fetch,include_directory=True)

    def test_new_and_upgraded_file_origins_survive_offline_repair(self):
        with patch("forge.feeds.get_json",side_effect=AssertionError("network")):
            legacy=self.folder/"CareerForge.html"
            self.assertEqual(catalog.page_path(self.folder),self.page)
            self.build()
            self.assertIn("<title>jobSeeker · 求职工作台</title>",self.page.read_text(encoding="utf8"))
            self.assertFalse(legacy.exists())
            self.assertFalse((self.local/"legacy-page").exists())
            before=self.page.read_bytes()
            self.page.unlink()
            daily.repair_page(self.folder)
            # Read-only repairs omit transient watch-list diagnostics.
            repaired=self.page.read_bytes()
            self.assertIn(b"<title>jobSeeker",repaired)
            self.assertEqual(health.diagnose(self.folder)[0],0)
            # Simulate an existing file:// installation before the name change.
            self.page.rename(legacy)
            legacy.write_text("old workbench",encoding="utf8")
            self.assertEqual(catalog.page_path(self.folder),legacy)
            self.build()
            self.assertTrue((self.local/"legacy-page").is_file())
            self.assertEqual(legacy.read_bytes(),before)
            self.assertFalse(self.page.exists())
            self.assertEqual(health.diagnose(self.folder)[0],0)
            legacy.unlink()
            self.assertEqual(catalog.page_path(self.folder),legacy)
            daily.repair_page(self.folder)
            self.assertEqual(legacy.read_bytes(),repaired)
            self.assertFalse(self.page.exists())
            self.assertEqual(health.diagnose(self.folder)[0],0)
            self.assertEqual(self.calls,[])

    def test_unpacked_new_html_cannot_steal_the_old_profile_or_replace_the_second_copy(self):
        legacy=self.folder/"CareerForge.html"
        self.seed_checkpoint_fixture()
        legacy.write_text("old installation",encoding="utf8")
        health.remember_page(legacy)
        self.page.write_text("new archive",encoding="utf8")
        self.assertEqual(catalog.page_path(self.folder),legacy)
        self.build()
        self.assertIn(b"<title>jobSeeker",legacy.read_bytes())
        self.assertEqual(self.page.read_text(encoding="utf8"),"new archive")
        self.assertTrue((self.local/"legacy-page").is_file())
        self.assertEqual(health.diagnose(self.folder)[0],0)
        legacy.unlink()
        daily.repair_page(self.folder)
        self.assertIn(b"<title>jobSeeker",legacy.read_bytes())
        self.assertEqual(self.page.read_text(encoding="utf8"),"new archive")

    def test_stray_old_copy_does_not_move_a_new_installation_back(self):
        self.build()
        legacy=self.folder/"CareerForge.html"
        legacy.write_text("unrelated archive",encoding="utf8")
        self.assertEqual(catalog.page_path(self.folder),self.page)
        self.build()
        self.assertEqual(legacy.read_text(encoding="utf8"),"unrelated archive")
        self.assertFalse((self.local/"legacy-page").exists())
        self.assertEqual(health.diagnose(self.folder)[0],0)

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

    def test_doctor_skips_a_retry_only_copy_and_reports_missing_keys_read_only(self):
        self.seed_checkpoint_fixture()
        self.build()
        self.build("manual")
        previous=health.latest_checkpoint(self.local)
        damaged=previous.with_name("2027-01-18.sqlite")
        with health.readonly(self.db) as live, closing(sqlite3.connect(damaged)) as broken:
            live.backup(broken)
            with broken:
                broken.execute("UPDATE runs SET trigger='retry'")
            with self.assertRaises(health.IntegrityError):
                health.validate_database(broken)
        files=(self.db,previous,damaged,self.page)
        before=[sha256(f.read_bytes()).digest() for f in files]
        self.assertEqual(health.latest_checkpoint(self.local),previous)
        status,messages=health.diagnose(self.folder)
        self.assertEqual(status,0)
        self.assertIn(previous.name," ".join(messages))
        self.assertNotIn(damaged.name," ".join(messages))
        self.assertIn("1 个岗位编号"," ".join(messages))
        self.assertEqual(before,[sha256(f.read_bytes()).digest() for f in files])

    def test_retries_must_belong_to_their_finished_parent_even_after_another_run(self):
        self.seed_checkpoint_fixture()
        self.build("manual")
        with closing(sqlite3.connect(self.db)) as db:
            rid=db.execute("""INSERT INTO runs(day,started,finished,expected,trigger)
                SELECT day,started,NULL,1,'retry' FROM runs ORDER BY id DESC LIMIT 1""").lastrowid
            self.assertTrue(health.validate_database(db))
            db.execute("UPDATE runs SET finished=NULL WHERE id<?",(rid,))
            with self.assertRaises(health.IntegrityError):
                health.validate_database(db)
            db.execute("UPDATE runs SET finished=started WHERE id<?",(rid,))
            db.execute("""INSERT INTO checks(run,board,seen,matches,duplicates,error)
                        VALUES(?,'figma',1,1,0,NULL)""",(rid,))
            with self.assertRaises(health.IntegrityError):
                health.validate_database(db)
            db.execute("""INSERT INTO runs(day,started,finished,expected,trigger)
                SELECT day,started,NULL,1,'manual' FROM runs WHERE id=?""",(rid,))
            with self.assertRaises(health.IntegrityError):
                health.validate_database(db)

    def test_invalid_sqlite_counts_do_not_reach_the_report_reader(self):
        self.seed_checkpoint_fixture()
        self.build("manual")
        with closing(sqlite3.connect(self.db)) as db:
            for field,value in (("seen","bad"),("matches",-1),("duplicates",1.5),("expected","bad")):
                with self.subTest(field=field):
                    table="runs" if field=="expected" else "checks"
                    db.execute(f"UPDATE {table} SET {field}=?",(value,))
                    with self.assertRaises(health.IntegrityError):
                        health.validate_database(db)
                    db.rollback()
                    self.assertTrue(health.validate_database(db))

    def test_checkpoint_must_also_be_readable_by_the_current_snapshot_reader(self):
        self.seed_checkpoint_fixture()
        self.build("manual")
        previous=health.latest_checkpoint(self.local)
        newer=previous.with_name("2027-01-18.sqlite")
        with health.readonly(self.db) as live, closing(sqlite3.connect(newer)) as copy:
            live.backup(copy)
            self.assertTrue(health.validate_database(copy))
        self.assertEqual(health.latest_checkpoint(self.local),newer)
        original=catalog.snapshot
        def reader(db):
            if db.execute("SELECT 1 FROM runs").fetchone():
                raise ValueError("incompatible report")
            return original(db)
        with patch("forge.catalog.snapshot",side_effect=reader):
            self.assertEqual(health.latest_checkpoint(self.local),previous)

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
        self.seed_checkpoint_fixture()
        self.build()
        self.assertIsNone(health.latest_checkpoint(self.local))
        with patch.object(daily.directory,"pool",return_value={}):
            self.assertEqual(self.build("daily"),0)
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
        self.seed_checkpoint_fixture()
        self.build()
        with patch("forge.health.checkpoint",side_effect=PermissionError()),redirect_stdout(io.StringIO()) as out:
            self.assertEqual(self.build("manual"),0)
        self.assertIn("checkpoint unavailable",out.getvalue())
        self.assertTrue(health.intact(self.page))
        self.assertEqual(self.calls,["stripe"])

    def test_manual_run_uses_every_tracked_source_restored_from_the_public_starter(self):
        self.build()
        with health.readonly(self.db) as db:
            tracked=daily.directory.tracked(db)
            # Each fake board below has one valid row. Restored large boards
            # must raise a volume warning without being counted as failures.
            expected_drops=set()
            for key in ["stripe",*tracked]:
                prior=db.execute("SELECT seen FROM checks WHERE board=? AND error IS NULL "
                                 "ORDER BY run DESC LIMIT 1",(key,)).fetchone()
                if prior and prior[0]>=20:
                    expected_drops.add(key)
        calls=[]
        def load(key):
            calls.append(key)
            provider=tracked[key][0] if key in tracked else "gh"
            pid=20307001 if provider=="gh" else "109feb75-0b59-43c5-b829-b754c466eb92"
            return board(post(pid))
        result=daily.build(self.folder,"manual",now=self.now,boards=["stripe"],loader=load)
        self.assertEqual(result,0)
        self.assertCountEqual(calls,["stripe",*tracked])
        with health.readonly(self.db) as db:
            latest=catalog.snapshot(db)["reports"][0]
            self.assertEqual(latest["expected"],len(calls))
            self.assertEqual(latest["success"],len(calls))
            self.assertEqual(latest["failed"],0)
            self.assertEqual(set(latest["drops"]),expected_drops)
        self.assertEqual(health.diagnose(self.folder)[0],1 if expected_drops else 0)

    def test_a_missing_or_tampered_reader_is_an_offline_warning(self):
        self.build()
        with patch("forge.reader.bundle",return_value="null"):
            status,items=health.diagnose(self.folder)
            self.assertEqual(status,1)
            self.assertTrue(any("PDF" in line for line in items))

    def test_finished_batches_cannot_claim_more_checks_than_exist(self):
        self.seed_checkpoint_fixture()
        self.assertEqual(self.build("manual"),0)
        with closing(sqlite3.connect(self.db)) as db,db:
            db.execute("UPDATE runs SET expected=expected+1 WHERE finished IS NOT NULL")
        self.assertEqual(health.diagnose(self.folder)[0],2)
        with self.assertRaises(health.IntegrityError):
            daily.repair_page(self.folder)
