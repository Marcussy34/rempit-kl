import * as THREE from 'three';
import type { EventBus } from '../core/events.ts';
import type { InputController } from '../core/input.ts';
import { clamp, damp, wrapAngle } from '../core/shared.ts';
import type {
  GameMode,
  HubSpot,
  PushHit,
  RoadEdge,
  SaveState,
  Vec3,
  WorldApi,
} from '../core/types.ts';
import { BIKE_RADIUS, type BikeController } from './bike.ts';

export interface FootState {
  active: boolean;
  x: number;
  y: number;
  z: number;
  heading: number;
  speed: number;
  boostTimer: number;
  nearHub: HubSpot | null;
  nearBike: boolean;
  bikeDist: number;
}

export interface FootHost {
  world: WorldApi;
  events: EventBus;
  input: InputController;
  bike: BikeController;
  playerPos?: Vec3;
  save?: SaveState;
  scene?: THREE.Scene;
  onModeChange?: (mode: GameMode) => void;
  onStartSprint?: (hub: HubSpot) => void;
}

export interface FootSystem {
  state: FootState;
  active: boolean;
  dismount(): boolean;
  mount(): boolean;
  recallBike(): boolean;
  interact(): boolean;
  update(dt: number): void;
  dispose(): void;
}

const FOOT_RADIUS = 0.38;
const RECALL_BIKE_RADIUS = 0.45;
const DISMOUNT_MAX_SPEED_MS = 3.5;
const DISMOUNT_MAX_KMH = 12;
const MOUNT_RANGE_M = 3.2;
const HUB_RANGE_M = 7.5;
const WALK_SPEED_MS = 4.6;
const BOOST_WALK_SPEED_MS = 6.2;
const BOOST_DURATION_S = 25;
const TURN_RATE_RAD = 2.8;

interface FoodMenuItem {
  id: string;
  name: string;
  price: number;
  text: string;
  en: string;
}

const FOOD_MENU: readonly FoodMenuItem[] = [
  {
    id: 'mamak_teh_tarik',
    name: 'Teh Tarik',
    price: 3,
    text: 'Teh tarik kurang manis satu, boss! Minum panas-panas terus cergas.',
    en: 'One less-sweet teh tarik, boss! Drink it hot and feel the energy.',
  },
  {
    id: 'mamak_roti_canai',
    name: 'Roti Canai',
    price: 4,
    text: 'Roti canai garing kuah banjir siap! Lepas ni laju macam kilat.',
    en: 'Crispy roti canai flooded with dhal is ready! You will fly like lightning.',
  },
  {
    id: 'alor_char_kuey_teow',
    name: 'Char Kuey Teow',
    price: 9,
    text: 'Char Kuey Teow wok hei Jalan Alor baru angkat! Makan dulu baru jalan.',
    en: 'Smoky Jalan Alor Char Kuey Teow fresh off the wok! Eat up before riding.',
  },
  {
    id: 'mamak_nasi_lemak',
    name: 'Nasi Lemak Bungkus',
    price: 6,
    text: 'Nasi lemak sambal pedas extra bilis! Mantap untuk meronda malam ni.',
    en: 'Spicy nasi lemak with extra anchovies! Great fuel for tonight.',
  },
];

// Merges colored primitives into a single BufferGeometry so the rider renders in 1 draw call.
function mergeColoredParts(
  parts: Array<{ geo: THREE.BufferGeometry; color: number }>,
): THREE.BufferGeometry {
  let totalVerts = 0;
  const prepared = parts.map((p) => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    totalVerts += g.getAttribute('position').count;
    p.geo.dispose();
    return { g, color: new THREE.Color(p.color) };
  });

  const pos = new Float32Array(totalVerts * 3);
  const nor = new Float32Array(totalVerts * 3);
  const col = new Float32Array(totalVerts * 3);
  let cursor = 0;

  for (const item of prepared) {
    const pAttr = item.g.getAttribute('position');
    const nAttr = item.g.getAttribute('normal');
    pos.set(pAttr.array as Float32Array, cursor * 3);
    nor.set(nAttr.array as Float32Array, cursor * 3);
    for (let i = 0; i < pAttr.count; i++) {
      const o = (cursor + i) * 3;
      col[o] = item.color.r;
      col[o + 1] = item.color.g;
      col[o + 2] = item.color.b;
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

interface LimbSlice {
  start: number;
  count: number;
  pivotY: number;
  sign: 1 | -1;
  amp: number;
}

interface SculptedFootRider {
  mesh: THREE.Mesh;
  geo: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  basePos: Float32Array;
  slices: LimbSlice[];
  lastSwing: number;
}

// Tapered limb geometry pivoted around y = 0 down to y = -len, then placed at its hip/shoulder socket.
function buildTaperedWalkLimb(rTop: number, rMid: number, rBot: number, len: number): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -len),
    new THREE.Vector2(rBot, -len * 0.96),
    new THREE.Vector2(rMid, -len * 0.48),
    new THREE.Vector2(rTop, -len * 0.06),
    new THREE.Vector2(0.0, 0.025),
  ];
  const geo = new THREE.LatheGeometry(pts, 12);
  geo.computeVertexNormals();
  return geo;
}

