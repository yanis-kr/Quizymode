"""Checks for the exam question banks (#937 onwards).

Added items are identified by the itemIds in the per-slice review files
(data/seed-source/_registry/quality/review-<issue>.json), never by file position. A later slice
raises ``min_items`` and adds a ``SLICES`` entry; a new exam adds an ``EXAMS`` entry.

The independent reviewer fills ``reviewerAnswer``, ``explanationCheck`` and ``resolution`` in each
row after authoring (see ``reviewerFields`` in the review file).
"""
from __future__ import annotations

import json
import re
import sys
import unittest
from collections import Counter
from datetime import date
from pathlib import Path
from urllib.parse import urlparse

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))
sys.path.insert(0, str(SCRIPTS / "content_quality"))

from lint_seed_source import near_duplicates, norm  # noqa: E402
from quality_lib import QUALITY_ROOT, content_hash  # noqa: E402
from seed_source_common import SOURCE_ITEMS_ROOT, SourceItem, load_source_items  # noqa: E402

MAX_ITEMS_PER_FILE = 100
QUESTION_TYPES = ("scenario", "definition")
MIN_SCENARIO_SHARE = 0.6
BANNED_OPTION = re.compile(r"\b(all|none|both|neither) of (the )?(above|these)\b", re.IGNORECASE)
SENTENCE_BREAK = re.compile(r"(?<=[.!?])[\"')]*\s+(?=[\"'(]*[A-Z0-9])")

# original_ids: the items present before the exam's first slice, in file order.
EXAMS: dict[str, dict[str, object]] = {
    "aif-c01": {
        "file_stem": "exams.aws.aif-c01",
        "min_items": 90,
        "weights": {
            "ml-fundamentals": 20,
            "genai-fundamentals": 24,
            "foundation-models": 28,
            "responsible-ai": 14,
            "ai-security": 14,
        },
        "hosts": ("docs.aws.amazon.com", "aws.amazon.com"),
        "original_ids": """
            5efe3bb9-c19d-43e9-a6f2-db4379153b90 df28866d-89ff-49e8-911a-253e3727c2c0
            396d7719-2322-4dd6-9679-dc3a36cbcd08 94e9de36-3e45-4a58-97fb-3a0ee1c037fe
            a413b5db-c1f8-46c4-a5ea-5c1cb48a6a69 a4619a79-23a1-4d22-81c9-0dbbd41aad81
            ad5c9031-96bc-4d19-98ca-36a75685d190 7b2af294-345f-4a88-bc6c-242bd87f4a10
            81d8642a-a2f6-4092-8621-fede3d0d2a58 eccf0efc-142d-4323-8488-6f9537596447
            22b69b39-2e97-42ab-adfa-26b0e5fb055a 49ba5585-1e28-4065-b6f6-cd28261970df
            4dc8c5b4-e3ed-4e4a-9fe4-ec547093a18a de33d73f-40ad-42b8-a45f-47651c7eb932
            acf44cab-d23e-4ce2-8076-1f2f0ed7488f f9e86ce1-5479-4069-b6e9-3d9c3da9dc04
            49fbf4ad-d142-486f-8086-4960a6d1e787 5678adee-fbd3-4ac0-84e8-9d0329a025be
            920eec57-bebb-4daf-9a9c-7f3ab20c1808 4a7f702a-eda7-4d91-bf19-6a5c60c178f4
            cc956e57-1215-4279-bb2b-acde555b77d7 f3e6d89c-26bd-4a66-b217-51c501bd4cf0
            906e3d4d-2313-4af3-8a9a-5e4910ece081 518c7e32-79fc-470a-9de5-000d1487855d
            8b8e42ae-a676-4f5e-8db6-9b7d3c1dc405 85a55843-083e-4f17-9aab-f2ff15b8495b
            b552af71-e58a-465d-909b-6f645372aaa8 36b3e354-d7c0-4a2f-8fa8-1f5d76302684
            91cd278c-9567-49b1-9ca2-1614717bc6ae 95da3eed-3f2c-4d5e-8ffc-a44c46a5d09d
            dae0764b-9744-4b6d-8d84-0012e6c423f1 06728a40-8447-4af8-8f74-cd2ddd0c650e
            453a6f50-035e-42be-9d58-44fc2dec0a7b d07e4acf-e74c-47b6-8677-e3af796a11d6
            7b9eeab4-ac4d-4389-9d99-7e6796e0edef b848daf5-a127-45f8-a383-b18162f1e760
            ccf05644-3bf2-4462-b852-48249fc6a746 d23e6a9f-70bb-430e-98f2-8078c4a3de06
            4d963382-d457-4f1a-927f-ff0074feac1c 0a2df676-7395-41c1-982b-b49398e6f2b0
            f30c3c31-a438-440e-bd66-9133255ec057 5375b653-2b63-4bfe-ae89-6097c2961c20
            c87330b6-3336-4677-a9ab-d173b1a3befc 3a6d67e2-31d5-4169-9a17-d0ad7911f7a2
            fe27e56b-84fb-4a7d-9c39-ccb576b3c01b 3dbcd99b-c0fe-4b61-81e7-c05cb2e0c833
            3e54881e-578f-42f3-84fd-cb42c52787bf 672bf56a-1c09-4467-bf28-2add77a2a28e
            e31dde5a-de2f-48f5-9035-16d1d6d2c126 0a275639-b2ae-4949-bd11-5ad516fa9760
        """.split(),
    },
}

