"""Country maps (#1071, #1072): registry, committed pictures and, when the pinned geography stack is
installed, the geometry and renderer. Run: python -m unittest discover -s scripts/tests
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import sys
import unittest
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts" / "country_maps"))
sys.path.insert(0, str(ROOT / "scripts"))

from common import (  # noqa: E402
    ASSET_DIR,
    CACHE_DIR,
    CONTINENT_TOTALS,
    MANIFEST_PATH,
    OVERRIDES_PATH,
    REGISTRY_PATH,
    SOURCES_PATH,
    asset_name,
    hints,
    read_json,
)
from flag_country_data import COUNTRIES  # noqa: E402

REGISTRY = read_json(REGISTRY_PATH)["countries"]
BY_ID = {c["id"]: c for c in REGISTRY}
OVERRIDES = read_json(OVERRIDES_PATH)
MANIFEST = read_json(MANIFEST_PATH)["entries"]
GEO_AVAILABLE = all(importlib.util.find_spec(m) for m in ("geopandas", "matplotlib", "pyproj")) and CACHE_DIR.is_dir()


def webp_size_and_chunks(data: bytes) -> tuple[tuple[int, int], list[bytes]]:
    assert data[:4] == b"RIFF" and data[8:12] == b"WEBP", "not a WebP"
    chunks, offset, size = [], 12, (0, 0)
    while offset + 8 <= len(data):
        name, length = data[offset : offset + 4], int.from_bytes(data[offset + 4 : offset + 8], "little")
        body = data[offset + 8 : offset + 8 + length]
        if name == b"VP8 ":
            size = (int.from_bytes(body[6:8], "little") & 0x3FFF, int.from_bytes(body[8:10], "little") & 0x3FFF)
        chunks.append(name)
        offset += 8 + length + (length & 1)
    return size, chunks


class RegistryTests(unittest.TestCase):
    def test_195_countries_matching_the_flag_bank(self) -> None:
        self.assertEqual(195, len(REGISTRY))
        self.assertEqual({c[0]: c[1] for c in COUNTRIES}, {c["id"]: c["name"] for c in REGISTRY})

    def test_continent_totals(self) -> None:
        self.assertEqual(CONTINENT_TOTALS, dict(Counter(c["continent"] for c in REGISTRY)))

    def test_ids_features_and_asset_names_are_unique(self) -> None:
        for values in (
            [c["id"] for c in REGISTRY],
            [c["iso3"] for c in REGISTRY],
            [f for c in REGISTRY for f in c["features"]],
            [c["asset"] for c in REGISTRY],
        ):
            self.assertEqual(len(values), len(set(values)))
        self.assertTrue(all(c["asset"] == asset_name(c["id"]) for c in REGISTRY))

    def test_sources_are_pinned_with_checksums(self) -> None:
        sources = read_json(SOURCES_PATH)
        for layer in sources["layers"].values():
            self.assertIn(f"/{sources['version']}/", layer["url"])
            self.assertRegex(layer["sha256"], r"^[0-9a-f]{64}$")


class PictureTests(unittest.TestCase):
    def test_pilot_has_twenty_rendered_countries(self) -> None:
        self.assertEqual(20, len(OVERRIDES["pilot"]))
        self.assertLessEqual(set(OVERRIDES["pilot"]), {e["id"] for e in MANIFEST})

    def test_every_country_has_one_map(self) -> None:
        self.assertEqual(195, len(MANIFEST))
        self.assertEqual(set(BY_ID), {e["id"] for e in MANIFEST})
        self.assertLess(sum(e["bytes"] for e in MANIFEST), 10 * 1024 * 1024)

    def test_files_match_the_manifest(self) -> None:
        self.assertEqual({e["key"].split("/")[-1] for e in MANIFEST}, {p.stem for p in ASSET_DIR.glob("*.webp")})
        for entry in MANIFEST:
            with self.subTest(entry["id"]):
                self.assertEqual(f"curated:country-maps/{BY_ID[entry['id']]['asset']}", entry["key"])
                data = (ASSET_DIR / f"{BY_ID[entry['id']]['asset']}.webp").read_bytes()
                self.assertEqual(entry["sha256"], hashlib.sha256(data).hexdigest())
                self.assertLessEqual(len(data), 150 * 1024)
                size, chunks = webp_size_and_chunks(data)
                self.assertEqual((900, 600), size)
                self.assertFalse({b"EXIF", b"XMP "} & set(chunks), "metadata must be stripped")

    def test_labels_never_name_the_answer_or_an_option(self) -> None:
        for entry in MANIFEST:
            with self.subTest(entry["id"]):
                distractors = OVERRIDES["countries"].get(entry["id"], {}).get("distractors", [])
                self.assertFalse({entry["id"], *distractors} & {*entry["labels"], *entry["locatorLabels"]})
                for label in entry["waterLabels"]:
                    for iso2 in (entry["id"], *distractors):
                        for name in (BY_ID[iso2]["name"], *BY_ID[iso2]["aliases"]):
                            self.assertNotRegex(label, rf"(?i)\b{name}")

    def test_water_labels_do_not_hint_at_the_answer(self) -> None:
        self.assertTrue(hints("Philippine Sea", ["Philippines"]))
        self.assertTrue(hints("Gulf of Guinea", ["Equatorial Guinea"]))
        self.assertFalse(hints("South China Sea", ["South Africa"]))
        for entry in MANIFEST:
            with self.subTest(entry["id"]):
                names = [BY_ID[entry["id"]]["name"], *BY_ID[entry["id"]]["aliases"]]
                for label in entry["waterLabels"]:
                    self.assertFalse(hints(label, names), label)

    def test_country_labels_sit_on_their_own_country(self) -> None:
        for entry in MANIFEST:
            with self.subTest(entry["id"]):
                self.assertEqual(set(entry["labels"]), set(entry["labelCover"]))
                for label, (own, other) in entry["labelCover"].items():
                    self.assertGreaterEqual(own, 0.55, label)
                    self.assertLessEqual(other, 0.12, label)

    def test_distractors_are_three_other_countries(self) -> None:
        for iso2 in BY_ID:
            with self.subTest(iso2):
                distractors = OVERRIDES["countries"][iso2]["distractors"]
                self.assertEqual(3, len(set(distractors)))
                self.assertNotIn(iso2, distractors)
                self.assertLessEqual(set(distractors), set(BY_ID))

    def test_wide_and_antimeridian_countries_do_not_span_the_world(self) -> None:
        widths = {e["id"]: e["widthKm"] for e in MANIFEST}
        for iso2, limit in {"fj": 5000, "ki": 8000, "nz": 5000, "ru": 15000, "us": 9000}.items():
            with self.subTest(iso2):
                self.assertLess(widths[iso2], limit)


@unittest.skipUnless(GEO_AVAILABLE, "needs scripts/country_maps/requirements.txt and the downloaded layers")
class GeometryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        from render import Renderer

        cls.renderer = Renderer()

    def test_every_country_resolves_to_a_valid_geometry(self) -> None:
        for country in REGISTRY:
            for code in country["features"]:
                with self.subTest(country["id"]):
                    shape = self.renderer.world[code]
                    self.assertFalse(shape.is_empty)
                    self.assertTrue(shape.is_valid)

    def test_east_jerusalem_is_drawn_as_palestine(self) -> None:
        from shapely.geometry import Point

        old_city = Point(35.2344, 31.7767)
        self.assertTrue(self.renderer.world["PSX"].buffer(0.005).contains(old_city))

    def test_locator_shows_ocean_as_water(self) -> None:
        import io

        from PIL import Image

        data, entry = self.renderer.render("fj")
        picture = Image.open(io.BytesIO(data)).convert("RGB")
        water = (221, 238, 248)
        # Fiji's locator is in the bottom-left corner.
        inset = picture.crop((12, 402, 308, 588))
        colors = inset.getcolors(inset.width * inset.height)
        share = sum(n for n, p in colors if all(abs(a - b) < 6 for a, b in zip(p, water))) / (inset.width * inset.height)
        self.assertGreater(share, 0.6)

    def test_marker_points_at_the_answer_country(self) -> None:
        from shapely.geometry import Point

        for entry in MANIFEST:
            with self.subTest(entry["id"]):
                shape = self.renderer.world[BY_ID[entry["id"]]["features"][0]]
                self.assertLess(shape.distance(Point(entry["pointer"])), 0.05)

    def test_rendering_is_deterministic_and_matches_the_committed_file(self) -> None:
        first, _ = self.renderer.render("gm")
        second, _ = self.renderer.render("gm")
        self.assertEqual(first, second)
        self.assertEqual({e["id"]: e for e in MANIFEST}["gm"]["sha256"], hashlib.sha256(first).hexdigest())


if __name__ == "__main__":
    unittest.main()
