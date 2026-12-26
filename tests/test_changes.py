import unittest
from forge.catalog import connect, refresh, snapshot
from test_catalog import post, board
from test_feeds import uid, ash
from forge.feeds import download


class ChangeTests(unittest.TestCase):
    def setUp(self):
        self.db=connect(":memory:")
        self.addCleanup(self.db.close)

    def run_day(self, date, response, key="stripe"):
        refresh(self.db,[key],lambda _: response,date)
        data=snapshot(self.db)
        return data["reports"][0],data["jobs"]

    def test_initial_and_new_have_distinct_meaning_and_repeated_runs_are_idempotent(self):
        r,j=self.run_day("2026-12-01",board(post()))
        self.assertEqual(r["events"],{"baseline":["stripe:12"]})
        for _ in range(2):
            r,j=self.run_day("2026-12-02",board(post(),post(13),post(13)))
        self.assertEqual(r["attempts"],2)
        self.assertEqual(r["duplicates"],1)
        self.assertEqual(r["events"],{"new":["stripe:13"]})
        self.assertEqual(len(j),2)
        self.assertEqual(j[0]["related"],["stripe:13"])

    def test_missing_requires_two_complete_days_and_can_reopen(self):
        self.run_day("2026-12-01",board(post()))
        for _ in range(2):
            r,j=self.run_day("2026-12-02",board(post(14,title="Account Manager")))
        self.assertEqual(r["events"],{"missing":["stripe:12"]})
        self.assertFalse(j[0]["withdrawn"])
        r,j=self.run_day("2026-12-03",{})
        self.assertEqual(r["failed"],1)
        self.assertFalse(j[0]["withdrawn"])
        r,j=self.run_day("2026-12-04",board(post(14,title="Account Manager")))
        self.assertEqual(r["events"],{"withdrawn":["stripe:12"]})
        self.assertTrue(j[0]["withdrawn"])
        r,j=self.run_day("2026-12-05",board(post(text="Changed Python requirements.")))
        self.assertEqual(r["events"],{"returned":["stripe:12"],"updated":["stripe:12"]})
        self.assertFalse(j[0]["withdrawn"])
        self.assertIsNone(j[0]["missing"])
        self.assertEqual(j[0]["first"],"2026-12-01")

    def test_uuid_survives_roundtrip_and_update(self):
        d=download("ash-linear",lambda _:{"jobs":[ash()]})
        for day in ("2026-12-01","2026-12-02"):
            r,j=self.run_day(day,d,"ash-linear")
        self.assertEqual(len(j),1)
        self.assertEqual(j[0]["key"],"ash-linear:"+uid(1))
        self.assertEqual(j[0]["url"],ash()["jobUrl"])
        self.assertEqual(r["events"],{})

    def test_failure_between_rows_rolls_back_events_and_data(self):
        self.run_day("2026-12-01",board(post()))
        r,j=self.run_day("2026-12-02",board(post(13),post(18,text=34)))
        self.assertEqual(r["events"],{})
        self.assertEqual(r["failed"],1)
        self.assertEqual([x["id"] for x in j],[12])

    def test_similar_titles_in_different_cities_or_companies_are_not_duplicates(self):
        self.run_day("2026-12-01",board(post(),post(13,where="Seattle, WA")))
        _,j=self.run_day("2026-12-01",board(post()),"figma")
        self.assertEqual(len(j),3)
        self.assertTrue(all("related" not in x for x in j))

    def test_large_drop_preserves_old_listings_and_accepts_positive_evidence(self):
        full=board(post(),*(post(i,title="Designer") for i in range(100,119)))
        self.run_day("2026-12-01",full)
        for _ in range(2):
            r,j=self.run_day("2026-12-02",board(post(19)))
            self.assertEqual(r["drops"],{"stripe":{"before":20,"now":1}})
            self.assertEqual(r["events"],{"new":["stripe:19"]})
            self.assertTrue(all(row["missing"] is None for row in j))
            self.assertEqual(j[0]["last"],"2026-12-01")
        r,j=self.run_day("2026-12-03",{})
        self.assertEqual(r["failed"],1)
        r,j=self.run_day("2026-12-04",board(post(19)))
        self.assertEqual(r["drops"],{})
        self.assertEqual(r["events"],{"missing":["stripe:12"]})
        r,j=self.run_day("2026-12-05",board(post(19)))
        self.assertEqual(r["events"],{"withdrawn":["stripe:12"]})

    def test_drop_never_confirms_prior_missing_and_healthy_data_recovers(self):
        other=[post(i,title="Designer") for i in range(100,120)]
        self.run_day("2026-12-01",board(post(),*other))
        self.run_day("2026-12-02",board(*other))
        r,j=self.run_day("2026-12-03",board(*other[:5]))
        self.assertFalse(j[0]["withdrawn"])
        self.assertIn("stripe",r["drops"])
        r,j=self.run_day("2026-12-03",board(post(),*other))
        self.assertEqual(r["drops"],{})
        self.assertEqual(r["events"],{"returned":["stripe:12"]})
        self.assertIsNone(j[0]["missing"])
