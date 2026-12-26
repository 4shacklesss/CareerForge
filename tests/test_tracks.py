import unittest
from html import escape

from forge import catalog, public_data, tracks


def parse(raw, sections=None):
    text=catalog.clean(raw)
    result=tracks.extract(raw,text,sections)
    assert all(row["quote"] in text and row.get("lead","") in text for row in result)
    return result


def tags(raw):
    return {r["area"]:r["kind"] for r in parse(raw)}


class DirectionEvidence(unittest.TestCase):
    def test_preserves_original_tags_and_adds_separate_work_evidence(self):
        self.assertEqual(tracks.titles("Full-Stack Software Engineer, AI Tools"),["full","ai"])
        content=escape("<p>Responsibilities</p><ul><li>Maintain and improve our <b>backend</b> services.</li></ul>")
        raw={"title":"Software Engineer I","content":content,"id":123,
             "location":{"name":"Seattle, WA"}}
        job=catalog.extract("gofundme",raw,catalog.clean(content))
        self.assertEqual(job["areas"],[])
        self.assertEqual(job["areaEvidence"],[{"area":"backend","kind":"work",
            "quote":"Maintain and improve our backend services."}])
        self.assertEqual(job["window"],"unknown")
        self.assertFalse(job.get("higher"))
        public_data.posting(job,"gofundme",123)

    def test_explicit_work_includes_direct_project_duties_and_role_descriptions(self):
        for text,areas in [
            ("This role is full stack, with responsibilities that include creating backend services.",["backend","full"]),
            ("As a PCL Engineer, you will be responsible for designing and developing full-stack software products.",["full"]),
            ("Build and ship features across our React frontend and Python/FastAPI backend",["backend"]),
            ("You’ll work on AI-powered features, leveraging LLMs.",["ai"]),
            ("Build custom applications, LLM workflows, and production solutions",["ai"]),
            ("Prototype and implement AI and machine learning solutions for search.",["data"]),
            ("Design and implement ML algorithms for ranking.",["data"]),
            ("Learn and contribute across the full stack of our software",["full"]),
            ("Design and build backend APIs",["backend"]),
        ]:
            with self.subTest(text=text):
                self.assertEqual(tags(text),{area:"work" for area in areas})

    def test_options_never_become_assured_assignments(self):
        for text,areas in [
            ("Backend/Infrastructure: Build platform tools.",["backend"]),
            ("Product: Build full stack user facing features.",["full"]),
            ("We’re hiring across all of our teams, including full stack, backend, and cloud.",["backend","full"]),
            ("Apply once for Frontend, Backend, Full Stack, or Native Mobile.",["backend","full"]),
            ("You may design LLM pipelines.",["ai"]),
            ("Example projects: Build and train machine learning models.",["data"]),
            ("You will have the opportunity to work across our full stack.",["full"]),
        ]:
            with self.subTest(text=text):
                self.assertEqual(tags(text),{area:"option" for area in areas})

    def test_keep_prior_context_across_paragraphs_and_reset_at_new_sections(self):
        first="Work on technical projects. Projects could include:"
        task="Designing and implementing machine learning models to enhance core functionalities."
        raw="<p>"+first+"</p><li>"+task+"</li><li>Ship AI applications.</li>"
        rows=parse(raw)
        self.assertEqual([r["kind"] for r in rows],["option","option"])
        self.assertEqual([r["lead"] for r in rows],["Projects could include:"]*2)
        self.assertEqual(rows[1]["quote"],task)
        other=raw+"<p>What you'll do</p><li>Build and evaluate ML models.</li>"
        direct=parse(other)[1]
        self.assertEqual(direct,dict(area="data",kind="work",quote="Build and evaluate ML models."))
        self.assertEqual(tags("Responsibilities\nBuild backend services.\nExample projects\nDesign backend services."),
                         {"backend":"work"})

    def test_separate_lever_sections_and_no_hidden_text(self):
        parts=[("Minimum qualifications","Build backend services."),("What you'll do","Build ML systems."),
               ("Example projects","Ship LLM workflows.")]
        raw=" ".join(v for _,v in parts)
        result=parse(raw,parts)
        self.assertEqual([r["kind"] for r in result],["option","work"])
        self.assertFalse(any("lead" in r for r in result))
        self.assertEqual(parse("<script>Build ML systems.</script>"),[])
        self.assertEqual(tracks.extract(raw,"Unrelated text",parts),[])
        self.assertEqual(tracks.extract("","Text"),[])

    def test_exclude_product_marketing_tools_prerequisites_and_adjacent_teams(self):
        for text in [
            "At Example, our mission is to build AI applications.",
            "Our company makes AI-powered features and agentic applications.",
            "Experience with backend applications is preferred.",
            "You’ll partner closely with data and backend teams.",
            "Collaborate with backend engineers on the API.",
            "Build a web application that integrates with backend services.",
            "Build user interfaces consuming backend APIs.",
            "Design mobile clients that call backend services.",
            "Build a developer workflow using AI coding assistants and LLMs.",
            "Help build tools so engineers and AI agents can iterate quickly.",
            "Benefits\nBuild full stack software.",
            "Preferred qualifications\nDevelop backend services.",
            "Requirements\nBuild ML models.\nExperience with AI applications.",
            "You may not develop backend services.",
            "This position is not full stack.",
            "Build a frontend without backend services.",
            "Build internal tools. Our agentic applications help millions.",
            "Develop systems with no machine learning models required.",
            "Develop something unrelated to LLM applications.",
            "We offer frontend, backend, and infrastructure roles.",
            "Build backend services "+"a"*320,
        ]:
            with self.subTest(text=text):
                self.assertEqual(parse(text),[])

    def test_refresh_and_invalidate_existing_evidence(self):
        old="Design full stack features."
        job=dict(board="demo")
        tracks.enrich(job,dict(content=old),old)
        self.assertIn("areaEvidence",job)
        tracks.enrich(job,dict(content="New text."),"New text.")
        self.assertNotIn("areaEvidence",job)
        job.update(changed=True,areaEvidence=[{"quote":"old"}])
        tracks.enrich(job,dict(content=old),old)
        self.assertNotIn("areaEvidence",job)

    def test_public_shape_refuses_incomplete_or_duplicated_evidence(self):
        base=dict(board="demo",id=101,title="Software Engineer",location="Austin, TX",
                  kind="grad",areas=[],skills=[],window="unknown",reason="",check="",quote="")
        item=dict(quote="Build backend services.",area="backend",kind="work")
        for bad in [[item,item],[dict(item,kind="random")],[dict(item,area="sales")],
                    [dict(item,quote="")],[dict(item,quote="x"*321)],[dict(item,lead="Optional")],
                    [{"area":"backend","quote":"old"}],[dict(item,internal="unknown")]]:
            with self.subTest(evidence=bad):
                with self.assertRaises(ValueError):
                    public_data.posting(dict(base,areaEvidence=bad),"demo",101)
        public_data.posting(dict(base,areaEvidence=[item]),"demo",101)
        public_data.posting(base,"demo",101)
