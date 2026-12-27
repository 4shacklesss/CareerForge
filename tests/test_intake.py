"""A recorded correction and a new posting are different facts."""
from contextlib import closing
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from forge import catalog, changes, intake


class IntakeTests(unittest.TestCase):
    def test_only_matching_successful_board_checks_prove_batch_intake(self):
        with closing(catalog.connect(":memory:")) as db:
            day="2026-11-10"
            initial=day+"T12:00:00+00:00"
            retry=day+"T13:00:00+00:00"
            db.executemany("INSERT INTO runs VALUES(?,?,?,?,?,?)",[
                (1,day,initial,initial,2,"daily"),(2,day,retry,retry,1,"retry")])
            changes.check(db,1,"a",25,2)
            changes.check(db,1,"b",error="TimeoutError")
            changes.check(db,2,"b",20,1)
            db.executemany("INSERT INTO events VALUES(?,?,?,?,?)",[
                (day,"a","1","new",initial),(day,"b","2","new",initial),
                (day,"a","3","new",day+"T12:00:01+00:00"),(day,"b","4","new",retry),
                (day,"a","5","baseline",initial),(day,"c","6","new",initial)])
            before=db.total_changes
            report=changes.reports(db)[0]
            self.assertEqual(set(report["captured"]),{"a:1","b:4"})
            self.assertEqual(len(report["events"]["new"]),5)
            self.assertEqual(report["events"]["baseline"],["a:5"])
            self.assertEqual(before,db.total_changes)

    def test_audit_keys_are_exact_and_closed(self):
        observation=["board:1","2026-12-26T08:00:00+00:00"]
        with TemporaryDirectory() as temp:
            path=Path(temp)/"intake.json"
            def check(**patch):
                batch=dict(kind="replay",version="0.31",records=[observation])
                path.write_text(json.dumps([{**batch,**patch}]),encoding="utf8")
                return intake.proof(path)
            self.assertEqual(check()[tuple(observation)],{"version":"0.31","kind":"replay"})
            for patch in [dict(version="note"),dict(kind="probably"),dict(records=[observation]*2),
                          dict(records=[["board:1","2026-12-26"]]),dict(unexpected="x")]:
                with self.subTest(patch=patch),self.assertRaises(ValueError):
                    check(**patch)

    def test_observing_a_known_key_later_does_not_inherit_a_replay_label(self):
        board,pid="gofundme",1
        seen="2026-12-15T12:00:00+00:00"
        entry={"kind":"review","version":"0.22"}
        audit={(f"{board}:{pid}",seen):entry}
        with closing(catalog.connect(":memory:")) as db,patch.object(intake,"proof",return_value=audit):
            job=dict(board=board,id=int(pid),title="Intern",kind="intern",location="US")
            db.execute("INSERT INTO listings VALUES(?,?,?,?,?,NULL)",(board,pid,json.dumps(job),seen,seen))
            self.assertEqual(catalog.snapshot(db)["jobs"][0]["intakeProof"],entry)
            db.execute("UPDATE listings SET first_seen=?,last_seen=?",("2026-12-29","2026-12-29"))
            self.assertNotIn("intakeProof",catalog.snapshot(db)["jobs"][0])