# One entry per slice, in issue order. domain_targets: expected added items per domain, within tolerance.
SLICES: tuple[dict[str, object], ...] = (
    {
        "issue": 937,
        "exam": "aif-c01",
        "added": 40,
        "domain_targets": {
            "ml-fundamentals": 8,
            "genai-fundamentals": 10,
            "foundation-models": 11,
            "responsible-ai": 6,
            "ai-security": 5,
        },
        "tolerance": 2,
    },
)


def load_review(issue: int) -> dict:
    return json.loads((QUALITY_ROOT / f"review-{issue}.json").read_text(encoding="utf-8"))


def exam_files(exam: dict) -> list[Path]:
    return sorted((SOURCE_ITEMS_ROOT / "exams").glob(f"{exam['file_stem']}*.json"))


def raw_exam_items(exam: dict) -> list[dict]:
    return [raw for path in exam_files(exam) for raw in json.loads(path.read_text(encoding="utf-8"))]


def sentence_count(text: str) -> int:
    return len(SENTENCE_BREAK.split(text.strip())) if text.strip() else 0


def domain_keywords(item: SourceItem, exam: dict) -> list[str]:
    return [k for k in (item.keywords or []) if k in exam["weights"]]


def is_iso_date(value: object) -> bool:
    try:
        date.fromisoformat(str(value))
    except ValueError:
        return False
    return True


