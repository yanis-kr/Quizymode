"""Tests for the `funny` keyword rule (AC 3.36.2, 3.36.3, 3.36.4)."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import seed_source_common as common  # noqa: E402


GOOD_QUESTION = "What does the French idiom 'x' (literally: \"to tell salads\") actually mean?"


def make_item(keyword2: str, keywords: list[str], question: str = GOOD_QUESTION) -> common.SourceItem:
    return common.SourceItem(
        item_id="00000000-0000-0000-0000-000000000001",
        category="languages",
        navigation_keyword1="french",
        navigation_keyword2=keyword2,
        question=question,
        correct_answer="A",
        incorrect_answers=["B"],
        explanation=None,
        keywords=keywords,
        source=None,
        path=Path("data/seed-source/items/languages/languages.french.idioms.json"),
        index=1,
    )


class FunnyKeywordTests(unittest.TestCase):
    def test_primary_idioms_item_may_be_funny(self) -> None:
        self.assertEqual(common.validate_funny_keyword(make_item("idioms", ["funny"])), [])

    def test_practice_item_may_not_be_funny(self) -> None:
        self.assertEqual(len(common.validate_funny_keyword(make_item("idioms", ["funny", "idiom-practice"]))), 1)
        self.assertEqual(len(common.validate_funny_keyword(make_item("vocabulary", ["funny"]))), 1)

    def test_funny_question_must_show_literal_and_ask_mean(self) -> None:
        for bad in ("What does the French idiom 'x' most naturally mean?", "What does the French idiom 'x' (literally: \"y\") mean?", "What does the French idiom 'x' (literally: \"y\") express?"):
            self.assertEqual(len(common.validate_funny_keyword(make_item("idioms", ["funny"], bad))), 1)

    def test_short_game_form_is_accepted(self) -> None:
        # AC 3.36.4 (#1033): short enough for games.
        for good in ('What does "break a leg" really mean?', 'What is "a wild goose chase"?', 'What does "cat got your tongue?" ask?'):
            item = make_item("idioms", ["funny"], good)
            item.incorrect_answers = ["B", "C"]
            self.assertEqual(common.validate_funny_keyword(item), [], good)

    def test_short_form_must_match_the_pattern_and_length(self) -> None:
        too_long = 'What does "' + "x" * 70 + '" really mean?'
        self.assertGreater(len(too_long), 80)
        for bad in (too_long, "What does break a leg really mean?", 'Tell me "break a leg" really means', 'What does "break a leg" really mean'):
            self.assertEqual(len(common.validate_funny_keyword(make_item("idioms", ["funny"], bad))), 1, bad)

    def test_short_form_enforces_the_game_answer_limits(self) -> None:
        question = 'What does "break a leg" really mean?'
        long_answer = make_item("idioms", ["funny"], question)
        long_answer.incorrect_answers = ["B", "C"]
        long_answer.correct_answer = "x" * 26
        self.assertEqual(len(common.validate_funny_keyword(long_answer)), 1)
        one_distractor = make_item("idioms", ["funny"], question)
        self.assertEqual(len(common.validate_funny_keyword(one_distractor)), 1)
        long_distractor = make_item("idioms", ["funny"], question)
        long_distractor.incorrect_answers = ["B", "x" * 26]
        self.assertEqual(len(common.validate_funny_keyword(long_distractor)), 1)

    def test_rewritten_games_starter_items_meet_the_game_limits(self) -> None:
        # #1033: the 12 English funny idioms and 10 aha moments rewritten in place stay game-eligible.
        items = {item.item_id: item for item in common.load_source_items()}
        ids = {
            "72c63653-ada6-47e4-a570-2d4ed513f072", "9e8d5480-7212-4840-baa6-e430480798ae", "1849662c-457d-4ee7-b568-8dfe74d93c19",
            "d9e2b72c-be86-499c-b91f-62bca1083c8f", "67e7d24e-e049-419f-a2d4-53b426543ae0", "54fe4c8f-a94c-4481-909a-a5d3eda8a450",
            "dc107b28-5c85-501f-a0a7-14ac6ba5ba5c", "7cae4b5e-bd6a-598c-895e-de6653fe486b", "3af99e2c-362f-5d57-b33d-06f5daca0439",
            "9af5becb-454a-5e13-853c-1d680f2c58f5", "17570b3b-541d-5151-aa63-0c68d1069d75", "985ec235-f401-521a-ab90-979525514a05",
            "37f3c201-7e96-4175-b133-89272d0fc5d5", "b0a95113-d8c2-42bb-88f7-5818fa37e836", "566e3475-e4f5-4a24-8a84-9e5b9197cfb9",
            "1a4a756b-ee84-4fbe-bba7-51fe8ab9910d", "88624db1-755f-4e17-a227-9309628deda4", "5462cbef-997b-4f06-9f44-5db5e213113e",
            "4943b925-2520-4deb-8c87-e1cb8dcd0895", "4bf9a191-5372-4860-9cca-244e8a72cfd7", "526a5a9f-2ac3-468a-889b-74baa015a956",
            "6d64be3b-72f9-4d8f-b258-fde887adbfc5",
        }
        self.assertEqual(len(ids), 22)
        for item_id in ids:
            item = items[item_id]
            self.assertLessEqual(len(item.question), 80, item.question)
            self.assertLessEqual(len(item.correct_answer), 25, item.correct_answer)
            self.assertGreaterEqual(len(item.incorrect_answers), 2, item.question)
            for distractor in item.incorrect_answers:
                self.assertLessEqual(len(distractor), 25, distractor)
            self.assertEqual(common.validate_funny_keyword(item), [], item.question)
        funny_short = [i for i in ids if "funny" in [k.lower() for k in items[i].keywords or []]]
        self.assertEqual(len(funny_short), 12)

    def test_items_without_funny_are_ignored(self) -> None:
        self.assertEqual(common.validate_funny_keyword(make_item("vocabulary", ["x"])), [])


if __name__ == "__main__":
    unittest.main()
