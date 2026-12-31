import * as THREE from 'three';
import type { QualityConfig } from '../core/types.ts';

export interface PbrScanSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

export interface AlphaScanSet {
  map: THREE.Texture;
  alphaMap: THREE.Texture;
}

export interface ScanTextures {
  asphalt: PbrScanSet;
  brickPave: PbrScanSet;
  pavers: PbrScanSet;
  concrete: PbrScanSet;
  plaster: PbrScanSet;
  brickWall: PbrScanSet;
  roofTile: PbrScanSet;
  zincRoof: PbrScanSet;
  bark: PbrScanSet;
  grass: PbrScanSet;
  leaves: AlphaScanSet;
  palm: AlphaScanSet;
  // Legacy compatibility handles for callers migrating incrementally to PbrScanSet.
  readonly asphaltRough: THREE.Texture;
  readonly pavement: THREE.Texture;
  readonly facadeGlass: THREE.Texture;
  readonly foliage: THREE.Texture;
  dispose(): void;
}

type FallbackKind =
  | 'asphalt'
  | 'brickPave'
  | 'pavers'
  | 'concrete'
  | 'plaster'
  | 'brickWall'
  | 'roofTile'
  | 'zincRoof'
  | 'bark'
  | 'grass'
  | 'leaves'
  | 'palm'
  | 'facadeGlass';

type MapRole = 'albedo' | 'normal' | 'roughness' | 'alpha';

const PBR_BASE_COLORS: Record<Exclude<FallbackKind, 'facadeGlass'>, string> = {
  asphalt: '#46494f',
  brickPave: '#9c6c58',
  pavers: '#c8c2b6',
  concrete: '#a8a49c',
  plaster: '#cdc6b8',
  brickWall: '#8f4f3c',
  roofTile: '#9a543f',
  zincRoof: '#7a8086',
  bark: '#5c4636',
  grass: '#4c6d32',
  leaves: '#4a7a30',
  palm: '#44792d',
};

