"""The generated geography > country-maps questions (#1074)."""
from __future__ import annotations

import json
import sys
import unittest
from collections import Counter
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_DIR))
sys.path.insert(0, str(SCRIPTS_DIR / "country_maps"))

import emit_items  # noqa: E402
from common import DATA_DIR, REGISTRY_PATH  # noqa: E402
from seed_source_common import answer_in_alt_text  # noqa: E402

COUNTS = {"africa": 54, "asia": 48, "europe": 44, "north-america": 23, "south-america": 12, "oceania": 14}


class CountryMapItemTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.countries = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))["countries"]
        cls.built = emit_items.build_items()
        cls.items = [item for items in cls.built.values() for item in items]

    def test_one_item_per_country_in_its_continent(self) -> None:
        self.assertEqual(COUNTS, {continent: len(items) for continent, items in self.built.items()})
        self.assertEqual({c["name"] for c in self.countries}, {i["correctAnswer"] for i in self.items})
        self.assertEqual(195, len({i["itemId"] for i in self.items}))
        for continent, items in self.built.items():
            for item in items:
                self.assertEqual((continent, continent), (item["navigationKeyword2"], item["keywords"][0]))

    def test_committed_files_match_the_emitter(self) -> None:
        for continent, items in self.built.items():
            path = emit_items.SCOPE_DIR / f"{emit_items.FILE_PREFIX}.{continent}.json"
            self.assertEqual(items, json.loads(path.read_text(encoding="utf-8")), path.name)

    def test_answers_and_text(self) -> None:
        names = {c["name"] for c in self.countries}
        aliases = {c["name"]: c["aliases"] for c in self.countries}
        for item in self.items:
            answer, wrong = item["correctAnswer"], item["incorrectAnswers"]
            self.assertEqual(3, len(set(wrong)), answer)
            self.assertTrue(set(wrong) <= names - {answer, *aliases[answer]}, answer)
            self.assertTrue(item["explanation"], answer)
            self.assertTrue(item["source"].startswith("https://en.wikipedia.org/wiki/"), answer)
            self.assertLessEqual(max(map(len, item["keywords"])), 30, answer)
            for name in (answer, *aliases[answer]):
                self.assertFalse(answer_in_alt_text(name, item["questionImage"]["altText"]), f"{answer}: {name}")

    def test_ids_and_explanations_come_from_fixed_inputs(self) -> None:
        facts = json.loads((DATA_DIR / "facts.json").read_text(encoding="utf-8"))["countries"]
        by_id = {item["itemId"]: item for item in self.items}
        for country in self.countries:
            item = by_id[emit_items.item_id_for(country["id"])]
            self.assertEqual(country["name"], item["correctAnswer"])
            self.assertEqual(facts[country["id"]]["explanation"], item["explanation"])
        self.assertEqual("9b0c3d52-6a1e-4f7b-8c43-107400c0a9e2", str(emit_items.NAMESPACE))


if __name__ == "__main__":
    unittest.main()
