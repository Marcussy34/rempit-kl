/// <reference lib="webworker" />
import { ShapeUtils, Vector2 } from 'three';
import { CHUNK_SIZE } from '../core/shared.ts';
import type { BuildingFootprint, ChunkData, Poly2D, RoadSegment } from '../core/types.ts';
import { gunzipBytes } from './load.ts';

export interface MeshBuffers {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

export interface ChunkBuildRequest {
  type: 'build';
  key: string;
  gzBytes: Uint8Array;
  includeShells: boolean;
}

export interface ChunkBuildResult {
  type: 'built';
  key: string;
  chunk: ChunkData;
  roads: MeshBuffers | null;
  base: MeshBuffers | null;
  water: MeshBuffers | null;
}

export interface ChunkBuildError {
  type: 'error';
  key: string;
  error: string;
}

type RGB = [number, number, number];

class GeometryBuilder {
  private readonly pos: number[] = [];
  private readonly norm: number[] = [];
  private readonly col: number[] = [];
  private readonly uv: number[] = [];
  private readonly idx: number[] = [];

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  addVertex(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    r: number,
    g: number,
    b: number,
    u: number,
    v: number,
  ): number {
    const id = this.vertexCount;
    this.pos.push(x, y, z);
    this.norm.push(nx, ny, nz);
    this.col.push(r, g, b);
    this.uv.push(u, v);
    return id;
  }

  addTri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  addQuad(
    x0: number, y0: number, z0: number, c0: RGB, u0: number, v0: number,
    x1: number, y1: number, z1: number, c1: RGB, u1: number, v1: number,
    x2: number, y2: number, z2: number, c2: RGB, u2: number, v2: number,
    x3: number, y3: number, z3: number, c3: RGB, u3: number, v3: number,
    nx: number, ny: number, nz: number,
  ): void {
    // Enforce triangle winding matches the supplied outward normal so backface culling never inverts shells.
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

    const base = this.vertexCount;
    this.addVertex(x0, y0, z0, nx, ny, nz, c0[0], c0[1], c0[2], u0, v0);
    this.addVertex(x1, y1, z1, nx, ny, nz, c1[0], c1[1], c1[2], u1, v1);
    this.addVertex(x2, y2, z2, nx, ny, nz, c2[0], c2[1], c2[2], u2, v2);
    this.addVertex(x3, y3, z3, nx, ny, nz, c3[0], c3[1], c3[2], u3, v3);
    if (flip) {
      this.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    } else {
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  build(): MeshBuffers | null {
    if (this.idx.length === 0) return null;
    return {
      positions: new Float32Array(this.pos),
      normals: new Float32Array(this.norm),
      colors: new Float32Array(this.col),
      uvs: new Float32Array(this.uv),
      indices: new Uint32Array(this.idx),
    };
  }
}

function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function hexToLinearRgb(hex: number): RGB {
  // Convert sRGB hex into approximate linear space for vertex color parity with PBR lighting.
  const sr = ((hex >> 16) & 255) / 255;
  const sg = ((hex >> 8) & 255) / 255;
  const sb = (hex & 255) / 255;
  return [sr * sr, sg * sg, sb * sb];
}

function tint(c: RGB, k: number): RGB {
  return [c[0] * k, c[1] * k, c[2] * k];
}

function cleanPoly(raw: Poly2D): Poly2D {
  const out: Poly2D = [];
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i];
    const prev = out[out.length - 1];
    if (prev && Math.hypot(p[0] - prev[0], p[1] - prev[1]) < 0.05) continue;
    out.push([p[0], p[1]]);
  }
  if (out.length > 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.05) {
      out.pop();
    }
  }
  return out;
}

function signedArea2D(pts: Poly2D): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum * 0.5;
}

function pointInPoly2D(x: number, z: number, pts: Poly2D): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const zi = pts[i][1];
    const xj = pts[j][0];
    const zj = pts[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-12) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

