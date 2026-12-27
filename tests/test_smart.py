"""Offline fixtures for US SmartRecruiters listings and verified public details."""
from copy import deepcopy
from contextlib import closing
import json
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from forge import catalog, education, feeds, records, screening, smart, watchlist
from test_feeds import uid


SLUG="Cahoot"
BOARD="sr-cahoot"
START="2026-12-20T12:00:00+00:00"
END="2026-12-21T12:00:00+00:00"
ID=744000000000001


def row(index=1,slug=SLUG,title="Software Engineering Intern",level="internship",contract="intern"):
    return dict(id=str(ID-1+index),uuid=uid(index),company=dict(identifier=slug,name=slug),
                name=title,releasedDate="2026-12-18T02:15:37.000Z",
                experienceLevel={"id":level},typeOfEmployment={"id":contract},
                location={"country":"us","fullLocation":"San Jose, CA, United States"})


def detail(item,text="Build and maintain backend services."):
    use=deepcopy(item)
    use.update(active=True,visibility="PUBLIC",postingUrl="https://jobs.smartrecruiters.com/"+
               item["company"]["identifier"]+"/"+item["id"]+"-example",
               creator={"name":"synthetic contact"},applyUrl="https://invalid.example/apply",
               jobAd={"sections":{"jobDescription":{"text":"<p>"+text+"</p>"},
                                  "qualifications":{"text":"Python and SQL."},
                                  "companyDescription":{"text":"Company introduction"}}},
               compensation={"min":26.5,"max":55,"currency":"USD","period":"HOURLY"})
    return use


def fixture(slug=SLUG,items=None,edit_page=None,edit_detail=None,log=None):
    items=[row(slug=slug)] if items is None else items
    def read(url):
        if log is not None:
            log.append(url)
        assert smart.allowed(url)
        if "?" in url:
            offset=int(url.split("offset=")[1].split("&")[0])
            answer=dict(offset=offset,limit=100,totalFound=len(items),content=deepcopy(items[offset:offset+100]))
            if edit_page:
                edit_page(answer)
        else:
            record=next(item for item in items if url.endswith("/"+item["id"]))
            answer=detail(record)
            if edit_detail:
                edit_detail(answer)
        return answer
    return read


