from contextlib import closing
import unittest

from forge import catalog, feeds, screening
from test_catalog import board, post
from test_feeds import ash, lever

FIRST="2026-12-26T16:00:00Z"
LATER="2026-12-27T16:00:00Z"


class PublicationDates(unittest.TestCase):
    def test_only_use_the_corresponding_provider_field(self):
        fields=dict(first_published="2026-12-01T23:00:00-05:00",updated_at="2026-12-25T00:00:00Z",
                    createdAt=1234567890000,publishedAt="2026-12-21T00:05:01.123+00:00")
        self.assertEqual(feeds.publication_day(fields,"gh"),"2026-12-01")
        self.assertEqual(feeds.publication_day(fields,"ash"),"2026-12-21")
        self.assertIsNone(feeds.publication_day(fields,"lv"))
        self.assertIsNone(feeds.publication_day({"updated_at":LATER},"gh"))
        self.assertIsNone(feeds.publication_day({"first_published":FIRST},"ash"))
        normalized=feeds.adapt("ash-linear",dict(ash(),**fields))
        self.assertEqual(normalized["publishedAt"],fields["publishedAt"])
        self.assertNotIn("first_published",normalized)
        lever_job=feeds.adapt("lv-palantir",dict(lever(123),**fields))
        self.assertNotIn("first_published",lever_job)
        self.assertNotIn("publishedAt",lever_job)

    def test_same_id_republished_is_an_update_and_does_not_reset_discovery(self):
        with closing(catalog.connect(":memory:")) as db:
            def read(start,stamp):
                raw=feeds.adapt("ash-linear",dict(ash(),publishedAt=stamp))
                return catalog.apply_board(db,"ash-linear",board(raw),start)
            read(FIRST,"2026-11-14T20:01:00Z")
            batch=read(LATER,"2026-12-26T18:03:00Z")
            job=catalog.snapshot(db)["jobs"][0]
            self.assertEqual(job["first"],FIRST)
            self.assertEqual(job["last"],LATER)
            self.assertEqual(job["published"],"2026-12-26")
            self.assertEqual(db.execute("SELECT kind FROM events ORDER BY observed").fetchall(),[("baseline",),("updated",)])
            row=screening.inspect("ash-linear",feeds.SITES["ash-linear"],batch)
            self.assertEqual(row["checked"]["published"],1)
            self.assertEqual(row["unverified"],[])
            batch[1][job["id"]]["published"]="2026-12-23"
            other=screening.inspect("ash-linear",feeds.SITES["ash-linear"],batch)
            self.assertEqual(other["unverified"],[{"id":job["id"],"field":"published"}])
            read("2026-12-28T16:00:00Z","2026-12-26T21:03:00Z")
            self.assertEqual(db.execute("SELECT count(*) FROM events").fetchone()[0],2)

    def test_invalid_missing_and_first_acquisition_never_create_a_false_update(self):
        for value in [False,None,123,{},[],LATER+"abc","2027-02-30","2026-12-28T25:00:00Z","2026-12-28 garbage"]:
            self.assertIsNone(feeds.publication_day(dict(first_published=value),"gh"))
        with closing(catalog.connect(":memory:")) as db:
            def read(start,**fields):
                catalog.apply_board(db,"stripe",board(dict(post(107),**fields)),start)
                return catalog.snapshot(db)["jobs"][0]
            a=read(FIRST,updated_at=FIRST)
            self.assertNotIn("published",a)
            b=read(LATER,first_published="2026-10-08")
            self.assertEqual(b["published"],"2026-10-08")
            c=read("2026-12-28T16:00:00Z")
            self.assertNotIn("published",c)
            self.assertEqual(db.execute("SELECT kind FROM events").fetchall(),[("baseline",)])
