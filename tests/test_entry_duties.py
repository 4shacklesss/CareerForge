import unittest

from forge import catalog, eligibility, levels, public_data, screening
from test_catalog import post, board


def read(title,text="Build web services.",where="Seattle, WA"):
    row=post(900,title,where,text)
    return catalog.extract("stripe",row,text)


class EntryDuties(unittest.TestCase):
    def test_rotation_and_short_term_roles_preserve_distinct_contracts(self):
        start="Expected Start Date: June 14, 2027 - Candidates must be available to begin full-time employment on this date."
        job=read("Software Rotation Program Associate",
                 "0+ years of professional software development experience. "+start,where="Tysons, Virginia")
        self.assertEqual(job["levelEvidence"]["field"],"experience")
        self.assertEqual(job["window"],"unknown")
        self.assertEqual(job["conditions"],[dict(type="schedule",quote=start)])
        self.assertIsNone(read("Software Engineer","10+ years of professional software development experience."))
        length=("Associate positions at Company typically last for twelve weeks, and are salaried roles "
                "designed for new grads who have graduated from a four-year university.")
        short=read("Flight Software Associate (Summer 2027)",length)
        self.assertEqual(short["levelEvidence"]["field"],"temporary")
        self.assertEqual(short["kind"],"grad")
        self.assertIsNone(read("Flight Software Engineer",length))
        public_data.posting(short,"stripe",900)

    def test_internship_duties_do_not_remove_graduation_restrictions(self):
        duty="You'll build conversational analytics chatbots, automate data pipelines, and create detection agents."
        student="College junior with an expected graduation year of 2028, currently pursuing a Bachelor's degree."
        title="Analytics Engineer Intern"
        raw=post(990,title,text=duty+" "+student)
        job=read(title,raw["content"])
        self.assertEqual(job["ruleLimit"],"限 2028 届")
        self.assertIn(job["dateQuote"],student)
        self.assertFalse(catalog.is_target("stripe",raw))
        self.assertIsNone(read(title,"Work with data analysts and use AI or Python."))
        self.assertTrue(read("Product Security Engineering Intern",
                       "Build or improve automation that brings security checks into CI/CD pipelines and developer workflows."))
        self.assertIsNone(read("Product Security Engineering Intern","Our software engineers use CI/CD pipelines."))

    def test_internship_calendar_and_school_year_are_not_interchangeable(self):
        late="Expected graduation date between Dec 2027 and Summer 2028."
        full="Expected graduation date between Spring 2027 and Spring 2028."
        self.assertEqual(eligibility.extract(late)["window"],"dec")
        self.assertEqual(eligibility.extract(full)["window"],"year")
        self.assertTrue(eligibility.extract(late+" "+full)["dateConflict"])
        for statement in ["Preferred "+late,"Internship between Spring 2027 and Spring 2028.",
                          "Expected graduation date between Dec 2027 and Summer 2028 or later."]:
            self.assertNotIn("window",eligibility.extract(statement))
        job=read("Software Engineer Intern",late+" A prior software engineering internship or similar experience.")
        self.assertIn("or similar experience",job["conditions"][0]["quote"])
        schedule="Willing to take off a semester to work full time in SF. Remote and part-time interns are not accepted."
        self.assertEqual(read("SWE Intern",schedule)["conditions"],[dict(type="schedule",quote=schedule)])

    def test_work_authorization_is_separate_from_explicit_visa_statements(self):
        yes="We're happy to sponsor international candidates (e.g., STEM OPT, OPT, H1B, O1, TN)."
        no=("Applicants must be legally authorized to work in the United States for any employer "
            "without requiring current or future visa sponsorship.")
        self.assertEqual(eligibility.extract(yes)["visaQuote"],yes)
        self.assertIn(eligibility.extract(no)["noSponsorQuote"],no)
        self.assertIn("visaConflict",eligibility.extract(yes+" "+no))
        for statement in ["Do you require current or future visa sponsorship?", "Example: "+yes,
                          "Applicants must be legally authorized to work in the United States.",
                          "We sponsor some candidates. Not available in this role."]:
            self.assertFalse({"visaQuote","noSponsorQuote"} & eligibility.extract(statement).keys())
        restriction=("U.S. Citizenship, Lawful Permanent Residency, or Refugee/Asylee Status Required "
                     "(To comply with U.S. Government space technology export regulations, applicant must be "
                     "a U.S. citizen, lawful permanent resident of the United States, or other protected "
                     "individual as defined by 8 U.S.C. 1324b(a)(3))")
        job=read("Backend Software Engineer Intern",restriction)
        self.assertEqual(job["conditions"],[dict(type="authorization",quote=restriction)])
        self.assertFalse(job.get("ruleLimit") or job.get("noSponsorQuote") or job.get("visaQuote"))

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
