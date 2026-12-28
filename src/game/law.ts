import * as THREE from 'three';
import { createFleetRenderer, type FleetRenderer, type FleetVehicle } from '../actors/fleet.ts';
import type { EventBus } from '../core/events.ts';
import { clamp, wrapAngle } from '../core/shared.ts';
import type {
  BikeState,
  PushHit,
  QualityConfig,
  RoadEdge,
  TrafficCar,
  Vec3,
  WorldApi,
} from '../core/types.ts';
import type { BikeObstacle } from './bike.ts';

export interface RoadblockState {
  active: boolean;
  x: number;
  y: number;
  z: number;
  heading: number;
  gapOffset: number;
  gapWidth: number;
  obstacles: BikeObstacle[];
}

export interface LawHost {
  world: WorldApi;
  events: EventBus;
  quality: QualityConfig;
  scene?: THREE.Scene;
  playerPos: Vec3;
  bike?: BikeState;
  traffic?: { cars: TrafficCar[] };
  renderUnits?: boolean;
}

export interface LawSystem {
  heat: 0 | 1 | 2 | 3;
  fines: number;
  heatCooldown: number;
  units: TrafficCar[];
  roadblock: RoadblockState;
  roadblockActive: boolean;
  brokeErrandActive: boolean;
  brokeErrandProgress: number;
  update(dt: number, time?: number): void;
  addHeat(amount: number, reason?: string): void;
  payOrErrand(walletRm: number): { paid: number; errandStarted: boolean };
  completeErrandStep(dt: number): boolean;
  dispose(): void;
}

interface RoadblockRenderer {
  group: THREE.Group;
  sync(rb: RoadblockState, time: number): void;
  dispose(): void;
}

const AES_TRIGGER_RADIUS = 14;
const AES_COOLDOWN_S = 8;
const EVASION_DIST_M = 85;
const EVASION_COOLDOWN_S = 18;
const BUST_DIST_M = 7;
const BUST_HOLD_S = 2.5;
const STUNT_WATCH_DIST_M = 35;
function sampleEdgeCenter(
  edge: RoadEdge,
  s: number,
  dir: 1 | -1,
): { x: number; y: number; z: number; tx: number; tz: number } {
  const pts = edge.pts;
  const totalLen = edgeLen(edge);
  let target = clamp(s, 0, totalLen);
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const segLen = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
    if (target <= segLen || i === pts.length - 2) {
      const t = segLen > 1e-6 ? clamp(target / segLen, 0, 1) : 0;
      const inv = segLen > 1e-6 ? 1 / segLen : 1;
      return {
        x: p0[0] + (p1[0] - p0[0]) * t,
        y: p0[1] + (p1[1] - p0[1]) * t,
        z: p0[2] + (p1[2] - p0[2]) * t,
        tx: (p1[0] - p0[0]) * inv * dir,
        tz: (p1[2] - p0[2]) * inv * dir,
      };
    }
    target -= segLen;
  }
  const p = pts[0];
  return { x: p[0], y: p[1], z: p[2], tx: 0, tz: 1 };
}

const STUNT_HEAT_COOLDOWN_S = 2.5;
const SUB_HEAT_GRACE_S = 4.0;
const SUB_HEAT_DECAY_PER_S = 0.35;
const ROADBLOCK_AHEAD_M = 95;
const ROADBLOCK_GAP_WIDTH = 1.8;

