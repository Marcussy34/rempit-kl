import * as THREE from 'three';
import { G } from '../core/shared.ts';
import type { ChunkData, LandmarkAnchor, Poly2D, QualityConfig, WorldApi } from '../core/types.ts';
import type { ScanTextures } from './scans.ts';
import { bukitNanasHeight } from './world.ts';

export interface FloraSystem {
  addChunk(chunk: ChunkData): void;
  removeChunk(key: string): void;
  update(dt: number): void;
  dispose(): void;
}

interface TreePlacement {
  x: number;
  y: number;
  z: number;
  rot: number;
  scale: number;
  tint: number;
}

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

// Helper creating a tapered cylinder limb segment connecting two 3D points.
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
  const geo = new THREE.CylinderGeometry(rTop, rBot, len, radialSegs, 1, false);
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

// Sculpted Malaysian rain tree (Samanea saman): root flare + trunk splitting into 4 gnarled boughs.
function buildRainTrunkGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Root flare anchored slightly below y = 0 so trunks sit firmly on sidewalks and slopes.
  const flare = makeLimbSegment(
    new THREE.Vector3(0, -0.25, 0),
    new THREE.Vector3(0.05, 0.72, -0.04),
    0.72,
    0.46,
    8,
    0.55,
  );
  paintVertexColor(flare, 0xbab0a3, 0x766c5f, -0.25, 0.75);
  parts.push(flare);

  // Subtle twisted lower trunk rising to the primary crotch at y = 3.1 m.
  const trunkMid = new THREE.Vector3(0.14, 1.95, 0.06);
  const trunkLower = makeLimbSegment(
    new THREE.Vector3(0.05, 0.65, -0.04),
    trunkMid,
    0.46,
    0.37,
    7,
    0.75,
  );
  paintVertexColor(trunkLower, 0xd8cfc4, 0xbab0a3, 0.6, 2.0);
  parts.push(trunkLower);

  const fork = new THREE.Vector3(0.04, 3.15, -0.06);
  const trunkUpper = makeLimbSegment(trunkMid, fork, 0.38, 0.32, 7, 0.7);
  paintVertexColor(trunkUpper, 0xe6ddd0, 0xd2c9be, 1.9, 3.2);
  parts.push(trunkUpper);

  // 4 spreading primary boughs with secondary forks mirroring KL rain trees.
  const boughAngles = [0.22, 1.78, 3.32, 4.92];
  const boughReaches = [2.65, 2.95, 2.55, 2.85];
  const boughHeights = [5.55, 5.85, 5.35, 5.7];

  for (let i = 0; i < boughAngles.length; i++) {
    const ang = boughAngles[i];
    const reach = boughReaches[i];
    const topY = boughHeights[i];
    const start = new THREE.Vector3(
      fork.x + Math.cos(ang) * 0.08,
      2.65 + (i % 2) * 0.42,
      fork.z + Math.sin(ang) * 0.08,
    );
    const elbow = new THREE.Vector3(
      fork.x + Math.cos(ang + 0.14) * reach * 0.56,
      start.y + (topY - start.y) * 0.58,
      fork.z + Math.sin(ang + 0.14) * reach * 0.56,
    );
    const tip = new THREE.Vector3(
      fork.x + Math.cos(ang - 0.08) * reach,
      topY,
      fork.z + Math.sin(ang - 0.08) * reach,
    );

    const b1 = makeLimbSegment(start, elbow, 0.23, 0.16, 6, 0.8);
    paintVertexColor(b1, 0xded4c7, 0xb8ada0, 2.5, 4.8);
    parts.push(b1);

    const b2 = makeLimbSegment(elbow, tip, 0.16, 0.085, 5, 0.75);
    paintVertexColor(b2, 0xd4c9ba, 0xafa497, 4.0, 6.0);
    parts.push(b2);

    // Secondary twig fork reaching outward into the umbrella crown.
    const sideAng = ang + (i % 2 === 0 ? 0.58 : -0.58);
    const twigTip = new THREE.Vector3(
      elbow.x + Math.cos(sideAng) * 1.55,
      elbow.y + 1.15,
      elbow.z + Math.sin(sideAng) * 1.55,
    );
    const twig = makeLimbSegment(elbow, twigTip, 0.11, 0.055, 5, 0.55);
    paintVertexColor(twig, 0xcac0b2, 0x9f9588, 3.8, 6.2);
    parts.push(twig);
  }

  return mergeGeos(parts);
}

