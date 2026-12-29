#!/usr/bin/env python3
"""Bake downtown Toronto OSM extracts into compact game data.

The raw tiles are not committed. Runtime loads only the baked JSON.
Map data copyright OpenStreetMap contributors, ODbL.
"""

from __future__ import annotations

import json
import math
import os
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TILE_DIR = Path(os.environ.get("TORONTO_OSM_TILES", "/tmp/toronto-osm/tiles"))
OUT = ROOT / "data" / "toronto" / "city.json"

ORIGIN_LAT = 43.6453
ORIGIN_LON = -79.3806
M_PER_DEG_LAT = 111_320.0
M_PER_DEG_LON = 111_320.0 * math.cos(math.radians(ORIGIN_LAT))

# Playable core: waterfront, Financial District, City Hall, Old Town.
CORE = {"south": 43.6330, "north": 43.6572, "west": -79.4025, "east": -79.3640}

DRIVABLE = {
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
    "living_street",
    "motorway_link",
    "trunk_link",
    "primary_link",
    "secondary_link",
}

LANDMARKS = {
    "cn-tower": {"name": "CN Tower", "lat": 43.6425651, "lon": -79.38712, "height": 553.3},
    "rogers-centre": {"name": "Rogers Centre", "lat": 43.6416467, "lon": -79.3892348, "height": 86.0},
    "union-station": {"name": "Union Station", "lat": 43.6447164, "lon": -79.3803752, "height": 32.0},
    "city-hall": {"name": "Toronto City Hall", "lat": 43.6535702, "lon": -79.3839426, "height": 73.8},
    "nathan-phillips-square": {"name": "Nathan Phillips Square", "lat": 43.6526419, "lon": -79.3838514, "height": 1.0},
    "gooderham": {"name": "Gooderham Building", "lat": 43.6483708, "lon": -79.3743109, "height": 32.0},
}

CIRCUITS = [
    {
        "id": "financial-loop",
        "name": "Financial District Loop",
        "character": "Tight downtown streets between office towers.",
        "streets": ["Bay Street", "Front Street West", "York Street", "King Street West"],
    },
    {
        "id": "waterfront-loop",
        "name": "Waterfront Loop",
        "character": "Open harbour streets beside the lake, the CN Tower, and Rogers Centre.",
        "streets": ["Queens Quay West", "York Street", "Bremner Boulevard", "Lower Simcoe Street"],
    },
    {
        "id": "old-town-loop",
        "name": "Old Town Loop",
        "character": "Narrower east-end streets around the Gooderham Building.",
        "streets": ["Front Street East", "Jarvis Street", "King Street East", "Church Street"],
    },
]


def project(lat: float, lon: float) -> tuple[float, float]:
    x = (lon - ORIGIN_LON) * M_PER_DEG_LON
    z = (lat - ORIGIN_LAT) * M_PER_DEG_LAT
    return (round(x, 2), round(z, 2))


def in_core(lat: float, lon: float, pad: float = 0.0015) -> bool:
    return (
        CORE["south"] - pad <= lat <= CORE["north"] + pad
        and CORE["west"] - pad <= lon <= CORE["east"] + pad
    )


def load_osm() -> tuple[dict, dict, dict]:
    nodes: dict[int, tuple[float, float]] = {}
    ways: dict[int, tuple[dict, list[int]]] = {}
    rels: dict[int, tuple[dict, list]] = {}
    for path in sorted(TILE_DIR.glob("*.osm")):
        root = ET.parse(path).getroot()
        for node in root.findall("node"):
            nodes[int(node.attrib["id"])] = (float(node.attrib["lat"]), float(node.attrib["lon"]))
        for way in root.findall("way"):
            tags = {tag.attrib["k"]: tag.attrib["v"] for tag in way.findall("tag")}
            refs = [int(nd.attrib["ref"]) for nd in way.findall("nd")]
            ways[int(way.attrib["id"])] = (tags, refs)
        for rel in root.findall("relation"):
            tags = {tag.attrib["k"]: tag.attrib["v"] for tag in rel.findall("tag")}
            members = [(m.attrib["type"], int(m.attrib["ref"]), m.attrib.get("role", "")) for m in rel.findall("member")]
            rels[int(rel.attrib["id"])] = (tags, members)
    return nodes, ways, rels


