"""Tests for the offline Rempit KL OpenStreetMap-to-binary world builder."""

from __future__ import annotations

import gzip
import json
import math
import struct
import sys
from pathlib import Path

import pytest

# Add tools/world to import path so tests import config and build directly.
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools" / "world"))

import build as world_build  # noqa: E402
import config as world_config  # noqa: E402


KL_LANDMARKS_GEO = {
    "Bukit Bintang": (3.1466, 101.7113),
    "Petronas Twin Towers": (3.1579, 101.7116),
    "KL Tower": (3.1528, 101.7038),
    "Dataran Merdeka": (3.1488, 101.6937),
    "Kampung Baru": (3.1620, 101.7060),
    "TRX": (3.14181, 101.71869),
    "Merdeka 118": (3.14161, 101.70068),
}


def test_projection_matches_shared_ts_constants() -> None:
    """Projection constants and origin match src/core/shared.ts verbatim."""
    expected_deg_lat = 110574.0
    expected_deg_lon = math.cos(math.radians(3.1466)) * 111320.0

    assert world_config.ORIGIN == {"lat": 3.1466, "lon": 101.7113}
    assert world_config.CHUNK_SIZE == 300
    assert world_config.DEG_LAT_M == pytest.approx(expected_deg_lat)
    assert world_config.DEG_LON_M == pytest.approx(expected_deg_lon)
    assert world_config.to_x(101.7113) == pytest.approx(0.0)
    assert world_config.to_z(3.1466) == pytest.approx(0.0)
    # East is +x and south is +z.
    assert world_config.to_x(101.7200) > 0.0
    assert world_config.to_z(3.1400) > 0.0
    assert world_config.to_lon(world_config.to_x(101.7050)) == pytest.approx(101.7050, abs=1e-6)
    assert world_config.to_lat(world_config.to_z(3.1550)) == pytest.approx(3.1550, abs=1e-6)


@pytest.mark.parametrize("name,coords", list(KL_LANDMARKS_GEO.items()))
def test_iconic_kl_landmarks_project_inside_bounds(name: str, coords: tuple[float, float]) -> None:
    """All core KL landmarks sit inside BOUNDS_GEO and BOUNDS_M."""
    lat, lon = coords
    bg = world_config.BOUNDS_GEO
    bm = world_config.BOUNDS_M

    assert bg["minLat"] <= lat <= bg["maxLat"], f"{name} lat outside BOUNDS_GEO"
    assert bg["minLon"] <= lon <= bg["maxLon"], f"{name} lon outside BOUNDS_GEO"

    x = world_config.to_x(lon)
    z = world_config.to_z(lat)
    assert bm["minX"] <= x <= bm["maxX"], f"{name} x outside BOUNDS_M"
    assert bm["minZ"] <= z <= bm["maxZ"], f"{name} z outside BOUNDS_M"


