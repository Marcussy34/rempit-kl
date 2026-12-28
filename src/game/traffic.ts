import type * as THREE from 'three';
import { createFleetRenderer, type FleetRenderer, type FleetVehicle } from '../actors/fleet.ts';
import type { EventBus } from '../core/events.ts';
import { clamp, damp, wrapAngle } from '../core/shared.ts';
import type {
  BikeState,
  QualityConfig,
  RoadEdge,
  TrafficCar,
  Vec3,
  WorldApi,
} from '../core/types.ts';

export interface TrafficHost {
  world: WorldApi;
  events: EventBus;
  quality: QualityConfig;
  scene?: THREE.Scene;
  playerPos: Vec3;
  bike?: BikeState;
  getTime?: () => number;
}

export interface TrafficSystem {
  cars: TrafficCar[];
  update(dt: number, time?: number): void;
  shove(car: TrafficCar, vx: number, vz: number): void;
  dispose(): void;
}

interface EdgeInfo {
  edge: RoadEdge;
  segLens: number[];
  cumLens: number[];
  totalLen: number;
}

interface CarExtra {
  brake: boolean;
  wheelSpin: number;
  shoveVx: number;
  shoveVz: number;
  shoveX: number;
  shoveZ: number;
  cruiseSpeed: number;
}

interface VehicleSpec {
  kind: TrafficCar['kind'];
  weight: number;
  halfW: number;
  halfL: number;
  colors: number[];
  speedMul: number;
}

const VEHICLE_SPECS: VehicleSpec[] = [
  { kind: 'myvi', weight: 28, halfW: 0.88, halfL: 1.92, colors: [0xf0f2f5, 0xc2c8d2, 0xd93829, 0x008f86, 0xd9df38, 0x424a59], speedMul: 1.0 },
  { kind: 'saga', weight: 24, halfW: 0.86, halfL: 2.18, colors: [0xe6e8ed, 0x9aa4b2, 0x2c3b57, 0x8f242c, 0x383e47], speedMul: 1.0 },
  { kind: 'kapcai', weight: 16, halfW: 0.39, halfL: 0.96, colors: [0xd93829, 0x1e66b8, 0x222831, 0x00a896, 0xf4c430], speedMul: 1.08 },
  { kind: 'delivery', weight: 10, halfW: 0.42, halfL: 1.00, colors: [0x00a86b], speedMul: 1.12 },
  { kind: 'taxi', weight: 8, halfW: 0.86, halfL: 2.18, colors: [0xc6202e], speedMul: 0.95 },
  { kind: 'van', weight: 7, halfW: 0.94, halfL: 2.28, colors: [0xf2f4f7, 0xdce1e8, 0xe8e4d8], speedMul: 0.88 },
  { kind: 'bus', weight: 4, halfW: 1.24, halfL: 5.20, colors: [0xf4f6f9], speedMul: 0.72 },
  { kind: 'polis_mpv', weight: 2, halfW: 0.92, halfL: 2.30, colors: [0xf4f6f9], speedMul: 1.02 },
  { kind: 'polis_bike', weight: 1, halfW: 0.42, halfL: 1.02, colors: [0xf4f6f9], speedMul: 1.06 },
];
const TOTAL_WEIGHT = VEHICLE_SPECS.reduce((acc, s) => acc + s.weight, 0);

const HONK_LINES = [
  { id: 'honk_slow', speaker: 'KL Driver', text: 'Oi, slow sikit bro!', en: 'Hey, slow down a bit bro!' },
  { id: 'honk_signal', speaker: 'Taxi Uncle', text: 'Pakai signal lah bang!', en: 'Use your signal bro!' },
  { id: 'honk_careful', speaker: 'Van Driver', text: 'Aiyo hati-hati sikit!', en: 'Whoa be careful!' },
];

const SPAWN_RADIUS = 200;
const DESPAWN_RADIUS = 260;

function pickWeightedSpec(seed: number): VehicleSpec {
  let r = (seed % 1000) / 1000 * TOTAL_WEIGHT;
  for (const s of VEHICLE_SPECS) {
    r -= s.weight;
    if (r <= 0) return s;
  }
  return VEHICLE_SPECS[0];
}

