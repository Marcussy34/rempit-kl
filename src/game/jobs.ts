import * as THREE from 'three';
import type { EventBus } from '../core/events.ts';
import { clamp, wrapAngle } from '../core/shared.ts';
import type {
  LandmarkAnchor,
  PhotoEntry,
  RouteDef,
  SaveState,
  Vec3,
  WorldApi,
} from '../core/types.ts';
import type { BikeController } from './bike.ts';
import type { CameraController } from './camera.ts';
import type { FootSystem } from './foot.ts';
import { addAlbumPhoto, persistSave } from './save.ts';

export interface RivalRider {
  id: number;
  name: string;
  x: number;
  y: number;
  z: number;
  heading: number;
  speed: number;
  wpIdx: number;
  finished: boolean;
  finishTime: number;
  color: number;
}

export type ActiveJob =
  | {
      kind: 'sprint';
      routeId: string;
      name: string;
      checkpoints: Vec3[];
      cpIdx: number;
      elapsed: number;
      parSeconds: number;
      reward: number;
      position: number;
      rivals: RivalRider[];
    }
  | {
      kind: 'tapau';
      routeId: string;
      name: string;
      pickup: Vec3;
      dropoff: Vec3;
      pickedUp: boolean;
      timeLeft: number;
      maxTime: number;
      reward: number;
      item: string;
    };

export interface PhotoResult {
  snapped: boolean;
  landmarkId: string | null;
  landmarkName: string | null;
  stars: 0 | 1 | 2 | 3;
  reward: number;
  entry?: PhotoEntry;
}

export interface JobsHost {
  world: WorldApi;
  events: EventBus;
  bike: BikeController;
  save: SaveState;
  foot?: FootSystem;
  camera?: CameraController;
  playerPos?: Vec3;
  scene?: THREE.Scene;
  storage?: Pick<Storage, 'setItem'>;
}

export interface JobsSystem {
  activeJob: ActiveJob | null;
  photoHuntIds: string[];
  completedPhotos: Set<string>;
  startSprint(routeId?: string): boolean;
  startTapau(routeId?: string): boolean;
  cancelJob(): void;
  snapPhoto(dataUrl?: string): PhotoResult;
  update(dt: number): void;
  dispose(): void;
}

export const PHOTO_HUNT_IDS: readonly string[] = [
  'petronas',
  'kl_tower',
  'merdeka_118',
  'trx',
  'bukit_bintang',
  'jalan_alor',
  'dataran_merdeka',
  'petaling_street',
  'saloma_link',
  'klcc_park',
];

const RIVAL_ROSTER = [
  { name: 'Aiman Y15', color: 0xe53935, baseSpeed: 28.5 },
  { name: 'Danish EX5', color: 0xfbc02d, baseSpeed: 24.5 },
  { name: 'Farah RS150', color: 0x00acc1, baseSpeed: 26.8 },
  { name: 'Haziq LC135', color: 0xab47bc, baseSpeed: 22.8 },
] as const;

const TAPAU_ITEMS = [
  'Nasi Lemak Ayam',
  'Char Kuey Teow',
  'Roti Canai Banjir',
  'Mee Goreng Mamak',
] as const;

const SPRINT_CP_RADIUS_M = 26;
const TAPAU_PICKUP_RADIUS_M = 20;
const TAPAU_DROPOFF_RADIUS_M = 22;

