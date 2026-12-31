import { clamp } from '../core/shared.ts';
import type {
  BuildingFootprint,
  CityData,
  EdgeMatch,
  Poly2D,
  PushHit,
  RoadEdge,
  SignalColor,
  SignalGroup,
  SurfaceType,
  Vec3,
  WorldApi,
  ZebraCrossing,
} from '../core/types.ts';

export type { ZebraCrossing };

// Unified vertical elevation datum across roads, parks, raised sidewalks, and rivers.
export const ROAD_Y = 0;
export const PARK_Y = 0.10;
export const SIDEWALK_Y = 0.14;
export const RIVER_Y = -1.2;

const ROAD_GRID_CELL = 100;
const CROSSING_GRID_CELL = 100;
const CHUNK_BUCKET_CELL = 300;
const ELEVATED_MIN_Y = 0.2;
const LOW_RAMP_THRESHOLD = 1.2;
const ZEBRA_HALF_LEN = 1.3;

interface IndexedPoly {
  pts: Poly2D;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  areaSign: number;
}

interface IndexedBuilding extends IndexedPoly {
  h: number;
}

interface ChunkColliders {
  key: string;
  buildings: IndexedBuilding[];
  water: IndexedPoly[];
  parks: IndexedPoly[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface EdgeMeta {
  edge: RoadEdge;
  segLengths: number[];
  cumLengths: number[];
  totalLength: number;
  isElevated: boolean;
}

// Smooth height profile for the Bukit Nanas skyline hill under Menara KL.
// Exported for ground.ts and kl_tower.ts landmark placement (not drivable ground; streets stay y = 0).
export function bukitNanasHeight(
  x: number,
  z: number,
  cx: number,
  cz: number,
  radius: number,
  peakY: number,
): number {
  const dist = Math.hypot(x - cx, z - cz);
  if (dist >= radius) return 0;
  // Hold a flat summit plateau inside ~12% radius so Menara KL sits level on top.
  const t = 1 - dist / radius;
  const u = clamp(t / 0.88, 0, 1);
  return peakY * u * u * (3 - 2 * u);
}

function cellKey(cx: number, cz: number): string {
  return `${cx}_${cz}`;
}

function modPi(angle: number): number {
  const r = angle % Math.PI;
  return r < 0 ? r + Math.PI : r;
}

function axisAngleDiff(a: number, b: number): number {
  const d = Math.abs(modPi(a) - modPi(b));
  return Math.min(d, Math.PI - d);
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

function indexPoly(pts: Poly2D): IndexedPoly | null {
  if (pts.length < 3) return null;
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
  return {
    pts,
    minX,
    maxX,
    minZ,
    maxZ,
    areaSign: signedArea(pts) >= 0 ? 1 : -1,
  };
}

function pointInPoly(x: number, z: number, poly: IndexedPoly): boolean {
  if (x < poly.minX || x > poly.maxX || z < poly.minZ || z > poly.maxZ) return false;
  const pts = poly.pts;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const zi = pts[i][1];
    const xj = pts[j][0];
    const zj = pts[j][1];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

// Projects (x, z) onto a 2D segment and returns distance plus closest point and parametric t.
function closestPointOnSegment2D(
  x: number,
  z: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { dist: number; cx: number; cz: number; t: number; len: number } {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-10) {
    return { dist: Math.hypot(x - ax, z - az), cx: ax, cz: az, t: 0, len: 0 };
  }
  const t = clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1);
  const cx = ax + dx * t;
  const cz = az + dz * t;
  return { dist: Math.hypot(x - cx, z - cz), cx, cz, t, len: Math.sqrt(lenSq) };
}

function buildEdgeMeta(edge: RoadEdge): EdgeMeta {
  const segLengths: number[] = [];
  const cumLengths: number[] = [0];
  let total = 0;
  let maxY = 0;

  for (let i = 0; i < edge.pts.length - 1; i++) {
    const p0 = edge.pts[i];
    const p1 = edge.pts[i + 1];
    const len = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
    segLengths.push(len);
    total += len;
    cumLengths.push(total);
    if (p0[1] > maxY) maxY = p0[1];
    if (p1[1] > maxY) maxY = p1[1];
  }

  return {
    edge,
    segLengths,
    cumLengths,
    totalLength: total,
    isElevated: edge.elevated || maxY > ELEVATED_MIN_Y,
  };
}

// Builds the runtime KL world query engine for ground height, lanes, signals, and collisions.
export function createWorld(city: CityData): WorldApi {
  const bounds = city.bounds;
  const edgeGrid = new Map<string, EdgeMeta[]>();
  const elevatedGrid = new Map<string, EdgeMeta[]>();
  const edgeMetaCache = new WeakMap<RoadEdge, EdgeMeta>();
  const signalMap = new Map<number, SignalGroup>();
  const chunkMap = new Map<string, ChunkColliders>();
  const chunkBuckets = new Map<string, ChunkColliders[]>();
  const heroBuildings: IndexedBuilding[] = [];
  const crossings: ZebraCrossing[] = [];
  const crossingGrid = new Map<string, ZebraCrossing[]>();

  for (const sig of city.signals) {
    signalMap.set(sig.nodeId, sig);
  }

  // Index freestanding custom hero tower colliders once so pushOut handles them globally.
  if (city.heroColliders) {
    for (const hc of city.heroColliders) {
      const idx = indexPoly(hc.pts);
      if (!idx) continue;
      heroBuildings.push({ ...idx, h: hc.h });
    }
  }

  const insertGrid = (grid: Map<string, EdgeMeta[]>, meta: EdgeMeta, pad: number): void => {
    const pts = meta.edge.pts;
    if (pts.length < 2) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of pts) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[2] < minZ) minZ = p[2];
      if (p[2] > maxZ) maxZ = p[2];
    }
    const cMinX = Math.floor((minX - pad) / ROAD_GRID_CELL);
    const cMaxX = Math.floor((maxX + pad) / ROAD_GRID_CELL);
    const cMinZ = Math.floor((minZ - pad) / ROAD_GRID_CELL);
    const cMaxZ = Math.floor((maxZ + pad) / ROAD_GRID_CELL);

    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const k = cellKey(cx, cz);
        let list = grid.get(k);
        if (!list) {
          list = [];
          grid.set(k, list);
        }
        list.push(meta);
      }
    }
  };

  for (const edge of city.edges) {
    const meta = buildEdgeMeta(edge);
    edgeMetaCache.set(edge, meta);
    if (meta.edge.pts.length < 2) continue;
    const pad = edge.width * 0.5 + 2;
    insertGrid(edgeGrid, meta, pad);
    if (meta.isElevated) {
      insertGrid(elevatedGrid, meta, pad);
    }
  }

  // Precompute deterministic zebra crossings behind signalized intersection setbacks.
  const insertCrossing = (c: ZebraCrossing): void => {
    crossings.push(c);
    const mx = (c.x0 + c.x1) * 0.5;
    const mz = (c.z0 + c.z1) * 0.5;
    const k = cellKey(Math.floor(mx / CROSSING_GRID_CELL), Math.floor(mz / CROSSING_GRID_CELL));
    let list = crossingGrid.get(k);
    if (!list) {
      list = [];
      crossingGrid.set(k, list);
    }
    list.push(c);
  };

  for (const edge of city.edges) {
    const meta = edgeMetaCache.get(edge);
    if (!meta || meta.isElevated || meta.totalLength < 7.0) continue;
    const hasA = signalMap.has(edge.a);
    const hasB = signalMap.has(edge.b);
    if (!hasA && !hasB) continue;

    const len = meta.totalLength;
    const maxStop = Math.max(3.0, len * 0.35);
    const defaultSetback = Math.max(3.5, edge.width * 0.5 + 1.0);
    const stopA = clamp(edge.sa ?? defaultSetback, 3.0, maxStop);
    const stopB = clamp(edge.sb ?? defaultSetback, 3.0, maxStop);
    const bothFit = !hasA || !hasB || stopA + stopB + 5.6 <= len;

    const addArmCrossing = (nodeId: number, sCenter: number): void => {
      const sample = sampleEdgeAt(meta, sCenter);
      const halfW = Math.max(1.5, edge.width * 0.5);
      // Endpoints rest cleanly on the raised sidewalks flanking both kerbs.
      const span = halfW + 0.45;
      const lx = sample.tz;
      const lz = -sample.tx;
      const x0 = sample.x + lx * span;
      const z0 = sample.z + lz * span;
      const x1 = sample.x - lx * span;
      const z1 = sample.z - lz * span;
      insertCrossing({
        nodeId,
        x0,
        z0,
        x1,
        z1,
        axisHeading: Math.atan2(x1 - x0, z1 - z0),
        roadHeading: Math.atan2(sample.tx, sample.tz),
        width: edge.width,
      });
    };

    if (hasA && stopA + ZEBRA_HALF_LEN + 1.4 <= len && (bothFit || stopA + ZEBRA_HALF_LEN <= len * 0.48)) {
      addArmCrossing(edge.a, stopA + ZEBRA_HALF_LEN);
    }
    if (hasB && stopB + ZEBRA_HALF_LEN + 1.4 <= len && (bothFit || !hasA)) {
      addArmCrossing(edge.b, len - (stopB + ZEBRA_HALF_LEN));
    }
  }

  function addToChunkBuckets(entry: ChunkColliders): void {
    const cMinX = Math.floor(entry.minX / CHUNK_BUCKET_CELL);
    const cMaxX = Math.floor(entry.maxX / CHUNK_BUCKET_CELL);
    const cMinZ = Math.floor(entry.minZ / CHUNK_BUCKET_CELL);
    const cMaxZ = Math.floor(entry.maxZ / CHUNK_BUCKET_CELL);
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const k = cellKey(cx, cz);
        let list = chunkBuckets.get(k);
        if (!list) {
          list = [];
          chunkBuckets.set(k, list);
        }
        list.push(entry);
      }
    }
  }

  function removeFromChunkBuckets(entry: ChunkColliders): void {
    const cMinX = Math.floor(entry.minX / CHUNK_BUCKET_CELL);
    const cMaxX = Math.floor(entry.maxX / CHUNK_BUCKET_CELL);
    const cMinZ = Math.floor(entry.minZ / CHUNK_BUCKET_CELL);
    const cMaxZ = Math.floor(entry.maxZ / CHUNK_BUCKET_CELL);
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const k = cellKey(cx, cz);
        const list = chunkBuckets.get(k);
        if (!list) continue;
        const idx = list.indexOf(entry);
        if (idx >= 0) list.splice(idx, 1);
        if (list.length === 0) chunkBuckets.delete(k);
      }
    }
  }

  function gatherChunksNear(x: number, z: number, radius: number): ChunkColliders[] {
    const cMinX = Math.floor((x - radius) / CHUNK_BUCKET_CELL);
    const cMaxX = Math.floor((x + radius) / CHUNK_BUCKET_CELL);
    const cMinZ = Math.floor((z - radius) / CHUNK_BUCKET_CELL);
    const cMaxZ = Math.floor((z + radius) / CHUNK_BUCKET_CELL);
    const seen = new Set<ChunkColliders>();
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const list = chunkBuckets.get(cellKey(cx, cz));
        if (!list) continue;
        for (const entry of list) seen.add(entry);
      }
    }
    return Array.from(seen);
  }

  function sampleEdgeAt(
    meta: EdgeMeta,
    s: number,
  ): { x: number; y: number; z: number; tx: number; tz: number } {
    const pts = meta.edge.pts;
    const clampedS = clamp(s, 0, meta.totalLength);
    let segIdx = 0;
    for (let i = 0; i < meta.segLengths.length; i++) {
      if (clampedS <= meta.cumLengths[i + 1] || i === meta.segLengths.length - 1) {
        segIdx = i;
        break;
      }
    }
    const segLen = meta.segLengths[segIdx];
    const t = segLen > 1e-6 ? clamp((clampedS - meta.cumLengths[segIdx]) / segLen, 0, 1) : 0;
    const p0 = pts[segIdx];
    const p1 = pts[segIdx + 1];
    const dx = p1[0] - p0[0];
    const dz = p1[2] - p0[2];
    const invLen = segLen > 1e-6 ? 1 / segLen : 1;
    return {
      x: p0[0] + dx * t,
      y: p0[1] + (p1[1] - p0[1]) * t,
      z: p0[2] + dz * t,
      tx: segLen > 1e-6 ? dx * invLen : 0,
      tz: segLen > 1e-6 ? dz * invLen : 1,
    };
  }

  function laneOffsetFor(edge: RoadEdge, lane: number, dir: 1 | -1): number {
    const isOneWay = edge.oneway || edge.lanesB <= 0;
    if (isOneWay) {
      const count = Math.max(1, edge.lanesF);
      const laneW = edge.width / count;
      const idx = clamp(Math.floor(lane), 0, count - 1);
      // Left kerb is +width/2 along left normal (tz, -tx); right kerb is -width/2.
      return edge.width * 0.5 - (idx + 0.5) * laneW;
    }

    const totalLanes = Math.max(2, edge.lanesF + edge.lanesB);
    const laneW = edge.width / totalLanes;
    if (dir === 1) {
      const idx = clamp(Math.floor(lane), 0, Math.max(0, edge.lanesF - 1));
      // Malaysia left-hand traffic: forward lanes occupy the left half (+leftNormal).
      return edge.width * 0.5 - (idx + 0.5) * laneW;
    }
    const idx = clamp(Math.floor(lane), 0, Math.max(0, edge.lanesB - 1));
    // Reverse traffic moves b->a; its left side is the right half (-leftNormal).
    return -edge.width * 0.5 + (idx + 0.5) * laneW;
  }

  function nearestEdge(x: number, z: number, maxDist = 40, y?: number): EdgeMatch | null {
    const cMinX = Math.floor((x - maxDist) / ROAD_GRID_CELL);
    const cMaxX = Math.floor((x + maxDist) / ROAD_GRID_CELL);
    const cMinZ = Math.floor((z - maxDist) / ROAD_GRID_CELL);
    const cMaxZ = Math.floor((z + maxDist) / ROAD_GRID_CELL);

    const visited = new Set<EdgeMeta>();
    let bestScore = Infinity;
    let best: EdgeMatch | null = null;

    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const list = edgeGrid.get(cellKey(cx, cz));
        if (!list) continue;
        for (const meta of list) {
          if (visited.has(meta)) continue;
          visited.add(meta);

          const pts = meta.edge.pts;
          for (let i = 0; i < pts.length - 1; i++) {
            const p0 = pts[i];
            const p1 = pts[i + 1];
            const res = closestPointOnSegment2D(x, z, p0[0], p0[2], p1[0], p1[2]);
            if (res.dist > maxDist) continue;

            const segY = p0[1] + (p1[1] - p0[1]) * res.t;
            const score = y === undefined ? res.dist : res.dist + Math.abs(segY - y) * 2.5;
            if (score >= bestScore) continue;

            const dx = p1[0] - p0[0];
            const dz = p1[2] - p0[2];
            const segLen = res.len > 1e-6 ? res.len : 1;
            const tx = res.len > 1e-6 ? dx / segLen : 0;
            const tz = res.len > 1e-6 ? dz / segLen : 1;

            // Left normal of forward tangent (tx, tz) is (tz, -tx).
            const signedLeft = (x - res.cx) * tz + (z - res.cz) * -tx;
            const isOneWay = meta.edge.oneway || meta.edge.lanesB <= 0;
            const laneW = meta.edge.width / Math.max(1, isOneWay ? meta.edge.lanesF : meta.edge.lanesF + meta.edge.lanesB);
            // Match lanePoint() divider so asymmetric two-way roads assign direction accurately.
            const dividerLeft = meta.edge.width * 0.5 - meta.edge.lanesF * laneW;
            const dir: 1 | -1 = isOneWay ? 1 : signedLeft >= dividerLeft ? 1 : -1;
            const rawLane = dir === 1
              ? Math.floor((meta.edge.width * 0.5 - signedLeft) / laneW)
              : Math.floor((signedLeft + meta.edge.width * 0.5) / laneW);
            const maxLane = Math.max(0, (dir === 1 ? meta.edge.lanesF : meta.edge.lanesB) - 1);

            bestScore = score;
            best = {
              edge: meta.edge,
              s: meta.cumLengths[i] + res.t * meta.segLengths[i],
              dist: res.dist,
              lane: clamp(rawLane, 0, maxLane),
              dir,
              x: res.cx,
              y: segY,
              z: res.cz,
              tx,
              tz,
            };
          }
        }
      }
    }
    return best;
  }

  function groundY(x: number, z: number, curY?: number): number {
    // 1. Check elevated viaduct decks and ramps near (x, z).
    const cx = Math.floor(x / ROAD_GRID_CELL);
    const cz = Math.floor(z / ROAD_GRID_CELL);
    const visited = new Set<EdgeMeta>();
    let bestDeckY: number | null = null;
    let bestDiff = Infinity;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = elevatedGrid.get(cellKey(cx + dx, cz + dz));
        if (!list) continue;
        for (const meta of list) {
          if (visited.has(meta)) continue;
          visited.add(meta);

          const halfW = meta.edge.width * 0.5 + 1.0;
          const pts = meta.edge.pts;
          for (let i = 0; i < pts.length - 1; i++) {
            const p0 = pts[i];
            const p1 = pts[i + 1];
            const res = closestPointOnSegment2D(x, z, p0[0], p0[2], p1[0], p1[2]);
            if (res.dist > halfW) continue;

            const deckY = p0[1] + (p1[1] - p0[1]) * res.t;
            if (deckY <= 0.05) continue;

            const lowRamp = deckY <= LOW_RAMP_THRESHOLD;
            const matchesHeight = curY === undefined
              ? lowRamp
              : lowRamp
                ? curY >= -0.5 && curY <= deckY + 3.5
                : curY >= deckY - 1.4 && curY <= deckY + 3.5;

            if (!matchesHeight) continue;

            const diff = curY === undefined ? deckY : Math.abs(curY - deckY);
            if (diff < bestDiff) {
              bestDiff = diff;
              bestDeckY = deckY;
            }
          }
        }
      }
    }

    if (bestDeckY !== null) {
      return bestDeckY;
    }

    // 2. Check ground-level road corridors (asphalt sits at ROAD_Y = 0).
    const cellEdges = edgeGrid.get(cellKey(cx, cz));
    if (cellEdges) {
      for (let eIdx = 0; eIdx < cellEdges.length; eIdx++) {
        const meta = cellEdges[eIdx];
        const halfW = meta.edge.width * 0.5 + 0.15;
        const pts = meta.edge.pts;
        for (let i = 0; i < pts.length - 1; i++) {
          const p0 = pts[i];
          const p1 = pts[i + 1];
          const res = closestPointOnSegment2D(x, z, p0[0], p0[2], p1[0], p1[2]);
          if (res.dist > halfW) continue;
          const segY = p0[1] + (p1[1] - p0[1]) * res.t;
          if (segY <= 0.25) return ROAD_Y;
        }
      }
    }

    // 3. Check recessed Klang/Gombak river polygons.
    const nearbyChunks = gatherChunksNear(x, z, 2);
    for (const chunk of nearbyChunks) {
      for (const poly of chunk.water) {
        if (pointInPoly(x, z, poly)) return RIVER_Y;
      }
    }

    // 4. Check registered parks (+0.10 m turf datum).
    for (const chunk of nearbyChunks) {
      for (const poly of chunk.parks) {
        if (pointInPoly(x, z, poly)) return PARK_Y;
      }
    }

    // 5. Default urban ground outside roads, water, and parks is raised sidewalk (+0.14 m).
    return SIDEWALK_Y;
  }

  function surface(x: number, z: number, y = 0): SurfaceType {
    const match = nearestEdge(x, z, 28, y);
    if (
      match &&
      match.dist <= match.edge.width * 0.5 + 0.15 &&
      Math.abs(match.y - y) <= 2.5
    ) {
      return 'road';
    }

    // Elevated riders passing over rivers remain on asphalt/bridge, not in water.
    if (y < 1.5) {
      const nearby = gatherChunksNear(x, z, 2);
      for (const chunk of nearby) {
        for (const poly of chunk.water) {
          if (pointInPoly(x, z, poly)) return 'water';
        }
      }
    }

    const nearby = gatherChunksNear(x, z, 2);
    for (const chunk of nearby) {
      for (const poly of chunk.parks) {
        if (pointInPoly(x, z, poly)) return 'grass';
      }
    }

    return 'sidewalk';
  }

  function pushOut(x: number, z: number, y: number, r: number, out: PushHit): boolean {
    let hit = false;
    let bestDepth = 0;
    let bestNx = 0;
    let bestNz = 0;
    let bestKind: PushHit['kind'] = 'building';

    let px = x;
    let pz = z;

    const testBuilding = (bld: IndexedBuilding): void => {
      if (y > bld.h + 0.5) return;
      if (
        px < bld.minX - r ||
        px > bld.maxX + r ||
        pz < bld.minZ - r ||
        pz > bld.maxZ + r
      ) {
        return;
      }

      const pts = bld.pts;
      let minDist = Infinity;
      let closestX = px;
      let closestZ = pz;
      let segDx = 1;
      let segDz = 0;

      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        const res = closestPointOnSegment2D(px, pz, a[0], a[1], b[0], b[1]);
        if (res.dist < minDist) {
          minDist = res.dist;
          closestX = res.cx;
          closestZ = res.cz;
          segDx = b[0] - a[0];
          segDz = b[1] - a[1];
        }
      }

      const inside = pointInPoly(px, pz, bld);
      if (!inside && minDist >= r) return;

      let nx: number;
      let nz: number;
      if (minDist > 1e-6) {
        const sign = inside ? -1 : 1;
        nx = ((px - closestX) / minDist) * sign;
        nz = ((pz - closestZ) / minDist) * sign;
      } else {
        // Degenerate center-on-edge case: derive outward normal from polygon winding.
        const len = Math.hypot(segDx, segDz) || 1;
        nx = (segDz / len) * bld.areaSign;
        nz = (-segDx / len) * bld.areaSign;
      }

      const nLen = Math.hypot(nx, nz) || 1;
      nx /= nLen;
      nz /= nLen;

      const depth = inside ? minDist + r : r - minDist;
      px += nx * depth;
      pz += nz * depth;
      hit = true;
      if (depth >= bestDepth) {
        bestDepth = depth;
        bestNx = nx;
        bestNz = nz;
        bestKind = 'building';
      }
    };

    for (const bld of heroBuildings) {
      testBuilding(bld);
    }

    const nearby = gatherChunksNear(x, z, r + 4);
    for (const chunk of nearby) {
      for (const bld of chunk.buildings) {
        testBuilding(bld);
      }
    }

    // Clamp cleanly inside world bounds on top of any building push-out.
    if (px < bounds.minX + r) {
      const d = bounds.minX + r - px;
      px = bounds.minX + r;
      hit = true;
      if (d >= bestDepth) {
        bestDepth = d;
        bestNx = 1;
        bestNz = 0;
        bestKind = 'bounds';
      }
    } else if (px > bounds.maxX - r) {
      const d = px - (bounds.maxX - r);
      px = bounds.maxX - r;
      hit = true;
      if (d >= bestDepth) {
        bestDepth = d;
        bestNx = -1;
        bestNz = 0;
        bestKind = 'bounds';
      }
    }
    if (pz < bounds.minZ + r) {
      const d = bounds.minZ + r - pz;
      pz = bounds.minZ + r;
      hit = true;
      if (d >= bestDepth) {
        bestDepth = d;
        bestNx = 0;
        bestNz = 1;
        bestKind = 'bounds';
      }
    } else if (pz > bounds.maxZ - r) {
      const d = pz - (bounds.maxZ - r);
      pz = bounds.maxZ - r;
      hit = true;
      if (d >= bestDepth) {
        bestDepth = d;
        bestNx = 0;
        bestNz = -1;
        bestKind = 'bounds';
      }
    }

    if (!hit) return false;
    const netDx = px - x;
    const netDz = pz - z;
    const netMag = Math.hypot(netDx, netDz);
    if (netMag > 1e-8) {
      out.nx = netDx / netMag;
      out.nz = netDz / netMag;
      out.depth = netMag;
    } else {
      out.nx = bestNx;
      out.nz = bestNz;
      out.depth = bestDepth;
    }
    out.kind = bestKind;
    return true;
  }

  function lanePoint(edge: RoadEdge, s: number, lane: number, dir: 1 | -1, out: Vec3): void {
    let meta = edgeMetaCache.get(edge);
    if (!meta) {
      meta = buildEdgeMeta(edge);
      edgeMetaCache.set(edge, meta);
    }
    if (meta.edge.pts.length < 2) {
      out.x = 0;
      out.y = 0;
      out.z = 0;
      return;
    }
    const sample = sampleEdgeAt(meta, s);
    // Left normal of forward tangent (tx, tz) in right-handed XZ (+x east, +z south).
    const lx = sample.tz;
    const lz = -sample.tx;
    const offset = laneOffsetFor(edge, lane, dir);

    out.x = sample.x + lx * offset;
    out.y = sample.y;
    out.z = sample.z + lz * offset;
  }

  function signalState(nodeId: number, heading: number, time: number): SignalColor {
    const sig = signalMap.get(nodeId);
    if (!sig) return 'green';

    const cycle = Math.max(12, sig.cycle);
    const phaseLen = cycle * 0.5;
    const amber = Math.min(Math.max(1.5, sig.amber), Math.max(1.5, phaseLen * 0.25));
    const green = Math.min(Math.max(3, sig.green), Math.max(3, phaseLen - amber - 1.0));

    const axis0 = modPi(sig.axes[0] ?? 0);
    let axis1 = modPi(sig.axes[1] ?? axis0 + Math.PI * 0.5);
    // Guard against nearly collinear raw OSM axes so orthogonal directions stay exclusive.
    if (axisAngleDiff(axis0, axis1) < 0.35) {
      axis1 = modPi(axis0 + Math.PI * 0.5);
    }

    const phase = axisAngleDiff(heading, axis0) <= axisAngleDiff(heading, axis1) ? 0 : 1;
    const localT = (((time + sig.offset) % cycle) + cycle) % cycle;
    const phaseStart = phase === 0 ? 0 : phaseLen;
    const rel = localT - phaseStart;

    if (rel >= 0 && rel < green) return 'green';
    if (rel >= green && rel < green + amber) return 'amber';
    return 'red';
  }

  function registerChunkColliders(
    key: string,
    buildings: BuildingFootprint[],
    water: Poly2D[],
    parks: Poly2D[] = [],
  ): void {
    const existing = chunkMap.get(key);
    if (existing) {
      removeFromChunkBuckets(existing);
      chunkMap.delete(key);
    }

    const indexedBuildings: IndexedBuilding[] = [];
    const indexedWater: IndexedPoly[] = [];
    const indexedParks: IndexedPoly[] = [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    const expand = (p: IndexedPoly): void => {
      if (p.minX < minX) minX = p.minX;
      if (p.maxX > maxX) maxX = p.maxX;
      if (p.minZ < minZ) minZ = p.minZ;
      if (p.maxZ > maxZ) maxZ = p.maxZ;
    };

    for (const b of buildings) {
      const idx = indexPoly(b.pts);
      if (!idx) continue;
      indexedBuildings.push({ ...idx, h: b.h });
      expand(idx);
    }
    for (const w of water) {
      const idx = indexPoly(w);
      if (!idx) continue;
      indexedWater.push(idx);
      expand(idx);
    }
    for (const p of parks) {
      const idx = indexPoly(p);
      if (!idx) continue;
      indexedParks.push(idx);
      expand(idx);
    }

    if (minX === Infinity) return;

    const entry: ChunkColliders = {
      key,
      buildings: indexedBuildings,
      water: indexedWater,
      parks: indexedParks,
      minX,
      maxX,
      minZ,
      maxZ,
    };
    chunkMap.set(key, entry);
    addToChunkBuckets(entry);
  }

  function unregisterChunkColliders(key: string): void {
    const existing = chunkMap.get(key);
    if (!existing) return;
    removeFromChunkBuckets(existing);
    chunkMap.delete(key);
  }

  function crossingsNear(x: number, z: number, radius: number): ZebraCrossing[] {
    if (crossings.length === 0 || radius <= 0) return [];
    const cMinX = Math.floor((x - radius) / CROSSING_GRID_CELL);
    const cMaxX = Math.floor((x + radius) / CROSSING_GRID_CELL);
    const cMinZ = Math.floor((z - radius) / CROSSING_GRID_CELL);
    const cMaxZ = Math.floor((z + radius) / CROSSING_GRID_CELL);
    const r2 = radius * radius;
    const out: ZebraCrossing[] = [];
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const list = crossingGrid.get(cellKey(cx, cz));
        if (!list) continue;
        for (const c of list) {
          const dx = (c.x0 + c.x1) * 0.5 - x;
          const dz = (c.z0 + c.z1) * 0.5 - z;
          if (dx * dx + dz * dz <= r2) {
            out.push(c);
          }
        }
      }
    }
    return out;
  }

  return {
    city,
    bounds,
    crossings,
    groundY,
    surface,
    pushOut,
    nearestEdge,
    lanePoint,
    signalState,
    crossingsNear,
    registerChunkColliders,
    unregisterChunkColliders,
  };
}
