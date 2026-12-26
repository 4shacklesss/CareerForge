"""Internship dates are independent of graduation and application deadlines."""
import unittest
from forge import catalog, conditions, internship
from test_catalog import post


def schedule(text):
    return [row for row in conditions.conditions(text) if row["type"]=="schedule"]


class PlacementDatesTests(unittest.TestCase):
    def test_flexible_start_year_has_no_deadline_or_graduation_inference(self):
        line="This internship has a flexible start date in 2027"
        job=catalog.extract("stripe",post(title="AI Programmer Intern",text=line),line+".")
        self.assertEqual(job["conditions"],[dict(type="schedule",quote=line)])
        self.assertEqual(job["window"],"unknown")
        self.assertNotIn("deadline",job)
        for text in ["Example "+line, "Unless "+line, line+" or 2028.", line+"?", line+" pending approval."]:
            self.assertEqual(schedule(text),[])

    def test_true_alternatives_make_one_statement_without_a_year_guess(self):
        line="This internship will take place from May 24 - August 13 or June 14 - Sept 3 (based on your summer schedule)"
        result=schedule(line+" and you can choose.")
        self.assertEqual(result,[dict(type="schedule",quote=line)])
        explicit="The internship program will run from June 1 through August 31, 2027"
        self.assertEqual(schedule(explicit+"."),[dict(type="schedule",quote=explicit)])
        two="We offer 2 internship start dates: May 17, 2027 - August 6, 2027 June 14, 2027 - September 3, 2027"
        self.assertEqual(schedule(two),[dict(type="schedule",quote=two)])
        job=catalog.extract("stripe",post(),line)
        self.assertEqual(job["window"],"unknown")
        self.assertNotIn("deadline",job)

    def test_spellings_and_order_do_not_create_conflicts_but_different_dates_do(self):
        first="This internship will take place from May 24 - August 13 or June 14 - Sept 3"
        same="Our internship runs from June 14 – September 3 or May 24 - Aug. 13"
        other="This internship will take place from May 17 - August 6 or June 14 - September 3"
        self.assertEqual(schedule(first+". "+same),[dict(type="schedule",quote=first)])
        rows=schedule(first+". "+same+". "+other+". "+other)
        self.assertEqual([r["quote"] for r in rows],[first,other])
        self.assertEqual([r["issue"] for r in rows],["different","different"])

    def test_validated_calendar_years_and_incomplete_alternatives(self):
        for text in [
            "The internship runs from February 30 to March 7.",
            "The internship runs from February 29, 2027 to March 7, 2027.",
            "The internship runs from May 31 to March 7.",
            "The internship runs from May 10, 2027 to July 8, 2026.",
            "Our internship will take place from May 1 to June 30 or a later term.",
            "We offer 2 internship start dates: May 10 - July 22.",
        ]:
            with self.subTest(text=text):
                row=schedule(text)[0]
                self.assertEqual(row["issue"],"review")
                self.assertIn(row["quote"],text)
        valid="The internship runs from December 14, 2027 to February 29, 2028"
        self.assertEqual(schedule(valid),[dict(type="schedule",quote=valid)])
        dated="The internship runs from June 7, 2027 to July 13, 2027"
        floating="The internship runs from June 7 to July 13"
        self.assertEqual(schedule(floating+". "+dated)[0]["quote"],dated)
        self.assertEqual(len(schedule(dated+". "+dated.replace("2027","2028"))),2)

    def test_ignored_deadlines_benefits_historical_examples_and_qualifiers(self):
        for line in ["Applications run from May 14 to June 2.", "Birth parents receive 16 weeks of paid parental leave.",
                     "Graduation between May 2027 and June 2028.",
                     "Example: The internship runs from May 14 to June 2.",
                     "Last summer our internship ran from May 14 to June 2.",
                     "Not required: Must be able to start internship on June 7, 2027.",
                     "Must be able to start internship on June 7, 2027 or a later date."]:
            with self.subTest(line=line):
                self.assertEqual(schedule(line),[])

    def test_new_list_item_not_negated_by_an_unrelated_qualification(self):
        quote="Must be able to start internship on June 7, 2027"
        self.assertEqual(schedule("Previous knowledge is NOT required "+quote+" You may apply."),
                         [dict(type="schedule",quote=quote,startMonth="2027-06")])
        self.assertIsNone(internship.start_month("Must be able to start internship on April 31, 2027"))
        self.assertIsNone(internship.start_month("Fellowships will begin Someday 2027."))
        self.assertEqual(internship.start_month("Fellowships will begin October 2026."),"2026-10")

    def test_coop_scope_and_other_time_commitments_preserve_alternatives(self):
        text="Summer 16-week co-op, or Summer 12-week internship. Co-ops are only available to students enrolled in a co-op program."
        rows=conditions.conditions(text)
        self.assertEqual([row["type"] for row in rows],["education","schedule"])
        self.assertIn("Co-ops are only",rows[0]["quote"])
        self.assertIn("or Summer 12-week internship",rows[1]["quote"])
        for line in [
            "Interns (12 or 16 weeks)", "Interns (12 or 16-week co-ops)",
            "As a summer intern, you’ll join our 12-16 week program",
            "Able to commit to a full-time, 12-week internship beginning in May/June 2027",
            "With a 5/3, 5/17, 6/1 or 6/14 start date",
            "This paid, ten-week internship is planned for early June through early August 2027, with a schedule of up to 40 hours per week",
        ]:
            with self.subTest(line=line):
                self.assertEqual(schedule(line),[dict(type="schedule",quote=line)])
        self.assertEqual(conditions.conditions("Cannot be enrolled in university classes during the internship period"),
                         [dict(type="education",quote="Cannot be enrolled in university classes during the internship period")])
