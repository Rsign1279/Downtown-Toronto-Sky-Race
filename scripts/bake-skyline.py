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
DETAIL = {"south": 43.6220, "north": 43.6920, "west": -79.4320, "east": -79.3380}
SURROUND = {"south": 43.5900, "north": 43.7300, "west": -79.5000, "east": -79.2800}

LOW_KINDS = {
    "house",
    "detached",
    "semidetached_house",
    "terrace",
    "garage",
    "garages",
    "shed",
    "hut",
    "carport",
    "roof",
    "service",
    "parking",
    "church",
    "cathedral",
    "chapel",
    "outbuilding",
}
HOUSE_KINDS = {"house", "detached", "semidetached_house", "terrace"}
SKIP_KINDS = {"garage", "shed", "roof", "hut", "carport"}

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


def tagged_height(tags: dict[str, str]) -> float | None:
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
    return None


def default_city_height(height: float, kind: str) -> bool:
    if abs(height - 12.0) < 0.05:
        return True
    if kind in {"apartments", "residential"} and abs(height - 18.0) < 0.05:
        return True
    if kind in {"office", "commercial", "hotel"} and abs(height - 36.0) < 0.05:
        return True
    if kind in {"train_station", "stadium", "civic", "government"} and abs(height - 24.0) < 0.05:
        return True
    return False


def estimate_height(kind: str, area: float, x: float, z: float, bid: int) -> float:
    if kind in HOUSE_KINDS or kind in {"garage", "garages", "shed", "hut", "carport", "outbuilding"}:
        return 8.0
    if kind in {"church", "cathedral", "chapel", "roof", "service", "parking"}:
        return 12.0 if kind != "roof" else 4.0
    if kind == "construction":
        return 48.0
    harbour = -1200.0 <= x <= 1200.0 and -1000.0 <= z <= -350.0
    financial = abs(x) < 820.0 and -260.0 < z < 820.0
    yonge_bloor = math.hypot(x + 410.0, z - 2850.0) < 700.0
    downtown = abs(x) < 1700.0 and -1000.0 < z < 2200.0
    jitter = bid % 7
    if financial and area >= 180.0:
        height = 78.0 + min(108.0, area / 16.0) + jitter * 5.4
        return round(min(198.0, height), 1)
    if harbour and area >= 160.0:
        height = 72.0 + min(96.0, area / 18.0) + jitter * 4.8
        return round(min(178.0, height), 1)
    if yonge_bloor:
        if area >= 620.0 or kind in {"apartments", "office", "hotel"}:
            height = 82.0 + min(86.0, area / 20.0) + jitter * 4.2
            return round(min(186.0, height), 1)
        if area >= 240.0:
            height = 34.0 + min(38.0, area / 16.0) + jitter * 2.4
            return round(min(88.0, height), 1)
        return round(16.0 + min(14.0, area / 28.0), 1)
    if downtown and area >= 180.0:
        height = 32.0 + min(72.0, area / 24.0) + jitter * 3.1
        if kind in {"apartments", "office", "hotel", "commercial"}:
            height += 10.0
        return round(min(136.0, height), 1)
    dist = math.hypot(x, z)
    if dist < 3400.0:
        height = 22.0 + min(24.0, area / 36.0) + (bid % 5) * 1.4
        cap = 48.0
    elif dist < 5600.0:
        fade = (dist - 3400.0) / 2200.0
        height = 18.0 - 3.0 * fade + min(16.0, area / 48.0) + (bid % 5) * 0.9
        cap = 34.0 - 6.0 * fade
    else:
        fade = min(1.0, (dist - 5600.0) / 2800.0)
        height = 15.0 - 2.0 * fade + min(10.0, area / 64.0)
        cap = 24.0 - 4.0 * fade
    if kind in {"apartments", "office", "hotel", "commercial"}:
        height += 6.0 if dist < 3400.0 else 3.0
    if kind in {"industrial", "warehouse", "retail"}:
        height = min(height, 18.0)
    if kind in {"university", "school", "civic", "hospital"}:
        height = min(max(height, 16.0), 28.0)
    return round(min(cap, max(12.0, height)), 1)


