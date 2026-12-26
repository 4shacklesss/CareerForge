"""Synthetic employer statements covering wording seen in public job postings."""
import unittest

from forge.compensation import extract


class CompensationTests(unittest.TestCase):
    def test_units_are_not_converted(self):
        text=("Estimated Annual Pay Range $120,000 — $140,000 USD. "
              "US base pay range for this position is $45.00/hr - $50.00/hr. "
              "Salary range: $8,000 - $10,000 USD per month.")
        records=extract(text)
        self.assertEqual([(p["low"],p["high"],p["unit"]) for p in records],
                         [("120,000","140,000","year"),("45.00","50.00","hour"),
                          ("8,000","10,000","month")])
        for record in records:
            self.assertIn(record["quote"],text)

    def test_not_a_supported_wage(self):
        for text in [
                "We raised $4,000,000 in funding. Free lunches worth $300.",
                "Hourly rate plus a $90 housing stipend.",
                "Our pay equity study includes $350,000 in benefits.",
                "A one-time relocation pay of $7,500.",
                "Example salary of $50,000.",
                "No pay range available. Earn up to $250 in referral bonuses.",
                "Employees pay $40 a month for parking.",
                "We never ask applicants to pay $50.",
                "Pay a $100 application fee.",
                "Salary: an extra $200 sign-on bonus.",
                "Annual salary for employees in Canada is $90,000 CAD.",
                "Canada salary is $120,000.",
                "Salary: C$35 per hour.",
                "Salary $80k - $100k.",
                "Salary range $1200/week.",
                "Salary range $70 per day.",
                "Base salary of $155,000 to $190k.",
                "Base salary $120,000 - €136,000.",
                "No salary is specified, e.g. $80,000.",
                "Annually $50,000.",
                "Base salary. Our company serves $1 billion in revenue."]:
            with self.subTest(text=text):
                self.assertEqual(extract(text),[])

    def test_invalid_numbers_and_conflicting_units_are_flagged(self):
        for text in ["Monthly rate for this internship is $12,5000 USD.",
                     "Salary $120,00.",
                     "Annual salary is $90/hour.", "Base pay: $90 - $80 per hour.",
                     "Our salary range is $35.0499 to $38.00 per hour."]:
            with self.subTest(text=text):
                record,=extract(text)
                self.assertIn("issue",record)
                self.assertIn(record["quote"],text)
                self.assertNotIn("low",record)
                self.assertNotIn("unit",record)

    def test_no_annual_unit_inferred_from_magnitude(self):
        for text in ["Base salary for this full-time role is $150,000 USD.",
                     "Base salary for a candidate with 3 years of experience is $150,000."]:
            self.assertEqual(extract(text)[0]["unit"],"unknown")

    def test_zoned_wage_period_requires_the_employers_specific_forward_reference(self):
        lead=("The expected hourly range for this role is based on the location where the work will "
              "be performed and is aligned to one of 3 compensation zones.")
        benefits=" Paid time off includes 24 hours of sick leave per year."
        block="Zone 1 (San Francisco, CA; Seattle, WA) $60 — $60 USD"
        row,=extract(lead+benefits*3+" "+block)
        self.assertEqual(row["lead"],lead)
        self.assertEqual(row["quote"],block)
        self.assertEqual(row["unit"],"hour")
        other,=extract("One of 3 compensation zones."+benefits*3+" "+block)
        self.assertEqual(other["unit"],"unknown")

    def test_market_and_degree_brackets_stay_independent(self):
        text=("SF Bay Area Hourly Rate $52 — $55 USD. Bellevue, Washington Hourly Rate $49.50 — $55 USD. "
              "For roles based in New York City, the estimated hourly range for this role is "
              "$55/hr for Bachelors and $60/hr for Master’s.")
        rows=extract(text)
        self.assertEqual([(r["market"],r.get("degree"),r["low"]) for r in rows],[
            ("SF Bay Area",None,"52"),("Bellevue, Washington",None,"49.50"),
            ("New York City","Bachelors","55"),("New York City","Master’s","60")])
        self.assertTrue(all(r["quote"] in text for r in rows))

    def test_prorated_is_not_the_internship_total(self):
        item,=extract("Annual base salary is $130,000 (USD), which will be "
                      "prorated based on internship start and end date.")
        self.assertTrue(item["prorated"])
        self.assertIn("prorated",item["quote"])
        self.assertEqual(item["unit"],"year")

    def test_forward_references_need_both_quotes(self):
        lead="The hourly base pay rate stated below."
        body=" More about the team."*15
        block="Internship $55 — $55 USD"
        for text in [block,lead+body+" Offer $55 — $55 USD",lead+body*8+block]:
            self.assertEqual(extract(text),[])
        record,=extract(lead+body+" "+block)
        self.assertEqual(record["lead"],lead)
        self.assertEqual(record["quote"],block)
        self.assertEqual(record["unit"],"hour")
        text=("The base salary range for this position is listed below."+body+
              " US, CA, Oakland $108,000 — $155,000 USD")
        item,=extract(text)
        self.assertEqual(item["market"],"US, CA, Oakland")
        self.assertEqual(item["unit"],"unknown")

    def test_bounded_output_and_duplicates(self):
        results=extract(" ".join("Hourly rate $%s." % i for i in range(30,80)))
        self.assertEqual(len(results),8)
        self.assertEqual(extract("Hourly rate $44. Hourly rate $44."),
                         [{"unit":"hour","quote":"Hourly rate $44","low":"44","high":"44"}])
        self.assertEqual(extract(""),[])

    def test_explicit_usd_with_html_spacing(self):
        raw=("USA base pay range (CA, WA, NY) per year: 130,000 - 180 ,000 USD "
             "USA base pay range (all other U.S. states) per year: 115 ,000 - 165 ,000 USD")
        rows=extract(raw)
        self.assertEqual([row["market"] for row in rows],["CA, WA, NY","all other U.S. states"])
        self.assertEqual([row["low"] for row in rows],["130,000","115,000"])
        self.assertIn("115 ,000",rows[1]["quote"])
        self.assertEqual(extract(raw.replace("USD","CAD")),[])
        self.assertIn("issue",extract(raw.replace("130,000","13 0,000"))[0])
