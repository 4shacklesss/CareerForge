"""Role evidence must be traceable and stay separate from personal eligibility."""
import unittest

from forge import catalog, conditions, eligibility
from test_catalog import board, post


class Conditions(unittest.TestCase):
    def test_degree_alternative_and_class_schedule_are_kept_whole(self):
        edu="Currently pursuing a degree in Computer Science, Software Engineering, or a related technical field, or equivalent hands-on engineering experience"
        text="Required Skills and Experience: "+edu+"."
        job=catalog.extract("stripe",post(text=text),text)
        self.assertEqual(job["conditions"],[dict(type="education",quote=edu)])
        self.assertNotIn("degree",job)
        self.assertEqual(job["window"],"unknown")
        for line in [
            "You should not be enrolled in classes, which would conflict with full-time commitment",
            "Currently pursuing a degree or program in Computer Science, Engineering, Mathematics, Statistics or relevant field to the role"]:
            self.assertEqual(conditions.conditions(line+"."),[dict(type="education",quote=line)])
            self.assertEqual(conditions.conditions(line+" or an equivalent."),[])
        self.assertEqual(conditions.conditions(edu.split(", or equivalent")[0]+"."),[])

    def test_full_program_duration_and_authorization_do_not_create_a_deadline(self):
        program="You can participate in the full duration of the 8-week program from mid-June to early August 2027"
        hours="Ability to commit to a full-time (40 hours/week Monday - Friday) for a minimum 12 week internship"
        permission="Applicants must be legally authorized to work in the posting location for the duration of the internship"
        for kind,line in [("schedule",program),("schedule",hours),("authorization",permission)]:
            text=line+"."
            job=catalog.extract("stripe",post(text=text),text)
            self.assertEqual(job["conditions"],[dict(type=kind,quote=line)])
            self.assertEqual(job["window"],"unknown")
            for key in ("visaQuote","noSponsorQuote","ruleLimit","deadline"):
                self.assertNotIn(key,job)
            self.assertEqual(conditions.conditions("Example "+text),[])
            self.assertEqual(conditions.conditions(line+" or a comparable schedule."),[])

    def test_no_office_decision_from_general_or_technical_phrases(self):
        for sentence in ["Build a hybrid search system with remote attestation.",
                         "We are a remote-first company and offer hybrid options to many teams.",
                         "On-site gym membership and in-office perks.",
                         "Roles that are based in an office are onsite Tuesday to Thursday.",
                         "Ask if this role is remote.",
                         "This role is remote or hybrid.",
                         "This position is remote-friendly.",
                         "This role is not remote.",
                         "This role is remote only if you are based in California.",
                         "If this role is remote, check the requirements."]:
            with self.subTest(sentence=sentence):
                self.assertIsNone(conditions.workplace("Austin, TX",sentence))
        for label in ["Remote-first company","Not Remote","Remote or hybrid","US"]:
            self.assertIsNone(conditions.workplace(label,""))

    def test_location_description_and_tags(self):
        self.assertEqual(conditions.workplace("Remote US","")["mode"],"remote")
        self.assertEqual(conditions.workplace("Hybrid - San Francisco, CA",
            "We are a remote-first company.")["mode"],"hybrid")
        self.assertEqual(conditions.workplace("CA","This will be a hybrid onsite internship position.")["mode"],
                         "hybrid")
        self.assertEqual(conditions.workplace("CA","This role requires you to be on-site.")["mode"],"onsite")
        self.assertEqual(conditions.workplace("NY","In-person attendance expected at least 3 days per week.")["mode"],
                         "attendance")
        self.assertEqual(conditions.workplace("NY","#LI-Remote")["evidence"][0]["source"],"tag")
        self.assertEqual(conditions.workplace("NY","Ability to work on-site in our New York office. "
                                               "#LI-Onsite")["mode"],"onsite")

    def test_conflicting_office_evidence(self):
        for location,text in [
            ("Seattle","This position is remote and not eligible for relocation assistance. #LI-HYBRID"),
            ("California","Ability to work in-person in our coastal office for the summer. #LI-Remote"),
            ("Remote US","This is a hybrid role that requires in-office collaboration three days per week."),
        ]:
            row=conditions.workplace(location,text)
            self.assertEqual(row["mode"],"conflict")
            self.assertEqual(len(row["evidence"]),2)
            for evidence in row["evidence"]:
                self.assertIn(evidence["quote"],location if evidence["source"]=="location" else text)

    def test_authorization_does_not_imply_sponsorship(self):
        text=("Applicants must be authorized to work in the U.S. to be considered for this position. "
              "F-1 students are eligible if they are using Curricular Practical Training (CPT). "
              "Example does not support students on J-1 visas for internships at this time.")
        job=catalog.extract("stripe",post(text=text),text)
        self.assertEqual(job["conditions"],[dict(type="authorization",quote=text)])
        self.assertFalse(any(job.get(key) for key in ("visaQuote","noSponsorQuote","ruleLimit")))
        self.assertEqual(conditions.conditions("Are you legally authorized to work in the US? "
                                               "Do you need sponsorship?"),[])

    def test_clearance_preserves_exceptions(self):
        clause="Active US Security clearance, or eligibility and willingness to obtain a US Security clearance"
        for raw in [clause,clause+", is beneficial but not required",
                    "Active Full Scope Poly level US security clearance",
                    "For USG: An active U.S. security clearance, or eligibility and willingness to obtain "
                    "one, is required For all other roles: An active U.S. security clearance, or eligibility "
                    "and willingness to obtain one, is a plus but not required"]:
            self.assertEqual(conditions.conditions(raw+"."),[dict(type="clearance",quote=raw)])
        for raw in ["No active US security clearance.", "Active US security clearance is not required.",
                    "Job does not require an active US security clearance."]:
            self.assertEqual(conditions.conditions(raw),[])

    def test_experience_alternatives_and_exclusions(self):
        column="1+ years of industry software development experience"
        text=column+". "+column+" (internships do not count toward this)."
        self.assertEqual(conditions.conditions(text),[
            dict(type="experience",quote=column+" (internships do not count toward this)")])
        note="New grad candidates should have no more than 18 months of professional experience (excluding internship experience)"
        self.assertEqual(conditions.conditions(note+"."),[dict(type="experience",quote=note)])
        self.assertEqual(conditions.conditions("Previous internship experience or equivalent practical experience.")[0]
                         ["quote"],"Previous internship experience or equivalent practical experience")
        for raw in ["Optional: previous internship experience.","No previous internship experience.",
                    column+" or an equivalent degree.",column+" is not required.", "30 years of investing experience"]:
            self.assertFalse(conditions.conditions(raw))

    def test_date_language_and_equivalent_experience(self):
        expected="Bachelor’s degree expected between Fall 2027 and Spring 2028"
        self.assertEqual(eligibility.extract(expected),dict(window="fall",dateQuote=expected))
        self.assertFalse(eligibility.extract("Preferred: "+expected))
        by="On track to graduate with a Bachelor’s in Computer Science or a related technical field by June 2028"
        self.assertEqual(eligibility.extract(by)["window"],"student")
        alternate=("A Bachelor’s or Master’s degree in computer science or a directly related field, "
                   "obtained by summer 2027, or equivalent work experience")
        self.assertFalse(eligibility.extract(alternate))
        self.assertEqual(conditions.conditions(alternate),[dict(type="education",quote=alternate)])

    def test_refresh_recomputes_and_invalidates(self):
        db=catalog.connect(":memory:")
        self.addCleanup(db.close)
        def run(day,text,title="Software Engineer Intern"):
            catalog.refresh(db,["stripe"],lambda _:board(post(title=title,text=text)),day)
            return catalog.snapshot(db)["jobs"][0]
        body=("This position is remote. Annual salary $85,000. Previous internship experience. "
              "An updated resume / CV - please do so in PDF format.")
        first=run("2026-12-01",body)
        self.assertTrue(all(first.get(key) for key in conditions.FIELDS))
        second=run("2026-12-02","Join us.")
        self.assertTrue(all(key not in second for key in conditions.FIELDS))
        run("2026-12-03",body)
        altered=run("2026-12-04",body,"Sales Manager")
        self.assertTrue(altered["changed"])
        self.assertTrue(all(key not in altered for key in conditions.FIELDS))
