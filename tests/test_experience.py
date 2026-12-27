import unittest

from forge import catalog, experience, records, screening
from test_catalog import board, post


BASE="1-3 years of experience in software engineering"
CREDIT=BASE+" (internships included)"


class ExperienceExpansion(unittest.TestCase):
    def test_spaced_plus_does_not_lose_the_specific_backend_requirement(self):
        line="1 + years of experience building large-scale backend or infrastructure systems"
        got=experience.find("Software Engineer, Data Access","You Have: "+line+".")
        self.assertEqual(got,dict(source="description",field="yearUnclear",quote=line))
        for text in ["11 + years of software engineering experience","Up to "+line,
                     "3 + years of engineering experience, "+line,line+" or a degree.",
                     "1 + years of experience with spreadsheets",line+" is not required."]:
            self.assertIsNone(experience.find("Software Engineer",text))

    def test_complete_passages_and_credit(self):
        for field,line in [
            ("internCredit",CREDIT),
            ("internCredit","1+ years of software engineering experience (including internships)"),
            ("yearUnclear","Minimum 1 year of experience in mobile development"),
            ("yearUnclear","1+ years of experience in shipping complex software in Python"),
            ("yearUnclear","1–3 years of experience on cloud infrastructure or backend systems"),
            ("workYear","1+ years of relevant, post-college work experience"),
            ("workYear","one year of professional software development experience"),
            ("workYear","1–3 years of full-time software engineering experience in a production environment"),
            ("workYear",BASE+" (internships excluded)"),
        ]:
            with self.subTest(line=line):
                text="What you bring - "+line+"."
                p=post(title="Software Engineer",text=text)
                row=catalog.extract("stripe",p,text)
                self.assertEqual(row["levelEvidence"],dict(field=field,quote=line,source="description"))
                self.assertEqual(row["kind"],"experience")
                self.assertFalse(catalog.is_target("stripe",p))
                records.posting(row,"stripe",12)
                for e in (dict(row,kind="grad"),dict(row,levelEvidence=dict(row["levelEvidence"],quote="1 year")),
                          {k:v for k,v in row.items() if k!="levelEvidence"}):
                    with self.assertRaises(ValueError):
                        records.posting(e,"stripe",12)

    def test_exclude_ambiguous_competing_or_unrelated_experience(self):
        cases=["No "+BASE,"Preferred qualifications: "+BASE,"Up to "+BASE,BASE+" is preferred.",
               "Mentoring "+CREDIT,"0 - 1 year of software engineering experience",
               "11 years of software engineering experience","1 year of JavaScript",
               "You have 3 years of work experience and "+BASE,
               "Three years of professional software engineering experience. "+BASE,
               "1+ years of software engineering experience or equivalent degree.",
               CREDIT+". Internships do not count.",CREDIT+". Not open to new graduates.",
               "1 year of professional software engineering experience (internships included)",
               "Ability to provide 1 year of customer support","1 year of experience in the job offered"]
        for text in cases:
            with self.subTest(text=text):
                self.assertIsNone(experience.find("Software Engineer",text))
        for title in ["Senior Software Engineer","Hardware Applications Engineer","Intern Recruiter",
                      "Embedded Software Engineer","Software Engineer II","Staff Backend Engineer"]:
            with self.subTest(title=title):
                self.assertIsNone(catalog.extract("stripe",post(title=title),BASE))
        self.assertIsNone(catalog.extract("stripe",post(title="Software Engineer"),
                                          BASE+". Must be graduating in 2028."))

    def test_intern_and_grad_take_precedence_and_conflicts_are_not_rescued(self):
        for title,kind in [("Software Engineering Intern","intern"),("New Grad Backend Engineer","grad")]:
            self.assertEqual(catalog.extract("stripe",post(title=title),BASE)["kind"],kind)
        p=post(title="Backend Engineer")
        p["metadata"]=[dict(name="Employment Type",value_type="single_select",value="Intern")]*2
        self.assertIsNone(catalog.extract("stripe",p,CREDIT))

    def test_stale_evidence_clears_but_the_post_does_not_join_default_discovery(self):
        db=catalog.connect(":memory:")
        self.addCleanup(db.close)
        def sync(day,title,text):
            submitted=board(post(title=title,text=text))
            batch=catalog.apply_board(db,"stripe",submitted,"2026-12-"+day+"T12:00:00+00:00")
            self.assertFalse(screening.inspect("stripe",catalog.SITES["stripe"],batch)["unverified"])
            return catalog.snapshot(db)["jobs"][0]
        old=sync("20","Software Engineer",CREDIT)
        self.assertIn("实习可计入",old["limit"])
        now=sync("21","Software Engineer","Five years of experience.")
        self.assertTrue(now["changed"] and now["limit"])
        self.assertNotIn("levelEvidence",now)
        updated=sync("22","New Grad Software Engineer","Build services.")
        self.assertFalse(updated["limit"])
        self.assertEqual((updated["first"],updated["key"]),(old["first"],old["key"]))
        self.assertEqual(updated["kind"],"grad")