def test_malformed_osm_tags_produce_clean_finite_world_data() -> None:
    """Review Focus #1: malformed maxspeed, lanes, height, levels, and tunnels."""
    nodes = [
        {"type": "node", "id": 1, "lat": 3.1466, "lon": 101.7110},
        {"type": "node", "id": 2, "lat": 3.1466, "lon": 101.7120},
        {"type": "node", "id": 3, "lat": 3.1476, "lon": 101.7110},
        {"type": "node", "id": 4, "lat": 3.1476, "lon": 101.7120},
        {"type": "node", "id": 5, "lat": 3.1486, "lon": 101.7110},
        {"type": "node", "id": 6, "lat": 3.1486, "lon": 101.7120},
        # Building 1 footprint (~20x20 m)
        {"type": "node", "id": 10, "lat": 3.1468, "lon": 101.7112},
        {"type": "node", "id": 11, "lat": 3.1468, "lon": 101.7114},
        {"type": "node", "id": 12, "lat": 3.1470, "lon": 101.7114},
        {"type": "node", "id": 13, "lat": 3.1470, "lon": 101.7112},
        # Building 2 footprint (~20x20 m)
        {"type": "node", "id": 20, "lat": 3.1478, "lon": 101.7112},
        {"type": "node", "id": 21, "lat": 3.1478, "lon": 101.7114},
        {"type": "node", "id": 22, "lat": 3.1480, "lon": 101.7114},
        {"type": "node", "id": 23, "lat": 3.1480, "lon": 101.7112},
    ]
    ways = [
        {
            "type": "way",
            "id": 101,
            "nodes": [1, 2],
            "tags": {"highway": "primary", "maxspeed": "60;80", "name": "Jalan Test A"},
        },
        {
            "type": "way",
            "id": 102,
            "nodes": [2, 4],
            "tags": {"highway": "secondary", "maxspeed": "50 mph", "lanes": "two"},
        },
        {
            "type": "way",
            "id": 103,
            "nodes": [3, 4],
            "tags": {"highway": "tertiary", "maxspeed": "50 km/h", "lanes": ""},
        },
        {
            "type": "way",
            "id": 104,
            "nodes": [4, 6],
            "tags": {"highway": "residential", "maxspeed": "invalid", "lanes": "0"},
        },
        {
            "type": "way",
            "id": 105,
            "nodes": [5, 6],
            "tags": {"highway": "primary", "tunnel": "yes", "name": "Skipped Tunnel"},
        },
        {
            "type": "way",
            "id": 201,
            "nodes": [10, 11, 12, 13, 10],
            "tags": {"building": "yes", "height": "approx 12m", "building:levels": "three"},
        },
        {
            "type": "way",
            "id": 202,
            "nodes": [20, 21, 22, 23, 20],
            "tags": {"building": "commercial", "height": "NaN", "building:levels": "invalid"},
        },
    ]
    raw = {"elements": nodes + ways}

    city, chunks = world_build.build_world_data(raw)

    # Tunnel way must be skipped.
    edge_names = {e["name"] for e in city["edges"]}
    assert "Skipped Tunnel" not in edge_names
    assert len(city["edges"]) == 4

    for edge in city["edges"]:
        assert math.isfinite(edge["width"]) and edge["width"] > 0
        assert 30 <= edge["speed"] <= 90
        assert edge["lanesF"] >= 1
        assert edge["lanesB"] >= 0
        for x, y, z in edge["pts"]:
            assert math.isfinite(x) and math.isfinite(y) and math.isfinite(z)

    speeds_by_name = {e["name"]: e["speed"] for e in city["edges"]}
    assert speeds_by_name["Jalan Test A"] == 60
    # 50 mph converts to ~80 km/h and stays within 30..90.
    assert any(e["speed"] == 80 for e in city["edges"])
    assert any(e["speed"] == 50 for e in city["edges"])

    buildings = [b for ch in chunks.values() for b in ch["buildings"]]
    assert len(buildings) >= 2
    for b in buildings:
        assert math.isfinite(b["h"]) and b["h"] >= 4.0
        assert len(b["pts"]) >= 3
        for x, z in b["pts"]:
            assert math.isfinite(x) and math.isfinite(z)

    # Raw JSON serialization must reject NaN/Infinity cleanly.
    serialized_city = json.dumps(city, allow_nan=False)
    serialized_chunks = json.dumps(chunks, allow_nan=False)
    assert "NaN" not in serialized_city and "Infinity" not in serialized_city
    assert "NaN" not in serialized_chunks and "Infinity" not in serialized_chunks


def test_elevated_bridge_ramps_smoothly_without_discontinuities() -> None:
    """Elevated bridge way ramps smoothly from y = 0 up to ~6.0 m deck height."""
    # Straight east-west road ~400 m long with ground ends and elevated center.
    lons = [101.7090 + i * 0.0004 for i in range(10)]
    nodes = [{"type": "node", "id": 100 + i, "lat": 3.1500, "lon": lon} for i, lon in enumerate(lons)]
    ways = [
        {
            "type": "way",
            "id": 300,
            "nodes": [100, 101],
            "tags": {"highway": "primary", "name": "Approach West"},
        },
        {
            "type": "way",
            "id": 301,
            "nodes": [101, 102, 103, 104, 105, 106, 107, 108],
            "tags": {
                "highway": "primary",
                "bridge": "yes",
                "layer": "1",
                "name": "Test Flyover",
            },
        },
        {
            "type": "way",
            "id": 302,
            "nodes": [108, 109],
            "tags": {"highway": "primary", "name": "Approach East"},
        },
    ]
    raw = {"elements": nodes + ways}

    city, _chunks = world_build.build_world_data(raw)
    node_map = {n["id"]: n for n in city["nodes"]}

    # Touchdown nodes where bridge meets ground stay at y = 0.
    assert node_map[101]["y"] == pytest.approx(0.0, abs=0.05)
    assert node_map[108]["y"] == pytest.approx(0.0, abs=0.05)

    # Bridge edge polyline must be continuous with finite y, smooth grade, and ~6.0 m mid-span deck.
    bridge_edge = next(e for e in city["edges"] if e["name"] == "Test Flyover")
    assert bridge_edge["elevated"] is True
    ys = [pt[1] for pt in bridge_edge["pts"]]
    assert ys[0] == pytest.approx(0.0, abs=0.05)
    assert ys[-1] == pytest.approx(0.0, abs=0.05)
    mid_idx = len(ys) // 2
    assert ys[mid_idx] == pytest.approx(6.0, abs=0.5)
    assert max(ys) == pytest.approx(6.0, abs=0.5)
    for (x1, y1, z1), (x2, y2, z2) in zip(bridge_edge["pts"], bridge_edge["pts"][1:]):
        assert math.isfinite(y1) and math.isfinite(y2)
        seg_len = math.hypot(x2 - x1, z2 - z1)
        if seg_len > 0.1:
            assert abs(y2 - y1) / seg_len < 0.35


