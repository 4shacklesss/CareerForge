"""Supplement public text with explicitly published fields. No network required."""
from contextlib import closing
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from forge import board_fields, catalog, daily, feeds, public_data
from test_catalog import board
from test_feeds import ash, lever


class StructuredSourceTests(unittest.TestCase):
    def parse(self,source,raw):
        post=feeds.adapt(source,raw)
        row=catalog.extract(source,post,catalog.clean(post["content"]))
        public_data.posting(row,source,raw["id"])
        return row

    def test_workplace_field_is_verbatim_and_ambiguous_remote_flag_is_ignored(self):
        raw=ash()
        raw.update(isRemote=True,workplaceType="Hybrid",descriptionPlain="This position is on-site.")
        row=self.parse("ash-linear",raw)
        self.assertEqual(row["workplace"]["mode"],"conflict")
        self.assertIn(dict(source="field",mode="hybrid",quote="Hybrid"),row["workplace"]["evidence"])
        raw.update(descriptionPlain="A friendly team.")
        self.assertEqual(self.parse("ash-linear",raw)["workplace"]["mode"],"hybrid")
        raw.pop("workplaceType")
        self.assertNotIn("workplace",self.parse("ash-linear",raw))
        for label in ("OnSite","on-site","onsite"):
            raw.update(workplaceType=label)
            self.assertEqual(self.parse("ash-linear",raw)["workplace"]["mode"],"onsite")
        for label in ("unspecified",None,"freelance","remote<script>",{}):
            raw.update(workplaceType=label)
            self.assertNotIn("workplace",self.parse("ash-linear",raw))

    def test_lever_labels_reset_at_each_section_and_keep_plain_body_stable(self):
        data=lever(1)
        data.update(descriptionPlain="The opportunity",lists=[
            {"text":"What We Require","content":"<li>Experience with Python.</li>"},
            {"text":"Nice to have:","content":"<li>Experience with Redis.</li>"},
            {"text":"Unclassified section","content":"<li>Java.</li>"},
            {"text":"Benefits","content":"<li>We use AWS.</li>"}],additionalPlain="C++.")
        raw=feeds.adapt("lv-palantir",data)
        self.assertEqual(raw["content"]," ".join(["The opportunity",*(x["content"] for x in data["lists"]),"C++."]))
        row=self.parse("lv-palantir",data)
        groups={x["skills"][0]:x for x in row["technical"]}
        self.assertEqual(groups["Python"]["kind"],"required")
        self.assertEqual(groups["Python"]["headingSource"],"list")
        self.assertEqual(groups["Redis"]["kind"],"preferred")
        self.assertEqual(groups["Redis"]["heading"],"Nice to have:")
        self.assertNotIn("heading",groups["Java"])
        self.assertNotIn("heading",groups["C++"])
        self.assertNotIn("AWS",groups)
        self.assertTrue(all(g["quote"] in catalog.clean(raw["content"]) for g in groups.values()))

    def test_lever_pay_requires_explicit_usd_period_and_valid_numeric_bounds(self):
        raw=lever(2)
        good=dict(currency="USD",interval="per-hour-wage",min=47,max=47.5)
        raw["salaryRange"]=good
        row=self.parse("lv-palantir",raw)
        self.assertNotIn("pay",row)
        self.assertEqual(row["boardPay"],[dict(source="salaryRange",unit="hour",currency="USD",
                          interval="per-hour-wage",low="47",high="47.5")])
        for change in [dict(currency="CAD"),dict(interval="unknown"),dict(min=-1),dict(min=True),
                       dict(min=48),dict(max="48"),dict(max=float("inf")),dict(min=40.444),dict(max=None)]:
            raw["salaryRange"]={**good,**change}
            self.assertNotIn("boardPay",self.parse("lv-palantir",raw))

    def test_ashby_tiers_beat_aggregate_and_exclude_other_compensation(self):
        raw=ash()
        salary=dict(compensationType="Salary",interval="1 MONTH",currencyCode="USD",minValue=12500,maxValue=12500)
        bonus={**salary,"compensationType":"Bonus"}
        equity={**salary,"compensationType":"EquityPercentage"}
        tiers=[dict(title="West Coast",components=[salary,bonus,equity,salary]),
               dict(title="Central",components=[{**salary,"minValue":10600}])]
        raw.update(compensation=dict(compensationTiers=tiers,summaryComponents=[salary,bonus,equity]))
        result=self.parse("ash-linear",raw)
        self.assertEqual([p["tier"] for p in result["boardPay"]],["West Coast","Central"])
        self.assertTrue(all(p["unit"]=="month" and p["source"]=="compensationTiers" for p in result["boardPay"]))
        raw["compensation"]["compensationTiers"]=[dict(title="Toronto",components=[{**salary,"currencyCode":"CAD"}])]
        self.assertNotIn("boardPay",self.parse("ash-linear",raw))
        raw["compensation"]["compensationTiers"]=[]
        summary=self.parse("ash-linear",raw)["boardPay"]
        self.assertEqual([r["source"] for r in summary],["summaryComponents"])
        raw["compensation"]["summaryComponents"]=[bonus,equity]
        self.assertNotIn("boardPay",self.parse("ash-linear",raw))
        self.assertIn("includeCompensation=true",feeds.api_url("ash-linear"))

    def test_field_update_detection_uses_only_comparable_observations(self):
        data=lever(3)
        data["lists"]=[dict(text="Requirements",content="<li>Experience with SQL.</li>")]
        data["workplaceType"]="hybrid"
        data["salaryRange"]=dict(min=47,max=47,currency="USD",interval="per-hour-wage")
        key="lv-palantir"
        with closing(catalog.connect(":memory:")) as db:
            def process(day,legacy=False):
                raw=feeds.adapt(key,data)
                if legacy:
                    raw.pop("boardFields")
                    raw.pop("sections")
                catalog.refresh(db,[key],lambda _:board(raw),now=day)
                return catalog.snapshot(db)["reports"][0]["events"].get("updated",[])
            self.assertFalse(process("2027-01-02",legacy=True))
            self.assertFalse(process("2027-01-03"))
            self.assertFalse(process("2027-01-04"))
            data["salaryRange"]["max"]=48
            self.assertTrue(process("2027-01-05"))
            data["salaryRange"]["max"]=48.0
            self.assertFalse(process("2027-01-06"))
            data["lists"][0]["text"]="Nice to have"
            self.assertTrue(process("2027-01-07"))
            data["workplaceType"]="remote"
            self.assertTrue(process("2027-01-08"))
            del data["salaryRange"]
            self.assertTrue(process("2027-01-09"))
            self.assertNotIn("boardPay",catalog.snapshot(db)["jobs"][0])
            data["salaryRange"]=dict(min=55,max=55,currency="USD",interval="per-hour-wage")
            self.assertTrue(process("2027-01-10"))
            with TemporaryDirectory() as folder:
                path=Path(folder)/"snapshot.json"
                daily.export_public(db,path)
                self.assertEqual(daily.check_public(path),catalog.snapshot(db))
            data["text"]="Sales Executive"
            process("2027-01-11")
            current=catalog.snapshot(db)["jobs"][0]
            self.assertTrue(current["changed"])
            self.assertFalse({"boardPay","workplace","technical","fieldsChecked"}&current.keys())

    def test_published_metadata_must_agree_with_its_origin(self):
        raw=lever(4)
        raw.update(workplaceType="remote",salaryRange=dict(min=45,max=50,currency="USD",interval="per-hour-wage"))
        row=self.parse("lv-palantir",raw)
        for modify in [lambda j:j["boardPay"][0].update(unit="year"),
                       lambda j:j["boardPay"][0].update(source="summaryComponents"),
                       lambda j:j["boardPay"][0].update(low="100"),
                       lambda j:j["workplace"]["evidence"][0].update(quote="hybrid")]:
            clone=deepcopy(row)
            modify(clone)
            with self.assertRaises(ValueError):
                public_data.posting(clone,"lv-palantir",raw["id"])
        self.assertFalse(board_fields.changed({},row))
