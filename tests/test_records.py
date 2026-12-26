from contextlib import closing
from datetime import datetime
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from forge import catalog, daily, health, public_data, records
from test_catalog import board, post


FIRST="2027-01-04T19:00:00+00:00"
NEXT="2027-01-05T19:00:00+00:00"


class RecordTests(unittest.TestCase):
    def setUp(self):
        self.db=catalog.connect(":memory:")
        self.addCleanup(self.db.close)
        catalog.apply_board(self.db,"stripe",board(post(4321)),FIRST)
        self.body=self.db.execute("SELECT payload FROM listings").fetchone()[0]
        self.row=json.loads(self.body)

    def test_existing_damaged_shapes_duplicate_keys_and_invalid_dates_stop_before_render(self):
        self.assertTrue(health.validate_database(self.db))
        for fields in [
            dict(skills=[{}]),dict(areas=["not-an-area"]),dict(technical=[{"quote":"Test"}]),
            dict(workplace={"mode":"onsite","evidence":None}),
            dict(workplace={"mode":"onsite","evidence":[]}),
            dict(degree={"status":"bachelor"}),dict(submission=[{"kind":"limit","quote":"Apply once"}]),
            dict(pay=[{"low":"100","quote":"Test"}]),dict(conditions=[{"type":"schedule"}]),
            dict(deadline={"kind":"time","when":None,"evidence":[{"quote":"Test","source":"field"}]}),
            dict(areaEvidence=[{"area":"ai","quote":"Test"}]),
            dict(title="\ud800"),dict(id=True),dict(visaConflict=123),dict(window=[]),
        ]:
            with self.subTest(field=next(iter(fields))):
                with self.db:
                    self.db.execute("UPDATE listings SET payload=?",(json.dumps(dict(self.row,**fields)),))
                with self.assertRaisesRegex(health.IntegrityError,"岗位字段"):
                    health.validate_database(self.db)
        for text in [self.body[:-1]+',"title":"Duplicate"}',"["*2000+"]"*2000,"{}",'null']:
            with self.db:
                self.db.execute("UPDATE listings SET payload=?",(text,))
            with self.assertRaises(health.IntegrityError):
                health.validate_database(self.db)
        with self.db:
            self.db.execute("UPDATE listings SET payload=?,last_seen='2027-02-30'",(self.body,))
        with self.assertRaises(health.IntegrityError):
            health.validate_database(self.db)

    def test_new_invalid_job_rolls_back_its_board_only_including_history(self):
        # Fail the second row after the first edit has already been applied.
        before={table:self.db.execute("SELECT * FROM "+table+" WHERE board='stripe'").fetchall()
                for table in ["listings","observations","events"]}
        original=catalog.extract
        def malformed(*args):
            job=original(*args)
            if job["id"]==4322:
                job["workplace"]={"mode":"hybrid","evidence":None}
            return job
        def loader(key):
            if key=="stripe":
                return board(post(4321,text="Build updated backend services."),post(4322))
            return board(post(4323))
        with patch.object(catalog,"extract",side_effect=malformed):
            errors=catalog.refresh(self.db,["stripe","figma"],loader,now=NEXT)
        self.assertEqual(errors,{"stripe":"ValueError"})
        for table,previous in before.items():
            self.assertEqual(self.db.execute("SELECT * FROM "+table+" WHERE board='stripe'").fetchall(),previous)
        self.assertEqual(self.db.execute("SELECT checked,successful,error FROM syncs WHERE board='stripe'").fetchone(),
                         (NEXT,FIRST,"ValueError"))
        self.assertEqual(self.db.execute("SELECT post FROM listings WHERE board='figma'").fetchone(),(4323,))
        self.assertTrue(health.validate_database(self.db))
        # A valid reply can update the original IDs without resetting history.
        self.assertEqual(catalog.refresh(self.db,["stripe"],loader,now=NEXT),{})
        self.assertEqual(self.db.execute("SELECT count(*) FROM listings WHERE board='stripe'").fetchone(),(2,))
        self.assertEqual(self.db.execute("SELECT first_seen FROM listings WHERE post=4321").fetchone(),(FIRST,))

    def test_reclassification_drops_derivatives_together_with_provider_markers(self):
        old=dict(self.row,fieldsChecked=True,workplace={"mode":"hybrid","evidence":[
            {"mode":"hybrid","source":"field","quote":"Hybrid"}]})
        with self.db:
            self.db.execute("UPDATE listings SET payload=?",(records.stored(old,"stripe",4321),))
        catalog.apply_board(self.db,"stripe",board(post(4321,title="Senior Sales Director")),NEXT)
        stored=json.loads(self.db.execute("SELECT payload FROM listings").fetchone()[0])
        self.assertTrue(stored["changed"])
        for key in ["workplace","fieldsChecked","degree","technical","areaEvidence","deadline"]:
            self.assertNotIn(key,stored)
        self.assertTrue(health.validate_database(self.db))

    def test_optional_invalid_publication_day_does_not_turn_into_a_valid_date(self):
        item=post(4321)
        item["first_published"]="2027-02-30T00:00:00Z"
        catalog.apply_board(self.db,"stripe",board(item),NEXT)
        self.assertNotIn("published",catalog.snapshot(self.db)["jobs"][0])
        self.assertTrue(health.validate_database(self.db))

    def test_local_validation_and_public_privacy_checks_remain_independent(self):
        sample=dict(self.row,quote="Contact the recruiting team at "+"jobs"+"@example.test")
        with self.db:
            self.db.execute("UPDATE listings SET payload=?",(records.stored(sample,"stripe",4321),))
        self.assertTrue(health.validate_database(self.db))
        with self.assertRaisesRegex(ValueError,"sensitive text"):
            public_data.posting(sample,"stripe",4321)
        with self.assertRaisesRegex(ValueError,"posting size"):
            records.stored(dict(sample,skills=["x"*1024]*160),"stripe",4321)