def test_klw1_pack_and_unpack_round_trip_and_sorting() -> None:
    """KLW1 container uses magic 0x31574c4b, sorts closest to (0, 0) first, round-trips gzip."""
    sample_chunks = {
        "3_2": {
            "key": "3_2",
            "cx": 3,
            "cz": 2,
            "roads": [],
            "sidewalks": [],
            "buildings": [],
            "parks": [],
            "water": [],
            "props": [],
        },
        "-2_-3": {
            "key": "-2_-3",
            "cx": -2,
            "cz": -3,
            "roads": [],
            "sidewalks": [],
            "buildings": [],
            "parks": [],
            "water": [],
            "props": [],
        },
        "0_0": {
            "key": "0_0",
            "cx": 0,
            "cz": 0,
            "roads": [],
            "sidewalks": [],
            "buildings": [
                {
                    "pts": [[0.0, 0.0], [10.0, 0.0], [10.0, 10.0], [0.0, 10.0]],
                    "h": 18.0,
                    "district": "bukit_bintang",
                    "style": "bukit_bintang_mall",
                    "name": "Cube 10 Test",
                }
            ],
            "parks": [],
            "water": [],
            "props": [],
        },
        "1_0": {
            "key": "1_0",
            "cx": 1,
            "cz": 0,
            "roads": [],
            "sidewalks": [],
            "buildings": [],
            "parks": [],
            "water": [],
            "props": [],
        },
    }

    blob = world_build.pack_klw1(sample_chunks)
    magic, index_len = struct.unpack_from("<II", blob, 0)
    assert magic == 0x31574C4B
    assert blob[:4] == b"KLW1"

    index_raw = blob[8 : 8 + index_len]
    index = json.loads(index_raw.decode("utf-8"))
    keys = [entry[0] for entry in index]
    assert keys[0] == "0_0"
    assert keys == ["0_0", "1_0", "-2_-3", "3_2"]

    unpacked = {}
    offset = 8 + index_len
    for key, byte_len in index:
        chunk_gz = blob[offset : offset + byte_len]
        offset += byte_len
        unpacked[key] = json.loads(gzip.decompress(chunk_gz).decode("utf-8"))

    assert offset == len(blob)
    assert unpacked == sample_chunks


def test_monorail_keeps_station_building_passage_connected() -> None:
    """Elevated KL Monorail station canopies tagged building_passage stay stitched together."""
    nodes = [
        {"type": "node", "id": 500, "lat": 3.1400, "lon": 101.7090},
        {"type": "node", "id": 501, "lat": 3.1465, "lon": 101.7113},
        {"type": "node", "id": 502, "lat": 3.1469, "lon": 101.7114},
        {"type": "node", "id": 503, "lat": 3.1530, "lon": 101.7070},
    ]
    ways = [
        {"type": "way", "id": 601, "nodes": [500, 501], "tags": {"railway": "monorail", "bridge": "viaduct", "layer": "2"}},
        {"type": "way", "id": 602, "nodes": [501, 502], "tags": {"railway": "monorail", "tunnel": "building_passage", "layer": "2"}},
        {"type": "way", "id": 603, "nodes": [502, 503], "tags": {"railway": "monorail", "bridge": "viaduct", "layer": "1"}},
    ]
    city, _chunks = world_build.build_world_data({"elements": nodes + ways})
    mono = city["monorail"]
    # Real stitched span crosses Bukit Bintang origin (z near 0).
    assert any(abs(z) < 30.0 for _, _, z in mono)
    assert all(y == pytest.approx(7.5) for _, y, _ in mono)


def test_multilayer_bridge_jump_is_relaxed_to_rideable_grade() -> None:
    """Adjacent layer=1 and layer=3 bridge segments relax without vertical cliffs."""
    nodes = [
        {"type": "node", "id": 700, "lat": 3.1500, "lon": 101.7100},
        {"type": "node", "id": 701, "lat": 3.1500, "lon": 101.7106},
        {"type": "node", "id": 702, "lat": 3.1500, "lon": 101.71065},
        {"type": "node", "id": 703, "lat": 3.1500, "lon": 101.7113},
        {"type": "node", "id": 704, "lat": 3.1500, "lon": 101.7120},
    ]
    ways = [
        {"type": "way", "id": 800, "nodes": [700, 701], "tags": {"highway": "primary", "bridge": "yes", "layer": "1"}},
        {"type": "way", "id": 801, "nodes": [701, 702], "tags": {"highway": "primary", "bridge": "yes", "layer": "3"}},
        {"type": "way", "id": 802, "nodes": [702, 703], "tags": {"highway": "primary", "bridge": "yes", "layer": "3"}},
        {"type": "way", "id": 803, "nodes": [703, 704], "tags": {"highway": "primary"}},
    ]
    city, _chunks = world_build.build_world_data({"elements": nodes + ways})
    for edge in city["edges"]:
        if not edge["elevated"]:
            continue
        for (x1, y1, z1), (x2, y2, z2) in zip(edge["pts"], edge["pts"][1:]):
            seg_len = math.hypot(x2 - x1, z2 - z1)
            if seg_len > 0.5:
                assert abs(y2 - y1) / seg_len <= 0.35


