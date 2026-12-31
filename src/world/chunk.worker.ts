/// <reference lib="webworker" />
import { ShapeUtils, Vector2 } from 'three';
import { CHUNK_SIZE, clamp } from '../core/shared.ts';
import type { BuildingFootprint, ChunkData, Poly2D, PropSpot, RoadSegment } from '../core/types.ts';
import { gunzipBytes } from './load.ts';
import { PARK_Y, RIVER_Y, SIDEWALK_Y } from './world.ts';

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

function polylineCumLengths(pts: [number, number, number][]): number[] {
  const cum: number[] = [0];
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    acc += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][2] - pts[i][2]);
    cum.push(acc);
  }
  return cum;
}

function samplePolylineAt(
  pts: [number, number, number][],
  cum: number[],
  s: number,
): { x: number; y: number; z: number; tx: number; tz: number } {
  const total = cum[cum.length - 1] || 0;
  const clamped = clamp(s, 0, total);
  let idx = 0;
  for (let i = 0; i < cum.length - 1; i++) {
    if (clamped <= cum[i + 1] || i === cum.length - 2) {
      idx = i;
      break;
    }
  }
  const segLen = cum[idx + 1] - cum[idx];
  const t = segLen > 1e-5 ? clamp((clamped - cum[idx]) / segLen, 0, 1) : 0;
  const p0 = pts[idx];
  const p1 = pts[idx + 1];
  const dx = p1[0] - p0[0];
  const dz = p1[2] - p0[2];
  const inv = segLen > 1e-5 ? 1 / segLen : 1;
  return {
    x: p0[0] + dx * t,
    y: p0[1] + (p1[1] - p0[1]) * t,
    z: p0[2] + dz * t,
    tx: segLen > 1e-5 ? dx * inv : 0,
    tz: segLen > 1e-5 ? dz * inv : 1,
  };
}

// Trims a polyline strictly to arc-length range [sStart, sEnd] so junction mouths stay clean.
function slicePolyline(
  pts: [number, number, number][],
  cum: number[],
  sStart: number,
  sEnd: number,
): [number, number, number][] {
  if (sEnd <= sStart + 0.05 || pts.length < 2) return [];
  const start = samplePolylineAt(pts, cum, sStart);
  const end = samplePolylineAt(pts, cum, sEnd);
  const out: [number, number, number][] = [[start.x, start.y, start.z]];
  for (let i = 1; i < pts.length - 1; i++) {
    if (cum[i] > sStart + 0.05 && cum[i] < sEnd - 0.05) {
      out.push(pts[i]);
    }
  }
  out.push([end.x, end.y, end.z]);
  return out;
}

function nearSignalProp(pt: [number, number, number], signals: PropSpot[]): boolean {
  for (let i = 0; i < signals.length; i++) {
    const s = signals[i];
    if (Math.hypot(pt[0] - s.x, pt[2] - s.z) <= 2.5) return true;
  }
  return false;
}