def parse_height(tags: dict[str, str], area: float = 240.0, x: float = 0.0, z: float = 0.0, bid: int = 0) -> float:
    tagged = tagged_height(tags)
    if tagged is not None:
        return tagged
    kind = tags.get("building", tags.get("building:part", "yes"))
    return estimate_height(kind, area, x, z, bid)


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


def local_ring(ring: list[tuple[float, float]], epsilon: float) -> list[tuple[float, float]]:
    local = [project(a, b) for a, b in ring]
    if local and local[0] == local[-1]:
        local = local[:-1]
    local = simplify(local, epsilon)
    if len(local) < 3:
        return []
    local.append(local[0])
    return local


def footprint_box(local: list[tuple[float, float]], min_span: float) -> list[float]:
    xs = [p[0] for p in local]
    zs = [p[1] for p in local]
    min_x, max_x = min(xs), max(xs)
    min_z, max_z = min(zs), max(zs)
    cx = (min_x + max_x) * 0.5
    cz = (min_z + max_z) * 0.5
    half_x = max(min_span, max_x - min_x) * 0.5
    half_z = max(min_span, max_z - min_z) * 0.5
    return [
        round(cx - half_x, 1),
        round(cz - half_z, 1),
        round(cx + half_x, 1),
        round(cz - half_z, 1),
        round(cx + half_x, 1),
        round(cz + half_z, 1),
        round(cx - half_x, 1),
        round(cz + half_z, 1),
        round(cx - half_x, 1),
        round(cz - half_z, 1),
    ]