def way_points(nodes: dict, refs: list[int]) -> list[tuple[float, float]]:
    pts = []
    for ref in refs:
        if ref not in nodes:
            return []
        pts.append(nodes[ref])
    return pts


def parse_height(tags: dict) -> float:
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
            return round(max(3.2, float(levels) * 3.3), 1)
        except ValueError:
            pass
    kind = tags.get("building", "yes")
    if kind in {"office", "commercial", "hotel"}:
        return 36.0
    if kind in {"apartments", "residential"}:
        return 18.0
    if kind in {"train_station", "stadium", "civic", "government"}:
        return 24.0
    return 12.0


def road_width(tags: dict) -> float:
    lanes = tags.get("lanes")
    if lanes:
        try:
            return round(max(7.0, min(22.0, float(lanes) * 3.15)), 2)
        except ValueError:
            pass
    kind = tags.get("highway", "")
    return {
        "motorway": 16.0,
        "trunk": 15.0,
        "primary": 14.0,
        "secondary": 12.5,
        "tertiary": 11.0,
        "unclassified": 10.0,
        "residential": 9.0,
        "living_street": 8.0,
        "motorway_link": 8.0,
        "trunk_link": 8.0,
        "primary_link": 8.5,
        "secondary_link": 8.0,
    }.get(kind, 10.0)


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


def stitch(segments: list[list[tuple[float, float]]], tol: float = 1.5) -> list[list[tuple[float, float]]]:
    unused = [seg[:] for seg in segments if len(seg) >= 2]
    chains: list[list[tuple[float, float]]] = []

    def close(a, b):
        return math.hypot(a[0] - b[0], a[1] - b[1]) <= tol

    while unused:
        chain = unused.pop()
        changed = True
        while changed:
            changed = False
            for i, seg in enumerate(unused):
                if close(chain[-1], seg[0]):
                    chain.extend(seg[1:])
                elif close(chain[-1], seg[-1]):
                    chain.extend(reversed(seg[:-1]))
                elif close(chain[0], seg[-1]):
                    chain = seg[:-1] + chain
                elif close(chain[0], seg[0]):
                    chain = list(reversed(seg[1:])) + chain
                else:
                    continue
                unused.pop(i)
                changed = True
                break
        chains.append(chain)
    chains.sort(key=len, reverse=True)
    return chains


def build_roads(nodes, ways, tram_names: set[str]) -> list[dict]:
    roads = []
    for wid, (tags, refs) in ways.items():
        kind = tags.get("highway")
        if kind not in DRIVABLE:
            continue
        pts = way_points(nodes, refs)
        if len(pts) < 2:
            continue
        if not any(in_core(lat, lon) for lat, lon in pts):
            continue
        local = simplify([project(lat, lon) for lat, lon in pts], 0.6)
        if len(local) < 2:
            continue
        name = tags.get("name", "")
        roads.append(
            {
                "id": wid,
                "name": name,
                "kind": kind,
                "width": road_width(tags),
                "oneway": tags.get("oneway") in {"yes", "1", "true"},
                "tram": tags.get("railway") == "tram" or name in tram_names,
                "pts": flatten(local),
            }
        )
    return roads


