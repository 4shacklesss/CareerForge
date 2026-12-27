import unittest

from forge import catalog, levels, public_data, screening
from test_catalog import post, board


def read(title,text="Build web services.",where="Seattle, WA"):
    row=post(900,title,where,text)
    return catalog.extract("stripe",row,text)


class EntryDuties(unittest.TestCase):
    def test_target_titles_still_need_a_level_and_location(self):
        for title in ("Python Developer","AI Applications Engineer","Full-stack Engineer",
                      "SDE","Frontend Web Developer","Software Engineer","AI Application Engineer"):
            with self.subTest(title=title):
                self.assertEqual(read(title+" Intern")["kind"],"intern")
                self.assertEqual(read(title+" - New-Grad")["kind"],"grad")
                self.assertIsNone(read(title))
                self.assertIsNone(read(title+" Intern",where="Dublin, Ireland"))
                self.assertIsNone(read("Senior "+title+" I"))
        self.assertEqual(read("Junior Python Developer")["kind"],"grad")
        self.assertEqual(read("SDE I")["kind"],"grad")
        self.assertIsNone(read("SDE II"))
        for title in ("Software Sales Intern","Hardware Application Engineer I",
                      "Semiconductor Application Engineer Intern","Manufacturing Process Engineer Intern"):
            self.assertIsNone(read(title))

    def test_short_entry_clauses_are_reversible_and_locally_verifiable(self):
        for clause in ("0 - 2 years of product development experience",
                       "0-1 years of experience",
                       "0-2 years of software development experience (internships, personal projects, and bootcamps count)",
                       "As a junior engineer on the team","This is an early-career role"):
            text="We build web products. "+clause+"."
            job=read("Software Engineer",text)
            self.assertEqual(job["kind"],"grad")
            self.assertEqual(job["window"],"unknown")
            self.assertEqual(job["levelEvidence"],dict(source="description",field=(
                "experience" if clause.startswith("0") else "career"),quote=clause))
            public_data.posting(job,"stripe",900)
            good=post(900,"Software Engineer","Seattle, WA",text)
            self.assertTrue(dict(screening.evidence(job,good))["levelEvidence"])
            self.assertFalse(dict(screening.evidence(job,dict(good,content="Another role.")))["levelEvidence"])
            self.assertFalse(dict(screening.evidence(job,dict(good,content=text+" Must have 4+ years of experience.")))["levelEvidence"])
            bad=dict(job,levelEvidence=dict(job["levelEvidence"],quote="User comment"))
            with self.assertRaises(ValueError):
                public_data.posting(bad,"stripe",900)

    def test_negation_hiring_portal_mentions_and_seniority_are_not_admissions(self):
        for text in (
            "We mentor junior engineers and new graduates.",
            "This position is not intended for internship, new graduate, or entry-level applicants.",
            "If you are a new grad, please do not apply using this link.",
            "Do not apply if you have 0-2 years of experience.",
            "0-2 years of experience is insufficient.",
            "0-2 years of experience in sales.",
            "This is an early-career role. At least three years of industry experience required.",
            "0-2 years of software development experience. Requires 4 years of professional experience.",
            "10-12 years of experience.","Summer 2027. Students use our product.",
            "Prefer 0-2 years of experience.","Team hires 0-2 years of experience or 6 years of experience.",
            "Graduation timeframe between May 2026 - June 2027 or another year.",
            "Working with early-career engineers. Find our separate internship program here.",
        ):
            with self.subTest(text=text):
                self.assertIsNone(read("Software Engineer",text))
        self.assertIsNone(read("Experienced Software Engineer","This is an early-career role."))

    def test_ai_duties_require_active_implementation_and_preserve_preferences(self):
        part="Build production-ready agents, Skills, and solutions using Example’s SDK and API"
        pref=("Preferred qualifications 0- 2 years of experience of software engineering, "
              "technical consulting, or solutions architecture experience")
        title="Associate Applied AI, Rotational Program"
        job=read(title,part+". "+pref+".")
        self.assertEqual(job["roleQuote"],part)
        self.assertEqual(job["levelEvidence"]["quote"],pref)
        self.assertIn(dict(area="ai",quote=part,kind="work"),job["areaEvidence"])
        self.assertFalse(job.get("ruleLimit") or job.get("visaQuote"))
        self.assertIsNone(read(title,"Our company uses AI. "+pref+"."))
        self.assertIsNone(read(title,"You will not "+part+". "+pref+"."))
        self.assertIsNone(read(title,part+"."))
        co="Co-architect and co-build production AI agents with customer engineering teams and customers"
        exp=("1-3 years of experience in software engineering, customer engineering, solutions engineering, "
             "founding engineering, or a similarly technical role, ideally at a startup or high-growth company")
        row=read("Deployed Engineer (Early Career)",co+". "+exp+".")
        self.assertEqual(row["conditions"],[dict(type="experience",quote=exp)])
        self.assertIn(dict(area="ai",quote=co,kind="work"),row["areaEvidence"])

    def test_data_and_ml_roles_must_include_a_direct_programming_duty(self):
        for title,duty in [("Data Engineer Intern","You'll write code to ingest and transform data and to monitor its quality"),
                           ("ML Engineer Intern","Develop production ML systems"),
                           ("Demo Engineer Intern","Build demo applications"),
                           ("AI Application Developer Intern","Implement AI applications")]:
            self.assertIsNone(read(title,"Our customers develop software. Python is useful."))
            self.assertIsNone(read(title,"We do not "+duty+"."))
            self.assertEqual(read(title,duty+".")["roleQuote"],duty)
            self.assertTrue(catalog.is_target("stripe",post(100,title,text=duty+".")))
        self.assertIsNone(read("Hardware Data Engineer Intern","Write code to ingest and transform data."))
        self.assertIsNone(read("Engineer Intern","We use Python."))

    def test_city_duplicate_application_warning_does_not_exclude_the_job(self):
        duty="software engineers to join our engineering teams in designing, coding, and testing trading applications"
        dates="Graduation timeframe between May 2026 - June 2027"
        alert="The Chicago and New York job posts are the same job. Please do not apply to both."
        title="Associate Engineer - 2027 Start"
        job=read(title,"We seek "+duty+". "+dates+". "+alert)
        self.assertEqual(job["window"],"june")
        self.assertEqual(job["dateQuote"],dates)
        self.assertEqual(job["roleQuote"],duty)
        self.assertEqual(job["submission"],[dict(kind="sameRole",quote=alert)])
        self.assertIsNone(read(title,"We seek "+duty+"."))
        self.assertIsNone(read(title,dates+"."))
        self.assertIsNone(read(title,"We seek "+duty+". "+dates+". Please do not apply."))
        self.assertIsNone(levels.description("Prefer "+dates+"."))
        self.assertIsNone(levels.description(dates+". Must be graduating in 2028."))
        other=read("Quant Performance Engineer","Develop ETL pipelines and algorithms in Python. "
                   "Current university student graduating between September 2026 – July 2027.")
        self.assertEqual(other["window"],"july")
        self.assertEqual(other["areaEvidence"][0]["area"],"data")

    def test_withdrawing_duties_invalidates_both_evidence_and_classification(self):
        db=catalog.connect(":memory:")
        self.addCleanup(db.close)
        raw=post(42,title="Demo Engineer",text="Build demo applications. This is an early-career role.")
        catalog.apply_board(db,"stripe",board(raw),"2027-01-03")
        current=catalog.snapshot(db)["jobs"][0]
        self.assertIn("roleQuote",current)
        self.assertIn("levelEvidence",current)
        raw["content"]="We use demo applications. This is an early-career role."
        catalog.apply_board(db,"stripe",board(raw),"2027-01-04")
        current=catalog.snapshot(db)["jobs"][0]
        self.assertTrue(current["changed"])
        self.assertNotIn("roleQuote",current)
        self.assertNotIn("levelEvidence",current)