class BuildingHandler(osmium.SimpleHandler):
    def __init__(self, existing: set[int], city_heights: dict[int, float], city_kinds: dict[int, str]):
        super().__init__()
        self.existing = existing
        self.city_heights = city_heights
        self.city_kinds = city_kinds
        self.detail: list[dict] = []
        self.surround: list[dict] = []
        self.heroes: list[dict] = []
        self.construction: list[dict] = []
        self.cranes: list[dict] = []
        self.parts: list[dict] = []
        self.height_overrides: dict[str, float] = {}
        self.relation_buildings: list[dict] = []
        self.seen: set[int] = set(existing)
        self.footprint_keys: set[tuple[int, int]] = set()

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
        height = tagged_height(tags) or 78.0
        self.cranes.append({"id": int(node.id), "x": x, "z": z, "height": height})

    def maybe_override(self, wid: int, tags: dict[str, str], kind: str) -> None:
        tagged = tagged_height(tags)
        if tagged is None or wid not in self.existing:
            return
        stored = self.city_heights.get(wid, 12.0)
        stored_kind = self.city_kinds.get(wid, kind)
        if default_city_height(stored, stored_kind) or abs(stored - tagged) > 0.4:
            self.height_overrides[str(wid)] = tagged

    def ingest_building(
        self,
        wid: int,
        tags: dict[str, str],
        ring: list[tuple[float, float]],
        lat: float,
        lon: float,
    ) -> None:
        name = tags.get("name", "")
        kind = tags.get("building", "yes")
        local_preview = [project(a, b) for a, b in ring]
        area = abs(polygon_area(local_preview if local_preview[0] == local_preview[-1] else local_preview + [local_preview[0]]))
        x, z = project(lat, lon)
        height = parse_height(tags, area, x, z, wid)
        self.footprint_keys.add((round(x / 12), round(z / 12)))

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
            self.maybe_override(wid, tags, kind)
            return
        if in_box(lat, lon, CORE, 0.00025) or in_box(lat, lon, DETAIL, 0.0008):
            if kind in SKIP_KINDS:
                return
            epsilon = 0.7 if in_box(lat, lon, CORE, 0.00025) else 0.9
            local = local_ring(ring, epsilon)
            if len(local) < 4:
                return
            if abs(polygon_area(local)) < (24 if in_box(lat, lon, CORE, 0.00025) else 28):
                return
            item = {"id": wid, "kind": kind, "height": height, "pts": flatten(local), "lod": "detail"}
            if name:
                item["name"] = name
            self.detail.append(item)
            self.seen.add(wid)
            return
        if not in_box(lat, lon, SURROUND, 0.0):
            return
        if kind in SKIP_KINDS:
            return
        dist = math.hypot(x, z)
        if kind in HOUSE_KINDS or kind == "outbuilding":
            if dist < 3600.0:
                if wid % 2 != 0:
                    return
            elif dist < 6200.0:
                if wid % 4 != 0:
                    return
            elif wid % 7 != 0:
                return
        elif height < 10.0 and wid % 3 != 0:
            return
        local = [project(a, b) for a, b in ring]
        if len(local) < 3:
            return
        min_span = 26.0 if dist < 3600.0 else 20.0 if dist < 6200.0 else 16.0
        if kind in {"apartments", "office", "commercial", "hotel"}:
            min_span += 6.0
        pts = footprint_box(local, min_span)
        self.surround.append({"id": wid, "kind": kind, "height": height, "pts": pts, "lod": "far"})
        self.seen.add(wid)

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
        is_part = "building:part" in tags
        if "building" not in tags and not is_part:
            return
        ring = ring_from_way(way)
        if len(ring) < 4:
            return
        lat, lon = centroid(ring)
        wid = int(way.id)
        name = tags.get("name", "")
        kind = tags.get("building", "yes")
        local_preview = [project(a, b) for a, b in ring]
        closed = local_preview if local_preview and local_preview[0] == local_preview[-1] else local_preview + [local_preview[0]]
        area = abs(polygon_area(closed)) if len(closed) >= 4 else 240.0
        x, z = project(lat, lon)
        height = parse_height(tags, area, x, z, wid)

        if is_part:
            if wid in self.existing or wid in self.seen:
                self.maybe_override(wid, tags, kind)
                return
            if not in_box(lat, lon, DETAIL, 0.002):
                return
            local = local_ring(ring, 0.7)
            if len(local) < 4:
                return
            if abs(polygon_area(local)) < 18:
                return
            min_height = 0.0
            if tags.get("min_height"):
                try:
                    min_height = float(str(tags["min_height"]).lower().replace("m", "").split()[0])
                except ValueError:
                    min_height = 0.0
            elif tags.get("building:min_level"):
                try:
                    min_height = float(str(tags["building:min_level"]).split(";")[0]) * 3.3
                except ValueError:
                    min_height = 0.0
            item = {
                "id": wid,
                "kind": tags.get("building:part", "yes"),
                "height": height,
                "minHeight": round(min_height, 1),
                "pts": flatten(local),
                "lod": "detail",
            }
            if name:
                item["name"] = name
            self.parts.append(item)
            self.seen.add(wid)
            return

        self.ingest_building(wid, tags, ring, lat, lon)

    def area(self, area: osmium.osm.Area) -> None:
        if area.from_way():
            return
        tags = {tag.k: tag.v for tag in area.tags}
        if "building" not in tags and "building:part" not in tags:
            return
        rings = []
        try:
            for ring in area.outer_rings():
                pts = []
                for node in ring:
                    pts.append((node.lat, node.lon))
                if len(pts) >= 4:
                    rings.append(pts)
        except Exception:
            return
        if not rings:
            return
        rings.sort(key=lambda pts: abs(polygon_area([project(a, b) for a, b in pts])), reverse=True)
        ring = rings[0]
        lat, lon = centroid(ring)
        self.relation_buildings.append(
            {
                "id": int(area.orig_id()),
                "tags": tags,
                "ring": ring,
                "lat": lat,
                "lon": lon,
                "part": "building:part" in tags and "building" not in tags,
            }
        )


