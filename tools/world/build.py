"""Offline OpenStreetMap-to-KL binary world builder (city.bin + KLW1 blocks.bin)."""

from __future__ import annotations

import gzip
import heapq
import json
import math
import re
import struct
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

from shapely.geometry import LineString, MultiPolygon, Polygon, box
from shapely.ops import unary_union
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))

from config import (  # noqa: E402
    BOUNDS_GEO,
    BOUNDS_M,
    BRIDGE_DECK_HEIGHT_M,
    BRIDGE_RAMP_LEN_M,
    CAMERAS_GEO,
    CHUNK_SIZE,
    DISTRICT_BOXES,
    HUBS_GEO,
    LANDMARKS_GEO,
    MONORAIL_FALLBACK_GEO,
    MONORAIL_HEIGHT_M,
    ORIGIN,
    ROUTES_GEO,
    to_x,
    to_z,
)

CACHE_PATH = ROOT / ".cache" / "osm" / "kl_raw.json"
OUT_DIR = ROOT / "public" / "world"
KLW1_MAGIC = 0x31574C4B  # Little-endian ASCII 'KLW1'.

DRIVABLE_CLASSES = {
    "motorway",
    "motorway_link",
    "trunk",
    "trunk_link",
    "primary",
    "primary_link",
    "secondary",
    "secondary_link",
    "tertiary",
    "tertiary_link",
    "unclassified",
    "residential",
    "living_street",
    "service",
}

MAJOR_ROAD_CLASSES = {
    "motorway",
    "motorway_link",
    "trunk",
    "trunk_link",
    "primary",
    "primary_link",
    "secondary",
    "secondary_link",
    "tertiary",
}

CLASS_DEFAULT_SPEED = {
    "motorway": 80,
    "motorway_link": 60,
    "trunk": 80,
    "trunk_link": 50,
    "primary": 60,
    "primary_link": 50,
    "secondary": 60,
    "secondary_link": 40,
    "tertiary": 50,
    "tertiary_link": 40,
    "unclassified": 40,
    "residential": 40,
    "living_street": 30,
    "service": 30,
}

CLASS_DEFAULT_LANES = {
    "motorway": 3,
    "motorway_link": 2,
    "trunk": 3,
    "trunk_link": 1,
    "primary": 2,
    "primary_link": 1,
    "secondary": 2,
    "secondary_link": 1,
    "tertiary": 2,
    "tertiary_link": 1,
    "unclassified": 1,
    "residential": 1,
    "living_street": 1,
    "service": 1,
}

CLASS_LANE_WIDTH = {
    "motorway": 3.5,
    "motorway_link": 3.4,
    "trunk": 3.5,
    "trunk_link": 3.3,
    "primary": 3.35,
    "primary_link": 3.2,
    "secondary": 3.25,
    "secondary_link": 3.1,
    "tertiary": 3.15,
    "tertiary_link": 3.0,
    "unclassified": 3.0,
    "residential": 2.9,
    "living_street": 2.8,
    "service": 2.7,
}

NUM_RE = re.compile(r"-?\d+(?:\.\d+)?")
TRUTHY = {"yes", "true", "1", "viaduct"}


def _r1(val: float) -> float:
    """Round finite coordinate/dimension to 0.1 m for compact binary output."""
    if not math.isfinite(val):
        return 0.0
    rounded = round(float(val), 1)
    return 0.0 if rounded == -0.0 else rounded


def _clamp(v: float, lo: float, hi: float) -> float:
    return lo if v < lo else hi if v > hi else v


def _safe_float(raw: Any) -> float | None:
    if raw is None:
        return None
    text = str(raw).strip().lower()
    if not text or text in {"nan", "inf", "+inf", "-inf", "none"}:
        return None
    match = NUM_RE.search(text)
    if not match:
        return None
    try:
        val = float(match.group(0))
    except ValueError:
        return None
    return val if math.isfinite(val) else None


def parse_layer(tags: dict[str, Any]) -> float:
    val = _safe_float(tags.get("layer"))
    if val is None:
        return 0.0
    return _clamp(val, -5.0, 5.0)


def is_tunnel_or_indoor(tags: dict[str, Any]) -> bool:
    """Strip underground tunnels, negative-layer ways, and indoor corridors."""
    tunnel = str(tags.get("tunnel", "")).strip().lower()
    # Preserve non-negative-layer building_passage ways (covered arches and station canopies).
    if tunnel in {"yes", "true", "1", "culvert", "avalanche_protector"}:
        return True
    indoor = str(tags.get("indoor", "")).strip().lower()
    if indoor in {"yes", "true", "1"}:
        return True
    if parse_layer(tags) < 0.0:
        return True
    return False


def is_elevated_way(tags: dict[str, Any]) -> bool:
    bridge = str(tags.get("bridge", "")).strip().lower()
    man_made = str(tags.get("man_made", "")).strip().lower()
    return bridge in TRUTHY or man_made == "bridge" or parse_layer(tags) >= 1.0


def parse_maxspeed(raw: Any, cls: str) -> int:
    """Parse messy OSM maxspeed values cleanly into integer km/h in [30, 90]."""
    default = CLASS_DEFAULT_SPEED.get(cls, 50)
    if raw is None:
        return int(_clamp(default, 30, 90))
    text = str(raw).strip().lower()
    if not text:
        return int(_clamp(default, 30, 90))

    parsed_speeds: list[float] = []
    for part in text.split(";"):
        part = part.strip()
        if not part:
            continue
        val = _safe_float(part)
        if val is None or val <= 0:
            continue
        if "mph" in part:
            val *= 1.60934
        elif "knots" in part:
            val *= 1.852
        parsed_speeds.append(val)

    if not parsed_speeds:
        return int(_clamp(default, 30, 90))
    # Use the first valid segment speed (for example "60;80" -> 60).
    return int(round(_clamp(parsed_speeds[0], 30.0, 90.0)))


def parse_oneway(tags: dict[str, Any], cls: str) -> bool:
    raw = str(tags.get("oneway", "")).strip().lower()
    if raw in {"yes", "true", "1", "-1"}:
        return True
    if raw in {"no", "false", "0"}:
        return False
    junction = str(tags.get("junction", "")).strip().lower()
    if junction in {"roundabout", "circular"}:
        return True
    return cls in {"motorway", "motorway_link", "trunk_link"}


def parse_lanes(tags: dict[str, Any], cls: str, oneway: bool) -> tuple[int, int, float]:
    """Return (lanesF, lanesB, total_width_m) with finite positive bounds."""
    default_dir = CLASS_DEFAULT_LANES.get(cls, 1)
    lane_w = CLASS_LANE_WIDTH.get(cls, 3.1)

    def _pos_int(raw: Any) -> int | None:
        val = _safe_float(raw)
        if val is None or val < 1.0:
            return None
        return int(min(6, max(1, round(val))))

    lf = _pos_int(tags.get("lanes:forward"))
    lb = _pos_int(tags.get("lanes:backward"))
    total_raw = _pos_int(tags.get("lanes"))

    if oneway:
        lanes_f = lf or total_raw or default_dir
        lanes_b = 0
    else:
        if lf is not None and lb is not None:
            lanes_f, lanes_b = lf, lb
        elif total_raw is not None:
            if total_raw == 1:
                lanes_f, lanes_b = 1, 1
            else:
                lanes_f = (total_raw + 1) // 2
                lanes_b = max(1, total_raw - lanes_f)
        else:
            lanes_f, lanes_b = default_dir, default_dir

    raw_width = _safe_float(tags.get("width"))
    if raw_width is not None and 2.5 <= raw_width <= 40.0:
        width = raw_width
    else:
        width = (lanes_f + lanes_b) * lane_w

    min_w = 3.5 if oneway else 5.2
    width = _clamp(width, min_w, 32.0)
    return lanes_f, lanes_b, _r1(width)


