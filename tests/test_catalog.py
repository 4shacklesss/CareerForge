import json
import tempfile
import unittest
from pathlib import Path
from forge import catalog
from forge.catalog import connect, seed, snapshot, refresh, apply_board, extract, render, validate, BOARDS


def post(pid=12, title="Backend Software Engineer Intern", where="San Francisco, CA", text="JavaScript and React; expected graduation 2027."):
    return dict(id=pid,title=title,location={"name":where},content=text)


def board(*jobs):
    return {"jobs":list(jobs),"meta":{"total":len(jobs)}}


class Catalog(unittest.TestCase):
    def setUp(self):
        self.db=connect(":memory:")
        self.addCleanup(self.db.close)
        seed(self.db)

    def test_seed(self):
        seed(self.db)
        jobs=snapshot(self.db)["jobs"]
        self.assertEqual(len(jobs),11)
        self.assertEqual({j["board"] for j in jobs},set(BOARDS))
        self.assertEqual(sum(bool(j.get("visaQuote")) for j in jobs),2)
        self.assertTrue(all(j["url"].endswith(str(j["id"])) for j in jobs))

    def test_sync_row_order_does_not_change_rendered_feed(self):
        now="2026-12-21T08:00:00+00:00"
        entries=[(key,now,now,None) for key in ("stripe","affirm")]
        sql="INSERT OR REPLACE INTO syncs VALUES(?,?,?,?)"
        self.db.executemany(sql,entries)
        first=json.dumps(snapshot(self.db))
        self.db.executemany(sql,reversed(entries))
        self.assertEqual(first,json.dumps(snapshot(self.db)))

    def test_complete_response_only(self):
        for bad in [board(),{},dict(jobs=[post()],meta={"total":3}),board(post(),post(title="different")),board(post(pid=True))]:
            with self.assertRaises(ValueError):
                validate(bad)

    def test_customer_deployed_engineers_need_software_evidence(self):
        for title,text,accept in [
            ("Forward Deployed Engineer - New Grad (2027)","Take on software engineering work using C++.",True),
            ("Forward-Deployed Engineering Intern","Build production applications in Python.",True),
            ("Forward Deployed Engineer Intern","Deliver hardware on site and train sales teams.",False),
            ("Senior Forward Deployed Engineer","Write code.",False),
            ("Forward Deployed AI Engineer Intern","Deploy customer equipment.",False),
            ("Forward Deployed Software Engineer Intern","Work with customers.",True),
        ]:
            with self.subTest(title=title):
                item=post(title=title,text=text)
                row=extract("stripe",item,text)
                self.assertEqual(row is not None,accept)
                if row and "Software" not in title:
                    self.assertIn(row["roleQuote"],text)

    def test_specific_mobile_and_ai_roles_keep_job_level_and_location_guards(self):
        rows=[post(i+1,title) for i,title in enumerate([
            "AI Programmer Intern","iOS Engineer Intern","Android Engineer Intern",
            "Android Engineering Internship","iOS Engineer, New Grad",
            "2027 Launchpad Software Engineer Program","Contract Student Worker - Software Engineer",
            "AI Research Engineer, New PhD Graduate","AI Programming Camp Intern",
            "Android Design Intern","iOS Engineering Manager","Android Engineer",
            "AI Programmer Internship Lead","BIOS Engineer Intern","Android Engineer II",
        ])]
        rows.append(post(20,"iOS Engineer Intern","Toronto, Canada"))
        rows.append(dict(post(21,"Android Engineer"),internship=True))
        _,matched=apply_board(self.db,"stripe",board(*rows),"2027-01-01")
        self.assertEqual(set(matched),{1,2,3,4,5,21})
        self.assertEqual([x["kind"] for x in matched.values()],
                         ["intern","intern","intern","intern","grad","intern"])
        self.assertEqual(matched[1]["areas"],["ai"])
        for item in rows:
            self.assertEqual(catalog.is_target("stripe",item),item["id"] in matched)

    def test_python_keyword_does_not_turn_sales_or_manufacturing_into_software_development(self):
        titles=["Semiconductor Application Engineer Intern","Manufacturing Process Engineer Intern",
                "Field Applications Engineer Intern","Hardware Application Engineer Intern",
                "Software Sales Intern","Software Support Engineer Intern",
                "Embedded Software Engineer Intern","Python Developer Intern","AI Applications Engineer Intern"]
        jobs=[post(i+1,title,text="Build Python applications and backend services. Expected graduation 2027.")
              for i,title in enumerate(titles)]
        _,matched=apply_board(self.db,"stripe",board(*jobs),"2026-12-27")
        self.assertEqual(set(matched),{7,8,9})
        for candidate in jobs:
            self.assertEqual(catalog.is_target("stripe",candidate),candidate["id"] in matched)
        self.assertTrue(matched[7]["title"].startswith("Embedded"))

    def test_duplicate_is_idempotent(self):
        data=board(post(),post())
        for t in ["2026-12-24","2026-12-25"]:
            apply_board(self.db,"scaleai",data,t)
        js=[j for j in snapshot(self.db)["jobs"] if j["id"]==12]
        self.assertEqual(len(js),1)
        self.assertEqual(js[0]["first"],"2026-12-24")
        self.assertEqual(js[0]["last"],"2026-12-25")
        self.assertNotIn("Java",js[0]["skills"])
        self.assertIn("JavaScript",js[0]["skills"])

    def test_missing_never_erased(self):
        original=snapshot(self.db)["jobs"][0]
        apply_board(self.db,original["board"],board(post()),"2026-12-24")
        seed(self.db)
        self.assertEqual(snapshot(self.db)["jobs"][0]["missing"],"2026-12-24")
        data=board(post(original["id"],original["title"],text=original["quote"]))
        apply_board(self.db,original["board"],data,"2026-12-25")
        current=snapshot(self.db)["jobs"][0]
        self.assertIsNone(current["missing"])
        self.assertFalse(current["changed"])

    def test_lost_evidence_invalidates_old_advice(self):
        v=next(j for j in snapshot(self.db)["jobs"] if j.get("visaQuote"))
        data=board(post(v["id"],v["title"],text=v["quote"]))
        apply_board(self.db,v["board"],data,"2026-12-25")
        newer=next(j for j in snapshot(self.db)["jobs"] if j["id"]==v["id"])
        self.assertTrue(newer["changed"])
        self.assertFalse(newer.get("visaQuote"))
        self.assertEqual(newer["window"],"unknown")

    def test_network_failure_isolated(self):
        def fetch(company):
            if company=="gofundme":
                raise TimeoutError("failure")
            return board(post())
        failed=refresh(self.db,["gofundme","scaleai"],fetch,"2026-12-25")
        self.assertEqual(failed,{"gofundme":"TimeoutError"})
        s=snapshot(self.db)
        self.assertIsNone(s["jobs"][0]["missing"])
        self.assertEqual(len(s["jobs"]),12)
        self.assertEqual(s["syncs"]["scaleai"]["success"],"2026-12-25")

    def test_rollback_bad_content(self):
        before=snapshot(self.db)["jobs"]
        data=board(post(),post(pid=14,text=222))
        self.assertIn("verkada",refresh(self.db,["verkada"],lambda _:data))
        self.assertEqual(before,snapshot(self.db)["jobs"])

    def test_filters(self):
        for p in [post(where="London, UK"),post(title="Senior Backend Software Engineer"),post(title="Marketing Intern")]:
            self.assertIsNone(extract("scaleai",p,""))
        self.assertEqual(extract("scaleai",post(title="Software Engineer I"),"")["kind"],"grad")

    def test_graduate_degree_evidence(self):
        self.assertTrue(extract("scaleai",post(title="Machine Learning Intern (PhD)"),"")["higher"])
        self.assertTrue(extract("scaleai",post(),"open to Masters or PhD students entering their final year of study")["higher"])
        self.assertFalse(extract("scaleai",post(),"enrolled in a BS, MS or PhD program")["higher"])
        for title in ("PhD Machine Learning Engineer, Intern", "Master's Machine Learning Intern 2027"):
            self.assertTrue(extract("scaleai",post(title=title),"")["higher"])
        self.assertFalse(extract("scaleai",post(title="BS / Masters Software Engineer Intern"),"")["higher"])

    def test_country_codes_and_profile_limits(self):
        from forge.catalog import restriction
        self.assertIsNone(extract("scaleai",post(where="Toronto, ON, CA"),""))
        self.assertIsNotNone(extract("scaleai",post(where="Toronto, ON, CA; San Francisco, CA"),""))
        self.assertFalse(restriction("Software Engineer Intern","San Francisco, CA"))
        self.assertTrue(restriction("Software Engineer Intern (Grad Year: Spring 2028)","NYC"))
        self.assertTrue(restriction("High School Internship, Software Engineering","Seattle, WA"))
        self.assertTrue(restriction("Analyst, Early Career (Full Stack)","NYC"))

    def test_bundled_snapshot_does_not_resurrect_jobs_after_failure(self):
        seed(self.db,include_snapshot=True)
        data=snapshot(self.db)
        self.assertEqual(len(data["jobs"]),20)
        self.assertEqual(sum(bool(j.get("higher")) for j in data["jobs"]),3)
        apply_board(self.db,"gofundme",board(post()),"2027-01-01")
        seed(self.db,include_snapshot=True)
        refresh(self.db,["gofundme"],lambda _:{},"2027-01-02")
        current=snapshot(self.db)
        self.assertEqual(current["syncs"]["gofundme"]["success"],"2027-01-01")
        self.assertEqual(current["jobs"][0]["missing"],"2027-01-01")
        self.assertEqual(len(current["jobs"]),21)

    def test_payload_escaping(self):
        data=snapshot(self.db)
        data["jobs"][0]["title"]="</script><script>alert(1)</script>"
        with tempfile.TemporaryDirectory() as tmp:
            target=Path(tmp)/"preview.html"
            render(data,target)
            result=target.read_text(encoding="utf-8")
            self.assertNotIn(data["jobs"][0]["title"],result)
            encoded=result.split('id="feed" type="application/json">')[1].split("</script>")[0]
            self.assertEqual(json.loads(encoded),data)
            self.assertNotIn("/*VIEW*/",result)
