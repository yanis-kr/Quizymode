"""Build data/curated-media/country-maps/registry.json (#1071).

Names and the 195-country membership come from scripts/flag_country_data.py; continents and subregions come
from the UN M49 overview page (facts only); features, borders, neighbours and areas come from the pinned
Natural Earth data.

Usage: python scripts/country_maps/build_registry.py --m49 <saved M49 overview page>
"""
from __future__ import annotations

import argparse
import html
import math
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from common import CONTINENT_TOTALS, REGISTRY_PATH, load_world, read_layer, write_json  # noqa: E402
from flag_country_data import COUNTRIES  # noqa: E402

M49_URL = "https://unstats.un.org/unsd/methodology/m49/overview/"

LANDLOCKED = set(
    "af ad am at az by bt bo bw bf bi cf td cz sz et hu kz kg la ls li lu mw ml md mn np ne mk py rw sm rs "
    "sk ss ch tj tm ug uz va zm zw".split()
)
ISLAND = set(
    "ag bs bh bb cv km cu cy dm do fj gd ht is id ie jm jp ki mg mv mt mh mu fm nr nz pw pg ph kn lc vc ws "
    "st sc sg sb lk to tt tv gb vu".split()
)
TRANSCONTINENTAL = set("az eg ge id kz ru tr".split())
ALIASES = {
    "us": ["USA", "United States of America"],
    "gb": ["UK", "Great Britain"],
    "cz": ["Czech Republic"],
    "tr": ["Turkey"],
    "sz": ["Swaziland"],
    "va": ["Holy See"],
    "ps": ["State of Palestine"],
    "gm": ["The Gambia"],
    "cv": ["Cape Verde"],
    "tl": ["East Timor"],
    "mm": ["Burma"],
    "ci": ["Ivory Coast"],
    "mk": ["Macedonia"],
}


def parse_m49(path: Path) -> dict[str, tuple[str, str]]:
    """ISO alpha-2 -> (continent slug, subregion) from the English table of the M49 overview page."""
    page = path.read_text(encoding="utf-8", errors="replace")
    table = page[page.index("downloadTableEN"):]
    table = table[: table.index("</table>")]
    table = re.sub(r"<!--.*?-->", "", table, flags=re.S)
    result: dict[str, tuple[str, str]] = {}
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", table, flags=re.S):
        cells = [html.unescape(re.sub(r"<[^>]+>", "", c)).strip() for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
        if len(cells) < 12 or not cells[10]:
            continue
        region, subregion, intermediate, iso2 = cells[3], cells[5], cells[7], cells[10]
        if region == "Africa":
            continent = "africa"
        elif region in ("Asia", "Europe", "Oceania"):
            continent = region.lower()
        elif region == "Americas":
            continent = "south-america" if intermediate == "South America" else "north-america"
        else:
            continue
        result[iso2.lower()] = (continent, intermediate or subregion)
    return result


def great_circle(a, b) -> float:
    lat1, lat2 = math.radians(a.y), math.radians(b.y)
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(math.radians(b.x - a.x) / 2) ** 2
    return math.asin(min(1.0, math.sqrt(h)))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--m49", type=Path, required=True)
    args = parser.parse_args()

    m49 = parse_m49(args.m49)
    world, _ = load_world()
    attributes = read_layer("ne_10m_admin_0_countries")

    features: dict[str, str] = {}
    iso3: dict[str, str] = {}
    for iso2, *_ in COUNTRIES:
        rows = attributes[
            (attributes.ISO_A2_EH.str.lower() == iso2) & (~attributes.TYPE.isin(["Lease", "Dependency"]))
        ]
        # Natural Earth types Palestine "Indeterminate"; drop that type only when a country also has another row.
        if len(rows) > 1:
            rows = rows[rows.TYPE != "Indeterminate"]
        if len(rows) != 1:
            raise SystemExit(f"{iso2}: expected one Natural Earth feature, found {list(rows.ADM0_A3)}")
        features[iso2] = rows.iloc[0].ADM0_A3
        iso3[iso2] = rows.iloc[0].ISO_A3_EH
    if len(set(features.values())) != len(features):
        raise SystemExit("one Natural Earth feature is matched by two countries")

    import geopandas as gpd

    shapes = gpd.GeoSeries({iso2: world[code] for iso2, code in features.items()}, crs="EPSG:4326")
    areas = (shapes.to_crs("ESRI:54034").area / 1e6).to_dict()
    points = {iso2: shape.representative_point() for iso2, shape in shapes.items()}

    entries = []
    flags_region = {c[0]: c[2] for c in COUNTRIES}
    for iso2, name, *_ in COUNTRIES:
        if iso2 not in m49:
            raise SystemExit(f"{iso2} is not in the M49 table")
        continent, subregion = m49[iso2]
        # Borders: shapes that touch (degrees). Nearby: great-circle distance between representative points.
        borders = sorted(c for c in features if c != iso2 and shapes[iso2].distance(shapes[c]) < 0.01)
        nearby = sorted(
            (c for c in features if c != iso2 and c not in borders),
            key=lambda c: great_circle(points[iso2], points[c]),
        )[:6]
        traits = [
            trait
            for trait, applies in (
                ("island", iso2 in ISLAND),
                ("landlocked", iso2 in LANDLOCKED),
                ("microstate", areas[iso2] < 1000),
                ("transcontinental", iso2 in TRANSCONTINENTAL),
            )
            if applies
        ]
        entries.append(
            {
                "id": iso2,
                "iso2": iso2.upper(),
                "iso3": iso3[iso2],
                "name": name,
                "aliases": ALIASES.get(iso2, []),
                "continent": continent,
                "subregion": subregion,
                "features": [features[iso2]],
                "areaKm2": round(float(areas[iso2]), 1),
                "point": [round(points[iso2].x, 3), round(points[iso2].y, 3)],
                "borders": borders,
                "nearby": nearby,
                "traits": traits,
                "asset": None,
                "references": [M49_URL],
            }
        )

    from common import asset_name

    for entry in entries:
        entry["asset"] = asset_name(entry["id"])

    counts = {c: sum(e["continent"] == c for e in entries) for c in CONTINENT_TOTALS}
    if counts != CONTINENT_TOTALS:
        raise SystemExit(f"continent totals differ: {counts}")
    differences = [
        f"{e['name']}: flags={flags_region[e['id']]}, M49={e['continent']}"
        for e in entries
        if flags_region[e["id"]] != e["continent"]
    ]
    write_json(REGISTRY_PATH, {"schema": 1, "flagBankDifferences": differences, "countries": entries})
    print(f"{len(entries)} countries; {counts}; differences from the flag bank: {differences}")


if __name__ == "__main__":
    main()