def test_signal_dedup_clears_dangling_node_signal_flags() -> None:
    """Explicit OSM signal nodes skipped by proximity dedup must clear node.signal."""
    nodes = [
        {"type": "node", "id": 900, "lat": 3.1466, "lon": 101.7110, "tags": {"highway": "traffic_signals"}},
        # Only ~5 m east of node 900, so dedup skips it.
        {"type": "node", "id": 901, "lat": 3.1466, "lon": 101.711045, "tags": {"highway": "traffic_signals"}},
        {"type": "node", "id": 902, "lat": 3.1466, "lon": 101.7115},
        {"type": "node", "id": 903, "lat": 3.1472, "lon": 101.7110},
    ]
    ways = [
        {"type": "way", "id": 950, "nodes": [900, 901, 902], "tags": {"highway": "primary"}},
        {"type": "way", "id": 951, "nodes": [900, 903], "tags": {"highway": "primary"}},
        {"type": "way", "id": 952, "nodes": [901, 903], "tags": {"highway": "secondary"}},
    ]
    city, _chunks = world_build.build_world_data({"elements": nodes + ways})
    signal_group_ids = {s["nodeId"] for s in city["signals"]}
    flagged_node_ids = {n["id"] for n in city["nodes"] if n.get("signal")}
    assert len(signal_group_ids) == 1
    assert flagged_node_ids == signal_group_ids


def test_camera_snap_respects_name_class_elevated_and_y() -> None:
    """AES camera snapping filters by name/class/elevation and interpolates snapped y."""
    edges = [
        {
            "id": 1,
            "cls": "service",
            "name": "Unnamed Alley",
            "elevated": False,
            "pts": [[0.0, 0.0, 0.0], [100.0, 0.0, 0.0]],
        },
        {
            "id": 2,
            "cls": "secondary",
            "name": "Jalan Ampang",
            "elevated": False,
            "pts": [[0.0, 0.0, 20.0], [100.0, 0.0, 20.0]],
        },
        {
            "id": 3,
            "cls": "motorway",
            "name": "Lebuhraya Bertingkat Ampang - Kuala Lumpur",
            "elevated": True,
            "pts": [[0.0, 6.0, 80.0], [100.0, 6.0, 80.0]],
        },
    ]
    edge, sx, sy, sz, heading = world_build._nearest_edge_snap(
        50.0,
        10.0,
        edges,
        max_dist=500.0,
        name_hint="ampang - kuala lumpur",
        elevated=True,
        allowed_classes=world_build.MAJOR_ROAD_CLASSES,
    )
    assert edge is not None and edge["id"] == 3
    assert sx == pytest.approx(50.0)
    assert sy == pytest.approx(6.0)
    assert sz == pytest.approx(80.0)
    assert heading == pytest.approx(math.pi / 2, abs=1e-4)


def test_building_passage_road_preserved_while_underground_stripped() -> None:
    """Non-negative building_passage roads stay while tunnel=yes and layer<0 are stripped."""
    nodes = [
        {"type": "node", "id": 1100, "lat": 3.1480, "lon": 101.6980},
        {"type": "node", "id": 1101, "lat": 3.1480, "lon": 101.6990},
        {"type": "node", "id": 1102, "lat": 3.1485, "lon": 101.6980},
        {"type": "node", "id": 1103, "lat": 3.1485, "lon": 101.6990},
        {"type": "node", "id": 1104, "lat": 3.1490, "lon": 101.6980},
        {"type": "node", "id": 1105, "lat": 3.1490, "lon": 101.6990},
    ]
    ways = [
        {
            "type": "way",
            "id": 1200,
            "nodes": [1100, 1101],
            "tags": {"highway": "secondary", "tunnel": "building_passage", "name": "Jalan Tun Perak"},
        },
        {
            "type": "way",
            "id": 1201,
            "nodes": [1102, 1103],
            "tags": {"highway": "secondary", "tunnel": "building_passage", "layer": "-1", "name": "Deep Passage"},
        },
        {
            "type": "way",
            "id": 1202,
            "nodes": [1104, 1105],
            "tags": {"highway": "primary", "tunnel": "yes", "name": "True Tunnel"},
        },
    ]
    city, _chunks = world_build.build_world_data({"elements": nodes + ways})
    names = {e["name"] for e in city["edges"]}
    assert "Jalan Tun Perak" in names
    assert "Deep Passage" not in names
    assert "True Tunnel" not in names


def test_self_intersecting_building_polygon_repaired_before_intersects() -> None:
    """Bowtie self-intersecting building footprint is repaired cleanly without GEOSException."""
    # Bowtie shape around Bukit Bintang (~30x30 m total) crossing in the middle.
    nodes = [
        {"type": "node", "id": 1300, "lat": 3.1466, "lon": 101.7110},
        {"type": "node", "id": 1301, "lat": 3.1469, "lon": 101.7113},
        {"type": "node", "id": 1302, "lat": 3.1469, "lon": 101.7110},
        {"type": "node", "id": 1303, "lat": 3.1466, "lon": 101.7113},
    ]
    ways = [
        {
            "type": "way",
            "id": 1400,
            "nodes": [1300, 1301, 1302, 1303, 1300],
            "tags": {"building": "yes", "height": "15", "name": "Bowtie Test"},
        }
    ]
    _city, chunks = world_build.build_world_data({"elements": nodes + ways})
    buildings = [b for ch in chunks.values() for b in ch["buildings"]]
    assert len(buildings) == 1
    assert buildings[0]["name"] == "Bowtie Test"
    assert buildings[0]["h"] == pytest.approx(15.0)


