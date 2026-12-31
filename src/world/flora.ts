import * as THREE from 'three';
import { G } from '../core/shared.ts';
import type { ChunkData, LandmarkAnchor, Poly2D, QualityConfig, WorldApi } from '../core/types.ts';
import type { ScanTextures } from './scans.ts';
import { bukitNanasHeight } from './world.ts';

export interface FloraSystem {
  addChunk(chunk: ChunkData): void;
  removeChunk(key: string): void;
  update(dt: number, playerX?: number, playerZ?: number): void;
  dispose(): void;
}

interface TreePlacement {
  x: number;
  y: number;
  z: number;
  rot: number;
  scale: number;
  tint: number;
  onHill: boolean;
}

interface BoughSpec {
  ang: number;
  reach: number;
  topY: number;
  elbowR: number;
  elbowY: number;
}

// Five wide arching primary boughs giving mature KL Samanea saman boulevard proportions.
const RAIN_BOUGHS: readonly BoughSpec[] = [
  { ang: 0.18, reach: 5.5, topY: 8.1, elbowR: 2.2, elbowY: 6.05 },
  { ang: 1.44, reach: 6.3, topY: 8.5, elbowR: 2.4, elbowY: 6.25 },
  { ang: 2.68, reach: 4.7, topY: 7.5, elbowR: 2.0, elbowY: 5.85 },
  { ang: 3.94, reach: 6.1, topY: 8.3, elbowR: 2.35, elbowY: 6.15 },
  { ang: 5.20, reach: 5.1, topY: 7.8, elbowR: 2.15, elbowY: 5.95 },
];

function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function polyBounds(pts: Poly2D): { minX: number; maxX: number; minZ: number; maxZ: number } {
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
  return { minX, maxX, minZ, maxZ };
}

function pointInPoly(x: number, z: number, pts: Poly2D): boolean {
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

// Minimum 2D distance from a point to the boundary edges of a polygon.
function distToPolyEdges(x: number, z: number, pts: Poly2D): number {
  let bestSq = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const l2 = dx * dx + dz * dz;
    let cx = a[0];
    let cz = a[1];
    if (l2 > 1e-6) {
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
      cx = a[0] + dx * t;
      cz = a[1] + dz * t;
    }
    const dSq = (x - cx) * (x - cx) + (z - cz) * (z - cz);
    if (dSq < bestSq) bestSq = dSq;
  }
  return Math.sqrt(bestSq);
}

function mergeGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let vertTotal = 0;
  let idxTotal = 0;
  for (const g of geos) {
    vertTotal += g.attributes.position.count;
    idxTotal += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(vertTotal * 3);
  const norm = new Float32Array(vertTotal * 3);
  const uv = new Float32Array(vertTotal * 2);
  const col = new Float32Array(vertTotal * 3);
  const idx = new Uint32Array(idxTotal);

  let vOff = 0;
  let iOff = 0;
  for (const g of geos) {
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    const u = g.attributes.uv as THREE.BufferAttribute | undefined;
    const c = g.attributes.color as THREE.BufferAttribute | undefined;
    pos.set(p.array as Float32Array, vOff * 3);
    norm.set(n.array as Float32Array, vOff * 3);
    if (u) {
      uv.set(u.array as Float32Array, vOff * 2);
    }
    if (c) {
      col.set(c.array as Float32Array, vOff * 3);
    } else {
      col.fill(1, vOff * 3, (vOff + p.count) * 3);
    }
    if (g.index) {
      const ia = g.index.array;
      for (let k = 0; k < ia.length; k++) idx[iOff + k] = ia[k] + vOff;
      iOff += ia.length;
    } else {
      for (let k = 0; k < p.count; k++) idx[iOff + k] = vOff + k;
      iOff += p.count;
    }
    vOff += p.count;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  merged.setAttribute('color', new THREE.BufferAttribute(col, 3));
  merged.setIndex(new THREE.BufferAttribute(idx, 1));
  merged.computeBoundingSphere();
  return merged;
}

function paintVertexColor(
  geo: THREE.BufferGeometry,
  topHex: number,
  botHex: number,
  minY: number,
  maxY: number,
): THREE.BufferGeometry {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const cols = new Float32Array(pos.count * 3);
  const cTop = new THREE.Color(topHex);
  const cBot = new THREE.Color(botHex);
  const tmp = new THREE.Color();
  const span = Math.max(0.1, maxY - minY);
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, Math.min(1, (pos.getY(i) - minY) / span));
    tmp.copy(cBot).lerp(cTop, t);
    cols[i * 3] = tmp.r;
    cols[i * 3 + 1] = tmp.g;
    cols[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return geo;
}

// Remaps box UVs onto a tight pale-grey patch of the bark scan so granite kerbs read as stone.
function remapUvPatch(
  geo: THREE.BufferGeometry,
  uMin: number,
  uMax: number,
  vMin: number,
  vMax: number,
): void {
  const uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
  if (!uv) return;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(
      i,
      uMin + uv.getX(i) * (uMax - uMin),
      vMin + uv.getY(i) * (vMax - vMin),
    );
  }
}

// Helper creating a tapered open-ended cylinder limb segment connecting two 3D points.
function makeLimbSegment(
  from: THREE.Vector3,
  to: THREE.Vector3,
  rBot: number,
  rTop: number,
  radialSegs: number,
  vRepeat: number,
): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = Math.max(0.1, dir.length());
  const geo = new THREE.CylinderGeometry(rTop, rBot, len, radialSegs, 1, true);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    uv.setY(i, uv.getY(i) * vRepeat);
  }
  const quat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.clone().normalize(),
  );
  geo.applyQuaternion(quat);
  const mid = new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5);
  geo.translate(mid.x, mid.y, mid.z);
  return geo;
}

