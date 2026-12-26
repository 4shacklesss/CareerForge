"""Offline-only coverage of monitored sources, backed by synthetic responses."""
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from forge import watchlist
from forge.catalog import connect
from forge.daily import build, export_public
from forge.feeds import SITES, fetch, job_url
from test_catalog import board, post
from test_feeds import ash, lever, uid
from test_offline_flow import read_page


class WatchlistTests(unittest.TestCase):
    def setUp(self):
        folder=TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root=Path(folder.name)
        self.day=datetime(2027,1,6,10)
        self.path=self.root/"Watch.txt"
        self.log=[]
        self.fail=set()

    def run_batch(self, offset=0, mode="daily"):
        def loader(key):
            self.log.append(key)
            if key in self.fail:
                raise TimeoutError("offline fixture")
            return board(post(801))
        self.log.clear()
        build(self.root,mode,boards=["gofundme"],loader=loader,now=self.day+timedelta(days=offset),
              include_directory=False)
        return read_page(self.root)

    def test_only_public_ats_urls(self):
        for link in ["http://jobs.lever.co/abc","https://jobs.lever.co.evil.test/abc",
                     "https://jobs.lever.co@evil.test/abc","https://jobs.lever.co/../abc",
                     "https://jobs.lever.co/%2e%2e","https://boards.greenhouse.io/a/settings",
                     "https://jobs.ashbyhq.com/abc/xyz","file:///Watch.txt","https://jobs.lever.co//"]:
            with self.assertRaises(ValueError):
                watchlist.parse(link)
        self.assertEqual(watchlist.parse("https://jobs.lever.co/Example/"+uid(2)+"/apply"),("lv","Example"))

    def test_canonical_requests_three_platforms_and_no_forwarded_query(self):
        db=connect(":memory:")
        self.addCleanup(db.close)
        self.path.write_text("https://jobs.ashbyhq.com/ExampleOrg?token=discard\n"
                             "https://jobs.lever.co/SampleOrg/"+uid(3)+"\n"
                             "https://boards.greenhouse.io/ExampleCo/jobs/123#discard",encoding="utf8")
        watchlist.configure(db,self.path)
        sites=watchlist.sites(db)
        requests=[]
        def fixture(url):
            requests.append(url)
            if "ashbyhq.com" in url:
                return {"jobs":[dict(ash(3),jobUrl=job_url("xash-exampleorg",uid(3),sites))]}
            if "lever.co" in url:
                return [dict(lever(3),hostedUrl=job_url("xlv-sampleorg",uid(3),sites))]
            return board(post(33))
        for key in watchlist.select(db,self.day.date()):
            self.assertEqual(fetch(key,read=fixture,sites=sites)["meta"]["total"],1)
        self.assertCountEqual(requests,["https://boards-api.greenhouse.io/v1/boards/ExampleCo/jobs?content=true",
                                       "https://api.lever.co/v0/postings/SampleOrg?mode=json&skip=0&limit=100",
                                       "https://api.ashbyhq.com/posting-api/job-board/ExampleOrg?includeCompensation=false"])
        self.assertNotIn("xlv-sampleorg",SITES)
        with self.assertRaises(ValueError):
            export_public(db,self.root/"should-not-exist.json")

    def test_duplicate_urls_pause_resume_and_keep_old_records(self):
        url="https://job-boards.greenhouse.io/ExampleCo/jobs/123?utm_source=discard"
        self.path.write_text(url+"\nhttps://boards.greenhouse.io/exampleco/\n"
                             "https://job-boards.greenhouse.io/stripe\ninvalid",encoding="utf8")
        initial=self.run_batch()
        self.assertEqual(initial["watchInfo"],{"duplicates":2,"rejected":1})
        self.assertCountEqual(self.log,["gofundme","xgh-exampleco"])
        self.assertIn("xgh-exampleco:801",initial["reports"][0]["events"]["baseline"])
        self.assertNotIn("discard",(self.root/"CareerForge.html").read_text(encoding="utf8").split('id="feed"')[1].split("</script>")[0])
        self.path.write_text("",encoding="utf8")
        paused=self.run_batch(1)
        self.assertEqual(self.log,["gofundme"])
        job=next(j for j in paused["jobs"] if j["board"]=="xgh-exampleco")
        self.assertTrue(job["paused"])
        self.assertIsNone(job["missing"])
        self.path.write_text(url,encoding="utf8")
        resumed=self.run_batch(2)
        self.assertIn("xgh-exampleco",self.log)
        self.assertFalse(next(j for j in resumed["jobs"] if j["key"]==job["key"]).get("paused"))
        self.assertNotIn(job["key"],resumed["reports"][0]["events"].get("new",[]))

    def test_daily_budget_failure_backoff_and_offline_build(self):
        self.path.write_text("\n".join(f"https://job-boards.greenhouse.io/Example{i}" for i in range(8)),encoding="utf8")
        self.run_batch(mode="offline")
        self.assertFalse(self.log)
        self.fail.add("xgh-example0")
        initial=self.run_batch()
        self.assertEqual(len(self.log),6)
        self.assertIsNone(initial["syncs"]["xgh-example0"]["success"])
        self.run_batch(mode="manual")
        self.assertEqual(len(self.log),5)
        self.run_batch(1)
        self.assertEqual(len(self.log),8)
        self.assertNotIn("xgh-example0",self.log)
        self.fail.clear()
        after=self.run_batch(7)
        self.assertEqual(len(self.log),9)
        self.assertTrue(after["syncs"]["xgh-example0"]["success"])

    def test_unreadable_watchlist_keeps_previous_config(self):
        self.path.write_text("https://boards.greenhouse.io/ExampleOrg",encoding="utf8")
        self.run_batch()
        self.path.write_bytes(b"\x80")
        page=self.run_batch(1)
        self.assertIn("warning",page["watchInfo"])
        self.assertIn("xgh-exampleorg",self.log)