def apply_relation_buildings(handler: BuildingHandler) -> None:
    for item in handler.relation_buildings:
        wid = item["id"]
        if wid in handler.seen:
            continue
        x, z = project(item["lat"], item["lon"])
        if (round(x / 12), round(z / 12)) in handler.footprint_keys:
            continue
        tags = item["tags"]
        if item["part"]:
            if not in_box(item["lat"], item["lon"], DETAIL, 0.002):
                continue
            local = local_ring(item["ring"], 0.7)
            if len(local) < 4 or abs(polygon_area(local)) < 18:
                continue
            x, z = project(item["lat"], item["lon"])
            height = parse_height(tags, abs(polygon_area(local)), x, z, wid)
            part = {
                "id": wid,
                "kind": tags.get("building:part", "yes"),
                "height": height,
                "minHeight": 0.0,
                "pts": flatten(local),
                "lod": "detail",
            }
            if tags.get("name"):
                part["name"] = tags["name"]
            handler.parts.append(part)
            handler.seen.add(wid)
            continue
        handler.ingest_building(wid, tags, item["ring"], item["lat"], item["lon"])


def recover_city_defaults(handler: BuildingHandler, city: dict) -> None:
    for building in city["buildings"]:
        bid = int(building["id"])
        key = str(bid)
        if key in handler.height_overrides:
            continue
        kind = str(building.get("kind", "yes"))
        stored = float(building["height"])
        if not default_city_height(stored, kind):
            continue
        pts = building["pts"]
        local = [(pts[i], pts[i + 1]) for i in range(0, len(pts), 2)]
        if len(local) < 3:
            continue
        area = abs(polygon_area(local if local[0] == local[-1] else local + [local[0]]))
        n = len(local) - 1 if local[0] == local[-1] else len(local)
        x = sum(p[0] for p in local[:n]) / max(1, n)
        z = sum(p[1] for p in local[:n]) / max(1, n)
        estimated = estimate_height(kind, area, x, z, bid)
        if estimated > stored + 0.4:
            handler.height_overrides[key] = estimated


def main() -> None:
    if not PBF.exists():
        raise SystemExit(f"missing OSM extract {PBF}")
    city = json.loads(CITY_PATH.read_text())
    existing = {int(building["id"]) for building in city["buildings"]}
    city_heights = {int(building["id"]): float(building["height"]) for building in city["buildings"]}
    city_kinds = {int(building["id"]): str(building.get("kind", "yes")) for building in city["buildings"]}
    handler = BuildingHandler(existing, city_heights, city_kinds)
    handler.apply_file(str(PBF), locations=True)
    for building in city["buildings"]:
        pts = building["pts"]
        local = [(pts[i], pts[i + 1]) for i in range(0, len(pts), 2)]
        if len(local) < 3:
            continue
        n = len(local) - 1 if local[0] == local[-1] else len(local)
        x = sum(p[0] for p in local[:n]) / max(1, n)
        z = sum(p[1] for p in local[:n]) / max(1, n)
        handler.footprint_keys.add((round(x / 12), round(z / 12)))
    apply_relation_buildings(handler)
    recover_city_defaults(handler, city)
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
        "parts": handler.parts,
        "heightOverrides": handler.height_overrides,
        "heroes": heroes,
        "construction": handler.construction,
        "cranes": handler.cranes,
    }
    OUT.write_text(json.dumps(skyline, separators=(",", ":")))
    print(f"wrote {OUT} ({OUT.stat().st_size} bytes)")
    print(
        f"detail {len(handler.detail)} parts {len(handler.parts)} surround {len(handler.surround)} "
        f"heightOverrides {len(handler.height_overrides)} "
        f"heroes {len(heroes)} sites {len(handler.construction)} cranes {len(handler.cranes)}"
    )
    for hero in heroes[:25]:
        print(f"  {hero['height']:6} {hero['name']} ({hero['x']}, {hero['z']})")


if __name__ == "__main__":
    main()