// Builds a compact 1.8 x 1.8 m raised granite planter kerb and recessed dark soil/grate bed (14 tris/tree).
// The outer skirt drops to y = -0.65 m so kerb edges embed cleanly on Bukit Nanas slopes without floating.
function appendPlanterPit(parts: THREE.BufferGeometry[]): void {
  const outer = 1.8;
  const inner = 1.48;
  const topY = 0.06;
  const skirtBotY = -0.65;
  const kerbH = topY - skirtBotY;
  const kerbMidY = (topY + skirtBotY) * 0.5;

  const plinth = new THREE.BoxGeometry(outer, kerbH, outer);
  plinth.translate(0, kerbMidY, 0);
  remapUvPatch(plinth, 0.02, 0.14, 0.05, 0.35);
  paintVertexColor(plinth, 0xf2f0ea, 0xc7c3ba, -0.05, topY);
  parts.push(plinth);

  // Dark recessed tree-pit grate bed sitting cleanly on top of the granite frame.
  const pitBed = new THREE.PlaneGeometry(inner, inner);
  pitBed.rotateX(-Math.PI * 0.5);
  pitBed.translate(0, topY + 0.008, 0);
  remapUvPatch(pitBed, 0.35, 0.45, 0.2, 0.3);
  paintVertexColor(pitBed, 0x26282b, 0x1d1f22, topY, topY + 0.02);
  parts.push(pitBed);
}

// Sculpted monumental KL rain tree (Samanea saman): integrated sidewalk planter pit, flared 3.6 m trunk,
// and 5 wide overarching boughs clearing >= 4.8 m above adjacent street lanes.
function buildRainTrunkGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  appendPlanterPit(parts);

  // Flared root buttress anchored deep below y = 0 so trunks sit firmly on sidewalks and hill slopes.
  const flare = makeLimbSegment(
    new THREE.Vector3(0, -0.6, 0),
    new THREE.Vector3(0.05, 0.96, -0.04),
    0.68,
    0.47,
    8,
    0.7,
  );
  paintVertexColor(flare, 0xc0b6a8, 0x766c5f, -0.2, 0.98);
  parts.push(flare);

  // Subtle organic twist rising to the primary 3.6 m crotch.
  const trunkMid = new THREE.Vector3(0.15, 2.3, 0.06);
  const trunkLower = makeLimbSegment(
    new THREE.Vector3(0.05, 0.88, -0.04),
    trunkMid,
    0.47,
    0.4,
    7,
    0.85,
  );
  paintVertexColor(trunkLower, 0xd8cfc4, 0xbab0a3, 0.85, 2.35);
  parts.push(trunkLower);

  const fork = new THREE.Vector3(0.05, 3.6, -0.04);
  const trunkUpper = makeLimbSegment(trunkMid, fork, 0.4, 0.35, 7, 0.78);
  paintVertexColor(trunkUpper, 0xe6ddd0, 0xd2c9be, 2.25, 3.65);
  parts.push(trunkUpper);

  // 5 wide arching boughs extending 4.7 to 6.3 m outward with steep initial climb for >= 4.8 m road clearance.
  for (let i = 0; i < RAIN_BOUGHS.length; i++) {
    const b = RAIN_BOUGHS[i];
    const start = new THREE.Vector3(
      fork.x + Math.cos(b.ang) * 0.08,
      3.42 + (i % 2) * 0.16,
      fork.z + Math.sin(b.ang) * 0.08,
    );
    const elbow = new THREE.Vector3(
      fork.x + Math.cos(b.ang + 0.11) * b.elbowR,
      b.elbowY,
      fork.z + Math.sin(b.ang + 0.11) * b.elbowR,
    );
    const tip = new THREE.Vector3(
      fork.x + Math.cos(b.ang - 0.06) * b.reach,
      b.topY,
      fork.z + Math.sin(b.ang - 0.06) * b.reach,
    );

    const innerArm = makeLimbSegment(start, elbow, 0.25, 0.18, 6, 0.9);
    paintVertexColor(innerArm, 0xded4c7, 0xb8ada0, 3.3, 6.2);
    parts.push(innerArm);

    const outerArm = makeLimbSegment(elbow, tip, 0.18, 0.085, 5, 0.95);
    paintVertexColor(outerArm, 0xd2c7b8, 0xaba092, 5.8, 8.6);
    parts.push(outerArm);

    // Secondary arching sub-bough supporting the broad umbrella perimeter.
    const sideAng = b.ang + (i % 2 === 0 ? 0.56 : -0.56);
    const subTip = new THREE.Vector3(
      elbow.x + Math.cos(sideAng) * 2.55,
      elbow.y + 1.85,
      elbow.z + Math.sin(sideAng) * 2.55,
    );
    const subArm = makeLimbSegment(elbow, subTip, 0.13, 0.055, 5, 0.72);
    paintVertexColor(subArm, 0xcac0b2, 0x9f9588, 5.8, 8.5);
    parts.push(subArm);
  }

  return mergeGeos(parts);
}

// Slightly cupped V-folded leaf-spray card (4 tris) anchored with stem at bottom (v = 0).
function buildLeafSprayCard(width: number, height: number, arch: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, height, 2, 1);
  // Shift pivot near stem bottom so card fans cleanly out of bough tips.
  geo.translate(0, height * 0.44, 0);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const nx = x / (width * 0.5);
    const ny = y / height;
    // Gentle umbrella cup prevents flat-plane silhouettes from reading as stiff cards.
    pos.setZ(i, -(nx * nx * 0.36 + ny * ny * 0.52) * arch);
    // Keep UVs inside [0.01, 0.99] so alpha edges never wrap across neighbors.
    uv.setXY(
      i,
      0.01 + uv.getX(i) * 0.98,
      0.01 + uv.getY(i) * 0.98,
    );
  }
  return geo;
}

