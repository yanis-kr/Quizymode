"""Acceptance checks for the original GH-300 public collection (#1136)."""
import json
import unittest
from collections import Counter
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2] / "data" / "seed-source"


def read(relative):
    return json.loads((ROOT / relative).read_text(encoding="utf-8"))


class CopilotExamTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bank = read("items/exams/exams.github.gh-300.json")
        cls.rows = read("_registry/quality/review-1136.json")["items"]

    def test_public_collection_matches_reviewed_bank(self):
        collection = read("collections/public/github-copilot-gh-300.json")
        self.assertEqual(collection["name"], "GitHub Copilot Certification (GH-300) — 75 Practice Questions")
        ids = [item["itemId"] for item in self.bank]
        self.assertEqual(len(ids), 75)
        self.assertEqual(len(set(ids)), 75)
        self.assertCountEqual(collection["itemIds"], ids)
        self.assertCountEqual([r["itemId"] for r in self.rows], ids)
        self.assertEqual(len({i["question"].casefold() for i in self.bank}), 75)

    def test_blueprint(self):
        self.assertEqual(Counter(r["domain"] for r in self.rows), {
            "copilot-features": 21, "responsible-ai": 13, "data-architecture": 11,
            "prompt-engineering": 11, "developer-productivity": 10, "privacy-security": 9,
        })
        self.assertEqual(Counter(r["difficulty"] for r in self.rows),
                         {"easy": 20, "medium": 35, "challenging": 20})
        self.assertGreaterEqual(sum(r["questionType"] == "scenario" for r in self.rows), 40)
        self.assertEqual(sorted(Counter(r["reviewerAnswer"] for r in self.rows).values()), [18, 19, 19, 19])

    def test_reviewed_answers_and_sources(self):
        rows = {r["itemId"]: r for r in self.rows}
        for item in self.bank:
            with self.subTest(item=item["itemId"]):
                row = rows[item["itemId"]]
                self.assertEqual((item["category"], item["navigationKeyword1"], item["navigationKeyword2"]),
                                 ("exams", "github", "gh-300"))
                self.assertIn(row["domain"], item["keywords"])
                options = [item["correctAnswer"], *item["incorrectAnswers"]]
                self.assertEqual(len(options), 4)
                self.assertEqual(len({s.strip().casefold() for s in options if s.strip()}), 4)
                self.assertCountEqual(row["reviewOrder"], options)
                self.assertFalse(row["multipleDefensibleAnswers"])
                self.assertEqual(row["reviewOrder"]["ABCD".index(row["reviewerAnswer"])], options[0])
                self.assertTrue(item["explanation"].strip())
                self.assertEqual(row["sourceUrl"], item["source"])
                url = urlparse(item["source"])
                self.assertEqual(url.scheme, "https")
                self.assertIn(url.hostname, {"docs.github.com", "github.blog", "learn.microsoft.com",
                                             "code.visualstudio.com", "devblogs.microsoft.com"})

    def test_fundamentals_filters(self):
        paths = read("_registry/quality/review-1136.json")["learningPaths"]
        first, second = "copilot-fundamentals-part-1", "copilot-fundamentals-part-2"
        self.assertEqual(paths[first], "https://learn.microsoft.com/en-us/training/paths/copilot/")
        self.assertEqual(paths[second], "https://learn.microsoft.com/en-us/training/paths/gh-copilot-2/")
        part_two = {"agent-mode", "cloud-agent", "subagents", "mcp", "access-controls",
                    "agent-context", "pr-summaries", "code-review", "review-rulesets"}
        for item in self.bank:
            tags = set(item["keywords"])
            expected = set() if "github-spark" in tags else {second if tags & part_two else first}
            self.assertEqual(tags & {first, second}, expected, item["itemId"])
        self.assertEqual(sum(first in i["keywords"] for i in self.bank), 65)
        self.assertEqual(sum(second in i["keywords"] for i in self.bank), 9)
