import { ShapeUtils, Vector2 } from 'three';
import * as THREE from 'three';
import { G } from '../core/shared.ts';
import type { BuildingFootprint, ChunkData, LandmarkAnchor, Poly2D, QualityConfig } from '../core/types.ts';
import type { ScanTextures } from './scans.ts';

type RGB = [number, number, number];

export interface PbrFacadeSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  emissiveMap: THREE.Texture;
  dispose(): void;
}

export interface CurtainWallOptions {
  /** Base tint applied to glass panes in sRGB hex (kept mid-light so vertex palettes work). */
  glassHex: string;
  /** Secondary alternate glass tint for pane-to-pane architectural variation. */
  glassAltHex: string;
  /** Anodized aluminum mullion frame color. */
  mullionHex: string;
  /** Insulated spandrel slab band color between floors. */
  spandrelHex: string;
  /** Horizontal bays per 1024px tile. */
  bays?: number;
  /** Floors per 1024px tile. */
  floors?: number;
  /** Probability [0..1] of an occupied warm or cool window at night. */
  litChance?: number;
  /** Seed offset for deterministic pane variation. */
  seed?: number;
  /** Prefer warm luxury retail lighting over mixed office cool/warm tones. */
  warmBias?: number;
  /** Max texture anisotropy. */
  anisotropy?: number;
  /** Horizontal/vertical repeat for standalone landmark meshes. */
  repeatX?: number;
  repeatY?: number;
}

export interface BuildingMaterials {
  glassMat: THREE.MeshStandardMaterial;
  plasterMat: THREE.MeshStandardMaterial;
  roofMat: THREE.MeshStandardMaterial;
  zincMat: THREE.MeshStandardMaterial;
  neonMat: THREE.ShaderMaterial;
  steamMat: THREE.ShaderMaterial;
  signAtlas: THREE.CanvasTexture;
  /** Legacy alias pointing to plasterMat for any older callers inspecting wallsMat. */
  readonly wallsMat: THREE.MeshStandardMaterial;
  update(): void;
  dispose(): void;
}

// Tightened fallback suppression radii for legacy synthetic chunks without wiping out real neighbors or hero malls.
const HERO_SUPPRESS_RADIUS: Record<string, number> = {
  petronas: 42,
  kl_tower: 36,
  merdeka_118: 42,
  trx: 38,
  dataran_merdeka: 40,
  saloma_link: 18,
};

const HERO_SUPPRESS_NAMES = [
  'petronas',
  'menara kuala lumpur',
  'kl tower',
  'merdeka 118',
  'exchange 106',
  'sultan abdul samad',
];

// Ground-level buildings start slightly below raised sidewalks (0.14 m) and above roads (0.0 m) so zero hover gaps occur.
const GROUND_BASE_Y = 0.08;
const WALKWAY_FLOOR_Y = 0.145;
const RECESS_DEPTH = 0.55;
const PIER_WIDTH = 0.48;
const SHOP_LINTEL_Y = 3.55;
const SIGN_TILE_COUNT = 24;

function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function hexToLinear(hex: number): RGB {
  const sr = ((hex >> 16) & 255) / 255;
  const sg = ((hex >> 8) & 255) / 255;
  const sb = (hex & 255) / 255;
  return [sr * sr, sg * sg, sb * sb];
}

// Parses valid OSM hex color strings (#rgb or #rrggbb) into architectural linear RGB safely.
function parseOsmHexColor(raw?: string): RGB | null {
  if (!raw) return null;
  const m = raw.trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  const digits = m[1];
  const full =
    digits.length === 3
      ? `${digits[0]}${digits[0]}${digits[1]}${digits[1]}${digits[2]}${digits[2]}`
      : digits;
  const num = Number.parseInt(full, 16);
  // Gently lift very dark OSM colors so buildings stay readable under PBR lighting.
  const sr = Math.min(0.95, Math.max(0.28, ((num >> 16) & 255) / 255));
  const sg = Math.min(0.95, Math.max(0.28, ((num >> 8) & 255) / 255));
  const sb = Math.min(0.95, Math.max(0.28, (num & 255) / 255));
  return [sr * sr, sg * sg, sb * sb];
}

function hexToRgbBytes(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = Number.parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function tint(c: RGB, k: number): RGB {
  return [c[0] * k, c[1] * k, c[2] * k];
}

function signedArea(pts: Poly2D): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum * 0.5;
}

function cleanPoly(raw: Poly2D): Poly2D {
  const out: Poly2D = [];
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i];
    const prev = out[out.length - 1];
    if (prev && Math.hypot(p[0] - prev[0], p[1] - prev[1]) < 0.08) continue;
    out.push([p[0], p[1]]);
  }
  if (out.length > 2) {
    const f = out[0];
    const l = out[out.length - 1];
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 0.08) out.pop();
  }
  return out;
}

function centroidOf(pts: Poly2D): [number, number] {
  let sx = 0;
  let sz = 0;
  for (const [x, z] of pts) {
    sx += x;
    sz += z;
  }
  const inv = 1 / Math.max(1, pts.length);
  return [sx * inv, sz * inv];
}

// Suppresses generic OSM boxes inside freestanding hero tower footprints while always keeping 1:1 heroTag malls.
export function shouldSuppressBuilding(bld: BuildingFootprint, landmarks?: LandmarkAnchor[]): boolean {
  if (bld.heroTag) return false;
  if (!landmarks || landmarks.length === 0) return false;
  const [cx, cz] = centroidOf(bld.pts);
  const nameLow = (bld.name || '').toLowerCase();

  for (const lm of landmarks) {
    const r = HERO_SUPPRESS_RADIUS[lm.id];
    if (r === undefined) continue;
    const dist = Math.hypot(cx - lm.x, cz - lm.z);
    if (dist <= r) return true;
    // Catch slightly offset named legacy freestanding tower footprints without wiping out nearby malls.
    if (nameLow && dist <= r + 24) {
      if (HERO_SUPPRESS_NAMES.some((needle) => nameLow.includes(needle))) {
        return true;
      }
    }
  }
  return false;
}

// Scales BoxGeometry UVs proportionally to real-world metre dimensions so tiled scans stay unstretched.
export function scaleBoxUVs(geo: THREE.BoxGeometry, sx: number, sy: number, sz: number, tileMeters = 4.0): void {
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const u = uv.getX(i);
    const v = uv.getY(i);
    if (ny > 0.5) {
      uv.setXY(i, (u * sx) / tileMeters, (v * sz) / tileMeters);
    } else if (nx > 0.5) {
      uv.setXY(i, (u * sz) / tileMeters, (v * sy) / tileMeters);
    } else {
      uv.setXY(i, (u * sx) / tileMeters, (v * sy) / tileMeters);
    }
  }
  uv.needsUpdate = true;
}

function makeDataTex(rgba: [number, number, number, number], srgb: boolean): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array(rgba), 1, 1, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeFallbackFacadeSet(): PbrFacadeSet {
  const map = makeDataTex([180, 188, 196, 255], true);
  const normalMap = makeDataTex([128, 128, 255, 255], false);
  const roughnessMap = makeDataTex([180, 180, 180, 255], false);
  const emissiveMap = makeDataTex([0, 0, 0, 255], true);
  return {
    map,
    normalMap,
    roughnessMap,
    emissiveMap,
    dispose() {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
      emissiveMap.dispose();
    },
  };
}