def build_buildings(nodes, ways) -> list[dict]:
    buildings = []
    for wid, (tags, refs) in ways.items():
        if "building" not in tags:
            continue
        pts = way_points(nodes, refs)
        if len(pts) < 4:
            continue
        if not any(in_core(lat, lon, 0.0004) for lat, lon in pts):
            continue
        local = [project(lat, lon) for lat, lon in pts]
        if local[0] == local[-1]:
            local = local[:-1]
        local = simplify(local, 0.45)
        if len(local) < 3:
            continue
        local.append(local[0])
        if abs(polygon_area(local)) < 28:
            continue
        buildings.append(
            {
                "id": wid,
                "kind": tags.get("building", "yes"),
                "height": parse_height(tags),
                "pts": flatten(local),
            }
        )
    return buildings


def build_water(nodes, ways, lake_ids: set[int]) -> dict:
    shoreline_segs = []
    for wid in lake_ids:
        if wid not in ways:
            continue
        pts = way_points(nodes, ways[wid][1])
        local = [project(lat, lon) for lat, lon in pts if in_core(lat, lon, 0.004)]
        if len(local) >= 2:
            shoreline_segs.append(local)
    chains = stitch(shoreline_segs, 2.5)
    shoreline = chains[0] if chains else []
    if shoreline and shoreline[0][0] > shoreline[-1][0]:
        shoreline = list(reversed(shoreline))
    slips = []
    for wid, (tags, refs) in ways.items():
        if tags.get("water") != "basin":
            continue
        pts = way_points(nodes, refs)
        local = [project(lat, lon) for lat, lon in pts]
        if len(local) >= 4:
            slips.append(flatten(local))
    return {"shoreline": flatten(simplify(shoreline, 1.2)), "slips": slips}


class RoadGraph:
    def __init__(self, roads: list[dict]):
        self.roads = roads
        self.nodes: dict[tuple[int, int], list[tuple[int, float]]] = defaultdict(list)
        self.points: dict[tuple[int, int], tuple[float, float]] = {}
        for road in roads:
            pts = list(zip(road["pts"][0::2], road["pts"][1::2]))
            for i, pt in enumerate(pts):
                key = (round(pt[0] * 2), round(pt[1] * 2))
                self.points[key] = pt
                if i == 0:
                    continue
                prev = pts[i - 1]
                prev_key = (round(prev[0] * 2), round(prev[1] * 2))
                dist = math.hypot(pt[0] - prev[0], pt[1] - prev[1])
                self.nodes[prev_key].append((key, dist, road["name"]))
                self.nodes[key].append((prev_key, dist, road["name"]))

    def nearest(self, x: float, z: float, name: str | None = None) -> tuple[int, int] | None:
        best = None
        best_d = 1e9
        for key, pt in self.points.items():
            if name:
                if not any(edge[2] == name for edge in self.nodes.get(key, [])):
                    continue
            d = math.hypot(pt[0] - x, pt[1] - z)
            if d < best_d:
                best_d = d
                best = key
        return best

    def path(self, start, goal, street: str | None) -> list[tuple[float, float]]:
        import heapq

        queue = [(0.0, start)]
        prev = {start: None}
        cost = {start: 0.0}
        while queue:
            current_cost, node = heapq.heappop(queue)
            if node == goal:
                break
            for nxt, dist, name in self.nodes.get(node, []):
                penalty = 0.0 if street is None or name == street or name == "" else 40.0
                new_cost = current_cost + dist + penalty
                if new_cost < cost.get(nxt, 1e18):
                    cost[nxt] = new_cost
                    prev[nxt] = node
                    heapq.heappush(queue, (new_cost, nxt))
        if goal not in prev:
            return []
        keys = []
        cur = goal
        while cur is not None:
            keys.append(cur)
            cur = prev[cur]
        keys.reverse()
        return [self.points[k] for k in keys]


def street_points(roads: list[dict], name: str) -> list[tuple[float, float]]:
    pts = []
    for road in roads:
        if road["name"] == name:
            pts.extend(zip(road["pts"][0::2], road["pts"][1::2]))
    return pts


