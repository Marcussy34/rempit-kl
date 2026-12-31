"""Shared projection constants, KL bounds, districts, landmarks, hubs, and routes."""

from __future__ import annotations

import math
from typing import Any

# Bukit Bintang crossing (Jalan Bukit Bintang x Jalan Sultan Ismail) as world (0, 0).
ORIGIN: dict[str, float] = {"lat": 3.1466, "lon": 101.7113}

# Playable KL core (~3.7 km east-west x 3.5 km north-south), offset northwest of origin.
BOUNDS_GEO: dict[str, float] = {
    "minLon": 101.6890,
    "maxLon": 101.7225,
    "minLat": 3.1360,
    "maxLat": 3.1675,
}

CHUNK_SIZE: int = 300
DEG_LAT_M: float = 110574.0
DEG_LON_M: float = math.cos(math.radians(ORIGIN["lat"])) * 111320.0


def to_x(lon: float) -> float:
    """Project longitude to local metres (+x east)."""
    return (lon - ORIGIN["lon"]) * DEG_LON_M


def to_z(lat: float) -> float:
    """Project latitude to local metres (+z south)."""
    return (ORIGIN["lat"] - lat) * DEG_LAT_M


def to_lon(x: float) -> float:
    """Invert local +x metres back to longitude."""
    return ORIGIN["lon"] + x / DEG_LON_M


def to_lat(z: float) -> float:
    """Invert local +z metres back to latitude."""
    return ORIGIN["lat"] - z / DEG_LAT_M


# Since +z points south, maxLat maps to minZ and minLat maps to maxZ.
BOUNDS_M: dict[str, float] = {
    "minX": to_x(BOUNDS_GEO["minLon"]),
    "maxX": to_x(BOUNDS_GEO["maxLon"]),
    "minZ": to_z(BOUNDS_GEO["maxLat"]),
    "maxZ": to_z(BOUNDS_GEO["minLat"]),
}

# Ordered district bounding boxes (lat_min, lat_max, lon_min, lon_max).
# Smaller specialty zones come first so they override broader parent districts.
DISTRICT_BOXES: list[tuple[str, float, float, float, float]] = [
    ("jalan_alor", 3.1449, 3.1466, 101.7073, 101.7105),
    ("bukit_bintang", 3.1426, 3.1508, 101.7065, 101.7160),
    ("klcc", 3.1520, 3.1628, 101.7082, 101.7218),
    ("trx", 3.1370, 3.1456, 101.7155, 101.7225),
    ("kampung_baru", 3.1574, 3.1675, 101.7000, 101.7105),
    ("heritage", 3.1388, 3.1538, 101.6890, 101.7032),
]

# Elevated KL Monorail target deck height (metres above flat street plane).
MONORAIL_HEIGHT_M: float = 7.5

# Standard elevated road deck height and smooth ramp transition length.
BRIDGE_DECK_HEIGHT_M: float = 6.0
BRIDGE_RAMP_LEN_M: float = 50.0

# Sculpted Bukit Nanas metadata for Menara KL skyline anchor.
BUKIT_NANAS_HILL: dict[str, float] = {
    "lat": 3.1528,
    "lon": 101.7038,
    "radius": 180.0,
    "peakY": 28.0,
}

