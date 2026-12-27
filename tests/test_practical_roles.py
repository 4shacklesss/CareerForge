"""Adjacent titles require verifiable work, level and placement context."""
import unittest

from forge import catalog, education, eligibility, levels, records, screening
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
    def test_applied_ai_duty_needs_a_real_product_and_preserves_december_and_degree_preference(self):
        action="Leverage large language models (LLMs) to solve novel problems and create new product capabilities"
        window="expected graduation date between Dec 2027 - 2029"
        degree=("B.S., M.S. or Ph.D. Student: currently pursuing a degree in Data Science, Computer Science, "
                "Math, Physics, Economics, Statistics, or other quantitative fields")
        note="Graduate degrees are preferred, but not a must"
        text=action+". "+degree+" with an "+window+". "+note+". - Strong ML fundamentals."
        row=self.item("Applied Scientist Intern",text)
        self.assertEqual(row["roleQuote"],action)
        self.assertEqual(row["areaEvidence"],[dict(area="ai",kind="work",quote=action)])
        self.assertEqual((row["window"],row["dateQuote"]),("dec",window))
        self.assertEqual([e["quote"] for e in row["degree"]["evidence"]],[degree,note])
        self.assertFalse(row["higher"])
        for bad in ["Past interns "+action,"Do not "+action,"Ability to "+action,
                    "Experience with LLMs.",action+" is optional."]:
            self.assertIsNone(self.item("Applied Scientist Intern",bad))
        self.assertIsNone(self.item("Manufacturing Intern",text))
        self.assertNotIn("dateQuote",eligibility.extract("Example: "+window+"."))

    def test_graduate_degree_in_qualifications_does_not_become_an_undergraduate_offer(self):
        duty="Write code and documentation, participate in code reviews, and learn established engineering practices"
        clause="What you bring Currently pursuing a graduate degree in Computer Science"
        text=duty+". "+clause+"."
        row=self.item("Enterprise Security Intern",text)
        self.assertTrue(row["higher"])
        self.assertFalse(catalog.is_target("stripe",post(title="Enterprise Security Intern",text=text)))
        for modified in ["Preferred: "+clause,clause+" or equivalent experience.",
                         clause+" is not required.",clause+" or a bachelor's degree."]:
            self.assertNotEqual((education.classify("Intern",modified) or {}).get("status"),"advanced")

    def test_an_automation_example_is_neither_a_promised_assignment_nor_an_ai_role(self):
        for title,intro,quote in [
            ("Windows Engineer Intern","Your projects may vary in scope and content, they could include things like::",
             "Developing and maintaining tools and applications related to Windows automation and configuration management"),
            ("Trading Desk Operations Engineer Intern","On a given day, a TDOE might",
             "write code, often with AI tools, to automate an error-prone process")]:
            text=intro+" "+quote+". Planning to graduate in 2027 or 2028."
            row=self.item(title,text)
            self.assertEqual((row["roleOption"],row["roleQuote"]),(intro,quote))
            self.assertEqual(row["window"],"year")
            self.assertNotIn("areaEvidence",row)
            self.assertIsNone(self.item(title,quote))
            self.assertIsNone(self.item(title,intro+" not "+quote))
            self.assertIsNone(self.item(title.replace(" Intern",""),text))

    def test_python_tools_coop_keeps_application_materials_and_two_possible_start_months(self):
        duty="Develop Python scripts and tools to calculate quantitative metrics and visualize complex data for collision assessment"
        material=("To be considered for an internship/co-op, please add your most up to date "
                  "academic transcripts alongside your resume for further review.")
        period=("The summer internship is expected to start May/June 2027 and continue on a "
                "full-time basis (40 hours/week) to August/September 2027.")
        title="Safety Methodologies Internship/Co-op 2027"
        text=material+" - "+period+" - "+duty+"."
        row=self.item(title,text)
        self.assertEqual(row["roleQuote"],duty)
        self.assertEqual(row["submission"],[dict(kind="transcript",quote=material)])
        self.assertEqual(row["conditions"],[dict(type="schedule",quote=period)])
        self.assertNotIn("submission",self.item(title,duty+". Example: "+material))
        self.assertIsNone(self.item(title,"Experience using Python for collision assessment."))
        self.assertIsNone(self.item("Other Research Intern",text))
        self.assertIsNone(self.item("Data Science Intern","Recent intern projects have included: Building agents."))

    def test_recent_degree_and_project_credit_are_both_in_the_quote(self):
        text=("0–2 years of professional software engineering experience (internships, co-ops, "
              "and strong personal or open-source projects count), or a recent CS degree with equivalent hands-on work")
        duty="Help build and maintain distributed services that back our model API products."
        row=self.item("Software Engineer - Platform",duty+" "+text+".")
        self.assertEqual(row["levelEvidence"]["quote"],text)
        self.assertEqual({a["area"] for a in row["areaEvidence"]},{"ai","backend"})
        self.assertIsNone(self.item("Software Engineer - Platform",text+" or four years of engineering experience."))

    def test_specific_advanced_enrollment_track_allows_abstention(self):
        line="Currently pursuing a Master's or PhD degree in Computer Science"
        self.assertEqual(education.classify("ML Intern",line+".")["status"],"advanced")
        for text in ["Preferred: "+line,"Our team members are "+line,line+" or equivalent experience.",
                     line+" or a bachelor's degree.",line+" is not required.","Mentoring students "+line]:
            with self.subTest(text=text):
                self.assertNotEqual((education.classify("ML Intern",text) or {}).get("status"),"advanced")

    def test_required_work_experience_overrides_numeral_in_title(self):
        for n,line in [(2,"2+ years experience developing software in a professional environment"),
                       (4,"4+ years of full-stack development (modern JS or TS, backend, cloud)")]:
            text="What You Bring. A track record of delivery. "+line+"."
            p=post(title="Full Stack Software Engineer I",text=text)
            row=catalog.extract("stripe",p,text)
            self.assertEqual(row["experienceQuote"],line)
            self.assertIn(str(n),row["ruleLimit"])
            self.assertFalse(catalog.is_target("stripe",p))
        self.assertIsNone(self.item("Technical Software Support Engineer I","Answer customer questions."))
        for lead,tail in [("You have no more than ",""),("Our team has ",""),
                          ("Minimum qualifications: "," or equivalent education."),
                          ("What you bring: "," is preferred."),("You have: Nice to have ","")]:
            with self.subTest(lead=lead,tail=tail):
                self.assertNotIn("ruleLimit",eligibility.extract(lead+line+tail))

    def test_return_to_school_schedule_and_authorization_are_separate(self):
        dates="Must be returning to school following the completion of the Summer 2027 internship to continue degree requirements"
        work="Ability to commit to a full-time (40 hours/week) schedule for the duration of the 10-week summer program."
        visa="At this time, Example will not sponsor a new applicant for employment authorization for this position"
        row=self.item("Software Engineering Intern",dates+". "+work+" "+visa+".")
        self.assertEqual(row["window"],"student")
        self.assertEqual(row["dateQuote"],dates)
        self.assertEqual(row["noSponsorQuote"],visa)
        self.assertTrue(any(c["type"]=="schedule" and c["quote"]==work for c in row["conditions"]))
        self.assertNotIn("noSponsorQuote",eligibility.extract(visa+"?"))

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
