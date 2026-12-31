"""Fetch Kuala Lumpur OpenStreetMap geometry from Overpass API and cache locally."""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

import requests

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))

from config import BOUNDS_GEO  # noqa: E402

CACHE_PATH = ROOT / ".cache" / "osm" / "kl_raw.json"

OVERPASS_ENDPOINTS: list[str] = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://lz4.overpass-api.de/api/interpreter",
]


def build_overpass_query(bounds: dict[str, float]) -> str:
    """Build Overpass QL query fetching 1:1 KL streets, parts, plazas, transit, trees, and shops."""
    s = bounds["minLat"]
    w = bounds["minLon"]
    n = bounds["maxLat"]
    e = bounds["maxLon"]
    return (
        "[out:json][timeout:180];\n"
        "(\n"
        f'  way["highway"]({s},{w},{n},{e});\n'
        f'  way["highway"~"pedestrian|footway"]["area"="yes"]({s},{w},{n},{e});\n'
        f'  way["place"="square"]({s},{w},{n},{e});\n'
        f'  way["railway"="monorail"]({s},{w},{n},{e});\n'
        f'  way["building"]({s},{w},{n},{e});\n'
        f'  relation["building"]({s},{w},{n},{e});\n'
        f'  way["building:part"]({s},{w},{n},{e});\n'
        f'  relation["building:part"]({s},{w},{n},{e});\n'
        f'  way["natural"="water"]({s},{w},{n},{e});\n'
        f'  relation["natural"="water"]({s},{w},{n},{e});\n'
        f'  way["waterway"~"river|riverbank|canal"]({s},{w},{n},{e});\n'
        f'  relation["waterway"~"riverbank|river"]({s},{w},{n},{e});\n'
        f'  way["leisure"~"park|garden"]({s},{w},{n},{e});\n'
        f'  relation["leisure"~"park|garden"]({s},{w},{n},{e});\n'
        f'  way["landuse"~"grass|forest|recreation_ground"]({s},{w},{n},{e});\n'
        f'  node["highway"="traffic_signals"]({s},{w},{n},{e});\n'
        f'  node["highway"="bus_stop"]({s},{w},{n},{e});\n'
        f'  node["railway"~"station|stop"]({s},{w},{n},{e});\n'
        f'  node["natural"="tree"]({s},{w},{n},{e});\n'
        f'  node["shop"]({s},{w},{n},{e});\n'
        f'  node["amenity"~"restaurant|cafe|fast_food|clinic|pharmacy|bank"]({s},{w},{n},{e});\n'
        ");\n"
        "(._;>>;);\n"
        "out body;\n"
    )


def _is_valid_cache(path: Path) -> bool:
    if not path.exists() or path.stat().st_size < 1024:
        return False
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return isinstance(data.get("elements"), list) and len(data["elements"]) > 1000
    except Exception:
        return False


def fetch_osm(force: bool = False, timeout_s: int = 180) -> dict[str, Any]:
    """Fetch OSM JSON with mirror fallbacks and retries, saving to CACHE_PATH."""
    if not force and _is_valid_cache(CACHE_PATH):
        data = json.loads(CACHE_PATH.read_text(encoding="utf-8"))
        print(f"Using cached OSM JSON: {CACHE_PATH} ({len(data['elements'])} elements)")
        return data

    query = build_overpass_query(BOUNDS_GEO)
    headers = {"User-Agent": "rempit-kl-world-builder/0.1 (offline static compiler)"}
    last_err: Exception | None = None

    for attempt in range(2):
        for url in OVERPASS_ENDPOINTS:
            print(f"Fetching KL OSM from {url} (attempt {attempt + 1})...", flush=True)
            try:
                resp = requests.post(
                    url,
                    data={"data": query},
                    headers=headers,
                    timeout=timeout_s,
                )
                resp.raise_for_status()
                payload = resp.json()
                elements = payload.get("elements")
                if not isinstance(elements, list) or len(elements) < 1000:
                    raise RuntimeError(f"Unexpected Overpass payload size: {len(elements or [])}")

                CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
                tmp_path = CACHE_PATH.with_suffix(".json.tmp")
                tmp_path.write_text(json.dumps(payload), encoding="utf-8")
                tmp_path.replace(CACHE_PATH)
                size_mb = CACHE_PATH.stat().st_size / (1024 * 1024)
                print(
                    f"Saved {len(elements)} OSM elements to {CACHE_PATH} ({size_mb:.2f} MB)",
                    flush=True,
                )
                return payload
            except Exception as exc:
                last_err = exc
                print(f"  Mirror failed ({url}): {exc}", flush=True)
                time.sleep(2.0 * (attempt + 1))

    raise RuntimeError(f"All Overpass mirrors failed. Last error: {last_err}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch KL OSM geometry via Overpass API.")
    parser.add_argument("--force", action="store_true", help="Re-fetch even if cache exists.")
    parser.add_argument("--timeout", type=int, default=180, help="HTTP timeout per mirror.")
    args = parser.parse_args()
    fetch_osm(force=args.force, timeout_s=args.timeout)


if __name__ == "__main__":
    main()
