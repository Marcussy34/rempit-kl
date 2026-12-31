import type * as THREE from 'three';
import { createKapcaiModel, type KapcaiModel } from '../actors/kapcai.ts';
import type { EventBus } from '../core/events.ts';
import type { InputController } from '../core/input.ts';
import { G, clamp, damp, wrapAngle } from '../core/shared.ts';
import type {
  BikeState,
  KapcaiStyle,
  PushHit,
  QualityConfig,
  TrafficCar,
  Vec3,
  WorldApi,
} from '../core/types.ts';

export interface BikeObstacle {
  id: number;
  x: number;
  z: number;
  y?: number;
  halfW: number;
  halfL: number;
  heading: number;
  speed?: number;
}

export interface BikeHost {
  world: WorldApi;
  events: EventBus;
  input: InputController;
  quality: QualityConfig;
  scene?: THREE.Scene;
  traffic?: { cars?: TrafficCar[] };
}

export interface BikeController {
  state: BikeState;
  model: KapcaiModel;
  update(dt: number): void;
  place(x: number, z: number, heading: number, y?: number): void;
  setStyle(style: KapcaiStyle): void;
  setObstacles(obs: BikeObstacle[]): void;
  toWorld(lx: number, ly: number, lz: number, out: Vec3): Vec3;
  toLocal(wx: number, wy: number, wz: number, out: Vec3): Vec3;
  dispose(): void;
}

// Narrow Malaysian kapcai collision radius (0.78 m width -> clean lane-splitting).
export const BIKE_RADIUS = 0.39;
const WHEEL_R = 0.285;
const MAX_STEP_DIST = 0.30;
const CRASH_REMOUNT_S = 1.4;
const NEAR_MISS_GAP_M = 0.6;
const NEAR_MISS_MIN_KMH = 40;
const NEAR_MISS_COOLDOWN_S = 2.5;
const BOUNDS_SOFT_MARGIN = 22;

// 5-speed sequential kapcai gearbox tuned for snappy 0 to 80 km/h and ~115/~140 km/h caps.
const GEAR_MIN_V = [0, 6.6, 12.2, 18.4, 24.6];
const GEAR_MAX_V = [7.8, 13.5, 20.0, 26.2, 41.0];
const GEAR_DRIVE = [10.2, 8.4, 6.9, 5.6, 5.4];
const DRAG_UPRIGHT = 0.0045;
const DRAG_SUPERMAN = 0.0029;
const ROLL_RES = 0.025;

function finiteOr(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback;
}