// Triangulates a flat horizontal polygon and enforces upward +y winding.
function addFlatPolygon(
  builder: GeometryBuilder,
  rawPts: Poly2D,
  y: number,
  color: RGB,
  uvScale = 0.1,
): void {
  const pts = cleanPoly(rawPts);
  if (pts.length < 3 || Math.abs(signedArea2D(pts)) < 0.1) return;

  const contour = pts.map(([x, z]) => new Vector2(x, z));
  const tris = ShapeUtils.triangulateShape(contour, []);
  if (tris.length === 0) return;

  const baseIdx = builder.vertexCount;
  for (const [x, z] of pts) {
    builder.addVertex(x, y, z, 0, 1, 0, color[0], color[1], color[2], x * uvScale, z * uvScale);
  }

  for (const [ia, ib, ic] of tris) {
    const a = pts[ia];
    const b = pts[ib];
    const c = pts[ic];
    // In XZ with +y up, cross(b-a, c-a).y = (bz-az)*(cx-ax) - (bx-ax)*(cz-az).
    const ny = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
    if (ny >= 0) {
      builder.addTri(baseIdx + ia, baseIdx + ib, baseIdx + ic);
    } else {
      builder.addTri(baseIdx + ia, baseIdx + ic, baseIdx + ib);
    }
  }
}

function addRoadStrip(
  builder: GeometryBuilder,
  pts: [number, number, number][],
  halfOffsetStart: number,
  halfOffsetEnd: number,
  yOffset: number,
  colorCenter: RGB,
  colorEdge: RGB,
  uvScale = 0.12,
): void {
  let accS = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const dx = p1[0] - p0[0];
    const dz = p1[2] - p0[2];
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;

    // Left normal of (tx, tz) is (tz, -tx).
    const lx = dz / len;
    const lz = -dx / len;

    const x0l = p0[0] + lx * halfOffsetStart;
    const z0l = p0[2] + lz * halfOffsetStart;
    const x0r = p0[0] + lx * halfOffsetEnd;
    const z0r = p0[2] + lz * halfOffsetEnd;
    const x1l = p1[0] + lx * halfOffsetStart;
    const z1l = p1[2] + lz * halfOffsetStart;
    const x1r = p1[0] + lx * halfOffsetEnd;
    const z1r = p1[2] + lz * halfOffsetEnd;

    const y0 = p0[1] + yOffset;
    const y1 = p1[1] + yOffset;
    const v0 = accS * uvScale;
    const v1 = (accS + len) * uvScale;

    builder.addQuad(
      x0l, y0, z0l, colorEdge, 0, v0,
      x0r, y0, z0r, colorCenter, 1, v0,
      x1r, y1, z1r, colorCenter, 1, v1,
      x1l, y1, z1l, colorEdge, 0, v1,
      0, 1, 0,
    );
    accS += len;
  }
}

function classPriority(cls: string): number {
  switch (cls) {
    case 'motorway':
    case 'trunk':
      return 6;
    case 'primary':
    case 'motorway_link':
    case 'trunk_link':
      return 5;
    case 'secondary':
    case 'primary_link':
      return 4;
    case 'tertiary':
    case 'secondary_link':
      return 3;
    case 'residential':
    case 'tertiary_link':
      return 2;
    default:
      return 1;
  }
}