// Converts a scalar heightfield [0..1] into a tangent-space normal CanvasTexture (supports non-square & split-column atlases).
function heightToNormalTexture(
  height: Float32Array,
  width: number,
  heightPx: number,
  strength: number,
  wrapS: THREE.Wrapping,
  wrapT: THREE.Wrapping,
  anisotropy: number,
  biasX?: Float32Array,
  biasY?: Float32Array,
  splitCols = 1,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = heightPx;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(width, heightPx);
  const data = img.data;
  const colW = Math.max(1, Math.floor(width / Math.max(1, splitCols)));

  for (let y = 0; y < heightPx; y++) {
    const ym = y === 0 ? (wrapT === THREE.RepeatWrapping ? heightPx - 1 : 0) : y - 1;
    const yp = y === heightPx - 1 ? (wrapT === THREE.RepeatWrapping ? 0 : heightPx - 1) : y + 1;
    const row = y * width;
    const rowM = ym * width;
    const rowP = yp * width;

    for (let x = 0; x < width; x++) {
      const colStart = splitCols > 1 ? Math.floor(x / colW) * colW : 0;
      const colEnd = splitCols > 1 ? Math.min(width - 1, colStart + colW - 1) : width - 1;
      const xm = x === colStart ? (wrapS === THREE.RepeatWrapping ? colEnd : colStart) : x - 1;
      const xp = x === colEnd ? (wrapS === THREE.RepeatWrapping ? colStart : colEnd) : x + 1;

      const dX = (height[row + xp] - height[row + xm]) * strength;
      // Canvas Y grows downward while OpenGL normal Y grows upward.
      const dY = (height[rowP + x] - height[rowM + x]) * strength;
      const bx = biasX ? biasX[row + x] : 0;
      const by = biasY ? biasY[row + x] : 0;

      let nx = -dX + bx;
      let ny = dY + by;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const o = (row + x) * 4;
      data[o] = clampByte((nx * 0.5 + 0.5) * 255);
      data[o + 1] = clampByte((ny * 0.5 + 0.5) * 255);
      data[o + 2] = clampByte((nz * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

// Builds a high-res 1024x1024 architectural curtain-wall glass set (4 samplers total).
// Subtle per-pane normal tilt lets adjacent panes catch distinct sky and cloud reflections.
export function createCurtainWallTextures(opts: CurtainWallOptions): PbrFacadeSet {
  if (typeof document === 'undefined') return makeFallbackFacadeSet();

  const size = 1024;
  const bays = opts.bays ?? 8;
  const floors = opts.floors ?? 8;
  const litChance = opts.litChance ?? 0.36;
  const seed = opts.seed ?? 1.0;
  const warmBias = opts.warmBias ?? 0.62;
  const aniso = opts.anisotropy ?? 8;
  const cellW = size / bays;
  const cellH = size / floors;

  const gA = hexToRgbBytes(opts.glassHex);
  const gB = hexToRgbBytes(opts.glassAltHex);
  const mulCol = hexToRgbBytes(opts.mullionHex);
  const spCol = hexToRgbBytes(opts.spandrelHex);

  const albedoC = document.createElement('canvas');
  const roughC = document.createElement('canvas');
  const emissC = document.createElement('canvas');
  albedoC.width = roughC.width = emissC.width = size;
  albedoC.height = roughC.height = emissC.height = size;

  const aCtx = albedoC.getContext('2d')!;
  const rCtx = roughC.getContext('2d')!;
  const eCtx = emissC.getContext('2d')!;

  const height = new Float32Array(size * size);
  const tiltX = new Float32Array(size * size);
  const tiltY = new Float32Array(size * size);

  // Base fill with anodized mullions so gaps never expose background pixels.
  aCtx.fillStyle = `rgb(${mulCol[0]},${mulCol[1]},${mulCol[2]})`;
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(148,148,148)';
  rCtx.fillRect(0, 0, size, size);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);
  height.fill(0.92);

  for (let row = 0; row < floors; row++) {
    const yTop = Math.floor(row * cellH);
    const yBot = Math.floor((row + 1) * cellH);
    const rowH = yBot - yTop;
    const spandrelH = Math.round(rowH * 0.27);
    const paneY = yTop + 4;
    const paneH = rowH - spandrelH - 6;
    const spY = yBot - spandrelH;
    const isMechBand = floors >= 8 && row === 0;

    // Office suites tend to leave neighboring bays lit together instead of random confetti.
    const floorSuiteSeed = hash01(row * 19.3 + seed * 7.1);

    for (let col = 0; col < bays; col++) {
      const xLeft = Math.floor(col * cellW);
      const xRight = Math.floor((col + 1) * cellW);
      const colW = xRight - xLeft;
      const paneX = xLeft + 5;
      const paneW = colW - 10;

      const h1 = hash01(row * 31.7 + col * 13.1 + seed * 3.7);
      const h2 = hash01(row * 47.3 + col * 29.9 + seed * 11.3);
      const h3 = hash01(row * 11.9 + col * 53.7 + seed * 19.1);
      const cluster = hash01(Math.floor(col * 0.5) * 23.1 + row * 41.9 + seed);

      // Spandrel insulated back-painted panel at the slab edge of every floor.
      const spVar = 0.88 + h1 * 0.18;
      aCtx.fillStyle = `rgb(${clampByte(spCol[0] * spVar)},${clampByte(spCol[1] * spVar)},${clampByte(spCol[2] * spVar)})`;
      aCtx.fillRect(paneX, spY + 2, paneW, spandrelH - 5);
      // Recessed hairline reveal across spandrel mid-line.
      aCtx.fillStyle = `rgba(12,18,24,0.38)`;
      aCtx.fillRect(paneX, spY + Math.floor(spandrelH * 0.5), paneW, 2);
      // Spandrel roughness: satin coated glass (~0.32).
      const spRough = clampByte(78 + h2 * 24);
      rCtx.fillStyle = `rgb(${spRough},${spRough},${spRough})`;
      rCtx.fillRect(paneX, spY + 2, paneW, spandrelH - 5);

      for (let py = spY + 2; py < Math.min(size, spY + spandrelH - 3); py++) {
        for (let px = paneX; px < Math.min(size, paneX + paneW); px++) {
          height[py * size + px] = 0.52;
        }
      }

      if (isMechBand) {
        // Architectural louvered mechanical/refuge floor band breaks tall tower monotony.
        aCtx.fillStyle = `rgb(${clampByte(spCol[0] * 0.62)},${clampByte(spCol[1] * 0.64)},${clampByte(spCol[2] * 0.68)})`;
        aCtx.fillRect(paneX, paneY, paneW, paneH);
        rCtx.fillStyle = 'rgb(175,175,175)';
        rCtx.fillRect(paneX, paneY, paneW, paneH);
        for (let ly = paneY; ly < paneY + paneH; ly += 6) {
          aCtx.fillStyle = 'rgba(0,0,0,0.45)';
          aCtx.fillRect(paneX, ly, paneW, 2);
          for (let px = paneX; px < paneX + paneW; px++) {
            const idx = ly * size + px;
            height[idx] = 0.25;
            if (ly + 1 < size) height[idx + size] = 0.35;
            if (ly + 3 < size) height[idx + size * 3] = 0.68;
          }
        }
        continue;
      }

      // Per-pane base glass tint blending glassHex and glassAltHex.
      const mixT = h1;
      const shade = 0.84 + h2 * 0.34;
      const pr = clampByte((gA[0] * (1 - mixT) + gB[0] * mixT) * shade);
      const pg = clampByte((gA[1] * (1 - mixT) + gB[1] * mixT) * shade);
      const pb = clampByte((gA[2] * (1 - mixT) + gB[2] * mixT) * shade);

      // Subtle vertical sky-reflection gradient + deeper interior floor cavity at pane bottom.
      const grad = aCtx.createLinearGradient(0, paneY, 0, paneY + paneH);
      grad.addColorStop(0, `rgb(${clampByte(pr * 1.18)},${clampByte(pg * 1.16)},${clampByte(pb * 1.14)})`);
      grad.addColorStop(0.55, `rgb(${pr},${pg},${pb})`);
      grad.addColorStop(1, `rgb(${clampByte(pr * 0.68)},${clampByte(pg * 0.72)},${clampByte(pb * 0.76)})`);
      aCtx.fillStyle = grad;
      aCtx.fillRect(paneX, paneY, paneW, paneH);

      // Faint architectural ceiling/desk depth silhouettes visible inside glass during daylight.
      if (h3 > 0.32) {
        const roomTint = h2 > 0.55 ? 'rgba(225,212,188,0.18)' : 'rgba(18,28,38,0.22)';
        aCtx.fillStyle = roomTint;
        aCtx.fillRect(paneX + 4, paneY + Math.floor(paneH * 0.58), paneW - 8, Math.floor(paneH * 0.38));
      }
      // Subtle daytime Venetian blinds/roller shades lowered to varied heights.
      if (h2 > 0.44) {
        const blindFrac = 0.22 + h3 * 0.46;
        const blindH = Math.floor(paneH * blindFrac);
        aCtx.fillStyle = h1 > 0.5 ? 'rgba(232,226,214,0.28)' : 'rgba(188,198,208,0.24)';
        aCtx.fillRect(paneX + 2, paneY + 2, paneW - 4, blindH);
        aCtx.fillStyle = 'rgba(20,30,38,0.12)';
        for (let by = paneY + 4; by < paneY + blindH; by += 5) {
          aCtx.fillRect(paneX + 2, by, paneW - 4, 1);
        }
      }
      // Subtle horizontal transom bar in middle-upper pane.
      const transomY = paneY + Math.floor(paneH * 0.32);
      aCtx.fillStyle = `rgb(${mulCol[0]},${mulCol[1]},${mulCol[2]})`;
      aCtx.fillRect(paneX, transomY, paneW, 3);
      // Thin center vertical split mullion creating Wisma Atria style fine architectural cadence.
      const midX = paneX + Math.floor(paneW * 0.5) - 1;
      aCtx.fillRect(midX, paneY, 3, paneH);

      // Roughness: crisp mirror glass panes (0.10..0.18) vs matte transom/mid mullion (0.58).
      const paneR = clampByte(26 + h3 * 20);
      rCtx.fillStyle = `rgb(${paneR},${paneR},${paneR})`;
      rCtx.fillRect(paneX, paneY, paneW, paneH);
      rCtx.fillStyle = 'rgb(148,148,148)';
      rCtx.fillRect(paneX, transomY, paneW, 3);
      rCtx.fillRect(midX, paneY, 3, paneH);

      // Height & subtle per-pane glass pillow/tilt normals for realistic broken sky reflections.
      const txL = (hash01(row * 71.3 + col * 17.7 + seed) - 0.5) * 0.085;
      const tyL = (hash01(row * 19.1 + col * 89.3 + seed) - 0.5) * 0.065;
      const txR = (hash01(row * 59.7 + col * 43.1 + seed) - 0.5) * 0.085;
      const tyR = (hash01(row * 29.3 + col * 61.9 + seed) - 0.5) * 0.065;
      for (let py = paneY; py < paneY + paneH; py++) {
        const isTransom = py >= transomY && py < transomY + 3;
        const rowOff = py * size;
        for (let px = paneX; px < paneX + paneW; px++) {
          const isMid = px >= midX && px < midX + 3;
          if (isTransom || isMid) {
            height[rowOff + px] = 0.86;
          } else {
            height[rowOff + px] = 0.22;
            tiltX[rowOff + px] = px < midX ? txL : txR;
            tiltY[rowOff + px] = px < midX ? tyL : tyR;
          }
        }
      }

      // Selective warm/neutral/cool interior office glow matching real city tower lighting.
      const isLit =
        (cluster > 1.0 - litChance * 1.15 && h2 > 0.22) ||
        (floorSuiteSeed > 0.72 && h1 > 0.35);
      if (isLit) {
        const isWarm = h3 < warmBias;
        const isGold = h1 > 0.65;
        const baseE: [number, number, number] = isWarm
          ? isGold
            ? [255, 206, 128]
            : [255, 232, 186]
          : [188, 224, 255];
        const lum = 0.42 + h2 * 0.56;
        const eGrad = eCtx.createLinearGradient(0, paneY, 0, paneY + paneH);
        eGrad.addColorStop(
          0,
          `rgb(${clampByte(baseE[0] * lum * 0.95)},${clampByte(baseE[1] * lum * 0.92)},${clampByte(baseE[2] * lum * 0.9)})`,
        );
        eGrad.addColorStop(
          1,
          `rgb(${clampByte(baseE[0] * lum * 0.42)},${clampByte(baseE[1] * lum * 0.4)},${clampByte(baseE[2] * lum * 0.44)})`,
        );
        eCtx.fillStyle = eGrad;
        eCtx.fillRect(paneX + 2, paneY + 2, paneW - 4, paneH - 4);
        // Darken subtle Venetian blind band across emissive pane too for lived-in depth.
        if (h2 > 0.52) {
          eCtx.fillStyle = 'rgba(0,0,0,0.45)';
          eCtx.fillRect(paneX + 2, paneY + 2, paneW - 4, Math.floor(paneH * (0.2 + h3 * 0.35)));
        }
        // Keep vertical mullion and horizontal transom silhouetted against interior light.
        eCtx.fillStyle = '#000000';
        eCtx.fillRect(paneX, transomY, paneW, 3);
        eCtx.fillRect(midX, paneY, 3, paneH);
      }

      // Highlight crisp aluminum outer mullion bevel edge slightly in albedo.
      aCtx.fillStyle = 'rgba(255,255,255,0.08)';
      aCtx.fillRect(xLeft + 1, yTop, 1, rowH);
      aCtx.fillStyle = 'rgba(0,0,0,0.22)';
      aCtx.fillRect(xRight - 2, yTop, 1, rowH);
    }
  }

  const map = new THREE.CanvasTexture(albedoC);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = aniso;
  if (opts.repeatX || opts.repeatY) {
    map.repeat.set(opts.repeatX ?? 1, opts.repeatY ?? 1);
  }
  map.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughC);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = aniso;
  if (opts.repeatX || opts.repeatY) {
    roughnessMap.repeat.set(opts.repeatX ?? 1, opts.repeatY ?? 1);
  }
  roughnessMap.needsUpdate = true;

  const emissiveMap = new THREE.CanvasTexture(emissC);
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = aniso;
  if (opts.repeatX || opts.repeatY) {
    emissiveMap.repeat.set(opts.repeatX ?? 1, opts.repeatY ?? 1);
  }
  emissiveMap.needsUpdate = true;

  const normalMap = heightToNormalTexture(
    height,
    size,
    size,
    2.6,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    aniso,
    tiltX,
    tiltY,
  );
  if (opts.repeatX || opts.repeatY) {
    normalMap.repeat.set(opts.repeatX ?? 1, opts.repeatY ?? 1);
  }

  return {
    map,
    normalMap,
    roughnessMap,
    emissiveMap,
    dispose() {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
      emissiveMap.dispose();
    },
  };
}

// Stamps a Poly Haven scan image neutralized to bright greyscale so vertex palettes stay clean.
function stampNeutralScan(
  ctx: CanvasRenderingContext2D,
  tex: THREE.Texture | undefined,
  x: number,
  y: number,
  w: number,
  h: number,
  targetMean = 212,
  contrast = 1.0,
): void {
  const img = tex?.image as HTMLImageElement | HTMLCanvasElement | ImageBitmap | undefined;
  if (!img || typeof document === 'undefined') {
    ctx.fillStyle = `rgb(${targetMean},${targetMean},${targetMean})`;
    ctx.fillRect(x, y, w, h);
    return;
  }
  try {
    const tmp = document.createElement('canvas');
    const tw = Math.min(256, Math.max(64, w));
    const th = Math.min(256, Math.max(64, h));
    tmp.width = tw;
    tmp.height = th;
    const tctx = tmp.getContext('2d');
    if (!tctx) return;
    tctx.drawImage(img as CanvasImageSource, 0, 0, tw, th);
    const id = tctx.getImageData(0, 0, tw, th);
    const d = id.data;
    let sum = 0;
    const count = tw * th;
    for (let i = 0; i < d.length; i += 4) {
      sum += d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
    }
    const mean = Math.max(12, sum / count);
    const scale = targetMean / mean;
    for (let i = 0; i < d.length; i += 4) {
      const l = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      const g = (l * scale - targetMean) * contrast + targetMean;
      // Blend slightly toward neutral grey so clay/brown scans never muddy KL pastel walls.
      d[i] = clampByte(g * 0.85 + d[i] * scale * 0.15);
      d[i + 1] = clampByte(g * 0.88 + d[i + 1] * scale * 0.12);
      d[i + 2] = clampByte(g * 0.90 + d[i + 2] * scale * 0.10);
    }
    tctx.putImageData(id, 0, 0);
    ctx.drawImage(tmp, x, y, w, h);
  } catch {
    ctx.fillStyle = `rgb(${targetMean},${targetMean},${targetMean})`;
    ctx.fillRect(x, y, w, h);
  }
}

// Builds a 2-column horizontal-split dual-style glass PBR atlas (strictly 4 samplers total).
// Column 0 (u in [0..0.5)): Style 0 high-contrast diagonal-framed structural glass (Wisma Atria / Menara Maxis / Lot 10).
// Column 1 (u in [0.5..1.0)): Style 1 sleek KLCC / TRX silver-spandrel horizontal glass with mechanical refuge louvers.
function createDualGlassAtlas(anisotropy: number): PbrFacadeSet {
  if (typeof document === 'undefined') return makeFallbackFacadeSet();

  const width = anisotropy <= 2 ? 1024 : 2048;
  const heightPx = anisotropy <= 2 ? 512 : 1024;
  const scale = width / 2048;
  const virtW = 2048;
  const virtH = 1024;

  const albedoC = document.createElement('canvas');
  const roughC = document.createElement('canvas');
  const emissC = document.createElement('canvas');
  albedoC.width = roughC.width = emissC.width = width;
  albedoC.height = roughC.height = emissC.height = heightPx;

  const aCtx = albedoC.getContext('2d')!;
  const rCtx = roughC.getContext('2d')!;
  const eCtx = emissC.getContext('2d')!;

  aCtx.scale(scale, scale);
  rCtx.scale(scale, scale);
  eCtx.scale(scale, scale);

  const height = new Float32Array(width * heightPx);
  const tiltX = new Float32Array(width * heightPx);
  const tiltY = new Float32Array(width * heightPx);
  height.fill(0.92);

  const fillH = (vx: number, vy: number, vw: number, vh: number, val: number) => {
    const sx = Math.max(0, Math.floor(vx * scale));
    const sy = Math.max(0, Math.floor(vy * scale));
    const ex = Math.min(width, Math.ceil((vx + vw) * scale));
    const ey = Math.min(heightPx, Math.ceil((vy + vh) * scale));
    for (let py = sy; py < ey; py++) {
      const ro = py * width;
      for (let px = sx; px < ex; px++) {
        height[ro + px] = val;
      }
    }
  };

  const fillTilt = (vx: number, vy: number, vw: number, vh: number, tx: number, ty: number) => {
    const sx = Math.max(0, Math.floor(vx * scale));
    const sy = Math.max(0, Math.floor(vy * scale));
    const ex = Math.min(width, Math.ceil((vx + vw) * scale));
    const ey = Math.min(heightPx, Math.ceil((vy + vh) * scale));
    for (let py = sy; py < ey; py++) {
      const ro = py * width;
      for (let px = sx; px < ex; px++) {
        tiltX[ro + px] = tx;
        tiltY[ro + px] = ty;
      }
    }
  };

  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, virtW, virtH);

  // Column 0 (x in [0..1024)): Style 0 high-contrast Wisma Atria / Menara Maxis diagonal-framed structural glass.
  {
    const xOff = 0;
    const colSpan = 1024;
    const bays = 8;
    const floors = 8;
    const cellW = colSpan / bays;
    const cellH = virtH / floors;

    aCtx.fillStyle = 'rgb(36,44,52)';
    aCtx.fillRect(xOff, 0, colSpan, virtH);
    rCtx.fillStyle = 'rgb(148,148,148)';
    rCtx.fillRect(xOff, 0, colSpan, virtH);

    for (let row = 0; row < floors; row++) {
      const yTop = Math.floor(row * cellH);
      const yBot = Math.floor((row + 1) * cellH);
      const rowH = yBot - yTop;
      const spandrelH = Math.round(rowH * 0.24);
      const paneY = yTop + 4;
      const paneH = rowH - spandrelH - 6;
      const spY = yBot - spandrelH;
      const floorSuiteSeed = hash01(row * 19.3 + 2.3 * 7.1);

      for (let col = 0; col < bays; col++) {
        const xLeft = xOff + Math.floor(col * cellW);
        const xRight = xOff + Math.floor((col + 1) * cellW);
        const colW = xRight - xLeft;
        const paneX = xLeft + 5;
        const paneW = colW - 10;

        const h1 = hash01(row * 31.7 + col * 13.1 + 8.5);
        const h2 = hash01(row * 47.3 + col * 29.9 + 25.9);
        const h3 = hash01(row * 11.9 + col * 53.7 + 43.9);
        const cluster = hash01(Math.floor(col * 0.5) * 23.1 + row * 41.9 + 2.3);

        // Dark charcoal-steel spandrel panel with crisp hairline reveal.
        const spVar = 0.86 + h1 * 0.22;
        aCtx.fillStyle = `rgb(${clampByte(56 * spVar)},${clampByte(68 * spVar)},${clampByte(78 * spVar)})`;
        aCtx.fillRect(paneX, spY + 2, paneW, spandrelH - 4);
        aCtx.fillStyle = 'rgba(10,14,18,0.45)';
        aCtx.fillRect(paneX, spY + Math.floor(spandrelH * 0.5), paneW, 2);
        const spRough = clampByte(74 + h2 * 22);
        rCtx.fillStyle = `rgb(${spRough},${spRough},${spRough})`;
        rCtx.fillRect(paneX, spY + 2, paneW, spandrelH - 4);
        fillH(paneX, spY + 2, paneW, spandrelH - 4, 0.54);

        // High-contrast reflective curtain pane with subtle sky gradient and blind variation.
        const shade = 0.84 + h2 * 0.34;
        const pr = clampByte((192 * (1 - h1) + 150 * h1) * shade);
        const pg = clampByte((206 * (1 - h1) + 174 * h1) * shade);
        const pb = clampByte((216 * (1 - h1) + 190 * h1) * shade);
        const grad = aCtx.createLinearGradient(0, paneY, 0, paneY + paneH);
        grad.addColorStop(0, `rgb(${clampByte(pr * 1.18)},${clampByte(pg * 1.16)},${clampByte(pb * 1.14)})`);
        grad.addColorStop(0.54, `rgb(${pr},${pg},${pb})`);
        grad.addColorStop(1, `rgb(${clampByte(pr * 0.64)},${clampByte(pg * 0.68)},${clampByte(pb * 0.72)})`);
        aCtx.fillStyle = grad;
        aCtx.fillRect(paneX, paneY, paneW, paneH);

        if (h3 > 0.34) {
          aCtx.fillStyle = h2 > 0.55 ? 'rgba(226,214,190,0.18)' : 'rgba(16,26,36,0.24)';
          aCtx.fillRect(paneX + 4, paneY + Math.floor(paneH * 0.56), paneW - 8, Math.floor(paneH * 0.4));
        }
        if (h2 > 0.44) {
          const blindH = Math.floor(paneH * (0.20 + h3 * 0.45));
          aCtx.fillStyle = h1 > 0.5 ? 'rgba(232,226,214,0.28)' : 'rgba(186,198,210,0.24)';
          aCtx.fillRect(paneX + 2, paneY + 2, paneW - 4, blindH);
        }

        // Transom and center vertical split mullion.
        const transomY = paneY + Math.floor(paneH * 0.32);
        const midX = paneX + Math.floor(paneW * 0.5) - 1;
        aCtx.fillStyle = 'rgb(36,44,52)';
        aCtx.fillRect(paneX, transomY, paneW, 3);
        aCtx.fillRect(midX, paneY, 3, paneH);

        const paneR = clampByte(24 + h3 * 20);
        rCtx.fillStyle = `rgb(${paneR},${paneR},${paneR})`;
        rCtx.fillRect(paneX, paneY, paneW, paneH);
        rCtx.fillStyle = 'rgb(148,148,148)';
        rCtx.fillRect(paneX, transomY, paneW, 3);
        rCtx.fillRect(midX, paneY, 3, paneH);

        fillH(paneX, paneY, paneW, paneH, 0.22);
        fillH(paneX, transomY, paneW, 3, 0.86);
        fillH(midX, paneY, 3, paneH, 0.86);

        const txL = (hash01(row * 71.3 + col * 17.7 + 2.3) - 0.5) * 0.085;
        const tyL = (hash01(row * 19.1 + col * 89.3 + 2.3) - 0.5) * 0.065;
        const txR = (hash01(row * 59.7 + col * 43.1 + 2.3) - 0.5) * 0.085;
        const tyR = (hash01(row * 29.3 + col * 61.9 + 2.3) - 0.5) * 0.065;
        fillTilt(paneX, paneY, Math.floor(paneW * 0.5), paneH, txL, tyL);
        fillTilt(midX + 3, paneY, paneW - Math.floor(paneW * 0.5) - 3, paneH, txR, tyR);

        // Selective warm/cool occupied suite night glow.
        const isLit = (cluster > 0.62 && h2 > 0.24) || (floorSuiteSeed > 0.72 && h1 > 0.36);
        if (isLit) {
          const isWarm = h3 < 0.58;
          const baseE: [number, number, number] = isWarm
            ? h1 > 0.65
              ? [255, 204, 124]
              : [255, 232, 186]
            : [188, 224, 255];
          const lum = 0.44 + h2 * 0.54;
          const eGrad = eCtx.createLinearGradient(0, paneY, 0, paneY + paneH);
          eGrad.addColorStop(
            0,
            `rgb(${clampByte(baseE[0] * lum * 0.95)},${clampByte(baseE[1] * lum * 0.92)},${clampByte(baseE[2] * lum * 0.90)})`,
          );
          eGrad.addColorStop(
            1,
            `rgb(${clampByte(baseE[0] * lum * 0.42)},${clampByte(baseE[1] * lum * 0.40)},${clampByte(baseE[2] * lum * 0.44)})`,
          );
          eCtx.fillStyle = eGrad;
          eCtx.fillRect(paneX + 2, paneY + 2, paneW - 4, paneH - 4);
          eCtx.fillStyle = '#000000';
          eCtx.fillRect(paneX, transomY, paneW, 3);
          eCtx.fillRect(midX, paneY, 3, paneH);
        }
      }
    }

    // Bold structural diagrid X-bracing exoskeleton across 2x2 bay modules (Wisma Atria / Menara Maxis signature).
    const diagStep = colSpan / 4;
    const drawDiagStrut = (x0: number, y0: number, x1: number, y1: number) => {
      aCtx.strokeStyle = 'rgb(30,38,46)';
      aCtx.lineWidth = 13;
      aCtx.beginPath();
      aCtx.moveTo(x0, y0);
      aCtx.lineTo(x1, y1);
      aCtx.stroke();

      // Subtle metallic highlight flange on strut centerline.
      aCtx.strokeStyle = 'rgba(195,212,226,0.28)';
      aCtx.lineWidth = 3;
      aCtx.beginPath();
      aCtx.moveTo(x0, y0);
      aCtx.lineTo(x1, y1);
      aCtx.stroke();

      rCtx.strokeStyle = 'rgb(132,132,132)';
      rCtx.lineWidth = 13;
      rCtx.beginPath();
      rCtx.moveTo(x0, y0);
      rCtx.lineTo(x1, y1);
      rCtx.stroke();

      // Silhouette diagonal bracing against lit night interior panes.
      eCtx.strokeStyle = '#000000';
      eCtx.lineWidth = 15;
      eCtx.beginPath();
      eCtx.moveTo(x0, y0);
      eCtx.lineTo(x1, y1);
      eCtx.stroke();

      // Stamp elevated ridge into heightfield along the diagonal line.
      const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 0.5);
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const px = x0 + (x1 - x0) * t;
        const py = y0 + (y1 - y0) * t;
        fillH(px - 6, py - 6, 12, 12, 0.98);
      }
    };

    aCtx.save();
    rCtx.save();
    eCtx.save();
    aCtx.beginPath();
    aCtx.rect(0, 0, colSpan, virtH);
    aCtx.clip();
    rCtx.beginPath();
    rCtx.rect(0, 0, colSpan, virtH);
    rCtx.clip();
    eCtx.beginPath();
    eCtx.rect(0, 0, colSpan, virtH);
    eCtx.clip();

    for (let gy = 0; gy < 4; gy++) {
      for (let gx = 0; gx < 4; gx++) {
        const bx = gx * diagStep;
        const by = gy * diagStep;
        drawDiagStrut(bx, by, bx + diagStep, by + diagStep);
        drawDiagStrut(bx + diagStep, by, bx, by + diagStep);
      }
    }
    aCtx.restore();
    rCtx.restore();
    eCtx.restore();
  }

  // Column 1 (x in [1024..2048)): Style 1 sleek KLCC / TRX silver-spandrel horizontal glass with mechanical refuge louvers.
  {
    const xOff = 1024;
    const colSpan = 1024;
    const bays = 10;
    const floors = 8;
    const cellW = colSpan / bays;
    const cellH = virtH / floors;

    aCtx.fillStyle = 'rgb(112,124,136)';
    aCtx.fillRect(xOff, 0, colSpan, virtH);
    rCtx.fillStyle = 'rgb(116,116,116)';
    rCtx.fillRect(xOff, 0, colSpan, virtH);

    for (let row = 0; row < floors; row++) {
      const yTop = Math.floor(row * cellH);
      const yBot = Math.floor((row + 1) * cellH);
      const rowH = yBot - yTop;
      const spandrelH = Math.round(rowH * 0.30);
      const paneY = yTop + 3;
      const paneH = rowH - spandrelH - 5;
      const spY = yBot - spandrelH;
      const isRefuge = row === 0 || row === 4;
      const floorSuiteSeed = hash01(row * 23.7 + 9.4);

      // Continuous brushed-silver horizontal spandrel ribbon spanning the entire floor.
      const spGrad = aCtx.createLinearGradient(0, spY, 0, yBot);
      spGrad.addColorStop(0, 'rgb(194,204,214)');
      spGrad.addColorStop(0.22, 'rgb(154,166,178)');
      spGrad.addColorStop(0.82, 'rgb(122,134,146)');
      spGrad.addColorStop(1, 'rgb(84,94,104)');
      aCtx.fillStyle = spGrad;
      aCtx.fillRect(xOff, spY, colSpan, spandrelH);
      // Bright anodized horizontal sun-shade fin lip catching KL tropical sunlight.
      aCtx.fillStyle = 'rgb(218,226,234)';
      aCtx.fillRect(xOff, spY, colSpan, 4);
      rCtx.fillStyle = 'rgb(88,88,88)';
      rCtx.fillRect(xOff, spY, colSpan, spandrelH);
      fillH(xOff, spY, colSpan, spandrelH, 0.74);
      fillH(xOff, spY, colSpan, 4, 0.96);

      for (let col = 0; col < bays; col++) {
        const xLeft = xOff + Math.floor(col * cellW);
        const xRight = xOff + Math.floor((col + 1) * cellW);
        const colW = xRight - xLeft;
        const paneX = xLeft + 3;
        const paneW = colW - 6;

        const h1 = hash01(row * 29.1 + col * 17.3 + 5.7);
        const h2 = hash01(row * 41.9 + col * 31.1 + 14.3);
        const h3 = hash01(row * 13.7 + col * 59.3 + 21.9);
        const cluster = hash01(Math.floor(col * 0.4) * 19.7 + row * 37.3 + 4.1);

        if (isRefuge) {
          // Architectural mechanical refuge louver floor band (KLCC / TRX signature banding).
          aCtx.fillStyle = 'rgb(82,92,102)';
          aCtx.fillRect(paneX, paneY, paneW, paneH);
          rCtx.fillStyle = 'rgb(172,172,172)';
          rCtx.fillRect(paneX, paneY, paneW, paneH);
          fillH(paneX, paneY, paneW, paneH, 0.40);
          for (let ly = paneY + 2; ly < paneY + paneH - 2; ly += 6) {
            aCtx.fillStyle = 'rgba(14,18,24,0.52)';
            aCtx.fillRect(paneX, ly, paneW, 2);
            aCtx.fillStyle = 'rgba(202,212,222,0.28)';
            aCtx.fillRect(paneX, ly + 2, paneW, 2);
            fillH(paneX, ly, paneW, 2, 0.22);
            fillH(paneX, ly + 2, paneW, 2, 0.68);
          }
          continue;
        }

        // Sleek silver-blue horizontal architectural glass bay.
        const shade = 0.88 + h2 * 0.28;
        const pr = clampByte((206 * (1 - h1) + 168 * h1) * shade);
        const pg = clampByte((218 * (1 - h1) + 188 * h1) * shade);
        const pb = clampByte((228 * (1 - h1) + 206 * h1) * shade);
        const g = aCtx.createLinearGradient(0, paneY, 0, paneY + paneH);
        g.addColorStop(0, `rgb(${clampByte(pr * 1.14)},${clampByte(pg * 1.14)},${clampByte(pb * 1.12)})`);
        g.addColorStop(0.55, `rgb(${pr},${pg},${pb})`);
        g.addColorStop(1, `rgb(${clampByte(pr * 0.72)},${clampByte(pg * 0.75)},${clampByte(pb * 0.78)})`);
        aCtx.fillStyle = g;
        aCtx.fillRect(paneX, paneY, paneW, paneH);

        if (h2 > 0.48) {
          const blindH = Math.floor(paneH * (0.22 + h3 * 0.42));
          aCtx.fillStyle = 'rgba(224,230,236,0.26)';
          aCtx.fillRect(paneX + 2, paneY + 2, paneW - 4, blindH);
        }

        // Fine brushed aluminum vertical joint lines.
        const paneR = clampByte(22 + h3 * 18);
        rCtx.fillStyle = `rgb(${paneR},${paneR},${paneR})`;
        rCtx.fillRect(paneX, paneY, paneW, paneH);
        fillH(paneX, paneY, paneW, paneH, 0.20);

        const tx = (hash01(row * 61.3 + col * 23.7 + 7.1) - 0.5) * 0.065;
        const ty = (hash01(row * 17.9 + col * 79.1 + 7.1) - 0.5) * 0.05;
        fillTilt(paneX, paneY, paneW, paneH, tx, ty);

        // Corporate office floor glowing suites at night.
        const isLit = (cluster > 0.60 && h2 > 0.25) || (floorSuiteSeed > 0.70 && h1 > 0.34);
        if (isLit) {
          const isWarm = h3 < 0.48;
          const baseE: [number, number, number] = isWarm ? [255, 228, 178] : [196, 228, 255];
          const lum = 0.45 + h2 * 0.52;
          const eGrad = eCtx.createLinearGradient(0, paneY, 0, paneY + paneH);
          eGrad.addColorStop(
            0,
            `rgb(${clampByte(baseE[0] * lum * 0.96)},${clampByte(baseE[1] * lum * 0.94)},${clampByte(baseE[2] * lum * 0.92)})`,
          );
          eGrad.addColorStop(
            1,
            `rgb(${clampByte(baseE[0] * lum * 0.44)},${clampByte(baseE[1] * lum * 0.44)},${clampByte(baseE[2] * lum * 0.48)})`,
          );
          eCtx.fillStyle = eGrad;
          eCtx.fillRect(paneX + 2, paneY + 2, paneW - 4, paneH - 4);
        }
      }
    }
  }

  const map = new THREE.CanvasTexture(albedoC);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = anisotropy;
  map.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughC);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = anisotropy;
  roughnessMap.needsUpdate = true;

  const emissiveMap = new THREE.CanvasTexture(emissC);
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = anisotropy;
  emissiveMap.needsUpdate = true;

  // splitCols = 2 keeps normal finite-difference wrapping isolated inside each style column.
  const normalMap = heightToNormalTexture(
    height,
    width,
    heightPx,
    2.6,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    anisotropy,
    tiltX,
    tiltY,
    2,
  );

  return {
    map,
    normalMap,
    roughnessMap,
    emissiveMap,
    dispose() {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
      emissiveMap.dispose();
    },
  };
}