// Builds a single-draw-call sculpted walking rider avatar with articulated limb vertex slices for stride swing.
function createSculptedFootRider(): SculptedFootRider {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.06,
  });

  // 1. Torso + commuter sling bag + head with natural hair and street cap.
  const torsoPts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.80),
    new THREE.Vector2(0.145, 0.82),
    new THREE.Vector2(0.155, 0.98),
    new THREE.Vector2(0.185, 1.18),
    new THREE.Vector2(0.20, 1.29),
    new THREE.Vector2(0.145, 1.35),
    new THREE.Vector2(0.0, 1.36),
  ];
  const jacket = new THREE.LatheGeometry(torsoPts, 14);
  jacket.scale(1.04, 1.0, 0.66);

  const hips = new THREE.SphereGeometry(0.152, 12, 8);
  hips.scale(1.04, 0.66, 0.68);
  hips.translate(0, 0.81, 0);

  const collar = new THREE.CylinderGeometry(0.078, 0.095, 0.055, 12);
  collar.translate(0, 1.36, -0.005);

  const slingPack = new THREE.BoxGeometry(0.20, 0.28, 0.085);
  slingPack.rotateZ(-0.22);
  slingPack.translate(-0.01, 1.12, -0.14);

  const neck = new THREE.CylinderGeometry(0.054, 0.064, 0.11, 10);
  neck.translate(0, 1.41, 0.005);

  const head = new THREE.SphereGeometry(0.122, 14, 10);
  head.scale(0.94, 1.08, 1.02);
  head.translate(0, 1.52, 0.01);

  const capCrown = new THREE.SphereGeometry(0.130, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56);
  capCrown.scale(0.98, 1.05, 1.04);
  capCrown.translate(0, 1.54, 0.005);

  const capBrim = new THREE.CylinderGeometry(0.115, 0.122, 0.018, 12, 1, false, -Math.PI * 0.35, Math.PI * 0.7);
  capBrim.translate(0, 1.535, 0.095);

  const torsoGeo = mergeColoredParts([
    { geo: jacket, color: 0x222832 },
    { geo: hips, color: 0x243044 },
    { geo: collar, color: 0x16191f },
    { geo: slingPack, color: 0x181c23 },
    { geo: neck, color: 0xc9966f },
    { geo: head, color: 0xc9966f },
    { geo: capCrown, color: 0x1c2028 },
    { geo: capBrim, color: 0x161a22 },
  ]);

  // 2. Sculpted legs (dark denim jeans + contoured riding sneakers with light rubber soles).
  const makeLeg = (sx: number): THREE.BufferGeometry => {
    const leg = buildTaperedWalkLimb(0.078, 0.062, 0.048, 0.73);
    const shoeUpper = new THREE.BoxGeometry(0.105, 0.068, 0.21);
    shoeUpper.translate(0, -0.755, 0.035);
    const shoeSole = new THREE.BoxGeometry(0.112, 0.022, 0.22);
    shoeSole.translate(0, -0.795, 0.035);
    const merged = mergeColoredParts([
      { geo: leg, color: 0x243044 },
      { geo: shoeUpper, color: 0x262b34 },
      { geo: shoeSole, color: 0xcfd4dc },
    ]);
    merged.translate(sx * 0.095, 0.80, 0);
    return merged;
  };
  const legLGeo = makeLeg(1);
  const legRGeo = makeLeg(-1);

  // 3. Sculpted arms (charcoal jacket sleeves + natural hands).
  const makeArm = (sx: number): THREE.BufferGeometry => {
    const sleeve = buildTaperedWalkLimb(0.056, 0.046, 0.036, 0.50);
    const hand = new THREE.SphereGeometry(0.040, 10, 8);
    hand.translate(0, -0.52, 0.005);
    const merged = mergeColoredParts([
      { geo: sleeve, color: 0x202630 },
      { geo: hand, color: 0xc9966f },
    ]);
    merged.rotateZ(sx * 0.08);
    merged.translate(sx * 0.205, 1.30, 0);
    return merged;
  };
  const armLGeo = makeArm(1);
  const armRGeo = makeArm(-1);

  // Merge all parts into 1 BufferGeometry while recording each limb's vertex range for articulated stride.
  const chunks = [torsoGeo, legLGeo, legRGeo, armLGeo, armRGeo];
  const counts = chunks.map((c) => c.getAttribute('position').count);
  const totalVerts = counts.reduce((a, b) => a + b, 0);
  const pos = new Float32Array(totalVerts * 3);
  const nor = new Float32Array(totalVerts * 3);
  const col = new Float32Array(totalVerts * 3);
  let cursor = 0;
  const starts: number[] = [];
  for (let i = 0; i < chunks.length; i++) {
    starts.push(cursor);
    const g = chunks[i];
    pos.set(g.getAttribute('position').array as Float32Array, cursor * 3);
    nor.set(g.getAttribute('normal').array as Float32Array, cursor * 3);
    col.set(g.getAttribute('color').array as Float32Array, cursor * 3);
    cursor += counts[i];
    g.dispose();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingSphere();

  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'foot_rider';

  const slices: LimbSlice[] = [
    { start: starts[1], count: counts[1], pivotY: 0.80, sign: 1, amp: 0.44 },
    { start: starts[2], count: counts[2], pivotY: 0.80, sign: -1, amp: 0.44 },
    { start: starts[3], count: counts[3], pivotY: 1.30, sign: -1, amp: 0.36 },
    { start: starts[4], count: counts[4], pivotY: 1.30, sign: 1, amp: 0.36 },
  ];

  return {
    mesh,
    geo,
    material,
    basePos: new Float32Array(pos),
    slices,
    lastSwing: 0,
  };
}

