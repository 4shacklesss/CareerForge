"""Synthetic phrases with both supporting and misleading context."""
import unittest
from forge.catalog import connect, refresh, snapshot, extract
from forge.eligibility import extract as facts
from test_catalog import board, post


YES="We do sponsor and take over sponsorship of employment visas for this role."
NO="This position is not eligible for immigration sponsorship."


class EligibilityTests(unittest.TestCase):
    def test_december_to_june_requires_explicit_graduation_language(self):
        for separator in ["-", " – ", "—", " to ", " and "]:
            phrase="You will graduate between December 2027"+separator+"June 2028"
            self.assertEqual(facts(phrase+" You have experience."),{"window":"dec","dateQuote":phrase})
        phrase="You will graduate between December 2027-June 2028"
        for line in ["Our program runs between December 2027-June 2028",
                     "Preferred: "+phrase, "If "+phrase, "Example "+phrase, phrase+"?",
                     phrase+" or September 2028.",phrase+" is optional.",phrase+" unless approved.",
                     "You will graduate between November 2027-June 2028."]:
            with self.subTest(line=line):
                self.assertEqual(facts(line),{})
        conflict=facts(phrase+". Must be graduating in 2028.")
        self.assertEqual(conflict,{"dateConflict":True})

    def test_alternative_years_are_intersected_with_the_2027_profile(self):
        for text,expected in [
            ("Graduation date in Fall 2027 or Spring 2028.", "fallTerm"),
            ("Must be graduating in December 2026 or Spring 2027.", "spring"),
            ("Must be graduating in December 2027 or Spring 2028.", "dec"),
            ("Graduating in Summer of 2027 or earlier.", "summer"),
            ("Students graduating December 2027 or later", "dec"),
            ("Graduating between September 2027 - July 2028", "fall"),
            ("Must be planning on graduating in 2027.", "year"),
            ("Graduation Year: Winter 2027 or Spring/Summer 2028.", "winter"),
            ("Must graduate before Summer 2028.", "student"),
        ]:
            with self.subTest(text=text):
                row=facts(text)
                self.assertEqual(row["window"],expected)
                self.assertIn(row["dateQuote"],text)
                self.assertNotIn("ruleLimit",row)

    def test_internship_dates_preferences_questions_and_alternatives_cannot_exclude(self):
        for text in [
            "Summer 2028 internship. Posted 2026.",
            "Do you expect to be graduating in 2028?",
            "Must be graduating in 2028 or 2027.",
            "Must be graduating in December 2027 or Spring 2028 or Spring 2027.",
            "Example: Must be graduating in 2028.",
            "Not graduating in December 2027 or Spring 2028.",
            "We prefer: Currently pursuing a graduate degree (Master's or PhD).",
            "3-5 years of experience preferred.",
        ]:
            with self.subTest(text=text):
                self.assertEqual(facts(text),{})
                self.assertFalse(extract("stripe",post(),text)["higher"])

    def test_explicit_exclusions_are_reversible_and_evidence_is_preserved(self):
        for text,reason in [
            ("Must be planning on graduating in 2028.", "限 2028 届"),
            ("You need to graduate by Dec 2026 and be able to start in January.", "2026"),
            ("With a graduate date in early to mid 2028", "2028"),
            ("This role requires 3-5 years of full-time, post-graduation work experience.", "3 年"),
        ]:
            row=facts(text)
            self.assertIn(reason,row["ruleLimit"])
            self.assertIn(row.get("dateQuote") or row["experienceQuote"],text)
        mixed=facts("Must be graduating in 2028. Must be graduating in 2027.")
        self.assertTrue(mixed["dateConflict"])
        self.assertNotIn("ruleLimit",mixed)
        self.assertNotIn("window",mixed)

    def test_summer_deadline_and_named_term_are_distinct(self):
        for expression,kind in [("graduating by December 2026 or Summer 2027","summer"),
                                ("graduating December 2026 or Summer 2027","summerTerm")]:
            with self.subTest(expression=expression):
                result=facts("Related degree, "+expression+" - Programming experience.")
                self.assertEqual(result["window"],kind)
                self.assertEqual(result["dateQuote"],expression)
                self.assertEqual(facts("Preferred: "+expression),{})
                self.assertEqual(facts(expression+" or later"),{})

    def test_education_snippets_keep_alternatives_and_preferences(self):
        for text in ["undergraduate or graduate degree", "undergraduate/graduate degree",
                     "We prefer: Currently pursuing a graduate degree (Master's or PhD)",
                     "DESIRABLE CANDIDATES Students enrolled in a PhD program"]:
            job=extract("stripe",post(),text+" in engineering.")
            self.assertEqual(job["quote"],text)
            self.assertFalse(job["higher"])
            self.assertNotIn("ruleLimit",job)
        self.assertEqual(extract("stripe",post(),"Remove dates of graduation from your CV.")["quote"],"")

    def test_negative_and_conditional_sponsorship_are_separate(self):
        self.assertEqual(facts(YES)["visaQuote"],YES)
        self.assertIn("noSponsorQuote",facts(NO))
        self.assertIn("noSponsorQuote",facts("Visa sponsorship is not available for our new grad positions."))
        self.assertIn("visaCaution",facts("The company may not be able to employ candidates or support future H-1B sponsorship at this time."))
        self.assertIn("visaConflict",facts(YES+" "+NO))
        for text in [NO,YES+" "+NO,"Do you require visa sponsorship?", "Will you now or in the future need sponsorship?",
                     "U.S. Person Required","F-1 students are eligible if they are using Curricular Practical Training (CPT)."]:
            self.assertNotIn("visaQuote",facts(text))
        self.assertIn("authQuote",facts("U.S. Person Required"))

    def test_reclassification_drops_stale_evidence_without_losing_listing(self):
        db=connect(":memory:")
        self.addCleanup(db.close)
        def get(day,**fields):
            refresh(db,["stripe"],lambda _:board(post(**fields)),day)
            return snapshot(db)["jobs"][0]
        original=get("2026-12-01",text="Must be graduating in 2028. "+NO)
        self.assertEqual(original["limit"],"限 2028 届")
        self.assertIn("noSponsorQuote",original)
        changed=get("2026-12-02",title="Unrelated listing",text="No evidence")
        self.assertTrue(changed["changed"])
        self.assertFalse(changed["limit"])
        self.assertNotIn("noSponsorQuote",changed)
        self.assertFalse(changed.get("dateQuote"))
        final=get("2026-12-03",text="Must be graduating in 2027.")
        self.assertEqual(final["key"],original["key"])
        self.assertEqual(final["first"],original["first"])
        self.assertFalse(final["limit"])
        self.assertEqual(final["window"],"year")
