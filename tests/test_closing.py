"""Do not infer application closing time from a start date or missing timezone."""
import unittest

from forge import catalog, closing
from test_catalog import board, post


class ClosingTests(unittest.TestCase):
    def test_timestamps_and_calendar_dates_are_different(self):
        for raw,kind in [("2027-01-01T03:00:00-05:00","time"),("2027-01-01T08:00Z","time"),
                         ("2028-02-29T17:30:00.234+08:00","time"),("2028-02-29","date")]:
            row=closing.extract(dict(application_deadline=raw),"")
            self.assertEqual(row,dict(kind=kind,when=raw,evidence=[dict(source="field",quote=raw)]))
        for bad in ["2027-02-29","2027-01-01T03:00","2027-01-01T24:00Z",
                    "2027-01-01T03:00:00+20:00","2027-01-01T03:00:00-00:00"]:
            row=closing.extract(dict(application_deadline=bad),"")
            self.assertEqual((row["kind"],row["when"]),("review",""))
        for ignored in [None,0,{},[],True,"<script>anything</script>","1"*1000]:
            self.assertIsNone(closing.extract(dict(application_deadline=ignored),""))

    def test_application_language_not_general_dates(self):
        for text in ["Internship starts January 3rd, 2027", "Deliverables and deadlines March 3, 2027.",
                     "Application deadline extended.", "Applications close in January.",
                     "Applications close January 4th.", "If applications close January 4, 2027, ask us.",
                     "Example: Applications close January 4, 2027.", "Do applications close January 4, 2027?",
                     "Previous application deadline: January 4, 2027.",
                     "Applications close January 4, 2027 or May 1, 2027.",
                     "Applications close January 4, 2027 unless the role is filled earlier.",
                     "We review resumes on a rolling basis.", "Please apply by January 4, 2027 at noon."]:
            with self.subTest(text=text):
                self.assertIsNone(closing.extract({},text))
        for raw in ["Applications close January 4th, 2027","Application deadline: January 4, 2027",
                    "Applications will close on January 4 2027","Last day to apply is January 4, 2027"]:
            row=closing.extract({},"Apply now. "+raw+" Our benefits")
            self.assertEqual(row["kind"],"date")
            self.assertEqual(row["when"],"2027-01-04")
            self.assertEqual(row["evidence"],[dict(source="description",quote=raw)])

    def test_conflicts_free_form_times_and_invalid_dates(self):
        exact="2027-01-01T03:00:00-05:00"
        row=closing.extract(dict(application_deadline=exact),"Applications close January 1, 2027.")
        self.assertEqual((row["kind"],row["when"]),("time",exact))
        self.assertEqual(len(row["evidence"]),2)
        for raw in ["Applications close January 4, 2027. Please apply by March 4, 2027.",
                    "Applications close January 4th, 2027 at 11:59 PM PST.",
                    "Applications close January 4th, 2027 11:59 PM PT.",
                    "Applications close February 30, 2027."]:
            row=closing.extract({},raw)
            self.assertEqual(row["kind"],"review")
            self.assertEqual(row["when"],"")
            for piece in row["evidence"]:
                self.assertIn(piece["quote"],raw)
        row=closing.extract(dict(application_deadline=exact),"Applications close January 2, 2027.")
        self.assertEqual(row["kind"],"review")
        self.assertEqual(len(row["evidence"]),2)

    def test_rolling_does_not_imply_open_forever(self):
        for raw in ["Applications for this position are accepted on an ongoing basis",
                    "We will accept resumes on a rolling basis until the role is filled",
                    "We accept applications on an ongoing basis"]:
            row=closing.extract({},raw+".")
            self.assertEqual(row,dict(kind="ongoing",when="",evidence=[dict(source="description",quote=raw)]))
            self.assertEqual(closing.extract(dict(application_deadline="2027-01-01"),raw)["kind"],"review")
        self.assertIsNone(closing.extract({},"We accept applications on a rolling basis until January 3, 2027."))

    def test_field_only_change_and_removal_in_daily_events(self):
        db=catalog.connect(":memory:")
        self.addCleanup(db.close)
        def run(day,value,title="Software Engineer Intern"):
            row=dict(post(title=title),application_deadline=value)
            self.assertFalse(catalog.refresh(db,["robinhood"],lambda _:board(row),day))
            snapshot=catalog.snapshot(db)
            return snapshot["jobs"][0],snapshot["reports"][0]["events"]
        initial,events=run("2026-12-01","2027-01-01T08:00:00Z")
        self.assertEqual(initial["deadline"]["kind"],"time")
        self.assertEqual(run("2026-12-02","2027-01-01T08:00:00Z")[1],{})
        later,events=run("2026-12-03","2027-01-02T08:00:00Z")
        self.assertEqual(events,{"updated":["robinhood:12"]})
        self.assertEqual(later["deadline"]["when"],"2027-01-02T08:00:00Z")
        removed,events=run("2026-12-04",None)
        self.assertEqual(events,{"updated":["robinhood:12"]})
        self.assertNotIn("deadline",removed)
        run("2026-12-05","2027-01-02")
        changed,_=run("2026-12-06","2027-01-02","Office Manager")
        self.assertTrue(changed["changed"])
        self.assertNotIn("deadline",changed)