# Curated KL civic and public landmark anchors matching LandmarkAnchor in types.ts.
LANDMARKS_GEO: list[dict[str, Any]] = [
    {
        "id": "petronas",
        "name": "Petronas Twin Towers",
        "nameBm": "Menara Berkembar Petronas",
        "lat": 3.1579,
        "lon": 101.7116,
        "y": 0.0,
        "radius": 95.0,
        "district": "klcc",
        "photoPoints": 300,
    },
    {
        "id": "kl_tower",
        "name": "KL Tower",
        "nameBm": "Menara KL",
        "lat": 3.1528,
        "lon": 101.7038,
        "y": 28.0,
        "radius": 70.0,
        "district": "city",
        "photoPoints": 280,
    },
    {
        "id": "merdeka_118",
        "name": "Merdeka 118",
        "nameBm": "Menara Merdeka 118",
        "lat": 3.14161,
        "lon": 101.70068,
        "y": 0.0,
        "radius": 85.0,
        "district": "heritage",
        "photoPoints": 300,
    },
    {
        "id": "trx",
        "name": "TRX Exchange 106",
        "nameBm": "TRX Exchange 106",
        "lat": 3.14181,
        "lon": 101.71869,
        "y": 0.0,
        "radius": 75.0,
        "district": "trx",
        "photoPoints": 260,
    },
    {
        "id": "bukit_bintang",
        "name": "Bukit Bintang Crossing",
        "nameBm": "Simpang Bukit Bintang",
        "lat": 3.1466,
        "lon": 101.7113,
        "y": 0.0,
        "radius": 45.0,
        "district": "bukit_bintang",
        "photoPoints": 200,
    },
    {
        "id": "cube_10",
        "name": "Cube 10",
        "nameBm": "Cube 10",
        "lat": 3.1462,
        "lon": 101.7117,
        "y": 0.0,
        "radius": 38.0,
        "district": "bukit_bintang",
        "photoPoints": 180,
    },
    {
        "id": "bintang_pavilion",
        "name": "Bintang Pavilion",
        "nameBm": "Bintang Pavilion",
        "lat": 3.1489,
        "lon": 101.7133,
        "y": 0.0,
        "radius": 52.0,
        "district": "bukit_bintang",
        "photoPoints": 220,
    },
    {
        "id": "jalan_alor",
        "name": "Jalan Alor",
        "nameBm": "Jalan Alor",
        "lat": 3.1456,
        "lon": 101.7090,
        "y": 0.0,
        "radius": 40.0,
        "district": "jalan_alor",
        "photoPoints": 200,
    },
    {
        "id": "dataran_merdeka",
        "name": "Dataran Merdeka",
        "nameBm": "Dataran Merdeka",
        "lat": 3.1488,
        "lon": 101.6937,
        "y": 0.0,
        "radius": 85.0,
        "district": "heritage",
        "photoPoints": 250,
    },
    {
        "id": "petaling_street",
        "name": "Petaling Street",
        "nameBm": "Jalan Petaling",
        "lat": 3.1440,
        "lon": 101.6976,
        "y": 0.0,
        "radius": 45.0,
        "district": "heritage",
        "photoPoints": 200,
    },
    {
        "id": "saloma_link",
        "name": "Saloma Link",
        "nameBm": "Pintasan Saloma",
        "lat": 3.1588,
        "lon": 101.7069,
        "y": 0.0,
        "radius": 48.0,
        "district": "kampung_baru",
        "photoPoints": 240,
    },
    {
        "id": "kampung_baru",
        "name": "Kampung Baru",
        "nameBm": "Kampung Baru",
        "lat": 3.1620,
        "lon": 101.7060,
        "y": 0.0,
        "radius": 80.0,
        "district": "kampung_baru",
        "photoPoints": 220,
    },
    {
        "id": "klcc_park",
        "name": "KLCC Park",
        "nameBm": "Taman KLCC",
        "lat": 3.1560,
        "lon": 101.7145,
        "y": 0.0,
        "radius": 95.0,
        "district": "klcc",
        "photoPoints": 210,
    },
]

# Interactive street hubs matching HubSpot in src/core/types.ts.
HUBS_GEO: list[dict[str, Any]] = [
    {
        "id": "mamak_bb",
        "kind": "mamak",
        "name": "Mamak Simpang Bintang",
        "lat": 3.146909,
        "lon": 101.710657,
        "heading": 1.46,
        "district": "bukit_bintang",
    },
    {
        "id": "mamak_kgbaru",
        "kind": "mamak",
        "name": "Nasi Lemak Kampung Baru",
        "lat": 3.162285,
        "lon": 101.705616,
        "heading": -2.27,
        "district": "kampung_baru",
    },
    {
        "id": "mamak_klcc",
        "kind": "mamak",
        "name": "Mamak Corner Jalan Ampang",
        "lat": 3.159200,
        "lon": 101.714100,
        "heading": 0.48,
        "district": "klcc",
    },
    {
        "id": "mamak_petaling",
        "kind": "mamak",
        "name": "Kopitiam Petaling",
        "lat": 3.144445,
        "lon": 101.698000,
        "heading": 3.14,
        "district": "heritage",
    },
    {
        "id": "bengkel_bb",
        "kind": "bengkel",
        "name": "Bengkel Pak Din",
        "lat": 3.1444,
        "lon": 101.7118,
        "heading": 1.57,
        "district": "bukit_bintang",
    },
    {
        "id": "bengkel_kgbaru",
        "kind": "bengkel",
        "name": "Bengkel Kilat Kampung Baru",
        "lat": 3.1609,
        "lon": 101.7042,
        "heading": 0.0,
        "district": "kampung_baru",
    },
    {
        "id": "bengkel_pudu",
        "kind": "bengkel",
        "name": "Bengkel Jalan Pudu",
        "lat": 3.1427,
        "lon": 101.7052,
        "heading": -1.2,
        "district": "city",
    },
    {
        "id": "tapau_alor",
        "kind": "tapau",
        "name": "Jalan Alor Wok Stall",
        "lat": 3.145997,
        "lon": 101.708951,
        "heading": 0.67,
        "district": "jalan_alor",
    },
    {
        "id": "tapau_changkat",
        "kind": "tapau",
        "name": "Changkat Night Stall",
        "lat": 3.147398,
        "lon": 101.708299,
        "heading": 1.15,
        "district": "bukit_bintang",
    },
    {
        "id": "sprint_bb_start",
        "kind": "sprint",
        "name": "Night Street Sprint Start",
        "lat": 3.1466,
        "lon": 101.7113,
        "heading": 0.65,
        "district": "bukit_bintang",
    },
]