def nearest_pair(a: list[tuple[float, float]], b: list[tuple[float, float]]) -> tuple[tuple[float, float], float]:
    best = None
    best_d = 1e9
    for p in a:
        for q in b:
            d = math.hypot(p[0] - q[0], p[1] - q[1])
            if d < best_d:
                best_d = d
                best = ((p[0] + q[0]) * 0.5, (p[1] + q[1]) * 0.5)
    if best is None:
        raise RuntimeError("no street points")
    return best, best_d


def resample(points: list[tuple[float, float]], step: float) -> list[tuple[float, float]]:
    if len(points) < 2:
        return points
    out = [points[0]]
    carry = 0.0
    for i in range(1, len(points)):
        ax, az = points[i - 1]
        bx, bz = points[i]
        seg = math.hypot(bx - ax, bz - az)
        if seg < 1e-6:
            continue
        dist = step - carry
        while dist <= seg:
            t = dist / seg
            out.append((ax + (bx - ax) * t, az + (bz - az) * t))
            dist += step
        carry = seg - (dist - step)
    if math.hypot(out[-1][0] - points[-1][0], out[-1][1] - points[-1][1]) > 0.4:
        out.append(points[-1])
    return out


def build_circuit(graph: RoadGraph, roads: list[dict], spec: dict) -> dict:
    streets = spec["streets"]
    corners = []
    gaps = []
    for i, street in enumerate(streets):
        nxt = streets[(i + 1) % len(streets)]
        corner, gap = nearest_pair(street_points(roads, street), street_points(roads, nxt))
        corners.append(corner)
        gaps.append(gap)
    line: list[tuple[float, float]] = []
    for i, street in enumerate(streets):
        start = graph.nearest(*corners[i - 1], street)
        goal = graph.nearest(*corners[i], street)
        if start is None or goal is None:
            raise RuntimeError(f"{spec['id']} missing graph nodes for {street}")
        segment = graph.path(start, goal, street)
        if len(segment) < 2:
            segment = graph.path(start, goal, None)
        if len(segment) < 2:
            raise RuntimeError(f"{spec['id']} could not route {street}")
        if line and segment[0] == line[-1]:
            segment = segment[1:]
        line.extend(segment)
    if math.hypot(line[0][0] - line[-1][0], line[0][1] - line[-1][1]) > 1.0:
        line.append(line[0])
    else:
        line[-1] = line[0]
    sampled = resample(line, 4.0)
    if sampled[0] != sampled[-1]:
        sampled.append(sampled[0])
    width = 11.0
    checkpoints = []
    for i in range(0, len(sampled) - 1, 12):
        x, z = sampled[i]
        nx, nz = sampled[min(i + 1, len(sampled) - 1)]
        heading = math.atan2(nx - x, nz - z)
        checkpoints.append({"x": round(x, 2), "z": round(z, 2), "heading": round(heading, 4), "index": i})
    length = 0.0
    for i in range(1, len(sampled)):
        length += math.hypot(sampled[i][0] - sampled[i - 1][0], sampled[i][1] - sampled[i - 1][1])
    return {
        "id": spec["id"],
        "name": spec["name"],
        "character": spec["character"],
        "streets": streets,
        "cornerGaps": [round(g, 2) for g in gaps],
        "width": width,
        "length": round(length, 1),
        "line": flatten([(round(x, 2), round(z, 2)) for x, z in sampled]),
        "checkpoints": checkpoints,
        "start": {"x": round(sampled[0][0], 2), "z": round(sampled[0][1], 2), "heading": checkpoints[0]["heading"]},
    }