function buildRoad(roads: GeometryBuilder, seg: RoadSegment): void {
  if (seg.elevated) return;
  let maxY = 0;
  for (const p of seg.pts) {
    if (p[1] > maxY) maxY = p[1];
  }
  if (maxY > 0.25) return;

  const halfW = Math.max(1.5, seg.width * 0.5);
  const y = 0.018 + classPriority(seg.cls) * 0.004 + (seg.edgeId % 7) * 0.0003;
  const asphaltBase = seg.cls === 'motorway' || seg.cls === 'trunk' ? 0x2f3540 : 0x383e4a;
  const centerCol = hexToLinearRgb(asphaltBase);
  const edgeCol = tint(centerCol, 0.78);

  // Split strip across center so gutter darkening sits symmetrically on both kerbs.
  addRoadStrip(roads, seg.pts, halfW, 0, y, centerCol, edgeCol);
  addRoadStrip(roads, seg.pts, 0, -halfW, y, edgeCol, centerCol);

  const whiteMark = hexToLinearRgb(0xeae6db);
  const yellowMark = hexToLinearRgb(0xebb82c);
  const markY = y + 0.014;
  const isMajor = seg.cls === 'primary' || seg.cls === 'trunk' || seg.cls === 'motorway';
  const totalLanes = Math.max(1, seg.oneway ? seg.lanesF : seg.lanesF + seg.lanesB);

  // Edge lines on primary/trunk/secondary roads.
  if (isMajor || seg.cls === 'secondary') {
    const edgeColMark = isMajor ? yellowMark : tint(whiteMark, 0.8);
    addRoadStrip(roads, seg.pts, halfW - 0.14, halfW - 0.3, markY, edgeColMark, edgeColMark);
    addRoadStrip(roads, seg.pts, -halfW + 0.3, -halfW + 0.14, markY, edgeColMark, edgeColMark);
  }

  // Lane divider dashes along each segment (skip 1.8m near endpoints to keep junctions clean).
  if (totalLanes >= 2 && seg.pts.length >= 2) {
    const laneW = (halfW * 2) / totalLanes;
    const isTwoWayDividerIdx = seg.oneway ? -1 : seg.lanesF;
    for (let l = 1; l < totalLanes; l++) {
      const offset = halfW - l * laneW;
      const isCenter = l === isTwoWayDividerIdx;
      const col = isCenter && isMajor ? yellowMark : whiteMark;
      const dashW = isCenter ? 0.09 : 0.065;
      const dashLen = 3.0;
      const gapLen = 4.2;

      for (let i = 0; i < seg.pts.length - 1; i++) {
        const p0 = seg.pts[i];
        const p1 = seg.pts[i + 1];
        const dx = p1[0] - p0[0];
        const dz = p1[2] - p0[2];
        const len = Math.hypot(dx, dz);
        if (len < 6) continue;
        const tx = dx / len;
        const tz = dz / len;
        const lx = tz;
        const lz = -tx;

        if (isCenter && isMajor) {
          // Continuous center divider on major two-way KL roads.
          const a: [number, number, number] = [p0[0] + tx * 1.4, p0[1], p0[2] + tz * 1.4];
          const b: [number, number, number] = [p1[0] - tx * 1.4, p1[1], p1[2] - tz * 1.4];
          addRoadStrip(roads, [a, b], offset + dashW, offset - dashW, markY, col, col);
          continue;
        }

        for (let s = 2.0; s + dashLen < len - 2.0; s += dashLen + gapLen) {
          const sx = p0[0] + tx * s + lx * offset;
          const sz = p0[2] + tz * s + lz * offset;
          const ex = sx + tx * dashLen;
          const ez = sz + tz * dashLen;
          const py = p0[1] + markY;
          roads.addQuad(
            sx + lx * dashW, py, sz + lz * dashW, col, 0, 0,
            sx - lx * dashW, py, sz - lz * dashW, col, 1, 0,
            ex - lx * dashW, py, ez - lz * dashW, col, 1, 1,
            ex + lx * dashW, py, ez + lz * dashW, col, 0, 1,
            0, 1, 0,
          );
        }
      }
    }
  }
}

