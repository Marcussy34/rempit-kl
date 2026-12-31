import type * as THREE from 'three';
import { createPedRenderer, type PedActor, type PedRenderer } from '../actors/peds.ts';
import type { EventBus } from '../core/events.ts';
import { clamp, damp, wrapAngle } from '../core/shared.ts';
import type {
  BikeState,
  PushHit,
  QualityConfig,
  RoadEdge,
  Vec3,
  WorldApi,
  ZebraCrossing,
} from '../core/types.ts';

export interface PedHost {
  world: WorldApi;
  events: EventBus;
  quality: QualityConfig;
  scene?: THREE.Scene;
  playerPos: Vec3;
  bike?: BikeState;
}

export interface PedSystem {
  peds: PedActor[];
  update(dt: number, time?: number): void;
  dispose(): void;
}

interface PedEdgeInfo {
  edge: RoadEdge;
  segLens: number[];
  cumLens: number[];
  totalLen: number;
  minS: number;
  maxS: number;
}

interface PedMeta {
  edgeId: number;
  s: number;
  lateral: number;
  side: 1 | -1;
  dir: 1 | -1;
  walkSpeed: number;
  crossingSpec: ZebraCrossing | null;
  crossPhase: 'wait' | 'stride';
  crossT: number;
  crossDir: 1 | -1;
  crossLaneOff: number;
  waitCooldown: number;
  scoldCooldown: number;
  dodgeVx: number;
  dodgeVz: number;
  baseState: 'walk' | 'cross';
  lastX: number;
  lastZ: number;
  freeHold: boolean;
}

// Natural Malaysian streetwear and batik shirt palette (maroon, emerald, navy, cream, terracotta, sage, slate, mustard).
const SHIRT_PALETTE = [
  0x7a2c38,
  0x236854,
  0x253b5e,
  0xe4dccb,
  0xa8563f,
  0x46627d,
  0x9a5c6c,
  0xb28b3c,
  0x363c46,
  0x536e5c,
];
const PANTS_PALETTE = [0x242b36, 0x354254, 0x473d37, 0x1e222a, 0x555d66];
const SKIN_PALETTE = [0xd9a882, 0xc7926b, 0xa87653, 0xe3be9e];

const SCOLD_LINES = [
  { lineId: 'scold_slow', speaker: 'Mak Cik', text: 'Eh dik, perlahan sikit lah!', en: 'Hey kid, slow down a bit!' },
  { lineId: 'scold_mata', speaker: 'Pak Cik', text: 'Hoi, mata letak mana ni?', en: 'Hey, where are you looking?' },
  { lineId: 'scold_tehtarik', speaker: 'Abang Office', text: 'Alamak, hampir tumpah teh tarik!', en: 'Oh no, almost spilled my teh tarik!' },
  { lineId: 'scold_zebra', speaker: 'Kakak', text: 'Lintasan belang ni bro, bagi jalan!', en: 'This is a crosswalk bro, give way!' },
  { lineId: 'scold_careful', speaker: 'Adik', text: 'Woi hati-hati sikit bang!', en: 'Whoa be careful bro!' },
  { lineId: 'scold_nasilemak', speaker: 'Uncle', text: 'Aiyo, nasib tak terbalik nasi lemak!', en: 'Oh man, lucky my nasi lemak stayed upright!' },
];

const CROSS_ROAD_Y = 0.02;
const CROSS_KERB_SETBACK = 0.40;
const SPAWN_RADIUS = 135;
const SCOLD_COOLDOWN_S = 4.5;

