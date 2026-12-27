import unittest

from forge import catalog, levels, public_data, records, screening
from test_catalog import board, post


def opening(value, pid=1, title="Software Engineer", **kwargs):
    row=post(pid,title,text="Build software for our customers.",**kwargs)
    row["metadata"]=[dict(name="Employment Type",value_type="single_select",value=value)]
    return row


def extract(row):
    return catalog.extract("janestreet",row,row["content"])


class EmploymentTests(unittest.TestCase):
    def setUp(self):
        self.db=catalog.connect(":memory:")
        self.addCleanup(self.db.close)

    def sync(self,day,*rows):
        self.assertEqual(catalog.refresh(self.db,["janestreet"],lambda _:board(*rows),day),{})
        data=catalog.snapshot(self.db)
        return data["jobs"],data["reports"][0]["events"]

    def test_identical_titles_remain_separate_and_no_dates_are_invented(self):
        a=opening("Summer Internship")
        b=opening("Full-Time: New Grad",2,"Software Engineer ")
        c=opening("Full-Time: Experienced",3)
        jobs,events=self.sync("2027-01-05",a,b,c)
        self.assertEqual([(j["id"],j["title"],j["kind"]) for j in jobs],
                         [(1,"Software Engineer","intern"),(2,"Software Engineer","grad")])
        self.assertEqual(set(events["baseline"]),{"janestreet:1","janestreet:2"})
        for j,row in zip(jobs,[a,b]):
            self.assertNotIn("related",j)
            self.assertEqual(j["window"],"unknown")
            self.assertNotIn("visaQuote",j)
            self.assertTrue(j["url"].endswith("/"+str(j["id"])))
            self.assertTrue(dict(screening.evidence(j,row))["levelEvidence"])
            self.assertTrue(catalog.is_target("janestreet",row))
        self.assertFalse(catalog.is_target("janestreet",c))
        self.assertFalse(dict(screening.evidence(jobs[0],b))["levelEvidence"])
        self.assertFalse(dict(screening.evidence(jobs[0],c))["levelEvidence"])

    def test_type_alone_cannot_override_an_incompatible_title_or_location(self):
        for value,title in [("Full-Time: Experienced","Software Engineer Intern"),
                            ("Full-Time: New Grad","Software Engineer Intern"),
                            ("Summer Internship","New Grad Software Engineer"),
                            ("Intern","Senior Software Engineer"),
                            ("Intern","Software Engineer III"),
                            ("Intern","Machine Learning Researcher"),
                            ("Intern","Manufacturing Engineer")]:
            with self.subTest(title=title):
                self.assertIsNone(extract(opening(value,title=title)))
        self.assertIsNone(extract(opening("Intern",where="London, United Kingdom")))
        self.assertEqual(extract(opening("Intern",title="Machine Learning Engineer"))["kind"],"intern")

    def test_ambiguous_unrelated_and_fabricated_metadata_are_ignored(self):
        normal=opening("Summer Internship")["metadata"][0]
        for value in [None,"Full-time",["Intern"],"<b>Intern</b>","Intern or experienced",{},1]:
            self.assertIsNone(extract(opening(value)))
        for meta in [None,"Intern",{},[],[None],[dict(normal,name="Team")],
                     [dict(normal,value_type="short_text")],[normal,normal],[normal]*81,
                     [normal,dict(normal,value="Full-Time: New Grad")]]:
            row=dict(opening("Intern"),metadata=meta)
            self.assertIsNone(extract(row))
        self.assertIsNone(extract(opening("Intern",pid="uuid")))
        row=post(title="Backend Engineer",text="Summer Internship")
        self.assertIsNone(extract(row))
        row.update(internship=True)
        self.assertEqual(extract(row)["kind"],"intern")

    def test_public_schema_rejects_wrong_kind_provider_and_origin(self):
        job=extract(opening("Summer Internship"))
        public_data.posting(job,"janestreet",1)
        for change in [dict(kind="grad"),dict(board="ash-example"),dict(id="1"),dict(changed=True),
                       dict(levelEvidence={}),dict(levelEvidence=dict(job["levelEvidence"],field="Team")),
                       dict(levelEvidence=dict(job["levelEvidence"],quote="Summer Internship."))]:
            modified=dict(job,**change)
            with self.assertRaises(ValueError):
                records.stored(modified,modified["board"],modified["id"])

    def test_type_only_change_invalidation_and_recovery(self):
        old=opening("Summer Internship")
        new=opening("Full-Time: New Grad")
        self.sync("2027-01-05",old)
        jobs,events=self.sync("2027-01-06",new)
        self.assertEqual(events,{"updated":["janestreet:1"]})
        self.assertEqual(jobs[0]["kind"],"grad")
        jobs,events=self.sync("2027-01-07",new)
        self.assertEqual(events,{})
        jobs,events=self.sync("2027-01-08",opening("Full-Time: Experienced"))
        self.assertEqual(events,{"updated":["janestreet:1"]})
        self.assertTrue(jobs[0]["changed"])
        self.assertNotIn("levelEvidence",jobs[0])
        jobs,events=self.sync("2027-01-09",old)
        self.assertEqual(events,{"updated":["janestreet:1"]})
        self.assertFalse(jobs[0].get("changed"))
        self.assertEqual(jobs[0]["kind"],"intern")
        jobs,events=self.sync("2027-01-10",opening(None))
        self.assertTrue(jobs[0]["changed"])
        self.assertNotIn("levelEvidence",jobs[0])

    def test_newly_supported_field_alone_is_not_a_change_to_an_existing_title(self):
        tag="Software Engineer Intern"
        self.sync("2027-01-05",opening(None,title=tag))
        jobs,events=self.sync("2027-01-06",opening("Intern",title=tag))
        self.assertEqual(events,{})
        self.assertEqual(jobs[0]["levelEvidence"]["field"],levels.FIELD)