class PublicationTests(unittest.TestCase):
    def setUp(self):
        temp=TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder=Path(temp.name)
        self.page=self.folder/"CareerForge.html"
        self.local=self.folder/".local"
        self.database=self.local/"jobs.sqlite"
        self.now=datetime(2027,1,17,8,0)
        self.calls=[]
        def load(key):
            self.calls.append(key)
            return board(post(10107,text="Build backend APIs."))
        self.load=load
        with closing(catalog.connect(":memory:")) as db:
            catalog.apply_board(db,"stripe",board(post(10106)),FIRST)
            self.data=catalog.snapshot(db)
        self.local.mkdir()
        with closing(catalog.connect(self.database)) as db:
            catalog.apply_board(db,"stripe",board(post(10106)),FIRST)
        daily.publish(self.data,self.page)
        self.good=self.page.read_bytes()
        self.receipt=health.receipt(self.page).read_bytes()

    def unchanged(self):
        self.assertEqual(self.page.read_bytes(),self.good)
        self.assertEqual(health.receipt(self.page).read_bytes(),self.receipt)
        self.assertTrue(health.intact(self.page))
        self.assertEqual(list(self.folder.glob("*.html.tmp")),[])

    def run_daily(self):
        return daily.build(self.folder,"daily",now=self.now,boards=["stripe"],loader=self.load,include_directory=False)

    def test_damaged_persisted_field_blocks_fetch_repair_and_page_replacement(self):
        with closing(sqlite3.connect(self.database)) as db,db:
            row=json.loads(db.execute("SELECT payload FROM listings").fetchone()[0])
            row["workplace"]={"mode":"onsite","evidence":None}
            db.execute("UPDATE listings SET payload=?",(json.dumps(row),))
        before=self.database.read_bytes()
        status,notes=health.diagnose(self.folder)
        self.assertEqual(status,2)
        self.assertTrue(any("岗位字段" in note for note in notes))
        with self.assertRaises(health.IntegrityError):
            self.run_daily()
        with self.assertRaises(health.IntegrityError):
            daily.repair_page(self.folder)
        self.assertEqual(self.database.read_bytes(),before)
        self.assertEqual(self.calls,[])
        self.unchanged()

    def test_short_and_corrupt_writes_never_replace_a_good_page(self):
        write=Path.write_bytes
        for mode in ["short","wrong","lying"]:
            def interrupt(path,body):
                if path.name.endswith(".html.tmp"):
                    if mode=="short":
                        return write(path,body[:len(body)//2])
                    if mode=="wrong":
                        return write(path,body[:-1]+b"!")
                    write(path,b"")
                    return len(body)
                return write(path,body)
            with self.subTest(mode=mode):
                with patch.object(Path,"write_bytes",interrupt),self.assertRaises(OSError):
                    daily.publish(self.data,self.page)
                self.unchanged()

    def test_retry_after_failed_write_republishes_without_fetching_twice(self):
        write=Path.write_bytes
        def short(path,body):
            return write(path,body[:22] if path.name.endswith(".html.tmp") else body)
        with patch.object(Path,"write_bytes",short),self.assertRaises(OSError):
            self.run_daily()
        self.assertEqual(self.calls,["stripe"])
        self.assertTrue((self.local/"pending-report").exists())
        self.unchanged()
        self.assertEqual(self.run_daily(),0)
        self.assertEqual(self.calls,["stripe"])
        self.assertFalse((self.local/"pending-report").exists())
        self.assertTrue(health.intact(self.page))
        self.assertIn("10107",self.page.read_text(encoding="utf8"))

    def test_partial_template_blank_component_and_oversize_rejected(self):
        read=Path.read_text
        for asset,transform in [
            ("template.html",lambda text:text.split("<!--CATALOG-->")[0]),
            ("template.html",lambda text:text.replace("/*MATCH*/","/*MATCH*//*MATCH*/")),
            ("compare.js",lambda text:"  \n"),
            ("reader.js",lambda text:text.replace("/*PDFJS*/null","")),
        ]:
            def damaged(path,*args,**kwargs):
                raw=read(path,*args,**kwargs)
                return transform(raw) if path.name==asset else raw
            with self.subTest(asset=asset):
                with patch.object(Path,"read_text",damaged),self.assertRaises(ValueError):
                    daily.publish(self.data,self.page)
                self.unchanged()
        with patch.object(catalog,"PAGE_LIMIT",1024),self.assertRaises(ValueError):
            daily.publish(self.data,self.page)
        self.unchanged()

    def test_page_markers_in_public_text_are_not_interpreted(self):
        label="/*VIEW*/ /*MATCH*/ <!--CATALOG--> </script>"
        self.data["jobs"][0]["title"]=label
        daily.publish(self.data,self.page)
        self.assertTrue(health.matches_source(self.page,self.data))
