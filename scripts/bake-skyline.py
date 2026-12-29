#!/usr/bin/env python3
"""Bake extra downtown Toronto buildings for the skyline stream.

Uses the same origin and projection as data/toronto/city.json.
Does not rewrite roads, circuits, or the existing city extract.
Map data copyright OpenStreetMap contributors, ODbL.
"""

from __future__ import annotations

import json
import math
import os
from pathlib import Path

import osmium

ROOT = Path(__file__).resolve().parents[1]
CITY_PATH = ROOT / "data" / "toronto" / "city.json"
OUT = ROOT / "data" / "toronto" / "skyline.json"
PBF = Path(os.environ.get("TORONTO_OSM_PBF", "/tmp/toronto-osm/Toronto.osm.pbf"))

ORIGIN_LAT = 43.6453
ORIGIN_LON = -79.3806
M_PER_DEG_LAT = 111_320.0
M_PER_DEG_LON = 111_320.0 * math.cos(math.radians(ORIGIN_LAT))

CORE = {"south": 43.6330, "north": 43.6572, "west": -79.4025, "east": -79.3640}
DETAIL = {"south": 43.6280, "north": 43.6785, "west": -79.4180, "east": -79.3480}
SURROUND = {"south": 43.5900, "north": 43.7300, "west": -79.5000, "east": -79.2800}

HERO_NAMES = {
    "CN Tower",
    "Rogers Centre",
    "Royal Ontario Museum",
    "Ontario Legislative Building",
    "Toronto City Hall",
    "Union Station",
    "Fairmont Royal York Hotel",
    "Scotiabank Arena",
    "First Canadian Place",
    "Scotia Plaza",
    "Commerce Court West",
    "TD Terrace",
    "Brookfield Place",
    "Aura",
    "Shangri-La",
    "The St. Regis",
    "L Tower",
    "Massey Tower",
    "EY Tower",
    "One Bloor West",
    "Prestige at Pinnacle One Yonge",
    "Ten York",
    "Casa III",
    "YC Condos",
}


def project(lat: float, lon: float) -> tuple[float, float]:
    x = (lon - ORIGIN_LON) * M_PER_DEG_LON
    z = (lat - ORIGIN_LAT) * M_PER_DEG_LAT
    return (round(x, 2), round(z, 2))


def in_box(lat: float, lon: float, box: dict[str, float], pad: float = 0.0) -> bool:
    return (
        box["south"] - pad <= lat <= box["north"] + pad
        and box["west"] - pad <= lon <= box["east"] + pad
    )


def parse_height(tags: dict[str, str]) -> float:
    raw = tags.get("height") or tags.get("building:height")
    if raw:
        text = raw.lower().replace("m", "").replace("metres", "").replace("meters", "").strip()
        try:
            value = float(text.split()[0])
            if 2.0 <= value <= 600.0:
                return round(value, 1)
        except ValueError:
            pass
    levels = tags.get("building:levels")
    if levels:
        try:
            return round(max(3.2, float(levels.split(";")[0]) * 3.3), 1)
        except ValueError:
            pass
    kind = tags.get("building", "yes")
    if kind in {"office", "commercial", "hotel"}:
        return 36.0
    if kind in {"apartments", "residential"}:
        return 18.0
    if kind in {"train_station", "stadium", "civic", "government"}:
        return 24.0
    if kind in {"house", "detached", "semidetached_house", "terrace", "garage"}:
        return 8.0
    if kind == "construction":
        return 48.0
    return 12.0


def simplify(points: list[tuple[float, float]], epsilon: float) -> list[tuple[float, float]]:
    if len(points) < 3:
        return points

    def dist(p, a, b):
        dx, dz = b[0] - a[0], b[1] - a[1]
        length = math.hypot(dx, dz) or 1.0
        return abs(dx * (a[1] - p[1]) - (a[0] - p[0]) * dz) / length

    stack = [(0, len(points) - 1)]
    keep = {0, len(points) - 1}
    while stack:
        start, end = stack.pop()
        worst = 0.0
        index = None
        for i in range(start + 1, end):
            d = dist(points[i], points[start], points[end])
            if d > worst:
                worst = d
                index = i
        if index is not None and worst > epsilon:
            keep.add(index)
            stack.append((start, index))
            stack.append((index, end))
    return [points[i] for i in sorted(keep)]


def flatten(points: list[tuple[float, float]]) -> list[float]:
    out: list[float] = []
    for x, z in points:
        out.extend((x, z))
    return out


def polygon_area(points: list[tuple[float, float]]) -> float:
    area = 0.0
    for i in range(len(points) - 1):
        area += points[i][0] * points[i + 1][1] - points[i + 1][0] * points[i][1]
    return area * 0.5


def ring_from_way(way: osmium.osm.Way) -> list[tuple[float, float]]:
    pts = []
    try:
        for node in way.nodes:
            if not node.location.valid():
                return []
            pts.append((node.location.lat, node.location.lon))
    except osmium.InvalidLocationError:
        return []
    return pts


def centroid(pts: list[tuple[float, float]]) -> tuple[float, float]:
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))


