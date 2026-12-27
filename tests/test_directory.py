"""Public directory selection, targeted promotion and daily replay without a network."""
from contextlib import closing
from datetime import datetime, timedelta
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from forge import catalog, daily, directory, feeds, watchlist
from test_catalog import board, post
from test_feeds import uid
from test_offline_flow import read_page


def candidate(s):
    return watchlist.key("gh",s)


def candidates(*slugs):
    return {candidate(s):("gh",s) for s in slugs}


def public(name="Sample Tools",pid=10,**kw):
    return board(dict(post(pid=pid,**kw),company_name=name))


class DirectoryTests(unittest.TestCase):
    def test_trim_spacing_but_not_control_characters_on_public_names(self):
        def check(data,sites=None):
            return directory.evaluate("xgh-newco","gh","newco",data,sites or {},catalog.is_target)
        self.assertEqual(check(public(name="  Sample Inc. ")),("Sample Inc.","tracked",1,1))
        both=board(dict(post(1),company_name="Sample Inc. "),dict(post(2),company_name="Sample Inc."))
        self.assertEqual(check(both),("Sample Inc.","tracked",2,2))
        for raw in [" \tSample",None,"\nSample","Name<"," "*25,"A"*121,"Demo - Internal Only"]:
            with self.subTest(raw=raw),self.assertRaises(ValueError):
                check(public(name=raw))
        sites={"xgh-campus":("gh","campus","Sample Campus - Website")}
        duplicate=public(name="Sample Campus - External, Not Advertised")
        self.assertEqual(check(duplicate,sites)[1],"duplicate")
        with self.assertRaises(ValueError):
            check(duplicate)
        self.assertEqual(check(public(name="Another Campus - Website"),sites)[1],"tracked")

    def setUp(self):
        root=TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.folder=Path(root.name)
        self.now=datetime(2027,1,12,9)
        self.day=self.now.date()
        self.db=catalog.connect(":memory:")
        self.addCleanup(self.db.close)
        self.items=candidates("CampusJobs","OtherRoles","BadFeed","NextBoard","ExtraBoard")
        self.calls=[]

    def load(self,key):
        self.calls.append(key)
        if key==candidate("CampusJobs"):
            return public()
        if key==candidate("OtherRoles"):
            return public("Other",title="Software Engineer Intern",where="London, UK")
        if key==candidate("BadFeed"):
            raise TimeoutError("This must not be written to a report")
        if key=="gofundme":
            return board(post(1000413))
        return public("Extra",title="Technical Sales")

    def trial(self,items=None,loader=None):
        return directory.discover(self.db,self.day,items or self.items,catalog.is_target,loader or self.load)

    def test_collect_discards_untrusted_status_duplicates_and_disallowed_locations(self):
        good=dict(provider="greenhouse",slug="Mixed.Case",name="Key",status="ok")
        rows=[good,good.copy()]
        for item in [dict(provider="other"),dict(site="tenant"),dict(region="eu"),dict(status="dead"),
                     dict(slug="github/path"),dict(slug="foo?api"),dict(slug="DooRDashUSA"),dict(name="GoFundMe"),
                     dict(slug="Example",name="Blocked"),dict(slug="."),dict(slug="AA"),dict(slug="SalesDemo-us")]:
            rows.append({**good,**item})
        result=directory.collect(rows,["# no contact", "Greenhouse:example"])
        self.assertEqual(result,[("gh","Mixed.Case")])
        self.assertEqual(directory.collect(reversed(rows),["greenhouse:example"]),result)
        verified=directory.pool()
        self.assertGreater(len(verified),1000)
        self.assertFalse(verified.keys() & feeds.SITES.keys())
        self.assertEqual({p for p,_ in verified.values()},set(directory.PROVIDERS.values()))
        self.assertEqual(set(feeds.PLATFORMS)-set(directory.PROVIDERS.values()),{"sr"})

    def test_curated_examples_do_not_override_exclusions_or_board_case(self):
        rows=[dict(provider="greenhouse",slug="PerPay",status="ok"),
              dict(provider="greenhouse",slug="cognitiv",status="dead"),
              dict(provider="ashby",slug="sierra",status="ok",region="eu"),
              dict(provider="greenhouse",slug="Fallback",status="ok")]
        pairs=directory.release_pairs(iter(rows),iter(["GREENHOUSE:MOLOCO","greenhouse:opensesame"]))
        self.assertEqual(pairs[0],("gh","PerPay"))
        self.assertEqual(pairs[-1],("gh","Fallback"))
        self.assertEqual(sum(s.lower()=="perpay" for p,s in pairs),1)
        self.assertFalse({s.lower() for p,s in pairs}&{"moloco","opensesame","cognitiv","sierra"})
        self.assertEqual(directory.release_pairs(reversed(rows),["greenhouse:opensesame","greenhouse:moloco"]),pairs)

    def test_untried_preview_matches_first_attempts_without_creating_jobs(self):
        items=directory.pool()
        self.assertEqual(list(items.values())[:directory.EXPLORE_BATCH],list(directory.EXAMPLES))
        before=self.db.total_changes
        with patch.object(feeds,"get_json",side_effect=AssertionError("network")):
            snap=catalog.snapshot(self.db)
            preview=snap["discovery"]["upcoming"]
            self.assertFalse(directory.summary(self.db,False)["upcoming"])
        self.assertEqual(self.db.total_changes,before)
        self.assertFalse(snap["jobs"])
        self.assertEqual(snap["discovery"]["checked"],0)
        self.assertEqual(len(preview),directory.EXPLORE_BATCH)
        for row in preview:
            self.assertEqual(row["reviewed"],directory.REVIEWED)
            p,s=watchlist.parse(row["url"])
            self.assertEqual((s,feeds.PLATFORMS[p]),(row["slug"],row["source"]))
        self.assertEqual([watchlist.key(*watchlist.parse(r["url"])) for r in preview],
                         directory.select(self.db,items,self.day,expand=True))
        self.assertEqual(directory.available(self.db,self.day,False),directory.PROBE_LIMIT)
        with patch.object(directory,"TRACK_LIMIT",0):
            self.assertEqual(directory.summary(self.db)["upcoming"],[])

    def test_preview_skips_paused_and_previous_attempts_but_due_retry_keeps_priority(self):
        items=candidates("CampusJobs","OtherRoles","BadFeed","NextBoard","ExtraBoard","OnHold")
        self.trial(items)
        self.db.execute("INSERT INTO watch_sources VALUES(?,?,?,?,NULL)",(candidate("OnHold"),"gh","OnHold",0))
        rows=directory.preview(self.db,items)
        self.assertEqual([r["slug"] for r in rows],["NextBoard","ExtraBoard"])
        self.assertTrue(all("url" not in r and "reviewed" not in r for r in rows))
        self.assertFalse(directory.select(self.db,items,self.day))
        self.assertEqual(directory.select(self.db,items,self.day+timedelta(days=14)),
                         [candidate("BadFeed"),candidate("NextBoard"),candidate("ExtraBoard")])
        with patch.object(directory,"pool",side_effect=OSError("missing")):
            snap=catalog.snapshot(self.db)
            self.assertFalse(snap["discovery"]["upcoming"])
            self.assertEqual(snap["discovery"]["checked"],3)
    def test_pool_rejects_unknown_hosts_and_duplicates(self):
        f=self.folder/"directory.json"
        for items in [[],[["gh","../x"]],[["gh","stripe"]],[["other","sample"]],[["sr","example"]],
                      [["lv","lower"],["lv","LOWER"]]]:
            f.write_text(json.dumps(items),encoding="utf8")
            with self.assertRaises(ValueError):
                directory.pool(f)

    def test_probe_limits_and_retry_cooldowns(self):
        ready=self.trial()
        self.assertEqual(list(ready),[candidate("CampusJobs")])
        self.assertEqual(len(self.calls),3)
        self.assertEqual(self.trial(),{})
        self.assertEqual(len(self.calls),3)
        state=directory.summary(self.db)
        self.assertEqual(state["checked"],3)
        self.assertNotIn("must not be written",str(state))
        self.assertEqual({r["result"] for r in state["recent"]},{"tracked","empty","error"})
        for days,slugs in [(1,[]),(14,["BadFeed"]),(45,["OtherRoles","BadFeed"])]:
            group=candidates("CampusJobs","OtherRoles","BadFeed")
            self.assertCountEqual(directory.select(self.db,group,self.day+timedelta(days=days)),
                                  [candidate(s) for s in slugs])

    def test_due_rechecks_remain_reachable_with_a_large_fresh_pool(self):
        self.trial()
        entries=dict(self.items)
        entries.update(candidates(*(f"More{i}" for i in range(1000))))
        early=directory.select(self.db,entries,self.day+timedelta(days=13))
        self.assertNotIn(candidate("BadFeed"),early)
        for n in [14,45]:
            due=directory.select(self.db,entries,self.day+timedelta(days=n))
            self.assertEqual(due,[candidate(x) for x in ["BadFeed","NextBoard","ExtraBoard"]])
        with self.db:
            self.db.execute("UPDATE directory_checks SET day=? WHERE board=?",
                            ((self.day+timedelta(days=34)).isoformat(),candidate("BadFeed")))
        later=directory.select(self.db,entries,self.day+timedelta(days=48))
        self.assertEqual(later[0],candidate("OtherRoles"))
        self.assertEqual(len(later),3)

    def test_empty_feed_is_not_an_empty_match_or_proof_of_a_delisting(self):
        items=candidates("ZeroPostings","Malformed","OtherRoles")
        def load(key):
            if key==candidate("ZeroPostings"):return board()
            if key==candidate("Malformed"):return {"jobs":[]}
            return self.load(key)
        self.assertFalse(self.trial(items,load))
        info={r["slug"]:(r["result"],r["note"]) for r in directory.summary(self.db)["recent"]}
        self.assertEqual(info,{"ZeroPostings":("error","unlisted"),"Malformed":("error","invalid"),
                               "OtherRoles":("empty","")})
        self.assertFalse(directory.tracked(self.db))
        when=self.now.isoformat()
        catalog.refresh(self.db,["stripe"],lambda _:board(post(7)),now=when)
        later=(self.now+timedelta(days=1)).isoformat()
        errors=catalog.refresh(self.db,["stripe"],lambda _:board(),now=later)
        self.assertEqual(errors,{"stripe":"EmptyBoard"})
        snapshot=catalog.snapshot(self.db)
        job=snapshot["jobs"][0]
        self.assertEqual(job["last"],when)
        self.assertIsNone(job["missing"])
        self.assertFalse(snapshot["reports"][0]["events"])
        target=self.folder/"empty.json"
        with patch.object(directory,"pool",return_value=items):
            # Both sides of the round trip must preview the same candidate pool.
            expected=catalog.snapshot(self.db)
            self.assertEqual(expected["jobs"],snapshot["jobs"])
            self.assertEqual(expected["discovery"]["upcoming"],[])
            daily.export_public(self.db,target)
            self.assertEqual(daily.check_public(target),expected)

    def test_active_and_paused_personal_boards_take_priority_with_a_shared_limit(self):
        path=self.folder/"Watch.txt"
        links=["https://job-boards.greenhouse.io/"+n for n in
               ["CampusJobs","ExampleOne","ExampleTwo","ExampleThree","ExampleFour"]]
        path.write_text("\n".join(links),encoding="utf8")
        watchlist.configure(self.db,path)
        path.write_text("\n".join(links[1:]),encoding="utf8")
        watchlist.configure(self.db,path)
        self.assertEqual(len(watchlist.select(self.db,self.day)),4)
        self.trial()
        self.assertEqual(self.calls,[candidate("OtherRoles")])
        path.write_text("\n".join(links+["https://job-boards.greenhouse.io/Added"]),encoding="utf8")
        watchlist.configure(self.db,path)
        reserved=directory.reserved(self.db,self.day)
        self.assertEqual(len(watchlist.select(self.db,self.day,reserved)),4)
        self.assertEqual(directory.select(self.db,self.items,self.day),[])

    def test_inconsistent_or_existing_identity_and_invalid_feeds_are_not_adopted(self):
        samples=[public(name="Stripe"),public(name="bad\nname"),board(post()),
                 board(dict(post(),company_name="Example"),dict(post(13),company_name="Other")),
                 board(),public(title="Software Engineer Intern (PhD)"),
                 public(title="Software Engineer Intern",text="Must be graduating in 2028.")]
        for i,data in enumerate(samples):
            with self.subTest(i=i),closing(catalog.connect(":memory:")) as db:
                got=directory.discover(db,self.day,candidates("NewExample"),catalog.is_target,lambda _:data)
                self.assertFalse(got)
                self.assertFalse(directory.tracked(db))

    def test_rate_limits_stop_remaining_probes_and_interruptions_reserve_a_slot(self):
        def quota(key):
            raise HTTPError("https://example.test",429,"rate limited",None,None)
        self.trial(loader=quota)
        self.assertEqual(directory.reserved(self.db,self.day),1)
        self.assertEqual(directory.summary(self.db)["recent"][0]["note"],"limit")
        with self.assertRaises(KeyboardInterrupt):
            self.trial(loader=lambda _:(_ for _ in ()).throw(KeyboardInterrupt()))
        self.assertEqual(directory.reserved(self.db,self.day),2)
        self.assertEqual(len(directory.select(self.db,self.items,self.day)),1)

    def test_lever_probe_honors_request_cap(self):
        name="auditCampus"
        b=watchlist.key("lv",name)
        data={b:("lv",name,name)}
        counter=[]
        def batch(url):
            counter.append(url)
            return [dict(id=uid(i),text="Software Engineer Intern",hostedUrl=feeds.job_url(b,uid(i),data))
                    for i in range(100*len(counter),100*len(counter)+100)]
        with patch("forge.feeds.get_json",side_effect=batch),self.assertRaisesRegex(ValueError,"request cap"):
            directory.read_board(b,data)
        self.assertEqual(len(counter),4)
        self.assertTrue(all(url.startswith("https://api.lever.co/v0/postings/auditCampus?") for url in counter))

    def test_adoption_limit_duplicate_names_and_failed_maintenance(self):
        with patch.object(directory,"TRACK_LIMIT",1):
            self.trial()
            self.assertEqual(len(self.calls),1)
        self.assertEqual(self.trial(candidates("AnotherSlug"),lambda _:public()),{})
        self.assertEqual(directory.summary(self.db)["recent"][0]["result"],"duplicate")
        key=candidate("CampusJobs")
        catalog.refresh(self.db,[key],loader=self.load,now=self.now.isoformat())
        catalog.refresh(self.db,[key],loader=lambda _:board(),now=(self.now+timedelta(days=1)).isoformat())
        job=catalog.snapshot(self.db)["jobs"][0]
        self.assertIsNone(job["missing"])
        self.assertTrue(job["discovered"])

    def test_daily_promotes_a_target_once_with_baseline_and_respects_pause(self):
        # Use a clean database to keep this test independent of the shipped starter day.
        local=self.folder/".local"
        local.mkdir()
        with closing(catalog.connect(local/"jobs.sqlite")) as db:
            catalog.seed(db)
        def run(mode="daily",offset=0):
            with patch.object(directory,"pool",return_value=self.items):
                self.assertEqual(daily.build(self.folder,mode,now=self.now+timedelta(days=offset),
                                             boards=["gofundme"],loader=self.load),0)
            return read_page(self.folder)
        run("offline")
        self.assertFalse(self.calls)
        run("manual")
        self.assertEqual(self.calls,["gofundme"])
        self.calls.clear()
        data=run()
        key=candidate("CampusJobs")
        ref=key+":10"
        job=next(j for j in data["jobs"] if j["key"]==ref)
        self.assertEqual((job["company"],job["url"]),("Sample Tools","https://job-boards.greenhouse.io/CampusJobs/jobs/10"))
        self.assertEqual(self.calls.count(key),1)
        self.assertIn(ref,data["reports"][0]["events"]["baseline"])
        self.assertNotIn(ref,data["reports"][0]["events"].get("new",[]))
        self.assertEqual(data["reports"][0]["expected"],2)
        self.calls.clear()
        run()
        self.assertFalse(self.calls)
        (self.folder/"Discovery.off").touch()
        paused=run(offset=1)
        self.assertEqual(self.calls,["gofundme"])
        self.assertFalse(paused["discovery"]["enabled"])
        self.assertTrue(next(j for j in paused["jobs"] if j["key"]==ref)["paused"])
        (self.folder/"Discovery.off").unlink()
        self.calls.clear()
        run("manual",offset=2)
        self.assertCountEqual(self.calls,["gofundme",key])

    def test_export_is_public_only_and_provider_case_is_restored(self):
        self.trial()
        key=candidate("CampusJobs")
        catalog.refresh(self.db,[key],loader=self.load,now=self.now.isoformat())
        target=self.folder/"starter.json"
        with self.assertRaises(ValueError):
            daily.export_public(self.db,target)
        with patch.object(directory,"pool",return_value=self.items):
            daily.export_public(self.db,target)
        with closing(catalog.connect(":memory:")) as restored:
            daily.restore(restored,target)
            self.assertEqual(catalog.snapshot(restored),catalog.snapshot(self.db))
        self.db.execute("INSERT INTO syncs VALUES ('unknown', '2027-01-05', NULL, NULL)")
        with patch.object(directory,"pool",return_value=self.items),self.assertRaises(ValueError):
            daily.export_public(self.db,target)

    def test_directory_unavailable_does_not_prevent_a_daily_scan(self):
        with patch.object(directory,"pool",side_effect=OSError()):
            daily.build(self.folder,"daily",now=self.now,boards=["gofundme"],loader=self.load)
        data=read_page(self.folder)
        self.assertIn("无法读取",data["discovery"]["warning"])
        self.assertIn("gofundme",self.calls)