function configureTexture(
  tex: THREE.Texture,
  role: MapRole,
  maxAniso: number,
  clampEdge = false,
): THREE.Texture {
  tex.wrapS = clampEdge ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clampEdge ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  tex.colorSpace = role === 'albedo' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Solid linear DataTexture safety net when running outside a DOM context.
function makeDataFallback(role: MapRole, clampEdge: boolean): THREE.DataTexture {
  const data =
    role === 'normal'
      ? new Uint8Array([128, 128, 255, 255])
      : role === 'roughness'
        ? new Uint8Array([210, 210, 210, 255])
        : role === 'alpha'
          ? new Uint8Array([255, 255, 255, 255])
          : new Uint8Array([140, 140, 140, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  return configureTexture(tex, role, 1, clampEdge) as THREE.DataTexture;
}

// Deterministic procedural CanvasTexture fallback when a WebP scan fails to load.
function makeFallbackTexture(
  kind: FallbackKind,
  role: MapRole,
  maxAniso: number,
  clampEdge = false,
): THREE.Texture {
  if (typeof document === 'undefined') {
    return makeDataFallback(role, clampEdge);
  }
  const size = kind === 'leaves' || kind === 'palm' ? 128 : 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    if (role === 'normal') {
      ctx.fillStyle = 'rgb(128,128,255)';
      ctx.fillRect(0, 0, size, size);
      if (kind === 'brickPave' || kind === 'pavers' || kind === 'brickWall') {
        ctx.strokeStyle = 'rgb(128,100,240)';
        ctx.lineWidth = 3;
        const rows = kind === 'pavers' ? 4 : 8;
        for (let r = 0; r < rows; r++) {
          const y = (r * size) / rows;
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(size, y);
          ctx.stroke();
        }
      }
    } else if (role === 'roughness') {
      const base = kind === 'zincRoof' ? 115 : kind === 'asphalt' ? 195 : 212;
      ctx.fillStyle = `rgb(${base},${base},${base})`;
      ctx.fillRect(0, 0, size, size);
      for (let i = 0; i < 400; i++) {
        const v = Math.max(80, Math.min(245, base + ((i * 29) % 44) - 22));
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect((i * 73) % size, (i * 139) % size, 4, 4);
      }
    } else if (role === 'alpha') {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#ffffff';
      if (kind === 'palm') {
        ctx.fillRect(size * 0.48, size * 0.08, size * 0.04, size * 0.86);
        for (let i = 0; i < 12; i++) {
          const y = size * (0.14 + i * 0.065);
          const span = size * (0.18 + Math.sin((i / 11) * Math.PI) * 0.24);
          ctx.beginPath();
          ctx.ellipse(size * 0.5 - span * 0.5, y, span * 0.5, 4, -0.35, 0, Math.PI * 2);
          ctx.ellipse(size * 0.5 + span * 0.5, y, span * 0.5, 4, 0.35, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // Airy bipinnate leaflet cluster fallback with open dappled sky gaps.
        for (let i = 0; i < 42; i++) {
          const ang = (i / 42) * Math.PI * 2;
          const r = size * (0.14 + ((i * 37) % 100) * 0.0028);
          ctx.beginPath();
          ctx.ellipse(
            size * 0.5 + Math.cos(ang) * r,
            size * 0.48 + Math.sin(ang) * r,
            7.5,
            3.5,
            ang,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      }
    } else if (kind === 'facadeGlass') {
      // Clean temporary curtain-wall texture until landmark/building material overhaul.
      ctx.fillStyle = '#2d4d68';
      ctx.fillRect(0, 0, size, size);
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const shade = 0.8 + (((r * 17 + c * 31) % 13) / 13) * 0.35;
          ctx.fillStyle = `rgb(${Math.round(58 * shade)},${Math.round(98 * shade)},${Math.round(134 * shade)})`;
          ctx.fillRect((c * size) / 8 + 2, (r * size) / 8 + 6, size / 8 - 4, size / 8 - 8);
        }
      }
      ctx.fillStyle = '#1b2b3a';
      for (let r = 0; r < 8; r++) {
        ctx.fillRect(0, (r * size) / 8, size, 6);
      }
      for (let c = 0; c < 8; c++) {
        ctx.fillRect((c * size) / 8, 0, 2, size);
      }
    } else {
      ctx.fillStyle = PBR_BASE_COLORS[kind];
      ctx.fillRect(0, 0, size, size);
      if (kind === 'brickPave' || kind === 'pavers' || kind === 'brickWall') {
        const rows = kind === 'pavers' ? 4 : 8;
        const cols = kind === 'pavers' ? 4 : 4;
        ctx.strokeStyle = 'rgba(40,34,30,0.45)';
        ctx.lineWidth = 2;
        for (let r = 0; r < rows; r++) {
          const y = (r * size) / rows;
          const off = r % 2 === 1 ? size / (cols * 2) : 0;
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(size, y);
          ctx.stroke();
          for (let c = 0; c < cols; c++) {
            const x = ((c * size) / cols + off) % size;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x, y + size / rows);
            ctx.stroke();
          }
        }
      } else {
        for (let i = 0; i < 600; i++) {
          ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(20,20,24,0.10)';
          ctx.fillRect((i * 73) % size, (i * 139) % size, 3, 3);
        }
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  return configureTexture(tex, role, maxAniso, clampEdge);
}

function loadOne(
  loader: THREE.TextureLoader,
  url: string,
  kind: FallbackKind,
  role: MapRole,
  maxAniso: number,
  clampEdge = false,
): Promise<THREE.Texture> {
  return new Promise((resolve) => {
    loader.load(
      url,
      (tex) => resolve(configureTexture(tex, role, maxAniso, clampEdge)),
      undefined,
      () => resolve(makeFallbackTexture(kind, role, maxAniso, clampEdge)),
    );
  });
}

async function loadPbrSet(
  loader: THREE.TextureLoader,
  dir: string,
  fileBase: string,
  kind: Exclude<FallbackKind, 'facadeGlass' | 'leaves' | 'palm'>,
  maxAniso: number,
): Promise<PbrScanSet> {
  const [map, normalMap, roughnessMap] = await Promise.all([
    loadOne(loader, `${dir}/${fileBase}.webp`, kind, 'albedo', maxAniso),
    loadOne(loader, `${dir}/${fileBase}.n.webp`, kind, 'normal', maxAniso),
    loadOne(loader, `${dir}/${fileBase}.r.webp`, kind, 'roughness', maxAniso),
  ]);
  return { map, normalMap, roughnessMap };
}

async function loadAlphaSet(
  loader: THREE.TextureLoader,
  dir: string,
  fileBase: string,
  kind: 'leaves' | 'palm',
  maxAniso: number,
  clampEdge: boolean,
): Promise<AlphaScanSet> {
  const [map, alphaMap] = await Promise.all([
    loadOne(loader, `${dir}/${fileBase}.webp`, kind, 'albedo', maxAniso, clampEdge),
    loadOne(loader, `${dir}/${fileBase}.a.webp`, kind, 'alpha', maxAniso, clampEdge),
  ]);
  return { map, alphaMap };
}

// Loads CC0 Poly Haven PBR WebP sets and botanical cutouts from /scan/{hi,lo}/.
export async function loadScans(quality: QualityConfig): Promise<ScanTextures> {
  const maxAniso = quality.tier === 'low' ? 2 : 8;
  const tierDir = quality.tier === 'low' ? '/scan/lo' : '/scan/hi';
  const loader = new THREE.TextureLoader();

  const [
    asphalt,
    brickPave,
    pavers,
    concrete,
    plaster,
    brickWall,
    roofTile,
    zincRoof,
    bark,
    grass,
    leaves,
    palm,
  ] = await Promise.all([
    loadPbrSet(loader, tierDir, 'asphalt', 'asphalt', maxAniso),
    loadPbrSet(loader, tierDir, 'brick_pave', 'brickPave', maxAniso),
    loadPbrSet(loader, tierDir, 'pavers', 'pavers', maxAniso),
    loadPbrSet(loader, tierDir, 'concrete', 'concrete', maxAniso),
    loadPbrSet(loader, tierDir, 'plaster', 'plaster', maxAniso),
    loadPbrSet(loader, tierDir, 'brick_wall', 'brickWall', maxAniso),
    loadPbrSet(loader, tierDir, 'roof_tile', 'roofTile', maxAniso),
    loadPbrSet(loader, tierDir, 'zinc_roof', 'zincRoof', maxAniso),
    loadPbrSet(loader, tierDir, 'bark', 'bark', maxAniso),
    loadPbrSet(loader, tierDir, 'grass', 'grass', maxAniso),
    loadAlphaSet(loader, tierDir, 'leaves', 'leaves', maxAniso, false),
    loadAlphaSet(loader, tierDir, 'palm', 'palm', maxAniso, true),
  ]);

  // Procedural curtain-wall glass map retained until building shader upgrades consume PBR glass directly.
  const facadeGlass = makeFallbackTexture('facadeGlass', 'albedo', maxAniso);

  const owned: THREE.Texture[] = [
    asphalt.map, asphalt.normalMap, asphalt.roughnessMap,
    brickPave.map, brickPave.normalMap, brickPave.roughnessMap,
    pavers.map, pavers.normalMap, pavers.roughnessMap,
    concrete.map, concrete.normalMap, concrete.roughnessMap,
    plaster.map, plaster.normalMap, plaster.roughnessMap,
    brickWall.map, brickWall.normalMap, brickWall.roughnessMap,
    roofTile.map, roofTile.normalMap, roofTile.roughnessMap,
    zincRoof.map, zincRoof.normalMap, zincRoof.roughnessMap,
    bark.map, bark.normalMap, bark.roughnessMap,
    grass.map, grass.normalMap, grass.roughnessMap,
    leaves.map, leaves.alphaMap,
    palm.map, palm.alphaMap,
    facadeGlass,
  ];

  return {
    asphalt,
    brickPave,
    pavers,
    concrete,
    plaster,
    brickWall,
    roofTile,
    zincRoof,
    bark,
    grass,
    leaves,
    palm,
    asphaltRough: asphalt.roughnessMap,
    pavement: brickPave.map,
    facadeGlass,
    foliage: leaves.map,
    dispose() {
      for (const tex of owned) tex.dispose();
    },
  };
}