class BuildingHandler(osmium.SimpleHandler):
    def __init__(self, existing: set[int]):
        super().__init__()
        self.existing = existing
        self.detail: list[dict] = []
        self.surround: list[dict] = []
        self.heroes: list[dict] = []
        self.construction: list[dict] = []
        self.cranes: list[dict] = []
        self.seen: set[int] = set(existing)

    def node(self, node: osmium.osm.Node) -> None:
        tags = {tag.k: tag.v for tag in node.tags}
        if tags.get("man_made") != "crane":
            return
        if not node.location.valid():
            return
        lat, lon = node.location.lat, node.location.lon
        if not in_box(lat, lon, DETAIL, 0.01):
            return
        x, z = project(lat, lon)
        height = parse_height(tags) if tags.get("height") else 78.0
        self.cranes.append({"id": int(node.id), "x": x, "z": z, "height": height})

    def way(self, way: osmium.osm.Way) -> None:
        tags = {tag.k: tag.v for tag in way.tags}
        if tags.get("man_made") == "crane":
            ring = ring_from_way(way)
            if len(ring) >= 1:
                lat, lon = centroid(ring)
                if in_box(lat, lon, DETAIL, 0.01):
                    x, z = project(lat, lon)
                    self.cranes.append({"id": int(way.id), "x": x, "z": z, "height": 78.0})
            return
        if "building" not in tags:
            return
        ring = ring_from_way(way)
        if len(ring) < 4:
            return
        lat, lon = centroid(ring)
        wid = int(way.id)
        name = tags.get("name", "")
        height = parse_height(tags)
        kind = tags.get("building", "yes")
        x, z = project(lat, lon)

        if name in HERO_NAMES or height >= 90 or kind == "construction" or tags.get("construction"):
            if in_box(lat, lon, DETAIL, 0.01):
                self.heroes.append(
                    {
                        "id": wid,
                        "name": name or f"building-{wid}",
                        "kind": kind,
                        "lat": round(lat, 7),
                        "lon": round(lon, 7),
                        "x": x,
                        "z": z,
                        "height": height,
                    }
                )
        if kind == "construction" or tags.get("construction") == "yes" or name in {
            "One Bloor West",
            "Prestige at Pinnacle One Yonge",
        }:
            if in_box(lat, lon, DETAIL, 0.01):
                self.construction.append({"id": wid, "name": name, "x": x, "z": z, "height": max(36.0, height)})

        if wid in self.seen:
            return
        if in_box(lat, lon, CORE, 0.00025):
            return
        if in_box(lat, lon, DETAIL, 0.0008):
            if kind in {"garage", "shed", "roof", "hut", "carport"}:
                return
            local = [project(a, b) for a, b in ring]
            if local[0] == local[-1]:
                local = local[:-1]
            local = simplify(local, 0.85)
            if len(local) < 3:
                return
            local.append(local[0])
            if abs(polygon_area(local)) < 28:
                return
            item = {"id": wid, "kind": kind, "height": height, "pts": flatten(local), "lod": "detail"}
            if name:
                item["name"] = name
            self.detail.append(item)
            self.seen.add(wid)
            return
        if not in_box(lat, lon, SURROUND, 0.0):
            return
        if kind in {"garage", "shed", "roof", "hut", "carport"}:
            return
        if height < 12 and kind in {"house", "detached", "semidetached_house", "terrace", "yes"}:
            if wid % 14 != 0:
                return
        elif height < 10 and wid % 5 != 0:
            return
        span = 10.0 + min(28.0, height * 0.18)
        if kind in {"apartments", "office", "commercial", "hotel"}:
            span = 16.0 + min(36.0, height * 0.12)
        half = span * 0.5
        pts = [round(x - half, 1), round(z - half, 1), round(x + half, 1), round(z - half, 1), round(x + half, 1), round(z + half, 1), round(x - half, 1), round(z + half, 1), round(x - half, 1), round(z - half, 1)]
        self.surround.append({"id": wid, "kind": kind, "height": height, "pts": pts, "lod": "far"})
        self.seen.add(wid)


def main() -> None:
    if not PBF.exists():
        raise SystemExit(f"missing OSM extract {PBF}")
    city = json.loads(CITY_PATH.read_text())
    existing = {int(building["id"]) for building in city["buildings"]}
    handler = BuildingHandler(existing)
    handler.apply_file(str(PBF), locations=True)
    heroes = []
    seen_hero = set()
    for hero in sorted(handler.heroes, key=lambda item: (-item["height"], item["name"])):
        key = (hero["name"], round(hero["x"] / 8), round(hero["z"] / 8))
        if key in seen_hero:
            continue
        seen_hero.add(key)
        heroes.append(hero)
    skyline = {
        "source": {
            "name": "OpenStreetMap",
            "license": "ODbL",
            "attribution": "Map data (c) OpenStreetMap contributors",
            "bbox": DETAIL,
            "surround": SURROUND,
            "origin": {"lat": ORIGIN_LAT, "lon": ORIGIN_LON},
            "projection": "local equirectangular meters, +x east, +z north",
        },
        "buildings": handler.detail + handler.surround,
        "heroes": heroes,
        "construction": handler.construction,
        "cranes": handler.cranes,
    }
    OUT.write_text(json.dumps(skyline, separators=(",", ":")))
    print(f"wrote {OUT} ({OUT.stat().st_size} bytes)")
    print(
        f"detail {len(handler.detail)} surround {len(handler.surround)} "
        f"heroes {len(heroes)} sites {len(handler.construction)} cranes {len(handler.cranes)}"
    )
    for hero in heroes[:25]:
        print(f"  {hero['height']:6} {hero['name']} ({hero['x']}, {hero['z']})")


if __name__ == "__main__":
    main()
