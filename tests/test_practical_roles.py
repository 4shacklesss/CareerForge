"""Adjacent titles require verifiable work, level and placement context."""
import unittest

from forge import catalog, levels, records, screening
from test_catalog import board, post


AI="Design and build AI agents that automate data workflows"
UI="Implement UI components and backend workflows of mission planning software"
TEAM="Interns in this pipeline may be considered for opportunities across a range of teams, including:"
DATA="Enterprise Data & AI: Builds data pipelines, monitoring and production-ready dashboards"
ALT=("2+ years of professional software development experience — or equivalent experience from a "
     "computer science degree, a bootcamp, or substantial personal/open-source projects")
STUDY=("This position is specifically designed for recent graduates who are ready to continue "
       "their education while beginning their professional software development careers")


class PracticalRoles(unittest.TestCase):
    def item(self,title,text):
        p=post(title=title,text=text)
        row=catalog.extract("stripe",p,text)
        if row:
            records.posting(row,"stripe",p["id"])
        return row

    def test_software_responsibilities_and_area_must_both_have_support(self):
        for title,action,areas in [
            ("Analytics Data Product Intern",AI,{"ai"}),
            ("Mission Applications Intern",UI,{"full","backend"}),
            ("Security Engineer Intern","Build and test tooling that uses frontier AI models",{"ai"}),
            ("IT Engineer Intern","You will work on meaningful projects and frequently ship code",set()),
            ("Data Engineering Intern","Write well-tested data pipeline code",{"data"}),
            ("Application Security Intern","Build and improve security tools and automation",set()),
            ("Cybersecurity Engineer Intern","Developing tools and automation to streamline, automate, and enhance workflows",set()),
        ]:
            with self.subTest(title=title):
                row=self.item(title,action+".")
                self.assertEqual(row["roleQuote"],action)
                self.assertNotIn("roleOption",row)
                self.assertTrue(areas<={e["area"] for e in row.get("areaEvidence",[]) if e["kind"]=="work"})
                self.assertTrue(catalog.is_target("stripe",post(title=title,text=action)))

    def test_optional_or_unrelated_work_is_not_a_primary_duty(self):
        for lead,tail in [("Past interns ",""),("You might ",""),("You will not ",""),
                          ("Our engineers ",""),(""," is not part of this job."),("","?")]:
            with self.subTest(lead=lead,tail=tail):
                self.assertIsNone(self.item("Analytics Data Product Intern",lead+AI+tail))
        for title in ("Sales Intern","Hardware IT Engineer Intern","Analytics Engineer",
                      "Semiconductor Analytics Engineer Intern","Senior Analytics Engineer"):
            self.assertIsNone(self.item(title,AI))
        self.assertIsNone(self.item("IT Engineer Intern","Python and React are preferred."))

    def test_placement_survives_as_an_option_in_all_direction_evidence(self):
        title="Information Technology & Applications Intern"
        row=self.item(title,TEAM+" Finance. "+DATA+".")
        self.assertEqual((row["roleOption"],row["roleQuote"]),(TEAM,DATA))
        self.assertEqual([(r["area"],r["kind"]) for r in row["areaEvidence"]],[("data","option")])
        for text in (DATA,TEAM+" No "+DATA,TEAM+" Other positions. "+DATA,TEAM+" "+DATA+" is not available.",
                     TEAM+" "+"x"*440+" "+DATA):
            self.assertIsNone(self.item(title,text))
        for patch in ({"roleQuote":""},{"roleOption":""},{"changed":True}):
            with self.assertRaises(ValueError):
                records.posting(dict(row,**patch),"stripe",12)

    def test_placement_and_duty_expire_together(self):
        db=catalog.connect(":memory:")
        self.addCleanup(db.close)
        title="Linux Engineer Intern"
        text="On any given day, we might be building robust automation to tackle a previously manual workflow."
        p=post(title=title,text=text)
        batch=catalog.apply_board(db,"stripe",board(p),"2026-12-20T12:00:00+00:00")
        self.assertFalse(screening.inspect("stripe",catalog.SITES["stripe"],batch)["unverified"])
        row=catalog.snapshot(db)["jobs"][0]
        self.assertIn("roleOption",row)
        catalog.apply_board(db,"stripe",board(post(title=title,text="Monitor uptime.")),"2026-12-21T12:00:00+00:00")
        new=catalog.snapshot(db)["jobs"][0]
        self.assertTrue(new["changed"])
        self.assertNotIn("roleOption",new)
        self.assertNotIn("roleQuote",new)

    def test_project_credit_is_explicit_and_preserves_years(self):
        row=self.item("Software Engineer",ALT+".")
        self.assertEqual(row["levelEvidence"],dict(field="alternative",source="description",quote=ALT))
        for text in [ALT+". Three years of industry experience required.",ALT+". Projects alone do not qualify.",
                     ALT+". At least one year of paid work required.",ALT.replace("2+","5+"),
                     "2+ years of work. Tell us about your personal/open-source projects."]:
            self.assertIsNone(levels.description(text))
        self.assertIsNone(self.item("Software Engineer II",ALT))

    def test_future_experience_and_entry_requirements_are_distinct(self):
        text=(STUDY+". By the time you complete your degree, you'll have also gained approximately "
              "three years of professional experience developing open source software. "
              "Be completing a bachelor's degree in Computer Science in Spring 2027. "
              "This position requires U.S. citizenship and a willingness and ability to obtain and "
              "maintain a security clearance. Employment visa sponsorship is not offered for this position.")
        row=self.item("Software Developer",text)
        self.assertEqual(row["levelEvidence"]["field"],"study")
        self.assertEqual(row["window"],"spring")
        self.assertIn("not offered",row["noSponsorQuote"])
        self.assertIn("authorization",{r["type"] for r in row["conditions"]})
        self.assertIsNone(self.item("Software Developer",text+" Must have three years of professional experience."))
        self.assertFalse(catalog.is_target("stripe",post(text="Graduating in the 2028 calendar year.")))

    def test_temporary_opportunity_needs_the_right_title(self):
        text=(UI+". Roles typically last for twelve weeks, and are salaried roles designed for students "
              "who have already received a bachelor's degree (or who will have done so before working at Example).")
        self.assertEqual(self.item("Mission Applications Associate",text)["levelEvidence"]["field"],"temporary")
        self.assertIsNone(self.item("Mission Applications",text))
