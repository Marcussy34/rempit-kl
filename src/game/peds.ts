import type * as THREE from 'three';
import { createPedRenderer, type PedActor, type PedRenderer } from '../actors/peds.ts';
import type { EventBus } from '../core/events.ts';
import { clamp, wrapAngle } from '../core/shared.ts';
import type { BikeState, PushHit, QualityConfig, RoadEdge, Vec3, WorldApi } from '../core/types.ts';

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
}

interface PedMeta {
  edgeId: number;
  s: number;
  lateral: number;
  side: 1 | -1;
  dir: 1 | -1;
  walkSpeed: number;
  crossing: boolean;
  crossT: number;
  crossDir: 1 | -1;
  scoldCooldown: number;
  dodgeVx: number;
  dodgeVz: number;
  baseState: 'walk' | 'cross';
  lastX: number;
  lastZ: number;
  freeHold: boolean;
}

const SHIRT_PALETTE = [0xe86b4a, 0x2b7cb3, 0x2e9c7f, 0xe8b83d, 0xf2f0eb, 0x7d5a9e, 0xd94b68, 0x455a64];
const PANTS_PALETTE = [0x262d38, 0x3b4859, 0x4a403a, 0x1e222a, 0x5c646d];
const SKIN_PALETTE = [0xd9a882, 0xc7926b, 0xa87653, 0xe3be9e];

const SCOLD_LINES = [
  { lineId: 'scold_slow', speaker: 'Mak Cik', text: 'Eh dik, perlahan sikit lah!', en: 'Hey kid, slow down a bit!' },
  { lineId: 'scold_mata', speaker: 'Pak Cik', text: 'Hoi, mata letak mana ni?', en: 'Hey, where are you looking?' },
  { lineId: 'scold_tehtarik', speaker: 'Abang Office', text: 'Alamak, hampir tumpah teh tarik!', en: 'Oh no, almost spilled my teh tarik!' },
  { lineId: 'scold_zebra', speaker: 'Kakak', text: 'Lintasan belang ni bro, bagi jalan!', en: 'This is a crosswalk bro, give way!' },
  { lineId: 'scold_careful', speaker: 'Adik', text: 'Woi hati-hati sikit bang!', en: 'Whoa be careful bro!' },
  { lineId: 'scold_nasilemak', speaker: 'Uncle', text: 'Aiyo, nasib tak terbalik nasi lemak!', en: 'Oh man, lucky my nasi lemak stayed upright!' },
];

const SIDEWALK_Y = 0.18;
const SPAWN_RADIUS = 135;
const SCOLD_COOLDOWN_S = 4.5;

