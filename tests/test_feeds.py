import unittest
from urllib.error import HTTPError
from forge.feeds import SITES, download, get_json, job_url, registry, fetch, NoRedirect, EmptyBoard


def uid(n):
    return f"003b10a5-9393-4000-8044-{n:012d}"


def lever(n):
    return dict(id=uid(n), text="Software Engineer Intern", country="US",
                categories={"location":"Albany","commitment":"Internship"},
                lists=[{"content":"<li>Java</li>"}],
                hostedUrl="https://jobs.lever.co/palantir/"+uid(n))


def ash(n=1,listed=True):
    return dict(id=uid(n), title="Backend Engineer I", isListed=listed,
                location="London", secondaryLocations=[{"location":"Seattle, WA"}],
                descriptionPlain="Python",jobUrl="https://jobs.ashbyhq.com/linear/"+uid(n))


class FeedTests(unittest.TestCase):
    def test_no_public_postings_is_distinct_from_missing_or_damaged_data(self):
        for key,payload in [("lv-palantir",[]),("ash-linear",{"jobs":[ash(1,False)]}),
                            ("stripe",{"jobs":[],"meta":{"total":0}})]:
            with self.subTest(key=key),self.assertRaises(EmptyBoard):
                download(key,lambda _:payload)
        for payload in [{},{"jobs":[]},{"jobs":[],"meta":{"total":4}},
                        {"jobs":[],"meta":{"total":False}},{"jobs":None,"meta":{"total":0}}]:
            with self.assertRaises(ValueError) as err:
                download("stripe",lambda _:payload)
            self.assertNotIsInstance(err.exception,EmptyBoard)

    def test_ashby_excludes_hidden_and_collects_secondary_locations(self):
        page=download("ash-linear",lambda _:{"jobs":[ash(1,False),ash(2)]})
        self.assertEqual(page["meta"]["total"],1)
        self.assertIn("Seattle",page["jobs"][0]["location"]["name"])
        self.assertEqual(page["jobs"][0]["id"],uid(2))
        with self.assertRaises(ValueError):
            download("ash-linear",lambda _:{"jobs":[ash(listed="true")]})

    def test_lever_pagination_and_content(self):
        urls=[]
        def read(url):
            urls.append(url)
            return [lever(i) for i in range(100)] if len(urls)==1 else [lever(100)]
        data=download("lv-palantir",read)
        self.assertEqual(data["meta"]["total"],101)
        self.assertIn("skip=100",urls[1])
        self.assertIn("United States",data["jobs"][0]["location"]["name"])
        self.assertIn("Java",data["jobs"][0]["content"])
        self.assertTrue(data["jobs"][0]["internship"])

    def test_overlapping_pages_are_not_a_snapshot(self):
        with self.assertRaises(ValueError):
            download("lv-palantir",lambda _:[lever(i) for i in range(100)])

    def test_no_external_endpoint_or_cross_company_job(self):
        with self.assertRaises(ValueError):
            get_json("https://example.org/v1/boards/stripe/jobs")
        with self.assertRaises(ValueError):
            NoRedirect().redirect_request(None)
        with self.assertRaises(ValueError):
            download("ash-linear",lambda _:{"jobs":[dict(ash(),jobUrl="https://evil.test/")]})
        with self.assertRaises(ValueError):
            job_url("lv-palantir","../leak")
        with self.assertRaises(ValueError):
            registry([["gh","a","Example Inc"],["lv","b","Example Inc."]])
        with self.assertRaises(ValueError):
            registry([["gh","../","Other"]])

    def test_transient_retry_is_bounded(self):
        waits=[]
        def fail(_):
            raise TimeoutError()
        with self.assertRaises(TimeoutError):
            fetch("ash-linear",fail,waits.append)
        self.assertEqual(waits,[1])
        def ratelimit(url):
            raise HTTPError(url,429,"rate limit",{},None)
        with self.assertRaises(HTTPError):
            fetch("ash-linear",ratelimit,waits.append)
        self.assertEqual(waits,[1])
