import contextlib
import io
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from forge import __main__ as cli
from forge import catalog, feeds, screening, watchlist
from test_catalog import board, post


NOW="2027-01-06T16:00:00+00:00"


class ScreeningTests(unittest.TestCase):
    def setUp(self):
        self.db=catalog.connect(":memory:")
        self.addCleanup(self.db.close)
        folder=TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root=Path(folder.name)
        self.local=self.root/".local"
        self.local.mkdir()

    def test_one_network_response_per_board_and_no_admission_from_review(self):
        calls=[]
        def load(key):
            calls.append(key)
            if key=="figma":
                raise TimeoutError("private error message")
            raw=post(50,title="ML Engineer Intern",text="Do not copy this description.")
            raw["absolute_url"]="https://example.test/foreign"
            return board(raw,raw,post(51,title="Software Engineer, Campus"),
                         post(52,title="Backend Engineer Intern",text="Build backend APIs."),
                         post(53,title="Senior Software Engineer I"),post(54,title="Accounting Intern"))
        review=screening.Review()
        errors=catalog.refresh(self.db,["stripe","figma"],load,now=NOW,review=review)
        self.assertEqual(errors,{"figma":"TimeoutError"})
        self.assertCountEqual(calls,["stripe","figma"])
        data=review.report()
        self.assertEqual(data["failed"],["figma"])
        self.assertEqual(data["unreadable"],[])
        one=data["sources"]["stripe"]
        self.assertEqual(one["seen"],5)
        self.assertEqual(one["retained"],1)
        self.assertEqual(one["excluded"],{"role":2,"level":1,"senior":1})
        self.assertEqual(one["checked"]["areaEvidence"],1)
        self.assertEqual([(x["id"],x["reason"]) for x in one["candidates"]],[(50,"role"),(51,"level")])
        self.assertEqual(one["candidates"][0]["url"],feeds.job_url("stripe",50))
        self.assertEqual([j["id"] for j in catalog.snapshot(self.db)["jobs"]],[52])
        report=json.dumps(data)
        for forbidden in ["Do not copy","Build backend APIs.","private error message","foreign"]:
            self.assertNotIn(forbidden,report)

    def test_personal_board_not_included_in_report_or_error_summary(self):
        name="private-board"
        path=self.root/"Watch.txt"
        path.write_text("https://job-boards.greenhouse.io/"+name,encoding="utf8")
        watchlist.configure(self.db,path)
        key=watchlist.key("gh",name)
        for value in [board(post(77)),board()]:
            review=screening.Review()
            catalog.refresh(self.db,[key],lambda _:value,now=NOW,review=review)
            self.assertNotIn(name,json.dumps(review.report()))
            self.assertFalse(review.sources or review.failed or review.unreadable)
            review.publish(self.local)
            self.assertEqual(list(self.local.iterdir()),[])

    def test_candidate_guards_limited_metadata_and_sample_cap(self):
        for title,location in [("Software Developer Co-op","Toronto, Canada"),("Director, Software Engineering Intern","USA"),
                               ("Design Intern","New York, NY"),("Marketing Co-op","Boston, MA"),
                               ("Software Developer Co-op "+"jobs"+"@example.test","Seattle, WA")]:
            self.assertIsNone(screening.excluded(post(1,title=title,where=location))[1])
        pending=post(1,title="Software Engineer Intern",where="In-Office")
        self.assertEqual(screening.excluded(pending)[1]["reason"],"location")
        pending.update(offices=[{"location":"London, United Kingdom"}])
        self.assertIsNone(screening.excluded(pending)[1])
        sample={i:post(i,title="ML Engineer Intern") for i in range(1,31)}
        row=screening.inspect("stripe",feeds.SITES["stripe"],(sample,{}))
        self.assertEqual(row["excluded"]["role"],30)
        self.assertEqual(len(row["candidates"]),screening.MAX_CANDIDATES)
        self.assertEqual(len(row["candidates"])+row["omitted"],30)

    def test_proof_must_come_from_the_declared_field(self):
        p=post(1,title="ML Intern",text="Something else. Build backend APIs. Hybrid. Deadline 2027-01-01.")
        p["application_deadline"]="2027-01-02"
        p["boardFields"]={"workplace":"OnSite","pay":[{"low":"50"}]}
        p["sections"]=[("What you will do",p["content"]),("Qualification","Something else.")]
        job=dict(title=p["title"],location="Seattle, WA",quote="Something else.",
            technical=[{"quote":"Build backend APIs.","headingSource":"list","heading":"Qualification"}],
            deadline={"evidence":[{"quote":"2027-01-01","source":"field"}]},
            boardPay=[{"low":"51"}],
            degree={"evidence":[{"source":"title","quote":"ML Intern"}]},
            workplace={"evidence":[{"quote":"Hybrid","source":"field"}]},
            areaEvidence=[{"quote":"Build backend APIs.","lead":"Example projects"}])
        result=dict(screening.evidence(job,p))
        self.assertTrue(all(result[k] for k in ["quote","technical","areaEvidence","degree"]))
        self.assertFalse(any(result[k] for k in ["technical.heading","workplace","deadline","boardPay","areaEvidence.lead"]))
        job["workplace"]["evidence"]=[{"quote":"Seattle","source":"location"}]
        self.assertFalse(dict(screening.evidence(job,p))["workplace"])
        job["technical"][0]["heading"]="What you will do"
        self.assertTrue(dict(screening.evidence(job,p))["technical.heading"])
        job.update(changed=True)
        self.assertFalse(list(screening.evidence(job,p)))

    def test_review_failure_does_not_relabel_or_retry_the_source(self):
        review=screening.Review()
        with patch.object(screening,"inspect",side_effect=RuntimeError("private traces")):
            errors=catalog.refresh(self.db,["stripe"],lambda key:board(post()),now=NOW,review=review)
        self.assertFalse(errors)
        self.assertEqual(review.unreadable,["stripe"])
        self.assertNotIn("private traces",json.dumps(review.report()))
        self.assertTrue(catalog.snapshot(self.db)["jobs"])
        self.assertEqual(self.db.execute("SELECT successful,error FROM syncs").fetchone(),(NOW,None))
        with patch.object(Path,"write_bytes",side_effect=PermissionError("private path")),contextlib.redirect_stdout(io.StringIO()) as out:
            review.publish(self.local)
        self.assertNotIn("private path",out.getvalue())
        self.assertEqual(list(self.local.iterdir()),[])

    def test_existing_report_not_replaced_and_nothing_written_if_not_due(self):
        review=screening.Review()
        review.publish(self.local)
        self.assertEqual(list(self.local.glob("*.json")),[])
        catalog.refresh(self.db,["stripe"],lambda key:board(post()),now=NOW,review=review)
        review.publish(self.local)
        review.publish(self.local)
        files=list(self.local.glob("screening-*.json"))
        self.assertEqual(len(files),2)
        self.assertTrue(all(json.loads(p.read_text(encoding="utf8"))==review.report() for p in files))
        self.assertEqual(list(self.local.glob("*.tmp")),[])

    def test_cli_review_is_explicit_and_only_applies_to_one_shot_refreshes(self):
        with patch.object(cli,"ROOT",self.root),patch.object(cli,"build",return_value=0) as build:
            for command in ["--daily","--refresh"]:
                with patch.object(sys,"argv",["forge",command,"--review-screening"]):
                    self.assertEqual(cli.main(),0)
                self.assertIsInstance(build.call_args.kwargs.get("review"),screening.Review)
                with patch.object(sys,"argv",["forge",command]):
                    self.assertEqual(cli.main(),0)
                self.assertNotIn("review",build.call_args.kwargs)
            for command in ["--watch","--doctor","--repair-page","--startup"]:
                with patch.object(sys,"argv",["forge",command,"--review-screening"]),contextlib.redirect_stderr(io.StringIO()):
                    with self.assertRaises(SystemExit) as err:
                        cli.main()
                self.assertEqual(err.exception.code,2)