// Horizontal-repeating, 6-band architectural + shop interior atlas (1024x2048 desktop / 512x1024 mobile, strictly 4 samplers).
// Band coordinates (V in bottom-up Three.js UV space with safe mipmap inset margins):
//   0.00..0.18 : BAND_SHOP_INTERIOR    - 4 varied warm-lit 3D-perspective KL retail room interiors
//   0.19..0.37 : BAND_STONE_COMMERCIAL - Warm sunlit limestone/travertine office & mall facade
//   0.38..0.56 : BAND_SHOPHOUSE        - Pastel Malaysian shophouse upper floor with shutters & AC boxes
//   0.57..0.73 : BAND_KAMPUNG_TIMBER   - Horizontal painted Malay timber siding & wooden louvers
//   0.74..0.86 : BAND_CONCRETE         - Architectural concrete piers, lintels, parapets, roofs, plinths
//   0.87..0.99 : BAND_HVAC             - Rooftop mechanical louvers and exhaust fans
const BAND_SHOP_INTERIOR: [number, number] = [0.006, 0.174];
const BAND_STONE_COMMERCIAL: [number, number] = [0.196, 0.364];
const BAND_SHOPHOUSE: [number, number] = [0.386, 0.554];
const BAND_KAMPUNG_TIMBER: [number, number] = [0.576, 0.724];
const BAND_CONCRETE: [number, number] = [0.746, 0.854];
const BAND_HVAC: [number, number] = [0.876, 0.986];

function vRangeToCanvasY(heightPx: number, v0: number, v1: number): [number, number] {
  // CanvasTexture uses flipY=true so canvas y=0 maps to V=1.
  const yTop = Math.round((1 - v1) * heightPx);
  const yBot = Math.round((1 - v0) * heightPx);
  return [yTop, yBot];
}

