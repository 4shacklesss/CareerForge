"""Reference outputs come from the real feed adapter and SQLite transition code."""
from contextlib import closing, redirect_stdout
from io import StringIO
import json
import sys
import unittest
from unittest.mock import patch

from forge import catalog, feeds, sync_lab as sl


class SyncLab(unittest.TestCase):
    def test_controlled_cases_change_only_one_input_and_call_real_code_offline(self):
        expected={
            "scan":["hold","missing","withdrawn"],"boundary":["hold","hold","returned"],
            "roster":["hold","returned","missing"],"shelf":["withdrawn","hold","returned"],
            "delivery":["hold","returned","hold"],"recheck":["hold","hold","returned"],
            "rescan":["returned","hold","missing"],"repeat":["hold","withdrawn","hold"]}
        original=catalog.connect
        def check_db(path):
            self.assertEqual(path,":memory:")
            return original(path)
        sl.simulate.cache_clear()
        with patch.object(feeds,"build_opener",side_effect=AssertionError("network access")), \
                patch.object(catalog,"connect",side_effect=check_db) as used:
            groups=sl.build()
        self.assertGreater(used.call_count,30)
        self.assertEqual(set(groups),set(expected))
        for key,g in groups.items():
            self.assertEqual([r["reference"]["original"] for r in g["rows"]],expected[key])
            for r in g["rows"]:
                before=r["inputs"]["original"]
                for mode in ("masked","changed"):
                    self.assertEqual(sum(v!=r["inputs"][mode][k] for k,v in before.items()),1)
                for mode,trace in r["traces"].items():
                    self.assertTrue(trace["sameFirst"])
                    self.assertEqual(trace["events"],[] if r["reference"][mode]=="hold" else [r["reference"][mode]])
                    if r["inputs"][mode]["quality"]!="ok":
                        self.assertEqual(trace["source"],"failed")
                        self.assertFalse(trace["committed"] or trace["seenNow"])

    def test_interruption_does_not_commit_a_valid_detail_or_erase_the_old_row(self):
        result=sl.recovery()
        a,b,c=[result[k] for k in ("before","failed","again")]
        self.assertEqual([a["count"],b["count"],c["count"]],[2,2,3])
        self.assertTrue(a["committed"] and c["committed"])
        self.assertFalse(a["extra"] or b["extra"] or b["committed"])
        self.assertTrue(c["extra"] and c["sameFirst"] and c["seenNow"])
        self.assertEqual(b["detailReads"],2)
        self.assertEqual(b["events"],[])
        self.assertEqual(c["events"],[])
        self.assertEqual((a["state"],b["state"],c["state"]),("live",)*3)

    def test_drop_threshold_is_directional_and_same_day_retries_keep_it(self):
        self.assertEqual(sl.simulate(base=20,count=5)["source"],"drop")
        self.assertEqual(sl.simulate(base=19,count=4)["events"],["missing"])
        self.assertEqual(sl.simulate(prior="earlier",base=20,count=5,listed=True)["events"],["returned"])
        with closing(catalog.connect(":memory:")) as db:
            sl.scan(db,1,20)
            for hour in [9,15]:
                row=sl.scan(db,2,5,False,hour=hour)
                self.assertEqual(row["source"],"drop")
                self.assertEqual(row["events"],[])
                self.assertTrue(row["committed"])

    def test_reproduction_commands(self):
        def run(*args):
            out=StringIO()
            with patch.object(sys,"argv",["sync_lab",*args]),redirect_stdout(out):
                sl.main()
            return out.getvalue()
        self.assertEqual(json.loads(run("--recovery")),sl.recovery())
        text=run("--case","shelf")
        self.assertEqual(text.count(" -> "),9)
        self.assertIn("withdrawn",text)
        self.assertRaises(ValueError,sl.simulate,prior="unknown")
        self.assertRaises(ValueError,sl.response,5,False,"unknown",[])
