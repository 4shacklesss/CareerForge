"""Synthetic degree evidence and changes affecting the undergraduate view."""
from contextlib import closing
import json
import unittest

from forge import catalog, education
from test_catalog import board, post


class DegreeEvidenceTests(unittest.TestCase):
    def inspect(self,text,title="Software Engineering Intern"):
        data=post(title=title,text=text)
        job=catalog.extract("stripe",data,text)
        for piece in (job.get("degree") or {}).get("evidence",[]):
            self.assertIn(piece["quote"],title if piece["source"]=="title" else text)
            self.assertEqual(set(piece),{"kind","source","quote"})
        return job

    def test_parenthetical_degree_and_hidden_recruiting_tag(self):
        phrase="Currently enrolled in an undergraduate (Bachelor's) or Master's degree program in CS or a related discipline"
        for content in [phrase,phrase.replace("Bachelor's","Bachelor’s"),phrase.replace("Bachelor's","B.S.")]:
            job=self.inspect(content+" Foundational programming skills in Python.")
            self.assertEqual(job["degree"]["status"],"bachelor")
            self.assertEqual(job["degree"]["evidence"][0]["quote"],content)
            self.assertFalse(job["higher"])
            self.assertIsNone(education.classify("AI Programmer Intern","Not "+content))
        text="Pursuing a Bachelor’s or Master’s degree in Computer Science."
        evidence=self.inspect(text+" #LI-XX2 Our company provides amenities.")["degree"]["evidence"]
        self.assertEqual(evidence[0]["quote"],text)

    def test_explicit_mandatory_language_excludes_with_direct_evidence(self):
        for content in [
            "Required Skills and Experience: Currently pursuing a Ph.D. with published research.",
            "Required Qualifications: Pursuing a master's degree in Computer Science.",
            "Minimum requirements: Currently enrolled in a doctoral program.",
            "You must be pursuing a PhD or MS in engineering.",
            "Minimum qualifications: - Currently pursuing a graduate degree (Master's or PhD).",
        ]:
            with self.subTest(content=content):
                job=self.inspect(content)
                self.assertTrue(job["higher"])
                self.assertEqual(job["degree"]["status"],"advanced")
                evidence=job["degree"]["evidence"]
                self.assertEqual(evidence[0]["kind"],"required")
                self.assertIn(evidence[0]["quote"],content)
                self.assertFalse(catalog.is_target("stripe",post(text=content)))

    def test_alternatives_modifiers_and_pay_do_not_hard_filter(self):
        for content in [
            "Currently pursuing a PhD in AI.",
            "We prefer: Currently pursuing a graduate degree (Master’s or PhD).",
            "Desirable candidates students enrolled in a PhD program in statistics.",
            "Do you think you must be pursuing a doctorate?",
            "Example: Must be enrolled in a PhD program.",
            "Required Qualifications: Pursuing a PhD or a bachelor's degree with experience.",
            "Required Qualifications: Pursuing a PhD in CS, or equivalent work experience.",
            "Must be pursuing a Ph.D. preferred but not required.",
            "This is not required skills and experience: currently pursuing a PhD.",
            "Hourly PhD Pay is $80. PhD students mentor the team.",
            "No master's degree is required.",
            "Students enrolled in a master's program can also apply.",
            "Open to Masters or PhD students entering their final year of study or undergraduates.",
        ]:
            with self.subTest(content=content):
                self.assertFalse(self.inspect(content)["higher"])
        self.assertNotIn("degree",self.inspect("Hourly pay for Bachelor's degree students is $60."))
        self.assertNotIn("degree",self.inspect("Undergraduate students are not eligible."))

    def test_title_alternatives_and_soft_words(self):
        for title in [
            "Software Engineer Intern (BS / MS / PhD)", "Software Engineer Intern (B.S./Ph.D.)",
            "B.Sc./Masters Software Engineer Intern", "Software Engineering Intern - PhD preferred",
            "Software Engineer Intern, Master Data", "Software Engineer Intern (No PhD required)",
        ]:
            with self.subTest(title=title):
                self.assertFalse(self.inspect("",title)["higher"])
                self.assertEqual(catalog.restriction(title,"San Francisco, CA"),"")
        self.assertTrue(self.inspect("","Software Engineer Intern (Masters/PhD)")["higher"])

    def test_bachelor_alternatives_and_preferences_remain_visible_together(self):
        for expression in [
            "Pursuing a BS/BA, MS, or PhD in Computer Science.",
            "Working towards a B.S., M.S., Ph.D., or advanced degree in engineering.",
            "Undergraduate or graduate candidates in Engineering.",
            "Desirable Candidates Undergraduate or graduate candidates in Computer Science.",
            "This opportunity is open to freshmen and sophomores, as well as juniors and seniors in college.",
            "Currently enrolled in a BS, MS or PhD program in Computing.",
            "Bachelor of Science or Master of Science in Computer Science.",
            "A Bachelor’s degree or equivalent practical experience.",
        ]:
            with self.subTest(expression=expression):
                row=self.inspect(expression)
                self.assertEqual(row["degree"]["status"],"bachelor")
                self.assertEqual(row["degree"]["evidence"][0]["quote"],expression)
                self.assertFalse(row["higher"])
        info=self.inspect("Currently pursuing a Bachelor's degree in Computing. "
                          "We prefer: Currently pursuing a graduate degree (Master's or PhD).",
                          "BS/MS/PhD Software Engineer Intern")["degree"]
        self.assertEqual(info["status"],"bachelor")
        self.assertEqual([e["kind"] for e in info["evidence"]],["bachelor","bachelor","preferred"])
        self.assertNotIn("degree",self.inspect("We have seen great interest from undergrads in the community."))
        mixed="A referral is a plus but not required Note this opportunity is open to freshmen and sophomores, as well as juniors and seniors in college."
        self.assertEqual(self.inspect(mixed)["degree"]["status"],"bachelor")
        self.assertNotIn("degree",self.inspect("This opportunity is not open to freshmen and sophomores, as well as juniors and seniors in college."))

    def test_conflicting_title_and_body_do_not_hide_or_misrepresent_the_role(self):
        cases=[("PhD Software Engineer Intern","Pursuing a Bachelor's degree in science."),
               ("Software Engineer Intern (BS/MS)","Minimum requirements: Currently pursuing a PhD.")]
        with closing(catalog.connect(":memory:")) as db:
            for title,content in cases:
                with self.subTest(title=title):
                    catalog.apply_board(db,"stripe",board(post(title=title,text=content)),"2027-01-02")
                    job=catalog.snapshot(db)["jobs"][0]
                    self.assertEqual(job["degree"]["status"],"conflict")
                    self.assertEqual(job["limit"],"")
                    self.assertFalse(job["higher"])

    def test_removed_or_changed_requirements_do_not_linger(self):
        with closing(catalog.connect(":memory:")) as db:
            def update(day,text,title="Software Engineering Intern"):
                catalog.apply_board(db,"stripe",board(post(title=title,text=text)),day)
                return catalog.snapshot(db)["jobs"][0]
            original=update("2027-01-02","Required Qualifications: Pursuing a PhD with research experience.")
            self.assertTrue(original["higher"])
            updated=update("2027-01-03","Currently pursuing a Bachelor's degree in software engineering.")
            self.assertEqual(updated["key"],original["key"])
            self.assertFalse(updated["higher"])
            self.assertEqual(updated["degree"]["status"],"bachelor")
            self.assertNotIn("degree",update("2027-01-04","No degree required."))
            update("2027-01-05","Currently pursuing a Bachelor's degree in software engineering.")
            changed=update("2027-01-06","New responsibilities.","Account Executive")
            self.assertTrue(changed["changed"])
            self.assertNotIn("degree",changed)
            self.assertNotIn("degree",json.loads(db.execute("SELECT payload FROM listings").fetchone()[0]))

    def test_reviewed_quote_is_not_overwritten_by_a_machine_reading(self):
        with closing(catalog.connect(":memory:")) as db:
            reviewed=self.inspect("Pursuing a Bachelor's degree in Computing.")
            reviewed.update(quote="Build applications.",reviewed="2026-12-10")
            db.execute("INSERT INTO listings VALUES(?,?,?,?,?,NULL)",
                       ("stripe",reviewed["id"],json.dumps(reviewed),"2026-12-10","2026-12-10"))
            text="Build applications. Minimum requirements: Pursuing a doctorate."
            catalog.apply_board(db,"stripe",board(post(title=reviewed["title"],text=text)),"2027-01-03")
            row=catalog.snapshot(db)["jobs"][0]
            self.assertEqual(row["quote"],"Build applications.")
            self.assertTrue(row["higher"])
            self.assertEqual(row["degree"]["status"],"advanced")