function createArchitecturalAtlas(scans: ScanTextures, aniso: number): PbrFacadeSet {
  if (typeof document === 'undefined') return makeFallbackFacadeSet();

  const width = aniso <= 2 ? 512 : 1024;
  const heightPx = aniso <= 2 ? 1024 : 2048;
  const scale = width / 1024;
  const virtW = 1024;
  const virtH = 2048;

  const albedoC = document.createElement('canvas');
  const roughC = document.createElement('canvas');
  const emissC = document.createElement('canvas');
  albedoC.width = roughC.width = emissC.width = width;
  albedoC.height = roughC.height = emissC.height = heightPx;

  const aCtx = albedoC.getContext('2d')!;
  const rCtx = roughC.getContext('2d')!;
  const eCtx = emissC.getContext('2d')!;

  aCtx.scale(scale, scale);
  rCtx.scale(scale, scale);
  eCtx.scale(scale, scale);

  const height = new Float32Array(width * heightPx);

  // Neutral real Poly Haven plaster base across the virtual 1024x2048 atlas.
  stampNeutralScan(aCtx, scans.plaster.map, 0, 0, virtW, virtH, 214, 1.32);
  // Concrete scan for concrete piers/lintels/parapets/HVAC bands (V 0.73..1.0).
  const [concY0, concY1] = vRangeToCanvasY(virtH, 0.73, 1.0);
  stampNeutralScan(aCtx, scans.concrete.map, 0, concY0, virtW, concY1 - concY0, 202, 1.42);
  // Subtle travertine limestone base for commercial band (V 0.185..0.375).
  const [stoneY0, stoneY1] = vRangeToCanvasY(virtH, 0.185, 0.375);
  stampNeutralScan(aCtx, scans.plaster.map, 0, stoneY0, virtW, stoneY1 - stoneY0, 222, 1.25);

  rCtx.fillStyle = 'rgb(218,218,218)';
  rCtx.fillRect(0, 0, virtW, virtH);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, virtW, virtH);
  height.fill(0.76);

  // Subtle plaster micro-grain noise across the heightfield for tactile sun grazing.
  for (let y = 0; y < heightPx; y++) {
    const r = y * width;
    for (let x = 0; x < width; x++) {
      height[r + x] += (hash01(x * 0.71 + y * 1.13) - 0.5) * 0.04;
    }
  }

  const fillH = (x0: number, y0: number, w: number, h: number, val: number) => {
    const sx = Math.max(0, Math.floor(x0 * scale));
    const sy = Math.max(0, Math.floor(y0 * scale));
    const ex = Math.min(width, Math.ceil((x0 + w) * scale));
    const ey = Math.min(heightPx, Math.ceil((y0 + h) * scale));
    for (let py = sy; py < ey; py++) {
      const ro = py * width;
      for (let px = sx; px < ex; px++) {
        height[ro + px] = val;
      }
    }
  };

  // BAND 6: Rooftop Mechanical Louvers & Exhaust Fans (V 0.87..0.99)
  {
    const [y0, y1] = vRangeToCanvasY(virtH, 0.87, 1.0);
    const bh = y1 - y0;
    aCtx.fillStyle = 'rgb(144,148,154)';
    aCtx.fillRect(0, y0, virtW, bh);
    rCtx.fillStyle = 'rgb(142,142,142)';
    rCtx.fillRect(0, y0, virtW, bh);
    fillH(0, y0, virtW, bh, 0.78);
    for (let b = 0; b < 4; b++) {
      const bx = b * 256 + 22;
      const bw = 212;
      const by = y0 + 22;
      const vh = bh - 44;
      aCtx.fillStyle = 'rgb(62,68,74)';
      aCtx.fillRect(bx, by, bw, vh);
      fillH(bx, by, bw, vh, 0.30);
      for (let ly = by + 6; ly < by + vh - 4; ly += 10) {
        aCtx.fillStyle = 'rgb(124,130,136)';
        aCtx.fillRect(bx + 3, ly, bw - 6, 4);
        aCtx.fillStyle = 'rgb(32,36,42)';
        aCtx.fillRect(bx + 3, ly + 4, bw - 6, 3);
        fillH(bx + 3, ly, bw - 6, 4, 0.68);
        fillH(bx + 3, ly + 4, bw - 6, 3, 0.20);
      }
      if (b % 2 === 1) {
        const cx = bx + bw * 0.5;
        const cy = by + vh * 0.5;
        aCtx.strokeStyle = 'rgb(168,172,178)';
        aCtx.lineWidth = 5;
        aCtx.beginPath();
        aCtx.arc(cx, cy, Math.min(vh * 0.40, 48), 0, Math.PI * 2);
        aCtx.stroke();
      }
    }
  }

  // BAND 5: Architectural Concrete Piers, Lintels, Parapets, Roofs & Plinths (V 0.74..0.86)
  {
    const [y0, y1] = vRangeToCanvasY(virtH, 0.74, 0.87);
    const bh = y1 - y0;
    aCtx.fillStyle = 'rgba(20,20,24,0.14)';
    for (let x = 0; x < virtW; x += 128) {
      aCtx.fillRect(x, y0, 2, bh);
      fillH(x, y0, 2, bh, 0.62);
    }
    aCtx.fillRect(0, Math.round(y0 + bh * 0.5), virtW, 2);
    fillH(0, Math.round(y0 + bh * 0.5), virtW, 2, 0.62);
    // Subtle granite grounding band near bottom of pier/plinth band.
    aCtx.fillStyle = 'rgba(24,24,28,0.16)';
    aCtx.fillRect(0, y1 - 18, virtW, 18);
    rCtx.fillStyle = 'rgb(226,226,226)';
    rCtx.fillRect(0, y0, virtW, bh);
  }

  // BAND 4: Kampung Baru Horizontal Painted Malay Timber Siding & Wooden Louvers (V 0.57..0.73)
  {
    const [y0, y1] = vRangeToCanvasY(virtH, 0.57, 0.735);
    const bh = y1 - y0;
    // Horizontal overlapping clapboard planks across the full band.
    const plankH = 22;
    for (let py = y0; py < y1; py += plankH) {
      const idx = Math.floor((py - y0) / plankH);
      const tone = 204 + Math.round((hash01(idx * 17.3) - 0.5) * 20);
      const pg = aCtx.createLinearGradient(0, py, 0, py + plankH);
      pg.addColorStop(0, `rgb(${tone + 10},${tone + 6},${tone - 4})`);
      pg.addColorStop(0.84, `rgb(${tone - 8},${tone - 12},${tone - 20})`);
      pg.addColorStop(1, 'rgb(74,64,52)');
      aCtx.fillStyle = pg;
      aCtx.fillRect(0, py, virtW, plankH);
      fillH(0, py, virtW, plankH - 3, 0.80);
      fillH(0, py + plankH - 3, virtW, 3, 0.44);
    }
    rCtx.fillStyle = 'rgb(206,206,206)';
    rCtx.fillRect(0, y0, virtW, bh);

    // Painted timber eave fascia and base batten.
    aCtx.fillStyle = 'rgb(236,228,212)';
    aCtx.fillRect(0, y0, virtW, 16);
    aCtx.fillStyle = 'rgb(112,86,62)';
    aCtx.fillRect(0, y1 - 14, virtW, 14);
    fillH(0, y0, virtW, 16, 0.94);

    const bayW = virtW / 4;
    for (let b = 0; b < 4; b++) {
      const bx = b * bayW;
      // Vertical timber corner post.
      aCtx.fillStyle = 'rgb(228,220,204)';
      aCtx.fillRect(bx, y0 + 16, 16, bh - 30);
      fillH(bx, y0 + 16, 16, bh - 30, 0.92);

      // Traditional Malay timber window with louvered upper ventilation transom and wooden shutters.
      const wx = bx + 62;
      const wy = y0 + 52;
      const ww = bayW - 124;
      const wh = bh - 124;

      // Carved wooden ventilation grille transom above window.
      aCtx.fillStyle = 'rgb(122,82,52)';
      aCtx.fillRect(wx - 8, wy - 28, ww + 16, 26);
      fillH(wx - 8, wy - 28, ww + 16, 26, 0.64);
      for (let lx = wx; lx < wx + ww; lx += 10) {
        aCtx.fillStyle = 'rgb(42,30,22)';
        aCtx.fillRect(lx, wy - 22, 4, 14);
        fillH(lx, wy - 22, 4, 14, 0.24);
      }

      // Window frame & dark glazed casement recess.
      aCtx.fillStyle = 'rgb(234,228,216)';
      aCtx.fillRect(wx - 6, wy - 4, ww + 12, wh + 10);
      const wg = aCtx.createLinearGradient(0, wy, 0, wy + wh);
      wg.addColorStop(0, 'rgb(52,66,76)');
      wg.addColorStop(1, 'rgb(22,26,30)');
      aCtx.fillStyle = wg;
      aCtx.fillRect(wx, wy, ww, wh);
      rCtx.fillStyle = 'rgb(46,46,46)';
      rCtx.fillRect(wx, wy, ww, wh);
      fillH(wx, wy, ww, wh, 0.22);

      // Wooden casement muntins.
      aCtx.fillStyle = 'rgb(228,222,208)';
      aCtx.fillRect(wx + Math.floor(ww * 0.5) - 2, wy, 4, wh);
      aCtx.fillRect(wx, wy + Math.floor(wh * 0.45), ww, 4);

      // Paired painted wooden louvered shutters.
      const shutW = 32;
      const shutCol = b % 2 === 0 ? [96, 62, 42] : [52, 92, 74];
      for (const side of [-1, 1]) {
        const sx = side === -1 ? wx - shutW - 2 : wx + ww + 2;
        aCtx.fillStyle = `rgb(${shutCol[0]},${shutCol[1]},${shutCol[2]})`;
        aCtx.fillRect(sx, wy, shutW, wh);
        fillH(sx, wy, shutW, wh, 0.88);
        for (let ly = wy + 6; ly < wy + wh - 4; ly += 8) {
          aCtx.fillStyle = 'rgba(0,0,0,0.34)';
          aCtx.fillRect(sx + 4, ly, shutW - 8, 2);
          fillH(sx + 4, ly, shutW - 8, 2, 0.54);
        }
      }

      // Cozy warm kampung house glow at night.
      if (b === 0 || b === 2) {
        eCtx.fillStyle = b === 0 ? 'rgb(255,202,118)' : 'rgb(255,222,158)';
        eCtx.fillRect(wx + 4, wy + 4, ww - 8, wh - 8);
        eCtx.fillStyle = '#000000';
        eCtx.fillRect(wx + Math.floor(ww * 0.5) - 2, wy, 4, wh);
        eCtx.fillRect(wx, wy + Math.floor(wh * 0.45), ww, 4);
      }
    }
  }

  // BAND 3: Pastel Malaysian Shophouse Upper Floor with Shutters & AC Boxes (V 0.38..0.56)
  {
    const [y0, y1] = vRangeToCanvasY(virtH, 0.38, 0.565);
    const bh = y1 - y0;
    // Ornate heritage stucco cornice moldings + tropical rainwater drip shadow.
    aCtx.fillStyle = 'rgb(240,234,222)';
    aCtx.fillRect(0, y0, virtW, 22);
    aCtx.fillRect(0, y1 - 14, virtW, 14);
    aCtx.fillStyle = 'rgba(38,30,24,0.28)';
    aCtx.fillRect(0, y0 + 22, virtW, 10);
    fillH(0, y0, virtW, 22, 0.98);
    fillH(0, y1 - 14, virtW, 14, 0.94);

    const bayW = virtW / 4;
    for (let b = 0; b < 4; b++) {
      const bx = b * bayW;
      // Classical pilasters flanking shophouse bays.
      aCtx.fillStyle = 'rgba(242,237,226,0.74)';
      aCtx.fillRect(bx, y0 + 22, 18, bh - 36);
      fillH(bx, y0 + 22, 18, bh - 36, 0.92);

      const wx = bx + 68;
      const wy = y0 + 62;
      const ww = bayW - 136;
      const wh = bh - 136;

      // Plaster surround.
      aCtx.fillStyle = 'rgb(240,234,220)';
      aCtx.fillRect(wx - 10, wy - 10, ww + 20, wh + 20);
      fillH(wx - 10, wy - 10, ww + 20, wh + 20, 0.88);
      // Deep interior casement glass recess.
      const g = aCtx.createLinearGradient(0, wy, 0, wy + wh);
      g.addColorStop(0, 'rgb(52,72,88)');
      g.addColorStop(1, 'rgb(20,24,30)');
      aCtx.fillStyle = g;
      aCtx.fillRect(wx, wy, ww, wh);
      rCtx.fillStyle = 'rgb(44,44,44)';
      rCtx.fillRect(wx, wy, ww, wh);
      fillH(wx, wy, ww, wh, 0.22);

      // White casement grid bars.
      aCtx.fillStyle = 'rgb(230,226,216)';
      aCtx.fillRect(wx + Math.floor(ww * 0.5) - 2, wy, 4, wh);
      aCtx.fillRect(wx, wy + Math.floor(wh * 0.42), ww, 4);

      // Flanked louvered wooden shutters.
      const shutW = 36;
      const shutColor = b % 2 === 0 ? [58, 102, 82] : [118, 72, 48];
      for (const side of [-1, 1]) {
        const sx = side === -1 ? wx - shutW - 2 : wx + ww + 2;
        aCtx.fillStyle = `rgb(${shutColor[0]},${shutColor[1]},${shutColor[2]})`;
        aCtx.fillRect(sx, wy, shutW, wh);
        fillH(sx, wy, shutW, wh, 0.86);
        rCtx.fillStyle = 'rgb(198,198,198)';
        rCtx.fillRect(sx, wy, shutW, wh);
        for (let ly = wy + 7; ly < wy + wh - 5; ly += 9) {
          aCtx.fillStyle = 'rgba(0,0,0,0.36)';
          aCtx.fillRect(sx + 4, ly, shutW - 8, 3);
          fillH(sx + 4, ly, shutW - 8, 3, 0.56);
        }
      }

      // Split AC outdoor condenser box under sill on alternate bays.
      if (b === 0 || b === 2) {
        const acX = wx + 8;
        const acY = wy + wh + 18;
        aCtx.fillStyle = 'rgb(212,210,202)';
        aCtx.fillRect(acX, acY, 46, 30);
        aCtx.fillStyle = 'rgb(48,52,58)';
        aCtx.beginPath();
        aCtx.arc(acX + 16, acY + 15, 10, 0, Math.PI * 2);
        aCtx.fill();
        fillH(acX, acY, 46, 30, 0.96);
      }

      // Subtle tropical rainwater drip staining below sills.
      const drip = aCtx.createLinearGradient(0, wy + wh + 8, 0, y1 - 14);
      drip.addColorStop(0, 'rgba(30,26,22,0.22)');
      drip.addColorStop(1, 'rgba(30,26,22,0.0)');
      aCtx.fillStyle = drip;
      aCtx.fillRect(wx - 4, wy + wh + 8, ww + 8, 34);

      if (b === 1 || b === 3) {
        eCtx.fillStyle = b === 1 ? 'rgb(255,198,118)' : 'rgb(255,222,162)';
        eCtx.fillRect(wx + 4, wy + 4, ww - 8, wh - 8);
        eCtx.fillStyle = '#000000';
        eCtx.fillRect(wx + Math.floor(ww * 0.5) - 2, wy, 4, wh);
        eCtx.fillRect(wx, wy + Math.floor(wh * 0.42), ww, 4);
      }
    }
  }

  // BAND 2: Warm Sunlit Limestone / Travertine Commercial Office & Mall Facade (V 0.19..0.37)
  {
    const [y0, y1] = vRangeToCanvasY(virtH, 0.19, 0.375);
    const bh = y1 - y0;

    // Warm travertine ashlar stone panel coursing lines.
    aCtx.fillStyle = 'rgba(92,80,64,0.14)';
    for (let cy = y0 + 36; cy < y1 - 24; cy += 48) {
      aCtx.fillRect(0, cy, virtW, 2);
      fillH(0, cy, virtW, 2, 0.64);
    }
    for (let cx = 0; cx < virtW; cx += 128) {
      aCtx.fillRect(cx, y0 + 26, 2, bh - 44);
      fillH(cx, y0 + 26, 2, bh - 44, 0.66);
    }

    // Projecting horizontal concrete/limestone slab ledges at top and bottom of every story with crisp underside shadow.
    aCtx.fillStyle = 'rgb(246,241,232)';
    aCtx.fillRect(0, y0, virtW, 26);
    aCtx.fillStyle = 'rgba(22,20,18,0.42)';
    aCtx.fillRect(0, y0 + 26, virtW, 14);
    aCtx.fillStyle = 'rgb(232,226,214)';
    aCtx.fillRect(0, y1 - 18, virtW, 18);
    fillH(0, y0, virtW, 26, 0.99);
    fillH(0, y0 + 26, virtW, 14, 0.66);
    fillH(0, y1 - 18, virtW, 18, 0.94);

    const bayW = virtW / 4;
    for (let b = 0; b < 4; b++) {
      const bx = b * bayW;
      const h1 = hash01(b * 17.3 + 4.1);
      const h2 = hash01(b * 29.7 + 9.2);

      // Deeply modeled vertical limestone fins framing each window bay.
      aCtx.fillStyle = 'rgba(244,238,228,0.78)';
      aCtx.fillRect(bx, y0 + 26, 22, bh - 44);
      aCtx.fillStyle = 'rgba(24,22,20,0.28)';
      aCtx.fillRect(bx + 22, y0 + 26, 8, bh - 44);
      fillH(bx, y0 + 26, 22, bh - 44, 0.94);

      // Crisp deeply shadowed rectangular recessed commercial window bay.
      const wx = bx + 38;
      const wy = y0 + 62;
      const ww = bayW - 68;
      const wh = bh - 134;

      // Deep shadowed concrete reveal box around window opening.
      aCtx.fillStyle = 'rgba(18,22,26,0.78)';
      aCtx.fillRect(wx - 10, wy - 12, ww + 20, wh + 18);
      fillH(wx - 10, wy - 12, ww + 20, wh + 18, 0.36);

      // Projecting stone window sill catching sunlight.
      aCtx.fillStyle = 'rgb(232,226,214)';
      aCtx.fillRect(wx - 12, wy + wh + 2, ww + 24, 14);
      aCtx.fillStyle = 'rgba(22,20,18,0.30)';
      aCtx.fillRect(wx - 12, wy + wh + 16, ww + 24, 7);
      fillH(wx - 12, wy + wh + 2, ww + 24, 14, 0.97);

      // Tinted architectural glass pane with sky gradient and subtle blinds.
      const g = aCtx.createLinearGradient(0, wy, 0, wy + wh);
      g.addColorStop(0, 'rgb(58,82,102)');
      g.addColorStop(0.55, 'rgb(30,44,58)');
      g.addColorStop(1, 'rgb(18,24,32)');
      aCtx.fillStyle = g;
      aCtx.fillRect(wx, wy, ww, wh);
      fillH(wx, wy, ww, wh, 0.16);
      rCtx.fillStyle = 'rgb(36,36,36)';
      rCtx.fillRect(wx, wy, ww, wh);

      if (h1 > 0.25) {
        const drop = Math.round(wh * (0.24 + h2 * 0.40));
        aCtx.fillStyle = 'rgba(220,214,200,0.30)';
        aCtx.fillRect(wx + 4, wy + 4, ww - 8, drop);
      }

      // Dark bronze-anodized aluminum frame & 3-pane mullions.
      aCtx.fillStyle = 'rgb(48,52,58)';
      aCtx.fillRect(wx, wy, ww, 5);
      aCtx.fillRect(wx, wy + wh - 5, ww, 5);
      aCtx.fillRect(wx, wy, 5, wh);
      aCtx.fillRect(wx + ww - 5, wy, 5, wh);
      const m1 = wx + Math.floor(ww / 3);
      const m2 = wx + Math.floor((ww * 2) / 3);
      aCtx.fillRect(m1, wy, 4, wh);
      aCtx.fillRect(m2, wy, 4, wh);
      rCtx.fillStyle = 'rgb(144,144,144)';
      rCtx.fillRect(m1, wy, 4, wh);
      rCtx.fillRect(m2, wy, 4, wh);
      fillH(m1, wy, 4, wh, 0.72);
      fillH(m2, wy, 4, wh, 0.72);

      // Selective warm/cool night emissive commercial interiors.
      if (b !== 2) {
        const colE = b === 0 ? 'rgb(255,216,144)' : b === 1 ? 'rgb(255,234,192)' : 'rgb(190,222,255)';
        eCtx.fillStyle = colE;
        eCtx.fillRect(wx + 5, wy + 5, ww - 10, wh - 10);
        eCtx.fillStyle = '#000000';
        eCtx.fillRect(m1, wy, 4, wh);
        eCtx.fillRect(m2, wy, 4, wh);
      }
    }
  }

  // BAND 1: 4 Varied Warm-Lit 3D-Perspective KL Retail Shop Interiors (V 0.00..0.18)
  // Visible inside real 3D recessed kaki lima colonnade shopfronts.
  {
    const [y0, y1] = vRangeToCanvasY(virtH, 0.0, 0.185);
    const bh = y1 - y0;
    const bayW = virtW / 4;

    // Dark anodized top storefront header & granite kickplate at sidewalk floor.
    aCtx.fillStyle = 'rgb(42,46,52)';
    aCtx.fillRect(0, y0, virtW, 18);
    aCtx.fillStyle = 'rgb(84,82,78)';
    aCtx.fillRect(0, y1 - 22, virtW, 22);
    fillH(0, y0, virtW, 18, 0.90);
    fillH(0, y1 - 22, virtW, 22, 0.88);

    for (let b = 0; b < 4; b++) {
      const bx = b * bayW;
      const sx = bx + 10;
      const sy = y0 + 20;
      const sw = bayW - 20;
      const sh = bh - 44;
      const midX = sx + sw * 0.5;
      const horizonY = sy + sh * 0.56;

      // Room interior 1-point perspective walls, ceiling, floor, and back wall.
      const backW = sw * 0.56;
      const backH = sh * 0.54;
      const backX = midX - backW * 0.5;
      const backY = sy + sh * 0.22;

      const drawRoomShell = (
        ctx: CanvasRenderingContext2D,
        ceilCol: string,
        wallL: string,
        wallR: string,
        backCol: string,
        floorCol: string,
      ) => {
        // Ceiling trapezoid
        ctx.fillStyle = ceilCol;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + sw, sy);
        ctx.lineTo(backX + backW, backY);
        ctx.lineTo(backX, backY);
        ctx.closePath();
        ctx.fill();
        // Floor trapezoid
        ctx.fillStyle = floorCol;
        ctx.beginPath();
        ctx.moveTo(sx, sy + sh);
        ctx.lineTo(sx + sw, sy + sh);
        ctx.lineTo(backX + backW, backY + backH);
        ctx.lineTo(backX, backY + backH);
        ctx.closePath();
        ctx.fill();
        // Left & right side walls
        ctx.fillStyle = wallL;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(backX, backY);
        ctx.lineTo(backX, backY + backH);
        ctx.lineTo(sx, sy + sh);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = wallR;
        ctx.beginPath();
        ctx.moveTo(sx + sw, sy);
        ctx.lineTo(backX + backW, backY);
        ctx.lineTo(backX + backW, backY + backH);
        ctx.lineTo(sx + sw, sy + sh);
        ctx.closePath();
        ctx.fill();
        // Back wall
        ctx.fillStyle = backCol;
        ctx.fillRect(backX, backY, backW, backH);
      };

      if (b === 0) {
        // Bay 0: Traditional KL Kopitiam (deep warm timber ceiling, tiled walls, drink counter, pendant lamps).
        drawRoomShell(aCtx, '#423426', '#9e7a52', '#8a6844', '#b89468', '#544638');
        drawRoomShell(eCtx, '#6c4820', '#865826', '#724a20', '#c88c42', '#2c1e10');
        // Back menu board & warm tiled drink counter.
        aCtx.fillStyle = '#1f382d';
        aCtx.fillRect(backX + 12, backY + 12, backW - 24, 34);
        eCtx.fillStyle = '#d49a4c';
        eCtx.fillRect(backX + 18, backY + 18, backW - 36, 18);
        aCtx.fillStyle = '#7c6852';
        aCtx.fillRect(backX + 6, backY + backH * 0.62, backW - 12, backH * 0.38);
        eCtx.fillStyle = '#402814';
        eCtx.fillRect(backX + 6, backY + backH * 0.62, backW - 12, backH * 0.38);
        // Hanging warm pendant lamps.
        for (const lx of [midX - 36, midX + 36]) {
          aCtx.fillStyle = '#f6dc9c';
          aCtx.beginPath();
          aCtx.arc(lx, sy + 44, 10, 0, Math.PI * 2);
          aCtx.fill();
          eCtx.fillStyle = '#ebb864';
          eCtx.beginPath();
          eCtx.arc(lx, sy + 44, 13, 0, Math.PI * 2);
          eCtx.fill();
        }
        // Round marble kopitiam tables & dark wooden chairs silhouetted clearly in foreground.
        for (const tx of [sx + sw * 0.30, sx + sw * 0.70]) {
          aCtx.fillStyle = '#d8d0c2';
          aCtx.fillRect(tx - 24, horizonY + 34, 48, 12);
          aCtx.fillStyle = '#382216';
          aCtx.fillRect(tx - 6, horizonY + 46, 12, 42);
          aCtx.fillRect(tx - 34, horizonY + 46, 14, 36);
          aCtx.fillRect(tx + 20, horizonY + 46, 14, 36);
          eCtx.fillStyle = 'rgba(14,10,6,0.78)';
          eCtx.fillRect(tx - 34, horizonY + 34, 68, 54);
        }
      } else if (b === 1) {
        // Bay 1: KL Convenience Mini-Mart (deeper architectural contrast, colorful stocked aisles, warm-lit chillers).
        drawRoomShell(aCtx, '#525c64', '#7e8890', '#6e7880', '#9ea8b0', '#484e54');
        drawRoomShell(eCtx, '#8c7e6a', '#6e6456', '#5e564a', '#a8967c', '#26221e');
        // Overhead fluorescent ceiling tubes.
        for (const fy of [sy + 20, sy + 42]) {
          aCtx.fillStyle = '#e8f0f4';
          aCtx.fillRect(midX - 58, fy, 116, 7);
          eCtx.fillStyle = '#e2c898';
          eCtx.fillRect(midX - 58, fy, 116, 7);
        }
        // Back wall illuminated beverage chiller fridges.
        for (let f = 0; f < 3; f++) {
          const fx = backX + 8 + f * ((backW - 16) / 3);
          const fw = (backW - 22) / 3;
          aCtx.fillStyle = f === 1 ? '#8cb0cc' : '#a2ba96';
          aCtx.fillRect(fx, backY + 14, fw, backH - 20);
          eCtx.fillStyle = f === 1 ? '#a8c2d2' : '#c4be9c';
          eCtx.fillRect(fx + 2, backY + 16, fw - 4, backH - 24);
        }
        // Stocked colorful aisle gondolas silhouetted cleanly at night.
        const shelfCols = ['#c43b37', '#d89232', '#2e8262', '#2c6aa4', '#d4ba48'];
        for (let row = 0; row < 4; row++) {
          const ry = horizonY + 12 + row * 22;
          aCtx.fillStyle = '#30343a';
          aCtx.fillRect(sx + 18, ry + 14, sw - 36, 4);
          for (let p = 0; p < 7; p++) {
            aCtx.fillStyle = shelfCols[(row + p) % shelfCols.length];
            aCtx.fillRect(sx + 22 + p * 27, ry, 20, 14);
          }
          eCtx.fillStyle = 'rgba(16,14,12,0.74)';
          eCtx.fillRect(sx + 18, ry, sw - 36, 17);
        }
      } else if (b === 2) {
        // Bay 2: Boutique / Electronics Showcase (dark ceiling, warm walnut wall shelving, glowing display niches).
        drawRoomShell(aCtx, '#362f28', '#786858', '#68584a', '#9c8870', '#483f36');
        drawRoomShell(eCtx, '#4e3820', '#705030', '#5e4226', '#ba8a4a', '#241a12');
        // Warm illuminated recessed wall display niches.
        for (let n = 0; n < 3; n++) {
          const nxPos = backX + 10 + n * ((backW - 20) / 3);
          const nw = (backW - 28) / 3;
          aCtx.fillStyle = '#d8c098';
          aCtx.fillRect(nxPos, backY + 16, nw, backH * 0.56);
          eCtx.fillStyle = '#d8a458';
          eCtx.fillRect(nxPos, backY + 16, nw, backH * 0.56);
        }
        // Foreground dark walnut & glass showcase counter.
        aCtx.fillStyle = '#8c7860';
        aCtx.fillRect(sx + 34, horizonY + 28, sw - 68, 56);
        aCtx.fillStyle = '#5c7c8e';
        aCtx.fillRect(sx + 38, horizonY + 32, sw - 76, 20);
        eCtx.fillStyle = 'rgba(18,14,10,0.72)';
        eCtx.fillRect(sx + 34, horizonY + 48, sw - 68, 36);
        eCtx.fillStyle = '#c8964e';
        eCtx.fillRect(sx + 38, horizonY + 32, sw - 76, 14);
      } else {
        // Bay 3: Modern Bakery / Optician Reception (warm sandstone & oak palette, cozy amber night glow).
        drawRoomShell(aCtx, '#544e46', '#8a8278', '#787066', '#a89c8e', '#524c44');
        drawRoomShell(eCtx, '#7c6240', '#7e6442', '#6c5438', '#c89c5e', '#2a221a');
        // Backlit wall signage / oak frame display racks.
        aCtx.fillStyle = '#205c52';
        aCtx.fillRect(backX + 16, backY + 14, backW - 32, 26);
        eCtx.fillStyle = '#88c4b4';
        eCtx.fillRect(backX + 20, backY + 18, backW - 40, 18);
        // Warm oak reception desk silhouetted cleanly against warm back wall.
        aCtx.fillStyle = '#c8beae';
        aCtx.fillRect(sx + 36, horizonY + 26, sw - 72, 60);
        aCtx.fillStyle = '#8a6038';
        aCtx.fillRect(sx + 36, horizonY + 26, sw - 72, 10);
        eCtx.fillStyle = 'rgba(16,14,12,0.76)';
        eCtx.fillRect(sx + 36, horizonY + 30, sw - 72, 56);
      }

      // Subtle glossy storefront glazing sheen & interior depth shadow gradient.
      const glassGrad = aCtx.createLinearGradient(0, sy, 0, sy + sh);
      glassGrad.addColorStop(0, 'rgba(18,22,28,0.38)');
      glassGrad.addColorStop(0.28, 'rgba(255,250,240,0.08)');
      glassGrad.addColorStop(0.75, 'rgba(18,20,24,0.12)');
      glassGrad.addColorStop(1, 'rgba(14,16,20,0.32)');
      aCtx.fillStyle = glassGrad;
      aCtx.fillRect(sx, sy, sw, sh);

      // Glossy front glazing roughness vs matte framing mullions.
      rCtx.fillStyle = 'rgb(38,38,38)';
      rCtx.fillRect(sx, sy, sw, sh);
      fillH(sx, sy, sw, sh, 0.14);

      // Dark anodized aluminum shopfront frame, glass door & transom bar.
      const transomY = sy + 46;
      const doorX = sx + Math.floor(sw * 0.66);
      aCtx.fillStyle = 'rgb(42,46,52)';
      aCtx.fillRect(sx, sy, sw, 6);
      aCtx.fillRect(sx, sy + sh - 6, sw, 6);
      aCtx.fillRect(sx, sy, 6, sh);
      aCtx.fillRect(sx + sw - 6, sy, 6, sh);
      aCtx.fillRect(sx, transomY, sw, 6);
      aCtx.fillRect(doorX, sy, 6, sh);
      // Aluminum pull handle on shop door.
      aCtx.fillStyle = 'rgb(200,206,212)';
      aCtx.fillRect(doorX + 12, horizonY + 8, 4, 34);

      rCtx.fillStyle = 'rgb(142,142,142)';
      rCtx.fillRect(sx, transomY, sw, 6);
      rCtx.fillRect(doorX, sy, 6, sh);
      fillH(sx, transomY, sw, 6, 0.78);
      fillH(doorX, sy, 6, sh, 0.78);

      // Keep mullions silhouetted dark against warm lit shop interiors.
      eCtx.fillStyle = '#000000';
      eCtx.fillRect(bx, y0, 10, bh);
      eCtx.fillRect(bx + bayW - 10, y0, 10, bh);
      eCtx.fillRect(sx, sy, sw, 6);
      eCtx.fillRect(sx, sy + sh - 6, sw, 6);
      eCtx.fillRect(sx, transomY, sw, 6);
      eCtx.fillRect(doorX, sy, 6, sh);
    }
  }

  const map = new THREE.CanvasTexture(albedoC);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = aniso;
  map.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughC);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = aniso;
  roughnessMap.needsUpdate = true;

  const emissiveMap = new THREE.CanvasTexture(emissC);
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.ClampToEdgeWrapping;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = aniso;
  emissiveMap.needsUpdate = true;

  const normalMap = heightToNormalTexture(
    height,
    width,
    heightPx,
    3.2,
    THREE.RepeatWrapping,
    THREE.ClampToEdgeWrapping,
    aniso,
  );

  return {
    map,
    normalMap,
    roughnessMap,
    emissiveMap,
    dispose() {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
      emissiveMap.dispose();
    },
  };
}

