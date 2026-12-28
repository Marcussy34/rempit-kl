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

// Suppression radii tuned so hero landmarks replace raw OSM boxes cleanly while keeping context blocks.
const HERO_SUPPRESS_RADIUS: Record<string, number> = {
  petronas: 95,
  kl_tower: 72,
  merdeka_118: 82,
  trx: 74,
  cube_10: 36,
  bintang_pavilion: 58,
  dataran_merdeka: 78,
  saloma_link: 26,
};

const HERO_SUPPRESS_NAMES = [
  'lot 10',
  'pavilion kuala lumpur',
  'petronas',
  'suria klcc',
  'menara kuala lumpur',
  'kl tower',
  'merdeka 118',
  'exchange 106',
  'sultan abdul samad',
];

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

// Suppresses generic OSM boxes inside hero landmark footprints so custom 3D landmarks never z-fight.
export function shouldSuppressBuilding(bld: BuildingFootprint, landmarks?: LandmarkAnchor[]): boolean {
  if (!landmarks || landmarks.length === 0) return false;
  const [cx, cz] = centroidOf(bld.pts);
  const nameLow = (bld.name || '').toLowerCase();

  for (const lm of landmarks) {
    const r = HERO_SUPPRESS_RADIUS[lm.id];
    if (r === undefined) continue;
    const dist = Math.hypot(cx - lm.x, cz - lm.z);
    if (dist <= r) return true;
    // Catch slightly offset named OSM footprints (such as Lot 10 or Pavilion main mall).
    if (nameLow && dist <= r + 42) {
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

// Converts a scalar heightfield [0..1] into a tangent-space normal CanvasTexture.
function heightToNormalTexture(
  height: Float32Array,
  size: number,
  strength: number,
  wrapS: THREE.Wrapping,
  wrapT: THREE.Wrapping,
  anisotropy: number,
  biasX?: Float32Array,
  biasY?: Float32Array,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const ym = y === 0 ? (wrapT === THREE.RepeatWrapping ? size - 1 : 0) : y - 1;
    const yp = y === size - 1 ? (wrapT === THREE.RepeatWrapping ? 0 : size - 1) : y + 1;
    const row = y * size;
    const rowM = ym * size;
    const rowP = yp * size;

    for (let x = 0; x < size; x++) {
      const xm = x === 0 ? (wrapS === THREE.RepeatWrapping ? size - 1 : 0) : x - 1;
      const xp = x === size - 1 ? (wrapS === THREE.RepeatWrapping ? 0 : size - 1) : x + 1;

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

// Horizontal-repeating, vertical-banded 1024x1024 architectural facade atlas (4 samplers total).
// Band coordinates (V in bottom-up Three.js UV space):
//   0.00..0.24 : Ground-floor five-foot-way retail arcade / colonnade
//   0.26..0.49 : Heritage / Jalan Alor shophouse upper floor with louvered shutters & AC boxes
//   0.51..0.74 : Commercial mid-rise floor with slab ledges, sliding windows, blinds & AC alcoves
//   0.76..0.87 : Clean stucco/concrete trim (flat roofs, parapets, party walls, podium plinths)
//   0.89..0.99 : Louvered mechanical housing (rooftop HVAC units, elevator penthouses)
const BAND_ARCADE: [number, number] = [0.008, 0.232];
const BAND_SHOPHOUSE: [number, number] = [0.268, 0.482];
const BAND_COMMERCIAL: [number, number] = [0.518, 0.732];
const BAND_CONCRETE: [number, number] = [0.768, 0.862];
const BAND_HVAC: [number, number] = [0.898, 0.986];

function vRangeToCanvasY(size: number, v0: number, v1: number): [number, number] {
  // CanvasTexture uses flipY=true so canvas y=0 maps to V=1.
  const yTop = Math.round((1 - v1) * size);
  const yBot = Math.round((1 - v0) * size);
  return [yTop, yBot];
}

function createArchitecturalAtlas(scans: ScanTextures, aniso: number): PbrFacadeSet {
  if (typeof document === 'undefined') return makeFallbackFacadeSet();

  const size = 1024;
  const albedoC = document.createElement('canvas');
  const roughC = document.createElement('canvas');
  const emissC = document.createElement('canvas');
  albedoC.width = roughC.width = emissC.width = size;
  albedoC.height = roughC.height = emissC.height = size;

  const aCtx = albedoC.getContext('2d')!;
  const rCtx = roughC.getContext('2d')!;
  const eCtx = emissC.getContext('2d')!;
  const height = new Float32Array(size * size);

  // Neutral real Poly Haven plaster base over the entire atlas.
  stampNeutralScan(aCtx, scans.plaster.map, 0, 0, size, size, 214, 1.35);
  // Tile concrete scan into concrete/parapet and arcade bands for authentic micro-grain.
  const [concY0, concY1] = vRangeToCanvasY(size, 0.75, 1.0);
  stampNeutralScan(aCtx, scans.concrete.map, 0, concY0, size, concY1 - concY0, 198, 1.45);
  const [arcY0, arcY1] = vRangeToCanvasY(size, 0.0, 0.25);
  stampNeutralScan(aCtx, scans.plaster.map, 0, arcY0, size, arcY1 - arcY0, 204, 1.5);

  rCtx.fillStyle = 'rgb(218,218,218)';
  rCtx.fillRect(0, 0, size, size);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);
  height.fill(0.76);

  // Subtle pixel plaster noise across the heightfield for tactile sun grazing.
  for (let y = 0; y < size; y++) {
    const r = y * size;
    for (let x = 0; x < size; x++) {
      height[r + x] += (hash01(x * 0.71 + y * 1.13) - 0.5) * 0.04;
    }
  }

  const fillH = (x0: number, y0: number, w: number, h: number, val: number) => {
    const ex = Math.min(size, Math.max(0, Math.round(x0 + w)));
    const ey = Math.min(size, Math.max(0, Math.round(y0 + h)));
    const sx = Math.max(0, Math.round(x0));
    const sy = Math.max(0, Math.round(y0));
    for (let py = sy; py < ey; py++) {
      const ro = py * size;
      for (let px = sx; px < ex; px++) {
        height[ro + px] = val;
      }
    }
  };

  // --- BAND: Clean Concrete/Stucco Panel Seams (V 0.75..0.88) ---
  {
    const [y0, y1] = vRangeToCanvasY(size, 0.75, 0.88);
    aCtx.fillStyle = 'rgba(20,20,24,0.14)';
    for (let x = 0; x < size; x += 128) {
      aCtx.fillRect(x, y0, 2, y1 - y0);
      fillH(x, y0, 2, y1 - y0, 0.62);
    }
    aCtx.fillRect(0, Math.round((y0 + y1) * 0.5), size, 2);
    fillH(0, Math.round((y0 + y1) * 0.5), size, 2, 0.62);
    rCtx.fillStyle = 'rgb(228,228,228)';
    rCtx.fillRect(0, y0, size, y1 - y0);
  }

  // --- BAND: Mechanical / Rooftop HVAC Louvers (V 0.88..1.00) ---
  {
    const [y0, y1] = vRangeToCanvasY(size, 0.88, 1.0);
    const bh = y1 - y0;
    aCtx.fillStyle = 'rgb(142,146,152)';
    aCtx.fillRect(0, y0, size, bh);
    rCtx.fillStyle = 'rgb(140,140,140)';
    rCtx.fillRect(0, y0, size, bh);
    fillH(0, y0, size, bh, 0.78);
    // 4 louvered mechanical bays with recessed fan grilles.
    for (let b = 0; b < 4; b++) {
      const bx = b * 256 + 22;
      const bw = 212;
      const by = y0 + 18;
      const vh = bh - 36;
      aCtx.fillStyle = 'rgb(64,70,76)';
      aCtx.fillRect(bx, by, bw, vh);
      fillH(bx, by, bw, vh, 0.30);
      for (let ly = by + 4; ly < by + vh - 2; ly += 8) {
        aCtx.fillStyle = 'rgb(122,128,134)';
        aCtx.fillRect(bx + 2, ly, bw - 4, 3);
        aCtx.fillStyle = 'rgb(34,38,44)';
        aCtx.fillRect(bx + 2, ly + 3, bw - 4, 3);
        fillH(bx + 2, ly, bw - 4, 3, 0.68);
        fillH(bx + 2, ly + 3, bw - 4, 3, 0.20);
      }
      // Circular exhaust fan housing on alternating bays.
      if (b % 2 === 1) {
        const cx = bx + bw * 0.5;
        const cy = by + vh * 0.5;
        aCtx.strokeStyle = 'rgb(164,168,174)';
        aCtx.lineWidth = 4;
        aCtx.beginPath();
        aCtx.arc(cx, cy, Math.min(vh * 0.42, 34), 0, Math.PI * 2);
        aCtx.stroke();
      }
    }
  }

  // --- BAND: Commercial Mid-Rise Upper Floor (V 0.50..0.75) ---
  {
    const [y0, y1] = vRangeToCanvasY(size, 0.50, 0.75);
    const bh = y1 - y0;
    // Projecting concrete slab floor ledge at top & bottom of every story.
    aCtx.fillStyle = 'rgba(244,242,236,0.92)';
    aCtx.fillRect(0, y0, size, 22);
    aCtx.fillStyle = 'rgba(32,36,42,0.34)';
    aCtx.fillRect(0, y0 + 22, size, 9);
    aCtx.fillStyle = 'rgba(232,230,224,0.88)';
    aCtx.fillRect(0, y1 - 14, size, 14);
    fillH(0, y0, size, 22, 0.98);
    fillH(0, y1 - 14, size, 14, 0.94);

    // Subtle vertical pilaster columns between bays.
    const bayW = size / 4;
    for (let b = 0; b < 4; b++) {
      const bx = b * bayW;
      const h1 = hash01(b * 17.3 + 4.1);
      const h2 = hash01(b * 29.7 + 9.2);

      aCtx.fillStyle = 'rgba(242,240,234,0.52)';
      aCtx.fillRect(bx, y0 + 22, 18, bh - 36);
      fillH(bx, y0 + 22, 18, bh - 36, 0.90);

      // Recessed dark bronze-aluminum 3-pane sliding window.
      const wx = bx + 34;
      const wy = y0 + 52;
      const ww = bayW - 68;
      const wh = bh - 112;

      // Shadow reveal around window recess.
      aCtx.fillStyle = 'rgba(22,26,32,0.62)';
      aCtx.fillRect(wx - 6, wy - 6, ww + 12, wh + 12);
      // Projecting concrete window sill.
      aCtx.fillStyle = 'rgb(218,215,208)';
      aCtx.fillRect(wx - 8, wy + wh + 2, ww + 16, 12);
      fillH(wx - 8, wy + wh + 2, ww + 16, 12, 0.96);

      // Glazing gradient (sky reflection hint top, darker room cavity bottom).
      const g = aCtx.createLinearGradient(0, wy, 0, wy + wh);
      g.addColorStop(0, 'rgb(64,90,112)');
      g.addColorStop(0.55, 'rgb(34,50,66)');
      g.addColorStop(1, 'rgb(22,30,40)');
      aCtx.fillStyle = g;
      aCtx.fillRect(wx, wy, ww, wh);
      fillH(wx, wy, ww, wh, 0.22);

      // Interior blinds / curtains inside daytime glass.
      if (h1 > 0.25) {
        const drop = Math.round(wh * (0.28 + h2 * 0.42));
        aCtx.fillStyle = 'rgba(218,212,200,0.34)';
        aCtx.fillRect(wx + 4, wy + 4, ww - 8, drop);
      }

      // Glossy glass roughness (0.16) vs matte concrete frame (0.85).
      rCtx.fillStyle = 'rgb(42,42,42)';
      rCtx.fillRect(wx, wy, ww, wh);

      // Aluminum frame & vertical mullions.
      aCtx.fillStyle = 'rgb(54,60,68)';
      aCtx.fillRect(wx, wy, ww, 5);
      aCtx.fillRect(wx, wy + wh - 5, ww, 5);
      aCtx.fillRect(wx, wy, 5, wh);
      aCtx.fillRect(wx + ww - 5, wy, 5, wh);
      aCtx.fillRect(wx + Math.floor(ww / 3), wy, 4, wh);
      aCtx.fillRect(wx + Math.floor((ww * 2) / 3), wy, 4, wh);
      rCtx.fillStyle = 'rgb(148,148,148)';
      rCtx.fillRect(wx + Math.floor(ww / 3), wy, 4, wh);
      rCtx.fillRect(wx + Math.floor((ww * 2) / 3), wy, 4, wh);
      fillH(wx + Math.floor(ww / 3), wy, 4, wh, 0.72);
      fillH(wx + Math.floor((ww * 2) / 3), wy, 4, wh, 0.72);

      // Split AC outdoor condenser box mounted beside window on 2 bays.
      if (b === 1 || b === 3) {
        const acX = wx + ww - 46;
        const acY = wy + wh + 18;
        aCtx.fillStyle = 'rgb(206,204,198)';
        aCtx.fillRect(acX, acY, 44, 28);
        aCtx.fillStyle = 'rgb(52,58,62)';
        aCtx.beginPath();
        aCtx.arc(acX + 16, acY + 14, 10, 0, Math.PI * 2);
        aCtx.fill();
        aCtx.fillStyle = 'rgba(20,24,28,0.28)';
        aCtx.fillRect(acX - 2, acY + 28, 46, 5);
        fillH(acX, acY, 44, 28, 0.96);
        rCtx.fillStyle = 'rgb(185,185,185)';
        rCtx.fillRect(acX, acY, 44, 28);
      }

      // Selective warm/cool night emissive panes.
      if (b !== 2) {
        const colE = b === 0 ? 'rgb(255,212,138)' : b === 1 ? 'rgb(255,232,188)' : 'rgb(188,220,255)';
        eCtx.fillStyle = colE;
        eCtx.fillRect(wx + 5, wy + 5, ww - 10, wh - 10);
        eCtx.fillStyle = '#000000';
        eCtx.fillRect(wx + Math.floor(ww / 3), wy, 4, wh);
        eCtx.fillRect(wx + Math.floor((ww * 2) / 3), wy, 4, wh);
      }
    }
  }

  // --- BAND: Heritage / Jalan Alor Shophouse Upper Floor (V 0.25..0.50) ---
  {
    const [y0, y1] = vRangeToCanvasY(size, 0.25, 0.50);
    const bh = y1 - y0;
    // Ornate heritage stucco cornice moldings + weathering drip shadow.
    aCtx.fillStyle = 'rgb(238,232,220)';
    aCtx.fillRect(0, y0, size, 18);
    aCtx.fillRect(0, y1 - 12, size, 12);
    aCtx.fillStyle = 'rgba(38,30,24,0.26)';
    aCtx.fillRect(0, y0 + 18, size, 8);
    fillH(0, y0, size, 18, 0.98);
    fillH(0, y1 - 12, size, 12, 0.94);

    const bayW = size / 4;
    for (let b = 0; b < 4; b++) {
      const bx = b * bayW;
      // Classical pilasters flanking shophouse bays.
      aCtx.fillStyle = 'rgba(240,235,224,0.72)';
      aCtx.fillRect(bx, y0 + 18, 16, bh - 30);
      fillH(bx, y0 + 18, 16, bh - 30, 0.92);

      // Tall arched/rectangular shophouse window with paired timber louver shutters.
      const wx = bx + 68;
      const wy = y0 + 48;
      const ww = bayW - 136;
      const wh = bh - 102;

      // Plaster arch surround.
      aCtx.fillStyle = 'rgb(238,232,218)';
      aCtx.fillRect(wx - 10, wy - 10, ww + 20, wh + 18);
      fillH(wx - 10, wy - 10, ww + 20, wh + 18, 0.88);
      // Dark interior casement glass recess.
      const g = aCtx.createLinearGradient(0, wy, 0, wy + wh);
      g.addColorStop(0, 'rgb(52,72,88)');
      g.addColorStop(1, 'rgb(20,24,30)');
      aCtx.fillStyle = g;
      aCtx.fillRect(wx, wy, ww, wh);
      rCtx.fillStyle = 'rgb(44,44,44)';
      rCtx.fillRect(wx, wy, ww, wh);
      fillH(wx, wy, ww, wh, 0.22);

      // White casement grid bars.
      aCtx.fillStyle = 'rgb(228,224,214)';
      aCtx.fillRect(wx + Math.floor(ww * 0.5) - 2, wy, 4, wh);
      aCtx.fillRect(wx, wy + Math.floor(wh * 0.42), ww, 4);

      // Flanked wooden louvered shutters (Malaysian heritage signature!).
      const shutW = 36;
      const shutColor = b % 2 === 0 ? [58, 102, 82] : [118, 72, 48];
      for (const side of [-1, 1]) {
        const sx = side === -1 ? wx - shutW - 2 : wx + ww + 2;
        aCtx.fillStyle = `rgb(${shutColor[0]},${shutColor[1]},${shutColor[2]})`;
        aCtx.fillRect(sx, wy, shutW, wh);
        fillH(sx, wy, shutW, wh, 0.86);
        rCtx.fillStyle = 'rgb(198,198,198)';
        rCtx.fillRect(sx, wy, shutW, wh);
        for (let ly = wy + 6; ly < wy + wh - 4; ly += 7) {
          aCtx.fillStyle = 'rgba(0,0,0,0.36)';
          aCtx.fillRect(sx + 4, ly, shutW - 8, 2);
          fillH(sx + 4, ly, shutW - 8, 2, 0.56);
        }
      }

      // Split AC outdoor box tucked under sill on alternate bays.
      if (b === 0 || b === 2) {
        const acX = wx + 8;
        const acY = wy + wh + 14;
        aCtx.fillStyle = 'rgb(210,208,200)';
        aCtx.fillRect(acX, acY, 42, 26);
        aCtx.fillStyle = 'rgb(48,52,58)';
        aCtx.beginPath();
        aCtx.arc(acX + 14, acY + 13, 9, 0, Math.PI * 2);
        aCtx.fill();
        fillH(acX, acY, 42, 26, 0.96);
      }

      // Subtle warm rainwater staining below sills.
      const drip = aCtx.createLinearGradient(0, wy + wh + 6, 0, y1 - 12);
      drip.addColorStop(0, 'rgba(30,26,22,0.22)');
      drip.addColorStop(1, 'rgba(30,26,22,0.0)');
      aCtx.fillStyle = drip;
      aCtx.fillRect(wx - 4, wy + wh + 6, ww + 8, 28);

      // Warm shophouse bedroom glow at night on half the bays.
      if (b === 1 || b === 3) {
        eCtx.fillStyle = b === 1 ? 'rgb(255,198,118)' : 'rgb(255,222,162)';
        eCtx.fillRect(wx + 4, wy + 4, ww - 8, wh - 8);
        eCtx.fillStyle = '#000000';
        eCtx.fillRect(wx + Math.floor(ww * 0.5) - 2, wy, 4, wh);
        eCtx.fillRect(wx, wy + Math.floor(wh * 0.42), ww, 4);
      }
    }
  }

  // --- BAND: Ground-Floor Five-Foot-Way Colonnade / Retail Arcade (V 0.00..0.25) ---
  {
    const [y0, y1] = vRangeToCanvasY(size, 0.0, 0.25);
    const bh = y1 - y0;
    // Top fascia cornice ledge above shopfronts.
    aCtx.fillStyle = 'rgb(224,220,210)';
    aCtx.fillRect(0, y0, size, 22);
    fillH(0, y0, size, 22, 0.98);
    // Dark granite kerb plinth grounding every building to the sidewalk.
    aCtx.fillStyle = 'rgb(96,94,90)';
    aCtx.fillRect(0, y1 - 24, size, 24);
    fillH(0, y1 - 24, size, 24, 0.88);
    // Slight ground-splash darkening at sidewalk contact.
    const splash = aCtx.createLinearGradient(0, y1 - 56, 0, y1);
    splash.addColorStop(0, 'rgba(18,16,14,0)');
    splash.addColorStop(1, 'rgba(18,16,14,0.45)');

    const bayW = size / 4;
    for (let b = 0; b < 4; b++) {
      const bx = b * bayW;
      // Thick masonry colonnade piers flanking every shopfront bay.
      aCtx.fillStyle = 'rgba(222,216,206,0.92)';
      aCtx.fillRect(bx, y0 + 22, 28, bh - 46);
      fillH(bx, y0 + 22, 28, bh - 46, 0.94);

      const sx = bx + 28;
      const sy = y0 + 34;
      const sw = bayW - 44;
      const sh = bh - 58;

      if (b === 2) {
        // Half-drawn corrugated steel roller shutter for authentic KL shophouse rhythm.
        aCtx.fillStyle = 'rgb(142,148,154)';
        aCtx.fillRect(sx, sy, sw, Math.floor(sh * 0.56));
        for (let ly = sy; ly < sy + sh * 0.56; ly += 6) {
          aCtx.fillStyle = 'rgba(0,0,0,0.28)';
          aCtx.fillRect(sx, ly, sw, 2);
          fillH(sx, ly, sw, 2, 0.34);
        }
        aCtx.fillStyle = 'rgb(28,30,36)';
        aCtx.fillRect(sx, sy + Math.floor(sh * 0.56), sw, Math.ceil(sh * 0.44));
        fillH(sx, sy + Math.floor(sh * 0.56), sw, Math.ceil(sh * 0.44), 0.08);
        rCtx.fillStyle = 'rgb(122,122,122)';
        rCtx.fillRect(sx, sy, sw, Math.floor(sh * 0.56));
      } else {
        // Deep recessed shopfront interior glass bay with transom & aluminum mullions.
        const g = aCtx.createLinearGradient(0, sy, 0, sy + sh);
        g.addColorStop(0, b === 1 ? 'rgb(88,78,62)' : 'rgb(60,72,82)');
        g.addColorStop(0.55, 'rgb(34,38,44)');
        g.addColorStop(1, 'rgb(20,22,26)');
        aCtx.fillStyle = g;
        aCtx.fillRect(sx, sy, sw, sh);
        fillH(sx, sy, sw, sh, 0.14);
        rCtx.fillStyle = 'rgb(38,38,38)';
        rCtx.fillRect(sx, sy, sw, sh);

        // Subtle interior counter / display shelving silhouette.
        aCtx.fillStyle = 'rgba(218,188,136,0.26)';
        aCtx.fillRect(sx + 18, sy + Math.round(sh * 0.62), sw - 36, Math.round(sh * 0.14));
        aCtx.fillStyle = 'rgba(255,245,220,0.18)';
        aCtx.fillRect(sx + 24, sy + 18, sw - 48, 8);

        // Mullion frame & transom bar.
        aCtx.fillStyle = 'rgb(44,48,54)';
        aCtx.fillRect(sx, sy + 36, sw, 5);
        aCtx.fillRect(sx + Math.floor(sw * 0.5) - 2, sy, 4, sh);
        aCtx.fillRect(sx, sy, 4, sh);
        aCtx.fillRect(sx + sw - 4, sy, 4, sh);
        rCtx.fillStyle = 'rgb(142,142,142)';
        rCtx.fillRect(sx, sy + 36, sw, 5);
        rCtx.fillRect(sx + Math.floor(sw * 0.5) - 2, sy, 4, sh);

        // Varied retail interiors at night: warm cafe, bright shop, dim ambient bay with silhouettes.
        if (b === 0 || b === 3) {
          const glowCol = b === 0 ? 'rgb(255,196,112)' : 'rgb(220,236,252)';
          const eg = eCtx.createLinearGradient(0, sy, 0, sy + sh);
          eg.addColorStop(0, b === 0 ? 'rgb(255,214,148)' : glowCol);
          eg.addColorStop(0.55, b === 0 ? 'rgb(218,142,68)' : 'rgb(138,164,192)');
          eg.addColorStop(1, 'rgb(42,32,24)');
          eCtx.fillStyle = eg;
          eCtx.fillRect(sx + 4, sy + 4, sw - 8, sh - 8);
          // Interior counter / display silhouettes so shop windows show real room depth.
          eCtx.fillStyle = 'rgba(18,14,12,0.58)';
          eCtx.fillRect(sx + 14, sy + Math.round(sh * 0.64), sw - 28, Math.round(sh * 0.32));
          eCtx.fillStyle = 'rgba(255,244,218,0.85)';
          eCtx.fillRect(sx + 26, sy + 18, Math.round(sw * 0.32), 7);
        } else {
          // Cozy dim amber lounge bay gives cinematic dark/light contrast along Jalan Alor.
          const eg = eCtx.createLinearGradient(0, sy, 0, sy + sh);
          eg.addColorStop(0, 'rgb(148,104,58)');
          eg.addColorStop(0.7, 'rgb(64,44,28)');
          eg.addColorStop(1, 'rgb(16,12,10)');
          eCtx.fillStyle = eg;
          eCtx.fillRect(sx + 4, sy + 4, sw - 8, sh - 8);
          eCtx.fillStyle = 'rgba(14,10,8,0.68)';
          eCtx.fillRect(sx + 10, sy + Math.round(sh * 0.56), sw - 20, Math.round(sh * 0.4));
        }
        eCtx.fillStyle = '#000000';
        eCtx.fillRect(sx, sy + 36, sw, 5);
        eCtx.fillRect(sx + Math.floor(sw * 0.5) - 2, sy, 4, sh);
      }
    }
    aCtx.fillStyle = splash;
    aCtx.fillRect(0, y1 - 56, size, 56);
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
    size,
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

// Compact 2:1 tile parody signboard atlas (1024x512, 4x4 of 256x128) so fascia signs never stretch.
function createSignAtlas(): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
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
    const tiles: Array<{ bg: string; fg: string; border: string; text: string; sub?: string }> = [
      { bg: '#8f1820', fg: '#ffd97d', border: '#e3a528', text: 'ALOR WOK', sub: 'SEAFOOD' },
      { bg: '#104f3a', fg: '#f5f5f0', border: '#8ed1a4', text: 'BINTANG 24J', sub: 'RESTORAN' },
      { bg: '#17233a', fg: '#9ee8e2', border: '#e68c64', text: 'TAPAU NOW', sub: 'EXPRESS' },
      { bg: '#8f3f0c', fg: '#fff1c1', border: '#f4b942', text: 'SATE ALOR', sub: 'BBQ' },
      { bg: '#5c0b14', fg: '#ffe5d0', border: '#f09b36', text: 'CHAR KUEY', sub: 'TEOW' },
      { bg: '#143452', fg: '#ffd670', border: '#75b8d9', text: 'KOPI KAW', sub: '24J' },
      { bg: '#262b38', fg: '#f7c948', border: '#d97236', text: 'DURIAN KING', sub: 'MUSANG' },
      { bg: '#0c5961', fg: '#eff6f7', border: '#8dc2bd', text: 'KOPI O', sub: 'KOPITIAM' },
      { bg: '#381e3b', fg: '#ffd1a8', border: '#d9a452', text: 'KL NIGHTS', sub: 'LIVE' },
      { bg: '#732931', fg: '#fff0d2', border: '#e89d60', text: 'NASI LEMAK', sub: 'AYAM' },
      { bg: '#1c334f', fg: '#d6ebf0', border: '#f0e2c2', text: 'ROTI CANAI', sub: 'MAMAK' },
      { bg: '#1f4f6e', fg: '#d5f2d8', border: '#72ba95', text: 'TEH TARIK', sub: '24 JAM' },
      { bg: '#a1162a', fg: '#ffffff', border: '#f2c14e', text: 'LOK LOK', sub: 'STEAM' },
      { bg: '#272a45', fg: '#ffe285', border: '#8fb4e8', text: 'BINTANG+', sub: 'TECH' },
      { bg: '#2e5437', fg: '#f2e8cf', border: '#b3c979', text: 'DIM SUM', sub: 'HOUSE' },
      { bg: '#7d2226', fg: '#f2b84b', border: '#e8d8b0', text: 'BAK KUT TEH', sub: 'KL' },
    ];
    const cols = 4;
    const rows = 4;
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
      ctx.font = 'bold 33px sans-serif';
      ctx.fillText(t.text, cx + tw * 0.5, cy + th * 0.42, tw - 28);
      if (t.sub) {
        ctx.font = 'bold 18px sans-serif';
        ctx.globalAlpha = 0.92;
        ctx.fillText(t.sub, cx + tw * 0.5, cy + th * 0.74, tw - 28);
        ctx.globalAlpha = 1;
      }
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

  addFlatPolyBand(rawPts: Poly2D, y: number, color: RGB, vRange: [number, number], uvScale = 0.06): void {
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
    for (const [x, z] of pts) {
      this.pos.push(x, y, z);
      this.norm.push(0, 1, 0);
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
      if (ny >= 0) {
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

  toGeometry(includeExtra = false): THREE.BufferGeometry | null {
    if (this.idx.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (includeExtra) {
      geo.setAttribute('aMode', new THREE.Float32BufferAttribute(this.extra, 1));
    }
    geo.setIndex(this.idx);
    geo.computeBoundingSphere();
    return geo;
  }
}

// Creates separated PBR materials (each strictly <= 4 custom texture units) shared across all chunks.
export function createBuildingMaterials(scans: ScanTextures, anisotropy = 8): BuildingMaterials {
  const signAtlas = createSignAtlas();
  const glassSet = createCurtainWallTextures({
    glassHex: '#bccad4',
    glassAltHex: '#96aab8',
    mullionHex: '#2c343d',
    spandrelHex: '#465460',
    bays: 8,
    floors: 8,
    litChance: 0.34,
    seed: 2.3,
    warmBias: 0.56,
    anisotropy,
  });
  const plasterSet = createArchitecturalAtlas(scans, anisotropy);

  // 4 samplers: map, normalMap, roughnessMap, emissiveMap.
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
  const r = hash01(seed);
  if (bld.district === 'jalan_alor' || bld.style === 'shophouse' || bld.style === 'jalan_alor') {
    const tones = [0xe6c8a0, 0xd99b82, 0x8db5ae, 0xe8d9b8, 0xa8ba9a, 0xdfb28a, 0xd9a7a8];
    const awns = [0xcc5a4e, 0x4b8f74, 0xd8a24a, 0x5c7ea6];
    return {
      base: hexToLinear(0xb8a898),
      upper: hexToLinear(tones[Math.floor(r * tones.length)]),
      roof: hexToLinear(0xf2e4d8),
      awning: hexToLinear(awns[Math.floor(hash01(seed + 4.1) * awns.length)]),
    };
  }
  if (bld.district === 'kampung_baru' || bld.style === 'kampung') {
    const tones = [0xd4b692, 0xa8c2aa, 0xdbc9a6, 0x9fb5bf, 0xcfa492];
    const zinc = [0xc2ccd4, 0xd4a498, 0xadb8bc];
    return {
      base: hexToLinear(0x9a8c7e),
      upper: hexToLinear(tones[Math.floor(r * tones.length)]),
      roof: hexToLinear(zinc[Math.floor(hash01(seed + 7.2) * zinc.length)]),
      awning: hexToLinear(0x9aa4ac),
    };
  }
  if (bld.district === 'heritage' || bld.style === 'civic') {
    const tones = [0xede2cb, 0xe0ceb4, 0xd2c4b0, 0xe6cdb2];
    return {
      base: hexToLinear(0xb8ae9c),
      upper: hexToLinear(tones[Math.floor(r * tones.length)]),
      roof: hexToLinear(0xf0dfd4),
      awning: hexToLinear(0x9e4b40),
    };
  }
  if (bld.district === 'bukit_bintang' || bld.style === 'bukit_bintang_mall') {
    // Crisp warm limestone, champagne concrete, architectural light grey, muted terracotta.
    const tones = [0xdfd5c4, 0xd0d4d8, 0xd9cbb8, 0xc4ccd2, 0xd6b8a2, 0xc7c2bc];
    const awns = [0x265c4c, 0x733238, 0x354d66, 0x8f6b36];
    return {
      base: hexToLinear(0xb0a9a0),
      upper: hexToLinear(tones[Math.floor(r * tones.length)]),
      roof: hexToLinear(0x888b90),
      awning: hexToLinear(awns[Math.floor(hash01(seed + 2.3) * awns.length)]),
    };
  }
  const tones = [0xd6d2ca, 0xc2c8cf, 0xdad0c2, 0xbec4cc];
  return {
    base: hexToLinear(0x9ea2a8),
    upper: hexToLinear(tones[Math.floor(r * tones.length)]),
    roof: hexToLinear(0x848890),
    awning: hexToLinear(0x7c848c),
  };
}

function signAtlasUv(idx: number): [number, number, number, number] {
  const tile = ((Math.floor(idx) % 16) + 16) % 16;
  const col = tile % 4;
  const row = Math.floor(tile / 4);
  const u0 = col * 0.25 + 0.008;
  const u1 = (col + 1) * 0.25 - 0.008;
  // Flip V for CanvasTexture default flipY=true.
  const v1 = 1 - row * 0.25 - 0.008;
  const v0 = 1 - (row + 1) * 0.25 + 0.008;
  return [u0, v0, u1, v1];
}

function isInsideWithClearance(pts: Poly2D, px: number, pz: number, minDist: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i];
    const [xj, zj] = pts[j];
    const hit = (zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-9) + xi;
    if (hit) inside = !inside;
    const dx = xj - xi;
    const dz = zj - zi;
    const lenSq = dx * dx + dz * dz;
    const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((px - xi) * dx + (pz - zi) * dz) / lenSq)) : 0;
    const d = Math.hypot(px - (xi + t * dx), pz - (zi + t * dz));
    if (d < minDist) return false;
  }
  return inside;
}

// Builds separated PBR building meshes (glass, plaster, roofTile, zinc, signs, steam) per chunk.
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
    if (pts.length < 3 || Math.abs(signedArea(pts)) < 1.0) continue;

    const seed = chunk.cx * 997 + chunk.cz * 313 + i * 17.3;
    const h = Math.max(3.6, bld.h);
    const sign = signedArea(pts) >= 0 ? 1 : -1;
    const isBB = bld.district === 'bukit_bintang' || bld.style === 'bukit_bintang_mall';
    const isAlor = bld.district === 'jalan_alor' || bld.style === 'jalan_alor';
    const isHeritage = bld.district === 'heritage' || bld.style === 'shophouse' || bld.style === 'civic';
    const isKampung = bld.district === 'kampung_baru' || bld.style === 'kampung';
    const isGlass =
      bld.style === 'glass_tower' ||
      ((bld.district === 'klcc' ||
        bld.district === 'trx' ||
        (bld.district === 'city' && h > 30) ||
        (isBB && h >= 24 && hash01(seed + 5.7) > 0.35)) &&
        bld.style !== 'shophouse' &&
        bld.style !== 'kampung' &&
        !isAlor);

    const pal = chooseWallPalette(bld, seed);
    const podiumH = Math.min(h * 0.45, 4.4);
    // Diverse KL architectural glass tints: icy silver, emerald-teal, champagne-gold, smoked grey, azure, bronze.
    const glassTones = [0xd4e2ec, 0xc4dad4, 0xe2d8c6, 0xc6ccd4, 0xaecae0, 0xd4c8be];
    const gBase = hexToLinear(glassTones[Math.floor(hash01(seed + 1.1) * glassTones.length)]);
    const uShift = hash01(seed + 3.9);
    const upperBand = isAlor || isHeritage || isKampung ? BAND_SHOPHOUSE : BAND_COMMERCIAL;
    const floorH = 3.6;

    // Track longest street-facing facade for billboard/signboard placement.
    let bestEdgeLen = 0;
    let bestEdge: { a: [number, number]; b: [number, number]; nx: number; nz: number } | null = null;

    for (let e = 0; e < pts.length; e++) {
      const a = pts[e];
      const b = pts[(e + 1) % pts.length];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.12) continue;

      const nx = (dz / len) * sign;
      const nz = (-dx / len) * sign;
      // Subtle ambient wall-to-wall directional grounding shade.
      const faceShade = 0.88 + 0.12 * (nx * -0.45 + nz * -0.55);

      if (len > bestEdgeLen) {
        bestEdgeLen = len;
        bestEdge = { a, b, nx, nz };
      }

      if (isGlass) {
        // Ground-floor podium colonnade goes into plasterMat with real retail bays.
        const pCol = tint(pal.base, faceShade);
        const uLenP = len / 14.0;
        plaster.addQuad(
          a[0], -0.05, a[1], tint(pCol, 0.88), uShift, BAND_ARCADE[0],
          b[0], -0.05, b[1], tint(pCol, 0.88), uShift + uLenP, BAND_ARCADE[0],
          b[0], podiumH, b[1], pCol, uShift + uLenP, BAND_ARCADE[1],
          a[0], podiumH, a[1], pCol, uShift, BAND_ARCADE[1],
          nx, 0, nz,
        );
        // Reflective curtain-wall shaft uses RepeatWrapping in both U and V for razor-sharp mullions.
        const cBot = tint(gBase, 0.90 * faceShade);
        const cTop = tint(gBase, 1.08 * faceShade);
        const uLenG = Math.max(0.25, len / 22.0);
        const vBotG = podiumH / 28.0;
        const vTopG = h / 28.0;
        glass.addQuad(
          a[0], podiumH, a[1], cBot, uShift, vBotG,
          b[0], podiumH, b[1], cBot, uShift + uLenG, vBotG,
          b[0], h, b[1], cTop, uShift + uLenG, vTopG,
          a[0], h, a[1], cTop, uShift, vTopG,
          nx, 0, nz,
        );
        // Crisp concrete podium overhang cornice shelf grounding the glass shaft.
        if (len > 4.0) {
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
        const pCol = tint(pal.base, faceShade);
        // Ground-floor five-foot-way retail arcade band.
        plaster.addQuad(
          a[0], -0.05, a[1], tint(pCol, 0.88), uShift, BAND_ARCADE[0],
          b[0], -0.05, b[1], tint(pCol, 0.88), uShift + uLen, BAND_ARCADE[0],
          b[0], podiumH, b[1], pCol, uShift + uLen, BAND_ARCADE[1],
          a[0], podiumH, a[1], pCol, uShift, BAND_ARCADE[1],
          nx, 0, nz,
        );

        // Emit per-story bands (capped smoothly on rare taller stucco blocks) so windows never stretch.
        const upperH = h - podiumH;
        const floors = Math.max(1, Math.min(isLow ? 6 : 10, Math.round(upperH / floorH)));
        const stepH = upperH / floors;
        const wallBand = len < 3.0 ? BAND_CONCRETE : upperBand;
        for (let f = 0; f < floors; f++) {
          const y0 = podiumH + f * stepH;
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

        // Sloped corrugated metal shopfront awnings along Bukit Bintang and Jalan Alor streets.
        if (!isLow && (isBB || isAlor) && len >= 3.5 && e % 2 === 0) {
          const out = isAlor ? 1.85 : 1.35;
          const ay = Math.min(3.55, h * 0.65);
          zinc.addQuad(
            a[0], ay + 0.58, a[1], pal.awning, 0, 0,
            b[0], ay + 0.58, b[1], pal.awning, len * 0.45, 0,
            b[0] + nx * out, ay, b[1] + nz * out, tint(pal.awning, 0.78), len * 0.45, 0.55,
            a[0] + nx * out, ay, a[1] + nz * out, tint(pal.awning, 0.78), 0, 0.55,
            nx * 0.35, 0.94, nz * 0.35,
          );
        }
      }
    }

    // Roofs: pitched terracotta tiles (roofMat), Kampung Baru zinc (zincMat), or flat concrete with parapets + HVAC.
    if (isKampung && !isLow) {
      const ridgeH = 2.3 + hash01(seed + 3) * 1.4;
      zinc.addPitchedRoof(pts, h, ridgeH, pal.roof, tint(pal.roof, 0.82));
    } else if ((isAlor || isHeritage) && h <= 20 && !isLow) {
      const ridgeH = 2.1 + hash01(seed + 5) * 1.2;
      roof.addPitchedRoof(pts, h, ridgeH, pal.roof, tint(pal.roof, 0.84));
    } else {
      const roofCol = tint(pal.roof, 0.78);
      plaster.addFlatPolyBand(pts, h, roofCol, BAND_CONCRETE, 0.08);
      // 3D rooftop concrete parapet rim & HVAC mechanical boxes give crisp skyline silhouettes.
      if (!isLow && h >= 8) {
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

    // Refined Bukit Bintang framed architectural media panels on prominent facades.
    if (isBB && bestEdge && bestEdgeLen >= 8 && h >= 11 && hash01(seed + 13.7) > (isLow ? 0.58 : 0.34)) {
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
      // Crisp 2:1 backlit fascia sign capped proportionally so lettering never stretches.
      if (!isLow) {
        const signSpan = Math.min(4.8, bestEdgeLen * 0.7);
        const mx = (a[0] + b[0]) * 0.5;
        const mz = (a[1] + b[1]) * 0.5;
        const ex = (b[0] - a[0]) / bestEdgeLen;
        const ez = (b[1] - a[1]) / bestEdgeLen;
        const fx0 = mx - ex * signSpan * 0.5 + nx * 0.38;
        const fz0 = mz - ez * signSpan * 0.5 + nz * 0.38;
        const fx1 = mx + ex * signSpan * 0.5 + nx * 0.38;
        const fz1 = mz + ez * signSpan * 0.5 + nz * 0.38;
        const [u0, v0, u1, v1] = signAtlasUv(Math.floor(hash01(seed + 8.1) * 16));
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

    // Jalan Alor dense hawker signs with steel brackets, curb tables, and wok steam anchors.
    if (isAlor && bestEdge && bestEdgeLen >= 3.2) {
      const { a, b, nx, nz } = bestEdge;
      const mx = (a[0] + b[0]) * 0.5;
      const mz = (a[1] + b[1]) * 0.5;
      alorCenters.push({ x: mx + nx * 2.2, z: mz + nz * 2.2, h: Math.min(h, 11) });

      const fasciaW = Math.min(4.8, bestEdgeLen * 0.85);
      const ex = (b[0] - a[0]) / bestEdgeLen;
      const ez = (b[1] - a[1]) / bestEdgeLen;
      const fx0 = mx - ex * fasciaW * 0.5 + nx * 0.42;
      const fz0 = mz - ez * fasciaW * 0.5 + nz * 0.42;
      const fx1 = mx + ex * fasciaW * 0.5 + nx * 0.42;
      const fz1 = mz + ez * fasciaW * 0.5 + nz * 0.42;
      const [u0, v0, u1, v1] = signAtlasUv(Math.floor(hash01(seed + 19.3) * 16));
      neon.addQuad(
        fx0, 4.35, fz0, [1, 1, 1], u0, v0,
        fx1, 4.35, fz1, [1, 1, 1], u1, v0,
        fx1, 5.95, fz1, [1, 1, 1], u1, v1,
        fx0, 5.95, fz0, [1, 1, 1], u0, v1,
        nx, 0, nz,
        1,
      );

      // Paired opposing single-sided projecting sign quads bolted with dark steel mounting brackets.
      if (hash01(seed + 23.1) > 0.25) {
        const [su0, sv0, su1, sv1] = signAtlasUv(Math.floor(hash01(seed + 27.4) * 16));
        const px = mx + nx * 0.72;
        const pz = mz + nz * 0.72;
        const qx = mx + nx * 3.3;
        const qz = mz + nz * 3.3;
        const sy0 = 4.65;
        const sy1 = Math.min(h + 0.35, 6.05);
        const tx = -nz;
        const tz = nx;
        const halfThick = 0.06;

        // Oriented mounting bracket arms connecting the projecting lightbox cleanly to the facade wall.
        if (!isLow) {
          const steelCol = hexToLinear(0x282d34);
          const armW = 0.05;
          for (const by of [sy0 + 0.16, sy1 - 0.16]) {
            const ax0 = mx + tx * armW;
            const az0 = mz + tz * armW;
            const ax1 = mx - tx * armW;
            const az1 = mz - tz * armW;
            const bx0 = mx + nx * 0.76 + tx * armW;
            const bz0 = mz + nz * 0.76 + tz * armW;
            const bx1 = mx + nx * 0.76 - tx * armW;
            const bz1 = mz + nz * 0.76 - tz * armW;
            plaster.addQuad(ax0, by, az0, steelCol, 0, BAND_CONCRETE[0], bx0, by, bz0, steelCol, 0.3, BAND_CONCRETE[0], bx0, by + 0.08, bz0, steelCol, 0.3, BAND_CONCRETE[1], ax0, by + 0.08, az0, steelCol, 0, BAND_CONCRETE[1], tx, 0, tz);
            plaster.addQuad(bx1, by, bz1, steelCol, 0, BAND_CONCRETE[0], ax1, by, az1, steelCol, 0.3, BAND_CONCRETE[0], ax1, by + 0.08, az1, steelCol, 0.3, BAND_CONCRETE[1], bx1, by + 0.08, bz1, steelCol, 0, BAND_CONCRETE[1], -tx, 0, -tz);
          }
        }

        // Side +t face (reads left-to-right p -> q).
        neon.addQuad(
          px + tx * halfThick, sy0, pz + tz * halfThick, [1, 1, 1], su0, sv0,
          qx + tx * halfThick, sy0, qz + tz * halfThick, [1, 1, 1], su1, sv0,
          qx + tx * halfThick, sy1, qz + tz * halfThick, [1, 1, 1], su1, sv1,
          px + tx * halfThick, sy1, pz + tz * halfThick, [1, 1, 1], su0, sv1,
          tx, 0, tz,
          1,
        );
        // Side -t face (reads left-to-right q -> p, zero mirroring).
        neon.addQuad(
          qx - tx * halfThick, sy0, qz - tz * halfThick, [1, 1, 1], su0, sv0,
          px - tx * halfThick, sy0, pz - tz * halfThick, [1, 1, 1], su1, sv0,
          px - tx * halfThick, sy1, pz - tz * halfThick, [1, 1, 1], su1, sv1,
          qx - tx * halfThick, sy1, qz - tz * halfThick, [1, 1, 1], su0, sv1,
          -tx, 0, -tz,
          1,
        );
      }

      // Red plastic roadside hawker tables & stools outside Jalan Alor shophouses.
      if (!isLow && hash01(seed + 33.8) > 0.32) {
        const tx = mx + nx * 2.1;
        const tz = mz + nz * 2.1;
        const red = hexToLinear(0xd62828);
        const darkRed = hexToLinear(0x8e1919);
        plaster.addBoxUV(tx, 0.72, tz, 1.05, 0.1, 1.05, red, darkRed, darkRed);
        plaster.addBoxUV(tx, 0.35, tz, 0.14, 0.7, 0.14, darkRed, darkRed, darkRed);
        plaster.addBoxUV(tx + nx * 0.75, 0.25, tz + nz * 0.75, 0.34, 0.5, 0.34, red, darkRed, darkRed);
        plaster.addBoxUV(tx - nx * 0.75, 0.25, tz - nz * 0.75, 0.34, 0.5, 0.34, red, darkRed, darkRed);

        if (hash01(seed + 41.2) > 0.65) {
          steam.addQuad(
            tx - 1.1, 0.8, tz - 0.5, [1, 1, 1], 0, 0,
            tx + 1.1, 0.8, tz + 0.5, [1, 1, 1], 1, 0,
            tx + 1.1, 4.4, tz + 0.5, [1, 1, 1], 1, 1,
            tx - 1.1, 4.4, tz - 0.5, [1, 1, 1], 0, 1,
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

  const glassGeo = glass.toGeometry();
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

  const neonGeo = neon.toGeometry(true);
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