def _rect_way_elements(
    way_id: int,
    node_base_id: int,
    cx: float,
    cz: float,
    half_w: float,
    half_d: float,
    tags: dict[str, str],
) -> tuple[list[dict[str, object]], dict[str, object]]:
    """Build synthetic OSM node + closed rectangular way elements around local (cx, cz) metres."""
    corners_xz = [
        (cx - half_w, cz - half_d),
        (cx + half_w, cz - half_d),
        (cx + half_w, cz + half_d),
        (cx - half_w, cz + half_d),
    ]
    nodes = [
        {
            "type": "node",
            "id": node_base_id + idx,
            "lat": world_config.to_lat(z),
            "lon": world_config.to_lon(x),
        }
        for idx, (x, z) in enumerate(corners_xz)
    ]
    ring_ids = [node_base_id + i for i in range(4)] + [node_base_id]
    way = {"type": "way", "id": way_id, "nodes": ring_ids, "tags": tags}
    return nodes, way


def test_building_parts_and_malformed_min_height() -> None:
    """Valid building:part tiers replace >=50% covered parents, fix malformed min_height, and fall back when <50%."""
    elements: list[dict[str, object]] = []

    # Scenario A: 40x40 m parent building at (40, -40) with 2 parts covering 100% of parent footprint.
    n_p1, w_p1 = _rect_way_elements(
        2000,
        20000,
        40.0,
        -40.0,
        20.0,
        20.0,
        {"building": "commercial", "height": "24", "name": "Stepped KL Tower"},
    )
    # Part 1 covers west 24x40 m (60% of parent) with valid min_height 15 < height 60 and hex colour.
    n_c1, w_c1 = _rect_way_elements(
        2001,
        20010,
        32.0,
        -40.0,
        12.0,
        20.0,
        {
            "building:part": "yes",
            "min_height": "15",
            "height": "60",
            "building:colour": "#c8d4dc",
            "building:material": "glass",
            "roof:shape": "flat",
        },
    )
    # Part 2 covers east 16x40 m (40% of parent) with malformed min_height 50 >= height 20.
    n_c2, w_c2 = _rect_way_elements(
        2002,
        20020,
        52.0,
        -40.0,
        8.0,
        20.0,
        {
            "building:part": "yes",
            "min_height": "50",
            "height": "20",
        },
    )
    # Nearby shop node within 12 m of Part 2 eastern wall (x = 60 -> shop at x = 66, z = -40).
    shop_node = {
        "type": "node",
        "id": 20099,
        "lat": world_config.to_lat(-40.0),
        "lon": world_config.to_lon(66.0),
        "tags": {"shop": "convenience", "name": "Kedai Runcit"},
    }

    # Scenario B: 40x40 m parent building at (-80, -40) with tiny 10x10 m part (6.25% < 50% coverage).
    n_p2, w_p2 = _rect_way_elements(
        2100,
        21000,
        -80.0,
        -40.0,
        20.0,
        20.0,
        {"building": "office", "height": "32", "name": "Fallback Parent"},
    )
    n_c3, w_c3 = _rect_way_elements(
        2101,
        21010,
        -80.0,
        -40.0,
        5.0,
        5.0,
        {"building:part": "yes", "height": "48"},
    )

    elements.extend(n_p1 + n_c1 + n_c2 + [shop_node] + n_p2 + n_c3 + [w_p1, w_c1, w_c2, w_p2, w_c3])
    _city, chunks = world_build.build_world_data({"elements": elements})
    buildings = [b for ch in chunks.values() for b in ch["buildings"]]

    stepped = [b for b in buildings if b.get("name") == "Stepped KL Tower"]
    assert len(stepped) == 2
    tall_part = next(b for b in stepped if b["h"] == pytest.approx(60.0))
    assert tall_part.get("minH") == pytest.approx(15.0)
    assert tall_part.get("color") == "#c8d4dc"
    assert tall_part.get("material") == "glass"
    assert tall_part.get("roofShape") == "flat"

    low_part = next(b for b in stepped if b["h"] == pytest.approx(20.0))
    low_min_h = low_part.get("minH", 0.0)
    assert math.isfinite(low_min_h)
    assert 0.0 <= low_min_h < low_part["h"]
    assert low_part.get("hasShops") is True

    fallback = [b for b in buildings if b.get("name") == "Fallback Parent"]
    assert len(fallback) == 1
    assert fallback[0]["h"] == pytest.approx(32.0)