function buildingPalette(bld: BuildingFootprint, seed: number): { base: RGB; upper: RGB; roof: RGB } {
  const r = hash01(seed);
  let baseHex = 0x5c5b59;
  let upperHex = 0x86817a;
  let roofHex = 0x45474c;

  if (bld.style === 'glass_tower' || bld.district === 'klcc' || bld.district === 'trx') {
    const tones = [0x3c5870, 0x2d4860, 0x4b6478, 0x384d62];
    upperHex = tones[Math.floor(r * tones.length)];
    baseHex = 0x2f3b48;
    roofHex = 0x253240;
  } else if (bld.style === 'bukit_bintang_mall' || bld.district === 'bukit_bintang') {
    const tones = [0x8f735c, 0x6f5e59, 0x9c866d, 0x5a616d, 0x9c5c4b];
    upperHex = tones[Math.floor(r * tones.length)];
    baseHex = 0x443b37;
    roofHex = 0x3e4047;
  } else if (bld.style === 'shophouse' || bld.district === 'jalan_alor') {
    const tones = [0xc99c6d, 0xa85f4b, 0x4f8a82, 0xc7b68d, 0x7c8f6e, 0xbe7f58];
    upperHex = tones[Math.floor(r * tones.length)];
    baseHex = 0x574a40;
    roofHex = 0x6c4234;
  } else if (bld.style === 'kampung' || bld.district === 'kampung_baru') {
    const tones = [0x8c6f52, 0x7a9176, 0xa89271, 0x6c7d82];
    upperHex = tones[Math.floor(r * tones.length)];
    baseHex = 0x4f4338;
    roofHex = 0x5c4738;
  } else if (bld.style === 'civic' || bld.district === 'heritage') {
    const tones = [0xc8baa0, 0xb8a58c, 0xaa9c89];
    upperHex = tones[Math.floor(r * tones.length)];
    baseHex = 0x665e52;
    roofHex = 0x6e4e3f;
  } else {
    const tones = [0x8c877f, 0x767c84, 0x9c9284, 0x6e7378];
    upperHex = tones[Math.floor(r * tones.length)];
    baseHex = 0x4a4c50;
    roofHex = 0x41444a;
  }

  return {
    base: hexToLinearRgb(baseHex),
    upper: hexToLinearRgb(upperHex),
    roof: hexToLinearRgb(roofHex),
  };
}

function addBuildingShell(base: GeometryBuilder, bld: BuildingFootprint, seed: number): void {
  const pts = cleanPoly(bld.pts);
  if (pts.length < 3 || Math.abs(signedArea2D(pts)) < 1.0) return;

  const h = Math.max(3.2, bld.h);
  const podiumY = Math.min(h * 0.5, 4.2);
  const pal = buildingPalette(bld, seed);
  const areaSign = signedArea2D(pts) >= 0 ? 1 : -1;

  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.08) continue;

    // Outward normal consistent with signed area.
    const nx = (dz / len) * areaSign;
    const nz = (-dx / len) * areaSign;
    // Slight directional face contrast to mimic baked KL sky/sun occlusion.
    const faceShade = 0.8 + 0.2 * (nx * -0.5 + nz * -0.5);
    const groundAO = tint(pal.base, 0.46 * faceShade);
    const podiumTop = tint(pal.base, 0.82 * faceShade);
    const shaftBot = tint(pal.upper, 0.88 * faceShade);
    const shaftTop = tint(pal.upper, 1.05 * faceShade);

    // Podium / five-foot-way lower band with heavy contact AO at street level.
    base.addQuad(
      a[0], -0.05, a[1], groundAO, 0, 0,
      b[0], -0.05, b[1], groundAO, len * 0.25, 0,
      b[0], podiumY, b[1], podiumTop, len * 0.25, podiumY * 0.25,
      a[0], podiumY, a[1], podiumTop, 0, podiumY * 0.25,
      nx, 0, nz,
    );

    // Upper tower / facade shaft.
    base.addQuad(
      a[0], podiumY, a[1], shaftBot, 0, podiumY * 0.25,
      b[0], podiumY, b[1], shaftBot, len * 0.25, podiumY * 0.25,
      b[0], h, b[1], shaftTop, len * 0.25, h * 0.25,
      a[0], h, a[1], shaftTop, 0, h * 0.25,
      nx, 0, nz,
    );
  }

  addFlatPolygon(base, pts, h, pal.roof, 0.08);
}