// 24-tile 2:1 parody Malaysian shop fascia atlas (1024x768, 4 cols x 6 rows of 256x128) with zero real trademarks.
function createSignAtlas(): THREE.CanvasTexture {
  const w = 1024;
  const h = 768;
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([160, 40, 40, 255]), 1, 1, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex as unknown as THREE.CanvasTexture;
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const tiles: Array<{ bg: string; fg: string; border: string; text: string; sub: string }> = [
      { bg: '#0f4c3a', fg: '#fff4d2', border: '#e5b94c', text: 'RESTORAN MAJU 24J', sub: 'NASI KANDAR & ROTI' },
      { bg: '#6e1e1a', fg: '#ffe29a', border: '#d9a441', text: 'KEDAI KOPI AH SENG', sub: 'KOPITIAM KL' },
      { bg: '#f0f5f4', fg: '#0c5b4f', border: '#188c76', text: 'KLINIK BINTANG', sub: 'PERUBATAN AM' },
      { bg: '#136647', fg: '#ffffff', border: '#8ee0b4', text: 'FARMASI CERIA', sub: 'KESIHATAN' },
      { bg: '#1b2d4a', fg: '#ffd45e', border: '#e06b38', text: 'KEDAI MOTOR PAK DIN', sub: 'SERVIS & ALAT GANTI' },
      { bg: '#6c1f44', fg: '#ffebd6', border: '#e6b273', text: 'KEDAI KAIN AMINAH', sub: 'BATIK & SUTERA' },
      { bg: '#1a3852', fg: '#d6f2ff', border: '#5fb6d9', text: 'OPTIK SENTRAL', sub: 'CERMIN MATA' },
      { bg: '#8f2518', fg: '#fff0c4', border: '#f0b844', text: 'ROTI CANAI MAJU', sub: 'PANAS 24 JAM' },
      { bg: '#14446e', fg: '#ffe47a', border: '#54b89c', text: 'PASAR MINI 88', sub: 'BARANG RUNCIT' },
      { bg: '#8f1820', fg: '#ffd97d', border: '#e3a528', text: 'ALOR WOK', sub: 'SEAFOOD KL' },
      { bg: '#8c3f10', fg: '#fff1c1', border: '#f4b942', text: 'SATE BINTANG', sub: 'BAKAR ARANG' },
      { bg: '#17233a', fg: '#9ee8e2', border: '#e68c64', text: 'TAPAU NOW', sub: 'EXPRESS' },
      { bg: '#213a6e', fg: '#fff4d4', border: '#7eb2f0', text: 'TUISYEN CERDIK', sub: 'PUSAT AKADEMI' },
      { bg: '#0f5c73', fg: '#effaff', border: '#7ed4d8', text: 'DOBI EXPRESS', sub: 'LAYAN DIRI 24J' },
      { bg: '#3e2d20', fg: '#f7e5c2', border: '#c9974c', text: 'KEDAI BUKU KL', sub: 'ALAT TULIS' },
      { bg: '#731d20', fg: '#f7c454', border: '#e8d8b0', text: 'BAK KUT TEH ALOR', sub: 'HERBA ASLI' },
      { bg: '#143452', fg: '#ffd670', border: '#75b8d9', text: 'KOPI KAW', sub: 'KAW KAW 24J' },
      { bg: '#262b38', fg: '#f7c948', border: '#d97236', text: 'DURIAN KING', sub: 'MUSANG' },
      { bg: '#0c523e', fg: '#ffeaad', border: '#e39e36', text: 'NASI KANDAR JAYA', sub: 'KARI KEPALA IKAN' },
      { bg: '#7a2c1c', fg: '#fff0cc', border: '#ebb252', text: 'WARUNG BINTANG', sub: 'MASAKAN PANAS' },
      { bg: '#361f38', fg: '#ffd9c2', border: '#d9a452', text: 'SALON RAMBUT KL', sub: 'GAYA MODEN' },
      { bg: '#2e5232', fg: '#f5ecc8', border: '#b3c979', text: 'KEDAI JAMU', sub: 'HERBA TRADISI' },
      { bg: '#6e3b1e', fg: '#fff2d8', border: '#e6b873', text: 'KEDAI ROTI', sub: 'BAKAR SEGAR' },
      { bg: '#1f4f6e', fg: '#d5f2d8', border: '#72ba95', text: 'TEH TARIK 24J', sub: 'MAMAK KL' },
    ];
    const cols = 4;
    const rows = 6;
    const tw = w / cols;
    const th = h / rows;

    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      const cx = (i % cols) * tw;
      const cy = Math.floor(i / cols) * th;
      ctx.fillStyle = t.bg;
      ctx.fillRect(cx, cy, tw, th);
      ctx.strokeStyle = t.border;
      ctx.lineWidth = 5;
      ctx.strokeRect(cx + 6, cy + 6, tw - 12, th - 12);

      // Subtle glossy acrylic top sheen across upper third.
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(cx + 8, cy + 8, tw - 16, th * 0.34);

      ctx.fillStyle = t.fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = t.text.length > 15 ? 'bold 23px sans-serif' : 'bold 28px sans-serif';
      ctx.fillText(t.text, cx + tw * 0.5, cy + th * 0.42, tw - 24);
      ctx.font = 'bold 15px sans-serif';
      ctx.globalAlpha = 0.90;
      ctx.fillText(t.sub, cx + tw * 0.5, cy + th * 0.74, tw - 24);
      ctx.globalAlpha = 1;
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

class MeshAccum {
  readonly pos: number[] = [];
  readonly norm: number[] = [];
  readonly col: number[] = [];
  readonly uv: number[] = [];
  readonly idx: number[] = [];
  readonly extra: number[] = [];

  get vertCount(): number {
    return this.pos.length / 3;
  }

  addQuad(
    x0: number, y0: number, z0: number, c0: RGB, u0: number, v0: number,
    x1: number, y1: number, z1: number, c1: RGB, u1: number, v1: number,
    x2: number, y2: number, z2: number, c2: RGB, u2: number, v2: number,
    x3: number, y3: number, z3: number, c3: RGB, u3: number, v3: number,
    nx: number, ny: number, nz: number,
    mode = 0,
  ): void {
    const ux = x1 - x0;
    const uy = y1 - y0;
    const uz = z1 - z0;
    const vx = x2 - x0;
    const vy = y2 - y0;
    const vz = z2 - z0;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const flip = cx * nx + cy * ny + cz * nz < 0;

    const base = this.vertCount;
    this.pos.push(x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3);
    this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.col.push(c0[0], c0[1], c0[2], c1[0], c1[1], c1[2], c2[0], c2[1], c2[2], c3[0], c3[1], c3[2]);
    // Keep horizontal UVs reading left-to-right when viewed from the outward normal side.
    if (flip) {
      this.uv.push(u1, v0, u0, v1, u3, v2, u2, v3);
    } else {
      this.uv.push(u0, v0, u1, v1, u2, v2, u3, v3);
    }
    this.extra.push(mode, mode, mode, mode);
    if (flip) {
      this.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    } else {
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  addBoxUV(
    cx: number, cy: number, cz: number,
    sx: number, sy: number, sz: number,
    cTop: RGB, cSide: RGB, cBot: RGB,
    sideV: [number, number] = BAND_CONCRETE,
    topV: [number, number] = BAND_CONCRETE,
    uvScaleU = 0.08,
  ): void {
    const hx = sx * 0.5;
    const hy = sy * 0.5;
    const hz = sz * 0.5;
    const x0 = cx - hx;
    const x1 = cx + hx;
    const y0 = cy - hy;
    const y1 = cy + hy;
    const z0 = cz - hz;
    const z1 = cz + hz;
    const usX = Math.max(0.25, sx * uvScaleU);
    const usZ = Math.max(0.25, sz * uvScaleU);
    this.addQuad(x0, y1, z0, cTop, 0, topV[0], x0, y1, z1, cTop, 0, topV[1], x1, y1, z1, cTop, usX, topV[1], x1, y1, z0, cTop, usX, topV[0], 0, 1, 0);
    this.addQuad(x0, y0, z1, cBot, 0, sideV[0], x1, y0, z1, cBot, usX, sideV[0], x1, y1, z1, cSide, usX, sideV[1], x0, y1, z1, cSide, 0, sideV[1], 0, 0, 1);
    this.addQuad(x1, y0, z0, cBot, 0, sideV[0], x0, y0, z0, cBot, usX, sideV[0], x0, y1, z0, cSide, usX, sideV[1], x1, y1, z0, cSide, 0, sideV[1], 0, 0, -1);
    this.addQuad(x1, y0, z1, cBot, 0, sideV[0], x1, y0, z0, cBot, usZ, sideV[0], x1, y1, z0, cSide, usZ, sideV[1], x1, y1, z1, cSide, 0, sideV[1], 1, 0, 0);
    this.addQuad(x0, y0, z0, cBot, 0, sideV[0], x0, y0, z1, cBot, usZ, sideV[0], x0, y1, z1, cSide, usZ, sideV[1], x0, y1, z0, cSide, 0, sideV[1], -1, 0, 0);
  }

  addBox(
    cx: number, cy: number, cz: number,
    sx: number, sy: number, sz: number,
    cTop: RGB, cSide: RGB, cBot: RGB,
    mode = 0,
  ): void {
    const hx = sx * 0.5;
    const hy = sy * 0.5;
    const hz = sz * 0.5;
    const x0 = cx - hx;
    const x1 = cx + hx;
    const y0 = cy - hy;
    const y1 = cy + hy;
    const z0 = cz - hz;
    const z1 = cz + hz;
    this.addQuad(x0, y1, z0, cTop, 0, 0, x0, y1, z1, cTop, 0, 1, x1, y1, z1, cTop, 1, 1, x1, y1, z0, cTop, 1, 0, 0, 1, 0, mode);
    this.addQuad(x0, y0, z1, cBot, 0, 0, x1, y0, z1, cBot, 1, 0, x1, y1, z1, cSide, 1, 1, x0, y1, z1, cSide, 0, 1, 0, 0, 1, mode);
    this.addQuad(x1, y0, z0, cBot, 0, 0, x0, y0, z0, cBot, 1, 0, x0, y1, z0, cSide, 1, 1, x1, y1, z0, cSide, 0, 1, 0, 0, -1, mode);
    this.addQuad(x1, y0, z1, cBot, 0, 0, x1, y0, z0, cBot, 1, 0, x1, y1, z0, cSide, 1, 1, x1, y1, z1, cSide, 0, 1, 1, 0, 0, mode);
    this.addQuad(x0, y0, z0, cBot, 0, 0, x0, y0, z1, cBot, 1, 0, x0, y1, z1, cSide, 1, 1, x0, y1, z0, cSide, 0, 1, -1, 0, 0, mode);
  }

  addFlatPolyBand(rawPts: Poly2D, y: number, color: RGB, vRange: [number, number], uvScale = 0.06, flipDown = false): void {
    const pts = cleanPoly(rawPts);
    if (pts.length < 3 || Math.abs(signedArea(pts)) < 0.2) return;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [, z] of pts) {
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const zSpan = Math.max(1, maxZ - minZ);
    const tris = ShapeUtils.triangulateShape(pts.map(([x, z]) => new Vector2(x, z)), []);
    const base = this.vertCount;
    const nyOut = flipDown ? -1 : 1;
    for (const [x, z] of pts) {
      this.pos.push(x, y, z);
      this.norm.push(0, nyOut, 0);
      this.col.push(color[0], color[1], color[2]);
      const vz = vRange[0] + ((z - minZ) / zSpan) * (vRange[1] - vRange[0]);
      this.uv.push(x * uvScale, vz);
      this.extra.push(0);
    }
    for (const [ia, ib, ic] of tris) {
      const a = pts[ia];
      const b = pts[ib];
      const c = pts[ic];
      const ny = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
      const wantFwd = flipDown ? ny < 0 : ny >= 0;
      if (wantFwd) {
        this.idx.push(base + ia, base + ib, base + ic);
      } else {
        this.idx.push(base + ia, base + ic, base + ib);
      }
    }
  }

  // Adds a pitched hipped roof with slope-aligned UVs so barrel tiles and zinc sheets run downslope.
  addPitchedRoof(rawPts: Poly2D, yBase: number, ridgeH: number, roofCol: RGB, eaveCol: RGB): void {
    const pts = cleanPoly(rawPts);
    if (pts.length < 3 || Math.abs(signedArea(pts)) < 1.0) return;
    const [cx, cz] = centroidOf(pts);
    const sign = signedArea(pts) >= 0 ? 1 : -1;

    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const mx = (a[0] + b[0]) * 0.5;
      const mz = (a[1] + b[1]) * 0.5;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz) || 1;
      const nx = (dz / len) * sign * 0.52;
      const nz = (-dx / len) * sign * 0.52;
      const ny = 0.85;
      const slopeLen = Math.hypot(mx - cx, mz - cz, ridgeH);

      const base = this.vertCount;
      // Slightly overhang eaves outward to shade walls.
      const ox = (mx - cx) * 0.05;
      const oz = (mz - cz) * 0.05;
      this.pos.push(
        a[0] + ox, yBase, a[1] + oz,
        b[0] + ox, yBase, b[1] + oz,
        cx, yBase + ridgeH, cz,
      );
      this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      this.col.push(
        eaveCol[0], eaveCol[1], eaveCol[2],
        eaveCol[0], eaveCol[1], eaveCol[2],
        roofCol[0] * 1.08, roofCol[1] * 1.08, roofCol[2] * 1.08,
      );
      this.uv.push(0, 0, len * 0.42, 0, len * 0.21, slopeLen * 0.42);
      this.extra.push(0, 0, 0);

      const ux = b[0] - a[0];
      const uz = b[1] - a[1];
      const vx = cx - a[0];
      const vz = cz - a[1];
      if (uz * vx - ux * vz >= 0) {
        this.idx.push(base, base + 1, base + 2);
      } else {
        this.idx.push(base, base + 2, base + 1);
      }
    }
  }

  // Adds a slim concrete parapet wall rim around a flat building roof for sharp skyline silhouettes.
  addParapet(pts: Poly2D, sign: number, h: number, parapetH: number, colOuter: RGB, colCap: RGB): void {
    const thick = 0.42;
    const [cx, cz] = centroidOf(pts);
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 1.2) continue;

      const nx = (dz / len) * sign;
      const nz = (-dx / len) * sign;
      // Offset inner parapet points toward centroid, clamped safely for narrow footprints.
      const axIn = a[0] + (cx - a[0]) * Math.min(0.28, thick / Math.max(0.5, Math.hypot(cx - a[0], cz - a[1])));
      const azIn = a[1] + (cz - a[1]) * Math.min(0.28, thick / Math.max(0.5, Math.hypot(cx - a[0], cz - a[1])));
      const bxIn = b[0] + (cx - b[0]) * Math.min(0.28, thick / Math.max(0.5, Math.hypot(cx - b[0], cz - b[1])));
      const bzIn = b[1] + (cz - b[1]) * Math.min(0.28, thick / Math.max(0.5, Math.hypot(cx - b[0], cz - b[1])));

      const u1 = Math.max(0.25, len * 0.12);
      // Outer parapet face.
      this.addQuad(
        a[0], h, a[1], tint(colOuter, 0.92), 0, BAND_CONCRETE[0],
        b[0], h, b[1], tint(colOuter, 0.92), u1, BAND_CONCRETE[0],
        b[0], h + parapetH, b[1], colOuter, u1, BAND_CONCRETE[1],
        a[0], h + parapetH, a[1], colOuter, 0, BAND_CONCRETE[1],
        nx, 0, nz,
      );
      // Inner parapet face.
      this.addQuad(
        bxIn, h, bzIn, tint(colOuter, 0.72), 0, BAND_CONCRETE[0],
        axIn, h, azIn, tint(colOuter, 0.72), u1, BAND_CONCRETE[0],
        axIn, h + parapetH, azIn, tint(colOuter, 0.85), u1, BAND_CONCRETE[1],
        bxIn, h + parapetH, bzIn, tint(colOuter, 0.85), 0, BAND_CONCRETE[1],
        -nx, 0, -nz,
      );
      // Top coping cap catching sun rays cleanly.
      this.addQuad(
        a[0], h + parapetH, a[1], colCap, 0, BAND_CONCRETE[0],
        b[0], h + parapetH, b[1], colCap, u1, BAND_CONCRETE[0],
        bxIn, h + parapetH, bzIn, colCap, u1, BAND_CONCRETE[1],
        axIn, h + parapetH, azIn, colCap, 0, BAND_CONCRETE[1],
        0, 1, 0,
      );
    }
  }

  toGeometry(extraAttrName?: string): THREE.BufferGeometry | null {
    if (this.idx.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (extraAttrName) {
      geo.setAttribute(extraAttrName, new THREE.Float32BufferAttribute(this.extra, 1));
    }
    geo.setIndex(this.idx);
    geo.computeBoundingSphere();
    return geo;
  }
}