# Curated AES speed traps along major KL corridors (snapped to road edges during build).
CAMERAS_GEO: list[dict[str, Any]] = [
    {
        "id": "aes_ampang_1",
        "name": "AES Jalan Ampang",
        "lat": 3.1591,
        "lon": 101.7155,
        "heading": 1.25,
        "speed": 60,
        "nameHint": "jalan ampang",
        "elevated": False,
    },
    {
        "id": "aes_akleh_1",
        "name": "AES AKLEH Viaduct",
        "lat": 3.1586,
        "lon": 101.7096,
        "heading": 1.4,
        "speed": 80,
        "nameHint": "ampang - kuala lumpur",
        "elevated": True,
    },
    {
        "id": "aes_tun_razak_1",
        "name": "AES Jalan Tun Razak",
        "lat": 3.1475,
        "lon": 101.7192,
        "heading": 0.0,
        "speed": 70,
        "nameHint": "jalan tun razak",
        "elevated": False,
    },
    {
        "id": "aes_sultan_ismail_1",
        "name": "AES Jalan Sultan Ismail",
        "lat": 3.1518,
        "lon": 101.7072,
        "heading": -0.8,
        "speed": 60,
        "nameHint": "jalan sultan ismail",
        "elevated": False,
    },
    {
        "id": "aes_pudu_1",
        "name": "AES Jalan Pudu",
        "lat": 3.1436,
        "lon": 101.7044,
        "heading": 1.9,
        "speed": 50,
        "nameHint": "jalan pudu",
        "elevated": False,
    },
    {
        "id": "aes_raja_chulan_1",
        "name": "AES Jalan Raja Chulan",
        "lat": 3.1499,
        "lon": 101.7088,
        "heading": 1.15,
        "speed": 50,
        "nameHint": "jalan raja chulan",
        "elevated": False,
    },
]

# Sprint and Tapau Express routes matching RouteDef in src/core/types.ts.
ROUTES_GEO: list[dict[str, Any]] = [
    {
        "id": "night_street_sprint",
        "kind": "sprint",
        "name": "Night Street Sprint: Bukit Bintang to AKLEH",
        "reward": 450,
        "parSeconds": 95,
        "pts": [
            (3.1466, 101.7113),  # Bukit Bintang Crossing
            (3.1490, 101.7135),  # Bintang Pavilion
            (3.1528, 101.7165),  # Jalan Kia Peng / Tun Razak side
            (3.1568, 101.7176),  # Jalan Ampang east
            (3.1592, 101.7138),  # Jalan Ampang / KLCC
            (3.1586, 101.7092),  # AKLEH corridor
            (3.1552, 101.7064),  # Jalan Sultan Ismail north
            (3.1506, 101.7082),  # Raja Chulan junction
            (3.1466, 101.7113),  # Finish Bukit Bintang Crossing
        ],
    },
    {
        "id": "tapau_alor_klcc",
        "kind": "tapau",
        "name": "Tapau Express: Jalan Alor to KLCC",
        "reward": 220,
        "parSeconds": 75,
        "pts": [
            (3.1456, 101.7090),
            (3.1466, 101.7113),
            (3.1489, 101.7133),
            (3.1536, 101.7139),
            (3.1562, 101.7145),
        ],
    },
    {
        "id": "tapau_alor_kgbaru",
        "kind": "tapau",
        "name": "Tapau Express: Jalan Alor to Kampung Baru",
        "reward": 260,
        "parSeconds": 90,
        "pts": [
            (3.1456, 101.7090),
            (3.1495, 101.7089),
            (3.1544, 101.7062),
            (3.1588, 101.7069),
            (3.1620, 101.7060),
        ],
    },
    {
        "id": "tapau_bb_merdeka",
        "kind": "tapau",
        "name": "Tapau Express: Bukit Bintang to Merdeka 118",
        "reward": 240,
        "parSeconds": 85,
        "pts": [
            (3.1466, 101.7113),
            (3.1438, 101.7076),
            (3.1434, 101.7024),
            (3.1413, 101.7007),
        ],
    },
]

# Curated fallback alignment for KL Monorail (south Hang Tuah through Chow Kit edge).
MONORAIL_FALLBACK_GEO: list[tuple[float, float]] = [
    (3.1398, 101.7062),  # Hang Tuah
    (3.1429, 101.7094),  # Imbi
    (3.1450, 101.7107),  # Jalan Imbi approach
    (3.1466, 101.7113),  # Bukit Bintang station crossing
    (3.1494, 101.7099),  # Jalan Sultan Ismail
    (3.1508, 101.7090),  # Raja Chulan
    (3.1536, 101.7068),  # Bukit Nanas bend
    (3.1563, 101.7045),  # Bukit Nanas station
    (3.1592, 101.7016),  # Medan Tuanku
    (3.1636, 101.6996),  # Chow Kit approach
    (3.1670, 101.6986),  # North boundary exit
]