def test_continuous_sidewalks_and_junction_setbacks() -> None:
    """Intersecting primary/secondary roads emit hole-free sidewalks outside roads and finite sa/sb setbacks."""
    from shapely.geometry import LineString, Polygon

    # Build a closed 120x120 m city block loop with extending primary/secondary arms and a signal at (60, 60).
    coords = {
        3001: (20.0, 60.0),
        3002: (60.0, 60.0),
        3003: (180.0, 60.0),
        3004: (220.0, 60.0),
        3005: (60.0, 20.0),
        3006: (60.0, 180.0),
        3007: (60.0, 220.0),
        3008: (180.0, 180.0),
    }
    nodes = [
        {
            "type": "node",
            "id": nid,
            "lat": world_config.to_lat(z),
            "lon": world_config.to_lon(x),
            **({"tags": {"highway": "traffic_signals"}} if nid == 3002 else {}),
        }
        for nid, (x, z) in coords.items()
    ]
    ways = [
        {
            "type": "way",
            "id": 3101,
            "nodes": [3001, 3002, 3003, 3004],
            "tags": {"highway": "primary", "lanes": "4", "name": "Jalan Utama"},
        },
        {
            "type": "way",
            "id": 3102,
            "nodes": [3005, 3002, 3006, 3007],
            "tags": {"highway": "secondary", "lanes": "2", "name": "Jalan Silang"},
        },
        {
            "type": "way",
            "id": 3103,
            "nodes": [3003, 3008, 3006],
            "tags": {"highway": "secondary", "lanes": "2", "name": "Jalan Gelung"},
        },
    ]

    city, chunks = world_build.build_world_data({"elements": nodes + ways})
    assert "0_0" in chunks
    ch = chunks["0_0"]
    assert len(ch["sidewalks"]) >= 2

    # Build slightly inset core road ribbons to verify sidewalks never bridge over road asphalt.
    road_cores = [
        LineString([(p[0], p[2]) for p in e["pts"]]).buffer(max(0.8, e["width"] * 0.5 - 0.6))
        for e in city["edges"]
    ]
    for sw_pts in ch["sidewalks"]:
        assert len(sw_pts) >= 3
        poly = Polygon(sw_pts)
        assert poly.is_valid and not poly.is_empty
        assert len(poly.interiors) == 0
        for rc in road_cores:
            assert poly.intersection(rc).area < 1.0

    # Verify finite sa/sb setbacks on both city edges and chunk road segments, plus signalA/signalB flags.
    assert len(city["edges"]) >= 5
    saw_positive_setback = False
    for edge in city["edges"]:
        edge_len = sum(
            math.hypot(x2 - x1, z2 - z1)
            for (x1, _y1, z1), (x2, _y2, z2) in zip(edge["pts"], edge["pts"][1:])
        )
        sa = edge.get("sa")
        sb = edge.get("sb")
        assert sa is not None and sb is not None
        assert math.isfinite(sa) and math.isfinite(sb)
        assert sa >= 0.0 and sb >= 0.0
        assert sa + sb < edge_len
        if edge["a"] == 3002:
            assert sa > 2.0
            saw_positive_setback = True
        if edge["b"] == 3002:
            assert sb > 2.0
            saw_positive_setback = True
    assert saw_positive_setback

    saw_signal_flag = False
    for seg in ch["roads"]:
        seg_len = sum(
            math.hypot(x2 - x1, z2 - z1)
            for (x1, _y1, z1), (x2, _y2, z2) in zip(seg["pts"], seg["pts"][1:])
        )
        assert seg["sa"] >= 0.0 and seg["sb"] >= 0.0
        assert seg["sa"] + seg["sb"] < seg_len
        if seg.get("signalA") or seg.get("signalB"):
            saw_signal_flag = True
    assert saw_signal_flag


