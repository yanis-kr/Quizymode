"""Render the country location maps (#1072): 900x600 WebP, one country highlighted and marked "?".

Usage (with the pinned environment of requirements.txt):
    python scripts/country_maps/render.py --pilot
    python scripts/country_maps/render.py --only ch,lv
    python scripts/country_maps/render.py --all

Everything is offline after the pinned Natural Earth layers are in .cache/country-maps/ne. Per-country
exceptions live in data/curated-media/country-maps/overrides.json.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import math
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import matplotlib  # noqa: E402

matplotlib.use("Agg")

import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import shapely  # noqa: E402
from matplotlib import patheffects  # noqa: E402
from matplotlib.font_manager import FontProperties  # noqa: E402
from matplotlib.patches import Circle, FancyBboxPatch, PathPatch  # noqa: E402
from matplotlib.path import Path as MplPath  # noqa: E402
from matplotlib.textpath import TextPath  # noqa: E402
from PIL import Image  # noqa: E402
from pyproj import Transformer  # noqa: E402
from shapely import affinity  # noqa: E402
from shapely.geometry import LineString, MultiLineString, MultiPolygon, Point, Polygon, box  # noqa: E402
from shapely.ops import linemerge, nearest_points, polylabel, unary_union  # noqa: E402
from shapely.validation import make_valid  # noqa: E402

from common import (  # noqa: E402
    ASSET_DIR,
    hints,
    MANIFEST_PATH,
    OVERRIDES_PATH,
    REGISTRY_PATH,
    load_world,
    read_json,
    read_layer,
    write_json,
)

WIDTH, HEIGHT, DPI = 900, 600, 100
WATER, LAND, BORDER = "#DCEEF7", "#EEEFE9", "#89969E"
TARGET_FILL, TARGET_EDGE = "#F4BD52", "#A56C19"
LABEL, WATER_LABEL, QUESTION = "#36454F", "#3B6E8F", "#604510"
LABEL_PX, WATER_PX, QUESTION_PX = 30, 28, 58
LABEL_LIMIT, WATER_LIMIT = 4, 2
WATER_NAMES = {"Bahía De Campeche": "Bay of Campeche"}
MIN_OWN_SHARE, MAX_OTHER_SHARE = 0.55, 0.12
# Share of the frame (width, height) the target's focus extent aims to take: small countries keep more context.
FILL_SMALL, FILL_LARGE = (0.42, 0.55), (0.62, 0.78)
LARGE_M = 2_000_000
MIN_WIDTH_M = 1_300_000

SHORT_NAMES = {
    "cd": "DR Congo",
    "cg": "Congo",
    "cf": "Central African\nRepublic",
    "ba": "Bosnia and\nHerzegovina",
    "do": "Dominican\nRepublic",
    "ae": "United Arab\nEmirates",
    "gq": "Equatorial\nGuinea",
    "pg": "Papua New\nGuinea",
    "us": "United States",
    "gb": "United\nKingdom",
}


def polygons(shape) -> list[Polygon]:
    if shape.is_empty:
        return []
    if isinstance(shape, Polygon):
        return [shape]
    if hasattr(shape, "geoms"):
        return [p for part in shape.geoms for p in polygons(part)]
    return []


def lines(shape) -> list[LineString]:
    if shape.is_empty:
        return []
    if isinstance(shape, LineString):
        return [shape]
    if hasattr(shape, "geoms"):
        return [p for part in shape.geoms for p in lines(part)]
    return []


def near_longitude(shape, lon0: float):
    """Move each part by whole turns so that it sits within 180 degrees of lon0 (antimeridian)."""
    parts = polygons(shape) or lines(shape)
    moved = []
    for part in parts:
        offset = part.centroid.x - lon0
        shift = -360 if offset > 180 else 360 if offset < -180 else 0
        moved.append(affinity.translate(part, xoff=shift) if shift else part)
    if not moved:
        return shape
    if isinstance(moved[0], Polygon):
        return unary_union(moved)
    return MultiLineString(moved)


def km_between(a, b) -> float:
    """Great-circle distance between the closest points of two lon/lat shapes (approximate)."""
    from shapely.ops import nearest_points

    p, q = nearest_points(a, b)
    lat1, lat2 = math.radians(p.y), math.radians(q.y)
    dlon = math.radians(q.x - p.x)
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 12742 * math.asin(min(1.0, math.sqrt(h)))


def focus_parts(shape, override: dict) -> list[Polygon]:
    """The parts of the target the view is built around; remote territories are left out."""
    parts = sorted(polygons(shape), key=lambda p: p.area, reverse=True)
    if "focus" in override:
        window = box(*override["focus"])
        return [p for p in parts if window.contains(p.representative_point())]
    largest = parts[0]
    reach = override.get("cluster_km", max(600.0, 0.3 * math.sqrt(largest.area) * 111))
    chosen, rest = [largest], parts[1:]
    grew = True
    while grew and rest:
        grew = False
        cluster = MultiPolygon(chosen)
        for part in list(rest):
            if km_between(cluster, part) <= reach:
                chosen.append(part)
                rest.remove(part)
                grew = True
    return chosen


def patch_path(polygon: Polygon) -> MplPath:
    rings = [polygon.exterior, *polygon.interiors]
    return MplPath.make_compound_path(*[MplPath(np.asarray(r.coords)[:, :2], closed=True) for r in rings])


def draw_shape(ax, shape, **style) -> None:
    for polygon in polygons(shape):
        ax.add_patch(PathPatch(patch_path(polygon), **style))


class View:
    """A 3:2 window in projected metres, with conversion to picture pixels."""

    def __init__(self, cx: float, cy: float, width_m: float, px_w: int = WIDTH, px_h: int = HEIGHT):
        self.width_m, self.px_w, self.px_h = width_m, px_w, px_h
        self.scale = px_w / width_m
        self.x0, self.y0 = cx - width_m / 2, cy - width_m * px_h / px_w / 2
        self.frame = box(self.x0, self.y0, self.x0 + width_m, self.y0 + width_m * px_h / px_w)

    def px(self, x: float, y: float) -> tuple[float, float]:
        return (x - self.x0) * self.scale, (y - self.y0) * self.scale

    def metres(self, px: float, py: float) -> tuple[float, float]:
        return self.x0 + px / self.scale, self.y0 + py / self.scale

    def limit(self, ax) -> None:
        ax.set_xlim(self.x0, self.x0 + self.width_m)
        ax.set_ylim(self.y0, self.y0 + self.width_m * self.px_h / self.px_w)
        ax.set_axis_off()


def text_size(text: str, px: int, style: str = "normal") -> tuple[float, float]:
    prop = FontProperties(family="DejaVu Sans", weight="bold", style=style)
    rows = text.split("\n")
    width = max(TextPath((0, 0), row, size=px, prop=prop).get_extents().width for row in rows)
    return width, len(rows) * px * 1.15


def draw_text(ax, view: View, px: float, py: float, text: str, size: int, color: str, style: str = "normal", halo=LAND):
    x, y = view.metres(px, py)
    ax.text(
        x, y, text, ha="center", va="center", color=color, fontsize=size * 72 / DPI, fontfamily="DejaVu Sans",
        fontweight="bold", fontstyle=style, linespacing=1.05, zorder=8,
        path_effects=[patheffects.withStroke(linewidth=5, foreground=halo)],
    )


def rect(px: float, py: float, w: float, h: float):
    return box(px - w / 2, py - h / 2, px + w / 2, py + h / 2)


def pole(polygon: Polygon) -> tuple[Point, float]:
    tolerance = max(polygon.bounds[2] - polygon.bounds[0], polygon.bounds[3] - polygon.bounds[1]) / 200
    point = polylabel(polygon, tolerance=max(tolerance, 1e-6))
    return point, polygon.exterior.distance(point)


def mentions(text: str, names: list[str]) -> bool:
    """True when the text would name the answer (or an option): a word starts with the name, or vice versa."""
    flat = text.replace("\n", " ")
    return any(re.search(rf"(?<![^\W_]){re.escape(n)}", flat, re.IGNORECASE) for n in names)


class Renderer:
    def __init__(self) -> None:
        registry = read_json(REGISTRY_PATH)["countries"]
        self.registry = {c["id"]: c for c in registry}
        self.by_feature = {code: c for c in registry for code in c["features"]}
        self.overrides = read_json(OVERRIDES_PATH)["countries"]
        self.world, self.disputed = load_world()
        self.world.pop("ATA", None)
        self.lakes = [g for g, rank in zip(*self._columns("ne_10m_lakes", "scalerank")) if rank <= 4]
        self.seas = list(zip(*self._columns("ne_10m_geography_marine_polys", "name")))

    @staticmethod
    def _columns(layer: str, column: str):
        frame = read_layer(layer)
        return [g.buffer(0) for g in frame.geometry], list(frame[column])

    def render(self, iso2: str) -> tuple[bytes, dict]:
        country = self.registry[iso2]
        override = self.overrides.get(iso2, {})
        raw = unary_union([self.world[code] for code in country["features"]])
        anchor = max(polygons(raw), key=lambda p: p.area).representative_point()
        target = near_longitude(raw, anchor.x)
        focus = focus_parts(target, override)
        fx0, fy0, fx1, fy1 = MultiPolygon(focus).bounds
        lon0, lat0 = override.get("center", [(fx0 + fx1) / 2, (fy0 + fy1) / 2])
        forward = Transformer.from_crs(
            "EPSG:4326", f"+proj=laea +lat_0={lat0} +lon_0={lon0} +datum=WGS84 +units=m", always_xy=True
        )

        def project(shape):
            # make_valid: clipping and reprojection can leave slivers that later overlays reject.
            return make_valid(shapely.transform(shape, forward.transform, interleaved=False))

        focus_m = unary_union([project(p) for p in focus])
        bx0, by0, bx1, by1 = focus_m.bounds
        fill_w, fill_h = FILL_LARGE if max(bx1 - bx0, by1 - by0) > LARGE_M else FILL_SMALL
        width = max((bx1 - bx0) / fill_w, (by1 - by0) / fill_h * WIDTH / HEIGHT, override.get("min_width_km", 0) * 1000 or MIN_WIDTH_M)
        width = min(width, 17_000_000)
        if "width_km" in override:
            width = override["width_km"] * 1000
        dx, dy = override.get("shift_km", [0, 0])
        view = View((bx0 + bx1) / 2 + dx * 1000, (by0 + by1) / 2 + dy * 1000, width)

        # Clip in degrees before projecting, so that the far side of the globe never wraps into the view.
        reach = 0.75 * width / 111_000
        lon_reach = min(175.0, reach / max(0.2, math.cos(math.radians(min(75.0, abs(lat0) + reach / 3)))))
        window = box(lon0 - lon_reach, max(-89.0, lat0 - reach), lon0 + lon_reach, min(89.0, lat0 + reach))

        def local(shape):
            clipped = near_longitude(shape, lon0).intersection(window)
            return project(clipped) if not clipped.is_empty else clipped

        land = {code: local(shape) for code, shape in self.world.items()}
        land = {code: shape for code, shape in land.items() if not shape.is_empty}
        target_m = project(target.intersection(window))
        lakes = [s for s in (local(g) for g in self.lakes) if not s.is_empty]
        dashed = [s for s in (local(g) for g in self.disputed) if not s.is_empty]
        # One pass per border: overlapping dashed pieces fill each other's gaps and read as solid.
        joined = unary_union([line for shape in dashed for line in lines(shape)])
        dashed = lines(linemerge(joined) if joined.geom_type == "MultiLineString" else joined)

        figure = plt.figure(figsize=(WIDTH / DPI, HEIGHT / DPI), dpi=DPI, facecolor=WATER)
        ax = figure.add_axes((0, 0, 1, 1))

        interior = unary_union(list(land.values())).buffer(-2 / view.scale) if dashed else None
        inner_target = target_m.buffer(-2 / view.scale)

        def layers(axes, frame, edge: float) -> None:
            for shape in land.values():
                draw_shape(axes, shape.intersection(frame), facecolor=LAND, edgecolor=BORDER, linewidth=0.9, zorder=2)
            # Round joins: mitred ones grow long spikes on jagged coasts.
            draw_shape(axes, target_m.intersection(frame), facecolor=TARGET_FILL, edgecolor=TARGET_EDGE, linewidth=edge,
                       joinstyle="round", capstyle="round", zorder=3)
            for shape in lakes:
                draw_shape(axes, shape.intersection(frame), facecolor=WATER, edgecolor=BORDER, linewidth=0.4, zorder=4)
            # Where a dashed line runs along a solid border, clear the solid stroke so that it reads dashed.
            for shape in dashed:
                for piece in lines(shape.intersection(frame).intersection(interior)):
                    axes.plot(*piece.xy, color=TARGET_FILL if piece.within(inner_target) else LAND, linewidth=2.2, zorder=4.5)
            for shape in dashed:
                for line in lines(shape.intersection(frame)):
                    axes.plot(*line.xy, color=BORDER, linewidth=1.3, linestyle=(0, (3, 2)), zorder=5)

        focus_px = max(bx1 - bx0, by1 - by0) * view.scale
        area_px = focus_m.area * view.scale**2
        mode = override.get("marker") or ("inset" if focus_px < 45 else "ring" if area_px < 2500 else "inside")
        layers(ax, view.frame, {"inside": 1.8, "inset": 2.6, "ring": 3.2}[mode])
        view.limit(ax)

        occupied: list = []
        q_w = q_h = QUESTION_PX + 14
        inset_info = None

        def badge(axes, on_view, px: float, py: float) -> None:
            axes.add_patch(Circle(on_view.metres(px, py), (q_w / 2) / on_view.scale, facecolor="white", edgecolor=TARGET_EDGE, linewidth=2.5, zorder=7))
            x, y = on_view.metres(px, py)
            axes.text(x, y, "?", ha="center", va="center", color=QUESTION, fontsize=QUESTION_PX * 0.82 * 72 / DPI, fontweight="bold", fontfamily="DejaVu Sans", zorder=9)

        def leader(axes, on_view, a: tuple[float, float], b: tuple[float, float]) -> None:
            (x1, y1), (x2, y2) = on_view.metres(*a), on_view.metres(*b)
            axes.plot([x1, x2], [y1, y2], color=TARGET_EDGE, linewidth=2.5, zorder=6)

        largest = max(polygons(focus_m), key=lambda p: p.area)
        point, radius = pole(largest)
        anchor_px = view.px(point.x, point.y)
        fbox = box(*view.px(bx0, by0), *view.px(bx1, by1))

        def beside(shape_px, anchor: tuple[float, float]) -> tuple[float, float]:
            """The free spot for the badge closest to anchor that does not cover shape_px."""
            inside = box(8, 8, view.px_w - 8, view.px_h - 8)
            for distance in range(int(q_w / 2) + 24, 420, 12):
                for step in (2, 14, 6, 10, 0, 4, 12, 8, 1, 3, 5, 7, 9, 11, 13, 15):
                    angle = math.pi * step / 8
                    px, py = anchor[0] + distance * math.cos(angle), anchor[1] + distance * math.sin(angle)
                    spot = Point(px, py).buffer(q_w / 2 + 6)
                    if inside.contains(spot) and not spot.intersects(shape_px) and not any(spot.intersects(o) for o in occupied):
                        return px, py
            return q_w, view.px_h - q_w

        target_px = shapely.transform(make_valid(target_m.intersection(view.frame)), view.px, interleaved=False)

        if mode == "inside" and radius * view.scale >= 36:
            badge(ax, view, *anchor_px)
            occupied.append(rect(*anchor_px, q_w, q_h))
        elif mode == "inside":
            qx, qy = beside(target_px, anchor_px)
            leader(ax, view, (qx, qy), anchor_px)
            badge(ax, view, qx, qy)
            occupied.append(rect(qx, qy, q_w, q_h))
        elif mode == "ring":
            hull = unary_union([p.buffer(22 / view.scale) for p in polygons(focus_m)]).convex_hull
            if "rings" in override:
                clusters = unary_union([p.buffer(override["rings"] * 1000) for p in polygons(focus_m)])
                hulls = [p.convex_hull for p in polygons(clusters)]
            else:
                hulls = [hull]
            # An outline must not run across another country's land and seem to take it in.
            own = self.registry[iso2]["features"]
            foreign = unary_union([shape for code, shape in land.items() if code not in own]).buffer(4 / view.scale)
            hulls = [max(polygons(shape.difference(foreign)), key=lambda p: p.area, default=shape) for shape in hulls]
            for shape in hulls:
                ax.plot(*shape.exterior.xy, color=TARGET_EDGE, linewidth=2.5, linestyle=(0, (4, 2)), zorder=6)
            outlines = [shapely.transform(shape, view.px, interleaved=False) for shape in hulls]
            rings = unary_union(outlines)
            if len(outlines) > 1:
                # One badge between the outlines, with a leader to each, so they read as one country.
                anchor = rings.convex_hull.centroid
                anchor = (anchor.x, anchor.y)
            else:
                anchor = max(rings.exterior.coords, key=lambda c: c[0] + c[1])[:2]
            qx, qy = beside(rings, anchor)
            occupied.extend(outlines)
            for outline in outlines:
                edge = nearest_points(Point(qx, qy), outline.exterior)[1]
                leader(ax, view, (qx, qy), (edge.x, edge.y))
            badge(ax, view, qx, qy)
            occupied.append(rect(qx, qy, q_w, q_h))
        else:
            ring_px = max(focus_px / 2 + 8, 16)
            centre = view.px((bx0 + bx1) / 2, (by0 + by1) / 2)
            ax.add_patch(Circle(view.metres(*centre), ring_px / view.scale, fill=False, edgecolor=TARGET_EDGE, linewidth=3, zorder=6))
            occupied.append(rect(*centre, ring_px * 2, ring_px * 2))
            iw, ih = override.get("inset_px", [330, 250])
            corners = [(WIDTH - iw / 2 - 12, HEIGHT - ih / 2 - 12), (iw / 2 + 12, HEIGHT - ih / 2 - 12),
                       (WIDTH - iw / 2 - 12, ih / 2 + 12), (iw / 2 + 12, ih / 2 + 12)]
            if "inset_corner" in override:
                corners = [corners[override["inset_corner"]]]
            ix, iy = max(corners, key=lambda c: rect(*c, iw, ih).distance(Point(centre)))
            span = override.get("inset_km", 0) * 1000 or max(max(bx1 - bx0, (by1 - by0) * iw / ih) * 2.6, 6_000)
            zoom = View((bx0 + bx1) / 2, (by0 + by1) / 2, span, iw, ih)
            inset = figure.add_axes(((ix - iw / 2) / WIDTH, (iy - ih / 2) / HEIGHT, iw / WIDTH, ih / HEIGHT), zorder=10)
            inset.set_facecolor(WATER)
            inset.add_patch(FancyBboxPatch(zoom.metres(0, 0), span, span * ih / iw, boxstyle="square,pad=0", facecolor=WATER, edgecolor="none", zorder=0))
            layers(inset, zoom.frame, 2.6)
            zoom.limit(inset)
            inset.set_axis_on()
            inset.set_xticks([])
            inset.set_yticks([])
            for spine in inset.spines.values():
                spine.set_color(TARGET_EDGE)
                spine.set_linewidth(3)
            zbox = box(*zoom.px(bx0, by0), *zoom.px(bx1, by1))
            zpoint, zradius = pole(largest)
            if max(zbox.bounds[2] - zbox.bounds[0], zbox.bounds[3] - zbox.bounds[1]) < 12:
                # Too small to see even magnified: a dot marks the exact place.
                inset.add_patch(Circle((zpoint.x, zpoint.y), 16 / zoom.scale, facecolor=TARGET_FILL, edgecolor=TARGET_EDGE, linewidth=3, zorder=5))
            if zradius * zoom.scale >= q_w * 0.7:
                badge(inset, zoom, *zoom.px(zpoint.x, zpoint.y))
            else:
                zx0, zy0, zx1, zy1 = zbox.bounds
                qx = min(iw - q_w / 2 - 8, zx1 + 30 + q_w / 2)
                qy = min(ih - q_h / 2 - 8, zy1 + 20 + q_h / 2)
                leader(inset, zoom, (qx, qy), zoom.px(zpoint.x, zpoint.y))
                badge(inset, zoom, qx, qy)
            occupied.append(rect(ix, iy, iw + 12, ih + 12))
            near_x = min(max(centre[0], ix - iw / 2), ix + iw / 2)
            near_y = min(max(centre[1], iy - ih / 2), iy + ih / 2)
            angle = math.atan2(near_y - centre[1], near_x - centre[0])
            leader(ax, view, (centre[0] + ring_px * math.cos(angle), centre[1] + ring_px * math.sin(angle)), (near_x, near_y))
            inset_info = {"spanKm": round(span / 1000, 1)}

        occupied.append(target_px)

        hidden = set(override.get("labels_exclude", [])) | set(override.get("distractors", [])) | {iso2}
        banned = [country["name"], *country["aliases"]]
        for other in override.get("distractors", []):
            banned.extend([self.registry[other]["name"], *self.registry[other]["aliases"]])
        locator = []
        if "locator" in override:
            locator = self._locator(figure, view, override["locator"], lon0, lat0, forward, occupied, banned)
        covers: dict[str, list[float]] = {}
        labels = self._country_labels(ax, view, land, country, override, hidden, banned, occupied, target_m, covers)
        waters = self._water_labels(ax, view, local, land, override, banned, occupied, [country["name"], *country["aliases"]])

        buffer = io.BytesIO()
        figure.canvas.draw()
        pixels = np.asarray(figure.canvas.buffer_rgba())[:, :, :3]
        plt.close(figure)
        Image.fromarray(pixels).save(buffer, "WEBP", quality=82, method=6)
        # Where the marker points (lon, lat), so a test can check that it lies on the answer country.
        lon, lat = forward.transform(point.x, point.y, direction="INVERSE")
        pointer = [round((lon + 180) % 360 - 180, 4), round(lat, 4)]
        info = {"marker": mode, "widthKm": round(width / 1000), "pointer": pointer, "labels": labels, "labelCover": covers, "waterLabels": waters, "locatorLabels": locator}
        if inset_info:
            info["inset"] = inset_info
        return buffer.getvalue(), info

    def _country_labels(self, ax, view, land, country, override, hidden, banned, occupied, target_m, covers) -> list[str]:
        inner = box(view.x0 + 8 / view.scale, view.y0 + 8 / view.scale, view.x0 + (view.px_w - 8) / view.scale, view.y0 + (view.px_h - 8) / view.scale)
        candidates = []
        include = override.get("labels_include", [])
        for code, shape in land.items():
            other = self.by_feature.get(code)
            if not other or other["id"] in hidden:
                continue
            visible = polygons(shape.intersection(inner))
            if not visible:
                continue
            part = max(visible, key=lambda p: p.area)
            if part.area * view.scale**2 < 1200 and other["id"] not in include:
                continue
            priority = (other["id"] not in include, other["id"] not in country["borders"], -part.area)
            candidates.append((priority, other["id"], part))
        placed: list[str] = []
        limit = override.get("max_labels", LABEL_LIMIT)
        for _, other_id, part in sorted(candidates, key=lambda c: c[0]):
            if len(placed) >= limit:
                break
            text = SHORT_NAMES.get(other_id, self.registry[other_id]["name"])
            if mentions(text, banned):
                continue
            w, h = text_size(text, LABEL_PX)
            own = unary_union([land[c] for c in self.registry[other_id]["features"] if c in land])
            others = unary_union([s for code, s in land.items() if self.by_feature.get(code, {}).get("id") != other_id])
            found = None
            for px, py in self._label_spots(view, part, other_id in include):
                px = min(max(px, w / 2 + 10), view.px_w - w / 2 - 10)
                py = min(max(py, h / 2 + 8), view.px_h - h / 2 - 8)
                spot = rect(px, py, w + 12, h + 4)
                if any(spot.intersection(o).area > 0.01 * spot.area for o in occupied):
                    continue
                # The text itself must sit on its own country (or water), never mostly on a neighbour.
                text_box = box(*view.metres(px - w / 2, py - h / 2), *view.metres(px + w / 2, py + h / 2))
                own_share = text_box.intersection(own).area / text_box.area
                other_share = text_box.intersection(others).area / text_box.area
                if own_share >= MIN_OWN_SHARE and other_share <= MAX_OTHER_SHARE:
                    found = px, py, spot, own_share, other_share
                    break
            if not found:
                continue
            px, py, spot, own_share, other_share = found
            covers[other_id] = [round(own_share, 2), round(other_share, 2)]
            draw_text(ax, view, px, py, text, LABEL_PX, LABEL)
            occupied.append(spot)
            placed.append(other_id)
        return placed

    def _locator(self, figure, view, settings: dict, lon0, lat0, forward, occupied, banned) -> list[str]:
        """A wide inset that shows where a remote country lies, with the main view outlined."""
        iw, ih = 300, 210
        corners = [(WIDTH - iw / 2 - 10, HEIGHT - ih / 2 - 10), (iw / 2 + 10, HEIGHT - ih / 2 - 10),
                   (WIDTH - iw / 2 - 10, ih / 2 + 10), (iw / 2 + 10, ih / 2 + 10)]
        ix, iy = corners[settings.get("corner", 3)]
        wide = View(0, 0, settings["km"] * 1000, iw, ih)
        axes = figure.add_axes(((ix - iw / 2) / WIDTH, (iy - ih / 2) / HEIGHT, iw / WIDTH, ih / HEIGHT), zorder=10)
        axes.set_facecolor(WATER)
        # Clip in degrees first: a shape around the far side of the globe would project inside out.
        reach = 0.75 * settings["km"] / 111
        window = box(lon0 - reach, max(lat0 - min(reach, 70), -85), lon0 + reach, min(lat0 + min(reach, 70), 85))
        land = {}
        for code, shape in self.world.items():
            clipped = make_valid(near_longitude(shape, lon0)).intersection(window)
            if clipped.is_empty:
                continue
            projected = make_valid(shapely.transform(clipped, forward.transform, interleaved=False))
            land[code] = projected.intersection(wide.frame)
            draw_shape(axes, land[code], facecolor=LAND, edgecolor=BORDER, linewidth=0.6, zorder=2)
        x0, y0, x1, y1 = view.frame.bounds
        axes.plot([x0, x1, x1, x0, x0], [y0, y0, y1, y1, y0], color=TARGET_EDGE, linewidth=3, zorder=6)
        named = []
        for other_id in settings.get("labels", []):
            if mentions(self.registry[other_id]["name"], banned):
                raise SystemExit(f"locator label {other_id!r} names an answer option")
            shapes = polygons(land.get(self.registry[other_id]["features"][0]))
            if shapes:
                point, _ = pole(max(shapes, key=lambda p: p.area))
                name = self.registry[other_id]["name"]
                half = len(name) * 26 * 0.33 + 6  # approximate half width, to keep the text inside the inset
                px, py = wide.px(point.x, point.y)
                named.append(other_id)
                px, py = min(max(px, half), iw - half), min(max(py, 20), ih - 20)
                marked = box(*wide.px(x0, y0), *wide.px(x1, y1))
                if marked.intersects(rect(px, py, 2 * half, 30)):
                    py = marked.bounds[1] - 22 if marked.bounds[1] > 40 else marked.bounds[3] + 22
                draw_text(axes, wide, px, py, name, 26, LABEL)
        wide.limit(axes)
        axes.set_axis_on()
        axes.set_xticks([])
        axes.set_yticks([])
        for spine in axes.spines.values():
            spine.set_color(BORDER)
            spine.set_linewidth(2)
        occupied.append(rect(ix, iy, iw + 12, ih + 12))
        return named

    @staticmethod
    def _label_spots(view, part: Polygon, forced_in: bool):
        """Label positions inside a country: the widest point first, then a grid of fallbacks around it."""
        point, radius = pole(part)
        if radius * view.scale < LABEL_PX * 0.45 and not forced_in:
            return
        yield view.px(point.x, point.y)
        x0, y0, x1, y1 = part.bounds
        grid = [Point(x0 + (x1 - x0) * i / 8, y0 + (y1 - y0) * j / 8) for i in range(1, 8) for j in range(1, 8)]
        inside = [p for p in grid if part.contains(p) and part.exterior.distance(p) * view.scale >= LABEL_PX * 0.5]
        for p in sorted(inside, key=point.distance):
            yield view.px(p.x, p.y)

    def _water_labels(self, ax, view, local, land, override, banned, occupied, answer) -> list[str]:
        if "water" in override:
            placed = []
            for item in override["water"]:
                if mentions(item["text"], banned) or hints(item["text"], answer):
                    raise SystemExit(f"water label {item['text']!r} names an answer option")
                draw_text(ax, view, *item["at"], item["text"], WATER_PX, WATER_LABEL, "italic", halo=WATER)
                occupied.append(rect(*item["at"], *text_size(item["text"], WATER_PX, "italic")))
                placed.append(item["text"].replace("\n", " "))
            return placed
        solid = unary_union([s for s in land.values()]).intersection(view.frame)
        candidates = []
        for shape, name in self.seas:
            if not isinstance(name, str):
                continue
            visible = polygons(local(shape).intersection(view.frame).difference(solid))
            if not visible:
                continue
            part = max(visible, key=lambda p: p.area)
            if part.area * view.scale**2 < 24000:
                continue
            candidates.append((part.area, name.title().replace(" Of ", " of ").replace(" The ", " the "), part))
        placed: list[str] = []
        for _, name, part in sorted(candidates, key=lambda c: -c[0]):
            if len(placed) >= WATER_LIMIT:
                break
            name = re.sub(r"^(North|South) (Atlantic|Pacific) Ocean$", r"\2 Ocean", name)
            name = WATER_NAMES.get(name, name)
            if name in placed or name in override.get("water_exclude", []) or mentions(name, banned) or hints(name, answer):
                continue
            words = name.split(" ")
            text = name if len(name) <= 13 else " ".join(words[: len(words) // 2]) + "\n" + " ".join(words[len(words) // 2 :])
            w, h = text_size(text, WATER_PX, "italic")
            point, radius = pole(part)
            px, py = view.px(point.x, point.y)
            px = min(max(px, w / 2 + 10), view.px_w - w / 2 - 10)
            py = min(max(py, h / 2 + 8), view.px_h - h / 2 - 8)
            spot = rect(px, py, w + 12, h + 4)
            water_px = shapely.transform(part, view.px, interleaved=False)
            if water_px.intersection(spot).area < 0.8 * spot.area or any(spot.intersects(o) for o in occupied):
                continue
            draw_text(ax, view, px, py, text, WATER_PX, WATER_LABEL, "italic", halo=WATER)
            occupied.append(spot)
            placed.append(name)
        return placed


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--only", help="comma-separated ISO alpha-2 codes")
    group.add_argument("--pilot", action="store_true")
    group.add_argument("--all", action="store_true")
    parser.add_argument("--out", type=Path, default=ASSET_DIR)
    args = parser.parse_args()

    renderer = Renderer()
    if args.all:
        codes = list(renderer.registry)
    elif args.pilot:
        codes = read_json(OVERRIDES_PATH)["pilot"]
    else:
        codes = args.only.split(",")

    manifest = read_json(MANIFEST_PATH) if MANIFEST_PATH.is_file() else {"schema": 1, "entries": []}
    entries = {e["id"]: e for e in manifest["entries"]}
    args.out.mkdir(parents=True, exist_ok=True)
    for code in codes:
        data, info = renderer.render(code)
        country = renderer.registry[code]
        path = args.out / f"{country['asset']}.webp"
        path.write_bytes(data)
        entries[code] = {
            "id": code,
            "country": country["name"],
            "key": f"curated:country-maps/{country['asset']}",
            "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
            "override": code in renderer.overrides,
            **info,
        }
        print(f"{code} {country['name']}: {len(data) // 1024} KB {info['marker']} {info['widthKm']} km {info['labels']} {info['waterLabels']}")
    if args.out == ASSET_DIR:
        write_json(MANIFEST_PATH, {"schema": 1, "entries": [entries[k] for k in sorted(entries)]})


if __name__ == "__main__":
    main()
