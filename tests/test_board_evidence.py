"""Regression checks for publicly observed mismatches between headline and body."""
import unittest

from forge import catalog, conditions, eligibility, records, screening, smart, tracks
from test_smart import BOARD, SLUG, row, fixture


class CareerEvidence(unittest.TestCase):
    def test_part_time_is_a_contract_only_and_a_malformed_board_still_fails(self):
        items=[row(title="Industrial Painter",level="not_applicable",contract="part-time"),row(index=2)]
        result=smart.download(SLUG,fixture(items=items))
        self.assertTrue(result["jobs"][0]["summaryOnly"])
        self.assertEqual(result["jobs"][1]["srContract"],"intern")
        for data in [row(contract="part-"),row(contract="short/term"),row(contract="not-a-contract"),
                     row(level="part-time"),row(contract=""),row(level="internship ")]:
            with self.subTest(data=data),self.assertRaises(ValueError):
                smart.identity(data,SLUG)

    def test_explicit_experience_paths_override_an_entry_label_without_collapsing_degrees(self):
        text=("Required: Bachelor's Degree in Computer Science, Information Systems, Engineering, "
              "or a related field with 4 years of relevant experience; or a Master's Degree with "
              "2 years of relevant experience.")
        post=dict(id=123,title="Software Engineer, Facilities and Laboratory Systems",
                  location={"name":"Tempe, AZ, United States"},srLevel="entry_level",
                  srContract="permanent",content=text)
        job=catalog.extract(BOARD,post,text)
        self.assertEqual(job["kind"],"grad")
        self.assertEqual(job["ruleLimit"],"本科需 4 年或硕士需 2 年相关经验")
        self.assertEqual(job["experienceQuote"],text)
        for variant in ["Example: "+text,"Not "+text,text+" Or equivalent training.",
                        text.replace("2 years","0 years"),text.replace("Required","Preferred")]:
            self.assertNotIn("ruleLimit",eligibility.extract(variant))

    def test_graduation_range_and_return_after_internship_are_separate_facts(self):
        window="Graduation date between December 2027 – June 2028"
        requirement="Must be enrolled in university the semester following your internship and graduate within 1-year post internship"
        text=window+" "+requirement+" Preferred Qualifications: Python."
        result=eligibility.extract(text)
        self.assertEqual((result["window"],result["dateQuote"]),("dec",window))
        self.assertIn(dict(type="education",quote=requirement),conditions.conditions(text))
        for other in [text.replace("Graduation date","Internship dates"),"Example: "+text,
                      "Preferred "+text,text.replace("Must be","or June 2027. Must be")]:
            self.assertNotIn("window",eligibility.extract(other))
        self.assertNotIn("window",eligibility.extract("Internship begins in December 2027."))

    def test_explicit_immigration_restriction_and_examples_travel_together(self):
        no=("At this time, Example is not considering applicants for this position that require any type "
            "of immigration sponsorship (additional work authorization or permanent work authorization) "
            "now or in the future to work in the United States.")
        examples="This includes, but IS NOT LIMITED TO: F1-OPT, F1-CPT, H-1B, TN, L-1, J-1, etc."
        text=no+" "+examples
        self.assertEqual(eligibility.extract(text)["noSponsorQuote"],text)
        for other in [examples,"Will you require sponsorship? "+examples,no.replace("not ",""),
                      "Example: "+text,no[:-1]+" unless authorized."]:
            self.assertNotIn("noSponsorQuote",eligibility.extract(other))
        conflict=eligibility.extract(text+" We do sponsor and take over sponsorship of employment visas for this role.")
        self.assertTrue(conflict["visaConflict"])
        self.assertNotIn("visaQuote",conflict)

    def test_suspicious_year_spacing_is_visible_but_never_guessed(self):
        source="This internship will start in May of 2027, working a hybrid schedule from our headquarters in Des Moines."
        self.assertEqual(conditions.conditions(source)[0]["startMonth"],"2027-05")
        self.assertEqual(conditions.workplace("Iowa",source)["mode"],"hybrid")
        split=conditions.conditions(source.replace("2027","202 7"))[0]
        self.assertEqual(split["issue"],"review")
        self.assertNotIn("startMonth",split)
        sessions=("Our internships are 12 weeks in length and offer two Summer 2027 session options: "
                  "May 24, 2027 – August 13, 2027 June 14, 2027 – September 3, 2027")
        self.assertEqual(conditions.conditions(sessions),[dict(type="schedule",quote=sessions)])
        self.assertEqual(conditions.conditions(sessions.split(" June")[0])[0]["issue"],"review")

    def test_automation_duty_and_disagreeing_city_must_be_in_the_same_posting(self):
        duty="Write scripts and automations (Python, Go, or similar) that speed up triage, enrichment, or remediation"
        city="This internship role will be based out of our headquarters in Mountain View, California."
        text=city+" "+duty+"."
        post=dict(id=123,title="Information Security Engineering Intern",srLevel="internship",srContract="intern",
                  location={"name":"Sunnyvale, CA, United States"},content=text)
        job=catalog.extract(BOARD,post,text)
        self.assertEqual(job["location"],post["location"]["name"])
        self.assertEqual(job["locationEvidence"]["office"],"Mountain View, California")
        self.assertEqual(job["roleQuote"],duty)
        self.assertTrue(all(ok for _,ok in screening.evidence(job,post)))
        self.assertFalse(dict(screening.evidence(job,dict(post,content=duty)))["locationEvidence"])
        records.posting(job,BOARD,job["id"])
        with self.assertRaises(ValueError):
            records.posting(dict(job,location="San Jose"),BOARD,job["id"])
        for quote in [city,city+" Python and Go preferred.",city+" We do not "+duty]:
            self.assertIsNone(catalog.extract(BOARD,dict(post,content=quote),quote))
        for description in [text.replace("Mountain View","Sunnyvale"),"Our headquarters is in Los Angeles, California. "+duty]:
            self.assertNotIn("locationEvidence",catalog.extract(BOARD,dict(post,content=description),description))

    def test_an_optional_full_stack_assignment_is_not_a_promise(self):
        option="Full stack development opportunities for new features"
        for text in [option,"Back End: build backend services, APIs, and microservices in Java"]:
            self.assertEqual(tracks.extract(text,text)[0]["kind"],"option")
        self.assertEqual(tracks.extract("No "+option,"No "+option),[])
        duty="Develop APIs, microservices, serverless components, or event-driven workflows."
        self.assertEqual(tracks.extract(duty,duty),[dict(area="backend",kind="work",quote=duty)])
        self.assertEqual(tracks.extract("Preferred: "+duty,"Preferred: "+duty),[])