// Slightly cupped V-folded leaf-spray card (4 tris) anchored with stem at bottom (v = 0).
function buildLeafSprayCard(width: number, height: number, arch: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, height, 2, 1);
  // Shift pivot to stem bottom so card fans cleanly out of bough tips.
  geo.translate(0, height * 0.44, 0);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const nx = x / (width * 0.5);
    const ny = y / height;
    // Gentle umbrella cup prevents flat-plane silhouettes from reading as stiff cards.
    pos.setZ(i, -(nx * nx * 0.38 + ny * ny * 0.52) * arch);
    // Keep UVs inside [0.01, 0.99] so alpha edges never wrap across neighbors.
    uv.setXY(
      i,
      0.01 + uv.getX(i) * 0.98,
      0.01 + uv.getY(i) * 0.98,
    );
  }
  return geo;
}

// Rich umbrella crown of 22 intersecting tilted leaf-spray cards with spherical normals.
function buildRainCanopyGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const crownCenter = new THREE.Vector3(0, 6.0, 0);
  const cBot = new THREE.Color(0x456232);
  const cMid = new THREE.Color(0x7c9c4a);
  const cTop = new THREE.Color(0xb4cc6e);
  const tmpCol = new THREE.Color();
  const vPos = new THREE.Vector3();
  const sNorm = new THREE.Vector3();

  // 5 umbrella clusters sitting above the 4 primary boughs plus dense central apex (22 cards).
  const clusters: Array<{ cx: number; cy: number; cz: number; cards: number; scale: number; yawOff: number }> = [
    { cx: 0.0, cy: 5.85, cz: 0.0, cards: 6, scale: 1.22, yawOff: 0.1 },
    { cx: 2.35, cy: 5.15, cz: 0.65, cards: 4, scale: 1.04, yawOff: 0.4 },
    { cx: -0.55, cy: 5.3, cz: 2.55, cards: 4, scale: 1.06, yawOff: 1.2 },
    { cx: -2.25, cy: 5.05, cz: -0.55, cards: 4, scale: 1.02, yawOff: 2.1 },
    { cx: 0.65, cy: 5.2, cz: -2.45, cards: 4, scale: 1.04, yawOff: 2.9 },
  ];

  for (let cIdx = 0; cIdx < clusters.length; cIdx++) {
    const cl = clusters[cIdx];
    for (let k = 0; k < cl.cards; k++) {
      const seed = cIdx * 31 + k * 17;
      const w = (3.3 + hash01(seed + 1) * 0.95) * cl.scale;
      const h = (3.0 + hash01(seed + 2) * 0.8) * cl.scale;
      const card = buildLeafSprayCard(w, h, 0.78);
      const yaw = cl.yawOff + (k / cl.cards) * Math.PI * 2 + hash01(seed + 3) * 0.45;
      // Tilt outer sprays outward like a classic broad rain tree umbrella.
      const pitch = cIdx === 0 ? 0.35 + (k % 2) * 0.32 : 0.72 + (k % 2) * 0.36;
      const roll = (hash01(seed + 4) - 0.5) * 0.45;
      card.rotateZ(roll);
      card.rotateX(pitch);
      card.rotateY(yaw);
      card.translate(
        cl.cx + (hash01(seed + 5) - 0.5) * 0.55,
        cl.cy + (hash01(seed + 6) - 0.5) * 0.4,
        cl.cz + (hash01(seed + 7) - 0.5) * 0.55,
      );

      const pos = card.attributes.position as THREE.BufferAttribute;
      const norm = card.attributes.normal as THREE.BufferAttribute;
      const col = new Float32Array(pos.count * 3);

      for (let v = 0; v < pos.count; v++) {
        vPos.fromBufferAttribute(pos, v);
        // Spherical bent normals give soft sunlit canopy wrapping across crossed leaf cards.
        sNorm.subVectors(vPos, crownCenter).normalize();
        sNorm.y = sNorm.y * 0.65 + 0.45;
        sNorm.normalize();
        norm.setXYZ(v, sNorm.x, sNorm.y, sNorm.z);

        const hT = Math.max(0, Math.min(1, (vPos.y - 4.7) / 4.2));
        const rT = Math.max(0, Math.min(1, Math.hypot(vPos.x, vPos.z) / 5.4));
        if (hT < 0.5) {
          tmpCol.copy(cBot).lerp(cMid, hT * 2);
        } else {
          tmpCol.copy(cMid).lerp(cTop, (hT - 0.5) * 2);
        }
        // Darken inner crown slightly for natural tropical canopy occlusion.
        const ao = 0.72 + rT * 0.16 + hT * 0.22;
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
  let prev = new THREE.Vector3(0, -0.2, 0);
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const next = new THREE.Vector3(
      Math.sin(t * Math.PI * 0.62) * 0.68,
      t * hTotal,
      Math.sin(t * Math.PI * 0.35) * 0.14,
    );
    const rBot = 0.34 - (i - 1) / segs * 0.16 + (i === 1 ? 0.08 : 0);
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

  const tiers: Array<{ count: number; pitch: number; drop: number; len: number; w: number; phase: number; bot: number; top: number }> = [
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

function applyWindShader(mat: THREE.MeshStandardMaterial, swayAmp: number, cacheKey: string): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = G.uTime;
    shader.uniforms.uWind = G.uWind;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWind;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float hFlex = smoothstep(3.0, 10.2, transformed.y);
        float instSeed = instanceMatrix[3][0] * 0.13 + instanceMatrix[3][2] * 0.17;
        float sway = sin(uTime * 1.65 + instSeed) * (${swayAmp.toFixed(3)} * (0.28 + uWind * 1.25));
        transformed.x += sway * hFlex;
        transformed.z += cos(uTime * 1.35 + instSeed * 1.2) * sway * 0.65 * hFlex;`,
      );
  };
  mat.customProgramCacheKey = () => cacheKey;
}

// Instanced multi-branched rain trees and feathered boulevard palms across KL.
export function createFlora(
  scene: THREE.Scene,
  quality: QualityConfig,
  scans?: ScanTextures,
  landmarks?: LandmarkAnchor[],
  world?: WorldApi,
): FloraSystem {
  const isLow = quality.tier === 'low';
  const maxRain = isLow ? 260 : 1950;
  const maxPalm = isLow ? 180 : 1150;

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

  // Strict alpha-cutout foliage configuration prevents transparency z-sorting artifacts.
  const rainLeafMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: scans?.leaves.map ?? null,
    alphaMap: scans?.leaves.alphaMap ?? null,
    alphaTest: 0.45,
    transparent: false,
    depthWrite: true,
    roughness: 0.78,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  applyWindShader(rainLeafMat, 0.22, 'rempit-flora-rain-v2');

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
  applyWindShader(palmLeafMat, 0.34, 'rempit-flora-palm-v2');

  const rainTrunkGeo = buildRainTrunkGeo();
  const rainCanopyGeo = buildRainCanopyGeo();
  const palmTrunkGeo = buildPalmTrunkGeo();
  const palmCrownGeo = buildPalmCrownGeo();

  const rainTrunks = new THREE.InstancedMesh(rainTrunkGeo, trunkMat, maxRain);
  const rainCanopies = new THREE.InstancedMesh(rainCanopyGeo, rainLeafMat, maxRain);
  const palmTrunks = new THREE.InstancedMesh(palmTrunkGeo, trunkMat, maxPalm);
  const palmCrowns = new THREE.InstancedMesh(palmCrownGeo, palmLeafMat, maxPalm);

  // On low mobile tier, cast shadows only from solid trunks to avoid expensive alpha-cutout depth passes.
  for (const m of [rainTrunks, rainCanopies, palmTrunks, palmCrowns]) {
    m.count = 0;
    m.frustumCulled = false;
    m.receiveShadow = true;
  }
  rainTrunks.castShadow = quality.shadows;
  palmTrunks.castShadow = quality.shadows && !isLow;
  rainCanopies.castShadow = quality.shadows && !isLow;
  palmCrowns.castShadow = quality.shadows && !isLow;

  rainTrunks.name = 'flora-rain-trunks';
  rainCanopies.name = 'flora-rain-canopies';
  palmTrunks.name = 'flora-palm-trunks';
  palmCrowns.name = 'flora-palm-crowns';

  const group = new THREE.Group();
  group.name = 'world-flora';
  group.add(rainTrunks, rainCanopies, palmTrunks, palmCrowns);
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

  function groundElevation(x: number, z: number): number {
    if (!klTower) return 0;
    return bukitNanasHeight(x, z, klTower.x, klTower.z, klHillR, klPeakY);
  }

  function isNearSignal(x: number, z: number, minR: number): boolean {
    for (const s of signalCoords) {
      if (Math.hypot(x - s.x, z - s.z) < minR) return true;
    }
    return false;
  }

  function isBlocked(x: number, z: number, chunk: ChunkData): boolean {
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
      if (x >= bb.minX - 2.2 && x <= bb.maxX + 2.2 && z >= bb.minZ - 2.2 && z <= bb.maxZ + 2.2) {
        if (pointInPoly(x, z, b.pts)) return true;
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

  function addChunk(chunk: ChunkData): void {
    const rain: TreePlacement[] = [];
    const palm: TreePlacement[] = [];
    const seedBase = chunk.cx * 733 + chunk.cz * 419;

    // 1. Honor explicit tree props from chunk records.
    for (let i = 0; i < chunk.props.length; i++) {
      const p = chunk.props[i];
      if (p.kind !== 'tree') continue;
      if (isNearRoad(p.x, p.z, chunk, 1.5)) continue;
      const y = p.y ?? groundElevation(p.x, p.z);
      rain.push({
        x: p.x,
        y,
        z: p.z,
        rot: p.heading ?? hash01(seedBase + i) * Math.PI * 2,
        scale: p.scale ?? 0.9 + hash01(seedBase + i + 3) * 0.35,
        tint: 0.88 + hash01(seedBase + i + 7) * 0.24,
      });
    }

    // 2. Scatter dense rain trees inside parks (KLCC Park, Bukit Nanas, Dataran edges).
    const maxParkTrees = isLow ? 16 : 52;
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
        if (isBlocked(rx, rz, chunk) || isNearRoad(rx, rz, chunk, 2.2) || isNearSignal(rx, rz, 14)) continue;
        if (tooClose(rx, rz, rain, 6.8) || tooClose(rx, rz, palm, 5.2)) continue;
        const y = groundElevation(rx, rz);
        const usePalm = hash01(seedBase + pIdx * 17 + a * 5.3) > 0.72 && y < 3.0;
        const item: TreePlacement = {
          x: rx,
          y: y - 0.1,
          z: rz,
          rot: hash01(seedBase + a * 41.3) * Math.PI * 2,
          scale: (usePalm ? 0.85 : 0.82) + hash01(seedBase + a * 61.1) * 0.45,
          tint: 0.84 + hash01(seedBase + a * 79.9) * 0.30,
        };
        if (usePalm) palm.push(item);
        else rain.push(item);
        parkAdded++;
      }
    }

    // 3. Lush Malaysian boulevard rows of rain trees and royal palms along primary/secondary sidewalks.
    const distFromBB = Math.hypot(chunk.cx * 300 + 150, chunk.cz * 300 + 150);
    const inHeroCore = distFromBB < 1500;
    const maxStreetTrees = isLow ? 10 : inHeroCore ? 34 : 20;
    const step = isLow ? 28 : inHeroCore ? 17 : 22;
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
            const usePalm = hash01(seedBase + rIdx * 29 + d * 1.7 + side * 7) > 0.68;
            const offset = road.width * 0.5 + (usePalm ? 2.65 : 3.65);
            const px = a[0] + (dx / len) * d + lx * offset * side;
            const pz = a[2] + (dz / len) * d + lz * offset * side;
            if (isBlocked(px, pz, chunk)) continue;
            if (isNearSignal(px, pz, 18)) continue;
            if (isNearRoad(px, pz, chunk, usePalm ? 1.55 : 2.0)) continue;
            const y = groundElevation(px, pz);
            if (y > 4) continue;
            if (tooClose(px, pz, rain, 8.2) || tooClose(px, pz, palm, 5.8)) continue;
            const item: TreePlacement = {
              x: px,
              y: -0.06,
              z: pz,
              rot: hash01(seedBase + rIdx * 19 + d + side * 11) * Math.PI * 2,
              scale: (usePalm ? 0.86 : 0.78) + hash01(seedBase + rIdx * 31 + d) * 0.28,
              tint: 0.88 + hash01(seedBase + rIdx * 43 + d) * 0.22,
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
    let ri = 0;
    for (const list of chunkRain.values()) {
      for (const t of list) {
        if (ri >= maxRain) break;
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.rot, 0);
        dummy.scale.setScalar(t.scale);
        dummy.updateMatrix();
        rainTrunks.setMatrixAt(ri, dummy.matrix);
        rainCanopies.setMatrixAt(ri, dummy.matrix);
        tmpColor.setScalar(t.tint);
        rainCanopies.setColorAt(ri, tmpColor);
        ri++;
      }
    }
    rainTrunks.count = ri;
    rainCanopies.count = ri;
    rainTrunks.instanceMatrix.needsUpdate = true;
    rainCanopies.instanceMatrix.needsUpdate = true;
    if (rainCanopies.instanceColor) rainCanopies.instanceColor.needsUpdate = true;

    let pi = 0;
    for (const list of chunkPalm.values()) {
      for (const t of list) {
        if (pi >= maxPalm) break;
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
    }
    palmTrunks.count = pi;
    palmCrowns.count = pi;
    palmTrunks.instanceMatrix.needsUpdate = true;
    palmCrowns.instanceMatrix.needsUpdate = true;
    if (palmCrowns.instanceColor) palmCrowns.instanceColor.needsUpdate = true;
  }

  function update(_dt: number): void {
    if (dirty) rebuildInstances();
  }

  function dispose(): void {
    scene.remove(group);
    rainTrunkGeo.dispose();
    rainCanopyGeo.dispose();
    palmTrunkGeo.dispose();
    palmCrownGeo.dispose();
    trunkMat.dispose();
    rainLeafMat.dispose();
    palmLeafMat.dispose();
  }

  return { addChunk, removeChunk, update, dispose };
}