def build_signs(roads: list[dict]) -> list[dict]:
    named = [road for road in roads if road["name"]]
    signs = []
    seen = set()
    for i, road in enumerate(named):
        pts = list(zip(road["pts"][0::2], road["pts"][1::2]))
        for other in named[i + 1 :]:
            if other["name"] == road["name"]:
                continue
            opts = list(zip(other["pts"][0::2], other["pts"][1::2]))
            corner, gap = nearest_pair(pts, opts)
            if gap > 16:
                continue
            key = (road["name"], other["name"], round(corner[0] / 8), round(corner[1] / 8))
            rev = (other["name"], road["name"], key[2], key[3])
            if key in seen or rev in seen:
                continue
            seen.add(key)
            signs.append(
                {
                    "x": round(corner[0] + 6.5, 2),
                    "z": round(corner[1] + 6.5, 2),
                    "a": road["name"],
                    "b": other["name"],
                }
            )
    return signs[:180]


def main() -> None:
    if not TILE_DIR.exists():
        raise SystemExit(f"missing OSM tiles in {TILE_DIR}")
    nodes, ways, _rels = load_osm()
    lake_ids = set()
    ids_path = Path("/tmp/toronto-osm/lake-ids.json")
    if ids_path.exists():
        lake_ids = {int(el["id"]) for el in json.loads(ids_path.read_text())["elements"]}
    tram_names = set()
    for tags, refs in ways.values():
        if tags.get("railway") == "tram" and tags.get("name"):
            tram_names.add(tags["name"])
        if tags.get("railway") == "tram":
            pts = way_points(nodes, refs)
            # Mark nearby named streets later by geometry if the tram way itself is unnamed.
            if pts and not tags.get("name"):
                tram_names.add("")
    roads = build_roads(nodes, ways, {name for name in tram_names if name})
    # Streetcar streets in this core, from OSM tram ways that share a street name or sit on these corridors.
    tram_streets = {
        "Queen Street West",
        "Queen Street East",
        "King Street West",
        "King Street East",
        "Spadina Avenue",
        "Bathurst Street",
        "Dundas Street West",
        "Dundas Street East",
        "College Street",
        "Cherry Street",
    }
    for road in roads:
        if road["name"] in tram_streets:
            road["tram"] = True
    buildings = build_buildings(nodes, ways)
    water = build_water(nodes, ways, lake_ids)
    graph = RoadGraph(roads)
    circuits = [build_circuit(graph, roads, spec) for spec in CIRCUITS]
    landmarks = []
    for lid, info in LANDMARKS.items():
        x, z = project(info["lat"], info["lon"])
        landmarks.append({"id": lid, "name": info["name"], "lat": info["lat"], "lon": info["lon"], "x": x, "z": z, "height": info["height"]})
    gardiner = []
    for road in roads:
        if road["name"] == "Gardiner Expressway" or road["kind"] == "motorway":
            gardiner.append(road["pts"])
    spawn_road = next(road for road in roads if road["name"] == "Front Street West")
    spawn_pts = list(zip(spawn_road["pts"][0::2], spawn_road["pts"][1::2]))
    spawn = spawn_pts[len(spawn_pts) // 2]
    city = {
        "source": {
            "name": "OpenStreetMap",
            "license": "ODbL",
            "attribution": "Map data (c) OpenStreetMap contributors",
            "bbox": CORE,
            "origin": {"lat": ORIGIN_LAT, "lon": ORIGIN_LON},
            "projection": "local equirectangular meters, +x east, +z north",
        },
        "spawn": {"x": spawn[0], "z": spawn[1], "yaw": 1.5708},
        "roads": roads,
        "buildings": buildings,
        "water": water,
        "landmarks": landmarks,
        "gardiner": gardiner,
        "circuits": circuits,
        "signs": build_signs(roads),
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(city, separators=(",", ":")))
    print(f"wrote {OUT} ({OUT.stat().st_size} bytes)")
    print(f"roads {len(roads)} buildings {len(buildings)} signs {len(city['signs'])} shoreline {len(water['shoreline']) // 2}")
    for circuit in circuits:
        print(circuit["id"], "length", circuit["length"], "gaps", circuit["cornerGaps"], "points", len(circuit["line"]) // 2)


if __name__ == "__main__":
    main()
