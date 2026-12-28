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
    "TRX": (3.1422, 101.7189),
    "Merdeka 118": (3.1413, 101.7007),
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