// Creates the sub-stepped arcade-sim kapcai physics controller and visual model.
export function createBike(g: BikeHost): BikeController {
  const model = createKapcaiModel(g.quality);
  let activeStyle: KapcaiStyle = {
    paint: 0xd93829,
    rim: 0xf4c430,
    sticker: 'racing',
    exhaust: 'stock',
  };
  model.setStyle(activeStyle);
  g.scene?.add(model.group);

  const state: BikeState = {
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vz: 0,
    heading: 0,
    speed: 0,
    kmh: 0,
    rpm: 0.16,
    gear: 1,
    steer: 0,
    lean: 0,
    wheeliePitch: 0,
    wheelie: false,
    superman: false,
    wheelSpin: 0,
    throttle: 0,
    brake: 0,
    indicator: 0,
    crashed: false,
    crashTimer: 0,
    comboPoints: 0,
    comboTimer: 0,
    boostTimer: 0,
    grounded: true,
    onElevated: false,
  };

  let injectedObstacles: BikeObstacle[] = [];
  const nearMissCooldowns = new Map<number, number>();
  const pushHit: PushHit = { nx: 0, nz: 0, depth: 0, kind: 'building' };

  let blinkClock = 0;
  let wobble = 0;
  let wobbleVel = 0;
  let wheelieHold = 0;
  let wheelieEmitAt = 0.35;
  let supermanHold = 0;
  let supermanEmitAt = 0.45;
  let prevY = 0;

  function pickGear(speed: number, curGear: BikeState['gear']): BikeState['gear'] {
    let gIdx = curGear - 1;
    while (gIdx < 4 && speed >= GEAR_MAX_V[gIdx]) gIdx++;
    while (gIdx > 0 && speed < GEAR_MIN_V[gIdx]) gIdx--;
    return (gIdx + 1) as BikeState['gear'];
  }

  function syncModel(dt: number): void {
    model.group.position.set(state.x, state.y, state.z);
    model.group.rotation.set(0, state.heading, 0);
    const blink = Math.floor(blinkClock * 2.6) % 2 === 0;
    model.setPose({
      steer: state.steer,
      lean: clamp(state.lean + wobble, -1, 1),
      wheelie: clamp(state.wheeliePitch / 0.52, 0, 1),
      superman: state.superman ? 1 : 0,
      wheelSpin: state.wheelSpin,
      throttle: state.throttle,
      brake: state.brake,
      indicator: state.indicator,
      blink,
      crashed: state.crashed ? clamp(state.crashTimer / CRASH_REMOUNT_S, 0, 1) : 0,
    });
    model.updateParticles(dt, state.speed, state.throttle, activeStyle.exhaust);
  }

  function clampHardToBounds(): void {
    const b = g.world.bounds;
    const minX = b.minX + BIKE_RADIUS;
    const maxX = b.maxX - BIKE_RADIUS;
    const minZ = b.minZ + BIKE_RADIUS;
    const maxZ = b.maxZ - BIKE_RADIUS;
    if (state.x < minX) {
      state.x = minX;
      if (state.vx < 0) state.vx = 0;
    } else if (state.x > maxX) {
      state.x = maxX;
      if (state.vx > 0) state.vx = 0;
    }
    if (state.z < minZ) {
      state.z = minZ;
      if (state.vz < 0) state.vz = 0;
    } else if (state.z > maxZ) {
      state.z = maxZ;
      if (state.vz > 0) state.vz = 0;
    }
  }

  function triggerCrash(nx: number, nz: number, impactSpeed: number, kind: 'building' | 'traffic' | 'bounds'): void {
    state.crashed = true;
    state.crashTimer = CRASH_REMOUNT_S;
    state.wheelie = false;
    state.superman = false;
    state.wheeliePitch *= 0.3;
    // Slight rebound away from obstacle so remount starts cleanly outside geometry.
    state.vx = nx * Math.min(3.5, impactSpeed * 0.2);
    state.vz = nz * Math.min(3.5, impactSpeed * 0.2);
    state.speed = Math.hypot(state.vx, state.vz);
    state.kmh = state.speed * 3.6;
    wobbleVel += (Math.random() > 0.5 ? 1 : -1) * 6;
    g.events.emit('bike:bump', {
      strength: clamp(impactSpeed / 20, 0.4, 1.0),
      kind,
      x: state.x,
      z: state.z,
    });
  }

  function resolveWorldCollisions(): void {
    // Run up to 2 passes so multi-wall corners and bounds settle cleanly.
    for (let pass = 0; pass < 2; pass++) {
      if (!g.world.pushOut(state.x, state.z, state.y, BIKE_RADIUS, pushHit)) break;
      state.x += pushHit.nx * pushHit.depth;
      state.z += pushHit.nz * pushHit.depth;

      const vn = state.vx * pushHit.nx + state.vz * pushHit.nz;
      if (vn < 0) {
        const impact = -vn;
        // Reflect/damp inward normal velocity while preserving glancing wall slide.
        state.vx -= pushHit.nx * vn * 1.15;
        state.vz -= pushHit.nz * vn * 1.15;
        state.vx *= 0.72;
        state.vz *= 0.72;
        state.speed = Math.hypot(state.vx, state.vz);
        state.kmh = state.speed * 3.6;

        if (pass === 0 && impact > 2.0) {
          const hitKind = pushHit.kind === 'bounds' ? 'bounds' : 'building';
          if (impact >= 16 && !state.crashed) {
            triggerCrash(pushHit.nx, pushHit.nz, impact, hitKind);
          } else {
            wobbleVel += (Math.random() > 0.5 ? 1 : -1) * clamp(impact * 0.45, 1.5, 4.5);
            g.events.emit('bike:bump', {
              strength: clamp(impact / 18, 0.12, 0.9),
              kind: hitKind,
              x: state.x,
              z: state.z,
            });
          }
        }
      }
    }
    clampHardToBounds();
  }

  function resolveObstacleList(obsList: readonly BikeObstacle[]): void {
    const kmh = state.speed * 3.6;
    for (let i = 0; i < obsList.length; i++) {
      const obs = obsList[i];
      if (obs.y !== undefined && Math.abs(obs.y - state.y) > 2.2) continue;

      const dxW = state.x - obs.x;
      const dzW = state.z - obs.z;
      const maxCheck = obs.halfW + obs.halfL + BIKE_RADIUS + NEAR_MISS_GAP_M + 0.5;
      if (Math.abs(dxW) > maxCheck || Math.abs(dzW) > maxCheck) continue;

      // Transform bike center into obstacle local frame (+z forward along obs.heading).
      const sinH = Math.sin(obs.heading);
      const cosH = Math.cos(obs.heading);
      const olx = dxW * cosH - dzW * sinH;
      const olz = dxW * sinH + dzW * cosH;

      const clx = clamp(olx, -obs.halfW, obs.halfW);
      const clz = clamp(olz, -obs.halfL, obs.halfL);
      const ex = olx - clx;
      const ez = olz - clz;
      const dist = Math.hypot(ex, ez);
      const clearance = dist - BIKE_RADIUS;

      if (dist >= BIKE_RADIUS) {
        if (clearance <= NEAR_MISS_GAP_M && kmh > NEAR_MISS_MIN_KMH && !state.crashed) {
          if (!nearMissCooldowns.has(obs.id)) {
            nearMissCooldowns.set(obs.id, NEAR_MISS_COOLDOWN_S);
            const reward = Math.round(15 + (1 - clearance / NEAR_MISS_GAP_M) * 25);
            state.comboPoints += 40;
            state.comboTimer = 3.0;
            g.events.emit('bike:nearmiss', {
              speed: kmh,
              dist: Math.max(0, clearance),
              reward,
            });
          }
        }
        continue;
      }

      // Collision: compute outward normal in obstacle local frame, then convert to world.
      let nlx = 0;
      let nlz = 1;
      let depth = BIKE_RADIUS - dist;
      if (dist > 1e-5) {
        nlx = ex / dist;
        nlz = ez / dist;
      } else {
        const penX = obs.halfW - Math.abs(olx);
        const penZ = obs.halfL - Math.abs(olz);
        if (penX < penZ) {
          nlx = olx >= 0 ? 1 : -1;
          nlz = 0;
          depth = penX + BIKE_RADIUS;
        } else {
          nlx = 0;
          nlz = olz >= 0 ? 1 : -1;
          depth = penZ + BIKE_RADIUS;
        }
      }

      const nwx = nlx * cosH + nlz * sinH;
      const nwz = -nlx * sinH + nlz * cosH;

      state.x += nwx * depth;
      state.z += nwz * depth;

      const obsVx = Math.sin(obs.heading) * (obs.speed ?? 0);
      const obsVz = Math.cos(obs.heading) * (obs.speed ?? 0);
      const rvx = state.vx - obsVx;
      const rvz = state.vz - obsVz;
      const vn = rvx * nwx + rvz * nwz;

      if (vn < 0) {
        const impact = -vn;
        state.vx -= nwx * vn * 1.1;
        state.vz -= nwz * vn * 1.1;
        state.vx *= 0.85;
        state.vz *= 0.85;
        state.speed = Math.hypot(state.vx, state.vz);
        state.kmh = state.speed * 3.6;

        const fwdX = Math.sin(state.heading);
        const fwdZ = Math.cos(state.heading);
        const headOn = Math.abs(fwdX * nwx + fwdZ * nwz);

        if (impact >= 11 && headOn >= 0.65 && !state.crashed) {
          triggerCrash(nwx, nwz, impact, 'traffic');
        } else if (impact > 1.2) {
          wobbleVel += (Math.random() > 0.5 ? 1 : -1) * clamp(impact * 0.55, 1.5, 4.5);
          g.events.emit('bike:bump', {
            strength: clamp(impact / 18, 0.1, 0.85),
            kind: 'traffic',
            x: state.x,
            z: state.z,
          });
        }
      }
    }
  }

  function place(x: number, z: number, heading: number, y?: number): void {
    state.x = x;
    state.z = z;
    state.heading = wrapAngle(heading);
    state.y = y ?? g.world.groundY(x, z, state.y);
    prevY = state.y;
    state.grounded = true;
    state.onElevated = state.y > 0.35;
    state.vx = 0;
    state.vz = 0;
    state.speed = 0;
    state.kmh = 0;
    state.rpm = 0.16;
    state.gear = 1;
    state.steer = 0;
    state.lean = 0;
    state.wheeliePitch = 0;
    state.wheelie = false;
    state.superman = false;
    state.crashed = false;
    state.crashTimer = 0;
    wobble = 0;
    wobbleVel = 0;
    wheelieHold = 0;
    supermanHold = 0;
    nearMissCooldowns.clear();
    syncModel(0);
  }

  function setStyle(style: KapcaiStyle): void {
    activeStyle = { ...style };
    model.setStyle(activeStyle);
  }

  function setObstacles(obs: BikeObstacle[]): void {
    injectedObstacles = obs;
  }

  function toWorld(lx: number, ly: number, lz: number, out: Vec3): Vec3 {
    const s = Math.sin(state.heading);
    const c = Math.cos(state.heading);
    out.x = state.x + lx * c + lz * s;
    out.y = state.y + ly;
    out.z = state.z - lx * s + lz * c;
    return out;
  }

  function toLocal(wx: number, wy: number, wz: number, out: Vec3): Vec3 {
    const dx = wx - state.x;
    const dy = wy - state.y;
    const dz = wz - state.z;
    const s = Math.sin(state.heading);
    const c = Math.cos(state.heading);
    out.x = dx * c - dz * s;
    out.y = dy;
    out.z = dx * s + dz * c;
    return out;
  }

  function update(rawDt: number): void {
    const dt = clamp(rawDt, 0, 1 / 30);
    if (dt <= 0) {
      syncModel(0);
      return;
    }

    blinkClock += dt;

    // Tick per-obstacle near-miss cooldowns.
    for (const [id, rem] of nearMissCooldowns) {
      const next = rem - dt;
      if (next <= 0) nearMissCooldowns.delete(id);
      else nearMissCooldowns.set(id, next);
    }

    if (g.input.consumePress('leftSignal')) {
      state.indicator = state.indicator === -1 ? 0 : -1;
    }
    if (g.input.consumePress('rightSignal')) {
      state.indicator = state.indicator === 1 ? 0 : 1;
    }

    if (state.comboTimer > 0) {
      state.comboTimer = Math.max(0, state.comboTimer - dt);
      if (state.comboTimer === 0 && !state.wheelie && !state.superman) {
        state.comboPoints = 0;
      }
    }
    if (state.boostTimer > 0) {
      state.boostTimer = Math.max(0, state.boostTimer - dt);
    }

    // Spring-damp glancing scrape wobble.
    wobbleVel += (-wobble * 34 - wobbleVel * 6.5) * dt;
    wobble = clamp(wobble + wobbleVel * dt, -0.55, 0.55);

    const wet = clamp(G.uWet.value, 0, 1);
    const grip = 1 - wet * 0.3;

    // Comical crash tumble + fast 1.4 s auto-remount.
    if (state.crashed) {
      state.crashTimer -= dt;
      state.throttle = 0;
      state.brake = 1;
      state.wheelie = false;
      state.superman = false;
      state.wheeliePitch = damp(state.wheeliePitch, 0, 8, dt);
      state.lean = damp(state.lean, 0, 8, dt);
      const decel = Math.exp(-3.8 * dt);
      state.vx *= decel;
      state.vz *= decel;
      state.x += state.vx * dt;
      state.z += state.vz * dt;
      const crashGroundY = g.world.groundY(state.x, state.z, prevY);
      state.y = damp(prevY, crashGroundY, 24, dt);
      prevY = state.y;
      resolveWorldCollisions();
      state.speed = Math.hypot(state.vx, state.vz);
      state.kmh = state.speed * 3.6;
      if (state.crashTimer <= 0) {
        state.crashed = false;
        state.crashTimer = 0;
        state.vx = 0;
        state.vz = 0;
        state.speed = 0;
        state.kmh = 0;
        wobble = 0;
        wobbleVel = 0;
      }
      syncModel(dt);
      return;
    }

    const inp = g.input.state;
    const rawThrottle = clamp(inp.throttle, 0, 1);
    const rawBrake = clamp(inp.brake, 0, 1);
    const rawSteer = clamp(inp.steer, -1, 1);

    // Gentle auto-braking U-turn assist near KL world boundary so player stays inside map.
    const b = g.world.bounds;
    let edgeSteerBias = 0;
    let edgeBrake = 0;
    const cx = (b.minX + b.maxX) * 0.5;
    const cz = (b.minZ + b.maxZ) * 0.5;
    const distEdge = Math.min(
      state.x - b.minX,
      b.maxX - state.x,
      state.z - b.minZ,
      b.maxZ - state.z,
    );
    if (distEdge < BOUNDS_SOFT_MARGIN) {
      const fwdX = Math.sin(state.heading);
      const fwdZ = Math.cos(state.heading);
      const toCenterX = cx - state.x;
      const toCenterZ = cz - state.z;
      const lenC = Math.hypot(toCenterX, toCenterZ) || 1;
      const nxC = toCenterX / lenC;
      const nzC = toCenterZ / lenC;
      const outward = -(fwdX * nxC + fwdZ * nzC);
      if (outward > 0.15) {
        const strength = clamp((1 - distEdge / BOUNDS_SOFT_MARGIN) * outward, 0, 1);
        const cross = fwdX * nzC - fwdZ * nxC;
        edgeSteerBias = Math.sign(cross || 1) * strength;
        edgeBrake = strength * 0.5;
      }
    }

    const steerTarget = clamp(rawSteer + edgeSteerBias, -1, 1);
    state.throttle = rawThrottle;
    state.brake = Math.max(rawBrake, edgeBrake);
    state.steer = damp(state.steer, steerTarget, 11, dt);

    // Compute forward and left basis from current heading.
    const estSpeed = Math.max(state.speed, Math.hypot(state.vx, state.vz));
    const subSteps = clamp(Math.ceil((Math.max(estSpeed, 9) * dt) / MAX_STEP_DIST), 1, 16);
    const subDt = dt / subSteps;

    const wantSuperman = inp.superman && state.kmh > 60;
    const wantWheelie = inp.wheelie && state.throttle > 0.15 && state.speed > 2.5 && !wantSuperman;
    state.superman = wantSuperman;
    state.wheelie = wantWheelie;

    const trafficCars = g.traffic?.cars;

    for (let step = 0; step < subSteps; step++) {
      let fwdX = Math.sin(state.heading);
      let fwdZ = Math.cos(state.heading);
      let leftX = Math.cos(state.heading);
      let leftZ = -Math.sin(state.heading);

      let vFwd = state.vx * fwdX + state.vz * fwdZ;
      let vLat = state.vx * leftX + state.vz * leftZ;

      const absV = Math.abs(vFwd);
      state.gear = pickGear(absV, state.gear);
      const gIdx = state.gear - 1;
      const driveAccel = GEAR_DRIVE[gIdx] * (state.boostTimer > 0 ? 1.18 : 1.0);
      const dragK = state.superman ? DRAG_SUPERMAN : DRAG_UPRIGHT;

      // Engine thrust, aerodynamic drag, rolling resistance, and braking.
      const thrust = state.throttle * driveAccel;
      const drag = dragK * vFwd * absV + ROLL_RES * vFwd;
      const brakeDecel = state.brake * (16.5 * grip);

      vFwd += (thrust - drag) * subDt;
      if (state.brake > 0.5 && state.throttle < 0.05 && vFwd <= 0.15) {
        // Hold brake from rest or while reversing to creep backward cleanly up to -2.8 m/s.
        vFwd = Math.max(-2.8, vFwd - 2.2 * subDt);
      } else if (state.brake > 0.01) {
        if (vFwd > 0) vFwd = Math.max(0, vFwd - brakeDecel * subDt);
        else if (vFwd < 0) vFwd = Math.min(0, vFwd + brakeDecel * subDt);
      }

      // Steering rate drops smoothly at speed and tightens down during Superman/wheelie.
      const speedTurnFactor = clamp(Math.abs(vFwd) / 5.0, 0, 1);
      const baseMaxTurn = 2.15 / (1 + Math.abs(vFwd) * 0.036);
      const stuntScale = state.superman ? 0.55 : state.wheelie ? 0.58 : 1.0;
      const dirSign = vFwd >= -0.05 ? 1 : -1;
      // Right steer (+1) decreases heading toward -x; left steer (-1) increases heading toward +x.
      state.heading = wrapAngle(
        state.heading - state.steer * baseMaxTurn * stuntScale * speedTurnFactor * dirSign * subDt,
      );

      // Recompute basis after heading step and damp lateral slip based on road wetness grip.
      fwdX = Math.sin(state.heading);
      fwdZ = Math.cos(state.heading);
      leftX = Math.cos(state.heading);
      leftZ = -Math.sin(state.heading);
      vLat *= Math.exp(-(9.5 * grip) * subDt);

      state.vx = fwdX * vFwd + leftX * vLat;
      state.vz = fwdZ * vFwd + leftZ * vLat;

      state.x += state.vx * subDt;
      state.z += state.vz * subDt;

      // Ground height tracking across smooth 0.14 m kerbs, elevated flyovers, and recessed Klang river.
      const nextY = g.world.groundY(state.x, state.z, prevY);
      const deltaY = nextY - prevY;
      const isKerbStep = Math.abs(deltaY) <= 0.25;
      state.grounded = isKerbStep || nextY >= prevY - 0.8;
      state.onElevated = nextY > 0.35;
      const yLambda = isKerbStep ? (deltaY >= 0 ? 34 : 28) : (deltaY > 0 ? 28 : 14);
      state.y = damp(prevY, nextY, yLambda, subDt);
      prevY = state.y;

      resolveWorldCollisions();
      if (injectedObstacles.length > 0) {
        resolveObstacleList(injectedObstacles);
      }
      if (trafficCars && trafficCars.length > 0) {
        resolveObstacleList(trafficCars);
      }
      // Re-enforce walls and world bounds after obstacle separation prevents squeezing through.
      if (injectedObstacles.length > 0 || (trafficCars && trafficCars.length > 0)) {
        resolveWorldCollisions();
      }

      // Hard NaN guard per sub-step.
      state.x = finiteOr(state.x, 0);
      state.y = finiteOr(state.y, 0);
      state.z = finiteOr(state.z, 0);
      state.vx = finiteOr(state.vx, 0);
      state.vz = finiteOr(state.vz, 0);
      state.heading = finiteOr(state.heading, 0);
    }

    state.speed = Math.hypot(state.vx, state.vz);
    state.kmh = state.speed * 3.6;

    // Smooth RPM curve across gears 1..5 with idle rev buzz.
    const gIdx = state.gear - 1;
    const loV = GEAR_MIN_V[gIdx] * 0.65;
    const hiV = GEAR_MAX_V[gIdx];
    const ratio = clamp((state.speed - loV) / Math.max(1, hiV - loV), 0, 1);
    const targetRpm = state.speed < 0.8
      ? 0.14 + state.throttle * 0.38
      : clamp(0.24 + ratio * 0.72, 0.14, 1.0);
    state.rpm = damp(state.rpm, targetRpm, 9, dt);

    // Lean and wheelie visual angles.
    const leanTarget = state.steer * clamp(state.speed / 12, 0, 1) * (state.superman ? 0.52 : 0.88);
    state.lean = damp(state.lean, leanTarget, 9, dt);

    const wheelieTarget = state.wheelie ? 0.48 + state.throttle * 0.06 : 0;
    state.wheeliePitch = damp(state.wheeliePitch, wheelieTarget, state.wheelie ? 4.8 : 7.5, dt);

    // Advance spinning wheel angle cleanly.
    state.wheelSpin = (state.wheelSpin + (state.speed / WHEEL_R) * dt) % (Math.PI * 2);

    // Track continuous stunts and award combo points + events.
    if (state.wheelie) {
      wheelieHold += dt;
      state.comboPoints += Math.round(45 * dt);
      state.comboTimer = 2.6;
      if (wheelieHold >= wheelieEmitAt) {
        wheelieEmitAt += 1.0;
        const pts = Math.round(60 + wheelieHold * 35);
        g.events.emit('bike:stunt', {
          kind: 'wheelie',
          duration: wheelieHold,
          points: pts,
          reward: Math.round(pts * 0.25),
        });
      }
    } else {
      wheelieHold = 0;
      wheelieEmitAt = 0.35;
    }

    if (state.superman) {
      supermanHold += dt;
      state.comboPoints += Math.round(65 * dt);
      state.comboTimer = 2.6;
      if (supermanHold >= supermanEmitAt) {
        supermanEmitAt += 1.2;
        const pts = Math.round(90 + supermanHold * 45);
        g.events.emit('bike:stunt', {
          kind: 'superman',
          duration: supermanHold,
          points: pts,
          reward: Math.round(pts * 0.3),
        });
      }
    } else {
      supermanHold = 0;
      supermanEmitAt = 0.45;
    }

    syncModel(dt);
  }

  function dispose(): void {
    g.scene?.remove(model.group);
    model.dispose();
  }

  syncModel(0);

  return {
    state,
    model,
    update,
    place,
    setStyle,
    setObstacles,
    toWorld,
    toLocal,
    dispose,
  };
}