// Broad umbrella crown (y = 5.4..13.8 m, radius 5.8 to 7.2 m) built from 26 cupped angled leaf-spray cards.
function buildRainCanopyGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const crownCenter = new THREE.Vector3(0, 7.8, 0);
  const cBot = new THREE.Color(0x3f5c2a);
  const cMid = new THREE.Color(0x6a923c);
  const cTop = new THREE.Color(0xa4cb60);
  const tmpCol = new THREE.Color();
  const vPos = new THREE.Vector3();
  const sNorm = new THREE.Vector3();

  // 6 clusters (1 central apex dome of 6 cards + 5 bough umbrella lobes of 4 cards each = 26 cards).
  const clusters: Array<{
    cx: number;
    cy: number;
    cz: number;
    cards: number;
    scale: number;
    yawOff: number;
    isApex: boolean;
  }> = [
    { cx: 0.0, cy: 9.25, cz: 0.0, cards: 6, scale: 1.32, yawOff: 0.14, isApex: true },
  ];
  for (let i = 0; i < RAIN_BOUGHS.length; i++) {
    const b = RAIN_BOUGHS[i];
    const lobeR = b.reach * 0.58;
    clusters.push({
      cx: Math.cos(b.ang) * lobeR,
      cy: b.topY - 1.18,
      cz: Math.sin(b.ang) * lobeR,
      cards: 4,
      scale: 1.08 + (b.reach - 4.7) * 0.075,
      yawOff: b.ang,
      isApex: false,
    });
  }

  for (let cIdx = 0; cIdx < clusters.length; cIdx++) {
    const cl = clusters[cIdx];
    for (let k = 0; k < cl.cards; k++) {
      const seed = cIdx * 37 + k * 19;
      const w = (4.15 + hash01(seed + 1) * 0.72) * cl.scale;
      const h = (3.75 + hash01(seed + 2) * 0.62) * cl.scale;
      const card = buildLeafSprayCard(w, h, 0.96);

      let yaw: number;
      let pitch: number;
      if (cl.isApex) {
        yaw = cl.yawOff + (k / cl.cards) * Math.PI * 2 + hash01(seed + 3) * 0.35;
        pitch = 0.36 + (k % 2) * 0.32;
      } else {
        // Fan 2 outer sweeping skirt cards (draping cleanly to y = 5.4 m) and 2 upper bridging cards.
        const fanOffsets = [-0.52, 0.52, -1.25, 1.25];
        yaw = cl.yawOff + fanOffsets[k % fanOffsets.length] + (hash01(seed + 3) - 0.5) * 0.24;
        pitch = k < 2 ? 1.08 + (k % 2) * 0.14 : 0.56 + (k % 2) * 0.22;
      }
      const roll = (hash01(seed + 4) - 0.5) * 0.34;
      card.rotateZ(roll);
      card.rotateX(pitch);
      card.rotateY(yaw);
      card.translate(
        cl.cx + (hash01(seed + 5) - 0.5) * 0.45,
        cl.cy + (hash01(seed + 6) - 0.5) * 0.35,
        cl.cz + (hash01(seed + 7) - 0.5) * 0.45,
      );

      const pos = card.attributes.position as THREE.BufferAttribute;
      const norm = card.attributes.normal as THREE.BufferAttribute;
      const col = new Float32Array(pos.count * 3);

      for (let v = 0; v < pos.count; v++) {
        vPos.fromBufferAttribute(pos, v);
        // Clamp crown envelope cleanly to y = 5.4..13.8 m and outer radius <= 7.2 m.
        if (vPos.y < 5.4) vPos.y = 5.4;
        if (vPos.y > 13.8) vPos.y = 13.8;
        const horizR = Math.hypot(vPos.x, vPos.z);
        if (horizR > 7.2) {
          const kScale = 7.2 / horizR;
          vPos.x *= kScale;
          vPos.z *= kScale;
        }
        pos.setXYZ(v, vPos.x, vPos.y, vPos.z);

        // Spherical bent normals give soft sunlit canopy wrapping across crossed leaf cards.
        sNorm.subVectors(vPos, crownCenter).normalize();
        sNorm.y = sNorm.y * 0.62 + 0.48;
        sNorm.normalize();
        norm.setXYZ(v, sNorm.x, sNorm.y, sNorm.z);

        const hT = Math.max(0, Math.min(1, (vPos.y - 5.4) / (13.8 - 5.4)));
        const rT = Math.max(0, Math.min(1, Math.hypot(vPos.x, vPos.z) / 7.2));
        if (hT < 0.5) {
          tmpCol.copy(cBot).lerp(cMid, hT * 2);
        } else {
          tmpCol.copy(cMid).lerp(cTop, (hT - 0.5) * 2);
        }
        // Subtle inner-crown ambient occlusion keeps the underside rich and dimensional.
        const ao = 0.78 + rT * 0.14 + hT * 0.16;
        tmpCol.multiplyScalar(Math.min(1.08, ao));
        col[v * 3] = tmpCol.r;
        col[v * 3 + 1] = tmpCol.g;
        col[v * 3 + 2] = tmpCol.b;
      }
      card.setAttribute('color', new THREE.BufferAttribute(col, 3));
      parts.push(card);
    }
  }

  return mergeGeos(parts);
}

// Gracefully curved segmented ring-bark trunk for KL boulevard royal palms.
function buildPalmTrunkGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const segs = 8;
  const hTotal = 9.4;
  let prev = new THREE.Vector3(0, -0.35, 0);
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const next = new THREE.Vector3(
      Math.sin(t * Math.PI * 0.62) * 0.68,
      t * hTotal,
      Math.sin(t * Math.PI * 0.35) * 0.14,
    );
    const rBot = 0.34 - ((i - 1) / segs) * 0.16 + (i === 1 ? 0.08 : 0);
    const rTop = 0.34 - t * 0.16;
    const seg = makeLimbSegment(prev, next, rBot, rTop, 7, 0.55);
    paintVertexColor(
      seg,
      i === segs ? 0x8ea07a : 0xd4cbc0,
      i === 1 ? 0x857a6d : 0xbcb3a6,
      prev.y,
      next.y,
    );
    parts.push(seg);
    prev = next;
  }
  return mergeGeos(parts);
}

