#!/usr/bin/env python3
"""Download CC0 Poly Haven PBR scans and build botanical cutout sheets.

Outputs:
  public/scan/hi/{name}.webp, {name}.n.webp, {name}.r.webp (1024 px)
  public/scan/lo/{name}.webp, {name}.n.webp, {name}.r.webp (512 px)
  public/scan/hi/{leaves,palm}.webp, {leaves,palm}.a.webp  (512 px)
  public/scan/lo/{leaves,palm}.webp, {leaves,palm}.a.webp  (256 px)

Raw Poly Haven JPG downloads are cached under .cache/scans/<asset_id>/ so
subsequent runs work offline and finish in seconds.
"""

from __future__ import annotations

import json
import math
import os
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / ".cache" / "scans"
OUT_DIR = ROOT / "public" / "scan"
HI_DIR = OUT_DIR / "hi"
LO_DIR = OUT_DIR / "lo"
USER_AGENT = "rempit-kl/1.0"
MAX_TOTAL_BYTES = int(7.5 * 1024 * 1024)

# Exact CC0 Poly Haven asset IDs mapped to local scan names.
POLYHAVEN_ASSETS: list[tuple[str, str]] = [
    ("asphalt", "asphalt_04"),
    ("brick_pave", "brick_pavement_02"),
    ("pavers", "concrete_tiles_02"),
    ("concrete", "brushed_concrete_03"),
    ("plaster", "clay_plaster"),
    ("brick_wall", "brick_wall_04"),
    ("roof_tile", "clay_roof_tiles_02"),
    ("zinc_roof", "corrugated_iron_02"),
    ("bark", "bark_brown_02"),
    ("grass", "grass_ground"),
]

# Output suffix paired with Poly Haven JSON key aliases (case-preserving priority).
MAP_SPECS: list[tuple[str, tuple[str, ...]]] = [
    ("", ("Diffuse", "diff", "col", "Color")),
    (".n", ("nor_gl", "Normal", "nor_dx")),
    (".r", ("Rough", "rough")),
]


def fetch_bytes(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=45) as resp:
        return resp.read()


def resolve_map_url(files_json: dict, aliases: tuple[str, ...]) -> tuple[str, str, str]:
    for key in aliases:
        node = files_json.get(key)
        if not isinstance(node, dict):
            continue
        res_node = node.get("1k") or node.get("2k")
        if not isinstance(res_node, dict):
            continue
        for fmt in ("jpg", "png"):
            entry = res_node.get(fmt)
            if isinstance(entry, dict) and isinstance(entry.get("url"), str):
                return key, fmt, entry["url"]
    avail = sorted(k for k, v in files_json.items() if isinstance(v, dict) and "1k" in v)
    raise KeyError(f"Could not find 1k map for aliases {aliases}. Available: {avail}")


def download_asset(asset_id: str) -> dict[str, Path]:
    asset_dir = CACHE_DIR / asset_id
    asset_dir.mkdir(parents=True, exist_ok=True)
    meta_path = asset_dir / "files.json"

    paths: dict[str, Path] = {}
    all_cached = True
    for suffix, _ in MAP_SPECS:
        tag = "diffuse" if suffix == "" else ("nor_gl" if suffix == ".n" else "rough")
        found = None
        for ext in ("jpg", "png"):
            cand = asset_dir / f"{tag}.{ext}"
            if cand.exists() and cand.stat().st_size > 1024:
                found = cand
                break
        if found is None:
            all_cached = False
        else:
            paths[suffix] = found

    if all_cached:
        return paths

    if meta_path.exists() and meta_path.stat().st_size > 10:
        files_json = json.loads(meta_path.read_text(encoding="utf-8"))
    else:
        url = f"https://api.polyhaven.com/files/{asset_id}"
        print(f"Fetching metadata for {asset_id} ...")
        raw = fetch_bytes(url)
        meta_path.write_bytes(raw)
        files_json = json.loads(raw.decode("utf-8"))

    for suffix, aliases in MAP_SPECS:
        if suffix in paths:
            continue
        tag = "diffuse" if suffix == "" else ("nor_gl" if suffix == ".n" else "rough")
        key, fmt, dl_url = resolve_map_url(files_json, aliases)
        dst = asset_dir / f"{tag}.{fmt}"
        print(f"  Downloading {asset_id} [{key} 1k {fmt}] ...")
        data = fetch_bytes(dl_url)
        dst.write_bytes(data)
        paths[suffix] = dst
    return paths