// Creates separated PBR materials (strictly 2 chunk wall materials, each <= 4 custom texture units) shared across all chunks.
export function createBuildingMaterials(scans: ScanTextures, anisotropy = 8): BuildingMaterials {
  const signAtlas = createSignAtlas();
  const glassSet = createDualGlassAtlas(anisotropy);
  const plasterSet = createArchitecturalAtlas(scans, anisotropy);

  // 4 samplers: map, normalMap, roughnessMap, emissiveMap.
  // Dual-style UV wrap via per-vertex aStyle (0 = diagonal structural glass, 1 = silver-spandrel horizontal glass).
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: glassSet.map,
    normalMap: glassSet.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: glassSet.roughnessMap,
    roughness: 1.0,
    metalness: 0.62,
    envMapIntensity: 1.5,
    emissive: 0xffffff,
    emissiveMap: glassSet.emissiveMap,
    emissiveIntensity: 0.04 + G.uNight.value * 1.12,
  });
  glassMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <uv_pars_vertex>',
        `#include <uv_pars_vertex>
        attribute float aStyle;
        varying float vGlassStyle;
        varying vec2 vGlassUv;`,
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vGlassStyle = aStyle;
        vGlassUv = uv;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <uv_pars_fragment>',
        `#include <uv_pars_fragment>
        varying float vGlassStyle;
        varying vec2 vGlassUv;`,
      )
      .replace(
        '#include <map_fragment>',
        `float gStyleIdx = step(0.5, vGlassStyle);
        vec2 gUv = vec2(fract(vGlassUv.x) * 0.492 + 0.004 + gStyleIdx * 0.5, fract(vGlassUv.y));
        #if __VERSION__ >= 300
          vec2 gDx = dFdx(vGlassUv) * vec2(0.492, 1.0);
          vec2 gDy = dFdy(vGlassUv) * vec2(0.492, 1.0);
        #endif
        #ifdef USE_MAP
          #if __VERSION__ >= 300
            vec4 sampledDiffuseColor = textureGrad(map, gUv, gDx, gDy);
          #else
            vec4 sampledDiffuseColor = texture2D(map, gUv);
          #endif
          diffuseColor *= sampledDiffuseColor;
        #endif`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          #if __VERSION__ >= 300
            vec4 texelRoughness = textureGrad(roughnessMap, gUv, gDx, gDy);
          #else
            vec4 texelRoughness = texture2D(roughnessMap, gUv);
          #endif
          roughnessFactor *= texelRoughness.g;
        #endif`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
          #if __VERSION__ >= 300
            vec3 mapN = textureGrad(normalMap, gUv, gDx, gDy).xyz * 2.0 - 1.0;
          #else
            vec3 mapN = texture2D(normalMap, gUv).xyz * 2.0 - 1.0;
          #endif
          mapN.xy *= normalScale;
          normal = normalize(tbn * mapN);
        #endif`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#ifdef USE_EMISSIVEMAP
          #if __VERSION__ >= 300
            vec4 emissiveColor = textureGrad(emissiveMap, gUv, gDx, gDy);
          #else
            vec4 emissiveColor = texture2D(emissiveMap, gUv);
          #endif
          totalEmissiveRadiance *= emissiveColor.rgb;
        #endif`,
      );
  };
  glassMat.customProgramCacheKey = () => 'rempit-dual-glass-v1';

  // 4 samplers: map, normalMap, roughnessMap, emissiveMap.
  const plasterMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: plasterSet.map,
    normalMap: plasterSet.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: plasterSet.roughnessMap,
    roughness: 1.0,
    metalness: 0.06,
    envMapIntensity: 1.05,
    emissive: 0xffffff,
    emissiveMap: plasterSet.emissiveMap,
    emissiveIntensity: 0.02 + G.uNight.value * 1.05,
  });

  // 3 samplers: Poly Haven terracotta roofTile PBR set.
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: scans.roofTile.map,
    normalMap: scans.roofTile.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: scans.roofTile.roughnessMap,
    roughness: 0.94,
    metalness: 0.04,
  });

  // 3 samplers: Poly Haven corrugated zincRoof PBR set for Kampung Baru & shopfront awnings.
  const zincMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: scans.zincRoof.map,
    normalMap: scans.zincRoof.normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: scans.zincRoof.roughnessMap,
    roughness: 0.88,
    metalness: 0.52,
    envMapIntensity: 1.15,
  });

  // 1 sampler: signAtlas. Handles sleek Bukit Bintang LED boards (0), backlit signs (1), festoon bulbs (2).
  const neonMat = new THREE.ShaderMaterial({
    side: THREE.FrontSide,
    vertexColors: true,
    uniforms: {
      uTime: G.uTime,
      uNight: G.uNight,
      uAtlas: { value: signAtlas },
    },
    vertexShader: /* glsl */ `
      attribute float aMode;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vMode;
      varying vec3 vWp;
      void main() {
        vUv = uv;
        vColor = color;
        vMode = aMode;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWp = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uNight;
      uniform sampler2D uAtlas;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vMode;
      varying vec3 vWp;

      void main() {
        vec3 col = vColor;

        if (vMode < 0.5) {
          // Refined architectural LED media panel with pixel pitch grid and dark bezel.
          float seed = floor(vWp.x * 0.04 + vWp.z * 0.04);
          float w1 = 0.5 + 0.5 * sin(vUv.x * 4.5 - uTime * 0.85 + seed);
          float w2 = 0.5 + 0.5 * cos(vUv.y * 5.2 + uTime * 0.55 - vUv.x * 2.0);
          vec3 darkBase = vec3(0.03, 0.06, 0.11);
          vec3 accent = mix(vColor, vec3(0.92, 0.68, 0.24), w2 * 0.45);
          col = mix(darkBase, accent, 0.28 + 0.62 * smoothstep(0.18, 0.86, w1));
          float sweep = smoothstep(0.06, 0.0, abs(fract(vUv.x * 1.2 - uTime * 0.2 + vUv.y * 0.25) - 0.5));
          col += vec3(0.45, 0.52, 0.58) * sweep * 0.25;
          // Subtle LED module pitch grid so panels never look like flat glowing boxes.
          float grid = (0.86 + 0.14 * sin(vUv.y * 140.0)) * (0.92 + 0.08 * sin(vUv.x * 220.0));
          col *= grid;
          float bx = min(vUv.x, 1.0 - vUv.x);
          float by = min(vUv.y, 1.0 - vUv.y);
          float bezel = smoothstep(0.0, 0.025, min(bx, by));
          col = mix(vec3(0.035, 0.04, 0.05), col, bezel);
          col *= mix(0.82, 1.18, uNight);
        } else if (vMode < 1.5) {
          // Backlit acrylic hawker and shopfront signboard atlas.
          vec3 tex = texture2D(uAtlas, vUv).rgb;
          col = tex * mix(0.88, 1.48, uNight);
        } else {
          // Warm festoon string lights along Jalan Alor.
          float pulse = 0.90 + 0.10 * sin(uTime * 3.0 + vWp.x * 0.4 + vWp.z * 0.3);
          col = vColor * mix(0.95, 2.2, uNight) * pulse;
        }

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  // 0 samplers: subtle rising wok steam plumes along Jalan Alor (high tier only).
  const steamMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: G.uTime,
      uNight: G.uNight,
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWp;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWp = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uNight;
      varying vec2 vUv;
      varying vec3 vWp;

      void main() {
        vec2 c = vUv - vec2(0.5);
        float drift = sin(vUv.y * 6.0 - uTime * 2.2 + vWp.x * 0.4) * 0.12;
        c.x += drift;
        float puff = smoothstep(0.5, 0.05, length(c * vec2(1.4, 1.05)));
        float fadeY = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.35, vUv.y);
        float alpha = puff * fadeY * mix(0.10, 0.16, uNight);
        vec3 col = mix(vec3(0.95, 0.90, 0.84), vec3(0.95, 0.72, 0.44), uNight);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  function update(): void {
    const n = G.uNight.value;
    glassMat.emissiveIntensity = 0.03 + n * 1.15;
    plasterMat.emissiveIntensity = 0.02 + n * 1.02;
  }

  return {
    glassMat,
    plasterMat,
    roofMat,
    zincMat,
    neonMat,
    steamMat,
    signAtlas,
    get wallsMat() {
      return plasterMat;
    },
    update,
    dispose() {
      glassSet.dispose();
      plasterSet.dispose();
      glassMat.dispose();
      plasterMat.dispose();
      roofMat.dispose();
      zincMat.dispose();
      neonMat.dispose();
      steamMat.dispose();
      signAtlas.dispose();
    },
  };
}

function chooseWallPalette(bld: BuildingFootprint, seed: number): { base: RGB; upper: RGB; roof: RGB; awning: RGB } {
  const osmCol = parseOsmHexColor(bld.color);
  if (bld.heroTag === 'pavilion') {
    // Pavilion Kuala Lumpur warm sunlit travertine limestone & champagne-bronze accents.
    return {
      base: hexToLinear(0xcbbda6),
      upper: osmCol ?? hexToLinear(0xede0c8),
      roof: hexToLinear(0xb8ac9a),
      awning: hexToLinear(0x8e6b36),
    };
  }
  if (bld.heroTag === 'lot10') {
    // Lot 10 emerald architectural facade with dark bronze-granite colonnade base.
    return {
      base: hexToLinear(0xa2aaa6),
      upper: osmCol ?? hexToLinear(0x36c484),
      roof: hexToLinear(0x74807c),
      awning: hexToLinear(0x1f7354),
    };
  }
  if (bld.heroTag === 'suria_klcc') {
    // Suria KLCC bright silver-granite podium and brushed silver curtain wall.
    return {
      base: hexToLinear(0xc8ced4),
      upper: osmCol ?? hexToLinear(0xdce8f2),
      roof: hexToLinear(0x9aa2aa),
      awning: hexToLinear(0x3b5870),
    };
  }

  const r = hash01(seed);
  if (bld.district === 'jalan_alor' || bld.style === 'shophouse' || bld.style === 'jalan_alor') {
    const tones = [0xe6c8a0, 0xd99b82, 0x8db5ae, 0xe8d9b8, 0xa8ba9a, 0xdfb28a, 0xd9a7a8];
    const awns = [0xcc5a4e, 0x4b8f74, 0xd8a24a, 0x5c7ea6];
    return {
      base: hexToLinear(0xb8a898),
      upper: osmCol ?? hexToLinear(tones[Math.floor(r * tones.length)]),
      roof: hexToLinear(0xf2e4d8),
      awning: hexToLinear(awns[Math.floor(hash01(seed + 4.1) * awns.length)]),
    };
  }
  if (bld.district === 'kampung_baru' || bld.style === 'kampung') {
    const tones = [0xd4b692, 0xa8c2aa, 0xdbc9a6, 0x9fb5bf, 0xcfa492];
    const zinc = [0xc2ccd4, 0xd4a498, 0xadb8bc];
    return {
      base: hexToLinear(0x9a8c7e),
      upper: osmCol ?? hexToLinear(tones[Math.floor(r * tones.length)]),
      roof: hexToLinear(zinc[Math.floor(hash01(seed + 7.2) * zinc.length)]),
      awning: hexToLinear(0x9aa4ac),
    };
  }
  if (bld.district === 'heritage' || bld.style === 'civic') {
    const tones = [0xede2cb, 0xe0ceb4, 0xd2c4b0, 0xe6cdb2];
    return {
      base: hexToLinear(0xb8ae9c),
      upper: osmCol ?? hexToLinear(tones[Math.floor(r * tones.length)]),
      roof: hexToLinear(0xf0dfd4),
      awning: hexToLinear(0x9e4b40),
    };
  }
  if (bld.district === 'bukit_bintang' || bld.style === 'bukit_bintang_mall') {
    // Crisp warm limestone, champagne travertine, architectural light grey, muted terracotta.
    const tones = [0xe4dac6, 0xd4d8dc, 0xdecfb8, 0xc6ced4, 0xdabca6, 0xcac5be];
    const awns = [0x265c4c, 0x733238, 0x354d66, 0x8f6b36];
    return {
      base: hexToLinear(0xb4ada2),
      upper: osmCol ?? hexToLinear(tones[Math.floor(r * tones.length)]),
      roof: hexToLinear(0x888b90),
      awning: hexToLinear(awns[Math.floor(hash01(seed + 2.3) * awns.length)]),
    };
  }
  const tones = [0xdcd6cc, 0xc6ccd2, 0xe0d6c6, 0xc2c8d0];
  return {
    base: hexToLinear(0xa2a6ac),
    upper: osmCol ?? hexToLinear(tones[Math.floor(r * tones.length)]),
    roof: hexToLinear(0x848890),
    awning: hexToLinear(0x7c848c),
  };
}

function signAtlasUv(idx: number): [number, number, number, number] {
  const tile = ((Math.floor(idx) % SIGN_TILE_COUNT) + SIGN_TILE_COUNT) % SIGN_TILE_COUNT;
  const col = tile % 4;
  const row = Math.floor(tile / 4);
  const u0 = col * 0.25 + 0.008;
  const u1 = (col + 1) * 0.25 - 0.008;
  // Flip V for CanvasTexture default flipY=true across 6 tile rows.
  const rowH = 1 / 6;
  const v1 = 1 - row * rowH - 0.008;
  const v0 = 1 - (row + 1) * rowH + 0.008;
  return [u0, v0, u1, v1];
}

function pointInPoly2D(pts: Poly2D, px: number, pz: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i];
    const [xj, zj] = pts[j];
    const hit = (zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-9) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

function distPointToSeg2D(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq)) : 0;
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

function isInsideWithClearance(pts: Poly2D, px: number, pz: number, minDist: number): boolean {
  if (!pointInPoly2D(pts, px, pz)) return false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i];
    const [xj, zj] = pts[j];
    if (distPointToSeg2D(px, pz, xi, zi, xj, zj) < minDist) return false;
  }
  return true;
}

// Verifies an edge has >= 2.5 m inward depth and clean recess clearance so narrow buildings never invert or cross opposite walls.
function hasInwardClearance(
  pts: Poly2D,
  edgeIdx: number,
  nx: number,
  nz: number,
  minWidth = 2.5,
  recessDepth = RECESS_DEPTH,
): boolean {
  const n = pts.length;
  const a = pts[edgeIdx];
  const b = pts[(edgeIdx + 1) % n];
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len = Math.hypot(dx, dz);
  if (len < 4.5) return false;
  const tx = dx / len;
  const tz = dz / len;

  // Probe inward at mid-depth and full minimum width along 3 edge stations.
  for (const frac of [0.22, 0.5, 0.78]) {
    const sx = a[0] + dx * frac;
    const sz = a[1] + dz * frac;
    if (!pointInPoly2D(pts, sx - nx * (minWidth * 0.5), sz - nz * (minWidth * 0.5))) return false;
    if (!pointInPoly2D(pts, sx - nx * minWidth, sz - nz * minWidth)) return false;
  }

  // Verify the recessed back wall line stays inside and clear of opposite and acute adjacent walls.
  const prevEdge = (edgeIdx - 1 + n) % n;
  const nextEdge = (edgeIdx + 1) % n;
  const s0 = PIER_WIDTH;
  const s1 = len - PIER_WIDTH;
  for (let k = 0; k <= 4; k++) {
    const s = s0 + (s1 - s0) * (k / 4);
    const rx = a[0] + tx * s - nx * recessDepth;
    const rz = a[1] + tz * s - nz * recessDepth;
    if (!pointInPoly2D(pts, rx, rz)) return false;
    for (let j = 0; j < n; j++) {
      if (j === edgeIdx) continue;
      const p0 = pts[j];
      const p1 = pts[(j + 1) % n];
      const d = distPointToSeg2D(rx, rz, p0[0], p0[1], p1[0], p1[1]);
      const minAllowed = j === prevEdge || j === nextEdge ? 0.3 : 0.75;
      if (d < minAllowed) return false;
    }
  }
  return true;
}

// Builds separated PBR building meshes (strictly 2 wall materials + roof, zinc, neon, steam) per chunk.
export function buildDistrictBuildings(
  chunk: ChunkData,
  scans: ScanTextures,
  quality: QualityConfig,
  landmarks?: LandmarkAnchor[],
  sharedMats?: BuildingMaterials,
): THREE.Group {
  const group = new THREE.Group();
  group.name = `bld-${chunk.key}`;

  const ownsMats = !sharedMats;
  const isLow = quality.tier === 'low';
  const isInnerChunk = Math.abs(chunk.cx) <= 1 && Math.abs(chunk.cz) <= 1;
  const allowRecessedShops = !isLow || isInnerChunk;
  const mats = sharedMats ?? createBuildingMaterials(scans, isLow ? 2 : 8);

  const glass = new MeshAccum();
  const plaster = new MeshAccum();
  const roof = new MeshAccum();
  const zinc = new MeshAccum();
  const neon = new MeshAccum();
  const steam = new MeshAccum();

  const alorCenters: Array<{ x: number; z: number; h: number }> = [];

  for (let i = 0; i < chunk.buildings.length; i++) {
    const bld = chunk.buildings[i];
    if (shouldSuppressBuilding(bld, landmarks)) continue;

    const pts = cleanPoly(bld.pts);
    const areaAbs = Math.abs(signedArea(pts));
    if (pts.length < 3 || areaAbs < 1.0) continue;

    const seed = chunk.cx * 997 + chunk.cz * 313 + i * 17.3;
    const yBase = Math.max(0, bld.minH ?? 0);
    const isElevatedPart = yBase > 0;
    const wallY0 = isElevatedPart ? yBase : GROUND_BASE_Y;
    const h = Math.max(isElevatedPart ? yBase + 2.0 : 3.6, bld.h);
    const sign = signedArea(pts) >= 0 ? 1 : -1;

    const matTag = (bld.material || '').toLowerCase();
    const roofTag = (bld.roofShape || '').toLowerCase();
    const isBB = bld.district === 'bukit_bintang' || bld.style === 'bukit_bintang_mall';
    const isAlor = bld.district === 'jalan_alor' || bld.style === 'jalan_alor';
    const isHeritage = bld.district === 'heritage' || bld.style === 'shophouse' || bld.style === 'civic';
    const isKampung = bld.district === 'kampung_baru' || bld.style === 'kampung';
    const isTimberMat = matTag.includes('wood') || matTag.includes('timber');
    const isGlassMat = matTag.includes('glass') || matTag.includes('mirror') || matTag.includes('metal');

    // Hero tags select signature architectural facade families directly.
    const isGlass =
      bld.heroTag === 'lot10' || bld.heroTag === 'suria_klcc'
        ? true
        : bld.heroTag === 'pavilion'
          ? false
          : isGlassMat ||
            bld.style === 'glass_tower' ||
            ((bld.district === 'klcc' ||
              bld.district === 'trx' ||
              (bld.district === 'city' && h > 30) ||
              (isBB && h >= 24 && hash01(seed + 5.7) > 0.35)) &&
              bld.style !== 'shophouse' &&
              bld.style !== 'kampung' &&
              !isAlor &&
              !isTimberMat);

    // Dual-style glass selection: 0 = Wisma Atria/Maxis diagonal structural glass, 1 = KLCC/TRX silver-spandrel horizontal glass.
    const glassStyle =
      bld.heroTag === 'lot10'
        ? 0
        : bld.heroTag === 'suria_klcc'
          ? 1
          : bld.district === 'klcc' || bld.district === 'trx'
            ? hash01(seed + 11.3) > 0.3 ? 1 : 0
            : hash01(seed + 11.3) > 0.5 ? 1 : 0;

    const pal = chooseWallPalette(bld, seed);
    // Extend 1-story ground buildings up to 4.65 m seamlessly to roof height so no open slit appears when upperH <= 0.25.
    const podiumH = isElevatedPart ? yBase : h <= 4.65 ? h : 4.4;
    const osmCol = parseOsmHexColor(bld.color);

    // Diverse KL architectural glass palettes (cool silver, teal-emerald, champagne-bronze, slate-blue, pearl-grey, smoked).
    const glassTones = [0xd6e4ee, 0x9ed2c4, 0xe0d0b8, 0x9ebcd6, 0xd0d4da, 0xcbc2b8];
    const gBase =
      bld.heroTag === 'lot10'
        ? hexToLinear(0x34c684)
        : bld.heroTag === 'suria_klcc'
          ? hexToLinear(0xdceaf4)
          : osmCol ?? hexToLinear(glassTones[Math.floor(hash01(seed + 1.1) * glassTones.length)]);

    const uShift = hash01(seed + 3.9);
    const upperBand =
      isKampung || isTimberMat
        ? BAND_KAMPUNG_TIMBER
        : isAlor || isHeritage
          ? BAND_SHOPHOUSE
          : BAND_STONE_COMMERCIAL;
    const floorH = 3.6;

    const qualifiesForShops =
      !isElevatedPart &&
      allowRecessedShops &&
      h >= 4.4 &&
      areaAbs >= 28 &&
      (isBB ||
        isAlor ||
        isHeritage ||
        bld.style === 'commercial' ||
        bld.style === 'bukit_bintang_mall' ||
        bld.hasShops === true ||
        bld.heroTag !== undefined);

    // Track longest street-facing facade for media panels, rooftop crown accents, and Jalan Alor street life.
    let bestEdgeLen = 0;
    let bestEdge: { a: [number, number]; b: [number, number]; nx: number; nz: number } | null = null;
    let emittedRecessedShop = false;

    for (let e = 0; e < pts.length; e++) {
      const a = pts[e];
      const b = pts[(e + 1) % pts.length];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.12) continue;

      const tx = dx / len;
      const tz = dz / len;
      const nx = (dz / len) * sign;
      const nz = (-dx / len) * sign;
      // Subtle ambient directional wall shading.
      const faceShade = 0.88 + 0.12 * (nx * -0.45 + nz * -0.55);

      if (len > bestEdgeLen) {
        bestEdgeLen = len;
        bestEdge = { a, b, nx, nz };
      }

      // Ground-floor podium: real 3D recessed kaki lima colonnade shopfront OR flat ground plinth.
      if (!isElevatedPart) {
        const pCol = tint(pal.base, faceShade);
        const canRecessEdge =
          qualifiesForShops && len >= 4.5 && hasInwardClearance(pts, e, nx, nz, 2.5, RECESS_DEPTH);

        if (canRecessEdge) {
          emittedRecessedShop = true;
          const lintelY0 = Math.min(SHOP_LINTEL_Y, podiumH - 0.45);
          const lintelY1 = podiumH;
          const bayCount = Math.max(1, Math.floor(len / 5.4 + 0.35));
          const baySpan = len / bayCount;
          const pierOuterCol = tint(pCol, 0.96);
          const pierSideCol = tint(pCol, 0.72);
          const soffitCol = tint(pCol, 0.60);
          const floorCol = tint(pCol, 0.82);

          // Overhead fascia lintel beam spanning the full edge above the colonnade bays.
          const uLint = Math.max(0.25, len * 0.12);
          plaster.addQuad(
            a[0], lintelY0, a[1], tint(pCol, 0.94), 0, BAND_CONCRETE[0],
            b[0], lintelY0, b[1], tint(pCol, 0.94), uLint, BAND_CONCRETE[0],
            b[0], lintelY1, b[1], tint(pCol, 1.04), uLint, BAND_CONCRETE[1],
            a[0], lintelY1, a[1], tint(pCol, 1.04), 0, BAND_CONCRETE[1],
            nx, 0, nz,
          );

          // Colonnade masonry piers (0.48 m wide x 0.55 m deep) at corners and between bays.
          const piers: Array<[number, number]> = [[0, PIER_WIDTH]];
          for (let k = 1; k < bayCount; k++) {
            const center = k * baySpan;
            piers.push([center - PIER_WIDTH * 0.5, center + PIER_WIDTH * 0.5]);
          }
          piers.push([len - PIER_WIDTH, len]);

          for (let pIdx = 0; pIdx < piers.length; pIdx++) {
            const [s0, s1] = piers[pIdx];
            const px0 = a[0] + tx * s0;
            const pz0 = a[1] + tz * s0;
            const px1 = a[0] + tx * s1;
            const pz1 = a[1] + tz * s1;
            const ix0 = px0 - nx * RECESS_DEPTH;
            const iz0 = pz0 - nz * RECESS_DEPTH;
            const ix1 = px1 - nx * RECESS_DEPTH;
            const iz1 = pz1 - nz * RECESS_DEPTH;
            const pu = Math.max(0.12, (s1 - s0) * 0.25);

            // Front outer face of masonry pier.
            plaster.addQuad(
              px0, wallY0, pz0, tint(pierOuterCol, 0.88), 0, BAND_CONCRETE[0],
              px1, wallY0, pz1, tint(pierOuterCol, 0.88), pu, BAND_CONCRETE[0],
              px1, lintelY0, pz1, pierOuterCol, pu, BAND_CONCRETE[1],
              px0, lintelY0, pz0, pierOuterCol, 0, BAND_CONCRETE[1],
              nx, 0, nz,
            );
            // Left reveal face (faces -tangent into bay).
            if (pIdx > 0) {
              plaster.addQuad(
                ix0, wallY0, iz0, tint(pierSideCol, 0.86), 0, BAND_CONCRETE[0],
                px0, wallY0, pz0, tint(pierSideCol, 0.86), 0.16, BAND_CONCRETE[0],
                px0, lintelY0, pz0, pierSideCol, 0.16, BAND_CONCRETE[1],
                ix0, lintelY0, iz0, pierSideCol, 0, BAND_CONCRETE[1],
                -tx, 0, -tz,
              );
            }
            // Right reveal face (faces +tangent into bay).
            if (pIdx < piers.length - 1) {
              plaster.addQuad(
                px1, wallY0, pz1, tint(pierSideCol, 0.86), 0, BAND_CONCRETE[0],
                ix1, wallY0, iz1, tint(pierSideCol, 0.86), 0.16, BAND_CONCRETE[0],
                ix1, lintelY0, iz1, pierSideCol, 0.16, BAND_CONCRETE[1],
                px1, lintelY0, pz1, pierSideCol, 0, BAND_CONCRETE[1],
                tx, 0, tz,
              );
            }
          }

          // Recessed shopfront bays between consecutive piers: interior wall, ceiling soffit, floor, fascia sign, awning.
          for (let k = 0; k < piers.length - 1; k++) {
            const bayT0 = piers[k][1];
            const bayT1 = piers[k + 1][0];
            const bayW = bayT1 - bayT0;
            if (bayW < 0.8) continue;

            const ox0 = a[0] + tx * bayT0;
            const oz0 = a[1] + tz * bayT0;
            const ox1 = a[0] + tx * bayT1;
            const oz1 = a[1] + tz * bayT1;
            const rx0 = ox0 - nx * RECESS_DEPTH;
            const rz0 = oz0 - nz * RECESS_DEPTH;
            const rx1 = ox1 - nx * RECESS_DEPTH;
            const rz1 = oz1 - nz * RECESS_DEPTH;

            // Map each bay cleanly onto 1 complete 3D-perspective interior room in BAND_SHOP_INTERIOR.
            const roomIdx = Math.floor(hash01(seed + e * 7.1 + k * 3.7) * 4);
            const uR0 = roomIdx * 0.25 + 0.004;
            const uR1 = (roomIdx + 1) * 0.25 - 0.004;
            const shopLitCol: RGB = [0.96, 0.94, 0.90];
            plaster.addQuad(
              rx0, wallY0, rz0, tint(shopLitCol, 0.86), uR0, BAND_SHOP_INTERIOR[0],
              rx1, wallY0, rz1, tint(shopLitCol, 0.86), uR1, BAND_SHOP_INTERIOR[0],
              rx1, lintelY0, rz1, shopLitCol, uR1, BAND_SHOP_INTERIOR[1],
              rx0, lintelY0, rz0, shopLitCol, uR0, BAND_SHOP_INTERIOR[1],
              nx, 0, nz,
            );

            // Recessed five-foot-way ceiling soffit (normal pointing down).
            plaster.addQuad(
              ox0, lintelY0, oz0, soffitCol, 0, BAND_CONCRETE[0],
              ox1, lintelY0, oz1, soffitCol, Math.max(0.25, bayW * 0.12), BAND_CONCRETE[0],
              rx1, lintelY0, rz1, tint(soffitCol, 0.78), Math.max(0.25, bayW * 0.12), BAND_CONCRETE[1],
              rx0, lintelY0, rz0, tint(soffitCol, 0.78), 0, BAND_CONCRETE[1],
              0, -1, 0,
            );

            // Recessed five-foot-way walkway floor flush with raised sidewalk datum (+0.145 m).
            plaster.addQuad(
              rx0, WALKWAY_FLOOR_Y, rz0, tint(floorCol, 0.82), 0, BAND_CONCRETE[0],
              rx1, WALKWAY_FLOOR_Y, rz1, tint(floorCol, 0.82), Math.max(0.25, bayW * 0.12), BAND_CONCRETE[0],
              ox1, WALKWAY_FLOOR_Y, oz1, floorCol, Math.max(0.25, bayW * 0.12), BAND_CONCRETE[1],
              ox0, WALKWAY_FLOOR_Y, oz0, floorCol, 0, BAND_CONCRETE[1],
              0, 1, 0,
            );

            // Individual 2:1 parody Malaysian shop fascia sign mounted on the lintel beam via neonMat (mode 1).
            const signChance = bld.heroTag ? 0.55 : isAlor || isBB ? 0.82 : 0.65;
            if (bayW >= 2.2 && hash01(seed + e * 11.7 + k * 5.3) < signChance) {
              const signH = Math.min(0.76, Math.max(0.55, (lintelY1 - lintelY0) * 0.82));
              const signW = Math.min(bayW * 0.78, Math.max(1.5, signH * 2.25));
              const bayMid = (bayT0 + bayT1) * 0.5;
              const sx0 = a[0] + tx * (bayMid - signW * 0.5) + nx * 0.06;
              const sz0 = a[1] + tz * (bayMid - signW * 0.5) + nz * 0.06;
              const sx1 = a[0] + tx * (bayMid + signW * 0.5) + nx * 0.06;
              const sz1 = a[1] + tz * (bayMid + signW * 0.5) + nz * 0.06;
              const sy0 = lintelY0 + 0.06;
              const sy1 = Math.min(lintelY1 - 0.03, sy0 + signH);
              const [su0, sv0, su1, sv1] = signAtlasUv(Math.floor(hash01(seed + e * 19.3 + k * 7.7) * SIGN_TILE_COUNT));
              neon.addQuad(
                sx0, sy0, sz0, [1, 1, 1], su0, sv0,
                sx1, sy0, sz1, [1, 1, 1], su1, sv0,
                sx1, sy1, sz1, [1, 1, 1], su1, sv1,
                sx0, sy1, sz0, [1, 1, 1], su0, sv1,
                nx, 0, nz,
                1,
              );
            }

            // Sloped corrugated shopfront awning tucked cleanly below the fascia sign via zincMat.
            if (!isLow && (isBB || isAlor || isHeritage || bld.hasShops) && hash01(seed + e * 5.1 + k * 9.3) > 0.35) {
              const out = isAlor ? 1.65 : 1.2;
              const topY = lintelY0 + 0.02;
              const tipY = Math.max(2.65, topY - 0.44);
              const awnPal =
                k % 2 === 0
                  ? pal.awning
                  : tint(pal.awning, 0.88);
              zinc.addQuad(
                ox0, topY, oz0, awnPal, 0, 0,
                ox1, topY, oz1, awnPal, bayW * 0.45, 0,
                ox1 + nx * out, tipY, oz1 + nz * out, tint(awnPal, 0.78), bayW * 0.45, 0.55,
                ox0 + nx * out, tipY, oz0 + nz * out, tint(awnPal, 0.78), 0, 0.55,
                nx * 0.35, 0.94, nz * 0.35,
              );
            }
          }
        } else {
          // Flat ground floor for narrow buildings (< 2.5 m wide), short edges, or non-shop residential/kampung blocks.
          const uLenP = len / 14.0;
          const groundBand =
            isKampung || isTimberMat
              ? BAND_KAMPUNG_TIMBER
              : len < 3.0
                ? BAND_CONCRETE
                : BAND_SHOP_INTERIOR;
          plaster.addQuad(
            a[0], wallY0, a[1], tint(pCol, 0.88), uShift, groundBand[0],
            b[0], wallY0, b[1], tint(pCol, 0.88), uShift + uLenP, groundBand[0],
            b[0], podiumH, b[1], pCol, uShift + uLenP, groundBand[1],
            a[0], podiumH, a[1], pCol, uShift, groundBand[1],
            nx, 0, nz,
          );
        }
      }

      // Upper building shaft: Glass dual-style curtain wall OR stone/shophouse/kampung plaster stories.
      const shaftBotY = isElevatedPart ? wallY0 : podiumH;
      const upperH = h - shaftBotY;
      if (upperH > 0.25) {
        if (isGlass) {
          const cBot = tint(gBase, 0.90 * faceShade);
          const cTop = tint(gBase, 1.08 * faceShade);
          const uLenG = Math.max(0.25, len / 22.0);
          const vBotG = shaftBotY / 28.0;
          const vTopG = h / 28.0;
          glass.addQuad(
            a[0], shaftBotY, a[1], cBot, uShift, vBotG,
            b[0], shaftBotY, b[1], cBot, uShift + uLenG, vBotG,
            b[0], h, b[1], cTop, uShift + uLenG, vTopG,
            a[0], h, a[1], cTop, uShift, vTopG,
            nx, 0, nz,
            glassStyle,
          );
          // Crisp concrete podium overhang cornice shelf grounding ground-based glass shafts.
          if (!isElevatedPart && len > 4.0) {
            const ledge = tint(pal.base, 1.04 * faceShade);
            plaster.addQuad(
              a[0] + nx * 0.42, podiumH, a[1] + nz * 0.42, ledge, 0, BAND_CONCRETE[0],
              b[0] + nx * 0.42, podiumH, b[1] + nz * 0.42, ledge, len * 0.12, BAND_CONCRETE[0],
              b[0], podiumH + 0.55, b[1], tint(ledge, 0.92), len * 0.12, BAND_CONCRETE[1],
              a[0], podiumH + 0.55, a[1], tint(ledge, 0.92), 0, BAND_CONCRETE[1],
              nx, 0.55, nz,
            );
          }
        } else {
          const uLen = len / 14.0;
          const floors = Math.max(1, Math.min(isLow ? 6 : 10, Math.round(upperH / floorH)));
          const stepH = upperH / floors;
          const wallBand = len < 3.0 ? BAND_CONCRETE : upperBand;
          for (let f = 0; f < floors; f++) {
            const y0 = shaftBotY + f * stepH;
            const y1 = y0 + stepH;
            const storyLift = 0.96 + (f / floors) * 0.10;
            const wc = tint(pal.upper, faceShade * storyLift);
            const fShift = uShift + f * 0.27;
            plaster.addQuad(
              a[0], y0, a[1], wc, fShift, wallBand[0],
              b[0], y0, b[1], wc, fShift + uLen, wallBand[0],
              b[0], y1, b[1], wc, fShift + uLen, wallBand[1],
              a[0], y1, a[1], wc, fShift, wallBand[1],
              nx, 0, nz,
            );
          }
        }
      }
    }

    // Seal the underside of elevated minH building parts (skybridges, cantilevers) at y = yBase.
    if (isElevatedPart) {
      plaster.addFlatPolyBand(pts, yBase, tint(pal.base, 0.65), BAND_CONCRETE, 0.08, true);
    }

    // Roofs: pitched terracotta tiles (roofMat), Kampung Baru zinc (zincMat), or flat concrete with parapets + HVAC.
    const wantsPitchedRoof =
      !isLow &&
      h <= 22 &&
      (roofTag === 'gabled' || roofTag === 'hipped' || roofTag === 'pyramidal');
    if (isKampung && !isLow) {
      const ridgeH = 2.3 + hash01(seed + 3) * 1.4;
      zinc.addPitchedRoof(pts, h, ridgeH, pal.roof, tint(pal.roof, 0.82));
    } else if (((isAlor || isHeritage) && h <= 20 && !isLow) || wantsPitchedRoof) {
      const ridgeH = 2.1 + hash01(seed + 5) * 1.2;
      roof.addPitchedRoof(pts, h, ridgeH, pal.roof, tint(pal.roof, 0.84));
    } else {
      const roofCol = tint(pal.roof, 0.78);
      plaster.addFlatPolyBand(pts, h, roofCol, BAND_CONCRETE, 0.08);
      // 3D rooftop concrete parapet rim & HVAC mechanical boxes give crisp skyline silhouettes.
      if (!isLow && h - yBase >= 8) {
        const parapetH = h > 30 ? 1.25 : 0.85;
        const parapetCol = tint(isGlass ? pal.base : pal.upper, 0.94);
        plaster.addParapet(pts, sign, h, parapetH, parapetCol, tint(parapetCol, 1.06));

        if (bestEdgeLen >= 6) {
          const [cx, cz] = centroidOf(pts);
          const mechCol = hexToLinear(0xb4b8be);
          const capCol = hexToLinear(0x9ca0a6);
          if (isGlass || h > 26) {
            const pW = Math.min(14, Math.max(4.5, bestEdgeLen * 0.30));
            const pD = pW * 0.7;
            // Only place rooftop penthouses when centroid lies safely inside concave/L-shaped footprints.
            if (isInsideWithClearance(pts, cx, cz, Math.max(pW, pD) * 0.6)) {
              const pH = isGlass && h > 42 ? 4.4 : 2.8;
              plaster.addBoxUV(cx, h + pH * 0.5, cz, pW, pH, pD, capCol, mechCol, tint(mechCol, 0.82), BAND_HVAC, BAND_CONCRETE);
              const chX = cx + (hash01(seed + 2.1) - 0.5) * 3.2;
              const chZ = cz + pW * 0.52;
              const chW = Math.min(4.0, pW * 0.36);
              if (isInsideWithClearance(pts, chX, chZ, chW * 0.7)) {
                plaster.addBoxUV(chX, h + 1.05, chZ, chW, 2.1, 2.4, capCol, tint(mechCol, 0.9), tint(mechCol, 0.75), BAND_HVAC, BAND_CONCRETE);
              }
            }
          } else {
            const hvacW = Math.min(4.6, Math.max(2.2, bestEdgeLen * 0.22));
            if (isInsideWithClearance(pts, cx, cz, hvacW * 0.7)) {
              plaster.addBoxUV(cx, h + 1.1, cz, hvacW, 2.2, hvacW * 0.75, capCol, mechCol, tint(mechCol, 0.8), BAND_HVAC, BAND_CONCRETE);
            }
          }
        }
      }
      // Subtle architectural rooftop LED crown accent on tall glass towers.
      if (isGlass && h > 42 && !isLow && bestEdge) {
        const trimCol = hexToLinear(hash01(seed + 9) > 0.5 ? 0x62b4d9 : 0xe6be78);
        neon.addQuad(
          bestEdge.a[0] + bestEdge.nx * 0.22, h + 0.55, bestEdge.a[1] + bestEdge.nz * 0.22, trimCol, 0, 0,
          bestEdge.b[0] + bestEdge.nx * 0.22, h + 0.55, bestEdge.b[1] + bestEdge.nz * 0.22, trimCol, 1, 0,
          bestEdge.b[0] + bestEdge.nx * 0.22, h + 1.08, bestEdge.b[1] + bestEdge.nz * 0.22, trimCol, 1, 1,
          bestEdge.a[0] + bestEdge.nx * 0.22, h + 1.08, bestEdge.a[1] + bestEdge.nz * 0.22, trimCol, 0, 1,
          bestEdge.nx, 0, bestEdge.nz,
          2,
        );
      }
    }

    // Refined Bukit Bintang framed architectural media panels on prominent facades (ground-based buildings only).
    if (!isElevatedPart && isBB && bestEdge && bestEdgeLen >= 8 && h >= 11 && hash01(seed + 13.7) > (isLow ? 0.58 : 0.34)) {
      const { a, b, nx, nz } = bestEdge;
      const t0 = 0.16;
      const t1 = 0.84;
      const x0 = a[0] + (b[0] - a[0]) * t0 + nx * 0.38;
      const z0 = a[1] + (b[1] - a[1]) * t0 + nz * 0.38;
      const x1 = a[0] + (b[0] - a[0]) * t1 + nx * 0.38;
      const z1 = a[1] + (b[1] - a[1]) * t1 + nz * 0.38;
      const y0 = Math.min(h - 4.0, 5.4 + hash01(seed + 1.9) * 3.2);
      const y1 = Math.min(h - 1.6, y0 + 5.2 + hash01(seed + 2.7) * 4.5);
      // Restrained KL architectural LED accent tones (indigo, teal, emerald, amber, crimson).
      const mediaColors = [0x1c7a96, 0x1a7a5c, 0xc27b28, 0x9c2842, 0x3b4d96, 0x266c8c];
      const bc = hexToLinear(mediaColors[Math.floor(hash01(seed + 6.4) * mediaColors.length)]);
      if (y1 - y0 > 2.4) {
        neon.addQuad(
          x0, y0, z0, bc, 0, 0,
          x1, y0, z1, bc, 1, 0,
          x1, y1, z1, bc, 1, 1,
          x0, y1, z0, bc, 0, 1,
          nx, 0, nz,
          0,
        );
      }
      // Fallback fascia sign only when the building did not already receive individual recessed shop signs.
      if (!isLow && !emittedRecessedShop) {
        const signSpan = Math.min(4.8, bestEdgeLen * 0.7);
        const mx = (a[0] + b[0]) * 0.5;
        const mz = (a[1] + b[1]) * 0.5;
        const ex = (b[0] - a[0]) / bestEdgeLen;
        const ez = (b[1] - a[1]) / bestEdgeLen;
        const fx0 = mx - ex * signSpan * 0.5 + nx * 0.38;
        const fz0 = mz - ez * signSpan * 0.5 + nz * 0.38;
        const fx1 = mx + ex * signSpan * 0.5 + nx * 0.38;
        const fz1 = mz + ez * signSpan * 0.5 + nz * 0.38;
        const [u0, v0, u1, v1] = signAtlasUv(Math.floor(hash01(seed + 8.1) * SIGN_TILE_COUNT));
        neon.addQuad(
          fx0, 3.4, fz0, [1, 1, 1], u0, v0,
          fx1, 3.4, fz1, [1, 1, 1], u1, v0,
          fx1, 5.1, fz1, [1, 1, 1], u1, v1,
          fx0, 5.1, fz0, [1, 1, 1], u0, v1,
          nx, 0, nz,
          1,
        );
      }
    }

    // Jalan Alor dense hawker signs with steel brackets, curb tables, and wok steam anchors (ground-based buildings only).
    if (!isElevatedPart && isAlor && bestEdge && bestEdgeLen >= 3.2) {
      const { a, b, nx, nz } = bestEdge;
      const mx = (a[0] + b[0]) * 0.5;
      const mz = (a[1] + b[1]) * 0.5;
      alorCenters.push({ x: mx + nx * 2.2, z: mz + nz * 2.2, h: Math.min(h, 11) });

      if (!emittedRecessedShop) {
        const fasciaW = Math.min(4.8, bestEdgeLen * 0.85);
        const ex = (b[0] - a[0]) / bestEdgeLen;
        const ez = (b[1] - a[1]) / bestEdgeLen;
        const fx0 = mx - ex * fasciaW * 0.5 + nx * 0.42;
        const fz0 = mz - ez * fasciaW * 0.5 + nz * 0.42;
        const fx1 = mx + ex * fasciaW * 0.5 + nx * 0.42;
        const fz1 = mz + ez * fasciaW * 0.5 + nz * 0.42;
        const [u0, v0, u1, v1] = signAtlasUv(Math.floor(hash01(seed + 19.3) * SIGN_TILE_COUNT));
        neon.addQuad(
          fx0, 4.35, fz0, [1, 1, 1], u0, v0,
          fx1, 4.35, fz1, [1, 1, 1], u1, v0,
          fx1, 5.95, fz1, [1, 1, 1], u1, v1,
          fx0, 5.95, fz0, [1, 1, 1], u0, v1,
          nx, 0, nz,
          1,
        );
      }

      // Paired opposing single-sided projecting sign quads bolted with dark steel mounting brackets.
      if (hash01(seed + 23.1) > 0.25) {
        const [su0, sv0, su1, sv1] = signAtlasUv(Math.floor(hash01(seed + 27.4) * SIGN_TILE_COUNT));
        const px = mx + nx * 0.72;
        const pz = mz + nz * 0.72;
        const qx = mx + nx * 3.3;
        const qz = mz + nz * 3.3;
        const sy0 = 4.65;
        const sy1 = Math.min(h + 0.35, 6.05);
        const txS = -nz;
        const tzS = nx;
        const halfThick = 0.06;

        // Oriented mounting bracket arms connecting the projecting lightbox cleanly to the facade wall.
        if (!isLow) {
          const steelCol = hexToLinear(0x282d34);
          const armW = 0.05;
          for (const by of [sy0 + 0.16, sy1 - 0.16]) {
            const ax0 = mx + txS * armW;
            const az0 = mz + tzS * armW;
            const ax1 = mx - txS * armW;
            const az1 = mz - tzS * armW;
            const bx0 = mx + nx * 0.76 + txS * armW;
            const bz0 = mz + nz * 0.76 + tzS * armW;
            const bx1 = mx + nx * 0.76 - txS * armW;
            const bz1 = mz + nz * 0.76 - tzS * armW;
            plaster.addQuad(ax0, by, az0, steelCol, 0, BAND_CONCRETE[0], bx0, by, bz0, steelCol, 0.3, BAND_CONCRETE[0], bx0, by + 0.08, bz0, steelCol, 0.3, BAND_CONCRETE[1], ax0, by + 0.08, az0, steelCol, 0, BAND_CONCRETE[1], txS, 0, tzS);
            plaster.addQuad(bx1, by, bz1, steelCol, 0, BAND_CONCRETE[0], ax1, by, az1, steelCol, 0.3, BAND_CONCRETE[0], ax1, by + 0.08, az1, steelCol, 0.3, BAND_CONCRETE[1], bx1, by + 0.08, bz1, steelCol, 0, BAND_CONCRETE[1], -txS, 0, -tzS);
          }
        }

        // Side +t face (reads left-to-right p -> q).
        neon.addQuad(
          px + txS * halfThick, sy0, pz + tzS * halfThick, [1, 1, 1], su0, sv0,
          qx + txS * halfThick, sy0, qz + tzS * halfThick, [1, 1, 1], su1, sv0,
          qx + txS * halfThick, sy1, qz + tzS * halfThick, [1, 1, 1], su1, sv1,
          px + txS * halfThick, sy1, pz + tzS * halfThick, [1, 1, 1], su0, sv1,
          txS, 0, tzS,
          1,
        );
        // Side -t face (reads left-to-right q -> p, zero mirroring).
        neon.addQuad(
          qx - txS * halfThick, sy0, qz - tzS * halfThick, [1, 1, 1], su0, sv0,
          px - txS * halfThick, sy0, pz - tzS * halfThick, [1, 1, 1], su1, sv0,
          px - txS * halfThick, sy1, pz - tzS * halfThick, [1, 1, 1], su1, sv1,
          qx - txS * halfThick, sy1, qz - tzS * halfThick, [1, 1, 1], su0, sv1,
          -txS, 0, -tzS,
          1,
        );
      }

      // Red plastic roadside hawker tables & stools seated cleanly on raised sidewalk (+0.14 m) outside Jalan Alor shophouses.
      if (!isLow && hash01(seed + 33.8) > 0.32) {
        const txM = mx + nx * 2.1;
        const tzM = mz + nz * 2.1;
        const red = hexToLinear(0xd62828);
        const darkRed = hexToLinear(0x8e1919);
        plaster.addBoxUV(txM, 0.86, tzM, 1.05, 0.1, 1.05, red, darkRed, darkRed);
        plaster.addBoxUV(txM, 0.49, tzM, 0.14, 0.7, 0.14, darkRed, darkRed, darkRed);
        plaster.addBoxUV(txM + nx * 0.75, 0.39, tzM + nz * 0.75, 0.34, 0.5, 0.34, red, darkRed, darkRed);
        plaster.addBoxUV(txM - nx * 0.75, 0.39, tzM - nz * 0.75, 0.34, 0.5, 0.34, red, darkRed, darkRed);

        if (hash01(seed + 41.2) > 0.65) {
          steam.addQuad(
            txM - 1.1, 0.94, tzM - 0.5, [1, 1, 1], 0, 0,
            txM + 1.1, 0.94, tzM + 0.5, [1, 1, 1], 1, 0,
            txM + 1.1, 4.54, tzM + 0.5, [1, 1, 1], 1, 1,
            txM - 1.1, 4.54, tzM - 0.5, [1, 1, 1], 0, 1,
            0.4, 0, 0.9,
          );
        }
      }
    }
  }

  // Warm overhead festoon string-light bulbs crisscrossing nearby Jalan Alor shophouses.
  if (alorCenters.length >= 2) {
    const bulbWarm = hexToLinear(0xffc95e);
    const bulbRed = hexToLinear(0xff4c2b);
    const maxLinks = isLow ? 14 : 40;
    let links = 0;
    for (let i = 0; i < alorCenters.length && links < maxLinks; i++) {
      const a = alorCenters[i];
      for (let j = i + 1; j < alorCenters.length && links < maxLinks; j++) {
        const b = alorCenters[j];
        const d = Math.hypot(b.x - a.x, b.z - a.z);
        if (d < 8 || d > 28) continue;
        const yEnd = Math.min(7.2, Math.min(a.h, b.h) - 0.2);
        const bulbs = isLow ? 5 : 8;
        for (let k = 1; k < bulbs; k++) {
          const t = k / bulbs;
          const bx = a.x + (b.x - a.x) * t;
          const bz = a.z + (b.z - a.z) * t;
          const sag = Math.sin(t * Math.PI) * 1.15;
          const by = yEnd - sag;
          const col = k % 3 === 0 ? bulbRed : bulbWarm;
          const r = k % 3 === 0 ? 0.34 : 0.24;
          neon.addBox(bx, by, bz, r, r * 1.35, r, col, col, col, 2);
        }
        links++;
      }
    }
  }

  const castBldShadow = !isLow && quality.shadows;

  const glassGeo = glass.toGeometry('aStyle');
  if (glassGeo) {
    const m = new THREE.Mesh(glassGeo, mats.glassMat);
    m.receiveShadow = true;
    m.castShadow = castBldShadow;
    m.name = `glass-${chunk.key}`;
    group.add(m);
  }

  const plasterGeo = plaster.toGeometry();
  if (plasterGeo) {
    const m = new THREE.Mesh(plasterGeo, mats.plasterMat);
    m.receiveShadow = true;
    m.castShadow = castBldShadow;
    m.name = `plaster-${chunk.key}`;
    group.add(m);
  }

  const roofGeo = roof.toGeometry();
  if (roofGeo) {
    const m = new THREE.Mesh(roofGeo, mats.roofMat);
    m.receiveShadow = true;
    m.castShadow = castBldShadow;
    m.name = `roof-${chunk.key}`;
    group.add(m);
  }

  const zincGeo = zinc.toGeometry();
  if (zincGeo) {
    const m = new THREE.Mesh(zincGeo, mats.zincMat);
    m.receiveShadow = true;
    m.castShadow = castBldShadow;
    m.name = `zinc-${chunk.key}`;
    group.add(m);
  }

  const neonGeo = neon.toGeometry('aMode');
  if (neonGeo) {
    const m = new THREE.Mesh(neonGeo, mats.neonMat);
    m.name = `neon-${chunk.key}`;
    group.add(m);
  }

  if (!isLow) {
    const steamGeo = steam.toGeometry();
    if (steamGeo) {
      const m = new THREE.Mesh(steamGeo, mats.steamMat);
      m.name = `steam-${chunk.key}`;
      group.add(m);
    }
  }

  if (ownsMats) {
    group.userData.ownsMaterials = mats;
  }

  return group;
}
