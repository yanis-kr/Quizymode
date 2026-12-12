"""Shared paths, pinned-source loading and the boundary policy for the country maps (#1071, #1072).

Offline developer tooling: nothing here runs in the API or the web app. Geometry imports are done inside
functions so that the registry and manifest checks work without the geographic libraries.
"""
from __future__ import annotations

import hashlib
import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "data" / "curated-media" / "country-maps"
SOURCES_PATH = DATA_DIR / "sources.json"
REGISTRY_PATH = DATA_DIR / "registry.json"
OVERRIDES_PATH = DATA_DIR / "overrides.json"
MANIFEST_PATH = DATA_DIR / "manifest.json"
ASSET_DIR = ROOT / "src" / "Quizymode.Web" / "src" / "assets" / "curated" / "country-maps"
CACHE_DIR = ROOT / ".cache" / "country-maps" / "ne"

CONTINENT_TOTALS = {
    "africa": 54,
    "asia": 48,
    "europe": 44,
    "north-america": 23,
    "south-america": 12,
    "oceania": 14,
}


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, data: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")


def asset_name(iso2: str) -> str:
    """Opaque picture name, so the answer is not readable from the item's picture key."""
    return hashlib.sha256(f"quizymode-country-map:{iso2}".encode()).hexdigest()[:12]


def source_path(layer: str) -> Path:
    """Path of a pinned layer: downloaded on first use, always checked against the recorded SHA-256."""
    entry = read_json(SOURCES_PATH)["layers"][layer]
    path = CACHE_DIR / f"{layer}.geojson"
    if not path.is_file():
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        print(f"downloading {entry['url']}", file=sys.stderr)
        urllib.request.urlretrieve(entry["url"], path)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != entry["sha256"]:
        raise SystemExit(f"checksum mismatch for {path}: expected {entry['sha256']}, got {digest}")
    return path


def read_layer(layer: str):
    import geopandas as gpd

    return gpd.read_file(source_path(layer))


def load_world():
    """Admin 0 countries with Quizymode's boundary policy applied.

    Returns (countries, disputed_lines): countries maps ADM0_A3 to a shapely geometry; disputed_lines is a
    list of line geometries drawn dashed. The policy is written out in docs/country-maps.md.
    """
    from shapely.ops import unary_union

    frame = read_layer("ne_10m_admin_0_countries")
    countries = {row.ADM0_A3: row.geometry.buffer(0) for row in frame.itertuples()}
    disputed = read_layer("ne_10m_admin_0_disputed_areas")

    def area(brk_name: str, adm0: str):
        rows = disputed[(disputed.BRK_NAME == brk_name) & (disputed.ADM0_A3 == adm0)]
        if rows.empty:
            raise SystemExit(f"disputed area {brk_name}/{adm0} is missing from the pinned dataset")
        return unary_union(list(rows.geometry)).buffer(0)

    def move(shape, source: str, target: str) -> None:
        countries[source] = countries[source].difference(shape).buffer(0)
        countries[target] = unary_union([countries[target], shape]).buffer(0)

    def merge(source: str, target: str) -> None:
        countries[target] = unary_union([countries[target], countries.pop(source)]).buffer(0)

    crimea = area("Crimea", "RUS")
    sahara = area("W. Sahara", "MAR")
    golan = area("Golan Heights", "ISR")
    jerusalem = area("East Jerusalem", "ISR")
    no_mans_land = [area(f"No Man's Land ({name})", "ISR") for name in ("Fort Latrun", "Jerusalem")]
    north_cyprus = countries["CYN"]
    somaliland = countries["SOL"]

    move(crimea, "RUS", "UKR")
    move(sahara, "MAR", "SAH")
    move(golan, "ISR", "SYR")
    move(jerusalem, "ISR", "PSX")
    for source, target in (("CYN", "CYP"), ("CNM", "CYP"), ("SOL", "SOM"), ("KAB", "KAZ"), ("USG", "CUB")):
        if source in countries:
            merge(source, target)

    lines = list(read_layer("ne_10m_admin_0_boundary_lines_disputed_areas").geometry)
    lines += [shape.boundary for shape in (crimea, golan, jerusalem, north_cyprus, sahara, somaliland, *no_mans_land)]
    if "KOS" in countries:
        lines.append(countries["KOS"].boundary)
    return countries, lines