// Draws crisp 2.6 m zebra crosswalk bars and a solid 0.35 m stop bar behind a signalized setback.
function addZebraAndStopBar(
  roads: GeometryBuilder,
  seg: RoadSegment,
  cum: number[],
  totalLen: number,
  stopDist: number,
  atEndA: boolean,
  markY: number,
  whiteCol: RGB,
): void {
  const halfW = Math.max(1.5, seg.width * 0.5);
  const zebraHalfLen = 1.3;
  const zebraCenterS = atEndA ? stopDist + zebraHalfLen : totalLen - (stopDist + zebraHalfLen);
  const zSample = samplePolylineAt(seg.pts, cum, zebraCenterS);

  // Bukit Bintang Crossing renders its own aligned scramble box and diagonal crosswalks in ground.ts.
  if (Math.hypot(zSample.x + 6.0, zSample.z + 10.2) < 14.0) return;

  const tx = zSample.tx;
  const tz = zSample.tz;
  const lx = tz;
  const lz = -tx;
  const py = zSample.y + markY + 0.002;

  // Zebra crosswalk bars spanning symmetrically between left and right kerbs.
  const usableHalf = Math.max(0.6, halfW - 0.45);
  const pitch = 0.90;
  const barHalfW = 0.21;
  const count = Math.max(2, Math.floor((usableHalf * 2) / pitch));
  const totalSpan = (count - 1) * pitch;
  for (let i = 0; i < count; i++) {
    const off = -totalSpan * 0.5 + i * pitch;
    const cx = zSample.x + lx * off;
    const cz = zSample.z + lz * off;
    const x0 = cx - tx * zebraHalfLen;
    const z0 = cz - tz * zebraHalfLen;
    const x1 = cx + tx * zebraHalfLen;
    const z1 = cz + tz * zebraHalfLen;
    roads.addQuad(
      x0 + lx * barHalfW, py, z0 + lz * barHalfW, whiteCol, 0, 0,
      x0 - lx * barHalfW, py, z0 - lz * barHalfW, whiteCol, 1, 0,
      x1 - lx * barHalfW, py, z1 - lz * barHalfW, whiteCol, 1, 1,
      x1 + lx * barHalfW, py, z1 + lz * barHalfW, whiteCol, 0, 1,
      0, 1, 0,
    );
  }

  // Solid 0.35 m white stop bar across approaching lanes right behind the zebra.
  const stopBarS = atEndA ? stopDist + 3.05 : totalLen - (stopDist + 3.05);
  if (stopBarS <= 0.4 || stopBarS >= totalLen - 0.4) return;
  const isOneWay = seg.oneway || seg.lanesB <= 0;
  if (atEndA && isOneWay) return;

  const totalLanes = Math.max(1, isOneWay ? seg.lanesF : seg.lanesF + seg.lanesB);
  const laneW = (halfW * 2) / totalLanes;
  const dividerLeft = halfW - seg.lanesF * laneW;
  const spanMin = atEndA ? -halfW + 0.22 : isOneWay ? -halfW + 0.22 : dividerLeft + 0.10;
  const spanMax = atEndA ? dividerLeft - 0.10 : halfW - 0.22;
  if (spanMax - spanMin < 0.8) return;

  const sSample = samplePolylineAt(seg.pts, cum, stopBarS);
  const stx = sSample.tx;
  const stz = sSample.tz;
  const slx = stz;
  const slz = -stx;
  const barHalfT = 0.175;
  const spy = sSample.y + markY + 0.002;
  const bx0 = sSample.x - stx * barHalfT;
  const bz0 = sSample.z - stz * barHalfT;
  const bx1 = sSample.x + stx * barHalfT;
  const bz1 = sSample.z + stz * barHalfT;
  roads.addQuad(
    bx0 + slx * spanMax, spy, bz0 + slz * spanMax, whiteCol, 0, 0,
    bx0 + slx * spanMin, spy, bz0 + slz * spanMin, whiteCol, 1, 0,
    bx1 + slx * spanMin, spy, bz1 + slz * spanMin, whiteCol, 1, 1,
    bx1 + slx * spanMax, spy, bz1 + slz * spanMax, whiteCol, 0, 1,
    0, 1, 0,
  );
}

