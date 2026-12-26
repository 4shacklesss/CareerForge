import unittest

from forge import catalog, conditions, submission
from test_catalog import post


class SubmissionTests(unittest.TestCase):
    def test_hiring_until_filled_does_not_establish_an_application_deadline(self):
        for line in ["We will be hiring interns on a rolling basis until all roles are filled.",
                     "Recruitment will be ongoing until teams find an ideal match."]:
            job=catalog.extract("stripe",post(text=line),line)
            self.assertEqual(job["submission"],[dict(kind="untilFilled",quote=line)])
            self.assertNotIn("deadline",job)
            for changed in ["Previous: "+line,"Example: "+line,line+" However, the policy expired.",
                            line.replace("until","only if"),"Review on a rolling basis."]:
                self.assertEqual(submission.extract(changed),[])

    def test_rolling_limit_and_retry_quote(self):
        cap=("These limits apply to all roles: Candidates may submit up to 4 applications "
             "during any rolling 21-day period.")
        repeat=("Candidates may not reapply to the same role while an application is active "
                "or within 60 days of receiving a rejection.")
        self.assertEqual(submission.extract(cap+" "+repeat),[
            dict(kind="limit",count=4,span=21,unit="day",quote=cap),
            dict(kind="reapply",quote=repeat)])

    def test_month_and_day_have_distinct_units(self):
        months="Application Limit: Candidates may submit a maximum of 2 applications within a 5-month period."
        days=("Application Limit: Candidates may submit no more than 2 applications in any 91 days. "
              "Within that time, they may apply to each role only once.")
        self.assertEqual(submission.extract(months),[dict(kind="limit",count=2,span=5,unit="month",quote=months)])
        self.assertEqual(submission.extract(days),[dict(kind="limit",count=2,span=91,unit="day",quote=days)])
        self.assertEqual(submission.extract(days+" "+months),
                         [dict(kind="conflict",quote=s) for s in (days,months)])

    def test_negation_exception_and_unrelated_numbers(self):
        sentence="Candidates may submit up to 5 applications during any rolling 30-day period."
        for text in ["Previous policy: "+sentence, "Example: "+sentence, "If "+sentence,
                     sentence+" This does not apply to students.",sentence+" Exceptions are listed below.",
                     "We expect to receive 4 applications within a 3-month period.",
                     "Applicants answer 3 questions. We will respond in 5 days.",
                     "Candidates may submit up to 3 applications per business unit.",
                     "An updated resume / CV is preferred. Accepts PDF or DOCX.",
                     "You may submit one application per role each year, unless otherwise noted."]:
            with self.subTest(text=text):
                self.assertEqual(submission.extract(text),[])

    def test_recommendations_and_format_are_not_company_wide_limits(self):
        for raw,kind in [
            ("To be in consideration for multiple roles, you will need to apply to each one individually "
             "- please apply to the top 2 roles you are interested in.","multiple"),
            ("An updated resume / CV - please do so in PDF format.","pdf"),
            ("You may submit one application per role each year.","annual"),
            ("Please only apply to the internship role that best fits your interest / experience. "
             "Multiple applications may result in delayed review of your application.","delay")]:
            record=catalog.extract("stripe",post(text=raw),raw)
            self.assertEqual(record["submission"],[dict(kind=kind,quote=raw)])
            self.assertNotIn("ruleLimit",record)
            self.assertNotIn("visaQuote",record)

    def test_start_dates_and_final_internship_do_not_establish_graduation_date(self):
        text=("Fellowships will begin October 2026. This should be your final internship before graduating. "
              "Must be able to start internship on June 7, 2027")
        job=catalog.extract("stripe",post(text=text),text)
        self.assertEqual(job["window"],"unknown")
        self.assertNotIn("deadline",job)
        self.assertEqual([row["type"] for row in job["conditions"]],["education","schedule","schedule"])
        job["changed"]=True
        conditions.enrich(job,text)
        self.assertNotIn("conditions",job)