function buildEdgeInfo(edge: RoadEdge): EdgeInfo {
  const segLens: number[] = [];
  const cumLens: number[] = [0];
  let total = 0;
  for (let i = 0; i < edge.pts.length - 1; i++) {
    const p0 = edge.pts[i];
    const p1 = edge.pts[i + 1];
    const len = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
    segLens.push(len);
    total += len;
    cumLens.push(total);
  }
  return { edge, segLens, cumLens, totalLen: total };
}

function sampleTangent(info: EdgeInfo, s: number, dir: 1 | -1): { tx: number; tz: number } {
  const pts = info.edge.pts;
  if (pts.length < 2) return { tx: 0, tz: 1 };
  const cs = clamp(s, 0, info.totalLen);
  let idx = 0;
  for (let i = 0; i < info.segLens.length; i++) {
    if (cs <= info.cumLens[i + 1] || i === info.segLens.length - 1) {
      idx = i;
      break;
    }
  }
  const len = info.segLens[idx] || 1;
  const dx = pts[idx + 1][0] - pts[idx][0];
  const dz = pts[idx + 1][2] - pts[idx][2];
  return {
    tx: (dx / len) * dir,
    tz: (dz / len) * dir,
  };
}

// Manages instanced KL traffic flowing along left-hand lanes, obeying signals and headway.
export function createTraffic(g: TrafficHost): TrafficSystem {
  const cars: TrafficCar[] = [];
  const extras = new WeakMap<TrafficCar, CarExtra>();
  const edgeMap = new Map<number, EdgeInfo>();
  const nodeAdj = new Map<number, RoadEdge[]>();
  const validEdges: EdgeInfo[] = [];

  for (const edge of g.world.city.edges) {
    if (edge.pts.length < 2) continue;
    const info = buildEdgeInfo(edge);
    if (info.totalLen < 8) continue;
    edgeMap.set(edge.id, info);
    validEdges.push(info);
    let listA = nodeAdj.get(edge.a);
    if (!listA) {
      listA = [];
      nodeAdj.set(edge.a, listA);
    }
    listA.push(edge);
    let listB = nodeAdj.get(edge.b);
    if (!listB) {
      listB = [];
      nodeAdj.set(edge.b, listB);
    }
    listB.push(edge);
  }

  const renderer: FleetRenderer | null = g.scene ? createFleetRenderer(g.scene, g.quality) : null;
  const fleetBuffer: FleetVehicle[] = [];
  const tmpPos: Vec3 = { x: 0, y: 0, z: 0 };

  let nextId = 1;
  let internalClock = 0;
  let rngState = 1337;

  function rand(): number {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return rngState / 0xffffffff;
  }

  function getExtra(car: TrafficCar): CarExtra {
    let ext = extras.get(car);
    if (!ext) {
      ext = {
        brake: false,
        wheelSpin: 0,
        shoveVx: 0,
        shoveVz: 0,
        shoveX: 0,
        shoveZ: 0,
        cruiseSpeed: Math.max(8, car.targetSpeed || 12),
      };
      extras.set(car, ext);
    }
    return ext;
  }

  function edgeCanGo(edge: RoadEdge, fromNodeId: number): 1 | -1 | 0 {
    if (edge.a === fromNodeId) return 1;
    if (edge.b === fromNodeId && !edge.oneway && edge.lanesB > 0) return -1;
    return 0;
  }

  function pickNextEdge(curEdge: RoadEdge, nodeId: number, curTx: number, curTz: number): { info: EdgeInfo; dir: 1 | -1 } | null {
    const candidates = nodeAdj.get(nodeId);
    if (!candidates || candidates.length === 0) return null;

    let best: { info: EdgeInfo; dir: 1 | -1; score: number } | null = null;
    for (const edge of candidates) {
      const info = edgeMap.get(edge.id);
      if (!info) continue;
      const dir = edgeCanGo(edge, nodeId);
      if (dir === 0) continue;
      const startS = dir === 1 ? 0 : info.totalLen;
      const tan = sampleTangent(info, startS, dir);
      const straightness = tan.tx * curTx + tan.tz * curTz;
      // Avoid immediate U-turns when other exits exist.
      const uturnPenalty = edge.id === curEdge.id ? -3.0 : 0;
      const jitter = (rand() - 0.5) * 0.45;
      const score = straightness + uturnPenalty + jitter;
      if (!best || score > best.score) {
        best = { info, dir, score };
      }
    }
    return best ? { info: best.info, dir: best.dir } : null;
  }

  function spawnNearPlayer(): void {
    if (validEdges.length === 0) return;
    const cap = g.quality.trafficCap;
    const nearInfos: EdgeInfo[] = [];
    const px = g.playerPos.x;
    const pz = g.playerPos.z;

    for (let i = 0; i < validEdges.length; i++) {
      const info = validEdges[i];
      const mid = info.edge.pts[Math.floor(info.edge.pts.length * 0.5)];
      const d = Math.hypot(mid[0] - px, mid[2] - pz);
      if (d <= SPAWN_RADIUS + info.totalLen * 0.5) {
        nearInfos.push(info);
      }
    }
    const pool = nearInfos.length > 0 ? nearInfos : validEdges;

    let attempts = 0;
    while (cars.length < cap && attempts < cap * 4) {
      attempts++;
      const info = pool[Math.floor(rand() * pool.length)];
      const edge = info.edge;
      const canRev = !edge.oneway && edge.lanesB > 0;
      const dir: 1 | -1 = canRev && rand() > 0.5 ? -1 : 1;
      const laneCount = Math.max(1, dir === 1 ? edge.lanesF : edge.lanesB);
      const lane = Math.floor(rand() * laneCount);
      const s = 6 + rand() * Math.max(2, info.totalLen - 12);
      g.world.lanePoint(edge, s, lane, dir, tmpPos);

      // Never pop new or recycled traffic directly on top of the player.
      if (Math.hypot(tmpPos.x - px, tmpPos.z - pz) < 18) continue;

      // Leave a little breathing room right on top of spawn/other vehicles.
      let crowded = false;
      for (let j = 0; j < cars.length; j++) {
        const o = cars[j];
        if (Math.hypot(o.x - tmpPos.x, o.z - tmpPos.z) < 10) {
          crowded = true;
          break;
        }
      }
      if (crowded) continue;

      const spec = pickWeightedSpec(Math.floor(rand() * 1000));
      const roadLimitMs = clamp((edge.speed || 50) / 3.6, 8, 22);
      const cruise = roadLimitMs * spec.speedMul * (0.86 + rand() * 0.24);
      const tan = sampleTangent(info, s, dir);
      const color = spec.colors[Math.floor(rand() * spec.colors.length)];

      const car: TrafficCar = {
        id: nextId++,
        kind: spec.kind,
        x: tmpPos.x,
        y: tmpPos.y,
        z: tmpPos.z,
        vx: tan.tx * cruise * 0.7,
        vz: tan.tz * cruise * 0.7,
        heading: Math.atan2(tan.tx, tan.tz),
        speed: cruise * 0.7,
        targetSpeed: cruise,
        edgeId: edge.id,
        s,
        lane,
        dir,
        halfW: spec.halfW,
        halfL: spec.halfL,
        color,
        honkCooldown: 0,
      };
      extras.set(car, {
        brake: false,
        wheelSpin: rand() * Math.PI * 2,
        shoveVx: 0,
        shoveVz: 0,
        shoveX: 0,
        shoveZ: 0,
        cruiseSpeed: cruise,
      });
      cars.push(car);
    }
  }

  function syncRenderer(time: number): void {
    if (!renderer) return;
    fleetBuffer.length = cars.length;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      const ext = getExtra(c);
      fleetBuffer[i] = {
        id: c.id,
        kind: c.kind,
        x: c.x,
        y: c.y,
        z: c.z,
        heading: c.heading,
        speed: c.speed,
        halfW: c.halfW,
        halfL: c.halfL,
        color: c.color,
        brake: ext.brake,
        siren: c.kind === 'polis_bike' || c.kind === 'polis_mpv',
        wheelSpin: ext.wheelSpin,
      };
    }
    renderer.sync(fleetBuffer, time);
  }

  function shove(car: TrafficCar, vx: number, vz: number): void {
    const ext = getExtra(car);
    ext.shoveVx = clamp(ext.shoveVx + vx, -14, 14);
    ext.shoveVz = clamp(ext.shoveVz + vz, -14, 14);
    car.speed *= 0.55;
    ext.brake = true;
  }

  function update(rawDt: number, explicitTime?: number): void {
    const dt = clamp(rawDt, 0, 1 / 20);
    internalClock += dt;
    const simTime = explicitTime ?? g.getTime?.() ?? internalClock;

    // Despawn cars far behind the player to recycle budget ahead.
    const px = g.playerPos.x;
    const py = g.bike ? g.bike.y : g.playerPos.y;
    const pz = g.playerPos.z;
    for (let i = cars.length - 1; i >= 0; i--) {
      const c = cars[i];
      if (cars.length > 1 && Math.hypot(c.x - px, c.z - pz) > DESPAWN_RADIUS) {
        cars.splice(i, 1);
      }
    }

    if (cars.length < g.quality.trafficCap) {
      spawnNearPlayer();
    }

    const playerSpeed = g.bike ? g.bike.speed : 0;

    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      const ext = getExtra(car);
      const info = edgeMap.get(car.edgeId);
      if (!info) continue;

      if (car.honkCooldown > 0) car.honkCooldown = Math.max(0, car.honkCooldown - dt);

      const tan = sampleTangent(info, car.s, car.dir);
      const travelHeading = Math.atan2(tan.tx, tan.tz);
      let capSpeed = ext.cruiseSpeed;
      let mustStop = false;

      // 1. Traffic signal obedience before approaching stop line.
      const targetNodeId = car.dir === 1 ? info.edge.b : info.edge.a;
      const sigColor = g.world.signalState(targetNodeId, travelHeading, simTime);
      const distToNode = car.dir === 1 ? info.totalLen - car.s : car.s;
      const stopOffset = Math.min(info.totalLen * 0.4, 5.5 + car.halfL);
      const distToStop = distToNode - stopOffset;

      if ((sigColor === 'red' || sigColor === 'amber') && distToStop > -1.0) {
        if (distToStop <= 0.45) {
          capSpeed = 0;
          mustStop = true;
        } else {
          const safeV = Math.sqrt(Math.max(0, 2 * 4.2 * Math.max(0, distToStop - 0.35)));
          capSpeed = Math.min(capSpeed, safeV);
        }
      }

      // 2. Safe headway behind lead vehicles traveling in the same lane/corridor.
      const fwdX = Math.sin(car.heading);
      const fwdZ = Math.cos(car.heading);
      const leftX = Math.cos(car.heading);
      const leftZ = -Math.sin(car.heading);

      for (let j = 0; j < cars.length; j++) {
        if (i === j) continue;
        const other = cars[j];
        // Ignore vehicles on a different deck elevation (e.g. elevated viaduct vs street).
        if (Math.abs(other.y - car.y) > 2.5) continue;
        const dx = other.x - car.x;
        const dz = other.z - car.z;
        const along = dx * fwdX + dz * fwdZ;
        if (along <= 0 || along > 34) continue;
        const lat = Math.abs(dx * leftX + dz * leftZ);
        if (lat > car.halfW + other.halfW + 0.55) continue;
        const gap = along - car.halfL - other.halfL;
        if (gap < 2.8) {
          capSpeed = 0;
          mustStop = true;
        } else {
          const matchV = other.speed + Math.sqrt(Math.max(0, 2 * 4.0 * (gap - 2.8)));
          capSpeed = Math.min(capSpeed, matchV);
        }
      }

      // 3. Player bike headway yielding + friendly Malaysian honk when cut off closely.
      if (Math.abs(py - car.y) <= 2.5) {
        const pdx = px - car.x;
        const pdz = pz - car.z;
        const pAlong = pdx * fwdX + pdz * fwdZ;
        const pLat = Math.abs(pdx * leftX + pdz * leftZ);
        if (pAlong > 0 && pAlong < 18 && pLat < car.halfW + 1.0) {
          const gap = pAlong - car.halfL - 1.0;
          if (gap < 2.2) {
            capSpeed = 0;
            mustStop = true;
          } else {
            const yieldV = Math.sqrt(Math.max(0, 2 * 4.5 * (gap - 2.0)));
            capSpeed = Math.min(capSpeed, yieldV);
          }
          if (pAlong < 9.5 && pLat < car.halfW + 0.85 && playerSpeed > 4.0 && car.honkCooldown <= 0) {
            car.honkCooldown = 5.5;
            const line = HONK_LINES[(car.id + Math.floor(simTime)) % HONK_LINES.length];
            g.events.emit('say', { ...line, duration: 2.2 });
          }
        }
      }

      // Smooth acceleration / braking.
      const prevSpeed = car.speed;
      if (mustStop && capSpeed === 0) {
        car.speed = Math.max(0, car.speed - 6.5 * dt);
        if (car.speed < 0.08) car.speed = 0;
      } else if (capSpeed < car.speed) {
        car.speed = Math.max(capSpeed, car.speed - 5.2 * dt);
      } else {
        car.speed = Math.min(capSpeed, car.speed + 3.6 * dt);
      }
      ext.brake = mustStop || car.speed < prevSpeed - 0.15;

      // Advance along current edge in left-hand lane.
      let nextS = car.s + car.dir * car.speed * dt;
      if (nextS >= info.totalLen || nextS <= 0) {
        const exitNode = nextS >= info.totalLen ? info.edge.b : info.edge.a;
        const overflow = nextS >= info.totalLen ? nextS - info.totalLen : -nextS;
        const nextChoice = pickNextEdge(info.edge, exitNode, tan.tx, tan.tz);
        if (nextChoice) {
          car.edgeId = nextChoice.info.edge.id;
          car.dir = nextChoice.dir;
          const laneCount = Math.max(1, car.dir === 1 ? nextChoice.info.edge.lanesF : nextChoice.info.edge.lanesB);
          car.lane = clamp(car.lane, 0, laneCount - 1);
          car.s = car.dir === 1
            ? Math.min(nextChoice.info.totalLen, overflow)
            : Math.max(0, nextChoice.info.totalLen - overflow);
        } else {
          // Dead end: flip direction smoothly on same edge.
          car.dir = car.dir === 1 ? -1 : 1;
          const laneCount = Math.max(1, car.dir === 1 ? info.edge.lanesF : info.edge.lanesB);
          car.lane = clamp(car.lane, 0, laneCount - 1);
          car.s = clamp(nextS, 0.5, info.totalLen - 0.5);
        }
      } else {
        car.s = nextS;
      }

      const activeInfo = edgeMap.get(car.edgeId) ?? info;
      g.world.lanePoint(activeInfo.edge, car.s, car.lane, car.dir, tmpPos);
      const activeTan = sampleTangent(activeInfo, car.s, car.dir);
      const targetHeading = Math.atan2(activeTan.tx, activeTan.tz);

      // Integrate collision shove into a persistent offset that decays smoothly back to lane.
      ext.shoveX = clamp(ext.shoveX + ext.shoveVx * dt, -3.5, 3.5);
      ext.shoveZ = clamp(ext.shoveZ + ext.shoveVz * dt, -3.5, 3.5);
      const velDecay = Math.exp(-5.0 * dt);
      ext.shoveVx *= velDecay;
      ext.shoveVz *= velDecay;
      const posDecay = Math.exp(-1.6 * dt);
      ext.shoveX *= posDecay;
      ext.shoveZ *= posDecay;

      car.x = tmpPos.x + ext.shoveX;
      car.y = tmpPos.y;
      car.z = tmpPos.z + ext.shoveZ;
      const dh = wrapAngle(targetHeading - car.heading);
      car.heading = wrapAngle(car.heading + dh * (1 - Math.exp(-8.5 * dt)));
      car.vx = Math.sin(car.heading) * car.speed + ext.shoveVx;
      car.vz = Math.cos(car.heading) * car.speed + ext.shoveVz;
      ext.wheelSpin = (ext.wheelSpin + (car.speed / 0.32) * dt) % (Math.PI * 2);
      car.targetSpeed = damp(car.targetSpeed, ext.cruiseSpeed, 4, dt);
    }

    syncRenderer(simTime);
  }

  function dispose(): void {
    renderer?.dispose();
    cars.length = 0;
  }

  // Initial spawn so cars populate immediately on frame 0 and in headless unit tests.
  spawnNearPlayer();
  syncRenderer(0);

  return { cars, update, shove, dispose };
}