function edgeLength(edge: RoadEdge): number {
  let len = 0;
  for (let i = 0; i < edge.pts.length - 1; i++) {
    const a = edge.pts[i];
    const b = edge.pts[i + 1];
    len += Math.hypot(b[0] - a[0], b[2] - a[2]);
  }
  return len;
}

function sampleEdgeTangent(edge: RoadEdge, s: number): { tx: number; tz: number } {
  const pts = edge.pts;
  if (pts.length < 2) return { tx: 0, tz: 1 };
  let rem = Math.max(0, s);
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const segLen = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
    if (rem <= segLen || i === pts.length - 2) {
      const inv = segLen > 1e-6 ? 1 / segLen : 1;
      return {
        tx: segLen > 1e-6 ? (p1[0] - p0[0]) * inv : 0,
        tz: segLen > 1e-6 ? (p1[2] - p0[2]) * inv : 1,
      };
    }
    rem -= segLen;
  }
  return { tx: 0, tz: 1 };
}

function hubRingColor(kind: HubSpot['kind']): number {
  switch (kind) {
    case 'mamak':
      return 0xffb300;
    case 'tapau':
      return 0xff5722;
    case 'bengkel':
      return 0x00bcd4;
    case 'sprint':
      return 0xffee58;
    default:
      return 0x66bb6a;
  }
}