function buildRoad(roads: GeometryBuilder, seg: RoadSegment, signalProps: PropSpot[]): void {
  if (seg.elevated || seg.pts.length < 2) return;
  let maxY = 0;
  for (const p of seg.pts) {
    if (p[1] > maxY) maxY = p[1];
  }
  if (maxY > 0.25) return;

  const cum = polylineCumLengths(seg.pts);
  const totalLen = cum[cum.length - 1];
  if (totalLen < 0.2) return;

  const halfW = Math.max(1.5, seg.width * 0.5);
  const y = 0.015 + classPriority(seg.cls) * 0.003 + (seg.edgeId % 7) * 0.0003;
  // Neutral charcoal asphalt vertex colors with zero cool-blue tint.
  const asphaltBase = seg.cls === 'motorway' || seg.cls === 'trunk' ? 0x35373b : 0x3d3f44;
  const centerCol = hexToLinearRgb(asphaltBase);
  const edgeCol = tint(centerCol, 0.80);

  // Split strip across center so kerbside gutter shading sits symmetrically on both sides.
  addRoadStrip(roads, seg.pts, halfW, 0, y, centerCol, edgeCol);
  addRoadStrip(roads, seg.pts, 0, -halfW, y, edgeCol, centerCol);

  const whiteMark = hexToLinearRgb(0xe6e2d8);
  const yellowMark = hexToLinearRgb(0xd9a524);
  const markY = y + 0.012;
  const isMajor = seg.cls === 'primary' || seg.cls === 'trunk' || seg.cls === 'motorway';
  const isOneWay = seg.oneway || seg.lanesB <= 0;
  const totalLanes = Math.max(1, isOneWay ? seg.lanesF : seg.lanesF + seg.lanesB);

  const hasSignalA = seg.signalA ?? nearSignalProp(seg.pts[0], signalProps);
  const hasSignalB = seg.signalB ?? nearSignalProp(seg.pts[seg.pts.length - 1], signalProps);

  const defaultSetback = Math.max(2.0, halfW * 0.65);
  const rawSa = seg.sa ?? defaultSetback;
  const rawSb = seg.sb ?? defaultSetback;
  const maxStop = Math.max(3.0, totalLen * 0.35);
  const sigDefault = Math.max(3.5, halfW + 1.0);
  const stopA = clamp(seg.sa ?? sigDefault, 3.0, maxStop);
  const stopB = clamp(seg.sb ?? sigDefault, 3.0, maxStop);
  const bothFit = !hasSignalA || !hasSignalB || stopA + stopB + 5.6 <= totalLen;

  const drawZebraA =
    totalLen >= 7.0 && hasSignalA && stopA + 2.7 <= totalLen && (bothFit || stopA + 1.3 <= totalLen * 0.48);
  const drawZebraB =
    totalLen >= 7.0 && hasSignalB && stopB + 2.7 <= totalLen && (bothFit || !hasSignalA);

  if (drawZebraA) {
    addZebraAndStopBar(roads, seg, cum, totalLen, stopA, true, markY, whiteMark);
  }
  if (drawZebraB) {
    addZebraAndStopBar(roads, seg, cum, totalLen, stopB, false, markY, whiteMark);
  }

  // Terminate all lane paint strictly behind sa/sb setbacks and signal stop bars.
  const paintStart = drawZebraA ? stopA + 3.6 : Math.max(rawSa, 1.5);
  const paintEnd = totalLen - (drawZebraB ? stopB + 3.6 : Math.max(rawSb, 1.5));
  if (paintEnd <= paintStart + 1.2) return;

  const trimmedPts = slicePolyline(seg.pts, cum, paintStart, paintEnd);

  // Crisp 0.12 m yellow kerb lines on major arteries, thin 0.11 m muted white on secondary roads.
  if ((isMajor || seg.cls === 'secondary') && trimmedPts.length >= 2) {
    const edgeColMark = isMajor ? yellowMark : tint(whiteMark, 0.78);
    const lineW = isMajor ? 0.12 : 0.11;
    addRoadStrip(roads, trimmedPts, halfW - 0.15, halfW - (0.15 + lineW), markY, edgeColMark, edgeColMark);
    addRoadStrip(roads, trimmedPts, -halfW + (0.15 + lineW), -halfW + 0.15, markY, edgeColMark, edgeColMark);
  }

  // Thin 0.11 m off-white lane dashes and center dividers strictly within [paintStart, paintEnd].
  if (totalLanes >= 2) {
    const laneW = (halfW * 2) / totalLanes;
    const isTwoWayDividerIdx = isOneWay ? -1 : seg.lanesF;
    const dashLen = 2.8;
    const gapLen = 4.4;

    for (let l = 1; l < totalLanes; l++) {
      const offset = halfW - l * laneW;
      const isCenter = l === isTwoWayDividerIdx;
      const col = isCenter && isMajor ? yellowMark : whiteMark;
      const dashHalfW = isCenter ? 0.065 : 0.055;

      if (isCenter && isMajor && trimmedPts.length >= 2) {
        addRoadStrip(roads, trimmedPts, offset + dashHalfW, offset - dashHalfW, markY, col, col);
        continue;
      }

      for (let s = paintStart + 0.6; s + dashLen < paintEnd - 0.6; s += dashLen + gapLen) {
        const a = samplePolylineAt(seg.pts, cum, s);
        const b = samplePolylineAt(seg.pts, cum, s + dashLen);
        const lx0 = a.tz;
        const lz0 = -a.tx;
        const lx1 = b.tz;
        const lz1 = -b.tx;
        const sx = a.x + lx0 * offset;
        const sz = a.z + lz0 * offset;
        const ex = b.x + lx1 * offset;
        const ez = b.z + lz1 * offset;
        const py0 = a.y + markY;
        const py1 = b.y + markY;
        roads.addQuad(
          sx + lx0 * dashHalfW, py0, sz + lz0 * dashHalfW, col, 0, 0,
          sx - lx0 * dashHalfW, py0, sz - lz0 * dashHalfW, col, 1, 0,
          ex - lx1 * dashHalfW, py1, ez - lz1 * dashHalfW, col, 1, 1,
          ex + lx1 * dashHalfW, py1, ez + lz1 * dashHalfW, col, 0, 1,
          0, 1, 0,
        );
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

  const topCol = hexToLinearRgb(0xc2bcb0);
  const kerbTop = hexToLinearRgb(0x9b958a);
  const kerbBot = hexToLinearRgb(0x55524b);
  const areaSign = signedArea2D(pts) >= 0 ? 1 : -1;

  // Raise continuous sidewalks cleanly to +0.14 m with crisp bevelled kerbs dropping to -0.02 m.
  addFlatPolygon(base, pts, SIDEWALK_Y, topCol, 0.2);

  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.08) continue;
    const nx = (dz / len) * areaSign;
    const nz = (-dx / len) * areaSign;
    // Slight upward-tilted chamfer normal catches tropical sunlight along the 0.14 m kerb lip.
    const bx = nx * 0.94;
    const by = 0.34;
    const bz = nz * 0.94;

    base.addQuad(
      a[0], -0.02, a[1], kerbBot, 0, 0,
      b[0], -0.02, b[1], kerbBot, len * 0.3, 0,
      b[0], SIDEWALK_Y, b[1], kerbTop, len * 0.3, 0.16,
      a[0], SIDEWALK_Y, a[1], kerbTop, 0, 0.16,
      bx, by, bz,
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

  addFlatPolygon(water, pts, RIVER_Y, hexToLinearRgb(0x3a6a68), 0.05);

  const wallBot = hexToLinearRgb(0x282f2c);
  const wallTop = hexToLinearRgb(0x76736b);
  const areaSign = signedArea2D(pts) >= 0 ? 1 : -1;

  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.08) continue;
    // Inward-facing concrete embankment walls meet the raised +0.14 m riverbank sidewalk cleanly.
    const nx = (-dz / len) * areaSign;
    const nz = (dx / len) * areaSign;
    base.addQuad(
      a[0], -1.28, a[1], wallBot, 0, 0,
      b[0], -1.28, b[1], wallBot, len * 0.15, 0,
      b[0], SIDEWALK_Y, b[1], wallTop, len * 0.15, 1.42,
      a[0], SIDEWALK_Y, a[1], wallTop, 0, 1.42,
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
      addFlatPolygon(base, park.pts, PARK_Y, parkCol, 0.06);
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

    const signalProps = chunk.props.filter((p) => p.kind === 'signal');
    for (const seg of chunk.roads) {
      buildRoad(roads, seg, signalProps);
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
