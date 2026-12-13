"""Emit the geography > country-maps picture items (#1074).

Reads the country registry, the hand-curated overrides (wrong answers) and facts (explanation and
source), and the render manifest (picture key and the labels drawn on it). Writes one seed file per
continent. Standard library only and no network.

Deterministic: item IDs are uuid5 over a fixed namespace and the iso2 code, and everything else comes
from the committed data files, so rerunning never changes an ID or a written explanation.

Run: python scripts/country_maps/emit_items.py
Then: python scripts/build_item_registry.py
"""
from __future__ import annotations

import re
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from common import DATA_DIR, MANIFEST_PATH, OVERRIDES_PATH, REGISTRY_PATH, read_json  # noqa: E402
from seed_source_common import (  # noqa: E402
    QUESTION_IMAGE_ALT_MAX,
    SOURCE_ITEMS_ROOT,
    answer_in_alt_text,
    write_json,
)

NAMESPACE = uuid.UUID("9b0c3d52-6a1e-4f7b-8c43-107400c0a9e2")
FACTS_PATH = DATA_DIR / "facts.json"
QUESTION = "Which country is marked with a question mark?"
ALT_START = "Map showing a highlighted country marked with a question mark."
SCOPE_DIR = SOURCE_ITEMS_ROOT / "geography"
FILE_PREFIX = "geography.country-maps"
CONTINENTS = ("africa", "asia", "europe", "north-america", "south-america", "oceania")
TRAIT_KEYWORDS = {
    "island": "island-countries",
    "landlocked": "landlocked",
    "microstate": "microstates",
    "transcontinental": "transcontinental",
}
SUBREGION_KEYWORDS = {"South-eastern Asia": "southeast-asia"}


def item_id_for(iso2: str) -> str:
    return str(uuid.uuid5(NAMESPACE, f"country-map:{iso2}"))


def keywords_for(country: dict) -> list[str]:
    subregion = SUBREGION_KEYWORDS.get(country["subregion"]) or re.sub(r"[^a-z]+", "-", country["subregion"].lower()).strip("-")
    words = [country["continent"], subregion, *(TRAIT_KEYWORDS[trait] for trait in country["traits"])]
    return list(dict.fromkeys(words))


def alt_text(country: dict, entry: dict, names: dict[str, str]) -> str:
    """Says what surrounds the highlighted country, using only names drawn on the map."""
    spoken = [country["name"], *country["aliases"]]

    def safe(labels: list[str]) -> list[str]:
        return [label for label in labels if not any(answer_in_alt_text(name, label) for name in spoken)]

    countries = safe([names[code] for code in entry["labels"] if code in names])
    waters = safe(entry["waterLabels"])
    text = ALT_START
    for heading, labels in (("Countries labelled", countries), ("Waters labelled", waters)):
        if labels:
            sentence = f" {heading}: {', '.join(labels)}."
            if len(text + sentence) <= QUESTION_IMAGE_ALT_MAX:
                text += sentence
    return text


def build_items() -> dict[str, list[dict]]:
    """Items per continent, sorted by country name."""
    countries = read_json(REGISTRY_PATH)["countries"]
    overrides = read_json(OVERRIDES_PATH)["countries"]
    facts = read_json(FACTS_PATH)["countries"]
    entries = {entry["id"]: entry for entry in read_json(MANIFEST_PATH)["entries"]}
    names = {country["id"]: country["name"] for country in countries}

    items: dict[str, list[dict]] = {continent: [] for continent in CONTINENTS}
    for country in sorted(countries, key=lambda c: c["name"].casefold()):
        iso2 = country["id"]
        entry, fact = entries.get(iso2), facts.get(iso2)
        if entry is None or fact is None or not fact["explanation"] or not fact["source"]:
            raise SystemExit(f"{iso2}: needs a manifest entry and a fact with explanation and source")
        wrong = overrides.get(iso2, {}).get("distractors", [])
        if len(set(wrong)) != 3 or iso2 in wrong or not set(wrong) <= set(names):
            raise SystemExit(f"{iso2}: needs three different registry countries as distractors")
        labelled = set(wrong) & {*entry["labels"], *entry["locatorLabels"]}
        if labelled:
            raise SystemExit(f"{iso2}: distractors {sorted(labelled)} are labelled on the map")
        items[country["continent"]].append({
            "itemId": item_id_for(iso2),
            "category": "geography",
            "navigationKeyword1": "country-maps",
            "navigationKeyword2": country["continent"],
            "question": QUESTION,
            "correctAnswer": country["name"],
            "incorrectAnswers": [names[code] for code in wrong],
            "explanation": fact["explanation"],
            "keywords": keywords_for(country),
            "source": fact["source"],
            "questionImage": {"key": entry["key"], "altText": alt_text(country, entry, names)},
        })
    return items


def main() -> None:
    for continent, items in build_items().items():
        write_json(SCOPE_DIR / f"{FILE_PREFIX}.{continent}.json", items)
        print(f"{continent}: {len(items)}")


if __name__ == "__main__":
    main()
