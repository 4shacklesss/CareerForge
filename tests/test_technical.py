from html import escape
import unittest

from forge import catalog, technical
from test_catalog import board, post


def parse(raw):
    return technical.extract(raw, catalog.clean(raw))


class TechnicalEvidence(unittest.TestCase):
    def test_bonus_after_a_baseline_does_not_downgrade_the_first_skill(self):
        first="Foundational programming skills in Python"
        second="with C++ experience considered a plus"
        line=first+", "+second
        for heading,kind in [("What we're looking for","qualification"),
                             ("Minimum qualifications","required"),("Nice to have:","preferred")]:
            with self.subTest(heading=heading):
                rows=parse(heading+"\n"+line)
                self.assertEqual([(row["kind"],row["skills"],row["quote"]) for row in rows],
                                 [(kind,["Python"],first),("preferred",["C++"],second)])
                self.assertEqual(rows[0]["heading"],heading)
                if kind!="preferred":
                    self.assertNotIn("heading",rows[1])
        for text in ("Experience in Java and Python is a plus.",
                     "No experience with Python, with C++ experience preferred.",
                     "Knowledge of Java, with Python experience preferred or required by some teams.",
                     "If you know Go, with Java experience a bonus.",
                     "Experience in Python, with mentoring experience preferred."):
            self.assertEqual(list(technical.clauses(text)),[text])

    def test_preferred_mobile_experience_is_never_a_required_skill(self):
        pid="00000000-0000-0000-0000-000000000022"
        first="Proficiency in coding with Swift."
        second="Prior internship or work experience on a native mobile application."
        third="Experience with Kotlin."
        row=post(pid,"iOS Engineer Intern",text=" ".join([first,second,third]))
        row["sections"]=[("Qualifications",first),("Nice to have:",second+" "+third)]
        job=catalog.extract("lv-matchgroup",row,row["content"])
        self.assertEqual([(g["skills"],g["kind"]) for g in job["technical"]],
                         [(["Swift"],"qualification"),(["Kotlin"],"preferred")])
        self.assertEqual(job["technical"][1]["headingSource"],"list")
        self.assertFalse(any(c["type"]=="experience" for c in job.get("conditions",[])))

    def test_tokens_respect_aliases_languages_and_boundaries(self):
        names=technical.terms("JavaScript, Go, PostgreSQL / Postgres, C++17, Node.js, React Native, K8s, C#.")
        self.assertEqual(names,["JavaScript","Go","PostgreSQL","C++","Node.js","React Native","Kubernetes","C#"])
        self.assertEqual(technical.terms("go and react to rust. Go-to-market. Spark Fun. C-suite. Enjoy the rest."),[])
        self.assertEqual(technical.terms("languages: C/C++, TypeScript, CI/CD, Linux and Git."),["C","C++","TypeScript","CI/CD","Linux","Git"])
        self.assertEqual(technical.terms("MySQL GitHub Skills JSon"),["MySQL"])
        self.assertEqual(technical.terms("使用Python、Postgres和Redis实现API"),["Python","PostgreSQL","Redis"])

    def test_one_of_and_examples_do_not_become_required(self):
        response=parse(escape("<h3>Minimum qualifications</h3><ul><li>Fluency in at least "
                              "<strong>one</strong> language (e.g., Python, Go, Java)</li></ul>"))
        self.assertEqual(len(response),1)
        self.assertEqual(response[0]["skills"],["Python","Go","Java"])
        self.assertEqual(response[0]["kind"],"choice")
        self.assertEqual(response[0]["heading"],"Minimum qualifications")
        self.assertEqual(response[0]["quote"],"Fluency in at least one language (e.g., Python, Go, Java)")
        for sentence in ["Experience with Java or Ruby.", "Experience with C++/Python.",
                         "Experience with databases, such as MySQL.", "Fluency in one of Java and Kotlin."]:
            with self.subTest(sentence=sentence):
                self.assertEqual(parse("Requirements\n"+sentence)[0]["kind"],"choice")

    def test_crlf_plain_jd_preference_and_work_sections(self):
        jd=("RESPONSIBILITIES\r\n- Implement services using Go.\r\n"
            "REQUIREMENTS\r\n- Experience with Python and SQL.\r\n"
            "PREFERRED QUALIFICATIONS:\r\n- Experience building services with FastAPI or Django.\r\n"
            "Benefits\r\n- Free AWS courses.\r\n")
        groups=parse(jd)
        self.assertEqual([g["kind"] for g in groups],["required","preferred","work"])
        self.assertEqual(groups[0]["skills"],["Python","SQL"])
        self.assertEqual(groups[1]["heading"],"PREFERRED QUALIFICATIONS:")
        self.assertEqual(groups[2]["quote"],"Implement services using Go.")
        self.assertNotIn("AWS",str(groups))

    def test_qualification_is_not_the_same_as_a_hard_condition(self):
        self.assertEqual(parse("Qualifications:\nProficiency in SQL.")[0]["kind"],"qualification")
        self.assertEqual(parse("Python is required.")[0]["kind"],"required")
        self.assertEqual(parse("Requirements\nWe work mostly in Python and Go.")[0]["kind"],"work")
        self.assertEqual(parse("Requirements\nTechnical knowledge of Go is a plus.")[0]["kind"],"preferred")
        self.assertEqual(parse("SQL is preferred but not required.")[0]["kind"],"preferred")
        self.assertEqual(parse("Requirements\nNo prior experience with Java is necessary."),[])
        self.assertEqual(parse("Experience with Docker is not required."),[])
        self.assertEqual(parse("Qualifications\nAbout us:\nOur product supports SQL.")[0]["kind"],"mention")
        self.assertEqual(parse("What you'll achieve\nLearn how to use Python.")[0]["kind"],"work")
        self.assertEqual(parse("Programming experience (e.g., Java or Go).")[0]["kind"],"choice")

    def test_no_silent_source_rewrite_and_no_hidden_scripts(self):
        self.assertEqual(parse("<script>Python is required.</script><style>Java</style>"),[])
        self.assertEqual(technical.extract("Postgres is required.","Different text."),[])
        self.assertEqual(parse("NO TECHNOLOGIES\nSponsorship is available."),[])
        text="Experience with Git. Experience with Git."
        self.assertEqual(len(parse(text)),1)
        self.assertEqual(parse("a"*280+" Python"),[])

    def test_rules_recomputed_and_withdrawn_on_changed_title(self):
        db=catalog.connect(":memory:")
        self.addCleanup(db.close)
        def run(day,**kw):
            catalog.refresh(db,["stripe"],lambda _:board(post(**kw)),day)
            return catalog.snapshot(db)["jobs"][0]
        first=run("2026-12-01",text="Minimum requirements\nPython experience.")
        self.assertEqual(first["technical"][0]["kind"],"required")
        second=run("2026-12-02",text="Nice to haves\nReact is a plus.")
        self.assertEqual(second["skills"],["React"])
        self.assertNotIn("Python",str(second.get("technical")))
        third=run("2026-12-03",title="Office Manager",text="React")
        self.assertTrue(third["changed"])
        self.assertEqual(third["skills"],[])
        self.assertNotIn("technical",third)