def classify_district(lat: float, lon: float) -> str:
    """Assign a KL DistrictId matching src/core/types.ts."""
    for name, min_lat, max_lat, min_lon, max_lon in DISTRICT_BOXES:
        if min_lat <= lat <= max_lat and min_lon <= lon <= max_lon:
            return name
    return "city"


def _det_hash(val: int) -> float:
    """Deterministic [0, 1) pseudo-random float from integer ID."""
    x = ((val ^ 0x9E3779B9) * 0x85EBCA6B) & 0xFFFFFFFF
    x ^= x >> 13
    x = (x * 0xC2B2AE35) & 0xFFFFFFFF
    x ^= x >> 16
    return x / 4294967296.0


def parse_building_height(tags: dict[str, Any], district: str, osm_id: int = 0) -> float:
    """Parse OSM height/levels tags with deterministic district fallback (>= 4.0 m)."""
    raw_h = tags.get("height")
    if raw_h is not None:
        text = str(raw_h).strip().lower()
        val = _safe_float(text)
        if val is not None and val > 0:
            if "ft" in text or "feet" in text or "'" in text:
                val *= 0.3048
            return _r1(_clamp(val, 4.0, 460.0))

    raw_levels = tags.get("building:levels")
    if raw_levels is not None:
        # Take first part if semicolon-delimited (for example "3;4").
        first = str(raw_levels).split(";")[0]
        levels = _safe_float(first)
        if levels is not None and levels > 0:
            return _r1(_clamp(levels * 3.5 + 1.0, 4.0, 460.0))

    # Deterministic fallback height ranges by KL district.
    r = _det_hash(osm_id)
    if district == "kampung_baru":
        h = 6.0 + r * 4.5
    elif district == "jalan_alor":
        h = 9.0 + r * 7.0
    elif district == "heritage":
        h = 9.0 + r * 8.0
    elif district == "bukit_bintang":
        h = 18.0 + r * 36.0
    elif district in {"klcc", "trx"}:
        h = 30.0 + r * 85.0
    else:
        h = 12.0 + r * 30.0
    return _r1(max(4.0, h))


def classify_building_style(tags: dict[str, Any], district: str, h: float) -> str:
    """Map OSM building tags and district to a procedural facade style."""
    btag = str(tags.get("building", "yes")).strip().lower()
    amenity = str(tags.get("amenity", "")).strip().lower()
    if district == "jalan_alor":
        return "jalan_alor"
    if district == "kampung_baru" and h <= 14.0:
        return "kampung"
    if district == "bukit_bintang" and (btag in {"retail", "commercial", "mall"} or h >= 22.0):
        return "bukit_bintang_mall"
    if district == "heritage" and h <= 20.0:
        if amenity in {"place_of_worship", "townhall", "courthouse", "library"} or btag in {
            "civic",
            "public",
            "government",
            "mosque",
            "temple",
            "church",
        }:
            return "civic"
        return "shophouse"
    if btag in {"apartments", "residential", "house", "detached", "terrace", "dormitory"}:
        return "residential"
    if btag in {"civic", "public", "government", "hospital", "school", "university", "mosque"}:
        return "civic"
    if h >= 42.0 or district in {"klcc", "trx"}:
        return "glass_tower"
    return "commercial"


def _dist_point_to_bounds_edge(x: float, z: float) -> float:
    return min(
        abs(x - BOUNDS_M["minX"]),
        abs(BOUNDS_M["maxX"] - x),
        abs(z - BOUNDS_M["minZ"]),
        abs(BOUNDS_M["maxZ"] - z),
    )


def _edge_target_deck_h(layer: float) -> float:
    if layer <= 1.0:
        return BRIDGE_DECK_HEIGHT_M
    return _clamp(BRIDGE_DECK_HEIGHT_M + (layer - 1.0) * 4.5, BRIDGE_DECK_HEIGHT_M, 14.0)