function addSidewalk(base: GeometryBuilder, rawPts: Poly2D): void {
  const pts = cleanPoly(rawPts);
  if (pts.length < 3 || Math.abs(signedArea2D(pts)) < 0.2) return;

  const topCol = hexToLinearRgb(0xb4aea2);
  const kerbTop = hexToLinearRgb(0x8a847a);
  const kerbBot = hexToLinearRgb(0x524f49);
  const areaSign = signedArea2D(pts) >= 0 ? 1 : -1;

  // Sit sidewalks flush beneath road asphalt (0.018+) so footway ribbons never cut across junctions.
  addFlatPolygon(base, pts, 0.008, topCol, 0.2);

  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.08) continue;
    const nx = (dz / len) * areaSign;
    const nz = (-dx / len) * areaSign;

    base.addQuad(
      a[0], -0.06, a[1], kerbBot, 0, 0,
      b[0], -0.06, b[1], kerbBot, len * 0.3, 0,
      b[0], 0.008, b[1], kerbTop, len * 0.3, 0.07,
      a[0], 0.008, a[1], kerbTop, 0, 0.07,
      nx, 0, nz,
    );
  }
}

function addWaterEmbankmentAndSurface(
  base: GeometryBuilder,
  water: GeometryBuilder,
  rawPts: Poly2D,
): void {
  const pts = cleanPoly(rawPts);
  if (pts.length < 3 || Math.abs(signedArea2D(pts)) < 0.5) return;

  addFlatPolygon(water, pts, -1.2, hexToLinearRgb(0x3a6a68), 0.05);

  const wallBot = hexToLinearRgb(0x282f2c);
  const wallTop = hexToLinearRgb(0x6c6a63);
  const areaSign = signedArea2D(pts) >= 0 ? 1 : -1;

  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.08) continue;
    // Inward-facing concrete embankment walls around the recessed river basin.
    const nx = (-dz / len) * areaSign;
    const nz = (dx / len) * areaSign;
    base.addQuad(
      a[0], -1.28, a[1], wallBot, 0, 0,
      b[0], -1.28, b[1], wallBot, len * 0.15, 0,
      b[0], 0.02, b[1], wallTop, len * 0.15, 1.3,
      a[0], 0.02, a[1], wallTop, 0, 1.3,
      nx, 0, nz,
    );
  }
}