// Manages street-level on-foot exploration, bike recall, and mamak/bengkel hub interactions.
export function createFoot(g: FootHost): FootSystem {
  const state: FootState = {
    active: false,
    x: g.bike.state.x,
    y: g.bike.state.y,
    z: g.bike.state.z,
    heading: g.bike.state.heading,
    speed: 0,
    boostTimer: 0,
    nearHub: null,
    nearBike: true,
    bikeDist: 0,
  };

  let menuIdx = 0;
  let walkClock = 0;
  const hit: PushHit = { nx: 0, nz: 0, depth: 0, kind: 'building' };
  const hubHit: PushHit = { nx: 0, nz: 0, depth: 0, kind: 'building' };
  const tmpVec: Vec3 = { x: 0, y: 0, z: 0 };

  // Resolves the sidewalk interaction point for a hub so hub rings and [E] proximity share one source of truth.
  function resolveHubSpotPos(h: HubSpot): { x: number; z: number } {
    let rx = h.x;
    let rz = h.z;
    if (
      (h.kind === 'mamak' || h.kind === 'tapau') &&
      typeof h.heading === 'number' &&
      Number.isFinite(h.heading)
    ) {
      const fx = rx + Math.sin(h.heading) * 1.9;
      const fz = rz + Math.cos(h.heading) * 1.9;
      const hy = g.world.groundY(fx, fz, h.y ?? 0);
      if (g.world.surface(fx, fz, hy) !== 'road' && !g.world.pushOut(fx, fz, hy, 0.45, hubHit)) {
        return { x: fx, z: fz };
      }
    }
    if (g.world.surface(rx, rz, 0) === 'road') {
      const m = g.world.nearestEdge(rx, rz, 20, 0);
      if (m) {
        const side = (rx - m.x) * m.tz + (rz - m.z) * -m.tx >= 0 ? 1 : -1;
        const off = m.edge.width * 0.5 + 1.4;
        rx = m.x + m.tz * off * side;
        rz = m.z - m.tx * off * side;
      }
    }
    return { x: rx, z: rz };
  }

  // Optional lightweight visuals: articulated walking rider avatar + 1 draw call hub rings.
  let riderAvatar: SculptedFootRider | null = null;
  let hubRings: THREE.InstancedMesh | null = null;
  let hubRingGeo: THREE.RingGeometry | null = null;
  let hubRingMat: THREE.MeshBasicMaterial | null = null;

  if (g.scene) {
    riderAvatar = createSculptedFootRider();
    riderAvatar.mesh.visible = false;
    g.scene.add(riderAvatar.mesh);

    const hubs = g.world.city.hubs;
    if (hubs.length > 0) {
      // Subtle sidewalk hub ground marker anchored cleanly off road asphalt.
      hubRingGeo = new THREE.RingGeometry(0.85, 1.08, 28);
      hubRingGeo.rotateX(-Math.PI * 0.5);
      hubRingMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      hubRings = new THREE.InstancedMesh(hubRingGeo, hubRingMat, hubs.length);
      hubRings.name = 'kl_hub_rings';
      hubRings.frustumCulled = false;
      const mat4 = new THREE.Matrix4();
      const color = new THREE.Color();
      for (let i = 0; i < hubs.length; i++) {
        const h = hubs[i];
        const pos = resolveHubSpotPos(h);
        const hy = g.world.groundY(pos.x, pos.z, h.y ?? 0);
        mat4.makeTranslation(pos.x, hy + 0.018, pos.z);
        hubRings.setMatrixAt(i, mat4);
        color.setHex(hubRingColor(h.kind));
        hubRings.setColorAt(i, color);
      }
      hubRings.instanceMatrix.needsUpdate = true;
      if (hubRings.instanceColor) hubRings.instanceColor.needsUpdate = true;
      g.scene.add(hubRings);
    }
  }

  function clampToBounds(x: number, z: number, r: number): { x: number; z: number } {
    const b = g.world.bounds;
    return {
      x: clamp(x, b.minX + r, b.maxX - r),
      z: clamp(z, b.minZ + r, b.maxZ - r),
    };
  }

  function resolvePlayerWalls(x: number, z: number, y: number, r: number): { x: number; z: number } {
    let px = x;
    let pz = z;
    for (let pass = 0; pass < 3; pass++) {
      if (!g.world.pushOut(px, pz, y, r, hit)) break;
      px += hit.nx * hit.depth;
      pz += hit.nz * hit.depth;
    }
    return clampToBounds(px, pz, r);
  }

  function refreshProximity(): void {
    const bx = g.bike.state.x;
    const bz = g.bike.state.z;
    const px = state.active ? state.x : bx;
    const pz = state.active ? state.z : bz;

    state.bikeDist = state.active ? Math.hypot(px - bx, pz - bz) : 0;
    state.nearBike =
      state.active &&
      state.bikeDist <= MOUNT_RANGE_M &&
      Math.abs(state.y - g.bike.state.y) <= 2.5;

    let closest: HubSpot | null = null;
    let closestD = HUB_RANGE_M;
    const py = state.active ? state.y : g.bike.state.y;
    const hubs = g.world.city.hubs;
    for (let i = 0; i < hubs.length; i++) {
      const h = hubs[i];
      const pos = resolveHubSpotPos(h);
      const hy = h.y ?? g.world.groundY(pos.x, pos.z, 0);
      if (Math.abs(py - hy) > 2.5) continue;
      const d = Math.hypot(px - pos.x, pz - pos.z);
      if (d <= closestD) {
        closestD = d;
        closest = h;
      }
    }
    state.nearHub = closest;
  }

  function syncPlayerPos(): void {
    if (!g.playerPos) return;
    if (state.active) {
      g.playerPos.x = state.x;
      g.playerPos.y = state.y;
      g.playerPos.z = state.z;
    } else {
      g.playerPos.x = g.bike.state.x;
      g.playerPos.y = g.bike.state.y;
      g.playerPos.z = g.bike.state.z;
    }
  }

  function syncRiderVisual(): void {
    if (!riderAvatar) return;
    riderAvatar.mesh.visible = state.active;
    if (!state.active) return;
    const moving = state.speed > 0.25 ? 1 : 0;
    const swing = moving ? Math.sin(walkClock * 8.5) : 0;
    const bob = moving ? Math.abs(swing) * 0.042 : 0;
    const sway = moving ? swing * 0.035 : 0;
    riderAvatar.mesh.position.set(state.x, state.y + bob, state.z);
    riderAvatar.mesh.rotation.set(moving * 0.04, state.heading, sway);

    // Articulate leg and arm walk swing in-place inside the single BufferGeometry (1 draw call).
    if (Math.abs(swing - riderAvatar.lastSwing) > 1e-4) {
      const posAttr = riderAvatar.geo.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const base = riderAvatar.basePos;
      for (const slice of riderAvatar.slices) {
        const ang = swing * slice.sign * slice.amp;
        const c = Math.cos(ang);
        const s = Math.sin(ang);
        const end = slice.start + slice.count;
        for (let v = slice.start; v < end; v++) {
          const o = v * 3;
          const dy = base[o + 1] - slice.pivotY;
          const dz = base[o + 2];
          arr[o] = base[o];
          arr[o + 1] = slice.pivotY + dy * c - dz * s;
          arr[o + 2] = dy * s + dz * c;
        }
      }
      posAttr.needsUpdate = true;
      riderAvatar.lastSwing = swing;
    }
  }

  function dismount(): boolean {
    if (state.active) return false;
    const b = g.bike.state;
    if (b.crashed) return false;
    if (b.kmh >= DISMOUNT_MAX_KMH && b.speed > DISMOUNT_MAX_SPEED_MS) return false;

    const sinH = Math.sin(b.heading);
    const cosH = Math.cos(b.heading);
    const leftX = cosH;
    const leftZ = -sinH;
    const minBikeClear = BIKE_RADIUS + FOOT_RADIUS + 0.1;

    // Prefer left (kerb) side first, then right side, then radial offsets outward.
    const candidates: Array<[number, number]> = [
      [b.x + leftX * 1.25, b.z + leftZ * 1.25],
      [b.x - leftX * 1.25, b.z - leftZ * 1.25],
    ];
    for (const rad of [1.25, 1.85, 2.6, 3.6, 5.0]) {
      for (let i = 0; i < 8; i++) {
        const ang = b.heading + (i * Math.PI) / 4;
        candidates.push([b.x + Math.sin(ang) * rad, b.z + Math.cos(ang) * rad]);
      }
    }

    let chosen: { x: number; y: number; z: number } | null = null;
    let waterFallback: { x: number; y: number; z: number } | null = null;
    let levelFallback: { x: number; y: number; z: number } | null = null;

    for (const [cx, cz] of candidates) {
      const clamped = clampToBounds(cx, cz, FOOT_RADIUS);
      const cy = g.world.groundY(clamped.x, clamped.z, b.y);
      const pushed = resolvePlayerWalls(clamped.x, clamped.z, cy, FOOT_RADIUS);
      const py = g.world.groundY(pushed.x, pushed.z, cy);

      if (g.world.pushOut(pushed.x, pushed.z, py, FOOT_RADIUS, hit)) continue;
      if (Math.hypot(pushed.x - b.x, pushed.z - b.z) < minBikeClear) continue;

      const sameLevel = Math.abs(py - b.y) <= 1.8;
      const isWater = g.world.surface(pushed.x, pushed.z, py) === 'water';
      if (sameLevel && !isWater) {
        chosen = { x: pushed.x, y: py, z: pushed.z };
        break;
      }
      if (!isWater && !levelFallback) {
        levelFallback = { x: pushed.x, y: py, z: pushed.z };
      } else if (!waterFallback) {
        waterFallback = { x: pushed.x, y: py, z: pushed.z };
      }
    }

    const spot = chosen ?? levelFallback ?? waterFallback;
    if (!spot) {
      const safe = resolvePlayerWalls(b.x + leftX * 2.0, b.z + leftZ * 2.0, b.y, FOOT_RADIUS);
      const sy = g.world.groundY(safe.x, safe.z, b.y);
      if (g.world.pushOut(safe.x, safe.z, sy, FOOT_RADIUS, hit)) return false;
      state.x = safe.x;
      state.y = sy;
      state.z = safe.z;
    } else {
      state.x = spot.x;
      state.y = spot.y;
      state.z = spot.z;
    }

    // Freeze parked kapcai cleanly with zero velocity.
    b.vx = 0;
    b.vz = 0;
    b.speed = 0;
    b.kmh = 0;
    b.throttle = 0;
    b.brake = 1;
    b.wheelie = false;
    b.superman = false;

    state.active = true;
    state.heading = b.heading;
    state.speed = 0;
    refreshProximity();
    syncPlayerPos();
    syncRiderVisual();
    g.events.emit('mode:change', { mode: 'foot', prev: 'ride' });
    g.onModeChange?.('foot');
    return true;
  }

  function mount(): boolean {
    if (!state.active) return false;
    refreshProximity();
    if (!state.nearBike) return false;

    state.active = false;
    state.speed = 0;
    state.x = g.bike.state.x;
    state.y = g.bike.state.y;
    state.z = g.bike.state.z;
    state.heading = g.bike.state.heading;
    refreshProximity();
    syncPlayerPos();
    syncRiderVisual();
    g.events.emit('mode:change', { mode: 'ride', prev: 'foot' });
    g.onModeChange?.('ride');
    return true;
  }

  function findNearestSameDeckEdges(
    px: number,
    py: number,
    pz: number,
    visitedEdges: Set<number>,
    maxResults: number,
  ): Array<{ edge: RoadEdge; s: number }> {
    const found: Array<{ edge: RoadEdge; s: number; dist: number }> = [];
    for (const edge of g.world.city.edges) {
      if (visitedEdges.has(edge.id) || edge.pts.length < 2) continue;
      let cum = 0;
      let bestDist = Infinity;
      let bestS = 0;
      let bestY = 0;
      for (let i = 0; i < edge.pts.length - 1; i++) {
        const p0 = edge.pts[i];
        const p1 = edge.pts[i + 1];
        const dx = p1[0] - p0[0];
        const dz = p1[2] - p0[2];
        const lenSq = dx * dx + dz * dz;
        const segLen = Math.sqrt(lenSq);
        const t = lenSq > 1e-10 ? clamp(((px - p0[0]) * dx + (pz - p0[2]) * dz) / lenSq, 0, 1) : 0;
        const cx = p0[0] + dx * t;
        const cz = p0[2] + dz * t;
        const d = Math.hypot(px - cx, pz - cz);
        if (d < bestDist) {
          bestDist = d;
          bestS = cum + t * segLen;
          bestY = p0[1] + (p1[1] - p0[1]) * t;
        }
        cum += segLen;
      }
      if (Math.abs(bestY - py) <= 2.5) {
        found.push({ edge, s: bestS, dist: bestDist });
      }
    }
    found.sort((a, b) => a.dist - b.dist);
    const out: Array<{ edge: RoadEdge; s: number }> = [];
    for (let i = 0; i < Math.min(maxResults, found.length); i++) {
      visitedEdges.add(found[i].edge.id);
      out.push({ edge: found[i].edge, s: found[i].s });
    }
    return out;
  }

  function findBestRecallSpot(): { x: number; y: number; z: number; heading: number } {
    const px = state.active ? state.x : g.bike.state.x;
    const py = state.active ? state.y : g.bike.state.y;
    const pz = state.active ? state.z : g.bike.state.z;

    const visitedEdges = new Set<number>();
    const edgesToTest: Array<{ edge: RoadEdge; s: number }> = [];
    let hasSameDeckEdge = false;

    const pushMatch = (mx: number, mz: number, maxDist: number): void => {
      const m = g.world.nearestEdge(mx, mz, maxDist, py);
      if (!m || visitedEdges.has(m.edge.id)) return;
      visitedEdges.add(m.edge.id);
      edgesToTest.push({ edge: m.edge, s: m.s });
      if (Math.abs(m.y - py) <= 2.5) {
        hasSameDeckEdge = true;
      }
    };

    for (const r of [60, 120, 250, 1000]) {
      pushMatch(px, pz, r);
      if (hasSameDeckEdge) break;
    }

    // Probe surrounding directions so adjacent streets and non-elevated roads are included.
    for (const r of [8, 16, 28, 42]) {
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        pushMatch(px + Math.cos(a) * r, pz + Math.sin(a) * r, 60);
      }
    }

    // If only off-deck edges (e.g. an overhead flyover) were matched, scan city edges directly.
    if (!hasSameDeckEdge) {
      const extra = findNearestSameDeckEdges(px, py, pz, visitedEdges, 6);
      for (const item of extra) {
        edgesToTest.push(item);
      }
    }

    type Spot = { x: number; y: number; z: number; heading: number; dist: number; sameLevel: boolean; isRoad: boolean };
    let best: Spot | null = null;
    const sOffsets = [0, 4, -4, 8, -8, 14, -14, 22, -22, 32, -32];

    const consider = (cand: Spot): void => {
      if (!best) {
        best = cand;
        return;
      }
      if (cand.sameLevel !== best.sameLevel) {
        if (cand.sameLevel) best = cand;
        return;
      }
      if (cand.isRoad !== best.isRoad) {
        if (cand.isRoad) best = cand;
        return;
      }
      if (cand.dist < best.dist) {
        best = cand;
      }
    };

    // Evaluate all collected candidate edges so recall always picks the globally closest spot.
    for (const item of edgesToTest) {
      const len = edgeLength(item.edge);
      if (len < 0.5) continue;
      const isOneWay = item.edge.oneway || item.edge.lanesB <= 0;

      for (const off of sOffsets) {
        const sTry = clamp(item.s + off, 0, len);
        const tangent = sampleEdgeTangent(item.edge, sTry);
        const laneOptions: Array<{ dir: 1 | -1; lane: number }> = isOneWay
          ? [
              { dir: 1, lane: 0 },
              { dir: 1, lane: Math.max(0, item.edge.lanesF - 1) },
            ]
          : [
              { dir: 1, lane: 0 },
              { dir: -1, lane: 0 },
            ];

        for (const opt of laneOptions) {
          g.world.lanePoint(item.edge, sTry, opt.lane, opt.dir, tmpVec);
          const clamped = clampToBounds(tmpVec.x, tmpVec.z, RECALL_BIKE_RADIUS + 0.05);
          const cy = g.world.groundY(clamped.x, clamped.z, tmpVec.y);
          if (g.world.pushOut(clamped.x, clamped.z, cy, RECALL_BIKE_RADIUS, hit)) continue;
          const surf = g.world.surface(clamped.x, clamped.z, cy);
          if (surf === 'water') continue;

          const d = Math.hypot(clamped.x - px, clamped.z - pz);
          if (d < BIKE_RADIUS + FOOT_RADIUS + 0.05 && edgesToTest.length > 0 && off === 0) {
            // Avoid parking dead on top of the player if a nearby offset exists.
            continue;
          }
          consider({
            x: clamped.x,
            y: cy,
            z: clamped.z,
            heading: wrapAngle(Math.atan2(tangent.tx * opt.dir, tangent.tz * opt.dir)),
            dist: d,
            sameLevel: Math.abs(cy - py) <= 2.0,
            isRoad: surf === 'road',
          });
        }
      }
    }

    if (best) {
      return {
        x: (best as Spot).x,
        y: (best as Spot).y,
        z: (best as Spot).z,
        heading: (best as Spot).heading,
      };
    }

    // Last-resort guarantee: push clear of colliders and re-verify pushOut at final ground y.
    const margin = RECALL_BIKE_RADIUS + 0.05;
    let fallbackSpot: { x: number; y: number; z: number } | null = null;
    for (const rad of [1.5, 3, 5, 8]) {
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const p1 = resolvePlayerWalls(px + Math.cos(a) * rad, pz + Math.sin(a) * rad, py, RECALL_BIKE_RADIUS);
        const c1 = clampToBounds(p1.x, p1.z, margin);
        const y1 = g.world.groundY(c1.x, c1.z, py);
        const p2 = resolvePlayerWalls(c1.x, c1.z, y1, RECALL_BIKE_RADIUS);
        const c2 = clampToBounds(p2.x, p2.z, margin);
        const y2 = g.world.groundY(c2.x, c2.z, y1);
        if (!g.world.pushOut(c2.x, c2.z, y2, RECALL_BIKE_RADIUS, hit)) {
          fallbackSpot = { x: c2.x, y: y2, z: c2.z };
          break;
        }
      }
      if (fallbackSpot) break;
    }

    if (fallbackSpot) {
      return { ...fallbackSpot, heading: state.heading };
    }
    const safe = clampToBounds(px + 1.5, pz, margin);
    const sy = g.world.groundY(safe.x, safe.z, py);
    return { x: safe.x, y: sy, z: safe.z, heading: state.heading };
  }

  function recallBike(): boolean {
    const spot = findBestRecallSpot();
    g.bike.place(spot.x, spot.z, spot.heading, spot.y);
    refreshProximity();
    if (!state.active) {
      state.x = spot.x;
      state.y = spot.y;
      state.z = spot.z;
      state.heading = spot.heading;
      syncPlayerPos();
    }
    g.events.emit('say', {
      id: 'bike_recall',
      speaker: 'Kapcai',
      text: 'Fuh, moto dah sampai tepi jalan!',
      en: 'Phew, your bike rolled right back to the kerb!',
      duration: 2.6,
    });
    return true;
  }

  function interact(): boolean {
    refreshProximity();
    const hub = state.nearHub;
    if (hub) {
      if (hub.kind === 'mamak' || hub.kind === 'tapau') {
        const item = FOOD_MENU[menuIdx % FOOD_MENU.length];
        menuIdx++;

        let freeTreat = false;
        if (g.save) {
          if (g.save.cash >= item.price) {
            g.save.cash -= item.price;
          } else {
            freeTreat = true;
          }
        }

        state.boostTimer = BOOST_DURATION_S;
        g.bike.state.boostTimer = Math.max(g.bike.state.boostTimer, BOOST_DURATION_S);
        g.events.emit('say', {
          id: freeTreat ? `${item.id}_free` : item.id,
          speaker: hub.name,
          text: freeTreat
            ? `${item.text} Takpe dik, uncle belanja malam ni!`
            : `${item.text} (-RM ${item.price})`,
          en: freeTreat
            ? `${item.en} No worries kid, uncle treats you tonight!`
            : `${item.en} (-RM ${item.price})`,
          duration: 3.4,
        });
        return true;
      }

      if (hub.kind === 'bengkel') {
        const prev: GameMode = state.active ? 'foot' : 'ride';
        g.events.emit('mode:change', { mode: 'bengkel', prev });
        g.onModeChange?.('bengkel');
        g.events.emit('say', {
          id: 'bengkel_enter',
          speaker: hub.name,
          text: 'Mari masuk dik, kita bikin tayar dengan ekzos kasi mantap!',
          en: 'Come on in, let us tune your tyres and exhaust!',
          duration: 3.0,
        });
        return true;
      }

      if (hub.kind === 'sprint') {
        if (g.onStartSprint) {
          g.onStartSprint(hub);
        } else {
          g.events.emit('say', {
            id: 'sprint_hub',
            speaker: hub.name,
            text: 'Litar malam dah sedia! Jom rempit Bukit Bintang ke KLCC.',
            en: 'The night loop is ready! Let us sprint Bukit Bintang to KLCC.',
            duration: 3.0,
          });
        }
        return true;
      }
    }

    if (state.active && state.nearBike) {
      return mount();
    }
    return false;
  }

  function update(rawDt: number): void {
    const dt = clamp(rawDt, 0, 0.05);
    if (state.boostTimer > 0) {
      state.boostTimer = Math.max(0, state.boostTimer - dt);
    }

    if (state.active) {
      const inp = g.input.state;
      const moveInput = clamp(inp.throttle - inp.brake, -1, 1);
      const steer = clamp(inp.steer, -1, 1);

      state.heading = wrapAngle(state.heading - steer * TURN_RATE_RAD * dt);
      const maxWalk = state.boostTimer > 0 ? BOOST_WALK_SPEED_MS : WALK_SPEED_MS;
      const targetSpeed = moveInput * maxWalk;
      state.speed = damp(state.speed, Math.abs(targetSpeed), 12, dt);

      const moveDist = targetSpeed * dt;
      if (Math.abs(moveDist) > 1e-6) {
        const nx = state.x + Math.sin(state.heading) * moveDist;
        const nz = state.z + Math.cos(state.heading) * moveDist;
        const nextY = g.world.groundY(nx, nz, state.y);
        const resolved = resolvePlayerWalls(nx, nz, nextY, FOOT_RADIUS);
        state.x = resolved.x;
        state.z = resolved.z;

        // Keep player cleanly outside parked bike capsule while walking around it.
        const minSep = BIKE_RADIUS + FOOT_RADIUS + 0.04;
        const dxB = state.x - g.bike.state.x;
        const dzB = state.z - g.bike.state.z;
        const dB = Math.hypot(dxB, dzB);
        if (dB < minSep) {
          const pushX = dB > 1e-5 ? dxB / dB : Math.cos(state.heading);
          const pushZ = dB > 1e-5 ? dzB / dB : -Math.sin(state.heading);
          const pushed = resolvePlayerWalls(
            g.bike.state.x + pushX * minSep,
            g.bike.state.z + pushZ * minSep,
            nextY,
            FOOT_RADIUS,
          );
          state.x = pushed.x;
          state.z = pushed.z;
        }
        state.y = damp(state.y, g.world.groundY(state.x, state.z, state.y), 18, dt);
        walkClock += dt;
      } else {
        const resolved = resolvePlayerWalls(state.x, state.z, state.y, FOOT_RADIUS);
        state.x = resolved.x;
        state.z = resolved.z;
        state.y = g.world.groundY(state.x, state.z, state.y);
      }

      syncPlayerPos();
    } else {
      state.x = g.bike.state.x;
      state.y = g.bike.state.y;
      state.z = g.bike.state.z;
      state.heading = g.bike.state.heading;
      state.speed = 0;
    }

    refreshProximity();
    syncRiderVisual();
  }

  function dispose(): void {
    if (riderAvatar) {
      g.scene?.remove(riderAvatar.mesh);
      riderAvatar.geo.dispose();
      riderAvatar.material.dispose();
      riderAvatar = null;
    }

    if (hubRings) {
      g.scene?.remove(hubRings);
      hubRings.dispose();
      hubRings = null;
    }
    hubRingGeo?.dispose();
    hubRingMat?.dispose();
    hubRingGeo = null;
    hubRingMat = null;
  }

  refreshProximity();

  return {
    state,
    get active() {
      return state.active;
    },
    dismount,
    mount,
    recallBike,
    interact,
    update,
    dispose,
  };
}
