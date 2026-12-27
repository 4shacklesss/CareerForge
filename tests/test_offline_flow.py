"""Full CLI workflow in a temporary directory with clearly synthetic, offline feeds."""
from collections import Counter
from datetime import datetime,timedelta
import json
from pathlib import Path
import tempfile
import unittest

from forge.daily import build
from forge.feeds import SITES,ROOT,job_url,download
from test_catalog import post,board
from test_feeds import ash,lever,uid
from test_smart import fixture


def read_page(folder):
    page=(folder/"CareerForge.html").read_text(encoding="utf8")
    return json.loads(page.split('id="feed" type="application/json">')[1].split("</script>")[0])


class OfflineFlow(unittest.TestCase):
    def test_registry_only_includes_verified_companies(self):
        rows=json.loads((ROOT/"docs/source-audit.json").read_text(encoding="utf8"))
        valid={row["board"]:row for row in rows if "error" not in row and row.get("count",0)>0}
        self.assertEqual(set(valid),set(SITES))
        self.assertGreaterEqual(len(valid),100)
        self.assertEqual(len({s[2].casefold() for s in SITES.values()}),len(SITES))
        self.assertEqual({s[0] for s in SITES.values()},{"gh","lv","ash","sr"})
        for key,(p,slug,name) in SITES.items():
            self.assertEqual((valid[key]["provider"],valid[key]["company"]),(p,name))
            self.assertTrue(valid[key]["checked"])

    def test_three_daily_runs_one_failure_and_restart(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            day=datetime(2027,1,4,9)
            calls=[]
            def public_double(key):
                calls.append(key)
                provider=SITES[key][0]
                if provider=="gh":
                    return board(post(222222211),post(222222211))
                if provider=="sr":
                    return download(key,fixture(SITES[key][1]))
                if provider=="lv":
                    data=[dict(lever(7),hostedUrl=job_url(key,uid(7)))]
                else:
                    data={"jobs":[dict(ash(7),jobUrl=job_url(key,uid(7)))]}
                return download(key,lambda _:data)
            self.assertEqual(build(root,"daily",now=day,loader=public_double,include_directory=False),0)
            data=read_page(root)
            self.assertEqual(data["reports"][0]["success"],len(SITES))
            self.assertEqual(data["reports"][0]["duplicates"],sum(v[0]=="gh" for v in SITES.values()))
            self.assertEqual(Counter(calls),Counter(SITES.keys()))
            self.assertEqual({j["source"] for j in data["jobs"]},{"Greenhouse","Lever","Ashby","SmartRecruiters"})
            self.assertEqual(len(data["jobs"]),len({j["key"] for j in data["jobs"]}))
            build(root,"daily",now=day,loader=public_double,include_directory=False)
            self.assertEqual(len(calls),len(SITES))
            def next_day(key):
                if key=="lv-palantir":
                    raise TimeoutError("simulated")
                if key=="stripe":
                    return board(post(222222212))
                return public_double(key)
            self.assertEqual(build(root,"daily",now=day+timedelta(days=1),loader=next_day,include_directory=False),1)
            partial=read_page(root)
            self.assertEqual(partial["reports"][0]["failed"],1)
            self.assertIn("stripe:222222212",partial["reports"][0]["events"]["new"])
            current=next(j for j in partial["jobs"] if j["key"]=="lv-palantir:"+uid(7))
            self.assertIsNone(current["missing"])
            self.assertEqual(build(root,"daily",now=day+timedelta(days=2),loader=public_double,include_directory=False),0)
            final=read_page(root)
            self.assertEqual(final["reports"][0]["failed"],0)
            self.assertIn("stripe:222222211",final["reports"][0]["events"]["returned"])
            self.assertIsNone(final["syncs"]["lv-palantir"]["error"])
