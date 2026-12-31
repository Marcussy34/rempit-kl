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

from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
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
SHOP_AMENITIES = {
    "restaurant",
    "cafe",
    "fast_food",
    "clinic",
    "pharmacy",
    "bank",
    "food_court",
    "marketplace",
}
STATION_RAILWAY_TAGS = {"station", "stop", "tram_stop", "halt"}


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


def parse_min_height(tags: dict[str, Any], h: float) -> float:
    """Parse OSM min_height or building:min_level safely into [0, h - 2.0)."""
    for key in ("min_height", "building:min_height"):
        raw = tags.get(key)
        if raw is not None:
            text = str(raw).strip().lower()
            val = _safe_float(text)
            if val is None:
                return 0.0
            if "ft" in text or "feet" in text or "'" in text:
                val *= 0.3048
            if val <= 0.0 or val >= h - 2.0:
                return 0.0
            rounded = _r1(val)
            return rounded if 0.0 <= rounded < h - 2.0 else 0.0

    raw_min_lvl = tags.get("building:min_level")
    if raw_min_lvl is not None:
        first = str(raw_min_lvl).split(";")[0]
        lvls = _safe_float(first)
        if lvls is not None and lvls > 0.0:
            val = lvls * 3.5
            if 0.0 < val < h - 2.0:
                rounded = _r1(val)
                return rounded if 0.0 <= rounded < h - 2.0 else 0.0
    return 0.0


def _clean_tag_str(raw: Any, max_len: int = 32, lower: bool = False) -> str:
    if raw is None:
        return ""
    text = str(raw).strip()
    if not text or len(text) > max_len:
        return ""
    return text.lower() if lower else text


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


def _coords_from_exterior(poly: Polygon, min_area: float = 4.0) -> list[list[float]] | None:
    """Quantize polygon exterior ring to 0.1 m and repair any rounding self-touch."""
    if poly.is_empty or poly.area < min_area:
        return None
    coords = list(poly.exterior.coords)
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

    test_poly = Polygon(rounded)
    if not test_poly.is_valid:
        repaired = _iter_polygons(test_poly.buffer(0))
        repaired = [p for p in repaired if p.area >= min_area]
        if not repaired:
            return None
        best = max(repaired, key=lambda p: p.area)
        rcoords = list(best.exterior.coords)
        if len(rcoords) >= 2 and rcoords[0] == rcoords[-1]:
            rcoords = rcoords[:-1]
        rounded = []
        for x, z in rcoords:
            rx, rz = _r1(x), _r1(z)
            if not rounded or (rx != rounded[-1][0] or rz != rounded[-1][1]):
                rounded.append([rx, rz])
        if len(rounded) >= 2 and rounded[0] == rounded[-1]:
            rounded.pop()
        if len(rounded) < 3:
            return None
        test_poly = Polygon(rounded)
        if not test_poly.is_valid:
            return None

    if test_poly.is_empty or test_poly.area < min_area:
        return None
    return rounded


def _poly_to_coords(poly: Polygon, simplify_tol: float = 0.25, min_area: float = 4.0) -> list[list[float]] | None:
    if poly.is_empty or poly.area < min_area:
        return None
    if simplify_tol > 0:
        simplified = poly.simplify(simplify_tol, preserve_topology=True)
        parts = [p for p in _iter_polygons(simplified) if p.area >= min_area]
        if not parts:
            return None
        poly = max(parts, key=lambda p: p.area)
    return _coords_from_exterior(poly, min_area=min_area)


def _split_polygon_holes(poly: Polygon, min_area: float = 10.0, depth: int = 0) -> list[Polygon]:
    """Recursively bisect polygons with interior holes into hole-free simple Polygons."""
    if poly.is_empty:
        return []
    if not poly.is_valid:
        poly = poly.buffer(0)

    out: list[Polygon] = []
    for p in _iter_polygons(poly):
        if p.area < min_area:
            continue
        kept_holes = [r for r in p.interiors if Polygon(r).area >= 2.0]
        if not kept_holes or depth >= 24:
            clean_ext = Polygon(p.exterior)
            if not clean_ext.is_valid:
                clean_ext = clean_ext.buffer(0)
            for ep in _iter_polygons(clean_ext):
                if ep.area >= min_area:
                    out.append(Polygon(ep.exterior))
            continue

        clean_p = Polygon(p.exterior, kept_holes)
        if not clean_p.is_valid:
            clean_p = clean_p.buffer(0)
            for sub in _iter_polygons(clean_p):
                out.extend(_split_polygon_holes(sub, min_area=min_area, depth=depth + 1))
            continue

        hole_ring = max(clean_p.interiors, key=lambda r: Polygon(r).area)
        hole_poly = Polygon(hole_ring)
        rep = hole_poly.representative_point()
        hx, hz = rep.x, rep.y
        minx, minz, maxx, maxz = clean_p.bounds
        hminx, hminz, hmaxx, hmaxz = hole_poly.bounds

        if (maxx - minx) >= (maxz - minz):
            rx = _r1(hx)
            cut_x = rx if (hminx + 0.02 < rx < hmaxx - 0.02) else hx
            halves = (
                clean_p.intersection(box(minx - 1.0, minz - 1.0, cut_x, maxz + 1.0)),
                clean_p.intersection(box(cut_x, minz - 1.0, maxx + 1.0, maxz + 1.0)),
            )
        else:
            rz = _r1(hz)
            cut_z = rz if (hminz + 0.02 < rz < hmaxz - 0.02) else hz
            halves = (
                clean_p.intersection(box(minx - 1.0, minz - 1.0, maxx + 1.0, cut_z)),
                clean_p.intersection(box(minx - 1.0, cut_z, maxx + 1.0, maxz + 1.0)),
            )

        for half in halves:
            for sub in _iter_polygons(half):
                if sub.area >= min_area:
                    out.extend(_split_polygon_holes(sub, min_area=min_area, depth=depth + 1))
    return out