class ExamBankTests(unittest.TestCase):
    items: dict[str, SourceItem]
    reviews: dict[int, dict]
    latest_rows: dict[str, dict]
    added: dict[int, list[str]]

    @classmethod
    def setUpClass(cls) -> None:
        cls.items = {item.item_id: item for item in load_source_items()}
        cls.reviews = {s["issue"]: load_review(s["issue"]) for s in SLICES}
        cls.latest_rows = {}
        cls.added = {}
        for entry in SLICES:
            issue = entry["issue"]
            known = set(EXAMS[entry["exam"]]["original_ids"]) | set(cls.latest_rows)
            rows = cls.reviews[issue]["items"]
            cls.added[issue] = [r["itemId"] for r in rows if r["itemId"] not in known]
            cls.latest_rows.update({r["itemId"]: r for r in rows})

    def added_items(self, entry: dict) -> list[SourceItem]:
        ids = self.added[entry["issue"]]
        self.assertEqual([i for i in ids if i not in self.items], [], "reviewed ids missing from the seed source")
        return [self.items[i] for i in ids]

    # AC1
    def test_set_size_and_visibility(self) -> None:
        for name, exam in EXAMS.items():
            with self.subTest(exam=name):
                public = [r for r in raw_exam_items(exam) if r.get("isPrivate") is not True]
                self.assertGreaterEqual(len(public), exam["min_items"])

    def test_original_items_remain_first_in_file_order(self) -> None:
        for name, exam in EXAMS.items():
            with self.subTest(exam=name):
                ids = [r["itemId"] for r in raw_exam_items(exam)]
                originals = exam["original_ids"]
                self.assertEqual(ids[: len(originals)], originals)

    def test_file_layout(self) -> None:
        for name, exam in EXAMS.items():
            with self.subTest(exam=name):
                files = exam_files(exam)
                sizes = [len(json.loads(p.read_text(encoding="utf-8"))) for p in files]
                stem = exam["file_stem"]
                if sum(sizes) <= MAX_ITEMS_PER_FILE:
                    self.assertEqual([p.name for p in files], [f"{stem}.json"])
                else:
                    self.assertEqual([p.name for p in files], [f"{stem}.{n:03d}.json" for n in range(1, len(files) + 1)])
                    self.assertEqual(sizes[:-1], [MAX_ITEMS_PER_FILE] * (len(files) - 1))
                    self.assertLessEqual(sizes[-1], MAX_ITEMS_PER_FILE)

    # AC2
    def test_added_items_are_well_formed(self) -> None:
        for entry in SLICES:
            exam = EXAMS[entry["exam"]]
            self.assertEqual(len(self.added[entry["issue"]]), entry["added"])
            self.assertEqual(len(set(self.added[entry["issue"]])), entry["added"])
            exam_paths = set(exam_files(exam))
            for item in self.added_items(entry):
                with self.subTest(issue=entry["issue"], item=item.item_id):
                    self.assertIn(item.path, exam_paths)
                    self.assertEqual(len(domain_keywords(item, exam)), 1)
                    options = [item.correct_answer, *item.incorrect_answers]
                    self.assertEqual(len(options), 4)
                    self.assertTrue(all(options))
                    self.assertEqual(len({norm(o) for o in options}), 4)
                    self.assertEqual([o for o in options if BANNED_OPTION.search(o)], [])
                    url = urlparse(item.source or "")
                    self.assertEqual(url.scheme, "https")
                    self.assertIn(url.hostname, exam["hosts"])

    # AC3
    def test_added_domain_spread(self) -> None:
        for entry in SLICES:
            exam = EXAMS[entry["exam"]]
            counts = Counter(k for item in self.added_items(entry) for k in domain_keywords(item, exam))
            for domain, target in entry["domain_targets"].items():
                with self.subTest(issue=entry["issue"], domain=domain):
                    self.assertLessEqual(abs(counts[domain] - target), entry["tolerance"], dict(counts))

    # AC4
    def test_review_records_guide(self) -> None:
        for entry in SLICES:
            with self.subTest(issue=entry["issue"]):
                guide = self.reviews[entry["issue"]]["guide"]
                self.assertTrue(guide.get("version") or guide.get("source"))
                self.assertEqual(urlparse(guide["source"]).scheme, "https")
                self.assertTrue(is_iso_date(guide["checkedOn"]))
                self.assertEqual(guide["weights"], EXAMS[entry["exam"]]["weights"])
                self.assertIs(guide["weightsVerified"], True)

    def test_review_rows_describe_each_item(self) -> None:
        for entry in SLICES:
            rows = self.reviews[entry["issue"]]["items"]
            ids = [r["itemId"] for r in rows]
            self.assertEqual(len(ids), len(set(ids)), f"review-{entry['issue']}.json lists an item twice")
        for item_id, row in self.latest_rows.items():
            with self.subTest(item=item_id):
                self.assertIn(item_id, self.items)
                item = self.items[item_id]
                self.assertIn(row["questionType"], QUESTION_TYPES)
                self.assertEqual(row["sourceUrl"], item.source)
                self.assertEqual(row["sourceStatus"], 200)
                self.assertTrue(is_iso_date(row["checkedOn"]))

    def test_review_rows_match_seed_items(self) -> None:
        exams_by_id = {r["itemId"]: EXAMS[s["exam"]] for s in SLICES for r in self.reviews[s["issue"]]["items"]}
        for item_id, row in self.latest_rows.items():
            with self.subTest(item=item_id):
                item = self.items[item_id]
                self.assertEqual(row["contentHash"], content_hash(item))
                self.assertEqual([row["domain"]], domain_keywords(item, exams_by_id[item_id]))

    def test_reviewer_answer_recorded(self) -> None:
        missing = [i for i, r in self.latest_rows.items() if not str(r.get("reviewerAnswer") or "").strip()]
        self.assertEqual(missing, [], f"{len(missing)} item(s) have no independent reviewerAnswer")

    def test_reviewer_disagreements_are_resolved(self) -> None:
        for item_id, row in self.latest_rows.items():
            answer = str(row.get("reviewerAnswer") or "").strip()
            if answer and norm(answer) != norm(self.items[item_id].correct_answer):
                with self.subTest(item=item_id):
                    self.assertRegex(str(row.get("resolution") or ""), r"https://\S+")

    # AC5
    def test_added_items_are_mostly_scenarios(self) -> None:
        for entry in SLICES:
            with self.subTest(issue=entry["issue"]):
                ids = self.added[entry["issue"]]
                scenarios = sum(self.latest_rows[i]["questionType"] == "scenario" for i in ids)
                self.assertGreaterEqual(scenarios, MIN_SCENARIO_SHARE * len(ids))

    def test_added_explanations_are_one_to_three_sentences(self) -> None:
        for entry in SLICES:
            for item in self.added_items(entry):
                with self.subTest(item=item.item_id):
                    self.assertIn(sentence_count(item.explanation or ""), (1, 2, 3))

    def test_reviewer_explanation_check_passes(self) -> None:
        missing = [i for i, r in self.latest_rows.items() if r.get("explanationCheck") != "pass"]
        self.assertEqual(missing, [], f"{len(missing)} item(s) have no passing independent explanationCheck")

    # AC6
    def test_added_questions_are_not_near_duplicates(self) -> None:
        exam_items = [item for item in self.items.values() if item.category == "exams"]
        found: set[tuple[str, str]] = set()
        for entry in SLICES:
            for added in self.added_items(entry):
                for other in exam_items:
                    if other.item_id == added.item_id:
                        continue
                    # One pair per call: the shared tokenizing and threshold, without the report's 200-pair cap.
                    if norm(added.question) == norm(other.question) or near_duplicates((added, other)):
                        found.add(tuple(sorted((added.item_id, other.item_id))))
        self.assertEqual(sorted(found), [])


if __name__ == "__main__":
    unittest.main()