function makeColoredGeo(parts: Array<{ geo: THREE.BufferGeometry; color: number }>): THREE.BufferGeometry {
  let total = 0;
  const norm = parts.map((p) => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    total += g.getAttribute('position').count;
    p.geo.dispose();
    return { g, color: new THREE.Color(p.color) };
  });

  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let cursor = 0;

  for (const item of norm) {
    const p = item.g.getAttribute('position');
    const n = item.g.getAttribute('normal');
    pos.set(p.array as Float32Array, cursor * 3);
    nor.set(n.array as Float32Array, cursor * 3);
    for (let i = 0; i < p.count; i++) {
      const ci = (cursor + i) * 3;
      col[ci] = item.color.r;
      col[ci + 1] = item.color.g;
      col[ci + 2] = item.color.b;
    }
    cursor += p.count;
    item.g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

function makeRoadblockSignTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#0c3d91';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 240, 112);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 46px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('POLIS', 128, 46);

  ctx.fillStyle = '#ffd166';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText('SEKATAN JALAN', 128, 92);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Renders Star 3 Sekatan Jalan Raya cones, A-frame barrier, sign, and beacons in 4 draw calls.
export function createRoadblockRenderer(scene: THREE.Scene): RoadblockRenderer {
  const group = new THREE.Group();
  group.name = 'sekatan_roadblock';
  scene.add(group);

  // 1. Traffic cone with dark rubber base, safety orange body, and reflective white stripes.
  const base = new THREE.BoxGeometry(0.46, 0.06, 0.46);
  base.translate(0, 0.03, 0);
  const body = new THREE.CylinderGeometry(0.06, 0.17, 0.68, 10);
  body.translate(0, 0.40, 0);
  const stripe1 = new THREE.CylinderGeometry(0.115, 0.135, 0.12, 10);
  stripe1.translate(0, 0.34, 0);
  const stripe2 = new THREE.CylinderGeometry(0.088, 0.105, 0.10, 10);
  stripe2.translate(0, 0.54, 0);
  const coneGeo = makeColoredGeo([
    { geo: base, color: 0x1e2228 },
    { geo: body, color: 0xff5a1f },
    { geo: stripe1, color: 0xf4f7fa },
    { geo: stripe2, color: 0xf4f7fa },
  ]);

  // 2. A-frame metal barrier with yellow/black chevron hazard board.
  const legL = new THREE.BoxGeometry(0.08, 1.05, 0.55);
  legL.translate(-0.78, 0.525, 0);
  const legR = new THREE.BoxGeometry(0.08, 1.05, 0.55);
  legR.translate(0.78, 0.525, 0);
  const plank = new THREE.BoxGeometry(1.72, 0.32, 0.09);
  plank.translate(0, 0.78, 0);
  const band = new THREE.BoxGeometry(1.66, 0.12, 0.105);
  band.translate(0, 0.78, 0);
  const barrierGeo = makeColoredGeo([
    { geo: legL, color: 0x8b95a5 },
    { geo: legR, color: 0x8b95a5 },
    { geo: plank, color: 0xf5b700 },
    { geo: band, color: 0x1c2026 },
  ]);

  // 3. Plain "POLIS / SEKATAN JALAN" signboard mounted above barrier.
  const signGeo = new THREE.PlaneGeometry(1.36, 0.68);
  const signTex = makeRoadblockSignTexture();

  // 4. Warning beacon dome.
  const beaconGeo = new THREE.BoxGeometry(0.16, 0.16, 0.16);

  const vColMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.14 });
  const signMat = new THREE.MeshBasicMaterial({ map: signTex ?? undefined, side: THREE.DoubleSide });
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

  const makeInst = (geo: THREE.BufferGeometry, mat: THREE.Material, count: number) => {
    const m = new THREE.InstancedMesh(geo, mat, count);
    m.frustumCulled = false;
    m.count = 0;
    m.visible = false;
    group.add(m);
    return m;
  };

  const coneInst = makeInst(coneGeo, vColMat, 32);
  const barrierInst = makeInst(barrierGeo, vColMat, 8);
  const signInst = makeInst(signGeo, signMat, 8);
  const beaconInst = makeInst(beaconGeo, beaconMat, 16);

  const mTmp = new THREE.Matrix4();
  const qTmp = new THREE.Quaternion();
  const vPos = new THREE.Vector3();
  const vOne = new THREE.Vector3(1, 1, 1);
  const yAxis = new THREE.Vector3(0, 1, 0);
  const amberOn = new THREE.Color(0xff9f1c);
  const amberOff = new THREE.Color(0x55330a);
  const redOn = new THREE.Color(0xff2026);

  function sync(rb: RoadblockState, time: number): void {
    if (!rb.active) {
      coneInst.count = 0;
      coneInst.visible = false;
      barrierInst.count = 0;
      barrierInst.visible = false;
      signInst.count = 0;
      signInst.visible = false;
      beaconInst.count = 0;
      beaconInst.visible = false;
      return;
    }

    let cc = 0;
    let bc = 0;
    let sc = 0;
    let lc = 0;
    const flash = Math.floor(time * 5) % 2 === 0;
    qTmp.setFromAxisAngle(yAxis, rb.heading);

    for (let i = 0; i < rb.obstacles.length; i++) {
      const obs = rb.obstacles[i];
      // Large footprints (> 1.4 m halfL) are patrol cars rendered via FleetRenderer, not cones.
      if (obs.halfL > 1.4) continue;

      const isBarrier = obs.halfW >= 0.7;
      vPos.set(obs.x, obs.y ?? rb.y, obs.z);
      qTmp.setFromAxisAngle(yAxis, obs.heading);
      mTmp.compose(vPos, qTmp, vOne);

      if (isBarrier && bc < 8) {
        barrierInst.setMatrixAt(bc++, mTmp);
        if (sc < 8) {
          vPos.set(obs.x, (obs.y ?? rb.y) + 1.32, obs.z);
          mTmp.compose(vPos, qTmp, vOne);
          signInst.setMatrixAt(sc++, mTmp);
        }
        if (lc < 16) {
          vPos.set(obs.x, (obs.y ?? rb.y) + 1.72, obs.z);
          mTmp.compose(vPos, qTmp, vOne);
          beaconInst.setMatrixAt(lc, mTmp);
          beaconInst.setColorAt(lc, flash ? redOn : amberOn);
          lc++;
        }
      } else if (cc < 32) {
        coneInst.setMatrixAt(cc++, mTmp);
        if (lc < 16 && i % 2 === 0) {
          vPos.set(obs.x, (obs.y ?? rb.y) + 0.82, obs.z);
          mTmp.compose(vPos, qTmp, vOne);
          beaconInst.setMatrixAt(lc, mTmp);
          beaconInst.setColorAt(lc, flash ? amberOn : amberOff);
          lc++;
        }
      }
    }

    const pairs: Array<[THREE.InstancedMesh, number]> = [
      [coneInst, cc],
      [barrierInst, bc],
      [signInst, sc],
      [beaconInst, lc],
    ];
    for (const [mesh, count] of pairs) {
      mesh.count = count;
      mesh.visible = count > 0;
      if (count > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  function dispose(): void {
    scene.remove(group);
    coneGeo.dispose();
    barrierGeo.dispose();
    signGeo.dispose();
    beaconGeo.dispose();
    vColMat.dispose();
    signMat.dispose();
    beaconMat.dispose();
    signTex?.dispose();
  }

  return { group, sync, dispose };
}

function edgeLen(edge: RoadEdge): number {
  let len = 0;
  for (let i = 0; i < edge.pts.length - 1; i++) {
    len += Math.hypot(edge.pts[i + 1][0] - edge.pts[i][0], edge.pts[i + 1][2] - edge.pts[i][2]);
  }
  return len;
}

// Manages AES speed cameras, 0 to 3 star Polis Trafik heat/pursuits, and Star 3 roadblocks.
export function createLaw(g: LawHost): LawSystem {
  const units: TrafficCar[] = [];
  const roadblockCars: FleetVehicle[] = [];
  const camCooldowns = new Map<string, number>();
  const pushHit: PushHit = { nx: 0, nz: 0, depth: 0, kind: 'building' };
  const edgeMap = new Map<number, RoadEdge>();
  const nodeAdj = new Map<number, RoadEdge[]>();

  for (const edge of g.world.city.edges) {
    if (edge.pts.length < 2) continue;
    edgeMap.set(edge.id, edge);
    let la = nodeAdj.get(edge.a);
    if (!la) {
      la = [];
      nodeAdj.set(edge.a, la);
    }
    la.push(edge);
    let lb = nodeAdj.get(edge.b);
    if (!lb) {
      lb = [];
      nodeAdj.set(edge.b, lb);
    }
    lb.push(edge);
  }

  const shouldRenderUnits = Boolean(g.scene) && g.renderUnits !== false;
  const fleetRenderer: FleetRenderer | null = shouldRenderUnits && g.scene
    ? createFleetRenderer(g.scene, { ...g.quality, trafficCap: 8 })
    : null;
  const rbRenderer: RoadblockRenderer | null = g.scene ? createRoadblockRenderer(g.scene) : null;

  const roadblock: RoadblockState = {
    active: false,
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
    gapOffset: 0,
    gapWidth: ROADBLOCK_GAP_WIDTH,
    obstacles: [],
  };

  let heatVal = 0;
  let heat: 0 | 1 | 2 | 3 = 0;
  let fines = 0;
  let heatCooldown = EVASION_COOLDOWN_S;
  let subHeatIdleS = 0;
  let bustedTimer = 0;
  let stuntHeatCd = 0;
  let nextUnitId = 9000;
  let internalClock = 0;
  let prevPx = g.playerPos.x;
  let prevPz = g.playerPos.z;
  let brokeErrandActive = false;
  let brokeErrandProgress = 0;

  function setHeatLevel(nextRaw: number, reason?: string): void {
    heatVal = clamp(nextRaw, 0, 3);
    const nextInt = clamp(Math.floor(heatVal + 1e-6), 0, 3) as 0 | 1 | 2 | 3;
    if (nextInt !== heat) {
      const prev = heat;
      heat = nextInt;
      if (nextInt > prev) {
        heatCooldown = EVASION_COOLDOWN_S;
      }
      g.events.emit('law:heat', { heat: nextInt, prev, reason });
    }
  }

  function addHeat(amount: number, reason?: string): void {
    if (amount <= 0) return;
    subHeatIdleS = 0;
    setHeatLevel(heatVal + amount, reason);
    heatCooldown = EVASION_COOLDOWN_S;
  }

  function clearPursuit(): void {
    units.length = 0;
    roadblock.active = false;
    roadblock.obstacles = [];
    roadblockCars.length = 0;
    bustedTimer = 0;
  }

  function spawnPursuitUnit(kind: 'polis_bike' | 'polis_mpv', idx: number): void {
    const heading = g.bike?.heading ?? 0;
    const dist = 30 + idx * 14;
    const spread = (idx % 2 === 0 ? 1 : -1) * (idx === 0 ? 0 : 4.5);
    const ux = g.playerPos.x - Math.sin(heading) * dist + Math.cos(heading) * spread;
    const uz = g.playerPos.z - Math.cos(heading) * dist - Math.sin(heading) * spread;
    const uy = g.world.groundY(ux, uz, g.playerPos.y);

    units.push({
      id: nextUnitId++,
      kind,
      x: ux,
      y: uy,
      z: uz,
      vx: 0,
      vz: 0,
      heading,
      speed: 14,
      targetSpeed: 28,
      edgeId: -1,
      s: 0,
      lane: 0,
      dir: 1,
      halfW: kind === 'polis_mpv' ? 0.92 : 0.42,
      halfL: kind === 'polis_mpv' ? 2.30 : 1.02,
      color: 0xf4f6f9,
      honkCooldown: 0,
    });
  }

  function syncUnitCount(): void {
    const targetCount = heat === 0 ? 0 : heat === 1 ? 1 : 3;
    while (units.length < targetCount) {
      const idx = units.length;
      const kind: 'polis_bike' | 'polis_mpv' = idx === 1 ? 'polis_mpv' : 'polis_bike';
      spawnPursuitUnit(kind, idx);
    }
    if (units.length > targetCount) {
      units.length = targetCount;
    }
  }

  // Walks forward along connected road edges ~95 m ahead to pick a clean Sekatan Jalan Raya site.
  function computeRoadblockSite(): { x: number; y: number; z: number; heading: number; width: number } {
    const baseHeading = g.bike?.heading ?? 0;
    const match = g.world.nearestEdge(g.playerPos.x, g.playerPos.z, 36, g.playerPos.y);
    if (!match) {
      const x = clamp(g.playerPos.x + Math.sin(baseHeading) * ROADBLOCK_AHEAD_M, g.world.bounds.minX + 10, g.world.bounds.maxX - 10);
      const z = clamp(g.playerPos.z + Math.cos(baseHeading) * ROADBLOCK_AHEAD_M, g.world.bounds.minZ + 10, g.world.bounds.maxZ - 10);
      return { x, y: g.world.groundY(x, z, g.playerPos.y), z, heading: baseHeading, width: 14 };
    }

    const fwdX = Math.sin(baseHeading);
    const fwdZ = Math.cos(baseHeading);
    let curEdge = match.edge;
    let dir: 1 | -1 = fwdX * match.tx + fwdZ * match.tz >= 0 ? 1 : -1;
    let curLen = edgeLen(curEdge);
    let curS = match.s;
    let remaining = ROADBLOCK_AHEAD_M;

    for (let hop = 0; hop < 4; hop++) {
      const avail = dir === 1 ? curLen - curS : curS;
      if (remaining <= avail) {
        const targetS = dir === 1 ? curS + remaining : curS - remaining;
        // Sample directly along curEdge so crossing streets cannot hijack roadblock orientation.
        const c = sampleEdgeCenter(curEdge, targetS, dir);
        return { x: c.x, y: c.y, z: c.z, heading: Math.atan2(c.tx, c.tz), width: Math.max(10, curEdge.width) };
      }

      remaining -= avail;
      const curSample = sampleEdgeCenter(curEdge, dir === 1 ? curLen : 0, dir);
      const exitNode = dir === 1 ? curEdge.b : curEdge.a;
      const adj = nodeAdj.get(exitNode) ?? [];

      // Choose the straightest valid continuation edge honoring oneway direction.
      let bestNext: { edge: RoadEdge; dir: 1 | -1; dot: number } | null = null;
      for (const candidate of adj) {
        if (candidate.id === curEdge.id) continue;
        let candDir: 1 | -1 | 0 = 0;
        if (candidate.a === exitNode) candDir = 1;
        else if (candidate.b === exitNode && !candidate.oneway && candidate.lanesB > 0) candDir = -1;
        if (candDir === 0) continue;
        const candStartS = candDir === 1 ? 0 : edgeLen(candidate);
        const candTan = sampleEdgeCenter(candidate, candStartS, candDir);
        const dot = candTan.tx * curSample.tx + candTan.tz * curSample.tz;
        if (!bestNext || dot > bestNext.dot) {
          bestNext = { edge: candidate, dir: candDir, dot };
        }
      }

      if (!bestNext) {
        // Clamp right before dead-end node directly along curEdge.
        const endS = dir === 1 ? Math.max(2, curLen - 4) : Math.min(curLen - 2, 4);
        const c = sampleEdgeCenter(curEdge, endS, dir);
        return { x: c.x, y: c.y, z: c.z, heading: Math.atan2(c.tx, c.tz), width: Math.max(10, curEdge.width) };
      }
      curEdge = bestNext.edge;
      curLen = edgeLen(curEdge);
      dir = bestNext.dir;
      curS = dir === 1 ? 0 : curLen;
    }

    return { x: match.x, y: match.y, z: match.z, heading: baseHeading, width: Math.max(10, match.edge.width) };
  }

  function buildRoadblock(): void {
    const site = computeRoadblockSite();
    const roadW = Math.max(10, site.width);
    const halfRoad = roadW * 0.5;
    const gapWidth = ROADBLOCK_GAP_WIDTH;
    const gapOffset = Math.min(2.0, roadW * 0.16);
    const gapMin = gapOffset - gapWidth * 0.5;
    const gapMax = gapOffset + gapWidth * 0.5;

    // Cross-road right axis perpendicular to travel heading.
    const rx = -Math.cos(site.heading);
    const rz = Math.sin(site.heading);
    const obstacles: BikeObstacle[] = [];
    roadblockCars.length = 0;

    let oid = 95000;
    const addObs = (latOffset: number, fwdOffset: number, halfW: number, halfL: number, heading: number) => {
      const ox = site.x + rx * latOffset + Math.sin(site.heading) * fwdOffset;
      const oz = site.z + rz * latOffset + Math.cos(site.heading) * fwdOffset;
      obstacles.push({
        id: oid++,
        x: ox,
        y: site.y,
        z: oz,
        halfW,
        halfL,
        heading,
        speed: 0,
      });
    };

    // Place left-side patrol MPV angled sideways well clear of gapMin.
    const leftAvail = gapMin + halfRoad;
    if (leftAvail >= 4.4) {
      const carCenter = gapMin - 2.45;
      addObs(carCenter, -2.0, 0.92, 2.15, site.heading + Math.PI * 0.5);
      roadblockCars.push({
        id: oid - 1,
        kind: 'polis_mpv',
        x: obstacles[obstacles.length - 1].x,
        y: site.y,
        z: obstacles[obstacles.length - 1].z,
        heading: site.heading + Math.PI * 0.5,
        speed: 0,
        halfW: 0.92,
        halfL: 2.15,
        color: 0xf4f6f9,
        siren: true,
      });
    } else {
      const carCenter = -halfRoad + 1.05;
      addObs(carCenter, -2.0, 0.92, 2.15, site.heading);
      roadblockCars.push({
        id: oid - 1,
        kind: 'polis_mpv',
        x: obstacles[obstacles.length - 1].x,
        y: site.y,
        z: obstacles[obstacles.length - 1].z,
        heading: site.heading,
        speed: 0,
        halfW: 0.92,
        halfL: 2.15,
        color: 0xf4f6f9,
        siren: true,
      });
    }

    // Place right-side patrol MPV strictly clear of gapMax.
    const rightAvail = halfRoad - gapMax;
    if (rightAvail >= 4.5) {
      const carCenter = gapMax + 2.45;
      addObs(carCenter, -2.0, 0.92, 2.15, site.heading + Math.PI * 0.5);
      roadblockCars.push({
        id: oid - 1,
        kind: 'polis_mpv',
        x: obstacles[obstacles.length - 1].x,
        y: site.y,
        z: obstacles[obstacles.length - 1].z,
        heading: site.heading + Math.PI * 0.5,
        speed: 0,
        halfW: 0.92,
        halfL: 2.15,
        color: 0xf4f6f9,
        siren: true,
      });
    } else {
      const carCenter = gapMax + 1.1;
      addObs(carCenter, -2.0, 0.92, 2.15, site.heading);
      roadblockCars.push({
        id: oid - 1,
        kind: 'polis_mpv',
        x: obstacles[obstacles.length - 1].x,
        y: site.y,
        z: obstacles[obstacles.length - 1].z,
        heading: site.heading,
        speed: 0,
        halfW: 0.92,
        halfL: 2.15,
        color: 0xf4f6f9,
        siren: true,
      });
    }

    // Place A-frame "POLIS / SEKATAN JALAN" barrier left of the kapcai escape gap.
    if (gapMin - (-halfRoad) >= 2.2) {
      addObs(gapMin - 1.25, 0.9, 0.86, 0.28, site.heading);
    }

    // Line bright orange traffic cones along the cross-road axis while strictly preserving gapMin..gapMax.
    for (let off = -halfRoad + 0.5; off <= halfRoad - 0.5; off += 1.15) {
      const edgePad = 0.30;
      if (off + edgePad > gapMin && off - edgePad < gapMax) continue;
      addObs(off, 0.25, 0.26, 0.26, site.heading);
    }
    // Explicit funnel cones framing the exact kapcai escape slot.
    addObs(gapMin - 0.30, 0.25, 0.26, 0.26, site.heading);
    addObs(gapMax + 0.30, 0.25, 0.26, 0.26, site.heading);

    roadblock.active = true;
    roadblock.x = site.x;
    roadblock.y = site.y;
    roadblock.z = site.z;
    roadblock.heading = site.heading;
    roadblock.gapOffset = gapOffset;
    roadblock.gapWidth = gapWidth;
    roadblock.obstacles = obstacles;
  }

  function nearestPolisDistance(): number {
    let best = Infinity;
    const px = g.playerPos.x;
    const pz = g.playerPos.z;
    for (let i = 0; i < units.length; i++) {
      const d = Math.hypot(units[i].x - px, units[i].z - pz);
      if (d < best) best = d;
    }
    if (g.traffic) {
      for (let i = 0; i < g.traffic.cars.length; i++) {
        const c = g.traffic.cars[i];
        if (c.kind === 'polis_bike' || c.kind === 'polis_mpv') {
          const d = Math.hypot(c.x - px, c.z - pz);
          if (d < best) best = d;
        }
      }
    }
    return best;
  }

  // Listen to bumps so ramming traffic or pedestrians raises suspicion/heat.
  const unsubBump = g.events.on('bike:bump', (evt) => {
    if (evt.kind === 'ped') {
      const near = nearestPolisDistance() < STUNT_WATCH_DIST_M;
      addHeat(near ? 1.0 : 0.6, 'ped_bump');
    } else if (evt.kind === 'traffic' && evt.strength > 0.35) {
      const near = nearestPolisDistance() < STUNT_WATCH_DIST_M;
      addHeat(near ? 1.0 : 0.5, 'traffic_bump');
    }
  });

  function update(rawDt: number, explicitTime?: number): void {
    const dt = clamp(rawDt, 0, 0.25);
    internalClock += dt;
    const simTime = explicitTime ?? internalClock;

    const px = g.playerPos.x;
    const pz = g.playerPos.z;
    const moveDx = px - prevPx;
    const moveDz = pz - prevPz;
    const estSpeed = dt > 1e-4 ? Math.hypot(moveDx, moveDz) / dt : 0;
    const kmh = g.bike ? g.bike.kmh : estSpeed * 3.6;
    const riderHeading = g.bike
      ? g.bike.heading
      : estSpeed > 0.5
        ? Math.atan2(moveDx, moveDz)
        : null;
    prevPx = px;
    prevPz = pz;

    // Tick per-camera cooldowns using elapsed simulation time.
    for (const [id, readyAt] of camCooldowns) {
      if (simTime >= readyAt || simTime < readyAt - AES_COOLDOWN_S - 1) {
        camCooldowns.delete(id);
      }
    }
    if (stuntHeatCd > 0) stuntHeatCd = Math.max(0, stuntHeatCd - dt);

    // 1. Check AES Speed Cameras (only flash riders traveling in the camera's carriageway direction).
    const cameras = g.world.city.cameras;
    for (let i = 0; i < cameras.length; i++) {
      const cam = cameras[i];
      if (camCooldowns.has(cam.id)) continue;
      if (riderHeading === null) continue;
      if (Math.cos(wrapAngle(riderHeading - cam.heading)) <= 0.25) continue;
      const dist = Math.hypot(px - cam.x, pz - cam.z);
      if (dist <= AES_TRIGGER_RADIUS && kmh > cam.speed + 10) {
        camCooldowns.set(cam.id, simTime + AES_COOLDOWN_S);
        const over = kmh - cam.speed;
        const fine = Math.round(150 + Math.min(300, Math.floor(over / 10) * 50));
        fines += fine;
        g.events.emit('law:flash', {
          cameraId: cam.id,
          speed: Math.round(kmh),
          limit: cam.speed,
          fine,
          street: cam.name ?? 'Jalan KL',
        });
        addHeat(1, 'aes');
      }
    }

    // 2. Watch for wheelie / Superman stunts performed near any Polis unit.
    if (g.bike && (g.bike.wheelie || g.bike.superman) && stuntHeatCd <= 0) {
      if (nearestPolisDistance() <= STUNT_WATCH_DIST_M) {
        stuntHeatCd = STUNT_HEAT_COOLDOWN_S;
        addHeat(1, 'stunt');
      }
    }

    // 3. Synchronize pursuit unit count and Star 3 roadblock.
    syncUnitCount();
    if (heat === 3 && !roadblock.active) {
      buildRoadblock();
    } else if (heat < 3 && roadblock.active) {
      roadblock.active = false;
      roadblock.obstacles = [];
      roadblockCars.length = 0;
    }

    // 4. Move active pursuit units (drop lock to slow search if player broke > 85 m away).
    let minUnitDist = Infinity;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      const dx = px - u.x;
      const dz = pz - u.z;
      const dist = Math.hypot(dx, dz);
      if (dist < minUnitDist) minUnitDist = dist;

      if (dist <= EVASION_DIST_M) {
        const maxChaseV = heat === 1 ? 25 : heat === 2 ? 31 : 34;
        const desiredHeading = Math.atan2(dx, dz);
        const dh = wrapAngle(desiredHeading - u.heading);
        u.heading = wrapAngle(u.heading + dh * (1 - Math.exp(-5.0 * dt)));
        const chaseV = dist > 9 ? maxChaseV : Math.max(4, maxChaseV * (dist / 10));
        u.speed = chaseV;
      } else {
        // Player broke sight (> 85 m): patrol slows to search cruise rather than homing infinitely.
        u.speed = Math.max(4, u.speed * Math.exp(-1.5 * dt));
      }

      u.vx = Math.sin(u.heading) * u.speed;
      u.vz = Math.cos(u.heading) * u.speed;
      u.x += u.vx * dt;
      u.z += u.vz * dt;
      if (g.world.pushOut(u.x, u.z, u.y, u.halfW + 0.2, pushHit)) {
        u.x += pushHit.nx * pushHit.depth;
        u.z += pushHit.nz * pushHit.depth;
      }
      u.y = g.world.groundY(u.x, u.z, u.y);
    }

    // 5. Decay stale fractional heat (< 1 star) after grace window, plus evasion cooldown and busted check.
    if (heat === 0 && heatVal > 0) {
      subHeatIdleS += dt;
      if (subHeatIdleS >= SUB_HEAT_GRACE_S) {
        heatVal = Math.max(0, heatVal - SUB_HEAT_DECAY_PER_S * dt);
        if (heatVal === 0) subHeatIdleS = 0;
      }
    }
    if (heat > 0) {
      if (units.length === 0 || minUnitDist > EVASION_DIST_M) {
        heatCooldown = Math.max(0, heatCooldown - dt);
        if (heatCooldown <= 0) {
          const prev = heat;
          heatVal = 0;
          heat = 0;
          heatCooldown = EVASION_COOLDOWN_S;
          clearPursuit();
          g.events.emit('law:heat', { heat: 0, prev, reason: 'evaded' });
        }
      } else {
        heatCooldown = EVASION_COOLDOWN_S;
        if (kmh < 4 && minUnitDist <= BUST_DIST_M) {
          bustedTimer += dt;
          if (bustedTimer >= BUST_HOLD_S) {
            const bustFine = Math.max(fines, 150);
            fines = bustFine;
            const prev = heat;
            heatVal = 0;
            heat = 0;
            clearPursuit();
            g.events.emit('law:heat', { heat: 0, prev, reason: 'busted' });
            g.events.emit('law:busted', { fine: bustFine, brokeErrand: brokeErrandActive });
          }
        } else {
          bustedTimer = Math.max(0, bustedTimer - dt * 1.5);
        }
      }
    }

    // Sync visuals if scene renderers exist.
    if (fleetRenderer) {
      const renderList: FleetVehicle[] = units.map((u) => ({
        id: u.id,
        kind: u.kind,
        x: u.x,
        y: u.y,
        z: u.z,
        heading: u.heading,
        speed: u.speed,
        halfW: u.halfW,
        halfL: u.halfL,
        color: u.color,
        siren: true,
        brake: u.speed < 3,
      }));
      for (const rc of roadblockCars) renderList.push(rc);
      fleetRenderer.sync(renderList, simTime);
    }
    rbRenderer?.sync(roadblock, simTime);
  }

  function payOrErrand(walletRm: number): { paid: number; errandStarted: boolean } {
    const due = Math.max(0, Math.round(fines));
    if (due === 0) return { paid: 0, errandStarted: false };
    if (walletRm >= due) {
      fines = 0;
      brokeErrandActive = false;
      brokeErrandProgress = 0;
      return { paid: due, errandStarted: false };
    }
    brokeErrandActive = true;
    brokeErrandProgress = 0;
    g.events.emit('job:start', { kind: 'errand', title: 'Susun Kon / Roadside Errand' });
    return { paid: 0, errandStarted: true };
  }

  function completeErrandStep(rawDt: number): boolean {
    if (!brokeErrandActive) return false;
    brokeErrandProgress = clamp(brokeErrandProgress + Math.max(0, rawDt) / 8.0, 0, 1);
    if (brokeErrandProgress >= 1) {
      brokeErrandActive = false;
      fines = 0;
      g.events.emit('job:done', { kind: 'errand', success: true, reward: 0 });
      return true;
    }
    return false;
  }

  function dispose(): void {
    unsubBump();
    fleetRenderer?.dispose();
    rbRenderer?.dispose();
    clearPursuit();
  }

  return {
    get heat() {
      return heat;
    },
    get fines() {
      return fines;
    },
    get heatCooldown() {
      return heatCooldown;
    },
    units,
    roadblock,
    get roadblockActive() {
      return roadblock.active;
    },
    get brokeErrandActive() {
      return brokeErrandActive;
    },
    get brokeErrandProgress() {
      return brokeErrandProgress;
    },
    update,
    addHeat,
    payOrErrand,
    completeErrandStep,
    dispose,
  };
}
