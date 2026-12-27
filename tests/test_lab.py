"""The practice panel must be independently reproducible without live board state."""
from contextlib import redirect_stdout
from io import StringIO
import json
import sys
import unittest
from unittest.mock import patch

from forge import catalog, feeds, lab, sync_lab


class OfflineLab(unittest.TestCase):
    def test_lessons_have_fixed_outcomes_and_each_control_keeps_the_same_id(self):
        expected={
            "origin":["intern","skip","grad"],"conflict":["skip","skip","grad"],
            "transfer":["skip","intern","skip"],"alternate":["skip","grad","intern"],
            "handoff":["skip","grad","skip"],
            "recall":["skip","grad","skip"],"review":["skip","intern","skip"],
        }
        with patch.object(feeds,"get_json",side_effect=AssertionError("unwanted network access")):
            groups=lab.build()
        self.assertEqual(set(groups),set(expected))
        for key,group in groups.items():
            provider=group["provider"]
            self.assertEqual([row["reference"]["original"] for row in group["rows"]],expected[key])
            for row in group["rows"]:
                original=[]
                for mode,values in lab.variants(provider,row["values"]).items():
                    board,post=lab.fixture(provider,row,values)
                    original.append((board,post["id"],post["title"],post["location"],post.get("content")))
                    job=catalog.extract(board,post,"")
                    self.assertEqual(row["reference"][mode],job["kind"] if job else "skip")
                self.assertEqual(original,[original[0]]*3)
        self.assertTrue(all(r["reference"]["masked"]=="skip" for r in groups["origin"]["rows"]))
        self.assertEqual(groups["conflict"]["rows"][0]["reference"]["masked"],"intern")

    def test_database_probe_is_real_in_memory_reconciliation(self):
        with patch.object(catalog,"connect",wraps=catalog.connect) as connection, \
             patch.object(catalog,"apply_board",wraps=catalog.apply_board) as update, \
             patch.object(feeds,"get_json",side_effect=AssertionError):
            result=lab.reconcile()
        connection.assert_called_once_with(":memory:")
        self.assertEqual(update.call_count,2)
        self.assertEqual(result["key"],"janestreet:8599644002")
        self.assertEqual(result["before"],dict(count=2,kind="intern",events=["baseline"],related=0))
        self.assertEqual(result["after"],dict(count=2,kind="grad",events=["updated"],related=1))
        self.assertTrue(result["sameDigest"] and result["sameFirst"])
        self.assertEqual(lab.reconcile(),result)

    def test_public_bundle_is_deterministic_and_independent_of_the_starter(self):
        self.assertEqual(json.loads(lab.bundle()),dict(sets={**lab.build(),**sync_lab.build()},
                                                      change=lab.reconcile(),recovery=sync_lab.recovery()))
        self.assertNotIn("<",lab.bundle())
        self.assertNotIn("careerforge:v1",lab.bundle())
        body=catalog.document({"jobs":[]})
        self.assertIn(lab.bundle(),body)
        self.assertNotIn("/*CASES*/",body)
        self.assertNotIn("/*DIVE_",body)

    def test_offline_cli_runs_one_variant_or_a_database_probe(self):
        def invoke(*flags):
            out=StringIO()
            with patch.object(sys,"argv",["lab",*flags]),redirect_stdout(out):
                lab.main()
            return out.getvalue()
        output=invoke("--case","origin","--mode","masked")
        self.assertEqual(output.count("-> skip"),3)
        self.assertNotIn("-> intern",output)
        self.assertEqual(json.loads(invoke("--reconcile")),lab.reconcile())