def test_exact_footprint_suppression_preserves_neighbors_and_keeps_1to1_malls() -> None:
    """1:1 malls stay with heroTag, exact hero tower footprints suppress, and 45 m neighbors survive."""
    elements: list[dict[str, object]] = []
    specs = [
        # 1:1 malls that must STAY rendered and colliding with heroTag.
        (4001, 40010, 71.8, 28.1, 35.0, 40.0, {"building": "retail", "height": "28", "name": "Lot 10"}),
        (
            4002,
            40020,
            235.8,
            -261.3,
            60.0,
            50.0,
            {"building": "retail", "height": "30", "name": "Pavilion Kuala Lumpur"},
        ),
        (
            4003,
            40030,
            99.0,
            -1198.8,
            60.0,
            55.0,
            {"building": "yes", "shop": "mall", "height": "30", "name": "Suria KLCC"},
        ),
        # Exact freestanding hero footprints that must be SUPPRESSED.
        (
            4004,
            40040,
            821.4,
            529.7,
            28.0,
            28.0,
            {"building": "office", "height": "453.6", "name": "The Exchange 106"},
        ),
        (
            4005,
            40050,
            -1180.4,
            551.6,
            22.0,
            22.0,
            {
                "building": "office",
                "height": "678.9",
                "name": "Menara Merdeka Maybank",
                "alt_name": "Merdeka 118",
            },
        ),
        (
            4006,
            40060,
            21.2,
            58.4,
            15.0,
            25.0,
            {"building": "train_station", "ref": "MR6", "name": "MR6 Bukit Bintang"},
        ),
        (
            4007,
            40070,
            50.1,
            -1256.7,
            24.0,
            24.0,
            {"building": "office", "height": "451.9", "name": "Menara Berkembar Petronas"},
        ),
        (
            4008,
            40080,
            -838.7,
            -691.8,
            20.0,
            20.0,
            {"building": "yes", "height": "9", "wikipedia": "en:Kuala Lumpur Tower"},
        ),
        (
            4009,
            40090,
            -1864.4,
            -183.0,
            18.0,
            45.0,
            {"building": "public", "building:levels": "4", "name": "Bangunan Sultan Abdul Samad"},
        ),
        # Real neighbors only 45 m away from suppressed hero centroids that MUST survive!
        (
            4010,
            40100,
            821.4 + 45.0,
            529.7,
            10.0,
            10.0,
            {"building": "hotel", "height": "90", "name": "Neighbor TRX Hotel"},
        ),
        (
            4011,
            40110,
            -1180.4 + 45.0,
            551.6,
            10.0,
            10.0,
            {"building": "commercial", "height": "40", "name": "Neighbor Merdeka Annex"},
        ),
    ]
    for wid, nbase, cx, cz, hw, hd, tags in specs:
        nds, way = _rect_way_elements(wid, nbase, cx, cz, hw, hd, tags)
        elements.extend(nds)
        elements.append(way)

    city, chunks = world_build.build_world_data({"elements": elements})
    buildings = [b for ch in chunks.values() for b in ch["buildings"]]
    by_name = {b.get("name"): b for b in buildings if b.get("name")}

    assert "Lot 10" in by_name and by_name["Lot 10"].get("heroTag") == "lot10"
    assert (
        "Pavilion Kuala Lumpur" in by_name
        and by_name["Pavilion Kuala Lumpur"].get("heroTag") == "pavilion"
    )
    assert "Suria KLCC" in by_name and by_name["Suria KLCC"].get("heroTag") == "suria_klcc"

    assert "Neighbor TRX Hotel" in by_name
    assert "Neighbor Merdeka Annex" in by_name

    for suppressed_name in (
        "The Exchange 106",
        "Menara Merdeka Maybank",
        "MR6 Bukit Bintang",
        "Menara Berkembar Petronas",
        "Bangunan Sultan Abdul Samad",
    ):
        assert suppressed_name not in by_name
    # Unnamed KL Tower base must also be suppressed.
    assert not any(
        math.hypot(b["pts"][0][0] - (-838.7), b["pts"][0][1] - (-691.8)) < 35.0 for b in buildings
    )

    hero_colliders = city.get("heroColliders")
    assert isinstance(hero_colliders, list) and len(hero_colliders) >= 5
    collider_ids = {hc["id"] for hc in hero_colliders}
    assert {"kl_tower", "merdeka_118", "trx", "sultan_abdul_samad"}.issubset(collider_ids)
    assert any(cid.startswith("petronas") for cid in collider_ids)


def test_bus_stop_tree_and_station_props_emitted() -> None:
    """OSM bus_stop, tree, and station nodes deduplicate, snap bus_stop to kerb, and carry station name."""
    nodes = [
        {"type": "node", "id": 5001, "lat": world_config.to_lat(20.0), "lon": world_config.to_lon(10.0)},
        {"type": "node", "id": 5002, "lat": world_config.to_lat(20.0), "lon": world_config.to_lon(150.0)},
        # Two duplicate bus stops 6 m apart beside the road (z = 29, road centerline at z = 20).
        {
            "type": "node",
            "id": 5010,
            "lat": world_config.to_lat(29.0),
            "lon": world_config.to_lon(60.0),
            "tags": {"highway": "bus_stop", "name": "KL86 Bukit Bintang"},
        },
        {
            "type": "node",
            "id": 5011,
            "lat": world_config.to_lat(29.5),
            "lon": world_config.to_lon(65.0),
            "tags": {"highway": "bus_stop", "name": "KL86 Bukit Bintang Platform"},
        },
        # Two duplicate trees 2 m apart + one distinct tree 25 m away (well off road asphalt).
        {
            "type": "node",
            "id": 5020,
            "lat": world_config.to_lat(42.0),
            "lon": world_config.to_lon(40.0),
            "tags": {"natural": "tree"},
        },
        {
            "type": "node",
            "id": 5021,
            "lat": world_config.to_lat(42.5),
            "lon": world_config.to_lon(41.5),
            "tags": {"natural": "tree"},
        },
        {
            "type": "node",
            "id": 5022,
            "lat": world_config.to_lat(42.0),
            "lon": world_config.to_lon(70.0),
            "tags": {"natural": "tree"},
        },
        # Two duplicate station/stop entrances 15 m apart (< 35 m dedup threshold).
        {
            "type": "node",
            "id": 5030,
            "lat": world_config.to_lat(35.0),
            "lon": world_config.to_lon(110.0),
            "tags": {"railway": "station", "name": "Bukit Bintang MRT"},
        },
        {
            "type": "node",
            "id": 5031,
            "lat": world_config.to_lat(36.0),
            "lon": world_config.to_lon(122.0),
            "tags": {"railway": "stop", "name": "Bukit Bintang MRT Stop"},
        },
    ]
    ways = [
        {
            "type": "way",
            "id": 5100,
            "nodes": [5001, 5002],
            "tags": {"highway": "primary", "lanes": "4", "name": "Jalan Bukit Bintang"},
        }
    ]

    city, chunks = world_build.build_world_data({"elements": nodes + ways})
    all_props = [p for ch in chunks.values() for p in ch["props"]]
    bus_props = [p for p in all_props if p["kind"] == "bus_stop"]
    tree_props = [p for p in all_props if p["kind"] == "tree"]
    station_props = [p for p in all_props if p["kind"] == "station"]

    assert len(bus_props) == 1
    assert len(tree_props) == 2
    assert len(station_props) == 1

    road_half_w = city["edges"][0]["width"] * 0.5
    # Bus stop must snap cleanly to the road kerb (~half_w + 1.2 m from road centerline z = 20).
    dist_from_centerline = abs(bus_props[0]["z"] - 20.0)
    assert road_half_w + 0.3 <= dist_from_centerline <= road_half_w + 2.8

    assert station_props[0].get("name") == "Bukit Bintang MRT"
    assert city.get("busStops") == bus_props
    assert city.get("stations") == station_props


