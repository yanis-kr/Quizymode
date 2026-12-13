"""Contact sheets of the rendered maps, with the country name above each, for visual review.

    python scripts/country_maps/contact_sheet.py                  # one sheet per 20 maps, by continent
    python scripts/country_maps/contact_sheet.py --only ch,lv --out sheet.png
"""
from __future__ import annotations

import argparse
from pathlib import Path

import matplotlib
from PIL import Image, ImageDraw, ImageFont

from common import ASSET_DIR, CONTINENT_TOTALS, DATA_DIR, MANIFEST_PATH, REGISTRY_PATH, read_json

PER_SHEET, COLUMNS, GAP, CAPTION = 20, 4, 8, 26


def sheet(countries: list[dict], width: int) -> Image.Image:
    font = ImageFont.truetype(str(Path(matplotlib.get_data_path()) / "fonts/ttf/DejaVuSans-Bold.ttf"), 18)
    height = width * 2 // 3
    rows = (len(countries) + COLUMNS - 1) // COLUMNS
    page = Image.new("RGB", (COLUMNS * (width + GAP) + GAP, rows * (height + CAPTION + GAP) + GAP), "white")
    draw = ImageDraw.Draw(page)
    for index, country in enumerate(countries):
        x = GAP + (index % COLUMNS) * (width + GAP)
        y = GAP + (index // COLUMNS) * (height + CAPTION + GAP)
        draw.text((x, y), f"{country['name']} ({country['id']})", fill="black", font=font)
        with Image.open(ASSET_DIR / f"{country['asset']}.webp") as picture:
            page.paste(picture.convert("RGB").resize((width, height), Image.LANCZOS), (x, y + CAPTION))
    return page


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--only", help="comma-separated ISO alpha-2 codes")
    parser.add_argument("--width", type=int, default=420, help="width of one map on the sheet")
    parser.add_argument("--out", type=Path, help="a file with --only, otherwise a folder")
    args = parser.parse_args()

    rendered = {entry["id"] for entry in read_json(MANIFEST_PATH)["entries"]}
    registry = {c["id"]: c for c in read_json(REGISTRY_PATH)["countries"]}
    if args.only:
        sheet([registry[i] for i in args.only.split(",")], args.width).save(args.out or "sheet.png")
        return
    folder = args.out or DATA_DIR / "review"
    folder.mkdir(parents=True, exist_ok=True)
    for continent in CONTINENT_TOTALS:
        countries = sorted((c for c in registry.values() if c["continent"] == continent and c["id"] in rendered), key=lambda c: c["name"])
        for page, start in enumerate(range(0, len(countries), PER_SHEET), 1):
            path = folder / f"{continent}-{page}.webp"
            sheet(countries[start : start + PER_SHEET], args.width).save(path, "WEBP", quality=75, method=6)
            print(path)


if __name__ == "__main__":
    main()
