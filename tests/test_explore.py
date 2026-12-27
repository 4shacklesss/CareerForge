from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from forge import catalog, daily, directory, health, records
from test_directory import candidate, candidates, public
from test_offline_flow import read_page


class Explore(unittest.TestCase):
    def setUp(self):
        root=TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.folder=Path(root.name)
        self.local=self.folder/".local"
        self.local.mkdir()
        self.path=self.local/"jobs.sqlite"
        self.when=datetime(2027,1,6,17,0)
        self.day=self.when.date()
        with closing(catalog.connect(self.path)) as db:
            catalog.seed(db)
        self.pool=candidates(*("Example"+str(i) for i in range(38)))
        self.calls=[]

    def run_extra(self,load=None,day=0,code=0):
        def get(key):
            self.assertIn(key,self.pool)
            self.calls.append(key)
            return load(key) if load else public("Other "+key,title="Designer")
        with patch.object(directory,"pool",return_value=self.pool):
            result=daily.build(self.folder,"explore",now=self.when+timedelta(days=day),loader=get)
        self.assertEqual(result,code)
        return read_page(self.folder)

    def test_new_board_is_saved_once_without_running_or_suppressing_daily(self):
        key=candidate("Example0")
        def get(board):
            return public("First Board") if board==key else public("Other Board",title="Account Executive")
        data=self.run_extra(get)
        self.assertEqual(self.calls,list(self.pool)[:8])
        self.assertEqual(data["reports"],[])
        self.assertEqual(data["discovery"]["lastExplore"],dict(day=self.day.isoformat(),tried=8,
                         boards=[key],seen=8,matches=1,failures=0,limited=False))
        jobs=[j for j in data["jobs"] if j["board"]==key]
        self.assertEqual(len(jobs),1)
        self.assertTrue(jobs[0]["discovered"])
        with closing(catalog.connect(self.path)) as db:
            self.assertTrue(daily.due(db,self.when,8))
            self.assertEqual(directory.reserved(db,self.day),0)
            self.assertEqual(len(directory.select(db,self.pool,self.day)),3)
            self.assertEqual(db.execute("SELECT kind FROM events WHERE board=?",(key,)).fetchall(),[("baseline",)])
            with patch.object(directory,"pool",return_value=self.pool):
                self.assertTrue(health.matches_source(self.folder/"CareerForge.html",catalog.snapshot(db)))
            with patch.object(directory,"pool",return_value={}):
                self.assertFalse(health.matches_source(self.folder/"CareerForge.html",catalog.snapshot(db)))
            self.assertEqual([row["slug"] for row in data["discovery"]["upcoming"]],
                             [f"Example{i}" for i in range(8,16)])
        self.run_extra(get)
        self.assertEqual(self.calls,list(self.pool)[:16])
        self.calls.clear()
        with patch.object(directory,"pool",return_value={}):
            self.assertEqual(daily.build(self.folder,"daily",now=self.when,boards=[],
                                        loader=lambda k:self.calls.append(k) or get(k)),0)
        self.assertEqual(self.calls,[key])
        self.assertEqual(read_page(self.folder)["reports"][0]["events"]["baseline"],[key+":10"])

    def test_extra_slots_are_distinct_and_recover_next_day(self):
        for _ in range(4):
            day=self.run_extra()
        self.assertEqual(len(self.calls),24)
        self.assertEqual(len(set(self.calls)),24)
        self.assertEqual(day["discovery"]["lastExplore"]["tried"],24)
        self.assertEqual(len(day["discovery"]["recent"]),12)
        with closing(catalog.connect(self.path)) as db:
            self.assertFalse(directory.available(db,self.day,True))
            self.assertEqual(directory.available(db,self.day,False),3)
        self.run_extra(day=1)
        self.assertEqual(self.calls,list(self.pool)[:32])
        # The first 24 were complete but empty. They are not retried tomorrow.

    def test_pause_and_rate_limit_survive_a_second_click(self):
        flag=self.folder/"Discovery.off"
        flag.touch()
        self.assertFalse(self.run_extra()["discovery"]["enabled"])
        self.assertFalse(self.calls)
        flag.unlink()
        def rate_limit(board):
            raise HTTPError("https://example.test",429,"retry later",None,None)
        report=self.run_extra(rate_limit,code=1)["discovery"]
        self.assertTrue(report["lastExplore"]["limited"])
        self.assertEqual(report["recent"][0]["note"],"limit")
        self.assertTrue(report["recent"][0]["extra"])
        self.run_extra()
        self.assertEqual(len(self.calls),1)
        self.run_extra(day=1)
        self.assertEqual(self.calls,list(self.pool)[:9])

    def test_interrupt_and_publication_failure_do_not_lose_adopted_sources(self):
        def stop(board):
            if len(self.calls)>1:
                raise KeyboardInterrupt
            return public("Example Source")
        with self.assertRaises(KeyboardInterrupt):
            self.run_extra(stop)
        self.assertTrue((self.local/"pending-report").exists())
        daily.repair_page(self.folder)
        report=read_page(self.folder)["discovery"]["lastExplore"]
        self.assertEqual((report["tried"],report["failures"],report["matches"]),(2,1,1))
        with patch.object(daily,"publish",side_effect=PermissionError):
            with self.assertRaises(PermissionError):
                self.run_extra()
        daily.repair_page(self.folder)
        self.assertEqual(self.calls,list(self.pool)[:10])
        self.assertEqual(read_page(self.folder)["discovery"]["lastExplore"]["tried"],10)

    def test_failed_admission_rolls_back_listing_observations_and_promoted_name(self):
        self.pool=candidates("SyntheticTeam")
        with patch.object(records,"stored",side_effect=ValueError("bad structured field")):
            data=self.run_extra(lambda _:public("Fake Name"),code=1)
        self.assertEqual(data["discovery"]["tracked"],[])
        self.assertEqual(data["discovery"]["recent"][0]["result"],"error")
        self.assertEqual(data["discovery"]["recent"][0]["note"],"invalid")
        with closing(catalog.connect(self.path)) as db:
            for table in ("listings","syncs","observations","events"):
                self.assertFalse(db.execute("SELECT 1 FROM "+table+" WHERE board=?",(self.calls[0],)).fetchone())
            health.validate_database(db)
            with self.assertRaises(ValueError):
                catalog.apply_board(db,"stripe",public(),"2027-01-06",outer_transaction=True)

    def test_exploration_and_daily_budget_are_distinct_in_either_order(self):
        with closing(catalog.connect(self.path)) as db:
            directory.discover(db,self.day,self.pool,catalog.is_target,lambda _:public(title="Designer"))
            self.assertEqual(directory.reserved(db,self.day),3)
            self.assertEqual(directory.available(db,self.day,True),8)
        self.run_extra()
        self.assertEqual(self.calls,list(self.pool)[3:11])
        with closing(catalog.connect(self.path)) as db:
            self.assertEqual(directory.reserved(db,self.day),3)
            self.assertFalse(directory.select(db,self.pool,self.day))
            self.assertEqual(directory.available(db,self.day,True),8)