def _sidewalk_geom_to_rings(geom: Any, simplify_tol: float = 0.45, min_area: float = 10.0) -> list[list[list[float]]]:
    """Convert chunk sidewalk geometry into simplified, valid, hole-free Poly2D rings."""
    rings: list[list[list[float]]] = []
    for poly in _iter_polygons(geom):
        for piece in _split_polygon_holes(poly, min_area=min_area):
            simplified = piece.simplify(simplify_tol, preserve_topology=True)
            for sp in _iter_polygons(simplified):
                if sp.area < min_area:
                    continue
                sub_pieces = _split_polygon_holes(sp, min_area=min_area) if len(sp.interiors) > 0 else [sp]
                for leaf in sub_pieces:
                    coords = _coords_from_exterior(leaf, min_area=min_area)
                    if coords is not None:
                        rings.append(coords)
    return rings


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


def _regular_ogon(cx: float, cz: float, radius: float, sides: int = 8, phase: float = 0.0) -> list[list[float]]:
    pts: list[list[float]] = []
    for i in range(sides):
        ang = phase + (i / sides) * math.pi * 2.0
        pts.append([_r1(cx + math.cos(ang) * radius), _r1(cz + math.sin(ang) * radius)])
    return pts


def _combined_label(tags: dict[str, Any]) -> str:
    keys = (
        "name",
        "name:en",
        "name:ms",
        "alt_name",
        "old_name",
        "official_name",
        "full_name",
        "short_name",
        "wikipedia",
    )
    return " | ".join(str(tags.get(k, "")).strip() for k in keys if tags.get(k)).lower()


def _hero_anchors_xy() -> dict[str, tuple[float, float]]:
    by_id = {lm["id"]: (to_x(lm["lon"]), to_z(lm["lat"])) for lm in LANDMARKS_GEO}
    return {
        "petronas": by_id["petronas"],
        "kl_tower": by_id["kl_tower"],
        "merdeka_118": by_id["merdeka_118"],
        "trx": by_id["trx"],
        "dataran_merdeka": by_id["dataran_merdeka"],
    }


def _classify_hero_mall_tag(poly: Polygon, tags: dict[str, Any], h: float) -> str | None:
    """Return 1:1 mall heroTag ('lot10' | 'pavilion' | 'suria_klcc') for kept KL mall podiums."""
    label = _combined_label(tags)
    wikidata = str(tags.get("wikidata", "")).strip()
    cx, cz = poly.centroid.x, poly.centroid.y

    if ("lot 10" in label or wikidata == "Q535177") and math.hypot(cx - 71.8, cz - 28.1) < 220.0:
        return "lot10"

    if (
        (
            "pavilion kuala lumpur" in label
            or "pavilion kl" in label
            or "pavilion elite" in label
            or wikidata == "Q7155871"
        )
        and not any(excl in label for excl in ("residences", "suites", "hotel", "tower", "ceylon", "square"))
        and h <= 48.0
        and math.hypot(cx - 235.8, cz - (-261.3)) < 280.0
    ):
        return "pavilion"

    if ("suria klcc" in label or wikidata == "Q1306924") and h <= 45.0:
        return "suria_klcc"

    return None