// Arching feathered palm frond card with V-crease cross-section; stem at v = 0, tip at v = 1.
function buildPalmFrondCard(length: number, width: number, archDrop: number, startPitch: number): THREE.BufferGeometry {
  const segsX = 2;
  const segsY = 3;
  const geo = new THREE.PlaneGeometry(width, length, segsX, segsY);
  // Shift base (v = 0) to origin so frond radiates outward from the palm crownshaft.
  geo.translate(0, length * 0.5, 0);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const t = Math.max(0, Math.min(1, y / length));
    const nx = Math.abs(x) / Math.max(0.01, width * 0.5);
    // Natural outward sweep along +Z combined with parabolic downward arch and V-crease.
    const zOut = t * length * Math.cos(startPitch);
    const yUp = t * length * Math.sin(startPitch) - t * t * archDrop - nx * 0.16;
    pos.setXYZ(i, x, yUp, zOut);
    uv.setXY(
      i,
      0.01 + uv.getX(i) * 0.98,
      0.01 + uv.getY(i) * 0.98,
    );
  }
  geo.computeVertexNormals();
  return geo;
}

// 11 arching curved feathered palm fronds radiating across 3 natural tiers.
function buildPalmCrownGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const crownX = Math.sin(Math.PI * 0.62) * 0.68;
  const crownY = 9.35;
  const crownZ = Math.sin(Math.PI * 0.35) * 0.14;

  const tiers: Array<{
    count: number;
    pitch: number;
    drop: number;
    len: number;
    w: number;
    phase: number;
    bot: number;
    top: number;
  }> = [
    { count: 3, pitch: 0.92, drop: 1.55, len: 3.45, w: 1.48, phase: 0.2, bot: 0x5d7a36, top: 0x9fb956 },
    { count: 4, pitch: 0.52, drop: 2.15, len: 4.15, w: 1.62, phase: 0.72, bot: 0x4f6d2e, top: 0x92ac4c },
    { count: 4, pitch: 0.16, drop: 2.55, len: 4.35, w: 1.58, phase: 1.28, bot: 0x415c26, top: 0x7b9641 },
  ];

  for (const tier of tiers) {
    for (let i = 0; i < tier.count; i++) {
      const ang = tier.phase + (i / tier.count) * Math.PI * 2;
      const frond = buildPalmFrondCard(tier.len, tier.w, tier.drop, tier.pitch);
      frond.rotateY(ang);
      frond.translate(crownX, crownY, crownZ);
      paintVertexColor(frond, tier.top, tier.bot, crownY - 1.5, crownY + 2.6);
      parts.push(frond);
    }
  }

  return mergeGeos(parts);
}

// Shared wind-sway vertex chunk reused by both visible canopies and the desktop shadow depth pass.
function buildWindBeginVertexGlsl(swayAmp: number, minH: number, maxH: number): string {
  return `#include <begin_vertex>
        float hFlex = smoothstep(${minH.toFixed(2)}, ${maxH.toFixed(2)}, transformed.y);
        #ifdef USE_INSTANCING
          float instSeed = instanceMatrix[3][0] * 0.13 + instanceMatrix[3][2] * 0.17;
        #else
          float instSeed = 0.0;
        #endif
        float sway = sin(uTime * 1.65 + instSeed) * (${swayAmp.toFixed(3)} * (0.28 + uWind * 1.25));
        transformed.x += sway * hFlex;
        transformed.z += cos(uTime * 1.35 + instSeed * 1.2) * sway * 0.65 * hFlex;`;
}