def _smoothstep(t: float) -> float:
    t = _clamp(t, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _compute_elevations(
    node_coords: dict[int, tuple[float, float]],
    node_layer_targets: dict[int, float],
    adj_elevated: dict[int, list[tuple[int, float]]],
    ground_nodes: set[int],
    elevated_nodes: set[int],
) -> dict[int, float]:
    """Compute smooth Dijkstra ramp heights from ground-pinned nodes onto elevated viaducts."""
    heights: dict[int, float] = {nid: 0.0 for nid in node_coords}
    if not elevated_nodes:
        return heights

    pinned: set[int] = set(ground_nodes)
    # Interior degree-1 elevated endpoints also ramp to ground (supports standalone bridge ways),
    # while map-boundary clipped viaduct ends stay elevated.
    for nid in elevated_nodes:
        if nid in pinned:
            continue
        x, z = node_coords[nid]
        deg_elev = len(adj_elevated.get(nid, []))
        if deg_elev <= 1 and _dist_point_to_bounds_edge(x, z) > 25.0:
            pinned.add(nid)

    # Dijkstra distance along elevated edges from all pinned ground nodes.
    dist: dict[int, float] = {}
    heap: list[tuple[float, int]] = []
    for nid in pinned:
        if nid in adj_elevated:
            dist[nid] = 0.0
            heapq.heappush(heap, (0.0, nid))

    while heap:
        d, u = heapq.heappop(heap)
        if d > dist.get(u, math.inf):
            continue
        for v, w in adj_elevated.get(u, []):
            nd = d + w
            if nd < dist.get(v, math.inf):
                dist[v] = nd
                heapq.heappush(heap, (nd, v))

    for nid in elevated_nodes:
        if nid in pinned:
            heights[nid] = 0.0
            continue
        target_h = node_layer_targets.get(nid, BRIDGE_DECK_HEIGHT_M)
        if nid not in dist:
            heights[nid] = _r1(target_h)
        else:
            s = _smoothstep(dist[nid] / BRIDGE_RAMP_LEN_M)
            heights[nid] = _r1(target_h * s)

    # Relax sharp layer transitions (for example layer=1 meeting layer=3) so ramps stay rideable.
    max_grade = 0.22
    for _ in range(40):
        changed = False
        for u in elevated_nodes:
            if u in pinned:
                continue
            yu = heights[u]
            for v, w in adj_elevated.get(u, []):
                if w <= 0.1:
                    continue
                yv = heights[v]
                allowed = max_grade * w
                if yu - yv > allowed:
                    # Pull the higher node down toward the neighbor without lifting ground nodes.
                    heights[u] = yv + allowed
                    yu = heights[u]
                    changed = True
                elif yv - yu > allowed and v not in pinned:
                    heights[v] = yu + allowed
                    changed = True
        if not changed:
            break

    for nid in elevated_nodes:
        heights[nid] = _r1(0.0 if nid in pinned else heights[nid])

    return heights


def _resample_elevated_polyline(
    pts: list[tuple[float, float, float]], max_seg_m: float = 12.0
) -> list[list[float]]:
    """Subdivide steep or long elevated spans so ramp slopes stay smooth and continuous."""
    if len(pts) < 2:
        return [[_r1(p[0]), _r1(p[1]), _r1(p[2])] for p in pts]
    out: list[list[float]] = []
    for i in range(len(pts) - 1):
        x1, y1, z1 = pts[i]
        x2, y2, z2 = pts[i + 1]
        seg_len = math.hypot(x2 - x1, z2 - z1)
        steps = max(1, int(math.ceil(seg_len / max_seg_m))) if abs(y2 - y1) > 0.25 else 1
        for k in range(steps):
            t = k / steps
            out.append([_r1(x1 + (x2 - x1) * t), _r1(y1 + (y2 - y1) * t), _r1(z1 + (z2 - z1) * t)])
    lx, ly, lz = pts[-1]
    out.append([_r1(lx), _r1(ly), _r1(lz)])
    return out


def _simplify_pts_3d(pts: list[list[float]], tol: float = 0.35) -> list[list[float]]:
    """Simplify planar shape while keeping endpoints and vertical height changes."""
    if len(pts) <= 2:
        return pts
    kept = [pts[0]]
    for i in range(1, len(pts) - 1):
        px, py, pz = kept[-1]
        cx, cy, cz = pts[i]
        nx, ny, nz = pts[i + 1]
        if abs(cy - py) > 0.15 or abs(ny - cy) > 0.15:
            kept.append(pts[i])
            continue
        dx, dz = nx - px, nz - pz
        seg = math.hypot(dx, dz)
        if seg < 0.01:
            continue
        cross = abs((cx - px) * dz - (cz - pz) * dx) / seg
        if cross >= tol:
            kept.append(pts[i])
    kept.append(pts[-1])
    return kept


def _clean_ring(coords: list[tuple[float, float]]) -> list[tuple[float, float]] | None:
    if len(coords) < 3:
        return None
    if coords[0] != coords[-1]:
        coords = [*coords, coords[0]]
    if len(coords) < 4:
        return None
    return coords


def _stitch_rings(way_refs: list[list[int]], osm_nodes: dict[int, tuple[float, float]]) -> list[Polygon]:
    """Stitch unordered OSM relation member ways into closed Shapely Polygons."""
    segments: list[list[int]] = [list(w) for w in way_refs if len(w) >= 2]
    used = [False] * len(segments)
    polys: list[Polygon] = []

    for i in range(len(segments)):
        if used[i]:
            continue
        used[i] = True
        ring = list(segments[i])
        changed = True
        while ring[0] != ring[-1] and changed:
            changed = False
            for j in range(len(segments)):
                if used[j]:
                    continue
                seg = segments[j]
                if seg[0] == ring[-1]:
                    ring.extend(seg[1:])
                    used[j] = True
                    changed = True
                    break
                if seg[-1] == ring[-1]:
                    ring.extend(reversed(seg[:-1]))
                    used[j] = True
                    changed = True
                    break
                if seg[-1] == ring[0]:
                    ring = seg[:-1] + ring
                    used[j] = True
                    changed = True
                    break
                if seg[0] == ring[0]:
                    ring = list(reversed(seg[1:])) + ring
                    used[j] = True
                    changed = True
                    break
        if len(ring) >= 4 and ring[0] == ring[-1]:
            pts = [osm_nodes[nid] for nid in ring if nid in osm_nodes]
            if len(pts) >= 4:
                poly = Polygon(pts)
                if not poly.is_valid:
                    poly = poly.buffer(0)
                for p in _iter_polygons(poly):
                    if p.area >= 4.0:
                        polys.append(p)
    return polys


def _iter_polygons(geom: Any) -> list[Polygon]:
    if geom is None or geom.is_empty:
        return []
    if isinstance(geom, Polygon):
        return [geom]
    if isinstance(geom, MultiPolygon):
        return [g for g in geom.geoms if isinstance(g, Polygon) and not g.is_empty]
    if hasattr(geom, "geoms"):
        out: list[Polygon] = []
        for g in geom.geoms:
            out.extend(_iter_polygons(g))
        return out
    return []


def _poly_to_coords(poly: Polygon, simplify_tol: float = 0.25) -> list[list[float]] | None:
    if poly.is_empty or poly.area < 4.0:
        return None
    if simplify_tol > 0:
        simplified = poly.simplify(simplify_tol, preserve_topology=True)
        parts = _iter_polygons(simplified)
        if not parts:
            return None
        poly = max(parts, key=lambda p: p.area)
    coords = list(poly.exterior.coords)
    # Remove duplicate closing point because Poly2D rings are implicit closed loops.
    if len(coords) >= 2 and coords[0] == coords[-1]:
        coords = coords[:-1]
    rounded: list[list[float]] = []
    for x, z in coords:
        rx, rz = _r1(x), _r1(z)
        if not rounded or (rx != rounded[-1][0] or rz != rounded[-1][1]):
            rounded.append([rx, rz])
    if len(rounded) >= 2 and rounded[0] == rounded[-1]:
        rounded.pop()
    if len(rounded) < 3:
        return None
    return rounded


def _is_monorail_underground(tags: dict[str, Any]) -> bool:
    """Keep elevated monorail station canopies tagged building_passage, skip real tunnels."""
    tunnel = str(tags.get("tunnel", "")).strip().lower()
    if tunnel in {"yes", "true", "1", "culvert"}:
        return True
    return parse_layer(tags) < 0.0


def _extract_monorail(
    raw_ways: list[dict[str, Any]], osm_nodes: dict[int, tuple[float, float]]
) -> list[list[float]]:
    """Build single continuous elevated KL Monorail spline, falling back to curated alignment."""
    mono_ways = [
        w
        for w in raw_ways
        if w.get("tags", {}).get("railway") == "monorail" and not _is_monorail_underground(w.get("tags", {}))
    ]
    chains: list[list[int]] = []
    used = set()
    by_end: dict[int, list[int]] = defaultdict(list)
    for idx, w in enumerate(mono_ways):
        nds = [nid for nid in w.get("nodes", []) if nid in osm_nodes]
        if len(nds) >= 2:
            by_end[nds[0]].append(idx)
            by_end[nds[-1]].append(idx)

    for idx, w in enumerate(mono_ways):
        if idx in used:
            continue
        nds = [nid for nid in w.get("nodes", []) if nid in osm_nodes]
        if len(nds) < 2:
            continue
        used.add(idx)
        chain = list(nds)
        for extend_end in (True, False):
            while True:
                tip = chain[-1] if extend_end else chain[0]
                nxt_idx = next((j for j in by_end.get(tip, []) if j not in used), None)
                if nxt_idx is None:
                    break
                nxt = [nid for nid in mono_ways[nxt_idx].get("nodes", []) if nid in osm_nodes]
                if not nxt:
                    used.add(nxt_idx)
                    continue
                if extend_end:
                    if nxt[0] == tip:
                        chain.extend(nxt[1:])
                    else:
                        chain.extend(reversed(nxt[:-1]))
                else:
                    if nxt[-1] == tip:
                        chain = nxt[:-1] + chain
                    else:
                        chain = list(reversed(nxt[1:])) + chain
                used.add(nxt_idx)
        chains.append(chain)

    best_pts: list[tuple[float, float]] = []
    best_len = 0.0
    world_box = box(BOUNDS_M["minX"] - 40, BOUNDS_M["minZ"] - 40, BOUNDS_M["maxX"] + 40, BOUNDS_M["maxZ"] + 40)
    for chain in chains:
        pts = [osm_nodes[nid] for nid in chain]
        line = LineString(pts).intersection(world_box)
        if line.is_empty:
            continue
        if hasattr(line, "geoms"):
            candidates = [g for g in line.geoms if isinstance(g, LineString)]
            if not candidates:
                continue
            line = max(candidates, key=lambda g: g.length)
        if isinstance(line, LineString) and line.length > best_len:
            best_len = line.length
            best_pts = list(line.coords)

    if best_len < 800.0:
        best_pts = [(to_x(lon), to_z(lat)) for lat, lon in MONORAIL_FALLBACK_GEO]

    line = LineString(best_pts).simplify(0.8, preserve_topology=False)
    # Resample smoothly ~25 m apart for consistent viaduct pier placement.
    total = line.length
    n_samples = max(2, int(math.ceil(total / 25.0)))
    sampled: list[list[float]] = []
    for i in range(n_samples + 1):
        p = line.interpolate((i / n_samples) * total)
        sampled.append([_r1(p.x), _r1(MONORAIL_HEIGHT_M), _r1(p.y)])
    return sampled


def _chunk_key(cx: int, cz: int) -> str:
    return f"{cx}_{cz}"


def _chunk_of(x: float, z: float) -> tuple[int, int]:
    return math.floor(x / CHUNK_SIZE), math.floor(z / CHUNK_SIZE)


def _new_chunk(cx: int, cz: int) -> dict[str, Any]:
    return {
        "key": _chunk_key(cx, cz),
        "cx": cx,
        "cz": cz,
        "roads": [],
        "sidewalks": [],
        "buildings": [],
        "parks": [],
        "water": [],
        "props": [],
    }


def _intersect_chunks_for_bbox(min_x: float, min_z: float, max_x: float, max_z: float) -> list[tuple[int, int]]:
    cx0, cz0 = _chunk_of(min_x, min_z)
    cx1, cz1 = _chunk_of(max_x, max_z)
    out = []
    for cx in range(cx0, cx1 + 1):
        for cz in range(cz0, cz1 + 1):
            out.append((cx, cz))
    return out


def _nearest_edge_snap(
    x: float,
    z: float,
    edges: list[dict[str, Any]],
    max_dist: float = 500.0,
    name_hint: str | None = None,
    elevated: bool | None = None,
    allowed_classes: set[str] | None = None,
) -> tuple[dict[str, Any] | None, float, float, float, float]:
    """Find nearest matching road edge point (x, y, z) and heading angle for cameras."""

    def _search(require_name: bool) -> tuple[dict[str, Any] | None, float, float, float, float]:
        best_d = max_dist
        best_edge = None
        best_x, best_y, best_z = x, 0.0, z
        best_h = 0.0
        hint = name_hint.strip().lower() if name_hint else ""
        for edge in edges:
            if allowed_classes is not None and edge["cls"] not in allowed_classes:
                continue
            if elevated is not None and bool(edge.get("elevated")) != elevated:
                continue
            if require_name and hint and hint not in edge.get("name", "").lower():
                continue
            pts = edge["pts"]
            for i in range(len(pts) - 1):
                x1, y1, z1 = pts[i]
                x2, y2, z2 = pts[i + 1]
                dx, dz = x2 - x1, z2 - z1
                len2 = dx * dx + dz * dz
                if len2 < 1e-4:
                    continue
                t = _clamp(((x - x1) * dx + (z - z1) * dz) / len2, 0.0, 1.0)
                px = x1 + dx * t
                py = y1 + (y2 - y1) * t
                pz = z1 + dz * t
                d = math.hypot(x - px, z - pz)
                if d < best_d:
                    best_d = d
                    best_edge = edge
                    best_x, best_y, best_z = px, py, pz
                    best_h = math.atan2(dx, dz)
        return best_edge, best_x, best_y, best_z, best_h

    if name_hint:
        hit = _search(require_name=True)
        if hit[0] is not None:
            return hit
    return _search(require_name=False)


def build_world_data(raw: dict[str, Any]) -> tuple[dict[str, Any], dict[str, dict[str, Any]]]:
    """Compile parsed Overpass JSON into (city_dict, chunks_by_key)."""
    elements = raw.get("elements", [])
    osm_nodes_ll: dict[int, tuple[float, float]] = {}
    osm_nodes_xy: dict[int, tuple[float, float]] = {}
    signal_node_ids: set[int] = set()
    raw_ways: list[dict[str, Any]] = []
    raw_rels: list[dict[str, Any]] = []
    ways_by_id: dict[int, dict[str, Any]] = {}

    for el in elements:
        etype = el.get("type")
        eid = el.get("id")
        if etype == "node" and isinstance(eid, int):
            lat = el.get("lat")
            lon = el.get("lon")
            if isinstance(lat, (int, float)) and isinstance(lon, (int, float)):
                if math.isfinite(lat) and math.isfinite(lon):
                    osm_nodes_ll[eid] = (float(lat), float(lon))
                    osm_nodes_xy[eid] = (to_x(float(lon)), to_z(float(lat)))
                    if el.get("tags", {}).get("highway") == "traffic_signals":
                        signal_node_ids.add(eid)
        elif etype == "way" and isinstance(eid, int):
            raw_ways.append(el)
            ways_by_id[eid] = el
        elif etype == "relation" and isinstance(eid, int):
            raw_rels.append(el)

    # 1. Extract drivable, non-tunnel road ways inside (or crossing) bounds.
    world_pad_box = box(
        BOUNDS_M["minX"] - 120.0,
        BOUNDS_M["minZ"] - 120.0,
        BOUNDS_M["maxX"] + 120.0,
        BOUNDS_M["maxZ"] + 120.0,
    )
    world_box = box(BOUNDS_M["minX"], BOUNDS_M["minZ"], BOUNDS_M["maxX"], BOUNDS_M["maxZ"])

    kept_road_ways: list[dict[str, Any]] = []
    node_way_count: dict[int, int] = defaultdict(int)
    node_elevated_count: dict[int, int] = defaultdict(int)
    node_ground_count: dict[int, int] = defaultdict(int)
    node_layer_targets: dict[int, float] = {}

    for w in raw_ways:
        tags = w.get("tags") or {}
        cls = str(tags.get("highway", "")).strip().lower()
        if cls not in DRIVABLE_CLASSES:
            continue
        if is_tunnel_or_indoor(tags):
            continue
        # Skip mall parking aisles and drive-through spaghetti to keep graph crisp and small.
        if cls == "service" and str(tags.get("service", "")).strip().lower() in {
            "parking_aisle",
            "drive-through",
            "driveway",
        }:
            continue
        if cls == "service" and str(tags.get("access", "")).strip().lower() == "private":
            continue

        nds = [nid for nid in w.get("nodes", []) if nid in osm_nodes_xy]
        if len(nds) < 2:
            continue

        line = LineString([osm_nodes_xy[nid] for nid in nds])
        if not line.intersects(world_pad_box):
            continue

        elev = is_elevated_way(tags)
        layer = max(1.0, parse_layer(tags)) if elev else 0.0
        target_h = _edge_target_deck_h(layer) if elev else 0.0
        kept_road_ways.append(
            {
                "id": w["id"],
                "nds": nds,
                "tags": tags,
                "cls": cls,
                "elevated": elev,
                "target_h": target_h,
            }
        )
        for nid in nds:
            node_way_count[nid] += 1
            if elev:
                node_elevated_count[nid] += 1
                node_layer_targets[nid] = max(node_layer_targets.get(nid, 0.0), target_h)
            else:
                node_ground_count[nid] += 1

    # Build elevated adjacency for smooth Dijkstra ramp interpolation.
    adj_elevated: dict[int, list[tuple[int, float]]] = defaultdict(list)
    used_road_nodes: dict[int, tuple[float, float]] = {}
    ground_nodes: set[int] = set()
    elevated_nodes: set[int] = set()

    for rw in kept_road_ways:
        nds = rw["nds"]
        for nid in nds:
            used_road_nodes[nid] = osm_nodes_xy[nid]
            if node_ground_count[nid] > 0:
                ground_nodes.add(nid)
            elif node_elevated_count[nid] > 0:
                elevated_nodes.add(nid)
        if rw["elevated"]:
            for u, v in zip(nds, nds[1:]):
                x1, z1 = osm_nodes_xy[u]
                x2, z2 = osm_nodes_xy[v]
                seg_len = math.hypot(x2 - x1, z2 - z1)
                adj_elevated[u].append((v, seg_len))
                adj_elevated[v].append((u, seg_len))

    elev_heights = _compute_elevations(
        used_road_nodes, node_layer_targets, adj_elevated, ground_nodes, elevated_nodes
    )

    # Split ways into graph edges at junctions (nodes shared by >= 2 ways, endpoints, or signals).
    junction_ids: set[int] = set()
    for nid, cnt in node_way_count.items():
        if cnt >= 2 or nid in signal_node_ids:
            junction_ids.add(nid)
    for rw in kept_road_ways:
        junction_ids.add(rw["nds"][0])
        junction_ids.add(rw["nds"][-1])

    nodes_out: dict[int, dict[str, Any]] = {}
    edges_out: list[dict[str, Any]] = []
    major_ground_geoms: list[Any] = []
    sidewalk_source_geoms: list[tuple[LineString, float]] = []
    node_incident_dirs: dict[int, list[tuple[float, str]]] = defaultdict(list)

    edge_id_counter = 1
    for rw in kept_road_ways:
        nds = rw["nds"]
        tags = rw["tags"]
        cls = rw["cls"]
        elev = rw["elevated"]
        oneway = parse_oneway(tags, cls)
        if str(tags.get("oneway", "")).strip() == "-1":
            nds = list(reversed(nds))
        lanes_f, lanes_b, width = parse_lanes(tags, cls, oneway)
        speed = parse_maxspeed(tags.get("maxspeed"), cls)
        name = str(tags.get("name") or tags.get("ref") or "").strip()

        split_indices = [0]
        for idx in range(1, len(nds) - 1):
            if nds[idx] in junction_ids:
                split_indices.append(idx)
        split_indices.append(len(nds) - 1)

        for si, ei in zip(split_indices, split_indices[1:]):
            seg_nds = nds[si : ei + 1]
            if len(seg_nds) < 2:
                continue
            a_id, b_id = seg_nds[0], seg_nds[-1]
            if a_id == b_id and len(seg_nds) < 4:
                continue

            pts_xyz = [(osm_nodes_xy[nid][0], elev_heights.get(nid, 0.0), osm_nodes_xy[nid][1]) for nid in seg_nds]
            if elev:
                pts_rounded = _resample_elevated_polyline(pts_xyz, max_seg_m=12.0)
            else:
                raw_rounded = [[_r1(x), _r1(y), _r1(z)] for x, y, z in pts_xyz]
                pts_rounded = _simplify_pts_3d(raw_rounded, tol=0.35)

            if len(pts_rounded) < 2:
                continue

            # Ensure endpoints sit near playable bounds.
            ls2d = LineString([(p[0], p[2]) for p in pts_rounded])
            if not ls2d.intersects(world_pad_box) or ls2d.length < 0.8:
                continue

            for nid in (a_id, b_id):
                if nid not in nodes_out:
                    nx, nz = osm_nodes_xy[nid]
                    ny = elev_heights.get(nid, 0.0)
                    entry: dict[str, Any] = {
                        "id": nid,
                        "x": _r1(nx),
                        "z": _r1(nz),
                        "y": _r1(ny),
                        "junction": node_way_count[nid] >= 2,
                    }
                    if nid in signal_node_ids:
                        entry["signal"] = True
                    nodes_out[nid] = entry

            p0, p1 = pts_rounded[0], pts_rounded[1]
            pe0, pe1 = pts_rounded[-2], pts_rounded[-1]
            h_a = math.atan2(p1[0] - p0[0], p1[2] - p0[2])
            h_b = math.atan2(pe0[0] - pe1[0], pe0[2] - pe1[2])
            node_incident_dirs[a_id].append((h_a, cls))
            node_incident_dirs[b_id].append((h_b, cls))

            edge_obj = {
                "id": edge_id_counter,
                "a": a_id,
                "b": b_id,
                "pts": pts_rounded,
                "lanesF": lanes_f,
                "lanesB": lanes_b,
                "width": width,
                "speed": speed,
                "oneway": oneway,
                "cls": cls,
                "name": name,
                "elevated": elev,
            }
            edges_out.append(edge_obj)
            edge_id_counter += 1

            if not elev and cls in MAJOR_ROAD_CLASSES:
                major_ground_geoms.append(ls2d.buffer(width * 0.5 + 1.5, cap_style="round", join_style="round"))
                sidewalk_source_geoms.append((ls2d, width))

    # Build traffic signal groups (real OSM signals plus major 3+ arm intersections).
    signals_out: list[dict[str, Any]] = []
    signal_positions: list[tuple[float, float]] = []
    for nid, node in nodes_out.items():
        if node["y"] > 0.5:
            node.pop("signal", None)
            continue
        arms = node_incident_dirs.get(nid, [])
        is_explicit = bool(node.get("signal"))
        major_arms = sum(1 for _, c in arms if c in {"primary", "secondary", "tertiary", "trunk"})
        if not is_explicit and major_arms < 3:
            continue
        # Avoid clustering duplicate signals within 22 m at dual-carriageway crossings.
        if not is_explicit and any(math.hypot(node["x"] - sx, node["z"] - sz) < 22.0 for sx, sz in signal_positions):
            continue
        if is_explicit and any(math.hypot(node["x"] - sx, node["z"] - sz) < 12.0 for sx, sz in signal_positions):
            node.pop("signal", None)
            continue
        node["signal"] = True
        signal_positions.append((node["x"], node["z"]))
        angles = sorted(round(a % math.pi, 2) for a, _ in arms)
        ax0 = angles[0] if angles else 0.0
        ax1 = round((ax0 + math.pi * 0.5) % math.pi, 2)
        if len(angles) >= 2:
            best_diff = -1.0
            for ang in angles[1:]:
                diff = min(abs(ang - ax0), math.pi - abs(ang - ax0))
                if diff > best_diff:
                    best_diff = diff
                    ax1 = ang
        cycle = 64.0 if major_arms >= 3 else 56.0
        green = 25.0 if major_arms >= 3 else 22.0
        signals_out.append(
            {
                "nodeId": nid,
                "cycle": cycle,
                "offset": _r1(_det_hash(nid) * cycle),
                "green": green,
                "amber": 3.5,
                "axes": [ax0, ax1],
            }
        )

    # Build STRtree of ground-level major road corridors for building setback trimming.
    road_tree = STRtree(major_ground_geoms) if major_ground_geoms else None

    # 2. Extract monorail spline.
    monorail_pts = _extract_monorail(raw_ways, osm_nodes_xy)

    # 3. Extract parks, water bodies, and rivers.
    parks_polys: list[tuple[Polygon, str]] = []
    water_polys: list[Polygon] = []

    def _add_poly_feature(poly: Polygon, kind: str, name: str = "") -> None:
        if poly.is_empty or not poly.intersects(world_box):
            return
        clipped = poly.intersection(world_box)
        for p in _iter_polygons(clipped):
            if p.area < (12.0 if kind == "park" else 8.0):
                continue
            if kind == "park":
                parks_polys.append((p, name))
            else:
                water_polys.append(p)

    for w in raw_ways:
        tags = w.get("tags") or {}
        if is_tunnel_or_indoor(tags):
            continue
        nds = [nid for nid in w.get("nodes", []) if nid in osm_nodes_xy]
        if len(nds) < 2:
            continue
        is_closed = len(nds) >= 4 and nds[0] == nds[-1]
        waterway = str(tags.get("waterway", "")).strip().lower()
        natural = str(tags.get("natural", "")).strip().lower()
        leisure = str(tags.get("leisure", "")).strip().lower()
        landuse = str(tags.get("landuse", "")).strip().lower()
        name = str(tags.get("name", "")).strip()

        if (natural == "water" or waterway == "riverbank") and is_closed:
            poly = Polygon([osm_nodes_xy[nid] for nid in nds])
            if not poly.is_valid:
                poly = poly.buffer(0)
            for p in _iter_polygons(poly):
                _add_poly_feature(p, "water", name)
        elif waterway in {"river", "canal"} and not is_closed:
            w_val = _safe_float(tags.get("width"))
            default_w = 18.0 if "klang" in name.lower() or "gombak" in name.lower() or waterway == "river" else 8.0
            half_w = _clamp(w_val if w_val is not None else default_w, 4.0, 45.0) * 0.5
            line = LineString([osm_nodes_xy[nid] for nid in nds])
            if line.intersects(world_box):
                _add_poly_feature(line.buffer(half_w, cap_style="flat", join_style="round"), "water", name)
        elif (leisure in {"park", "garden"} or landuse in {"grass", "forest", "recreation_ground"}) and is_closed:
            poly = Polygon([osm_nodes_xy[nid] for nid in nds])
            if not poly.is_valid:
                poly = poly.buffer(0)
            for p in _iter_polygons(poly):
                _add_poly_feature(p, "park", name)

    for rel in raw_rels:
        tags = rel.get("tags") or {}
        if is_tunnel_or_indoor(tags):
            continue
        natural = str(tags.get("natural", "")).strip().lower()
        waterway = str(tags.get("waterway", "")).strip().lower()
        leisure = str(tags.get("leisure", "")).strip().lower()
        kind = ""
        if natural == "water" or waterway in {"riverbank", "river"}:
            kind = "water"
        elif leisure in {"park", "garden"}:
            kind = "park"
        if not kind:
            continue
        outer_ways = []
        for m in rel.get("members", []):
            if m.get("type") == "way" and m.get("role", "outer") == "outer":
                mw = ways_by_id.get(m.get("ref"))
                if mw:
                    outer_ways.append(mw.get("nodes", []))
        name = str(tags.get("name", "")).strip()
        for poly in _stitch_rings(outer_ways, osm_nodes_xy):
            _add_poly_feature(poly, kind, name)

    # 4. Extract buildings (ways + multipolygon relations), set back from major ground roads.
    chunks: dict[str, dict[str, Any]] = {}

    def _get_chunk(cx: int, cz: int) -> dict[str, Any]:
        k = _chunk_key(cx, cz)
        ch = chunks.get(k)
        if ch is None:
            ch = _new_chunk(cx, cz)
            chunks[k] = ch
        return ch

    def _process_building(poly: Polygon, tags: dict[str, Any], osm_id: int) -> None:
        if poly.is_empty:
            return
        # Repair invalid self-intersecting rings before spatial predicates like intersects().
        if not poly.is_valid:
            poly = poly.buffer(0)
        if poly.is_empty or not poly.intersects(world_box):
            return
        # Skip tiny sheds or giant bogus footprints.
        if poly.area < 12.0 or poly.area > 180000.0:
            return
        centroid = poly.centroid
        if not (
            BOUNDS_M["minX"] <= centroid.x <= BOUNDS_M["maxX"]
            and BOUNDS_M["minZ"] <= centroid.y <= BOUNDS_M["maxZ"]
        ):
            return

        # Trim building back slightly from ground-level major roads to leave clean sidewalks.
        trimmed: Any = poly
        if road_tree is not None:
            hit_idxs = road_tree.query(poly, predicate="intersects")
            if len(hit_idxs) > 0:
                corridor = unary_union([major_ground_geoms[int(i)] for i in hit_idxs])
                diff = poly.difference(corridor)
                parts = [p for p in _iter_polygons(diff) if p.area >= 12.0]
                if not parts:
                    # Keep trimmed original only if corridor swallowed a tiny sliver building.
                    return
                trimmed = max(parts, key=lambda p: p.area)

        parts = _iter_polygons(trimmed)
        if not parts:
            return
        main_poly = max(parts, key=lambda p: p.area)
        pts = _poly_to_coords(main_poly, simplify_tol=0.25)
        if not pts:
            return

        cx_m, cz_m = main_poly.centroid.x, main_poly.centroid.y
        lat = ORIGIN["lat"] - cz_m / 110574.0
        lon = ORIGIN["lon"] + cx_m / (math.cos(math.radians(ORIGIN["lat"])) * 111320.0)
        district = classify_district(lat, lon)
        h = parse_building_height(tags, district, osm_id)
        style = classify_building_style(tags, district, h)
        b_obj: dict[str, Any] = {
            "pts": pts,
            "h": h,
            "district": district,
            "style": style,
        }
        name = str(tags.get("name", "")).strip()
        if name:
            b_obj["name"] = name

        chx, chz = _chunk_of(cx_m, cz_m)
        _get_chunk(chx, chz)["buildings"].append(b_obj)

    for w in raw_ways:
        tags = w.get("tags") or {}
        if "building" not in tags or str(tags.get("building")).lower() == "no":
            continue
        if is_tunnel_or_indoor(tags):
            continue
        nds = [nid for nid in w.get("nodes", []) if nid in osm_nodes_xy]
        ring = _clean_ring([osm_nodes_xy[nid] for nid in nds])
        if not ring:
            continue
        poly = Polygon(ring)
        _process_building(poly, tags, w["id"])

    for rel in raw_rels:
        tags = rel.get("tags") or {}
        if "building" not in tags or str(tags.get("building")).lower() == "no":
            continue
        if is_tunnel_or_indoor(tags):
            continue
        outer_ways = []
        for m in rel.get("members", []):
            if m.get("type") == "way" and m.get("role", "outer") == "outer":
                mw = ways_by_id.get(m.get("ref"))
                if mw:
                    outer_ways.append(mw.get("nodes", []))
        for poly in _stitch_rings(outer_ways, osm_nodes_xy):
            _process_building(poly, tags, rel["id"])

    # 5. Populate chunk roads, sidewalks, parks, water, and sparse props.
    for edge in edges_out:
        xs = [p[0] for p in edge["pts"]]
        zs = [p[2] for p in edge["pts"]]
        seg = {
            "edgeId": edge["id"],
            "pts": edge["pts"],
            "width": edge["width"],
            "lanesF": edge["lanesF"],
            "lanesB": edge["lanesB"],
            "oneway": edge["oneway"],
            "cls": edge["cls"],
            "elevated": edge["elevated"],
        }
        for cx, cz in _intersect_chunks_for_bbox(min(xs), min(zs), max(xs), max(zs)):
            _get_chunk(cx, cz)["roads"].append(seg)

    # Sidewalk ribbons along major ground-level roads clipped per chunk.
    sw_by_chunk: dict[tuple[int, int], list[Polygon]] = defaultdict(list)
    for ls2d, width in sidewalk_source_geoms:
        road_buf = ls2d.buffer(width * 0.5, cap_style="flat", join_style="round")
        outer_buf = ls2d.buffer(width * 0.5 + 2.1, cap_style="flat", join_style="round")
        strip = outer_buf.difference(road_buf)
        minx, minz, maxx, maxz = strip.bounds
        for cx, cz in _intersect_chunks_for_bbox(minx, minz, maxx, maxz):
            cbox = box(cx * CHUNK_SIZE, cz * CHUNK_SIZE, (cx + 1) * CHUNK_SIZE, (cz + 1) * CHUNK_SIZE)
            if strip.intersects(cbox):
                clipped = strip.intersection(cbox)
                for p in _iter_polygons(clipped):
                    if p.area >= 12.0:
                        sw_by_chunk[(cx, cz)].append(p)

    for (cx, cz), polys in sw_by_chunk.items():
        ch = _get_chunk(cx, cz)
        # Keep sidewalk polygons compact and non-bloated per chunk.
        for p in polys[:48]:
            coords = _poly_to_coords(p, simplify_tol=0.6)
            if coords:
                ch["sidewalks"].append(coords)

    for poly, name in parks_polys:
        minx, minz, maxx, maxz = poly.bounds
        for cx, cz in _intersect_chunks_for_bbox(minx, minz, maxx, maxz):
            cbox = box(cx * CHUNK_SIZE, cz * CHUNK_SIZE, (cx + 1) * CHUNK_SIZE, (cz + 1) * CHUNK_SIZE)
            if poly.intersects(cbox):
                for p in _iter_polygons(poly.intersection(cbox)):
                    coords = _poly_to_coords(p, simplify_tol=0.6)
                    if coords:
                        entry = {"pts": coords}
                        if name:
                            entry["name"] = name
                        _get_chunk(cx, cz)["parks"].append(entry)

    for poly in water_polys:
        minx, minz, maxx, maxz = poly.bounds
        for cx, cz in _intersect_chunks_for_bbox(minx, minz, maxx, maxz):
            cbox = box(cx * CHUNK_SIZE, cz * CHUNK_SIZE, (cx + 1) * CHUNK_SIZE, (cz + 1) * CHUNK_SIZE)
            if poly.intersects(cbox):
                for p in _iter_polygons(poly.intersection(cbox)):
                    coords = _poly_to_coords(p, simplify_tol=0.6)
                    if coords:
                        _get_chunk(cx, cz)["water"].append(coords)

    # Signal and sparse streetlamp props inside chunks.
    for sig in signals_out:
        node = nodes_out[sig["nodeId"]]
        cx, cz = _chunk_of(node["x"], node["z"])
        _get_chunk(cx, cz)["props"].append(
            {
                "kind": "signal",
                "x": node["x"],
                "z": node["z"],
                "y": node["y"],
                "heading": sig["axes"][0] if sig["axes"] else 0.0,
            }
        )

    for edge in edges_out:
        if edge["elevated"] or edge["cls"] not in {"primary", "secondary", "trunk"}:
            continue
        pts = edge["pts"]
        acc = 0.0
        half_w = edge["width"] * 0.5 + 1.0
        for (x1, y1, z1), (x2, y2, z2) in zip(pts, pts[1:]):
            seg_len = math.hypot(x2 - x1, z2 - z1)
            if seg_len < 1.0:
                continue
            nx, nz = -(z2 - z1) / seg_len, (x2 - x1) / seg_len
            heading = math.atan2(x2 - x1, z2 - z1)
            step = 42.0
            pos = step - acc
            while pos < seg_len:
                t = pos / seg_len
                lx = _r1(x1 + (x2 - x1) * t + nx * half_w)
                lz = _r1(z1 + (z2 - z1) * t + nz * half_w)
                cx, cz = _chunk_of(lx, lz)
                _get_chunk(cx, cz)["props"].append(
                    {"kind": "lamp", "x": lx, "z": lz, "y": _r1(y1), "heading": round(heading, 2)}
                )
                pos += step
            acc = (acc + seg_len) % step

    # 6. Project curated landmarks, hubs, cameras, and routes.
    landmarks_out: list[dict[str, Any]] = []
    for lm in LANDMARKS_GEO:
        landmarks_out.append(
            {
                "id": lm["id"],
                "name": lm["name"],
                "nameBm": lm["nameBm"],
                "x": _r1(to_x(lm["lon"])),
                "y": _r1(lm["y"]),
                "z": _r1(to_z(lm["lat"])),
                "radius": _r1(lm["radius"]),
                "district": lm["district"],
                "photoPoints": lm["photoPoints"],
            }
        )

    hubs_out: list[dict[str, Any]] = []
    for hub in HUBS_GEO:
        hx, hz = _r1(to_x(hub["lon"])), _r1(to_z(hub["lat"]))
        hubs_out.append(
            {
                "id": hub["id"],
                "kind": hub["kind"],
                "name": hub["name"],
                "x": hx,
                "z": hz,
                "y": 0.0,
                "heading": round(hub["heading"], 2),
                "district": hub["district"],
            }
        )

    cameras_out: list[dict[str, Any]] = []
    for cam in CAMERAS_GEO:
        cx_m, cz_m = to_x(cam["lon"]), to_z(cam["lat"])
        snapped_edge, sx, sy, sz, heading = _nearest_edge_snap(
            cx_m,
            cz_m,
            edges_out,
            max_dist=500.0,
            name_hint=cam.get("nameHint"),
            elevated=cam.get("elevated"),
            allowed_classes=MAJOR_ROAD_CLASSES,
        )
        cam_entry: dict[str, Any] = {
            "id": cam["id"],
            "name": cam["name"],
            "x": _r1(sx),
            "y": _r1(sy),
            "z": _r1(sz),
            "heading": round(heading if snapped_edge else cam["heading"], 2),
            "speed": cam["speed"],
        }
        if snapped_edge is not None:
            cam_entry["edgeId"] = snapped_edge["id"]
        cameras_out.append(cam_entry)
        chx, chz = _chunk_of(sx, sz)
        _get_chunk(chx, chz)["props"].append(
            {"kind": "aes_camera", "x": _r1(sx), "z": _r1(sz), "y": _r1(sy), "heading": cam_entry["heading"]}
        )

    routes_out: list[dict[str, Any]] = []
    for route in ROUTES_GEO:
        pts_m = [[_r1(to_x(lon)), _r1(to_z(lat))] for lat, lon in route["pts"]]
        dist_m = sum(
            math.hypot(x2 - x1, z2 - z1) for (x1, z1), (x2, z2) in zip(pts_m, pts_m[1:])
        )
        routes_out.append(
            {
                "id": route["id"],
                "kind": route["kind"],
                "name": route["name"],
                "pts": pts_m,
                "distance": _r1(dist_m),
                "reward": route["reward"],
                "parSeconds": route["parSeconds"],
            }
        )

    # Keep only chunks inside/touching the playable map bounds.
    filtered_chunks: dict[str, dict[str, Any]] = {}
    for k, ch in chunks.items():
        cx, cz = ch["cx"], ch["cz"]
        cbox = box(cx * CHUNK_SIZE, cz * CHUNK_SIZE, (cx + 1) * CHUNK_SIZE, (cz + 1) * CHUNK_SIZE)
        if cbox.intersects(world_box):
            filtered_chunks[k] = ch

    city_out: dict[str, Any] = {
        "origin": dict(ORIGIN),
        "bounds": {
            "minX": _r1(BOUNDS_M["minX"]),
            "maxX": _r1(BOUNDS_M["maxX"]),
            "minZ": _r1(BOUNDS_M["minZ"]),
            "maxZ": _r1(BOUNDS_M["maxZ"]),
            "minLon": BOUNDS_GEO["minLon"],
            "maxLon": BOUNDS_GEO["maxLon"],
            "minLat": BOUNDS_GEO["minLat"],
            "maxLat": BOUNDS_GEO["maxLat"],
        },
        "nodes": list(nodes_out.values()),
        "edges": edges_out,
        "signals": signals_out,
        "monorail": monorail_pts,
        "cameras": cameras_out,
        "landmarks": landmarks_out,
        "hubs": hubs_out,
        "routes": routes_out,
    }
    return city_out, filtered_chunks


def _chunk_sort_key(ch: dict[str, Any]) -> tuple[float, int, int, int]:
    cx, cz = ch["cx"], ch["cz"]
    center_x = (cx + 0.5) * CHUNK_SIZE
    center_z = (cz + 0.5) * CHUNK_SIZE
    dist = round(math.hypot(center_x, center_z), 6)
    # Break exact distance ties at origin so chunk "0_0" appears first.
    return (dist, 0 if (cx == 0 and cz == 0) else 1, cx, cz)


def pack_klw1(chunks: dict[str, dict[str, Any]], compresslevel: int = 9) -> bytes:
    """Pack chunks into KLW1 container: u32 magic + u32 indexLen + JSON index + gzipped blobs."""
    ordered = sorted(chunks.values(), key=_chunk_sort_key)
    index: list[list[Any]] = []
    blobs: list[bytes] = []
    for ch in ordered:
        payload = json.dumps(ch, separators=(",", ":"), allow_nan=False).encode("utf-8")
        gz = gzip.compress(payload, compresslevel=compresslevel, mtime=0)
        index.append([ch["key"], len(gz)])
        blobs.append(gz)
    index_bytes = json.dumps(index, separators=(",", ":"), allow_nan=False).encode("utf-8")
    header = struct.pack("<II", KLW1_MAGIC, len(index_bytes))
    return b"".join([header, index_bytes, *blobs])


def build_to_disk(raw_path: Path = CACHE_PATH, out_dir: Path = OUT_DIR) -> None:
    if not raw_path.exists():
        raise FileNotFoundError(f"Cached OSM file not found: {raw_path}. Run fetch_osm.py first.")
    raw = json.loads(raw_path.read_text(encoding="utf-8"))
    print(f"Loaded {len(raw.get('elements', []))} OSM elements from {raw_path}", flush=True)

    city, chunks = build_world_data(raw)

    city_bytes = gzip.compress(
        json.dumps(city, separators=(",", ":"), allow_nan=False).encode("utf-8"),
        compresslevel=9,
        mtime=0,
    )
    blocks_bytes = pack_klw1(chunks, compresslevel=9)

    out_dir.mkdir(parents=True, exist_ok=True)
    city_path = out_dir / "city.bin"
    blocks_path = out_dir / "blocks.bin"
    city_path.write_bytes(city_bytes)
    blocks_path.write_bytes(blocks_bytes)

    total_b = sum(len(ch["buildings"]) for ch in chunks.values())
    total_w = sum(len(ch["water"]) for ch in chunks.values())
    total_p = sum(len(ch["parks"]) for ch in chunks.values())
    total_props = sum(len(ch["props"]) for ch in chunks.values())
    city_mb = len(city_bytes) / (1024 * 1024)
    blocks_mb = len(blocks_bytes) / (1024 * 1024)
    print(
        f"Wrote {city_path} ({city_mb:.2f} MB) and {blocks_path} ({blocks_mb:.2f} MB), "
        f"combined {city_mb + blocks_mb:.2f} MB",
        flush=True,
    )
    print(
        f"Stats: {len(city['nodes'])} nodes, {len(city['edges'])} edges, "
        f"{len(city['signals'])} signals, {len(city['monorail'])} monorail pts, "
        f"{len(city['landmarks'])} landmarks, {len(city['cameras'])} cameras, "
        f"{len(city['hubs'])} hubs, {len(city['routes'])} routes",
        flush=True,
    )
    print(
        f"Chunks: {len(chunks)} chunks, {total_b} buildings, {total_w} water polys, "
        f"{total_p} park polys, {total_props} props",
        flush=True,
    )


if __name__ == "__main__":
    build_to_disk()