function buildPedEdgeInfo(edge: RoadEdge, junctionNodes: Set<number>): PedEdgeInfo {
  const segLens: number[] = [];
  const cumLens: number[] = [0];
  let total = 0;
  for (let i = 0; i < edge.pts.length - 1; i++) {
    const len = Math.hypot(edge.pts[i + 1][0] - edge.pts[i][0], edge.pts[i + 1][2] - edge.pts[i][2]);
    segLens.push(len);
    total += len;
    cumLens.push(total);
  }
  // Keep sidewalk strollers behind cross-street intersection asphalt at junction endpoints.
  const juncSetback = Math.max(edge.width * 0.5 + 2.4, 8.5);
  const rawMin = junctionNodes.has(edge.a) ? Math.max(edge.sa ?? 0, juncSetback) : 1.5;
  const rawMax = junctionNodes.has(edge.b) ? total - Math.max(edge.sb ?? 0, juncSetback) : total - 1.5;
  const minS = clamp(rawMin, 1.5, Math.max(1.5, total * 0.45));
  const maxS = clamp(rawMax, minS, Math.max(minS, total - 1.5));
  return { edge, segLens, cumLens, totalLen: total, minS, maxS };
}

function sampleEdgeAt(
  info: PedEdgeInfo,
  s: number,
): { x: number; z: number; tx: number; tz: number } {
  const pts = info.edge.pts;
  const cs = clamp(s, 0, info.totalLen);
  let idx = 0;
  for (let i = 0; i < info.segLens.length; i++) {
    if (cs <= info.cumLens[i + 1] || i === info.segLens.length - 1) {
      idx = i;
      break;
    }
  }
  const len = info.segLens[idx] || 1;
  const t = info.segLens[idx] > 1e-6 ? clamp((cs - info.cumLens[idx]) / len, 0, 1) : 0;
  const p0 = pts[idx];
  const p1 = pts[idx + 1];
  const dx = p1[0] - p0[0];
  const dz = p1[2] - p0[2];
  return {
    x: p0[0] + dx * t,
    z: p0[2] + dz * t,
    tx: dx / len,
    tz: dz / len,
  };
}

// Evaluates world (x, z) along a signalized zebra crossing with sidewalk waiting setback and lane offset.
function sampleCrossingAt(
  c: ZebraCrossing,
  t: number,
  laneOff: number,
): { x: number; z: number; spanLen: number; ax: number; az: number } {
  const dx = c.x1 - c.x0;
  const dz = c.z1 - c.z0;
  const rawLen = Math.hypot(dx, dz) || 1;
  const ax = dx / rawLen;
  const az = dz / rawLen;
  // Extend both endpoints slightly further onto raised sidewalks so waiting peds stand cleanly off the kerb.
  const sx0 = c.x0 - ax * CROSS_KERB_SETBACK;
  const sz0 = c.z0 - az * CROSS_KERB_SETBACK;
  const sx1 = c.x1 + ax * CROSS_KERB_SETBACK;
  const sz1 = c.z1 + az * CROSS_KERB_SETBACK;
  const spanLen = rawLen + CROSS_KERB_SETBACK * 2;
  // Tangent along the road corridor offsets pedestrians smoothly across the 2.6 m zebra stripe width.
  const rx = Math.sin(c.roadHeading);
  const rz = Math.cos(c.roadHeading);
  const ct = clamp(t, 0, 1);
  return {
    x: sx0 + (sx1 - sx0) * ct + rx * laneOff,
    z: sz0 + (sz1 - sz0) * ct + rz * laneOff,
    spanLen,
    ax,
    az,
  };
}

// Projects a world (x, z) position back onto a zebra crossing axis so post-dodge recovery never teleports.
function projectOntoCrossing(
  c: ZebraCrossing,
  x: number,
  z: number,
): { t: number; laneOff: number } {
  const dx = c.x1 - c.x0;
  const dz = c.z1 - c.z0;
  const rawLen = Math.hypot(dx, dz) || 1;
  const ax = dx / rawLen;
  const az = dz / rawLen;
  const sx0 = c.x0 - ax * CROSS_KERB_SETBACK;
  const sz0 = c.z0 - az * CROSS_KERB_SETBACK;
  const spanLen = rawLen + CROSS_KERB_SETBACK * 2;
  const rx = Math.sin(c.roadHeading);
  const rz = Math.cos(c.roadHeading);
  const ox = x - sx0;
  const oz = z - sz0;
  return {
    t: clamp((ox * ax + oz * az) / Math.max(1e-4, spanLen), 0, 1),
    laneOff: clamp(ox * rx + oz * rz, -3.5, 3.5),
  };
}