// Applies synchronized wind sway and subtle backlit sun translucency onto rain-tree foliage.
function applyRainLeafShader(mat: THREE.MeshStandardMaterial, swayAmp: number, cacheKey: string): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = G.uTime;
    shader.uniforms.uWind = G.uWind;
    shader.uniforms.uSunDir = G.uSunDir;
    shader.uniforms.uNight = G.uNight;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWind;
        varying vec3 vFloraWorldPos;
        varying float vFloraHeightT;`,
      )
      .replace(
        '#include <begin_vertex>',
        `${buildWindBeginVertexGlsl(swayAmp, 4.6, 13.8)}
        vFloraHeightT = smoothstep(5.4, 13.8, transformed.y);
        vec4 floraLocal = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          floraLocal = instanceMatrix * floraLocal;
        #endif
        vFloraWorldPos = (modelMatrix * floraLocal).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform float uNight;
        varying vec3 vFloraWorldPos;
        varying float vFloraHeightT;`,
      )
      .replace(
        'vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;',
        `vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;
        vec3 floraViewDir = normalize(vFloraWorldPos - cameraPosition);
        float backLit = pow(max(0.0, dot(floraViewDir, normalize(uSunDir))), 2.6);
        float sunElev = smoothstep(0.02, 0.24, uSunDir.y) * (1.0 - uNight);
        float crownLift = 0.35 + 0.65 * vFloraHeightT;
        float transAmt = (backLit * 0.42 + 0.10) * sunElev * crownLift;
        vec3 transGlow = mix(diffuseColor.rgb, vec3(0.76, 0.88, 0.28), 0.55);
        outgoingLight += transGlow * transAmt;`,
      );
  };
  mat.customProgramCacheKey = () => cacheKey;
}

// Applies matching wind sway to palm fronds without altering fragment lighting.
function applyWindShader(
  mat: THREE.MeshStandardMaterial,
  swayAmp: number,
  minH: number,
  maxH: number,
  cacheKey: string,
): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = G.uTime;
    shader.uniforms.uWind = G.uWind;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWind;')
      .replace('#include <begin_vertex>', buildWindBeginVertexGlsl(swayAmp, minH, maxH));
  };
  mat.customProgramCacheKey = () => cacheKey;
}

// Custom alpha-tested depth material for desktop PCFShadowMap casting real swaying dappled leaf shadows.
function createRainDepthMaterial(alphaMap: THREE.Texture | null, swayAmp: number): THREE.MeshDepthMaterial {
  const depthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    alphaMap,
    alphaTest: 0.48,
    side: THREE.DoubleSide,
  });
  depthMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = G.uTime;
    shader.uniforms.uWind = G.uWind;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWind;')
      .replace('#include <begin_vertex>', buildWindBeginVertexGlsl(swayAmp, 4.6, 13.8));
  };
  depthMat.customProgramCacheKey = () => 'rempit-flora-rain-depth-v3';
  return depthMat;
}

// Compact 128x128 procedural dappled-leaf shadow texture for mobile q=low batched ground decals.
function createDappleTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const data = new Uint8Array([20, 26, 18, 128]);
    const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const cx = size * 0.5;
    const cy = size * 0.5;

    // Paint 5 broad overlapping canopy lobes with soft leaf clusters.
    for (let i = 0; i < 86; i++) {
      const lobe = i % RAIN_BOUGHS.length;
      const baseAng = RAIN_BOUGHS[lobe].ang;
      const jitterAng = (hash01(i * 17.3 + 1.1) - 0.5) * 1.15;
      const dist = (0.08 + hash01(i * 31.7 + 4.2) * 0.34) * size;
      const x = cx + Math.cos(baseAng + jitterAng) * dist;
      const y = cy + Math.sin(baseAng + jitterAng) * dist;
      const rx = 5.5 + hash01(i * 43.1 + 7.4) * 7.5;
      const ry = 3.2 + hash01(i * 59.3 + 2.9) * 4.5;
      const rot = baseAng + hash01(i * 71.9) * Math.PI;
      const edgeFade = 1 - Math.max(0, (dist / (size * 0.44) - 0.65) / 0.35);

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.fillStyle = `rgba(16, 22, 16, ${(0.34 * Math.max(0.18, edgeFade)).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Punch crisp sunlit sky flecks through the interior canopy for lace-like dappled light.
    ctx.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 46; i++) {
      const ang = hash01(i * 97.1 + 3.7) * Math.PI * 2;
      const dist = Math.sqrt(hash01(i * 53.9 + 8.3)) * size * 0.37;
      const x = cx + Math.cos(ang) * dist;
      const y = cy + Math.sin(ang) * dist;
      const r = 2.0 + hash01(i * 23.3 + 6.1) * 3.8;
      const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, 'rgba(0, 0, 0, 0.82)');
      grad.addColorStop(0.65, 'rgba(0, 0, 0, 0.38)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Feather outer perimeter smoothly to zero alpha so quad borders never show.
    const mask = ctx.createRadialGradient(cx, cy, size * 0.35, cx, cy, size * 0.49);
    mask.addColorStop(0, 'rgba(0, 0, 0, 0)');
    mask.addColorStop(1, 'rgba(0, 0, 0, 1)');
    ctx.fillStyle = mask;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'source-over';
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Instanced overarching tropical rain trees, planter pits, royal palms, and hybrid dappled leaf shadows.
export function createFlora(
  scene: THREE.Scene,
  quality: QualityConfig,
  scans?: ScanTextures,
  landmarks?: LandmarkAnchor[],
  world?: WorldApi,
): FloraSystem {
  const isLow = quality.tier === 'low';
  const maxRain = isLow ? 150 : 820;
  const maxPalm = isLow ? 75 : 360;
  const rainViewR = isLow ? 420 : 760;
  const palmViewR = isLow ? 380 : 700;
  const rainSwayAmp = 0.24;

  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: scans?.bark.map ?? null,
    normalMap: scans?.bark.normalMap ?? null,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: scans?.bark.roughnessMap ?? null,
    roughness: 0.94,
    metalness: 0.01,
  });

  // Strict alpha-cutout foliage prevents transparency z-sorting artifacts while keeping crisp leaflet silhouettes.
  const rainLeafMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: scans?.leaves.map ?? null,
    alphaMap: scans?.leaves.alphaMap ?? null,
    alphaTest: 0.48,
    transparent: false,
    depthWrite: true,
    roughness: 0.76,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  applyRainLeafShader(rainLeafMat, rainSwayAmp, 'rempit-flora-rain-v3');

  const palmLeafMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: scans?.palm.map ?? null,
    alphaMap: scans?.palm.alphaMap ?? null,
    alphaTest: 0.45,
    transparent: false,
    depthWrite: true,
    roughness: 0.74,
    metalness: 0.03,
    side: THREE.DoubleSide,
  });
  applyWindShader(palmLeafMat, 0.34, 3.0, 11.2, 'rempit-flora-palm-v3');

  const rainTrunkGeo = buildRainTrunkGeo();
  const rainCanopyGeo = buildRainCanopyGeo();
  const palmTrunkGeo = buildPalmTrunkGeo();
  const palmCrownGeo = buildPalmCrownGeo();

  const rainTrunks = new THREE.InstancedMesh(rainTrunkGeo, trunkMat, maxRain);
  const rainCanopies = new THREE.InstancedMesh(rainCanopyGeo, rainLeafMat, maxRain);
  const palmTrunks = new THREE.InstancedMesh(palmTrunkGeo, trunkMat, maxPalm);
  const palmCrowns = new THREE.InstancedMesh(palmCrownGeo, palmLeafMat, maxPalm);

  for (const m of [rainTrunks, rainCanopies, palmTrunks, palmCrowns]) {
    m.count = 0;
    m.frustumCulled = false;
    m.receiveShadow = true;
  }

  // Hybrid shadow strategy: real alpha-tested leaf shadows on desktop, solid trunks + 1 dapple batch on mobile.
  let rainDepthMat: THREE.MeshDepthMaterial | null = null;
  let dappleGeo: THREE.PlaneGeometry | null = null;
  let dappleTex: THREE.Texture | null = null;
  let dappleMat: THREE.MeshBasicMaterial | null = null;
  let dappleMesh: THREE.InstancedMesh | null = null;

  rainTrunks.castShadow = quality.shadows;
  palmTrunks.castShadow = false;
  palmCrowns.castShadow = false;

  if (!isLow) {
    rainDepthMat = createRainDepthMaterial(scans?.leaves.alphaMap ?? null, rainSwayAmp);
    rainCanopies.customDepthMaterial = rainDepthMat;
    rainCanopies.castShadow = quality.shadows;
  } else {
    rainCanopies.castShadow = false;
    dappleTex = createDappleTexture();
    dappleGeo = new THREE.PlaneGeometry(13.2, 13.2);
    dappleGeo.rotateX(-Math.PI * 0.5);
    dappleMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: dappleTex,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    dappleMesh = new THREE.InstancedMesh(dappleGeo, dappleMat, maxRain);
    dappleMesh.count = 0;
    dappleMesh.frustumCulled = false;
    dappleMesh.castShadow = false;
    dappleMesh.receiveShadow = false;
    dappleMesh.name = 'flora-rain-dapples';
  }

  rainTrunks.name = 'flora-rain-trunks';
  rainCanopies.name = 'flora-rain-canopies';
  palmTrunks.name = 'flora-palm-trunks';
  palmCrowns.name = 'flora-palm-crowns';

  const group = new THREE.Group();
  group.name = 'world-flora';
  group.add(rainTrunks, rainCanopies, palmTrunks, palmCrowns);
  if (dappleMesh) group.add(dappleMesh);
  scene.add(group);

  const klTower = landmarks?.find((l) => l.id === 'kl_tower');
  const klHillR = 115;
  const klPeakY = klTower && klTower.y > 0 ? klTower.y : 28;

  // Cache signal node coordinates so street trees stay well clear of traffic light sightlines.
  const signalCoords: Array<{ x: number; z: number }> = [];
  if (world) {
    const nodeMap = new Map(world.city.nodes.map((n) => [n.id, n]));
    for (const sig of world.city.signals) {
      const n = nodeMap.get(sig.nodeId);
      if (n) signalCoords.push({ x: n.x, z: n.z });
    }
  }

  const chunkRain = new Map<string, TreePlacement[]>();
  const chunkPalm = new Map<string, TreePlacement[]>();
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  let dirty = false;
  let lastBuildX = 0;
  let lastBuildZ = 0;

  // Anchors trees onto world.groundY (+0.14 m sidewalk, +0.10 m park) or Bukit Nanas hill elevation.
  function sampleTreeGround(x: number, z: number): { y: number; onHill: boolean } {
    const baseY = world ? world.groundY(x, z, 0) : 0;
    if (klTower) {
      const hillH = bukitNanasHeight(x, z, klTower.x, klTower.z, klHillR, klPeakY);
      if (hillH > 0.25) {
        const dist = Math.hypot(x - klTower.x, z - klTower.z);
        const ridgeNoise =
          hillH > 0.5
            ? (Math.sin(x * 0.045) * Math.cos(z * 0.04) * 1.6 +
                Math.sin(x * 0.09 + z * 0.07) * 0.6) *
              (1 - Math.max(0, 1 - dist / 45))
            : 0;
        // Sink slightly into the sloping forest hillside so the planter skirt embeds cleanly and never floats.
        return { y: Math.max(baseY, hillH + ridgeNoise - 0.28), onHill: true };
      }
    }
    return { y: baseY, onHill: false };
  }

  function isNearSignal(x: number, z: number, minR: number): boolean {
    for (const s of signalCoords) {
      if (Math.hypot(x - s.x, z - s.z) < minR) return true;
    }
    return false;
  }

  function isBlocked(x: number, z: number, chunk: ChunkData, buildingPad = 0.85): boolean {
    if (klTower && Math.hypot(x - klTower.x, z - klTower.z) < 28) return true;
    if (landmarks) {
      for (const lm of landmarks) {
        if (lm.id === 'klcc_park') continue;
        const clearR =
          lm.id === 'jalan_alor'
            ? 36
            : lm.id === 'dataran_merdeka'
              ? 52
              : lm.id === 'bukit_bintang'
                ? 19
                : lm.id === 'cube_10'
                  ? 31
                  : lm.id === 'bintang_pavilion'
                    ? 40
                    : 0;
        if (clearR > 0 && Math.hypot(x - lm.x, z - lm.z) < clearR) return true;
      }
    }
    for (const b of chunk.buildings) {
      const bb = polyBounds(b.pts);
      const pad = Math.max(0.1, buildingPad);
      if (x >= bb.minX - pad && x <= bb.maxX + pad && z >= bb.minZ - pad && z <= bb.maxZ + pad) {
        if (pointInPoly(x, z, b.pts)) return true;
        if (buildingPad > 0 && distToPolyEdges(x, z, b.pts) < buildingPad) return true;
      }
    }
    for (const w of chunk.water) {
      const wb = polyBounds(w);
      if (x >= wb.minX - 2 && x <= wb.maxX + 2 && z >= wb.minZ - 2 && z <= wb.maxZ + 2) {
        if (pointInPoly(x, z, w)) return true;
      }
    }
    return false;
  }

  function isNearRoad(x: number, z: number, chunk: ChunkData, pad: number): boolean {
    // Prefer global world edge check so dual carriageways across chunk seams never get trees.
    if (world) {
      const match = world.nearestEdge(x, z, 28, 0);
      if (match && match.dist < match.edge.width * 0.5 + pad) {
        return true;
      }
    }
    for (const r of chunk.roads) {
      const half = r.width * 0.5 + pad;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const a = r.pts[i];
        const b = r.pts[i + 1];
        const dx = b[0] - a[0];
        const dz = b[2] - a[2];
        const l2 = dx * dx + dz * dz;
        if (l2 < 1e-4) continue;
        const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[2]) * dz) / l2));
        const px = a[0] + dx * t;
        const pz = a[2] + dz * t;
        if (Math.hypot(x - px, z - pz) < half) return true;
      }
    }
    return false;
  }

  function tooClose(x: number, z: number, list: TreePlacement[], minDist: number): boolean {
    for (const t of list) {
      if (Math.hypot(x - t.x, z - t.z) < minDist) return true;
    }
    return false;
  }

  function syncDapple(): void {
    if (!dappleMesh || !dappleMat) return;
    const dayFactor = Math.max(0, Math.min(1, 1 - G.uNight.value));
    const rainFactor = Math.max(0, Math.min(1, 1 - G.uRain.value * 0.7));
    const sunUp = Math.max(0, Math.min(1, (G.uSunDir.value.y - 0.03) / 0.18));
    dappleMat.opacity = 0.46 * dayFactor * rainFactor * sunUp;
    dappleMesh.visible = dappleMat.opacity > 0.01 && dappleMesh.count > 0;
    dappleMesh.position.set(-G.uSunDir.value.x * 2.4, 0, -G.uSunDir.value.z * 2.4);
  }

  function addChunk(chunk: ChunkData): void {
    const rain: TreePlacement[] = [];
    const palm: TreePlacement[] = [];
    const seedBase = chunk.cx * 733 + chunk.cz * 419;

    // 1. Honor real OSM natural=tree props from chunk records first.
    const maxOsmTrees = isLow ? 16 : 160;
    let osmAdded = 0;
    for (let i = 0; i < chunk.props.length && osmAdded < maxOsmTrees; i++) {
      const p = chunk.props[i];
      if (p.kind !== 'tree') continue;
      if (isBlocked(p.x, p.z, chunk, 0.75)) continue;
      if (isNearSignal(p.x, p.z, 16)) continue;
      if (isNearRoad(p.x, p.z, chunk, 1.35)) continue;
      if (tooClose(p.x, p.z, rain, 6.4) || tooClose(p.x, p.z, palm, 5.0)) continue;
      const gnd = sampleTreeGround(p.x, p.z);
      if (gnd.y < -0.5) continue;
      const usePalm = !gnd.onHill && hash01(seedBase + i * 19.7 + 5.1) > 0.84;
      const item: TreePlacement = {
        x: p.x,
        y: p.y ?? gnd.y,
        z: p.z,
        rot: p.heading ?? hash01(seedBase + i) * Math.PI * 2,
        scale: p.scale ?? (usePalm ? 0.9 : 0.92) + hash01(seedBase + i + 3) * 0.18,
        tint: 0.9 + hash01(seedBase + i + 7) * 0.18,
        onHill: gnd.onHill,
      };
      if (usePalm) palm.push(item);
      else rain.push(item);
      osmAdded++;
    }

    // 2. Scatter lush rain trees inside parks (KLCC Park, Bukit Nanas, Dataran edges) around OSM trees.
    const maxParkTrees = isLow ? 14 : 48;
    let parkAdded = 0;
    for (let pIdx = 0; pIdx < chunk.parks.length && parkAdded < maxParkTrees; pIdx++) {
      const park = chunk.parks[pIdx];
      const bb = polyBounds(park.pts);
      const area = (bb.maxX - bb.minX) * (bb.maxZ - bb.minZ);
      const attempts = Math.min(isLow ? 22 : 70, Math.max(8, Math.floor(area / (isLow ? 1050 : 480))));
      for (let a = 0; a < attempts && parkAdded < maxParkTrees; a++) {
        const rx = bb.minX + hash01(seedBase + pIdx * 97 + a * 13.1) * (bb.maxX - bb.minX);
        const rz = bb.minZ + hash01(seedBase + pIdx * 53 + a * 29.7) * (bb.maxZ - bb.minZ);
        if (!pointInPoly(rx, rz, park.pts)) continue;
        if (isBlocked(rx, rz, chunk, 1.2) || isNearRoad(rx, rz, chunk, 2.0) || isNearSignal(rx, rz, 16)) continue;
        if (tooClose(rx, rz, rain, 8.6) || tooClose(rx, rz, palm, 5.8)) continue;
        const gnd = sampleTreeGround(rx, rz);
        if (gnd.y < -0.5) continue;
        const usePalm = !gnd.onHill && hash01(seedBase + pIdx * 17 + a * 5.3) > 0.76;
        const item: TreePlacement = {
          x: rx,
          y: gnd.y,
          z: rz,
          rot: hash01(seedBase + a * 41.3) * Math.PI * 2,
          scale: (usePalm ? 0.88 : 0.9) + hash01(seedBase + a * 61.1) * 0.24,
          tint: 0.88 + hash01(seedBase + a * 79.9) * 0.22,
          onHill: gnd.onHill,
        };
        if (usePalm) palm.push(item);
        else rain.push(item);
        parkAdded++;
      }
    }

    // 3. Overarching Malaysian boulevard rows pulled close to kerbs so 6 m crowns arch over sunlit streets.
    const distFromBB = Math.hypot(chunk.cx * 300 + 150, chunk.cz * 300 + 150);
    const inHeroCore = distFromBB < 1500;
    const maxStreetTrees = isLow ? 12 : inHeroCore ? 36 : 22;
    const step = isLow ? 26 : inHeroCore ? 16 : 21;
    let streetAdded = 0;

    for (let rIdx = 0; rIdx < chunk.roads.length && streetAdded < maxStreetTrees; rIdx++) {
      const road = chunk.roads[rIdx];
      if (road.elevated) continue;
      if (road.cls !== 'primary' && road.cls !== 'secondary' && road.cls !== 'trunk') continue;
      for (let sIdx = 0; sIdx < road.pts.length - 1 && streetAdded < maxStreetTrees; sIdx++) {
        const a = road.pts[sIdx];
        const b = road.pts[sIdx + 1];
        const dx = b[0] - a[0];
        const dz = b[2] - a[2];
        const len = Math.hypot(dx, dz);
        if (len < 14) continue;
        const lx = dz / len;
        const lz = -dx / len;
        for (let d = 9; d < len - 7 && streetAdded < maxStreetTrees; d += step) {
          for (const side of [1, -1]) {
            if (streetAdded >= maxStreetTrees) break;
            const usePalm = hash01(seedBase + rIdx * 29 + d * 1.7 + side * 7) > 0.78;
            const offset = road.width * 0.5 + 1.65;
            const px = a[0] + (dx / len) * d + lx * offset * side;
            const pz = a[2] + (dz / len) * d + lz * offset * side;
            if (isBlocked(px, pz, chunk, 0.85)) continue;
            if (isNearSignal(px, pz, 16)) continue;
            if (isNearRoad(px, pz, chunk, 1.35)) continue;
            const gnd = sampleTreeGround(px, pz);
            if (gnd.onHill || gnd.y < -0.5) continue;
            if (usePalm) {
              if (tooClose(px, pz, palm, 6.2) || tooClose(px, pz, rain, 7.6)) continue;
            } else {
              if (tooClose(px, pz, rain, 11.2) || tooClose(px, pz, palm, 6.8)) continue;
            }
            const item: TreePlacement = {
              x: px,
              y: gnd.y,
              z: pz,
              rot: hash01(seedBase + rIdx * 19 + d + side * 11) * Math.PI * 2,
              scale: (usePalm ? 0.88 : 0.91) + hash01(seedBase + rIdx * 31 + d) * 0.17,
              tint: 0.9 + hash01(seedBase + rIdx * 43 + d) * 0.18,
              onHill: false,
            };
            if (usePalm) palm.push(item);
            else rain.push(item);
            streetAdded++;
          }
        }
      }
    }

    chunkRain.set(chunk.key, rain);
    chunkPalm.set(chunk.key, palm);
    dirty = true;
  }

  function removeChunk(key: string): void {
    const a = chunkRain.delete(key);
    const b = chunkPalm.delete(key);
    if (a || b) dirty = true;
  }

  function rebuildInstances(): void {
    dirty = false;
    const px = lastBuildX;
    const pz = lastBuildZ;
    const rainR2 = rainViewR * rainViewR;
    const palmR2 = palmViewR * palmViewR;

    const nearRain: Array<{ t: TreePlacement; d2: number }> = [];
    for (const list of chunkRain.values()) {
      for (const t of list) {
        const dx = t.x - px;
        const dz = t.z - pz;
        const d2 = dx * dx + dz * dz;
        if (d2 <= rainR2) nearRain.push({ t, d2 });
      }
    }
    if (nearRain.length > maxRain) {
      nearRain.sort((a, b) => a.d2 - b.d2);
    }

    let ri = 0;
    let di = 0;
    const rainLim = Math.min(maxRain, nearRain.length);
    for (let idx = 0; idx < rainLim; idx++) {
      const t = nearRain[idx].t;
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      rainTrunks.setMatrixAt(ri, dummy.matrix);
      rainCanopies.setMatrixAt(ri, dummy.matrix);
      tmpColor.setScalar(t.tint);
      rainCanopies.setColorAt(ri, tmpColor);

      // Mobile q=low places flat dappled leaf shadow decals at groundY + 0.015 on level streets and parks.
      if (dappleMesh && !t.onHill && di < maxRain) {
        dummy.position.set(t.x, t.y + 0.015, t.z);
        dummy.rotation.set(0, t.rot, 0);
        dummy.scale.setScalar(t.scale);
        dummy.updateMatrix();
        dappleMesh.setMatrixAt(di, dummy.matrix);
        di++;
      }
      ri++;
    }
    rainTrunks.count = ri;
    rainCanopies.count = ri;
    rainTrunks.instanceMatrix.needsUpdate = true;
    rainCanopies.instanceMatrix.needsUpdate = true;
    if (rainCanopies.instanceColor) rainCanopies.instanceColor.needsUpdate = true;

    if (dappleMesh) {
      dappleMesh.count = di;
      dappleMesh.instanceMatrix.needsUpdate = true;
    }

    const nearPalm: Array<{ t: TreePlacement; d2: number }> = [];
    for (const list of chunkPalm.values()) {
      for (const t of list) {
        const dx = t.x - px;
        const dz = t.z - pz;
        const d2 = dx * dx + dz * dz;
        if (d2 <= palmR2) nearPalm.push({ t, d2 });
      }
    }
    if (nearPalm.length > maxPalm) {
      nearPalm.sort((a, b) => a.d2 - b.d2);
    }

    let pi = 0;
    const palmLim = Math.min(maxPalm, nearPalm.length);
    for (let idx = 0; idx < palmLim; idx++) {
      const t = nearPalm[idx].t;
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      palmTrunks.setMatrixAt(pi, dummy.matrix);
      palmCrowns.setMatrixAt(pi, dummy.matrix);
      tmpColor.setScalar(t.tint);
      palmCrowns.setColorAt(pi, tmpColor);
      pi++;
    }
    palmTrunks.count = pi;
    palmCrowns.count = pi;
    palmTrunks.instanceMatrix.needsUpdate = true;
    palmCrowns.instanceMatrix.needsUpdate = true;
    if (palmCrowns.instanceColor) palmCrowns.instanceColor.needsUpdate = true;

    syncDapple();
  }

  syncDapple();

  function update(_dt: number, playerX?: number, playerZ?: number): void {
    if (playerX !== undefined && playerZ !== undefined) {
      if (Math.hypot(playerX - lastBuildX, playerZ - lastBuildZ) > 75) {
        lastBuildX = playerX;
        lastBuildZ = playerZ;
        dirty = true;
      }
    }
    if (dirty) rebuildInstances();
    syncDapple();
  }

  function dispose(): void {
    scene.remove(group);
    rainTrunks.dispose();
    rainCanopies.dispose();
    palmTrunks.dispose();
    palmCrowns.dispose();
    dappleMesh?.dispose();
    rainTrunkGeo.dispose();
    rainCanopyGeo.dispose();
    palmTrunkGeo.dispose();
    palmCrownGeo.dispose();
    dappleGeo?.dispose();
    trunkMat.dispose();
    rainLeafMat.dispose();
    palmLeafMat.dispose();
    rainDepthMat?.dispose();
    dappleMat?.dispose();
    dappleTex?.dispose();
  }

  return { addChunk, removeChunk, update, dispose };
}