function buildPedEdgeInfo(edge: RoadEdge): PedEdgeInfo {
  const segLens: number[] = [];
  const cumLens: number[] = [0];
  let total = 0;
  for (let i = 0; i < edge.pts.length - 1; i++) {
    const len = Math.hypot(edge.pts[i + 1][0] - edge.pts[i][0], edge.pts[i + 1][2] - edge.pts[i][2]);
    segLens.push(len);
    total += len;
    cumLens.push(total);
  }
  return { edge, segLens, cumLens, totalLen: total };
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

// Instanced sidewalk and crosswalk pedestrians who dodge/tumble comically and scold warmly.
export function createPeds(g: PedHost): PedSystem {
  const peds: PedActor[] = [];
  const metas = new WeakMap<PedActor, PedMeta>();
  const edgeMap = new Map<number, PedEdgeInfo>();
  const validInfos: PedEdgeInfo[] = [];
  for (const e of g.world.city.edges) {
    if (e.pts.length < 2) continue;
    const info = buildPedEdgeInfo(e);
    if (info.totalLen < 12) continue;
    edgeMap.set(e.id, info);
    validInfos.push(info);
  }
  const renderer: PedRenderer | null = g.scene ? createPedRenderer(g.scene, g.quality) : null;
  const pushHit: PushHit = { nx: 0, nz: 0, depth: 0, kind: 'building' };

  let nextId = 1;
  let rngState = 4242;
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
        crossing: false,
        crossT: 0,
        crossDir: 1,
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

    while (peds.length < cap) {
      const info = pool[Math.floor(rand() * pool.length)];
      const edge = info.edge;
      const s = 2 + rand() * Math.max(1, info.totalLen - 4);
      const sample = sampleEdgeAt(info, s);
      // Left normal matches world.ts (+x east, +z south).
      const lx = sample.tz;
      const lz = -sample.tx;

      const side: 1 | -1 = rand() > 0.5 ? 1 : -1;
      const dir: 1 | -1 = rand() > 0.5 ? 1 : -1;
      const isCross = rand() < 0.16;
      const crossT = isCross ? rand() : 0;
      const lateral = isCross
        ? (crossT * 2 - 1) * (edge.width * 0.5 + 1.5)
        : side * (edge.width * 0.5 + 1.5 + rand() * 1.4);

      let x = sample.x + lx * lateral;
      let z = sample.z + lz * lateral;
      if (g.world.pushOut(x, z, SIDEWALK_Y, 0.35, pushHit)) {
        x += pushHit.nx * pushHit.depth;
        z += pushHit.nz * pushHit.depth;
      }
      const onRoad = Math.abs(lateral) < edge.width * 0.5;
      const heading = isCross ? Math.atan2(lx, lz) : Math.atan2(sample.tx * dir, sample.tz * dir);

      const ped: PedActor = {
        id: nextId++,
        x,
        y: onRoad ? 0 : SIDEWALK_Y,
        z,
        heading,
        walkPhase: rand() * Math.PI * 2,
        state: isCross ? 'cross' : 'walk',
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
        crossing: isCross,
        crossT,
        crossDir: rand() > 0.5 ? 1 : -1,
        scoldCooldown: 0,
        dodgeVx: 0,
        dodgeVz: 0,
        baseState: isCross ? 'cross' : 'walk',
        lastX: x,
        lastZ: z,
        freeHold: false,
      });
      peds.push(ped);
    }
  }

  function update(rawDt: number, _time?: number): void {
    const dt = clamp(rawDt, 0, 1 / 20);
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

      // Detect external repositions so tests or scripts can move individual pedestrians cleanly.
      if (Math.hypot(p.x - m.lastX, p.z - m.lastZ) > 1.0) {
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
        p.walkPhase += dt * 10;
        if (p.stateTimer <= 0) {
          p.stateTimer = 0;
          p.state = m.baseState;
          m.dodgeVx = 0;
          m.dodgeVz = 0;
          // Re-anchor along the assigned road edge after recovery.
          const info = edgeMap.get(m.edgeId);
          if (info && !m.freeHold) {
            const match = g.world.nearestEdge(p.x, p.z, 18, p.y);
            if (match && match.edge.id === m.edgeId) {
              m.s = clamp(match.s, 1.5, Math.max(1.5, info.totalLen - 1.5));
            }
          }
        }
      } else {
        p.walkPhase += m.walkSpeed * 4.4 * dt;
        const info = edgeMap.get(m.edgeId);
        if (info && !m.freeHold) {
          if (m.crossing) {
            m.crossT += m.crossDir * (m.walkSpeed / Math.max(8, info.edge.width + 3.0)) * dt;
            if (m.crossT >= 1 || m.crossT <= 0) {
              m.crossT = clamp(m.crossT, 0, 1);
              m.crossDir = m.crossDir === 1 ? -1 : 1;
            }
            const sample = sampleEdgeAt(info, m.s);
            const lx = sample.tz;
            const lz = -sample.tx;
            const lat = (m.crossT * 2 - 1) * (info.edge.width * 0.5 + 1.5);
            p.x = sample.x + lx * lat;
            p.z = sample.z + lz * lat;
            p.y = Math.abs(lat) < info.edge.width * 0.5 ? 0 : SIDEWALK_Y;
            p.heading = wrapAngle(Math.atan2(lx * m.crossDir, lz * m.crossDir));
          } else {
            // Walk strictly along the road edge sidewalk polyline and bounce cleanly at ends.
            const minS = 1.5;
            const maxS = Math.max(minS, info.totalLen - 1.5);
            m.s += m.dir * m.walkSpeed * dt;
            if (m.s >= maxS) {
              m.s = maxS;
              m.dir = -1;
            } else if (m.s <= minS) {
              m.s = minS;
              m.dir = 1;
            }
            const sample = sampleEdgeAt(info, m.s);
            const lx = sample.tz;
            const lz = -sample.tx;
            p.x = sample.x + lx * m.lateral;
            p.z = sample.z + lz * m.lateral;
            p.y = SIDEWALK_Y;
            p.heading = wrapAngle(Math.atan2(sample.tx * m.dir, sample.tz * m.dir));
          }
          if (g.world.pushOut(p.x, p.z, p.y, 0.35, pushHit)) {
            p.x += pushHit.nx * pushHit.depth;
            p.z += pushHit.nz * pushHit.depth;
          }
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