def encode_webp_from_file(src: Path, dst: Path, size: int, quality: int) -> int:
    dst.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "cwebp",
            "-quiet",
            "-resize",
            str(size),
            str(size),
            "-q",
            str(quality),
            "-m",
            "5",
            str(src),
            "-o",
            str(dst),
        ],
        check=True,
    )
    return dst.stat().st_size


def encode_webp_from_rgb(rgb: np.ndarray, dst: Path, quality: int, resize: int | None = None) -> int:
    dst.parent.mkdir(parents=True, exist_ok=True)
    h, w, _ = rgb.shape
    data = np.clip(rgb, 0, 255).astype(np.uint8)
    with tempfile.NamedTemporaryFile(suffix=".ppm", delete=False) as tmp:
        tmp_path = tmp.name
        tmp.write(f"P6\n{w} {h}\n255\n".encode("ascii"))
        tmp.write(data.tobytes())
    try:
        cmd = ["cwebp", "-quiet", "-q", str(quality), "-m", "5"]
        if resize is not None and resize != w:
            cmd.extend(["-resize", str(resize), str(resize)])
        cmd.extend([tmp_path, "-o", str(dst)])
        subprocess.run(cmd, check=True)
    finally:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)
    return dst.stat().st_size


def dilate_rgb_from_alpha(rgb: np.ndarray, alpha: np.ndarray, passes: int = 12) -> np.ndarray:
    """Bleed foreground foliage RGB outward into transparent pixels without edge wrap."""
    out = rgb.copy()
    mask = alpha > 0.12
    for _ in range(passes):
        if mask.all():
            break
        # Pad with zeros/False so top/bottom/side pixels never wrap onto opposite borders.
        p_mask = np.pad(mask, 1, mode="constant", constant_values=False)
        p_out = np.pad(out, ((1, 1), (1, 1), (0, 0)), mode="constant", constant_values=0.0)
        h, w = mask.shape
        acc = np.zeros_like(out)
        cnt = np.zeros(mask.shape, dtype=np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            sm = p_mask[1 + dy : 1 + dy + h, 1 + dx : 1 + dx + w]
            sc = p_out[1 + dy : 1 + dy + h, 1 + dx : 1 + dx + w]
            acc += sc * sm[..., None]
            cnt += sm
        fill = (~mask) & (cnt > 0)
        if not fill.any():
            break
        out[fill] = acc[fill] / cnt[fill, None]
        mask = mask | fill
    return out


def stamp_leaflet(
    rgb: np.ndarray,
    alpha: np.ndarray,
    cx: float,
    cy: float,
    length: float,
    width: float,
    angle: float,
    base_col: np.ndarray,
    tip_col: np.ndarray,
    curve: float = 0.0,
) -> None:
    """Stamp an anti-aliased pointed tropical leaflet with central midrib and venation."""
    h, w, _ = rgb.shape
    pad = int(max(length, width) * 1.35) + 3
    x0 = max(0, int(cx) - pad)
    x1 = min(w, int(cx) + pad + 1)
    y0 = max(0, int(cy) - pad)
    y1 = min(h, int(cy) + pad + 1)
    if x1 <= x0 or y1 <= y0:
        return

    yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    dx = xx - cx
    dy = yy - cy
    ca = math.cos(-angle)
    sa = math.sin(-angle)
    # Local coords: u runs from base (0) to tip (length), v is across blade.
    u = dx * ca - dy * sa + length * 0.5
    v = dx * sa + dy * ca
    t = u / max(1e-3, length)
    # Subtle banana/arch bend along leaflet length.
    v_bent = v - curve * length * (t - 0.5) ** 2

    # Smooth ovate leaf width profile with sharp pointed tip and tapered petiole base.
    tc = np.clip(t, 0.0, 1.0)
    half_w = width * 0.5 * (np.maximum(0.0, np.sin(tc * math.pi)) ** 0.72) * (1.0 - 0.25 * tc)
    in_len = (t >= -0.02) & (t <= 1.02)
    edge_dist = np.abs(v_bent) - half_w
    # Smooth 1.2 px anti-aliased silhouette.
    cov = np.clip(0.5 - edge_dist / 1.25, 0.0, 1.0) * in_len
    end_fade = np.clip(np.minimum(t / 0.06, (1.0 - t) / 0.08), 0.0, 1.0)
    cov *= end_fade

    active = cov > 0.02
    if not active.any():
        return

    # Subtle midrib highlight, chevron lateral veins, and rounded cross-section shading.
    midrib = np.exp(-((v_bent / max(0.8, width * 0.085)) ** 2))
    vein_phase = np.sin((tc * 11.0 - np.abs(v_bent) / max(1.0, width) * 3.8) * math.pi * 2.0)
    veins = np.clip(vein_phase, 0.0, 1.0) ** 6 * np.clip(1.0 - np.abs(v_bent) / np.maximum(half_w, 1.0), 0.0, 1.0)
    edge_ao = 0.80 + 0.22 * np.clip(1.0 - np.abs(v_bent) / np.maximum(half_w, 1.0), 0.0, 1.0)
    crown = 0.90 + 0.16 * np.sin(tc * math.pi)
    col = base_col[None, None, :] * (1.0 - tc[..., None]) + tip_col[None, None, :] * tc[..., None]
    col = col * (edge_ao * crown)[..., None]
    # Brighter yellow-green midrib and faint lateral venation.
    col = col + midrib[..., None] * np.array([28.0, 34.0, 10.0], dtype=np.float32)
    col = col + veins[..., None] * np.array([8.0, 14.0, 4.0], dtype=np.float32)

    # Slight self-occlusion darkening underneath newly layered overlapping leaflets.
    prev_a = alpha[y0:y1, x0:x1]
    prev_rgb = rgb[y0:y1, x0:x1]
    out_a = cov + prev_a * (1.0 - cov)
    safe_a = np.maximum(out_a, 1e-4)
    # Darken underlying leaflet edge softly for layered canopy depth.
    shadow_under = 1.0 - 0.18 * np.clip(cov * 1.4, 0.0, 1.0)
    blended = (col * cov[..., None] + prev_rgb * shadow_under[..., None] * prev_a[..., None] * (1.0 - cov[..., None])) / safe_a[..., None]

    rgb[y0:y1, x0:x1] = np.where(active[..., None], blended, prev_rgb)
    alpha[y0:y1, x0:x1] = np.where(active, out_a, prev_a)


def stamp_segment(
    rgb: np.ndarray,
    alpha: np.ndarray,
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    r0: float,
    r1: float,
    col_rgb: np.ndarray,
) -> None:
    """Stamp a tapered woody twig or palm rachis stem."""
    h, w, _ = rgb.shape
    pad = int(max(r0, r1)) + 3
    bx0 = max(0, int(min(x0, x1)) - pad)
    bx1 = min(w, int(max(x0, x1)) + pad + 1)
    by0 = max(0, int(min(y0, y1)) - pad)
    by1 = min(h, int(max(y0, y1)) + pad + 1)
    if bx1 <= bx0 or by1 <= by0:
        return

    yy, xx = np.mgrid[by0:by1, bx0:bx1].astype(np.float32)
    vx = x1 - x0
    vy = y1 - y0
    seg_len2 = max(1e-4, vx * vx + vy * vy)
    t = np.clip(((xx - x0) * vx + (yy - y0) * vy) / seg_len2, 0.0, 1.0)
    px = x0 + t * vx
    py = y0 + t * vy
    dist = np.hypot(xx - px, yy - py)
    rad = r0 + (r1 - r0) * t
    cov = np.clip(0.5 - (dist - rad) / 1.1, 0.0, 1.0)
    active = cov > 0.02
    if not active.any():
        return

    prev_a = alpha[by0:by1, bx0:bx1]
    prev_rgb = rgb[by0:by1, bx0:bx1]
    out_a = cov + prev_a * (1.0 - cov)
    safe_a = np.maximum(out_a, 1e-4)
    # Cylindrical stem highlight.
    shade = 0.78 + 0.34 * np.clip(1.0 - dist / np.maximum(rad, 0.5), 0.0, 1.0)
    col = col_rgb[None, None, :] * shade[..., None]
    blended = (col * cov[..., None] + prev_rgb * prev_a[..., None] * (1.0 - cov[..., None])) / safe_a[..., None]
    rgb[by0:by1, bx0:bx1] = np.where(active[..., None], blended, prev_rgb)
    alpha[by0:by1, bx0:bx1] = np.where(active, out_a, prev_a)


def gen_rain_leaves(size: int = 512) -> tuple[np.ndarray, np.ndarray]:
    """Generate an airy bipinnate KL rain-tree spray with 35 to 45% open sky gaps."""
    rng = np.random.default_rng(202604)
    rgb = np.zeros((size, size, 3), dtype=np.float32)
    alpha = np.zeros((size, size), dtype=np.float32)

    cx = size * 0.50
    base_y = size * 0.92
    twig_col = np.array([78.0, 64.0, 44.0], dtype=np.float32)
    subtwig_col = np.array([86.0, 84.0, 44.0], dtype=np.float32)

    # Central woody stem splitting into 11 radiating bipinnate branchlets with open sky bays.
    branches = [
        (cx, base_y, cx - size * 0.01, size * 0.10, 4.8, 1.4),
        (cx, size * 0.82, cx - size * 0.38, size * 0.68, 3.3, 1.0),
        (cx, size * 0.80, cx + size * 0.38, size * 0.66, 3.3, 1.0),
        (cx - size * 0.01, size * 0.67, cx - size * 0.42, size * 0.45, 3.0, 1.0),
        (cx + size * 0.01, size * 0.65, cx + size * 0.42, size * 0.44, 3.0, 1.0),
        (cx - size * 0.01, size * 0.52, cx - size * 0.37, size * 0.24, 2.7, 0.9),
        (cx + size * 0.01, size * 0.50, cx + size * 0.37, size * 0.22, 2.7, 0.9),
        (cx - size * 0.01, size * 0.35, cx - size * 0.24, size * 0.11, 2.3, 0.8),
        (cx + size * 0.01, size * 0.33, cx + size * 0.24, size * 0.11, 2.3, 0.8),
        (cx - size * 0.16, size * 0.56, cx - size * 0.29, size * 0.34, 1.9, 0.7),
        (cx + size * 0.16, size * 0.54, cx + size * 0.29, size * 0.33, 1.9, 0.7),
    ]
    for i, (x0, y0, x1, y1, r0, r1) in enumerate(branches):
        stamp_segment(rgb, alpha, x0, y0, x1, y1, r0, r1, twig_col if i == 0 else subtwig_col)

    # Paint two subtle depth layers of smaller crisp bipinnate leaflets leaving dappled light gaps.
    for layer in range(2):
        for bi, (x0, y0, x1, y1, _, _) in enumerate(branches):
            b_ang = math.atan2(y1 - y0, x1 - x0)
            b_len = math.hypot(x1 - x0, y1 - y0)
            pairs = 11 if bi == 0 else (8 if b_len > size * 0.28 else 6)
            for p_idx in range(pairs):
                t = 0.12 + 0.84 * (p_idx / max(1, pairs - 1))
                bx = x0 + (x1 - x0) * t
                by = y0 + (y1 - y0) * t
                for side in (-1, 1):
                    # Leave intentional gaps along mid-twigs so sunlit sky peeks through.
                    if layer == 1 and float(rng.uniform()) < 0.36:
                        continue
                    jitter = float(rng.uniform(-0.18, 0.18))
                    ang = b_ang + side * float(rng.uniform(0.72, 1.16)) + jitter
                    taper = 1.0 - 0.26 * abs(t - 0.48)
                    base_scale = 0.075 if layer == 0 else 0.062
                    l_len = size * float(rng.uniform(base_scale, base_scale + 0.023)) * taper
                    l_wid = l_len * float(rng.uniform(0.41, 0.49))
                    off = l_len * (0.50 if layer == 0 else 0.62) + 1.5
                    lx = bx + math.cos(ang) * off + float(rng.uniform(-3.0, 3.0))
                    ly = by + math.sin(ang) * off + float(rng.uniform(-3.0, 3.0))

                    outer_bias = min(1.0, math.hypot(lx - cx, ly - size * 0.48) / (size * 0.40))
                    if layer == 0:
                        shade = float(rng.uniform(0.74, 0.95))
                        base_c = np.array([30.0, 72.0, 22.0], dtype=np.float32) * shade
                        tip_c = np.array([56.0, 112.0, 30.0], dtype=np.float32) * shade
                    else:
                        warm = float(rng.uniform(0.20, 0.95)) * (0.45 + 0.55 * outer_bias)
                        shade = float(rng.uniform(0.88, 1.15)) * (0.88 + 0.18 * outer_bias)
                        base_c = np.array([44.0 + 18.0 * warm, 90.0 + 18.0 * warm, 26.0], dtype=np.float32) * shade
                        tip_c = np.array([92.0 + 36.0 * warm, 146.0 + 24.0 * warm, 36.0 + 8.0 * warm], dtype=np.float32) * shade

                    stamp_leaflet(
                        rgb,
                        alpha,
                        lx,
                        ly,
                        l_len,
                        l_wid,
                        ang,
                        base_c,
                        tip_c,
                        curve=float(rng.uniform(-0.11, 0.11)),
                    )

            # Crisp terminal pair at each pinna tip on outer layer.
            if layer == 1:
                for side in (-1, 1):
                    t_ang = b_ang + side * 0.34 + float(rng.uniform(-0.08, 0.08))
                    t_len = size * float(rng.uniform(0.068, 0.086))
                    stamp_leaflet(
                        rgb,
                        alpha,
                        x1 + math.cos(t_ang) * (t_len * 0.44),
                        y1 + math.sin(t_ang) * (t_len * 0.44),
                        t_len,
                        t_len * 0.45,
                        t_ang,
                        np.array([52.0, 102.0, 28.0], dtype=np.float32),
                        np.array([112.0, 160.0, 42.0], dtype=np.float32),
                        curve=side * 0.05,
                    )

    # Light outer accent leaflets break up the crown perimeter while preserving dappled sky holes.
    for _ in range(22):
        rad = size * float(rng.uniform(0.24, 0.41))
        theta = float(rng.uniform(-math.pi * 0.95, -math.pi * 0.05))
        lx = cx + math.cos(theta) * rad
        ly = size * 0.54 + math.sin(theta) * rad * 0.92
        l_len = size * float(rng.uniform(0.058, 0.078))
        warm = float(rng.uniform(0.25, 0.95))
        base_c = np.array([44.0 + 18.0 * warm, 92.0 + 16.0 * warm, 26.0], dtype=np.float32)
        tip_c = np.array([98.0 + 30.0 * warm, 150.0 + 22.0 * warm, 38.0], dtype=np.float32)
        stamp_leaflet(
            rgb,
            alpha,
            lx,
            ly,
            l_len,
            l_len * 0.45,
            theta + float(rng.uniform(-0.35, 0.35)),
            base_c,
            tip_c,
            curve=0.06,
        )

    rgb = dilate_rgb_from_alpha(rgb, alpha, passes=16)
    alpha_u8 = np.clip(alpha * 255.0, 0.0, 255.0)
    alpha_rgb = np.repeat(alpha_u8[..., None], 3, axis=2)
    return rgb, alpha_rgb


def gen_palm_frond(size: int = 512) -> tuple[np.ndarray, np.ndarray]:
    """Generate an arching tropical boulevard palm frond with crisp feather pinnae."""
    rng = np.random.default_rng(202602)
    rgb = np.zeros((size, size, 3), dtype=np.float32)
    alpha = np.zeros((size, size), dtype=np.float32)

    # Keep rachis well inside card frame so ClampToEdge leaves a clean transparent margin.
    steps = 16
    rachis_pts: list[tuple[float, float]] = []
    for i in range(steps + 1):
        t = i / steps
        rx = size * (0.50 + 0.03 * math.sin(t * math.pi))
        ry = size * (0.94 - t * 0.80)
        rachis_pts.append((rx, ry))

    # Draw pinnae behind the rachis tip first so the spine reads cleanly along the center.
    pinna_pairs = 18
    for i in range(pinna_pairs):
        t = 0.08 + 0.87 * (i / (pinna_pairs - 1))
        seg_f = t * steps
        si = min(steps - 1, int(seg_f))
        sf = seg_f - si
        bx = rachis_pts[si][0] + (rachis_pts[si + 1][0] - rachis_pts[si][0]) * sf
        by = rachis_pts[si][1] + (rachis_pts[si + 1][1] - rachis_pts[si][1]) * sf

        # Envelope narrows gracefully at base and tip of the palm frond.
        env = math.sin(t * math.pi) ** 0.62
        for side in (-1, 1):
            p_len = size * (0.14 + 0.28 * env) * float(rng.uniform(0.92, 1.06))
            p_wid = size * (0.022 + 0.015 * env) * float(rng.uniform(0.92, 1.08))
            # Sweep upward sharply near the tip, broader near the mid-frond.
            base_sweep = 1.15 - 0.58 * t
            ang = -math.pi * 0.5 + side * base_sweep + float(rng.uniform(-0.05, 0.05))
            lx = bx + math.cos(ang) * (p_len * 0.48)
            ly = by + math.sin(ang) * (p_len * 0.48)

            warm = float(rng.uniform(0.0, 0.8))
            shade = 0.82 + 0.30 * t + float(rng.uniform(-0.06, 0.06))
            base_c = np.array([34.0 + 16.0 * warm, 78.0 + 16.0 * warm, 24.0], dtype=np.float32) * shade
            tip_c = np.array([78.0 + 34.0 * warm, 134.0 + 24.0 * warm, 34.0 + 8.0 * warm], dtype=np.float32) * shade
            # Pinnae arch gently downward toward their tips.
            curve = side * (0.28 + 0.14 * (1.0 - t))
            stamp_leaflet(rgb, alpha, lx, ly, p_len, p_wid, ang, base_c, tip_c, curve=curve)

    # Terminal tip pair closing the apex of the frond.
    tx, ty = rachis_pts[-1]
    for side in (-1, 1):
        ang = -math.pi * 0.5 + side * 0.26
        p_len = size * 0.11
        stamp_leaflet(
            rgb,
            alpha,
            tx + math.cos(ang) * (p_len * 0.4),
            ty + math.sin(ang) * (p_len * 0.4),
            p_len,
            size * 0.020,
            ang,
            np.array([58.0, 108.0, 28.0], dtype=np.float32),
            np.array([104.0, 152.0, 42.0], dtype=np.float32),
            curve=side * 0.12,
        )

    # Golden-olive rachis stem sitting cleanly down the center.
    stem_col = np.array([112.0, 128.0, 56.0], dtype=np.float32)
    for i in range(steps):
        t0 = i / steps
        t1 = (i + 1) / steps
        r0 = size * (0.015 * (1.0 - 0.78 * t0))
        r1 = size * (0.015 * (1.0 - 0.78 * t1))
        stamp_segment(rgb, alpha, rachis_pts[i][0], rachis_pts[i][1], rachis_pts[i + 1][0], rachis_pts[i + 1][1], r0, r1, stem_col)

    rgb = dilate_rgb_from_alpha(rgb, alpha, passes=12)
    alpha_u8 = np.clip(alpha * 255.0, 0.0, 255.0)
    alpha_rgb = np.repeat(alpha_u8[..., None], 3, axis=2)
    return rgb, alpha_rgb


def main() -> None:
    HI_DIR.mkdir(parents=True, exist_ok=True)
    LO_DIR.mkdir(parents=True, exist_ok=True)

    # Clean out old flat synthetic WebP files sitting directly in public/scan/.
    for stale in sorted(OUT_DIR.glob("*.webp")):
        print(f"Removing legacy texture: {stale.relative_to(ROOT)}")
        stale.unlink()

    total_bytes = 0
    hi_bytes = 0
    lo_bytes = 0

    print("Packing 10 CC0 Poly Haven PBR scan sets (hi 1024px, lo 512px) ...")
    for name, asset_id in POLYHAVEN_ASSETS:
        maps = download_asset(asset_id)
        for suffix, _ in MAP_SPECS:
            src = maps[suffix]
            q_hi = 76 if suffix == "" else 74
            q_lo = 70 if suffix == "" else 68
            if name in ("asphalt", "grass", "bark"):
                q_hi = 72 if suffix == "" else 68
                q_lo = 66 if suffix == "" else 62
            if suffix == ".r":
                # Roughness is low-frequency scalar data and compresses tightly.
                q_hi = min(q_hi, 64)
                q_lo = min(q_lo, 58)
            sz_hi = encode_webp_from_file(src, HI_DIR / f"{name}{suffix}.webp", 1024, q_hi)
            sz_lo = encode_webp_from_file(src, LO_DIR / f"{name}{suffix}.webp", 512, q_lo)
            hi_bytes += sz_hi
            lo_bytes += sz_lo
            total_bytes += sz_hi + sz_lo
        print(f"  {name:11s} <- {asset_id}")

    print("Generating botanical alpha-cutout sheets (hi 512px, lo 256px) ...")
    for name, gen_fn in (("leaves", gen_rain_leaves), ("palm", gen_palm_frond)):
        rgb, alpha = gen_fn(512)
        s_hi_c = encode_webp_from_rgb(rgb, HI_DIR / f"{name}.webp", 82)
        s_hi_a = encode_webp_from_rgb(alpha, HI_DIR / f"{name}.a.webp", 82)
        s_lo_c = encode_webp_from_rgb(rgb, LO_DIR / f"{name}.webp", 78, resize=256)
        s_lo_a = encode_webp_from_rgb(alpha, LO_DIR / f"{name}.a.webp", 78, resize=256)
        hi_bytes += s_hi_c + s_hi_a
        lo_bytes += s_lo_c + s_lo_a
        total_bytes += s_hi_c + s_hi_a + s_lo_c + s_lo_a
        print(
            f"  {name:11s} hi={((s_hi_c + s_hi_a) / 1024):.1f} KB  lo={((s_lo_c + s_lo_a) / 1024):.1f} KB"
        )

    print(
        f"Total public/scan/: {total_bytes / (1024 * 1024):.2f} MB "
        f"(hi={hi_bytes / (1024 * 1024):.2f} MB, lo={lo_bytes / (1024 * 1024):.2f} MB)"
    )
    if total_bytes > MAX_TOTAL_BYTES:
        print(
            f"WARNING: total size exceeds {MAX_TOTAL_BYTES / (1024 * 1024):.2f} MB budget "
            f"({total_bytes / (1024 * 1024):.2f} MB).",
            file=sys.stderr,
        )
        sys.exit(2)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as exc:
        print(f"cwebp failed: {exc}", file=sys.stderr)
        sys.exit(1)