function addChunkGroundPad(base: GeometryBuilder, chunk: ChunkData): void {
  const x0 = chunk.cx * CHUNK_SIZE;
  const z0 = chunk.cz * CHUNK_SIZE;
  const padCol = hexToLinearRgb(0x464c58);
  const padY = -0.06;

  if (chunk.water.length === 0) {
    base.addQuad(
      x0, padY, z0, padCol, 0, 0,
      x0, padY, z0 + CHUNK_SIZE, padCol, 0, 1,
      x0 + CHUNK_SIZE, padY, z0 + CHUNK_SIZE, padCol, 1, 1,
      x0 + CHUNK_SIZE, padY, z0, padCol, 1, 0,
      0, 1, 0,
    );
    return;
  }

  // Keep coarse 15 m tiles away from water, and subdivide water-overlapping tiles to 3.75 m.
  const divs = 20;
  const subDivs = 4;
  const step = CHUNK_SIZE / divs;
  const subStep = step / subDivs;
  const waterEntries = chunk.water
    .map(cleanPoly)
    .filter((p) => p.length >= 3)
    .map((pts) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [x, z] of pts) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      return { pts, minX, maxX, minZ, maxZ };
    });

  for (let ix = 0; ix < divs; ix++) {
    for (let iz = 0; iz < divs; iz++) {
      const cx0 = x0 + ix * step;
      const cz0 = z0 + iz * step;
      const cx1 = cx0 + step;
      const cz1 = cz0 + step;

      let overlapsWater = false;
      for (const w of waterEntries) {
        if (cx1 >= w.minX && cx0 <= w.maxX && cz1 >= w.minZ && cz0 <= w.maxZ) {
          overlapsWater = true;
          break;
        }
      }

      if (!overlapsWater) {
        base.addQuad(
          cx0, padY, cz0, padCol, 0, 0,
          cx0, padY, cz1, padCol, 0, 0.1,
          cx1, padY, cz1, padCol, 0.1, 0.1,
          cx1, padY, cz0, padCol, 0.1, 0,
          0, 1, 0,
        );
        continue;
      }

      for (let sx = 0; sx < subDivs; sx++) {
        for (let sz = 0; sz < subDivs; sz++) {
          const tx0 = cx0 + sx * subStep;
          const tz0 = cz0 + sz * subStep;
          const midX = tx0 + subStep * 0.5;
          const midZ = tz0 + subStep * 0.5;
          let inWater = false;
          for (const w of waterEntries) {
            if (midX < w.minX || midX > w.maxX || midZ < w.minZ || midZ > w.maxZ) continue;
            if (pointInPoly2D(midX, midZ, w.pts)) {
              inWater = true;
              break;
            }
          }
          if (inWater) continue;

          base.addQuad(
            tx0, padY, tz0, padCol, 0, 0,
            tx0, padY, tz0 + subStep, padCol, 0, 0.025,
            tx0 + subStep, padY, tz0 + subStep, padCol, 0.025, 0.025,
            tx0 + subStep, padY, tz0, padCol, 0.025, 0,
            0, 1, 0,
          );
        }
      }
    }
  }
}

async function handleBuild(req: ChunkBuildRequest): Promise<void> {
  try {
    const raw = await gunzipBytes(req.gzBytes);
    const chunk = JSON.parse(new TextDecoder().decode(raw)) as ChunkData;

    const roads = new GeometryBuilder();
    const base = new GeometryBuilder();
    const water = new GeometryBuilder();

    addChunkGroundPad(base, chunk);

    const parkCol = hexToLinearRgb(0x315c34);
    for (const park of chunk.parks) {
      addFlatPolygon(base, park.pts, -0.02, parkCol, 0.06);
    }

    for (const poly of chunk.water) {
      addWaterEmbankmentAndSurface(base, water, poly);
    }

    for (const walk of chunk.sidewalks) {
      addSidewalk(base, walk);
    }

    if (req.includeShells) {
      for (let i = 0; i < chunk.buildings.length; i++) {
        addBuildingShell(base, chunk.buildings[i], chunk.cx * 997 + chunk.cz * 313 + i * 17.3);
      }
    }

    for (const seg of chunk.roads) {
      buildRoad(roads, seg);
    }

    const roadBuf = roads.build();
    const baseBuf = base.build();
    const waterBuf = water.build();

    const transfer: Transferable[] = [];
    for (const buf of [roadBuf, baseBuf, waterBuf]) {
      if (!buf) continue;
      transfer.push(
        buf.positions.buffer,
        buf.normals.buffer,
        buf.colors.buffer,
        buf.uvs.buffer,
        buf.indices.buffer,
      );
    }

    const msg: ChunkBuildResult = {
      type: 'built',
      key: req.key,
      chunk,
      roads: roadBuf,
      base: baseBuf,
      water: waterBuf,
    };
    self.postMessage(msg, transfer);
  } catch (err) {
    const msg: ChunkBuildError = {
      type: 'error',
      key: req.key,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(msg);
  }
}

self.addEventListener('message', (ev: MessageEvent<ChunkBuildRequest>) => {
  if (ev.data && ev.data.type === 'build') {
    void handleBuild(ev.data);
  }
});