class SmartPostings(unittest.TestCase):
    def test_watchlist_rebuilds_an_approved_endpoint_without_personal_parameters(self):
        for link in ["https://careers.smartrecruiters.com/Example",
                     "https://jobs.smartrecruiters.com/Example/12345-software-intern?test=ignore#ref"]:
            self.assertEqual(watchlist.parse(link),("sr","Example"))
        for link in ["https://jobs.smartrecruiters.com@invalid.example/Example/123",
                     "https://jobs.smartrecruiters.com/Example/123/apply",
                     "https://careers.smartrecruiters.com/Example/recruiting",
                     "https://jobs.smartrecruiters.com/Example/9999999999999999",
                     "https://jobs.smartrecruiters.com/Example/123%2fapply"]:
            with self.assertRaises(ValueError):
                watchlist.parse(link)
        sites={"xsr-example":("sr","Example","Example")}
        calls=[]
        data=feeds.fetch("xsr-example",fixture("Example",log=calls),sites=sites)
        self.assertEqual(len(data["jobs"]),1)
        self.assertEqual(calls,[smart.list_url("Example",0),smart.detail_url("Example",str(ID))])
        with closing(catalog.connect(":memory:")) as db:
            db.execute("INSERT INTO watch_sources VALUES(?,?,?,?,NULL)",("xsr-example","sr","Example",1))
            catalog.apply_board(db,"xsr-example",data,START,sites=sites)
            found=catalog.snapshot(db)["jobs"][0]
            self.assertEqual(found["source"],"SmartRecruiters")
            self.assertEqual(found["url"],"https://jobs.smartrecruiters.com/Example/"+str(ID))

    def test_only_official_lists_and_numeric_details(self):
        base="https://api.smartrecruiters.com/v1/companies/Cahoot/postings"
        self.assertEqual(feeds.api_url(BOARD),base+"?limit=100&offset=0&country=us")
        self.assertEqual(feeds.job_url(BOARD,ID),"https://jobs.smartrecruiters.com/Cahoot/"+str(ID))
        for url in (base,base+"/1/apply",base+"/1?tag=1",base+"/123#x",base+"/../2",base+"/01",
                    base+"?limit=100&offset=0&country=ca",base.replace("Cahoot","..")+"/1",
                    base.replace("api.","other.")+"/1",base.replace("https:","http:")+"/1"):
            with self.subTest(url=url),self.assertRaises(ValueError),patch.object(feeds,"build_opener") as opener:
                try:
                    feeds.get_json(url)
                finally:
                    opener.assert_not_called()
        for bad in [0,True,2**53,uid(1),"123"]:
            self.assertFalse(feeds.check_id("sr",bad))

    def test_complete_pagination_selected_details_and_private_fields(self):
        calls=[]
        items=[row(i,title="Nontechnical Specialist") for i in range(1,101)]+[row(101)]
        feed=feeds.download(BOARD,fixture(items=items,log=calls))
        self.assertEqual(len(calls),3)
        self.assertIn("offset=100",calls[1])
        self.assertEqual(feed["meta"]["total"],101)
        self.assertTrue(feed["jobs"][0]["summaryOnly"])
        self.assertNotIn("creator",json.dumps(feed))
        self.assertNotIn("invalid.example",json.dumps(feed))
        self.assertNotIn("Company introduction",json.dumps(feed))
        with closing(catalog.connect(":memory:")) as db:
            batch=catalog.apply_board(db,BOARD,feed,START)
            self.assertFalse(screening.inspect(BOARD,feeds.SITES[BOARD],batch)["unverified"])
            jobs=catalog.snapshot(db)["jobs"]
            self.assertEqual(len(jobs),1)
            job=jobs[0]
            self.assertEqual((job["kind"],job["published"]),("intern","2026-12-18"))
            self.assertEqual(job["boardPay"][0]["unit"],"hour")
            self.assertEqual(job["boardPay"][0]["low"],"26.5")
            self.assertEqual(job["source"],"SmartRecruiters")

    def test_reject_indeterminate_pages_and_request_exhaustion(self):
        items=[row(i,title="Sales Specialist") for i in range(1,102)]
        for change in [{"totalFound":102},{"offset":0},{"content":[]},{"limit":50},
                       {"content":[items[0]]},{"content":[dict(items[-1],uuid=items[1]["uuid"])]}]:
            def corrupt(chunk):
                if chunk["offset"]==100:
                    chunk.update(change)
            with self.subTest(key=list(change)),self.assertRaises(ValueError):
                feeds.download(BOARD,fixture(items=items,edit_page=corrupt))
        for key,value in [("id","0001"),("id",ID),("id",str(2**53)),("uuid","bad"),
                          ("company",dict(name="Sample",identifier="Other")),("location",dict(country="ca")),
                          ("releasedDate","not a day"),("name","<tag>"),("experienceLevel",{})]:
            with self.subTest(key=key),self.assertRaises(ValueError):
                feeds.download(BOARD,fixture(items=[dict(row(),**{key:value})]))
        with self.assertRaises(feeds.EmptyBoard):
            feeds.download(BOARD,fixture(items=[]))
        log=[]
        with self.assertRaises(ValueError):
            feeds.download(BOARD,fixture(items=[row(i) for i in range(1,smart.MAX_DETAILS+2)],log=log))
        self.assertEqual(len(log),1)

    def test_public_detail_must_still_match_the_same_list_item(self):
        for change in [{"id":"123"},{"uuid":uid(2)},{"active":False},{"active":1},{"visibility":"INTERNAL"},
                       {"name":"A different posting"},{"company":dict(identifier="Other",name=SLUG)},
                       {"jobAd":{}},{"jobAd":{"sections":{"jobDescription":{"text":""}}}},
                       {"postingUrl":"https://invalid.example/1"},{"postingUrl":"https://jobs.smartrecruiters.com/Cahoot/4"},
                       {"typeOfEmployment":{"id":"permanent"}},{"releasedDate":START}]:
            with self.subTest(key=list(change)),self.assertRaises(ValueError):
                feeds.download(BOARD,fixture(edit_detail=lambda a:a.update(change)))

    def test_contract_conflict_and_entry_level_origin(self):
        items=[row(1,level="associate",contract="permanent"),
               row(2,title="Software Engineer",level="entry_level",contract="permanent"),
               row(3,title="Software Engineer",level="mid_senior_level",contract="permanent")]
        with closing(catalog.connect(":memory:")) as db:
            feed=feeds.download(BOARD,fixture(items=items))
            batch=catalog.apply_board(db,BOARD,feed,START)
            self.assertFalse(screening.inspect(BOARD,feeds.SITES[BOARD],batch)["unverified"])
            roles=list(batch[1].values())
            self.assertEqual(len(roles),2)
            self.assertEqual(roles[0]["levelEvidence"]["quote"],"permanent")
            self.assertIn("合同字段",roles[0]["reason"])
            self.assertEqual(roles[1]["levelEvidence"]["quote"],"entry_level")
            self.assertEqual(roles[1]["kind"],"grad")
            for wrong in [dict(roles[0],title="Software Engineer"),dict(roles[0],kind="grad"),
                          dict(roles[0],board="stripe"),dict(roles[0],levelEvidence={
                              "source":"metadata","field":"Employment Type","quote":"Intern"})]:
                with self.assertRaises(ValueError):
                    records.posting(wrong,wrong["board"],ID)
            unrelated=feeds.download(BOARD,fixture(items=[row(title="Office Assistant")]))
            catalog.apply_board(db,BOARD,unrelated,END)
            stale=next(j for j in catalog.snapshot(db)["jobs"] if j["id"]==ID)
            self.assertTrue(stale["changed"])
            self.assertIsNone(stale["missing"])
            for key in ("boardPay","levelEvidence","areaEvidence","poolQuote"):
                self.assertNotIn(key,stale)

    def test_429_fails_once_and_preserves_prior_rows(self):
        seen=[]
        def limited(url):
            seen.append(url)
            raise HTTPError(url,429,"quota",None,None)
        with closing(catalog.connect(":memory:")) as db:
            catalog.apply_board(db,BOARD,feeds.download(BOARD,fixture()),START)
            original=catalog.snapshot(db)["jobs"]
            with self.assertRaises(HTTPError):
                catalog.apply_board(db,BOARD,feeds.fetch(BOARD,limited),END)
            self.assertEqual(len(seen),1)
            self.assertEqual(catalog.snapshot(db)["jobs"],original)

    def test_future_hiring_and_research_tracks_are_not_default_openings(self):
        body=("This posting supports current and anticipated early-career hiring needs. Applying allows "
              "our recruiting team to consider you for opportunities that align with your qualifications, "
              "preferences, and availability. An immediate opening or interview is not guaranteed.")
        feed=feeds.download(BOARD,fixture(edit_detail=lambda d:d["jobAd"]["sections"].update(
            jobDescription={"text":body})))
        job=catalog.extract(BOARD,feed["jobs"][0],body)
        self.assertEqual(job["poolQuote"],body)
        self.assertFalse(catalog.is_target(BOARD,feed["jobs"][0]))
        self.assertNotIn("poolQuote",catalog.extract(BOARD,feed["jobs"][0],"Immediate openings."))
        for word in ["pursuing","pursing"]:
            text=("Required Qualifications: Currently "+word+" a Master's degree with peer-reviewed "
                  "publication(s) in machine learning, deep learning, or computer vision, OR a Ph.D. "
                  "in Computer Science or a related discipline.")
            self.assertEqual(education.classify("Intern",text)["status"],"advanced")
            self.assertNotEqual((education.classify("Intern","Preferred: "+text) or {}).get("status"),"advanced")

    def test_partial_detail_failure_survives_refresh_and_recovery(self):
        with closing(catalog.connect(":memory:")) as db:
            def run(when,reader):
                catalog.refresh(db,[BOARD],loader=lambda key:feeds.fetch(key,reader),now=when)
                return catalog.snapshot(db)
            original=run(START,fixture())
            self.assertEqual(len(original["jobs"]),1)
            broken=run(END,fixture(items=[row(2),row(3)],edit_detail=lambda d:d.update(active=d["id"]!=str(ID+2))))
            self.assertTrue(broken["syncs"][BOARD]["error"])
            self.assertEqual(broken["jobs"],original["jobs"])
            recovered=run("2026-12-22T12:00:00+00:00",fixture(items=[row(),row(2)]))
            self.assertFalse(recovered["syncs"][BOARD]["error"])
            self.assertEqual(len(recovered["jobs"]),2)
            same=next(j for j in recovered["jobs"] if j["id"]==ID)
            self.assertEqual(same["first"],START)
            self.assertFalse(same["missing"])