def _classify_suppressed_hero(
    poly: Polygon,
    tags: dict[str, Any],
    h: float,
    anchors: dict[str, tuple[float, float]],
) -> str | None:
    """Identify exact freestanding custom hero tower/station footprints to omit from chunk buildings."""
    if _classify_hero_mall_tag(poly, tags, h) is not None:
        return None

    label = _combined_label(tags)
    wikidata = str(tags.get("wikidata", "")).strip()
    ref_up = str(tags.get("ref", "")).strip().upper()
    has_explicit_name = bool(str(tags.get("name") or tags.get("name:en") or "").strip())
    cx, cz = poly.centroid.x, poly.centroid.y

    # 1. MR6 Bukit Bintang Monorail station footprint (rendered by monorail.ts).
    if (
        ref_up == "MR6"
        or "mr6" in label
        or "bukit bintang monorail" in label
        or (
            str(tags.get("building", "")).strip().lower() == "train_station"
            and str(tags.get("station", "")).strip().lower() == "monorail"
            and math.hypot(cx - 21.2, cz - 58.4) < 90.0
        )
    ):
        return "mr6"

    # 2. Bangunan Sultan Abdul Samad (rendered by buildDataranMerdeka in heritage.ts).
    if "sultan abdul samad" in label or wikidata == "Q615958":
        return "sultan_abdul_samad"
    if (
        not has_explicit_name
        and math.hypot(cx - (-1864.4), cz - (-183.0)) <= 45.0
        and poly.distance(Point(-1864.4, -183.0)) <= 15.0
    ):
        return "sultan_abdul_samad"

    # 3. The Exchange 106 (TRX).
    trx_x, trx_z = anchors["trx"]
    d_trx = math.hypot(cx - trx_x, cz - trx_z)
    if (
        (("exchange 106" in label and "gallery" not in label) or "trx signature tower" in label or wikidata == "Q27670200")
        and d_trx <= 65.0
    ):
        return "trx"
    if not has_explicit_name and d_trx <= 48.0 and poly.distance(Point(trx_x, trx_z)) <= 22.0:
        return "trx"

    # 4. Merdeka 118.
    m_x, m_z = anchors["merdeka_118"]
    d_m118 = math.hypot(cx - m_x, cz - m_z)
    if (
        (
            "merdeka 118" in label
            or "merdeka maybank" in label
            or "kl 118" in label
            or "pnb 118" in label
            or wikidata == "Q7969454"
        )
        and "118 mall" not in label
        and d_m118 <= 65.0
    ):
        return "merdeka_118"
    if not has_explicit_name and d_m118 <= 58.0 and poly.distance(Point(m_x, m_z)) <= 22.0:
        return "merdeka_118"

    # 5. Menara Kuala Lumpur / KL Tower.
    klt_x, klt_z = anchors["kl_tower"]
    d_klt = math.hypot(cx - klt_x, cz - klt_z)
    if (
        (
            "kuala lumpur tower" in label
            or "menara kuala lumpur" in label
            or "menara kl" in label
            or "kl tower" in label
            or wikidata == "Q745016"
        )
        and d_klt <= 65.0
    ):
        return "kl_tower"
    if not has_explicit_name and d_klt <= 55.0 and poly.distance(Point(klt_x, klt_z)) <= 24.0:
        return "kl_tower"

    # 6. Petronas Twin Towers tall shafts (keep Menara 3 Petronas and Suria KLCC untouched).
    pet_x, pet_z = anchors["petronas"]
    d_pet = math.hypot(cx - pet_x, cz - pet_z)
    if not any(excl in label for excl in ("menara 3", "tower 3", "petronas 3", "carigali", "suria klcc")):
        if (
            "menara berkembar petronas" in label
            or "petronas twin" in label
            or "petronas towers" in label
            or wikidata == "Q83063"
        ) and d_pet <= 75.0:
            return "petronas"
        if h > 45.0 and d_pet <= 70.0 and (not has_explicit_name or "petronas" in label):
            cos_r = math.cos(0.38)
            sin_r = math.sin(0.38)
            t1 = Point(pet_x - 30.0 * cos_r, pet_z + 30.0 * sin_r)
            t2 = Point(pet_x + 30.0 * cos_r, pet_z - 30.0 * sin_r)
            if min(poly.distance(t1), poly.distance(t2), poly.distance(Point(pet_x, pet_z))) <= 26.0:
                return "petronas"

    return None