def test_compiled_kl_binaries_stay_under_budget() -> None:
    """Compiled city.bin + blocks.bin stay < 2.8 MB, 0_0 is first, anchors align, and sidewalks cover BB & KLCC."""
    from shapely.geometry import Polygon

    city_path = ROOT / "public" / "world" / "city.bin"
    blocks_path = ROOT / "public" / "world" / "blocks.bin"
    cache_path = ROOT / ".cache" / "osm" / "kl_raw.json"

    assert city_path.exists() and blocks_path.exists()
    combined_bytes = city_path.stat().st_size + blocks_path.stat().st_size
    assert combined_bytes < int(2.8 * 1024 * 1024)

    city = json.loads(gzip.decompress(city_path.read_bytes()).decode("utf-8"))
    blob = blocks_path.read_bytes()
    magic, index_len = struct.unpack_from("<II", blob, 0)
    assert magic == 0x31574C4B
    index = json.loads(blob[8 : 8 + index_len].decode("utf-8"))
    assert index[0][0] == "0_0"

    chunks: dict[str, dict[str, object]] = {}
    offset = 8 + index_len
    for key, byte_len in index:
        chunks[key] = json.loads(gzip.decompress(blob[offset : offset + byte_len]).decode("utf-8"))
        offset += byte_len

    # Bukit Bintang (0_0) and KLCC (0_-4 / 0_-5) chunks must have hole-free continuous sidewalks.
    for required_key in ("0_0", "0_-4"):
        assert required_key in chunks
        sws = chunks[required_key]["sidewalks"]
        assert isinstance(sws, list) and len(sws) >= 2
        for pts in sws:
            poly = Polygon(pts)
            assert poly.is_valid and len(poly.interiors) == 0

    assert len(city.get("busStops", [])) >= 10
    assert len(city.get("stations", [])) >= 5
    assert len(city.get("heroColliders", [])) >= 5

    # Verify trx and merdeka_118 landmark anchors sit within 10 m of real OSM footprints in kl_raw.json.
    assert cache_path.exists()
    raw = json.loads(cache_path.read_text(encoding="utf-8"))
    nodes_xy = {
        el["id"]: (world_config.to_x(el["lon"]), world_config.to_z(el["lat"]))
        for el in raw["elements"]
        if el.get("type") == "node" and "lat" in el and "lon" in el
    }
    osm_centroids: dict[str, tuple[float, float]] = {}
    for el in raw["elements"]:
        if el.get("type") != "way":
            continue
        tags = el.get("tags") or {}
        if "building" not in tags:
            continue
        label = " ".join(
            str(tags.get(k, "")) for k in ("name", "name:en", "alt_name", "old_name")
        ).lower()
        pts = [nodes_xy[nid] for nid in el.get("nodes", []) if nid in nodes_xy]
        if len(pts) < 4:
            continue
        poly = Polygon(pts)
        if not poly.is_valid:
            poly = poly.buffer(0)
        if "the exchange 106" in label and poly.area > 1500:
            osm_centroids["trx"] = (poly.centroid.x, poly.centroid.y)
        elif ("merdeka 118" in label and "mosque" not in label and tags.get("wikidata") == "Q7969454") or (
            tags.get("building:levels") == "118"
        ):
            osm_centroids["merdeka_118"] = (poly.centroid.x, poly.centroid.y)

    assert "trx" in osm_centroids and "merdeka_118" in osm_centroids
    lm_by_id = {lm["id"]: lm for lm in city["landmarks"]}
    for lid, (ox, oz) in osm_centroids.items():
        dist = math.hypot(lm_by_id[lid]["x"] - ox, lm_by_id[lid]["z"] - oz)
        assert dist < 10.0, f"{lid} anchor drifted {dist:.2f} m from real OSM centroid"