// Instanced sidewalk and signalized-crosswalk pedestrians who dodge/tumble comically and scold warmly.
export function createPeds(g: PedHost): PedSystem {
  const peds: PedActor[] = [];
  const metas = new WeakMap<PedActor, PedMeta>();
  const edgeMap = new Map<number, PedEdgeInfo>();
  const validInfos: PedEdgeInfo[] = [];
  const nodeDegree = new Map<number, number>();
  for (const e of g.world.city.edges) {
    if (e.pts.length < 2 || e.elevated) continue;
    nodeDegree.set(e.a, (nodeDegree.get(e.a) ?? 0) + 1);
    nodeDegree.set(e.b, (nodeDegree.get(e.b) ?? 0) + 1);
  }
  const junctionNodes = new Set<number>();
  for (const n of g.world.city.nodes) {
    if (n.junction || n.signal || (nodeDegree.get(n.id) ?? 0) > 2) {
      junctionNodes.add(n.id);
    }
  }
  for (const e of g.world.city.edges) {
    if (e.pts.length < 2 || e.elevated) continue;
    const info = buildPedEdgeInfo(e, junctionNodes);
    if (info.totalLen < 12) continue;
    edgeMap.set(e.id, info);
    validInfos.push(info);
  }
  const renderer: PedRenderer | null = g.scene ? createPedRenderer(g.scene, g.quality) : null;
  const pushHit: PushHit = { nx: 0, nz: 0, depth: 0, kind: 'building' };

  let nextId = 1;
  let rngState = 4242;
  let elapsedClock = 0;
  let prevPx = g.playerPos.x;
  let prevPz = g.playerPos.z;

  function rand(): number {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return rngState / 0xffffffff;
  }

  function getMeta(p: PedActor): PedMeta {
    let m = metas.get(p);
    if (!m) {
      m = {
        edgeId: validInfos[0]?.edge.id ?? -1,
        s: 2,
        lateral: 8,
        side: 1,
        dir: 1,
        walkSpeed: 1.25,
        crossingSpec: null,
        crossPhase: 'wait',
        crossT: 0,
        crossDir: 1,
        crossLaneOff: 0,
        waitCooldown: 0,
        scoldCooldown: 0,
        dodgeVx: 0,
        dodgeVz: 0,
        baseState: 'walk',
        lastX: p.x,
        lastZ: p.z,
        freeHold: true,
      };
      metas.set(p, m);
    }
    return m;
  }

  function emitScold(p: PedActor, m: PedMeta): void {
    if (m.scoldCooldown > 0) return;
    m.scoldCooldown = SCOLD_COOLDOWN_S;
    const line = SCOLD_LINES[p.id % SCOLD_LINES.length];
    g.events.emit('ped:scold', {
      ...line,
      x: p.x,
      z: p.z,
    });
  }

  function spawnNearPlayer(): void {
    if (validInfos.length === 0) return;
    const cap = g.quality.pedCap;
    const px = g.playerPos.x;
    const pz = g.playerPos.z;

    const nearInfos = validInfos.filter((info) => {
      const mid = info.edge.pts[Math.floor(info.edge.pts.length * 0.5)];
      return Math.hypot(mid[0] - px, mid[2] - pz) <= SPAWN_RADIUS;
    });
    const pool = nearInfos.length > 0 ? nearInfos : validInfos;

    // Query signalized zebra crossings near the player; stay purely sidewalk-only when none exist.
    const activeCrossings = g.world.crossingsNear
      ? g.world.crossingsNear(px, pz, SPAWN_RADIUS)
      : [];
    const targetCrossers =
      activeCrossings.length > 0
        ? Math.min(activeCrossings.length * 2, Math.max(1, Math.round(cap * 0.25)))
        : 0;
    let existingCrossers = 0;
    for (const p of peds) {
      if (metas.get(p)?.crossingSpec) existingCrossers++;
    }

    while (peds.length < cap) {
      const wantCrosser = activeCrossings.length > 0 && existingCrossers < targetCrossers;

      if (wantCrosser) {
        const crossing = activeCrossings[existingCrossers % activeCrossings.length];
        existingCrossers++;
        const startAtEnd = rand() > 0.5;
        const crossT = startAtEnd ? 1 : 0;
        const crossDir: 1 | -1 = startAtEnd ? -1 : 1;
        const crossLaneOff = (rand() * 2 - 1) * 0.85;
        const pt = sampleCrossingAt(crossing, crossT, crossLaneOff);
        let x = pt.x;
        let z = pt.z;
        const y = g.world.groundY(x, z, 0);
        if (g.world.pushOut(x, z, y, 0.35, pushHit)) {
          x += pushHit.nx * pushHit.depth;
          z += pushHit.nz * pushHit.depth;
        }
        const finalY = g.world.groundY(x, z, 0);
        const heading = wrapAngle(Math.atan2(pt.ax * crossDir, pt.az * crossDir));

        const ped: PedActor = {
          id: nextId++,
          x,
          y: finalY,
          z,
          heading,
          walkPhase: rand() * Math.PI * 2,
          state: 'walk',
          stateTimer: 0,
          shirtColor: SHIRT_PALETTE[Math.floor(rand() * SHIRT_PALETTE.length)],
          pantsColor: PANTS_PALETTE[Math.floor(rand() * PANTS_PALETTE.length)],
          skinColor: SKIN_PALETTE[Math.floor(rand() * SKIN_PALETTE.length)],
        };
        metas.set(ped, {
          edgeId: -1,
          s: 0,
          lateral: 0,
          side: 1,
          dir: 1,
          walkSpeed: 1.18 + rand() * 0.45,
          crossingSpec: crossing,
          crossPhase: 'wait',
          crossT,
          crossDir,
          crossLaneOff,
          waitCooldown: rand() * 0.6,
          scoldCooldown: 0,
          dodgeVx: 0,
          dodgeVz: 0,
          baseState: 'walk',
          lastX: x,
          lastZ: z,
          freeHold: false,
        });
        peds.push(ped);
        continue;
      }

      // Sidewalk stroller anchored strictly outside the road asphalt corridor and junction boxes.
      const info = pool[Math.floor(rand() * pool.length)];
      const edge = info.edge;
      const spanS = Math.max(0.5, info.maxS - info.minS);
      let s = info.minS + rand() * spanS;
      let side: 1 | -1 = rand() > 0.5 ? 1 : -1;
      const dir: 1 | -1 = rand() > 0.5 ? 1 : -1;
      const offsetMag = edge.width * 0.5 + 1.25 + rand() * 1.25;
      let lateral = side * offsetMag;
      let x = 0;
      let z = 0;
      let sample = sampleEdgeAt(info, s);

      for (let attempt = 0; attempt < 4; attempt++) {
        sample = sampleEdgeAt(info, s);
        const lx = sample.tz;
        const lz = -sample.tx;
        lateral = side * offsetMag;
        x = sample.x + lx * lateral;
        z = sample.z + lz * lateral;
        const yTry = g.world.groundY(x, z, 0);
        if (g.world.pushOut(x, z, yTry, 0.35, pushHit)) {
          x += pushHit.nx * pushHit.depth;
          z += pushHit.nz * pushHit.depth;
        }
        if (g.world.surface(x, z, 0) !== 'road') break;
        // Retry opposite sidewalk or midpoint of the block if a corner or tight wall overlaps asphalt.
        side = side === 1 ? -1 : 1;
        if (attempt >= 1) s = info.minS + spanS * (0.3 + rand() * 0.4);
      }
      const y = g.world.groundY(x, z, 0);
      const heading = Math.atan2(sample.tx * dir, sample.tz * dir);

      const ped: PedActor = {
        id: nextId++,
        x,
        y,
        z,
        heading,
        walkPhase: rand() * Math.PI * 2,
        state: 'walk',
        stateTimer: 0,
        shirtColor: SHIRT_PALETTE[Math.floor(rand() * SHIRT_PALETTE.length)],
        pantsColor: PANTS_PALETTE[Math.floor(rand() * PANTS_PALETTE.length)],
        skinColor: SKIN_PALETTE[Math.floor(rand() * SKIN_PALETTE.length)],
      };
      metas.set(ped, {
        edgeId: edge.id,
        s,
        lateral,
        side,
        dir,
        walkSpeed: 1.05 + rand() * 0.55,
        crossingSpec: null,
        crossPhase: 'wait',
        crossT: 0,
        crossDir: 1,
        crossLaneOff: 0,
        waitCooldown: 0,
        scoldCooldown: 0,
        dodgeVx: 0,
        dodgeVz: 0,
        baseState: 'walk',
        lastX: x,
        lastZ: z,
        freeHold: false,
      });
      peds.push(ped);
    }
  }

  function update(rawDt: number, time?: number): void {
    const dt = clamp(rawDt, 0, 1 / 20);
    elapsedClock += dt;
    const simTime = time !== undefined ? time : elapsedClock;

    if (peds.length < g.quality.pedCap) spawnNearPlayer();

    const px = g.playerPos.x;
    const py = g.bike ? g.bike.y : g.playerPos.y;
    const pz = g.playerPos.z;
    const bikeVx = g.bike ? g.bike.vx : dt > 1e-4 ? (px - prevPx) / dt : 0;
    const bikeVz = g.bike ? g.bike.vz : dt > 1e-4 ? (pz - prevPz) / dt : 0;
    const bikeSpeed = g.bike ? g.bike.speed : Math.hypot(bikeVx, bikeVz);
    prevPx = px;
    prevPz = pz;

    for (let i = 0; i < peds.length; i++) {
      const p = peds[i];
      const m = getMeta(p);
      if (m.scoldCooldown > 0) m.scoldCooldown = Math.max(0, m.scoldCooldown - dt);
      if (m.waitCooldown > 0) m.waitCooldown = Math.max(0, m.waitCooldown - dt);

      // Detect external repositions so tests or scripts can move individual pedestrians cleanly.
      if (Math.hypot(p.x - m.lastX, p.z - m.lastZ) > 1.0) {
        m.crossingSpec = null;
        m.baseState = 'walk';
        const match = g.world.nearestEdge(p.x, p.z, 12, p.y);
        if (match && edgeMap.has(match.edge.id)) {
          m.edgeId = match.edge.id;
          m.s = match.s;
          const lx = match.tz;
          const lz = -match.tx;
          const signedLat = (p.x - match.x) * lx + (p.z - match.z) * lz;
          m.side = signedLat >= 0 ? 1 : -1;
          m.lateral = signedLat;
          m.freeHold = false;
        } else {
          m.freeHold = true;
        }
      }

      // Check proximity to rider bike on the same vertical deck (skip overhead flyover riders).
      const dx = p.x - px;
      const dz = p.z - pz;
      const dist = Math.hypot(dx, dz);
      const sameDeck = Math.abs(p.y - py) <= 2.5;

      if (sameDeck && (p.state === 'walk' || p.state === 'cross')) {
        if (dist < 1.15 && bikeSpeed > 1.5) {
          // Harmless slapstick tumble aside; pedestrian always recovers and stays in world.
          p.state = 'tumble';
          p.stateTimer = 1.6;
          const nx = dist > 1e-4 ? dx / dist : 1;
          const nz = dist > 1e-4 ? dz / dist : 0;
          m.dodgeVx = nx * 2.8;
          m.dodgeVz = nz * 2.8;
          p.heading = wrapAngle(Math.atan2(-nx, -nz));
          emitScold(p, m);
          g.events.emit('bike:bump', {
            strength: clamp(bikeSpeed / 22, 0.12, 0.45),
            kind: 'ped',
            x: p.x,
            z: p.z,
          });
        } else if (dist < 3.6 && bikeSpeed > 5.5) {
          // Startled hop clear perpendicular to approaching bike trajectory.
          p.state = 'dodge';
          p.stateTimer = 0.85;
          const bLen = Math.hypot(bikeVx, bikeVz) || 1;
          const bx = bikeVx / bLen;
          const bz = bikeVz / bLen;
          // Choose left or right normal pointing away from the bike centerline.
          const sideSign = dx * -bz + dz * bx >= 0 ? 1 : -1;
          const nx = -bz * sideSign;
          const nz = bx * sideSign;
          m.dodgeVx = nx * 3.1;
          m.dodgeVz = nz * 3.1;
          p.heading = wrapAngle(Math.atan2(-dx, -dz));
          emitScold(p, m);
        }
      }

      if (p.state === 'dodge' || p.state === 'tumble') {
        p.stateTimer -= dt;
        const decay = Math.exp(-3.4 * dt);
        m.dodgeVx *= decay;
        m.dodgeVz *= decay;
        p.x += m.dodgeVx * dt;
        p.z += m.dodgeVz * dt;
        if (g.world.pushOut(p.x, p.z, p.y, 0.35, pushHit)) {
          p.x += pushHit.nx * pushHit.depth;
          p.z += pushHit.nz * pushHit.depth;
        }
        p.y = g.world.surface(p.x, p.z, 0) === 'road' ? CROSS_ROAD_Y : g.world.groundY(p.x, p.z, 0);
        p.walkPhase += dt * 10;
        if (p.stateTimer <= 0) {
          p.stateTimer = 0;
          p.state = m.baseState;
          m.dodgeVx = 0;
          m.dodgeVz = 0;
          if (m.crossingSpec) {
            // Re-project recovered position onto the crossing axis so the next tick continues smoothly without snapping.
            const proj = projectOntoCrossing(m.crossingSpec, p.x, p.z);
            m.crossT = proj.t;
            m.crossLaneOff = proj.laneOff;
            if (m.crossPhase === 'wait' && g.world.surface(p.x, p.z, 0) === 'road') {
              m.crossPhase = 'stride';
              m.crossDir = proj.t < 0.5 ? -1 : 1;
              p.state = 'cross';
              m.baseState = 'cross';
            }
          } else {
            const info = edgeMap.get(m.edgeId);
            if (info && !m.freeHold) {
              const match = g.world.nearestEdge(p.x, p.z, 18, p.y);
              if (match && match.edge.id === m.edgeId) {
                m.s = clamp(match.s, info.minS, info.maxS);
              }
            }
          }
        }
      } else if (m.crossingSpec) {
        const c = m.crossingSpec;
        // Walk phase is green for pedestrians whenever cross-traffic on c.roadHeading has a red signal.
        const roadSignal = g.world.signalState(c.nodeId, c.roadHeading, simTime);
        const walkGreen = roadSignal === 'red';

        if (m.crossPhase === 'wait') {
          const targetLane = clamp(m.crossLaneOff, -1.05, 1.05);
          if (m.crossLaneOff !== targetLane) {
            m.crossLaneOff = damp(m.crossLaneOff, targetLane, 2.2, dt);
          }
          const pt = sampleCrossingAt(c, m.crossT, m.crossLaneOff);
          p.x = pt.x;
          p.z = pt.z;
          let waitY = g.world.groundY(p.x, p.z, 0);
          if (g.world.pushOut(p.x, p.z, waitY, 0.4, pushHit)) {
            p.x += pushHit.nx * pushHit.depth;
            p.z += pushHit.nz * pushHit.depth;
            waitY = g.world.groundY(p.x, p.z, 0);
          }
          p.y = waitY;
          p.heading = wrapAngle(Math.atan2(pt.ax * m.crossDir, pt.az * m.crossDir));
          p.state = 'walk';
          m.baseState = 'walk';
          // Wait cleanly on the raised sidewalk until the pedestrian walk signal turns green.
          if (walkGreen && m.waitCooldown <= 0) {
            m.crossPhase = 'stride';
            p.state = 'cross';
            m.baseState = 'cross';
          }
        } else {
          // Hurry briskly across if traffic signal changes mid-crossing.
          const strideSpeed = walkGreen ? m.walkSpeed : m.walkSpeed * 1.45;
          const targetLane = clamp(m.crossLaneOff, -1.05, 1.05);
          if (m.crossLaneOff !== targetLane) {
            m.crossLaneOff = damp(m.crossLaneOff, targetLane, 2.2, dt);
          }
          const probe = sampleCrossingAt(c, m.crossT, m.crossLaneOff);
          m.crossT += m.crossDir * (strideSpeed / Math.max(4.0, probe.spanLen)) * dt;
          p.walkPhase += strideSpeed * 4.4 * dt;

          if (m.crossT >= 1 || m.crossT <= 0) {
            m.crossT = clamp(m.crossT, 0, 1);
            m.crossDir = m.crossDir === 1 ? -1 : 1;
            m.crossPhase = 'wait';
            m.waitCooldown = 1.6 + rand() * 2.0;
            p.state = 'walk';
            m.baseState = 'walk';
          } else {
            p.state = 'cross';
            m.baseState = 'cross';
          }

          const pt = sampleCrossingAt(c, m.crossT, m.crossLaneOff);
          p.x = pt.x;
          p.z = pt.z;
          let strideY = g.world.surface(p.x, p.z, 0) === 'road' ? CROSS_ROAD_Y : g.world.groundY(p.x, p.z, 0);
          if (g.world.pushOut(p.x, p.z, strideY, 0.4, pushHit)) {
            p.x += pushHit.nx * pushHit.depth;
            p.z += pushHit.nz * pushHit.depth;
            strideY = g.world.surface(p.x, p.z, 0) === 'road' ? CROSS_ROAD_Y : g.world.groundY(p.x, p.z, 0);
          }
          p.y = strideY;
          p.heading = wrapAngle(Math.atan2(pt.ax * m.crossDir, pt.az * m.crossDir));
        }
      } else {
        p.walkPhase += m.walkSpeed * 4.4 * dt;
        const info = edgeMap.get(m.edgeId);
        if (info && !m.freeHold) {
          // Walk strictly along the road edge sidewalk polyline between intersection setbacks.
          const minS = info.minS;
          const maxS = info.maxS;
          let nextS = m.s + m.dir * m.walkSpeed * dt;
          if (nextS >= maxS) {
            nextS = maxS;
            m.dir = -1;
          } else if (nextS <= minS) {
            nextS = minS;
            m.dir = 1;
          }
          const sample = sampleEdgeAt(info, nextS);
          const lx = sample.tz;
          const lz = -sample.tx;
          let nx = sample.x + lx * m.lateral;
          let nz = sample.z + lz * m.lateral;
          if (g.world.pushOut(nx, nz, g.world.groundY(nx, nz, 0), 0.35, pushHit)) {
            nx += pushHit.nx * pushHit.depth;
            nz += pushHit.nz * pushHit.depth;
          }
          // If stepping forward would enter cross-street road asphalt, reverse cleanly on the sidewalk.
          if (g.world.surface(nx, nz, 0) === 'road' && g.world.surface(p.x, p.z, 0) !== 'road') {
            m.dir = m.dir === 1 ? -1 : 1;
          } else {
            m.s = nextS;
            p.x = nx;
            p.z = nz;
          }
          p.heading = wrapAngle(Math.atan2(sample.tx * m.dir, sample.tz * m.dir));
          p.y = g.world.groundY(p.x, p.z, 0);
        }
      }

      m.lastX = p.x;
      m.lastZ = p.z;
    }

    renderer?.sync(peds);
  }

  function dispose(): void {
    renderer?.dispose();
    peds.length = 0;
  }

  spawnNearPlayer();
  renderer?.sync(peds);

  return { peds, update, dispose };
}