def build_world_data(raw: dict[str, Any]) -> tuple[dict[str, Any], dict[str, dict[str, Any]]]:
    """Compile parsed Overpass JSON into (city_dict, chunks_by_key)."""
    elements = raw.get("elements", [])
    osm_nodes_ll: dict[int, tuple[float, float]] = {}
    osm_nodes_xy: dict[int, tuple[float, float]] = {}
    signal_node_ids: set[int] = set()
    raw_bus_stops: list[tuple[float, float, dict[str, Any]]] = []
    raw_stations: list[tuple[int, float, float, dict[str, Any]]] = []
    raw_trees: list[tuple[float, float]] = []
    shop_points: list[Point] = []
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
                    f_lat, f_lon = float(lat), float(lon)
                    nx, nz = to_x(f_lon), to_z(f_lat)
                    osm_nodes_ll[eid] = (f_lat, f_lon)
                    osm_nodes_xy[eid] = (nx, nz)
                    ntags = el.get("tags") or {}
                    if ntags:
                        hw = str(ntags.get("highway", "")).strip().lower()
                        if hw == "traffic_signals":
                            signal_node_ids.add(eid)
                        elif hw == "bus_stop":
                            raw_bus_stops.append((nx, nz, ntags))
                        rail = str(ntags.get("railway", "")).strip().lower()
                        if rail in STATION_RAILWAY_TAGS:
                            prio = 0 if rail == "station" else 1
                            raw_stations.append((prio, nx, nz, ntags))
                        if str(ntags.get("natural", "")).strip().lower() == "tree":
                            raw_trees.append((nx, nz))
                        shop_val = str(ntags.get("shop", "")).strip().lower()
                        amenity_val = str(ntags.get("amenity", "")).strip().lower()
                        if (shop_val and shop_val != "no") or amenity_val in SHOP_AMENITIES:
                            shop_points.append(Point(nx, nz))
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

    # Compute per-edge sa and sb junction mouth setbacks from widest crossing road arms.
    incident_edges_by_node: dict[int, list[tuple[dict[str, Any], float]]] = defaultdict(list)
    edge_lengths: dict[int, float] = {}
    edge_end_angles: dict[int, tuple[float, float]] = {}
    for edge in edges_out:
        pts = edge["pts"]
        p0, p1 = pts[0], pts[1]
        pe0, pe1 = pts[-2], pts[-1]
        ang_a = math.atan2(p1[0] - p0[0], p1[2] - p0[2])
        ang_b = math.atan2(pe0[0] - pe1[0], pe0[2] - pe1[2])
        elen = sum(math.hypot(q[0] - p[0], q[2] - p[2]) for p, q in zip(pts, pts[1:]))
        edge_lengths[edge["id"]] = elen
        edge_end_angles[edge["id"]] = (ang_a, ang_b)
        incident_edges_by_node[edge["a"]].append((edge, ang_a))
        incident_edges_by_node[edge["b"]].append((edge, ang_b))

    def _calc_end_setback(edge: dict[str, Any], nid: int, out_ang: float, elen: float) -> float:
        node = nodes_out.get(nid)
        if node is None or (not node.get("junction") and not node.get("signal")):
            return 0.0
        others = [
            (oe, oang)
            for oe, oang in incident_edges_by_node.get(nid, [])
            if oe["id"] != edge["id"] and bool(oe["elevated"]) == bool(edge["elevated"])
        ]
        crossing_half_widths: list[float] = []
        straight_ang = out_ang + math.pi
        for oe, oang in others:
            diff_from_straight = abs(((oang - straight_ang + math.pi) % (2.0 * math.pi)) - math.pi)
            if diff_from_straight > 0.28:
                crossing_half_widths.append(oe["width"] * 0.5)
        if crossing_half_widths:
            raw_s = _clamp(max(crossing_half_widths) + 1.5, 0.0, elen * 0.35)
        elif node.get("signal"):
            raw_s = _clamp(3.0, 0.0, elen * 0.35)
        else:
            raw_s = 0.0
        return _r1(raw_s)

    for edge in edges_out:
        elen = edge_lengths[edge["id"]]
        ang_a, ang_b = edge_end_angles[edge["id"]]
        sa = _calc_end_setback(edge, edge["a"], ang_a, elen)
        sb = _calc_end_setback(edge, edge["b"], ang_b, elen)
        if sa + sb >= elen * 0.85:
            scale = (elen * 0.75) / max(0.1, sa + sb)
            sa = _r1(sa * scale)
            sb = _r1(sb * scale)
        edge["sa"] = sa
        edge["sb"] = sb

    # Build STRtree of ground-level major road corridors for building setback trimming.
    road_tree = STRtree(major_ground_geoms) if major_ground_geoms else None

    # 2. Extract monorail spline.
    monorail_pts = _extract_monorail(raw_ways, osm_nodes_xy)

    # 3. Extract parks, water bodies, rivers, and pedestrian plazas.
    parks_polys: list[tuple[Polygon, str]] = []
    water_polys: list[Polygon] = []
    plaza_chunks: set[tuple[int, int]] = set()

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
        hw = str(tags.get("highway", "")).strip().lower()
        place = str(tags.get("place", "")).strip().lower()
        area_yes = str(tags.get("area", "")).strip().lower() in {"yes", "true", "1"}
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
        elif is_closed and (place == "square" or (hw in {"pedestrian", "footway"} and area_yes)):
            poly = Polygon([osm_nodes_xy[nid] for nid in nds])
            if not poly.is_valid:
                poly = poly.buffer(0)
            if not poly.is_empty and poly.intersects(world_box):
                minx, minz, maxx, maxz = poly.intersection(world_box).bounds
                for cx, cz in _intersect_chunks_for_bbox(minx, minz, maxx, maxz):
                    plaza_chunks.add((cx, cz))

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

    # 4. Extract buildings and building:part tiers, exact hero classification, and shop proximity.
    chunks: dict[str, dict[str, Any]] = {}
    hero_anchors = _hero_anchors_xy()
    shop_tree = STRtree(shop_points) if shop_points else None
    suppressed_hero_polys: dict[str, tuple[Polygon, float]] = {}

    def _get_chunk(cx: int, cz: int) -> dict[str, Any]:
        k = _chunk_key(cx, cz)
        ch = chunks.get(k)
        if ch is None:
            ch = _new_chunk(cx, cz)
            chunks[k] = ch
        return ch

    for cx, cz in plaza_chunks:
        _get_chunk(cx, cz)

    def _prepare_footprint_polys(poly: Polygon, min_area: float = 8.0) -> list[Polygon]:
        if poly.is_empty:
            return []
        if not poly.is_valid:
            poly = poly.buffer(0)
        if poly.is_empty or not poly.intersects(world_box):
            return []
        out: list[Polygon] = []
        for p in _iter_polygons(poly):
            if min_area <= p.area <= 180000.0 and p.intersects(world_box):
                c = p.centroid
                if (
                    BOUNDS_M["minX"] <= c.x <= BOUNDS_M["maxX"]
                    and BOUNDS_M["minZ"] <= c.y <= BOUNDS_M["maxZ"]
                ):
                    out.append(p)
        return out

    def _poly_height(poly: Polygon, tags: dict[str, Any], osm_id: int) -> tuple[str, float]:
        cx_m, cz_m = poly.centroid.x, poly.centroid.y
        lat = ORIGIN["lat"] - cz_m / 110574.0
        lon = ORIGIN["lon"] + cx_m / (math.cos(math.radians(ORIGIN["lat"])) * 111320.0)
        district = classify_district(lat, lon)
        return district, parse_building_height(tags, district, osm_id)

    def _record_suppressed_hero(hero_id: str, poly: Polygon, h: float, tags: dict[str, Any]) -> None:
        if hero_id not in {"trx", "merdeka_118"}:
            return
        has_name = bool(str(tags.get("name") or tags.get("name:en") or "").strip())
        if not has_name or poly.area > 6500.0:
            return
        prev = suppressed_hero_polys.get(hero_id)
        if prev is None or h > prev[1]:
            suppressed_hero_polys[hero_id] = (poly, h)

    def _emit_building(
        poly: Polygon,
        tags: dict[str, Any],
        osm_id: int,
        inherited_hero_tag: str | None = None,
    ) -> None:
        if poly.area < 10.0 or poly.area > 180000.0:
            return
        district, h = _poly_height(poly, tags, osm_id)
        min_h = parse_min_height(tags, h)

        # Trim ground-level buildings slightly back from major road corridors to preserve sidewalks.
        trimmed: Any = poly
        if min_h < 5.0 and road_tree is not None:
            hit_idxs = road_tree.query(poly, predicate="intersects")
            if len(hit_idxs) > 0:
                corridor = unary_union([major_ground_geoms[int(i)] for i in hit_idxs])
                diff = poly.difference(corridor)
                parts = [p for p in _iter_polygons(diff) if p.area >= 10.0]
                if not parts:
                    return
                trimmed = max(parts, key=lambda p: p.area)

        parts = _iter_polygons(trimmed)
        if not parts:
            return
        main_poly = max(parts, key=lambda p: p.area)
        pts = _poly_to_coords(main_poly, simplify_tol=0.28, min_area=8.0)
        if not pts:
            return

        cx_m, cz_m = main_poly.centroid.x, main_poly.centroid.y
        lat = ORIGIN["lat"] - cz_m / 110574.0
        lon = ORIGIN["lon"] + cx_m / (math.cos(math.radians(ORIGIN["lat"])) * 111320.0)
        district = classify_district(lat, lon)
        style_tags = dict(tags)
        if "building" not in style_tags and "building:part" in style_tags:
            bp_val = str(style_tags["building:part"]).strip().lower()
            style_tags["building"] = bp_val if bp_val not in {"yes", "true", "1"} else "yes"
        style = classify_building_style(style_tags, district, h)

        b_obj: dict[str, Any] = {
            "pts": pts,
            "h": h,
            "district": district,
            "style": style,
        }
        if min_h > 0.0:
            b_obj["minH"] = min_h

        name = str(tags.get("name", "")).strip()
        if name:
            b_obj["name"] = name

        color = _clean_tag_str(tags.get("building:colour") or tags.get("colour"), max_len=32, lower=False)
        if color:
            b_obj["color"] = color

        material = _clean_tag_str(tags.get("building:material") or tags.get("material"), max_len=24, lower=True)
        if material:
            b_obj["material"] = material

        roof_shape = _clean_tag_str(tags.get("roof:shape"), max_len=24, lower=True)
        if roof_shape:
            b_obj["roofShape"] = roof_shape

        hero_tag = _classify_hero_mall_tag(main_poly, tags, h)
        if hero_tag is None and inherited_hero_tag is not None:
            if inherited_hero_tag != "suria_klcc" or h <= 45.0:
                hero_tag = inherited_hero_tag
        if hero_tag:
            b_obj["heroTag"] = hero_tag

        has_shops = False
        shop_self = str(tags.get("shop", "")).strip().lower()
        amenity_self = str(tags.get("amenity", "")).strip().lower()
        if (shop_self and shop_self != "no") or amenity_self in SHOP_AMENITIES:
            has_shops = True
        elif min_h == 0.0 and shop_tree is not None:
            bminx, bminz, bmaxx, bmaxz = main_poly.bounds
            qbox = box(bminx - 12.0, bminz - 12.0, bmaxx + 12.0, bmaxz + 12.0)
            near_idxs = shop_tree.query(qbox, predicate="intersects")
            if any(main_poly.distance(shop_points[int(i)]) <= 12.0 for i in near_idxs):
                has_shops = True
        if has_shops:
            b_obj["hasShops"] = True

        chx, chz = _chunk_of(cx_m, cz_m)
        _get_chunk(chx, chz)["buildings"].append(b_obj)

    parent_buildings: list[dict[str, Any]] = []
    part_buildings: list[dict[str, Any]] = []

    for w in raw_ways:
        tags = w.get("tags") or {}
        if is_tunnel_or_indoor(tags):
            continue
        has_bld = "building" in tags and str(tags.get("building")).strip().lower() != "no"
        has_part = "building:part" in tags and str(tags.get("building:part")).strip().lower() != "no"
        if not has_bld and not has_part:
            continue
        nds = [nid for nid in w.get("nodes", []) if nid in osm_nodes_xy]
        ring = _clean_ring([osm_nodes_xy[nid] for nid in nds])
        if not ring:
            continue
        for p in _prepare_footprint_polys(Polygon(ring), min_area=12.0 if has_bld else 8.0):
            rec = {"poly": p, "tags": tags, "id": w["id"]}
            if has_bld:
                parent_buildings.append(rec)
            else:
                part_buildings.append(rec)

    for rel in raw_rels:
        tags = rel.get("tags") or {}
        if is_tunnel_or_indoor(tags):
            continue
        has_bld = "building" in tags and str(tags.get("building")).strip().lower() != "no"
        has_part = "building:part" in tags and str(tags.get("building:part")).strip().lower() != "no"
        if not has_bld and not has_part:
            continue
        outer_ways = []
        for m in rel.get("members", []):
            if m.get("type") == "way" and m.get("role", "outer") == "outer":
                mw = ways_by_id.get(m.get("ref"))
                if mw:
                    outer_ways.append(mw.get("nodes", []))
        for poly in _stitch_rings(outer_ways, osm_nodes_xy):
            for p in _prepare_footprint_polys(poly, min_area=12.0 if has_bld else 8.0):
                rec = {"poly": p, "tags": tags, "id": rel["id"]}
                if has_bld:
                    parent_buildings.append(rec)
                else:
                    part_buildings.append(rec)

    parts_by_parent: dict[int, list[dict[str, Any]]] = defaultdict(list)
    orphan_parts: list[dict[str, Any]] = []
    parent_tree = STRtree([pb["poly"] for pb in parent_buildings]) if parent_buildings else None

    for part in part_buildings:
        ppoly = part["poly"]
        best_idx: int | None = None
        best_ov = 0.0
        max_ov_ratio = 0.0
        if parent_tree is not None:
            cand_idxs = parent_tree.query(ppoly, predicate="intersects")
            for raw_idx in cand_idxs:
                idx = int(raw_idx)
                ov = ppoly.intersection(parent_buildings[idx]["poly"]).area
                ratio = ov / max(1e-6, ppoly.area)
                if ratio > max_ov_ratio:
                    max_ov_ratio = ratio
                if ratio >= 0.5 and ov > best_ov:
                    best_ov = ov
                    best_idx = idx
        if best_idx is not None:
            parts_by_parent[best_idx].append(part)
        elif max_ov_ratio < 0.25:
            orphan_parts.append(part)

    for pidx, parent in enumerate(parent_buildings):
        ppoly = parent["poly"]
        ptags = parent["tags"]
        pid = parent["id"]
        _dist, ph = _poly_height(ppoly, ptags, pid)
        sup_hero = _classify_suppressed_hero(ppoly, ptags, ph, hero_anchors)
        if sup_hero is not None:
            _record_suppressed_hero(sup_hero, ppoly, ph, ptags)
            continue

        parent_hero_tag = _classify_hero_mall_tag(ppoly, ptags, ph)
        assigned_parts = parts_by_parent.get(pidx, [])
        valid_parts: list[tuple[Polygon, dict[str, Any], int]] = []
        for child in assigned_parts:
            cpoly = child["poly"]
            merged_tags = {
                k: v
                for k, v in ptags.items()
                if k
                not in {
                    "height",
                    "building:levels",
                    "min_height",
                    "building:min_height",
                    "building:min_level",
                }
            }
            merged_tags.update(child["tags"])
            _cdist, ch_h = _poly_height(cpoly, merged_tags, child["id"])
            csup = _classify_suppressed_hero(cpoly, child["tags"], ch_h, hero_anchors)
            if csup is not None:
                _record_suppressed_hero(csup, cpoly, ch_h, child["tags"])
                continue
            valid_parts.append((cpoly, merged_tags, child["id"]))

        if valid_parts:
            cov_union = unary_union([cp.intersection(ppoly) for cp, _ct, _cid in valid_parts])
            if cov_union.area >= 0.5 * ppoly.area:
                for cp, ct, cid in valid_parts:
                    _emit_building(cp, ct, cid, inherited_hero_tag=parent_hero_tag)
                continue

        _emit_building(ppoly, ptags, pid, inherited_hero_tag=parent_hero_tag)

    for orphan in orphan_parts:
        opoly = orphan["poly"]
        otags = orphan["tags"]
        oid = orphan["id"]
        _odist, oh = _poly_height(opoly, otags, oid)
        osup = _classify_suppressed_hero(opoly, otags, oh, hero_anchors)
        if osup is not None:
            _record_suppressed_hero(osup, opoly, oh, otags)
            continue
        _emit_building(opoly, otags, oid)

    # Assemble compact heroColliders for freestanding custom hero towers.
    pet_x, pet_z = hero_anchors["petronas"]
    cos_pet = math.cos(0.38)
    sin_pet = math.sin(0.38)
    dat_x, dat_z = hero_anchors["dataran_merdeka"]
    trx_x, trx_z = hero_anchors["trx"]
    m118_x, m118_z = hero_anchors["merdeka_118"]
    klt_x, klt_z = hero_anchors["kl_tower"]

    trx_pts = (
        _poly_to_coords(suppressed_hero_polys["trx"][0], simplify_tol=0.35)
        if "trx" in suppressed_hero_polys
        else None
    ) or _regular_ogon(trx_x, trx_z, 31.0, sides=8, phase=0.24)
    m118_pts = (
        _poly_to_coords(suppressed_hero_polys["merdeka_118"][0], simplify_tol=0.35)
        if "merdeka_118" in suppressed_hero_polys
        else None
    ) or _regular_ogon(m118_x, m118_z, 26.0, sides=6, phase=-0.35)

    hero_colliders_out: list[dict[str, Any]] = [
        {
            "id": "petronas_1",
            "pts": _regular_ogon(pet_x - 30.0 * cos_pet, pet_z + 30.0 * sin_pet, 22.5, sides=8, phase=0.38),
            "h": 452.0,
        },
        {
            "id": "petronas_2",
            "pts": _regular_ogon(pet_x + 30.0 * cos_pet, pet_z - 30.0 * sin_pet, 22.5, sides=8, phase=0.38),
            "h": 452.0,
        },
        {
            "id": "kl_tower",
            "pts": _regular_ogon(klt_x, klt_z, 24.0, sides=8),
            "h": 335.0,
        },
        {
            "id": "merdeka_118",
            "pts": m118_pts,
            "h": _r1(suppressed_hero_polys["merdeka_118"][1]) if "merdeka_118" in suppressed_hero_polys else 642.0,
        },
        {
            "id": "trx",
            "pts": trx_pts,
            "h": _r1(suppressed_hero_polys["trx"][1]) if "trx" in suppressed_hero_polys else 446.0,
        },
        {
            "id": "sultan_abdul_samad",
            "pts": [
                [_r1(dat_x + 40.0), _r1(dat_z - 59.0)],
                [_r1(dat_x + 56.0), _r1(dat_z - 59.0)],
                [_r1(dat_x + 56.0), _r1(dat_z + 59.0)],
                [_r1(dat_x + 40.0), _r1(dat_z + 59.0)],
            ],
            "h": 41.0,
        },
    ]

    # 5. Populate chunk roads, continuous hole-free sidewalks, parks, water, and props.
    ground_road_cutouts: list[Any] = []
    for edge in edges_out:
        xs = [p[0] for p in edge["pts"]]
        zs = [p[2] for p in edge["pts"]]
        seg: dict[str, Any] = {
            "edgeId": edge["id"],
            "pts": edge["pts"],
            "width": edge["width"],
            "lanesF": edge["lanesF"],
            "lanesB": edge["lanesB"],
            "oneway": edge["oneway"],
            "cls": edge["cls"],
            "elevated": edge["elevated"],
            "sa": edge["sa"],
            "sb": edge["sb"],
        }
        if nodes_out.get(edge["a"], {}).get("signal"):
            seg["signalA"] = True
        if nodes_out.get(edge["b"], {}).get("signal"):
            seg["signalB"] = True
        for cx, cz in _intersect_chunks_for_bbox(min(xs), min(zs), max(xs), max(zs)):
            _get_chunk(cx, cz)["roads"].append(seg)

        if not edge["elevated"]:
            ls2d = LineString([(p[0], p[2]) for p in edge["pts"]])
            if ls2d.length >= 0.4:
                ground_road_cutouts.append(
                    ls2d.buffer(edge["width"] * 0.5 + 0.12, quad_segs=4, cap_style="round", join_style="round")
                )
        else:
            pts = edge["pts"]
            for p0, p1 in zip(pts, pts[1:]):
                if min(p0[1], p1[1]) < 0.45:
                    sub_ls = LineString([(p0[0], p0[2]), (p1[0], p1[2])])
                    if sub_ls.length >= 0.2:
                        ground_road_cutouts.append(
                            sub_ls.buffer(
                                edge["width"] * 0.5 + 0.25,
                                quad_segs=4,
                                cap_style="round",
                                join_style="round",
                            )
                        )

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

    # Continuous hole-free urban sidewalks filling every chunk outside ground roads, parks, and water.
    cutout_geoms: list[Any] = [*ground_road_cutouts, *(p for p, _n in parks_polys), *water_polys]
    cutout_tree = STRtree(cutout_geoms) if cutout_geoms else None
    for ch in list(chunks.values()):
        cx, cz = ch["cx"], ch["cz"]
        cbox = box(cx * CHUNK_SIZE, cz * CHUNK_SIZE, (cx + 1) * CHUNK_SIZE, (cz + 1) * CHUNK_SIZE)
        if not cbox.intersects(world_box):
            continue
        has_ground_road = any(not r["elevated"] for r in ch["roads"])
        if not has_ground_road and not ch["buildings"] and not ch["parks"] and (cx, cz) not in plaza_chunks:
            continue
        envelope = cbox.intersection(world_box)
        if envelope.is_empty or envelope.area < 10.0:
            continue
        if cutout_tree is not None:
            pad_cbox = envelope.buffer(2.0)
            hit_idxs = cutout_tree.query(envelope, predicate="intersects")
            if len(hit_idxs) > 0:
                local_cut = unary_union([cutout_geoms[int(i)].intersection(pad_cbox) for i in hit_idxs])
                rem = envelope.difference(local_cut)
            else:
                rem = envelope
        else:
            rem = envelope
        ch["sidewalks"].extend(_sidewalk_geom_to_rings(rem, simplify_tol=0.45, min_area=10.0))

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

    # Real OSM bus_stop, station, and tree props.
    bus_stops_out: list[dict[str, Any]] = []
    bus_positions: list[tuple[float, float]] = []
    for nx, nz, btags in raw_bus_stops:
        if not (
            BOUNDS_M["minX"] <= nx <= BOUNDS_M["maxX"]
            and BOUNDS_M["minZ"] <= nz <= BOUNDS_M["maxZ"]
        ):
            continue
        snapped_edge, sx, _sy, sz, heading = _nearest_edge_snap(
            nx, nz, edges_out, max_dist=48.0, elevated=False
        )
        if snapped_edge is not None:
            # Left normal of forward tangent (sin(heading), cos(heading)) is (cos(heading), -sin(heading)).
            lx = math.cos(heading)
            lz = -math.sin(heading)
            side_dot = (nx - sx) * lx + (nz - sz) * lz
            sign = 1.0 if side_dot >= -0.05 else -1.0
            kerb_off = snapped_edge["width"] * 0.5 + 1.2
            bx = _r1(sx + lx * sign * kerb_off)
            bz = _r1(sz + lz * sign * kerb_off)
            b_head = heading if sign > 0 else ((heading + math.pi + math.pi) % (2.0 * math.pi) - math.pi)
        else:
            bx, bz, b_head = _r1(nx), _r1(nz), 0.0

        if not (
            BOUNDS_M["minX"] <= bx <= BOUNDS_M["maxX"]
            and BOUNDS_M["minZ"] <= bz <= BOUNDS_M["maxZ"]
        ):
            continue
        if any(math.hypot(bx - px, bz - pz) < 18.0 for px, pz in bus_positions):
            continue
        bus_positions.append((bx, bz))
        bname = str(btags.get("name") or btags.get("ref") or "").strip()
        spot: dict[str, Any] = {
            "kind": "bus_stop",
            "x": bx,
            "z": bz,
            "heading": round(b_head, 2),
        }
        if bname:
            spot["name"] = bname
        bus_stops_out.append(spot)
        chx, chz = _chunk_of(bx, bz)
        _get_chunk(chx, chz)["props"].append(spot)

    stations_out: list[dict[str, Any]] = []
    station_positions: list[tuple[float, float]] = []
    for _prio, nx, nz, stags in sorted(raw_stations, key=lambda item: item[0]):
        if not (
            BOUNDS_M["minX"] <= nx <= BOUNDS_M["maxX"]
            and BOUNDS_M["minZ"] <= nz <= BOUNDS_M["maxZ"]
        ):
            continue
        sname = str(stags.get("name") or stags.get("name:en") or stags.get("ref") or "").strip()
        if not sname:
            continue
        snapped_edge, sx, _sy, sz, heading = _nearest_edge_snap(
            nx, nz, edges_out, max_dist=55.0, elevated=False
        )
        tx, tz, thead = _r1(nx), _r1(nz), 0.0
        if snapped_edge is not None:
            thead = round(heading, 2)
            d_road = math.hypot(nx - sx, nz - sz)
            min_clear = snapped_edge["width"] * 0.5 + 1.6
            if d_road < min_clear:
                lx = math.cos(heading)
                lz = -math.sin(heading)
                side_dot = (nx - sx) * lx + (nz - sz) * lz
                sign = 1.0 if side_dot >= 0.0 else -1.0
                tx = _r1(sx + lx * sign * min_clear)
                tz = _r1(sz + lz * sign * min_clear)
        if not (
            BOUNDS_M["minX"] <= tx <= BOUNDS_M["maxX"]
            and BOUNDS_M["minZ"] <= tz <= BOUNDS_M["maxZ"]
        ):
            continue
        if any(math.hypot(tx - px, tz - pz) < 35.0 for px, pz in station_positions):
            continue
        station_positions.append((tx, tz))
        st_spot: dict[str, Any] = {
            "kind": "station",
            "x": tx,
            "z": tz,
            "heading": thead,
            "name": sname,
        }
        stations_out.append(st_spot)
        chx, chz = _chunk_of(tx, tz)
        _get_chunk(chx, chz)["props"].append(st_spot)

    road_water_cutouts = [*ground_road_cutouts, *water_polys]
    road_water_tree = STRtree(road_water_cutouts) if road_water_cutouts else None
    tree_grid: dict[tuple[int, int], list[tuple[float, float]]] = defaultdict(list)
    for nx, nz in raw_trees:
        if not (
            BOUNDS_M["minX"] <= nx <= BOUNDS_M["maxX"]
            and BOUNDS_M["minZ"] <= nz <= BOUNDS_M["maxZ"]
        ):
            continue
        tx, tz = _r1(nx), _r1(nz)
        gx, gz = int(math.floor(tx / 8.0)), int(math.floor(tz / 8.0))
        too_close = False
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                for px, pz in tree_grid.get((gx + dx, gz + dz), ()):
                    if math.hypot(tx - px, tz - pz) < 4.5:
                        too_close = True
                        break
                if too_close:
                    break
            if too_close:
                break
        if too_close:
            continue
        if road_water_tree is not None:
            pt = Point(tx, tz)
            hits = road_water_tree.query(pt, predicate="intersects")
            if len(hits) > 0:
                continue
        tree_grid[(gx, gz)].append((tx, tz))
        chx, chz = _chunk_of(tx, tz)
        _get_chunk(chx, chz)["props"].append({"kind": "tree", "x": tx, "z": tz})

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
        "heroColliders": hero_colliders_out,
        "busStops": bus_stops_out,
        "stations": stations_out,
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
    total_sw = sum(len(ch["sidewalks"]) for ch in chunks.values())
    total_w = sum(len(ch["water"]) for ch in chunks.values())
    total_p = sum(len(ch["parks"]) for ch in chunks.values())
    total_props = sum(len(ch["props"]) for ch in chunks.values())
    total_trees = sum(1 for ch in chunks.values() for p in ch["props"] if p["kind"] == "tree")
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
        f"{len(city['hubs'])} hubs, {len(city['routes'])} routes, "
        f"{len(city['busStops'])} busStops, {len(city['stations'])} stations, "
        f"{len(city['heroColliders'])} heroColliders",
        flush=True,
    )
    print(
        f"Chunks: {len(chunks)} chunks, {total_b} buildings, {total_sw} sidewalks, "
        f"{total_w} water polys, {total_p} park polys, {total_props} props ({total_trees} trees)",
        flush=True,
    )


if __name__ == "__main__":
    build_to_disk()
