import unittest

from forge import catalog, worksites
from test_catalog import post, board


class Worksites(unittest.TestCase):
    def test_full_state_suffix_does_not_override_foreign_location(self):
        for place in ("Tysons, Virginia","Pittsburgh, Pennsylvania","Madison, Wisconsin (Hybrid)",
                      "Raleigh, North Carolina","Jersey City, New Jersey","Las Cruces, New Mexico"):
            self.assertTrue(worksites.is_us(place),place)
        for place in ("Tbilisi, Georgia","Victoria, Australia","Virginia, Ireland","Virginia",
                      "San Juan, Virginia, Spain","Remote outside the US, Virginia","London, Virginia"):
            self.assertFalse(worksites.is_us(place),place)

    def test_postal_codes_geographic_context_and_country_boundaries(self):
        self.assertEqual(len(set(worksites.STATES)),51)
        for text in ["Remote, U.S.", "United States (remote)", "Indianapolis, IN", "San Diego, CA",
                     "Salt Lake City, UT", "Detroit, MI (Hybrid)", "Albuquerque, NM", "Vancouver, WA",
                     "London / Austin, Texas", "Toronto, ON, CA; Denver, CO", "Minneapolis, MN 55101",
                     "Madison, WI", "Portland, OR", "San Juan, US", "New London, CT", "Washington, D.C."]:
            with self.subTest(text=text):
                self.assertTrue(worksites.is_us(text))
        for text in ["Toronto, ON, CA","Remote, Canada","Ottawa, CA","Montreal, Québec, CA",
                     "Canada, CA","Halifax, NS, CA", "Vancouver, BC", "London, UK", "San Jose, Costa Rica",
                     "Perth, WA, Australia", "Contact us in Dublin", "Sydney, or in Singapore", "Remote",
                     "Remote outside the US", "Remote non-US", "Outside U.S.", "UK", "Berlin, Germany",
                     "Remote, CA", ""]:
            with self.subTest(text=text):
                self.assertFalse(worksites.is_us(text))

    def example(self,where="In-Office",city="Austin, TX",office="Austin, TX, United States"):
        record=post(title="Software Engineer Intern (2027) - "+city,where=where,
                    text="In office 3-5 days a week in Austin, TX.")
        record.update(offices=[dict(location=office)])
        return record

    def test_specific_office_and_title_instead_of_a_placeholder(self):
        p=self.example()
        j=catalog.extract("cloudflare",p,p["content"])
        self.assertEqual(j["location"],"Austin, TX, United States")
        self.assertEqual(j["locationEvidence"],
                         dict(office=j["location"],primary="In-Office",source="title",quote="Austin, TX"))
        self.assertEqual(j["workplace"]["mode"],"attendance")
        self.assertIn("3-5 days",j["workplace"]["evidence"][0]["quote"])
        self.assertTrue(catalog.is_target("cloudflare",p))
        other=self.example(where="Seattle, WA")
        job=catalog.extract("cloudflare",other,"")
        self.assertEqual(job["location"],"Seattle, WA")
        self.assertNotIn("locationEvidence",job)

    def test_metadata_must_identify_a_single_matching_city(self):
        p=self.example(city="Summer")
        p.update(metadata=[dict(name="Job Posting Location",value=["Austin, US"])])
        self.assertEqual(catalog.extract("cloudflare",p,"")["locationEvidence"]["source"],"metadata")
        for values in [["San Jose, US"],["Austin, US","Dallas, US"],["Austin, UK"],{},"Austin, US",[]]:
            p["metadata"][0]["value"]=values
            self.assertIsNone(catalog.extract("cloudflare",p,""))

    def test_never_override_abroad_or_remote_or_promote_a_headquarters(self):
        raw="Our headquarters is in Austin, TX. We offer benefits in the United States."
        for p in [self.example(where="Lisbon, Portugal"),self.example(city="London, UK"),
                  self.example(city="Austin, MN"),self.example(city="Engineering"),
                  self.example(where="Remote"),self.example(where="Remote, Canada"),
                  self.example(office="Manchester, England, United Kingdom"),
                  self.example(office="Austin, TX"),self.example(office=None),
                  self.example(office="Austin, TX, United States"+"x"*200)]:
            with self.subTest(record=p):
                self.assertIsNone(catalog.extract("cloudflare",p,raw))
        for offices in [{"location":"Austin, TX, United States"},[None],["Austin, US"],[],
                        [{"location":"Austin, TX, United States"},{"location":"Lisbon, Portugal"}]]:
            p=self.example()
            p["offices"]=offices
            self.assertFalse(catalog.is_target("cloudflare",p))

    def test_recheck_an_existing_job_and_withdraw_evidence(self):
        db=catalog.connect(":memory:")
        self.addCleanup(db.close)
        def run(day,role):
            self.assertEqual(catalog.refresh(db,["cloudflare"],lambda _:board(role),now=day),{})
            return catalog.snapshot(db)
        raw=self.example(office=None)
        self.assertEqual(len(run("2026-12-01",raw)["jobs"]),0)
        found=run("2026-12-02",self.example())
        self.assertEqual(found["reports"][0]["events"],{"new":["cloudflare:12"]})
        self.assertEqual(run("2026-12-03",self.example())["reports"][0]["events"],{})
        other=run("2026-12-04",raw)
        self.assertNotIn("locationEvidence",other["jobs"][0])
        self.assertTrue(other["jobs"][0]["changed"])
        self.assertTrue(other["jobs"][0]["limit"])
        self.assertEqual(other["reports"][0]["events"],{"updated":["cloudflare:12"]})
