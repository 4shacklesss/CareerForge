"""Public exports have a smaller schema than private browser backups."""
from contextlib import closing
import copy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from forge import catalog, daily, public_data
from test_catalog import board, post


class PublicExportTests(unittest.TestCase):
    def setUp(self):
        directory=TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.target=Path(directory.name)/"starter.json"
        self.db=catalog.connect(":memory:")
        self.addCleanup(self.db.close)
        content="Currently pursuing a Bachelor's degree in Computer Science. Must be graduating in 2027."
        catalog.refresh(self.db,["stripe"],lambda _:board(post(text=content)),
                        now="2027-01-02T07:00:00+00:00",trigger="daily")
        daily.export_public(self.db,self.target)
        self.good=self.target.read_bytes()
        self.data=json.loads(self.good)
        self.raw=self.data["listings"][0][2]
        self.job=json.loads(self.raw)

    def reject_payload(self,raw):
        with self.db:
            self.db.execute("UPDATE listings SET payload=?",(raw,))
        with self.assertRaises(ValueError) as caught:
            daily.export_public(self.db,self.target)
        self.assertNotIn("private-sentinel",str(caught.exception))
        self.assertEqual(self.target.read_bytes(),self.good)
        self.assertEqual([self.target],list(self.target.parent.iterdir()))

    def test_reject_unknown_top_level_and_nested_fields_without_echoing_input(self):
        for patch_data in [
            {"private-sentinel":"internal"}, {"note":"not public"}, {"resume":"demo.pdf"},
            {"url":"https://example.test/override"}, {"status":"applied"},
            {"technical":[{"kind":"work","quote":"test","skills":[],"resume":"sample"}]},
            {"degree":{"status":"bachelor","evidence":[{"source":"title","kind":"bachelor",
                "quote":"test","extra":"private-sentinel"}]}},
            {"conditions":[{"type":"education","quote":"test","profile":{}}]},
        ]:
            with self.subTest(fields=sorted(patch_data)):
                self.reject_payload(json.dumps({**self.job,**patch_data}))

    def test_disallow_duplicate_keys_at_both_layers(self):
        self.reject_payload('{"title":"private-sentinel",'+self.raw[1:])
        target=self.target.parent/"other.json"
        target.write_bytes(b'{"listings":[],'+self.good[1:])
        with self.assertRaisesRegex(ValueError,"duplicate key"):
            daily.check_public(target)

    def test_incomplete_evidence_fails_at_the_public_boundary(self):
        proof=[{"quote":"A sample deadline.","source":"description"}]
        for change in [
            {"workplace":{"mode":"hybrid"}},{"degree":{"status":"preferred","evidence":[]}},
            {"technical":[{"kind":"required","quote":"Missing skill list."}]},
            {"conditions":[{"type":"education"}]}, {"pay":[{"quote":"Missing amount.","unit":"year"}]},
            {"submission":[{"quote":"Missing bounds.","kind":"limit"}]},
            {"deadline":{"kind":"time","when":"2027-01-04T16:00:00","evidence":proof}},
            {"deadline":{"kind":"review","when":"2027-01-04","evidence":proof}},
        ]:
            self.reject_payload(json.dumps({**self.job,**change}))

    def test_forbid_credentials_paths_or_contact_details_even_inside_allowed_fields(self):
        for value in [
            "private-sentinel@example.test","private-sentinel＠example.test",
            "file:///dummy/private-sentinel.pdf","/home/synthetic/private-sentinel",
            "X:"+"\\"+"Temp"+"\\"+"private-sentinel.docx","data:application/pdf;base64,AAAA",
            "github_pat_"+"x"*23,"api"+" key = "+"x"*14,"private-sentinel\u202e",
            "https://"+":".join(["example","private-sentinel"])+"@example.test/list",
        ]:
            self.reject_payload(json.dumps({**self.job,"quote":value}))
        public_data.safe("See https://example.test/open for details.")

    def test_unknown_tables_malformed_links_and_ledger_text_fail_before_restore(self):
        for change in [
            lambda d:d.update({"private-sentinel":[]}),
            lambda d:d["syncs"][0].__setitem__(3,"private-sentinel"),
            lambda d:d["checks"][0].__setitem__(0,99),
            lambda d:d["checks"][0].__setitem__(4,True),
            lambda d:d["checks"][0].__setitem__(5,"private-sentinel"),
            lambda d:d["events"][0].__setitem__(2,"111111"),
            lambda d:d["observations"][0].__setitem__(2,"private-sentinel"),
            lambda d:d["runs"][0].__setitem__(4,13),
            lambda d:d["runs"][0].__setitem__(5,"private-sentinel"),
            lambda d:d["listings"][0].__setitem__(3,"2027-02-30"),
            lambda d:d["listings"][0].append("private-sentinel"),
            lambda d:d["volume_drops"].append([1,"unknown",27]),
        ]:
            data=copy.deepcopy(self.data)
            change(data)
            self.target.write_text(json.dumps(data),encoding="utf8")
            with closing(catalog.connect(":memory:")) as db:
                with self.assertRaises(ValueError) as caught:
                    daily.restore(db,self.target)
                self.assertNotIn("private-sentinel",str(caught.exception))
                self.assertFalse(any(db.execute("SELECT 1 FROM "+t).fetchone() for t in daily.TABLES))

    def test_rollback_of_caller_transaction_and_failed_file_replacement(self):
        self.db.execute("UPDATE listings SET last_seen='2027-02-02'")
        self.assertTrue(self.db.in_transaction)
        with patch.object(Path,"replace",side_effect=PermissionError),self.assertRaises(PermissionError):
            daily.export_public(self.db,self.target)
        self.assertTrue(self.db.in_transaction)
        self.db.rollback()
        self.assertEqual([self.target],list(self.target.parent.iterdir()))
        daily.export_public(self.db,self.target)
        self.assertEqual(self.good,self.target.read_bytes())

    def test_schema_drift_and_round_trip_mismatch_never_overwrite(self):
        with patch("forge.daily.check_public",return_value={}),self.assertRaises(ValueError):
            daily.export_public(self.db,self.target)
        self.assertEqual(self.good,self.target.read_bytes())
        self.db.execute("ALTER TABLE checks ADD COLUMN private_column TEXT")
        with self.assertRaisesRegex(ValueError,"table layout"):
            daily.export_public(self.db,self.target)
        self.assertEqual(self.good,self.target.read_bytes())

    def test_old_optional_tables_and_existing_local_state(self):
        del self.data["directory_checks"]
        del self.data["volume_drops"]
        self.target.write_text(json.dumps(self.data),encoding="utf8")
        self.assertEqual(daily.check_public(self.target),catalog.snapshot(self.db))
        self.target.write_text("broken",encoding="utf8")
        daily.restore(self.db,self.target)
        self.assertEqual(self.db.execute("SELECT payload FROM listings").fetchone()[0],self.raw)

    def test_check_bundled_snapshot_without_local_files(self):
        with patch("forge.daily.watchlist.configure",side_effect=AssertionError), \
                patch("forge.catalog.fetch",side_effect=AssertionError):
            data=daily.check_public(catalog.ROOT/"data/starter.json")
        self.assertTrue(data["jobs"])
        self.assertFalse(data["custom"])
        self.assertTrue(all(j["url"].startswith("https://") for j in data["jobs"]))