// Merged kapcai + rider geometry tinted per instance for 1 draw call total.
function makeRivalKapcaiGeo(): THREE.BufferGeometry {
  const parts: Array<{ geo: THREE.BufferGeometry; shade: number }> = [];
  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    shade: number,
  ) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    parts.push({ geo: g, shade });
  };

  // Wheels and tyres (dark grey so setColorAt preserves contrast).
  const frontWheel = new THREE.CylinderGeometry(0.28, 0.28, 0.1, 10);
  frontWheel.rotateZ(Math.PI * 0.5);
  frontWheel.translate(0, 0.28, 0.62);
  parts.push({ geo: frontWheel, shade: 0.18 });
  const rearWheel = new THREE.CylinderGeometry(0.28, 0.28, 0.11, 10);
  rearWheel.rotateZ(Math.PI * 0.5);
  rearWheel.translate(0, 0.28, -0.62);
  parts.push({ geo: rearWheel, shade: 0.18 });

  // Underbone chassis, front fairing (bright white for instance tint), seat, exhaust, and rider.
  addBox(0.28, 0.42, 1.05, 0, 0.56, 0.02, 0.96);
  addBox(0.36, 0.46, 0.34, 0, 0.78, 0.42, 1.0);
  addBox(0.26, 0.14, 0.72, 0, 0.76, -0.25, 0.2);
  addBox(0.08, 0.08, 0.65, 0.2, 0.42, -0.35, 0.55);
  addBox(0.34, 0.48, 0.26, 0, 1.08, -0.05, 0.88);
  const helmet = new THREE.SphereGeometry(0.15, 8, 6);
  helmet.translate(0, 1.48, 0.04);
  parts.push({ geo: helmet, shade: 1.0 });

  let totalVerts = 0;
  const norm = parts.map((p) => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    totalVerts += g.getAttribute('position').count;
    p.geo.dispose();
    return { g, shade: p.shade };
  });

  const pos = new Float32Array(totalVerts * 3);
  const nor = new Float32Array(totalVerts * 3);
  const col = new Float32Array(totalVerts * 3);
  let cursor = 0;
  for (const item of norm) {
    const pAttr = item.g.getAttribute('position');
    const nAttr = item.g.getAttribute('normal');
    pos.set(pAttr.array as Float32Array, cursor * 3);
    nor.set(nAttr.array as Float32Array, cursor * 3);
    for (let i = 0; i < pAttr.count; i++) {
      const o = (cursor + i) * 3;
      col[o] = item.shade;
      col[o + 1] = item.shade;
      col[o + 2] = item.shade;
    }
    cursor += pAttr.count;
    item.g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

// Manages Night Street Sprint, Tapau Express deliveries, and 10-landmark KL Photo Hunt.
export function createJobs(g: JobsHost): JobsSystem {
  const landmarkMap = new Map<string, LandmarkAnchor>();
  for (const lm of g.world.city.landmarks) {
    landmarkMap.set(lm.id, lm);
  }

  const matchedIds = PHOTO_HUNT_IDS.filter((id) => landmarkMap.has(id));
  const photoHuntIds =
    matchedIds.length > 0
      ? matchedIds.slice(0, 10)
      : g.world.city.landmarks.slice(0, 10).map((lm) => lm.id);

  const completedPhotos = new Set<string>();
  for (const entry of g.save.album) {
    completedPhotos.add(entry.landmarkId);
  }

  let activeJob: ActiveJob | null = null;
  let tapauCycleIdx = 0;
  let visualClock = 0;

  // Optional lightweight visuals: 3 draw calls total (rivals + beacon beam + beacon ring).
  let rivalInst: THREE.InstancedMesh | null = null;
  let rivalGeo: THREE.BufferGeometry | null = null;
  let rivalMat: THREE.MeshStandardMaterial | null = null;
  let beaconBeam: THREE.Mesh | null = null;
  let beaconBeamGeo: THREE.CylinderGeometry | null = null;
  let beaconBeamMat: THREE.MeshBasicMaterial | null = null;
  let beaconRing: THREE.Mesh | null = null;
  let beaconRingGeo: THREE.RingGeometry | null = null;
  let beaconRingMat: THREE.MeshBasicMaterial | null = null;

  const mat4 = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const posV = new THREE.Vector3();
  const scaleV = new THREE.Vector3(1, 1, 1);
  const camDir = new THREE.Vector3();

  if (g.scene) {
    rivalGeo = makeRivalKapcaiGeo();
    rivalMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.45,
      metalness: 0.25,
    });
    rivalInst = new THREE.InstancedMesh(rivalGeo, rivalMat, RIVAL_ROSTER.length);
    rivalInst.name = 'sprint_rivals';
    rivalInst.frustumCulled = false;
    rivalInst.count = 0;
    rivalInst.visible = false;
    const cTmp = new THREE.Color();
    for (let i = 0; i < RIVAL_ROSTER.length; i++) {
      cTmp.setHex(RIVAL_ROSTER[i].color);
      rivalInst.setColorAt(i, cTmp);
    }
    if (rivalInst.instanceColor) rivalInst.instanceColor.needsUpdate = true;
    g.scene.add(rivalInst);

    beaconBeamGeo = new THREE.CylinderGeometry(1.1, 2.2, 26, 16, 1, true);
    beaconBeamGeo.translate(0, 13, 0);
    beaconBeamMat = new THREE.MeshBasicMaterial({
      color: 0xffd54f,
      transparent: true,
      opacity: 0.26,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    beaconBeam = new THREE.Mesh(beaconBeamGeo, beaconBeamMat);
    beaconBeam.name = 'job_beacon_beam';
    beaconBeam.visible = false;
    g.scene.add(beaconBeam);

    beaconRingGeo = new THREE.RingGeometry(2.6, 3.8, 28);
    beaconRingGeo.rotateX(-Math.PI * 0.5);
    beaconRingMat = new THREE.MeshBasicMaterial({
      color: 0xffd54f,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    beaconRing = new THREE.Mesh(beaconRingGeo, beaconRingMat);
    beaconRing.name = 'job_beacon_ring';
    beaconRing.visible = false;
    g.scene.add(beaconRing);
  }

  function currentPlayerPose(): { x: number; y: number; z: number; heading: number } {
    if (g.foot?.active) {
      return {
        x: g.foot.state.x,
        y: g.foot.state.y,
        z: g.foot.state.z,
        heading: g.foot.state.heading,
      };
    }
    return {
      x: g.bike.state.x,
      y: g.bike.state.y,
      z: g.bike.state.z,
      heading: g.bike.state.heading,
    };
  }

  function toVec3List(route: RouteDef): Vec3[] {
    return route.pts.map(([x, z]) => ({
      x,
      y: g.world.groundY(x, z, 0),
      z,
    }));
  }

  function hideVisuals(): void {
    if (rivalInst) {
      rivalInst.count = 0;
      rivalInst.visible = false;
    }
    if (beaconBeam) beaconBeam.visible = false;
    if (beaconRing) beaconRing.visible = false;
  }

  function syncVisuals(): void {
    if (!activeJob) {
      hideVisuals();
      return;
    }

    let target: Vec3;
    let colorHex = 0xffd54f;
    if (activeJob.kind === 'sprint') {
      target = activeJob.checkpoints[Math.min(activeJob.cpIdx, activeJob.checkpoints.length - 1)];
      colorHex = 0xffee58;
      if (rivalInst) {
        rivalInst.visible = true;
        rivalInst.count = activeJob.rivals.length;
        for (let i = 0; i < activeJob.rivals.length; i++) {
          const r = activeJob.rivals[i];
          posV.set(r.x, r.y, r.z);
          euler.set(0, r.heading, 0);
          quat.setFromEuler(euler);
          mat4.compose(posV, quat, scaleV);
          rivalInst.setMatrixAt(i, mat4);
        }
        rivalInst.instanceMatrix.needsUpdate = true;
      }
    } else {
      target = activeJob.pickedUp ? activeJob.dropoff : activeJob.pickup;
      colorHex = activeJob.pickedUp ? 0x26c6da : 0xff7043;
      if (rivalInst) {
        rivalInst.count = 0;
        rivalInst.visible = false;
      }
    }

    const pulse = 1 + Math.sin(visualClock * 5) * 0.1;
    if (beaconBeam && beaconBeamMat) {
      beaconBeam.visible = true;
      beaconBeam.position.set(target.x, target.y, target.z);
      beaconBeam.scale.set(pulse, 1, pulse);
      beaconBeamMat.color.setHex(colorHex);
    }
    if (beaconRing && beaconRingMat) {
      beaconRing.visible = true;
      beaconRing.position.set(target.x, target.y + 0.08, target.z);
      beaconRing.scale.set(pulse, 1, pulse);
      beaconRingMat.color.setHex(colorHex);
    }
  }

  function pickRoute(kind: 'sprint' | 'tapau', routeId?: string): RouteDef | null {
    const routes = g.world.city.routes.filter((r) => r.kind === kind && r.pts.length >= 2);
    if (routes.length === 0) return null;
    if (routeId) {
      return routes.find((r) => r.id === routeId) ?? null;
    }
    if (kind === 'tapau') {
      const picked = routes[tapauCycleIdx % routes.length];
      tapauCycleIdx++;
      return picked;
    }
    return routes[0];
  }

  function computePlayerProgress(job: Extract<ActiveJob, { kind: 'sprint' }>, p: { x: number; z: number }): number {
    const cp = job.checkpoints[Math.min(job.cpIdx, job.checkpoints.length - 1)];
    const dist = Math.hypot(cp.x - p.x, cp.z - p.z);
    return job.cpIdx * 1000 - dist;
  }

  function startSprint(routeId?: string): boolean {
    const route = pickRoute('sprint', routeId);
    if (!route) return false;
    cancelJob();

    const checkpoints = toVec3List(route);
    const p = currentPlayerPose();
    const startDist = Math.hypot(checkpoints[0].x - p.x, checkpoints[0].z - p.z);
    const initialCp = startDist <= 45 && checkpoints.length > 1 ? 1 : 0;

    const first = checkpoints[0];
    const second = checkpoints[Math.min(1, checkpoints.length - 1)];
    const startHeading = Math.atan2(second.x - first.x, second.z - first.z);
    const leftX = Math.cos(startHeading);
    const leftZ = -Math.sin(startHeading);
    const fwdX = Math.sin(startHeading);
    const fwdZ = Math.cos(startHeading);

    const rivals: RivalRider[] = RIVAL_ROSTER.map((spec, idx) => {
      const side = (idx % 2 === 0 ? -1 : 1) * (1.3 + Math.floor(idx / 2) * 0.7);
      const back = 2.0 + idx * 1.4;
      const rx = first.x + leftX * side - fwdX * back;
      const rz = first.z + leftZ * side - fwdZ * back;
      return {
        id: idx + 1,
        name: spec.name,
        x: rx,
        y: g.world.groundY(rx, rz, first.y),
        z: rz,
        heading: startHeading,
        speed: spec.baseSpeed,
        wpIdx: checkpoints.length > 1 ? 1 : 0,
        finished: false,
        finishTime: 0,
        color: spec.color,
      };
    });

    activeJob = {
      kind: 'sprint',
      routeId: route.id,
      name: route.name,
      checkpoints,
      cpIdx: initialCp,
      elapsed: 0,
      parSeconds: route.parSeconds ?? 95,
      reward: route.reward ?? 450,
      position: 1,
      rivals,
    };

    const nextCp = checkpoints[initialCp];
    g.events.emit('job:start', {
      kind: 'sprint',
      title: route.name,
      targetX: nextCp.x,
      targetZ: nextCp.z,
    });
    syncVisuals();
    return true;
  }

  function startTapau(routeId?: string): boolean {
    const route = pickRoute('tapau', routeId);
    if (!route) return false;
    cancelJob();

    const pts = toVec3List(route);
    const pickup = pts[0];
    const dropoff = pts[pts.length - 1];
    const p = currentPlayerPose();
    const pickedUp = Math.hypot(pickup.x - p.x, pickup.z - p.z) <= TAPAU_PICKUP_RADIUS_M;
    const maxTime = route.parSeconds ?? 75;
    const item = TAPAU_ITEMS[(tapauCycleIdx + route.id.length) % TAPAU_ITEMS.length];

    activeJob = {
      kind: 'tapau',
      routeId: route.id,
      name: route.name,
      pickup,
      dropoff,
      pickedUp,
      timeLeft: maxTime,
      maxTime,
      reward: route.reward ?? 220,
      item,
    };

    const target = pickedUp ? dropoff : pickup;
    g.events.emit('job:start', {
      kind: 'tapau',
      title: route.name,
      targetX: target.x,
      targetZ: target.z,
    });
    syncVisuals();
    return true;
  }

  function cancelJob(): void {
    if (!activeJob) return;
    const kind = activeJob.kind;
    activeJob = null;
    hideVisuals();
    g.events.emit('job:done', {
      kind,
      success: false,
      reward: 0,
    });
  }

  function snapPhoto(dataUrl?: string): PhotoResult {
    const p = currentPlayerPose();
    let ox = p.x;
    let oz = p.z;
    let fx = Math.sin(p.heading);
    let fz = Math.cos(p.heading);

    // Use live camera framing only when camera has been updated near the player.
    if (g.camera) {
      const cp = g.camera.camera.position;
      if (Math.hypot(cp.x - p.x, cp.z - p.z) <= 60) {
        ox = cp.x;
        oz = cp.z;
        g.camera.camera.getWorldDirection(camDir);
        const hLen = Math.hypot(camDir.x, camDir.z);
        if (hLen > 0.08) {
          fx = camDir.x / hLen;
          fz = camDir.z / hLen;
        }
      }
    }

    let bestLm: LandmarkAnchor | null = null;
    let bestStars: 0 | 1 | 2 | 3 = 0;
    let bestScore = -Infinity;

    for (const id of photoHuntIds) {
      const lm = landmarkMap.get(id);
      if (!lm) continue;

      const dx = lm.x - ox;
      const dz = lm.z - oz;
      const horizDist = Math.hypot(dx, dz);
      const maxDist = Math.max(120, lm.radius * 3.8);
      if (horizDist > maxDist) continue;

      let cosAngle = 1;
      const closePlaza = Math.max(8, lm.radius * 0.25);
      if (horizDist > closePlaza) {
        cosAngle = (dx / horizDist) * fx + (dz / horizDist) * fz;
        if (cosAngle < 0.45) continue;
      }

      const idealMin = Math.max(10, lm.radius * 0.55);
      const idealMax = Math.max(110, lm.radius * 2.2);
      const withinSweetSpot =
        (horizDist >= idealMin && horizDist <= idealMax) ||
        horizDist <= Math.max(35, lm.radius * 0.8);

      let stars: 1 | 2 | 3 = 1;
      if (cosAngle >= 0.86 && withinSweetSpot) {
        stars = 3;
      } else if (cosAngle >= 0.68 && horizDist <= lm.radius * 3.0) {
        stars = 2;
      }

      const score = stars * 10 + cosAngle * 2 - horizDist / maxDist;
      if (score > bestScore) {
        bestScore = score;
        bestLm = lm;
        bestStars = stars;
      }
    }

    if (!bestLm || bestStars === 0) {
      return {
        snapped: false,
        landmarkId: null,
        landmarkName: null,
        stars: 0,
        reward: 0,
      };
    }

    const prevEntry = g.save.album.find((e) => e.landmarkId === bestLm.id);
    const prevStars = prevEntry ? prevEntry.stars : 0;
    const basePoints = bestLm.photoPoints ?? 200;
    const reward =
      bestStars > prevStars
        ? Math.round(basePoints * ((bestStars - prevStars) / 3))
        : 0;

    const now = Date.now();
    const entry: PhotoEntry = {
      id: `photo_${bestLm.id}_${now}`,
      landmarkId: bestLm.id,
      title: bestLm.name,
      stars: bestStars,
      timestamp: now,
    };
    if (dataUrl) entry.dataUrl = dataUrl;

    const updated = addAlbumPhoto(g.save, entry);
    g.save.album = updated.album;
    if (reward > 0) {
      g.save.cash += reward;
    }
    completedPhotos.add(bestLm.id);
    persistSave(g.save, g.storage);
    g.events.emit('photo:snap', { entry, reward });

    return {
      snapped: true,
      landmarkId: bestLm.id,
      landmarkName: bestLm.name,
      stars: bestStars,
      reward,
      entry,
    };
  }

  function updateSprint(job: Extract<ActiveJob, { kind: 'sprint' }>, dt: number): void {
    job.elapsed += dt;
    const p = currentPlayerPose();
    const playerProg = computePlayerProgress(job, p);

    // Advance 4 rival kapcai AI riders with light rubber-banding along the loop.
    let aheadCount = 0;
    for (let i = 0; i < job.rivals.length; i++) {
      const r = job.rivals[i];
      if (!r.finished) {
        const target = job.checkpoints[Math.min(r.wpIdx, job.checkpoints.length - 1)];
        const dx = target.x - r.x;
        const dz = target.z - r.z;
        const dist = Math.hypot(dx, dz);
        const baseSpeed = RIVAL_ROSTER[i]?.baseSpeed ?? 25;
        const rivalProg = r.wpIdx * 1000 - dist;
        const deltaProg = rivalProg - playerProg;
        const rubberBand = clamp(1 - deltaProg * 0.0005, 0.78, 1.24);
        r.speed = baseSpeed * rubberBand;

        if (dist > 0.5) {
          const desiredHeading = Math.atan2(dx, dz);
          const diff = wrapAngle(desiredHeading - r.heading);
          r.heading = wrapAngle(r.heading + clamp(diff, -4.5 * dt, 4.5 * dt));
          const step = Math.min(dist, r.speed * dt);
          r.x += (dx / dist) * step;
          r.z += (dz / dist) * step;
          r.y = g.world.groundY(r.x, r.z, r.y);
        }

        if (dist <= 16) {
          r.wpIdx++;
          if (r.wpIdx >= job.checkpoints.length) {
            r.finished = true;
            r.finishTime = job.elapsed;
          }
        }
      }

      if (r.finished) {
        aheadCount++;
      } else {
        const target = job.checkpoints[Math.min(r.wpIdx, job.checkpoints.length - 1)];
        const rivalProg = r.wpIdx * 1000 - Math.hypot(target.x - r.x, target.z - r.z);
        if (rivalProg > playerProg) aheadCount++;
      }
    }
    job.position = aheadCount + 1;

    // Check player checkpoint progression.
    const cp = job.checkpoints[job.cpIdx];
    if (Math.hypot(cp.x - p.x, cp.z - p.z) <= SPRINT_CP_RADIUS_M) {
      job.cpIdx++;
      if (job.cpIdx >= job.checkpoints.length) {
        const timeMs = Math.round(job.elapsed * 1000);
        const posReward =
          job.position === 1
            ? job.reward + 150
            : job.position === 2
              ? Math.round(job.reward * 0.85) + 60
              : job.position === 3
                ? Math.round(job.reward * 0.7)
                : Math.round(job.reward * 0.5);
        const parBonus = job.elapsed <= job.parSeconds ? 100 : 0;
        const totalReward = posReward + parBonus;

        g.save.cash += totalReward;
        if (g.save.bestSprintMs === null || timeMs < g.save.bestSprintMs) {
          g.save.bestSprintMs = timeMs;
        }
        persistSave(g.save, g.storage);
        activeJob = null;
        hideVisuals();
        g.events.emit('job:done', {
          kind: 'sprint',
          success: true,
          reward: totalReward,
          timeMs,
        });
        g.events.emit('say', {
          id: 'sprint_finish',
          speaker: 'Night Sprint',
          text: `Mantap! Tempat ke-${job.position} (+RM ${totalReward}).`,
          en: `Awesome! Finished #${job.position} (+RM ${totalReward}).`,
          duration: 3.4,
        });
      }
    }
  }

  function updateTapau(job: Extract<ActiveJob, { kind: 'tapau' }>, dt: number): void {
    const p = currentPlayerPose();
    job.timeLeft = Math.max(0, job.timeLeft - dt);

    if (!job.pickedUp && Math.hypot(job.pickup.x - p.x, job.pickup.z - p.z) <= TAPAU_PICKUP_RADIUS_M) {
      job.pickedUp = true;
      g.events.emit('say', {
        id: 'tapau_picked',
        speaker: 'TapauNow',
        text: `${job.item} dah ambil! Hantar panas-panas sekarang.`,
        en: `${job.item} picked up! Deliver it while it is hot.`,
        duration: 2.8,
      });
    }

    if (job.pickedUp && Math.hypot(job.dropoff.x - p.x, job.dropoff.z - p.z) <= TAPAU_DROPOFF_RADIUS_M) {
      const speedBonus = Math.round((job.timeLeft / Math.max(1, job.maxTime)) * 80);
      const totalReward = job.reward + speedBonus;
      const timeMs = Math.round((job.maxTime - job.timeLeft) * 1000);
      g.save.cash += totalReward;
      g.save.deliveriesDone += 1;
      persistSave(g.save, g.storage);
      activeJob = null;
      hideVisuals();
      g.events.emit('job:done', {
        kind: 'tapau',
        success: true,
        reward: totalReward,
        timeMs,
      });
      g.events.emit('say', {
        id: 'tapau_done',
        speaker: 'TapauNow',
        text: `Terima kasih dik! ${job.item} masih panas (+RM ${totalReward}).`,
        en: `Thanks kid! ${job.item} arrived piping hot (+RM ${totalReward}).`,
        duration: 3.2,
      });
      return;
    }

    if (job.timeLeft <= 0) {
      activeJob = null;
      hideVisuals();
      g.events.emit('job:done', {
        kind: 'tapau',
        success: false,
        reward: 0,
      });
      g.events.emit('say', {
        id: 'tapau_late',
        speaker: 'TapauNow',
        text: `Alamak, ${job.item} dah sejuk. Cuba lagi lain kali!`,
        en: `Oh no, the ${job.item} went cold. Try again next time!`,
        duration: 3.0,
      });
    }
  }

  function update(rawDt: number): void {
    const dt = clamp(rawDt, 0, 0.1);
    visualClock += dt;
    if (!activeJob) {
      hideVisuals();
      return;
    }

    if (activeJob.kind === 'sprint') {
      updateSprint(activeJob, dt);
    } else {
      updateTapau(activeJob, dt);
    }
    syncVisuals();
  }

  function dispose(): void {
    if (rivalInst) {
      g.scene?.remove(rivalInst);
      rivalInst.dispose();
      rivalInst = null;
    }
    rivalGeo?.dispose();
    rivalMat?.dispose();
    rivalGeo = null;
    rivalMat = null;

    if (beaconBeam) {
      g.scene?.remove(beaconBeam);
      beaconBeam = null;
    }
    beaconBeamGeo?.dispose();
    beaconBeamMat?.dispose();
    beaconBeamGeo = null;
    beaconBeamMat = null;

    if (beaconRing) {
      g.scene?.remove(beaconRing);
      beaconRing = null;
    }
    beaconRingGeo?.dispose();
    beaconRingMat?.dispose();
    beaconRingGeo = null;
    beaconRingMat = null;
  }

  return {
    get activeJob() {
      return activeJob;
    },
    photoHuntIds,
    completedPhotos,
    startSprint,
    startTapau,
    cancelJob,
    snapPhoto,
    update,
    dispose,
  };
}
