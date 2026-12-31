#!/usr/bin/env python3
"""Bake rail, parks, cycleways, and waterfront OSM extracts for city dressing.

Uses the same local equirectangular projection as data/toronto/city.json.
Raw Overpass JSON is not committed. Runtime loads only the baked file.
Map data copyright OpenStreetMap contributors, ODbL.
"""

from __future__ import annotations

import json
import math
import os
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = Path(os.environ.get("TORONTO_DRESSING_OSM", "/tmp/toronto-dressing/osm.json"))
OUT = ROOT / "data" / "toronto" / "dressing.json"

ORIGIN_LAT = 43.6453
ORIGIN_LON = -79.3806
M_PER_DEG_LAT = 111_320.0
M_PER_DEG_LON = 111_320.0 * math.cos(math.radians(ORIGIN_LAT))

# Slightly larger than the playable core so rail yards, campus parks, and harbour piers are included.
BBOX = {"south": 43.626, "north": 43.670, "west": -79.412, "east": -79.352}

QUERY = """
[out:json][timeout:120];
(
  way["railway"~"^(rail|light_rail|subway|tram)$"](43.626,-79.412,43.670,-79.352);
  way["leisure"~"^(park|pitch|garden|playground|nature_reserve)$"](43.626,-79.412,43.670,-79.352);
  way["landuse"~"^(grass|recreation_ground|village_green|forest)$"](43.626,-79.412,43.670,-79.352);
  way["natural"~"^(wood|scrub|grassland)$"](43.626,-79.412,43.670,-79.352);
  way["man_made"~"^(pier|quay|breakwater)$"](43.626,-79.412,43.670,-79.352);
  way["leisure"="marina"](43.626,-79.412,43.670,-79.352);
  way["highway"="cycleway"](43.626,-79.412,43.670,-79.352);
  way["cycleway"](43.626,-79.412,43.670,-79.352);
  way["cycleway:left"](43.626,-79.412,43.670,-79.352);
  way["cycleway:right"](43.626,-79.412,43.670,-79.352);
  way["cycleway:both"](43.626,-79.412,43.670,-79.352);
  relation["leisure"="park"](43.626,-79.412,43.670,-79.352);
  relation["leisure"="marina"](43.626,-79.412,43.670,-79.352);
);
out geom;
"""


def project(lat: float, lon: float) -> tuple[float, float]:
    x = (lon - ORIGIN_LON) * M_PER_DEG_LON
    z = (lat - ORIGIN_LAT) * M_PER_DEG_LAT
    return (round(x, 2), round(z, 2))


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


def geom_points(geometry: list[dict]) -> list[tuple[float, float]]:
    return [project(pt["lat"], pt["lon"]) for pt in geometry]


def closed_ring(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
    if len(points) >= 2 and points[0] == points[-1]:
        return points
    if points:
        return points + [points[0]]
    return points


def area(points: list[tuple[float, float]]) -> float:
    ring = closed_ring(points)
    total = 0.0
    for i in range(len(ring) - 1):
        total += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
    return abs(total) * 0.5


def load_raw() -> dict:
    if RAW.exists():
        return json.loads(RAW.read_text())
    RAW.parent.mkdir(parents=True, exist_ok=True)
    data = urllib.parse.urlencode({"data": QUERY}).encode()
    req = urllib.request.Request(
        "https://overpass.kumi.systems/api/interpreter",
        data=data,
        headers={"User-Agent": "toronto-racer-dressing-bake/1.0"},
    )
    with urllib.request.urlopen(req, timeout=130) as resp:
        raw = resp.read()
    RAW.write_bytes(raw)
    return json.loads(raw)


def way_line(el: dict, epsilon: float, min_pts: int = 2) -> list[float] | None:
    geometry = el.get("geometry") or []
    if len(geometry) < min_pts:
        return None
    pts = simplify(geom_points(geometry), epsilon)
    if len(pts) < min_pts:
        return None
    return flatten(pts)


def way_poly(el: dict, epsilon: float, min_area: float) -> list[float] | None:
    geometry = el.get("geometry") or []
    if len(geometry) < 4:
        return None
    pts = geom_points(geometry)
    closed = len(pts) >= 2 and pts[0] == pts[-1]
    ring = pts[:-1] if closed else pts
    ring = simplify(ring, epsilon)
    pts = closed_ring(ring)
    if len(pts) < 4 or area(pts) < min_area:
        return None
    return flatten(pts)


def relation_outers(el: dict, epsilon: float, min_area: float) -> list[list[float]]:
    rings = []
    for member in el.get("members") or []:
        if member.get("role") != "outer":
            continue
        geometry = member.get("geometry") or []
        if len(geometry) < 4:
            continue
        raw_pts = geom_points(geometry)
        ring = raw_pts[:-1] if len(raw_pts) >= 2 and raw_pts[0] == raw_pts[-1] else raw_pts
        pts = closed_ring(simplify(ring, epsilon))
        if len(pts) >= 4 and area(pts) >= min_area:
            rings.append(flatten(pts))
    return rings


def cycleway_side(tags: dict) -> str:
    if tags.get("highway") == "cycleway":
        return "path"
    both = tags.get("cycleway:both") or tags.get("cycleway")
    if both in {"lane", "track", "opposite_lane", "share_busway"}:
        return "both"
    left = tags.get("cycleway:left")
    right = tags.get("cycleway:right")
    if left in {"lane", "track"} and right in {"lane", "track"}:
        return "both"
    if left in {"lane", "track"}:
        return "left"
    if right in {"lane", "track"}:
        return "right"
    if tags.get("cycleway:both") or tags.get("cycleway"):
        return "both"
    return "right"


def main() -> None:
    raw = load_raw()
    rail = []
    parks = []
    pitches = []
    woods = []
    piers = []
    marinas = []
    breakwaters = []
    cycleways = []
    bike_streets: dict[str, str] = {}

    for el in raw.get("elements", []):
        tags = el.get("tags") or {}
        if el.get("type") == "relation":
            if tags.get("leisure") == "park":
                for ring in relation_outers(el, 1.1, 80):
                    parks.append({"id": el["id"], "kind": "park", "name": tags.get("name", ""), "pts": ring})
            elif tags.get("leisure") == "marina":
                for ring in relation_outers(el, 1.0, 40):
                    marinas.append({"id": el["id"], "name": tags.get("name", ""), "pts": ring})
            continue
        if el.get("type") != "way":
            continue

        railway = tags.get("railway")
        if railway in {"rail", "light_rail", "subway", "tram"}:
            line = way_line(el, 0.8)
            if line:
                rail.append(
                    {
                        "id": el["id"],
                        "kind": railway,
                        "name": tags.get("name", ""),
                        "usage": tags.get("usage", ""),
                        "service": tags.get("service", ""),
                        "pts": line,
                    }
                )
            continue

        leisure = tags.get("leisure")
        landuse = tags.get("landuse")
        natural = tags.get("natural")
        if leisure in {"park", "garden", "playground", "nature_reserve"} or landuse in {
            "grass",
            "recreation_ground",
            "village_green",
        } or natural == "grassland":
            poly = way_poly(el, 1.0, 40)
            if poly:
                parks.append(
                    {
                        "id": el["id"],
                        "kind": leisure or landuse or natural or "park",
                        "name": tags.get("name", ""),
                        "pts": poly,
                    }
                )
            continue
        if leisure == "pitch":
            poly = way_poly(el, 0.8, 80)
            if poly:
                pitches.append({"id": el["id"], "sport": tags.get("sport", ""), "pts": poly})
            continue
        if natural in {"wood", "scrub"} or landuse == "forest":
            poly = way_poly(el, 1.2, 60)
            if poly:
                woods.append({"id": el["id"], "kind": natural or landuse, "pts": poly})
            continue

        man_made = tags.get("man_made")
        if man_made == "pier":
            line = way_line(el, 0.7)
            if line:
                piers.append({"id": el["id"], "name": tags.get("name", ""), "pts": line, "closed": line[:2] == line[-2:]})
            continue
        if man_made == "quay":
            line = way_line(el, 0.8)
            if line:
                piers.append({"id": el["id"], "name": tags.get("name", "") or "quay", "pts": line, "closed": False})
            continue
        if man_made == "breakwater":
            line = way_line(el, 1.0)
            if line:
                breakwaters.append({"id": el["id"], "pts": line})
            continue
        if leisure == "marina":
            poly = way_poly(el, 1.0, 40)
            if poly:
                marinas.append({"id": el["id"], "name": tags.get("name", ""), "pts": poly})
            continue

        if tags.get("highway") == "cycleway" or any(k.startswith("cycleway") for k in tags):
            line = way_line(el, 0.7)
            if not line:
                continue
            side = cycleway_side(tags)
            name = tags.get("name", "")
            cycleways.append({"id": el["id"], "name": name, "side": side, "pts": line})
            if name and tags.get("highway") != "cycleway":
                bike_streets[name] = side

    dressing = {
        "source": {
            "name": "OpenStreetMap",
            "license": "ODbL",
            "attribution": "Map data (c) OpenStreetMap contributors",
            "bbox": BBOX,
            "origin": {"lat": ORIGIN_LAT, "lon": ORIGIN_LON},
            "projection": "local equirectangular meters, +x east, +z north",
        },
        "rail": rail,
        "parks": parks,
        "pitches": pitches,
        "woods": woods,
        "piers": piers,
        "marinas": marinas,
        "breakwaters": breakwaters,
        "cycleways": cycleways,
        "bikeStreets": [{"name": name, "side": side} for name, side in sorted(bike_streets.items())],
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(dressing, separators=(",", ":")))
    print(f"wrote {OUT} ({OUT.stat().st_size} bytes)")
    print(
        "rail",
        len(rail),
        "parks",
        len(parks),
        "pitches",
        len(pitches),
        "woods",
        len(woods),
        "piers",
        len(piers),
        "marinas",
        len(marinas),
        "cycleways",
        len(cycleways),
        "bikeStreets",
        len(bike_streets),
    )


if __name__ == "__main__":
    main()
