import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createKapcaiModel } from '../src/actors/kapcai.ts';
import { EventBus } from '../src/core/events.ts';
import { createInput } from '../src/core/input.ts';
import { G, QUALITY } from '../src/core/shared.ts';
import type { BuildingFootprint, CityData, Vec3 } from '../src/core/types.ts';
import { createWorld, ROAD_Y, SIDEWALK_Y } from '../src/world/world.ts';
import { createBike, type BikeObstacle } from '../src/game/bike.ts';

function makeFlatCity(halfSize = 250): CityData {
  return {
    origin: { lat: 3.1466, lon: 101.7113 },
    bounds: {
      minX: -halfSize,
      maxX: halfSize,
      minZ: -halfSize,
      maxZ: halfSize,
    },
    nodes: [
      { id: 1, x: 0, z: -halfSize, y: 0, junction: false },
      { id: 2, x: 0, z: halfSize, y: 0, junction: false },
    ],
    edges: [
      {
        id: 1,
        a: 1,
        b: 2,
        pts: [
          [0, 0, -halfSize],
          [0, 0, halfSize],
        ],
        lanesF: 2,
        lanesB: 2,
        width: 14,
        speed: 60,
        oneway: false,
        cls: 'primary',
        name: 'Jalan Bukit Bintang',
        elevated: false,
      },
    ],
    signals: [],
    monorail: [],
    cameras: [],
    landmarks: [],
    hubs: [],
    routes: [],
  };
}

function makeBikeHarness(halfSize = 250) {
  G.uWet.value = 0;
  const city = makeFlatCity(halfSize);
  const world = createWorld(city);
  const events = new EventBus();
  const input = createInput();
  const bike = createBike({
    world,
    events,
    input,
    quality: QUALITY.high,
  });
  return { city, world, events, input, bike };
}

function stepMany(fn: (dt: number) => void, count: number, dt = 1 / 60): void {
  for (let i = 0; i < count; i++) {
    fn(dt);
  }
}

describe('kapcai bike physics and coordinates', () => {
  it('accelerates past 70 km/h within 5 seconds, shifts gears 1 to 5, and tops out near 115 km/h upright', () => {
    const { bike, input } = makeBikeHarness(2000);
    bike.place(0, 0, 0);
    input.setTouch({ throttle: 1, brake: 0, steer: 0, superman: false, wheelie: false });

    const seenGears = new Set<number>();
    let kmhAt5s = 0;

    for (let i = 1; i <= 60 * 18; i++) {
      bike.update(1 / 60);
      seenGears.add(bike.state.gear);
      if (i === 60 * 5) {
        kmhAt5s = bike.state.kmh;
      }
    }

    expect(kmhAt5s).toBeGreaterThan(70);
    expect(seenGears).toEqual(new Set([1, 2, 3, 4, 5]));
    expect(bike.state.kmh).toBeGreaterThanOrEqual(108);
    expect(bike.state.kmh).toBeLessThanOrEqual(122);
    bike.dispose();
    input.dispose();
  });

  it('reduces drag in Superman tuck above 60 km/h for ~140 km/h top speed and softer turn rate', () => {
    // Compare top speed and turn rate in upright vs Superman.
    const upright = makeBikeHarness(3000);
    upright.bike.place(0, 0, 0);
    upright.input.setTouch({ throttle: 1, superman: false, steer: 0 });
    stepMany((dt) => upright.bike.update(dt), 60 * 18, 1 / 60);

    const superman = makeBikeHarness(3000);
    superman.bike.place(0, 0, 0);
    superman.input.setTouch({ throttle: 1, superman: true, steer: 0 });
    stepMany((dt) => superman.bike.update(dt), 60 * 22, 1 / 60);

    expect(superman.bike.state.superman).toBe(true);
    expect(superman.bike.state.kmh).toBeGreaterThanOrEqual(133);
    expect(superman.bike.state.kmh).toBeLessThanOrEqual(146);
    expect(superman.bike.state.kmh).toBeGreaterThan(upright.bike.state.kmh + 15);

    // Measure turning angle over 0.5 s at the same starting speed (~95 km/h).
    upright.bike.place(0, 0, 0);
    upright.bike.state.speed = 26.5;
    upright.bike.state.kmh = 26.5 * 3.6;
    upright.bike.state.vz = 26.5;
    upright.input.setTouch({ throttle: 1, steer: 1, superman: false });
    stepMany((dt) => upright.bike.update(dt), 30, 1 / 60);
    const uprightTurn = Math.abs(upright.bike.state.heading);

    superman.bike.place(0, 0, 0);
    superman.bike.state.speed = 26.5;
    superman.bike.state.kmh = 26.5 * 3.6;
    superman.bike.state.vz = 26.5;
    superman.input.setTouch({ throttle: 1, steer: 1, superman: true });
    stepMany((dt) => superman.bike.update(dt), 30, 1 / 60);
    const supermanTurn = Math.abs(superman.bike.state.heading);

    expect(supermanTurn).toBeLessThan(uprightTurn * 0.78);

    upright.bike.dispose();
    upright.input.dispose();
    superman.bike.dispose();
    superman.input.dispose();
  });

  it('pitches the front wheel up and emits bike:stunt during a wheelie', () => {
    const { bike, input, events } = makeBikeHarness(1000);
    const stunts: string[] = [];
    events.on('bike:stunt', (p) => stunts.push(p.kind));

    bike.place(0, 0, 0);
    input.setTouch({ throttle: 1, wheelie: true, superman: false, steer: 0 });
    stepMany((dt) => bike.update(dt), 120, 1 / 60);

    expect(bike.state.wheelie).toBe(true);
    expect(bike.state.wheeliePitch).toBeGreaterThan(0.25);
    expect(bike.state.comboPoints).toBeGreaterThan(0);
    expect(stunts).toContain('wheelie');

    bike.dispose();
    input.dispose();
  });

  it('lane-splits cleanly through a 1.2 m gap without crashing and emits bike:nearmiss', () => {
    const { bike, input, events } = makeBikeHarness(500);
    const nearMisses: number[] = [];
    const bumps: number[] = [];
    events.on('bike:nearmiss', (p) => nearMisses.push(p.dist));
    events.on('bike:bump', (p) => bumps.push(p.strength));

    // Two stopped cars straddling x = 0 with right edge at -0.6 m and left edge at +0.6 m (1.2 m gap).
    const obs: BikeObstacle[] = [
      { id: 101, x: -1.5, z: 22, halfW: 0.9, halfL: 2.2, heading: 0, speed: 0 },
      { id: 102, x: 1.5, z: 22, halfW: 0.9, halfL: 2.2, heading: 0, speed: 0 },
    ];
    bike.setObstacles(obs);
    bike.place(0, 0, 0);
    bike.state.speed = 16; // 57.6 km/h (> 40 km/h)
    bike.state.kmh = 57.6;
    bike.state.vz = 16;
    input.setTouch({ throttle: 0.4, brake: 0, steer: 0 });

    stepMany((dt) => bike.update(dt), 180, 1 / 60);

    expect(bike.state.z).toBeGreaterThan(28);
    expect(bike.state.crashed).toBe(false);
    expect(bumps.length).toBe(0);
    // One event per obstacle despite passing through dozens of frames.
    expect(nearMisses.length).toBe(2);
    expect(nearMisses.every((d) => d >= 0 && d <= 0.6)).toBe(true);

    bike.dispose();
    input.dispose();
  });

  it('prevents tunneling and NaN when driven 600 steps at 140 km/h into a building and world bounds', () => {
    const { bike, input, world, city } = makeBikeHarness(120);
    const bld: BuildingFootprint = {
      pts: [
        [-10, 20],
        [10, 20],
        [10, 32],
        [-10, 32],
      ],
      h: 25,
      district: 'bukit_bintang',
      style: 'commercial',
    };
    world.registerChunkColliders('block', [bld], []);

    // Case 1: straight south at 140 km/h into building spanning z = 20..32.
    bike.place(0, 0, 0);
    const v140 = 140 / 3.6;
    bike.state.speed = v140;
    bike.state.kmh = 140;
    bike.state.vx = 0;
    bike.state.vz = v140;
    input.setTouch({ throttle: 1, superman: true, steer: 0 });

    for (let i = 0; i < 600; i++) {
      // Continuously re-apply full 140 km/h launch pressure to stress anti-tunneling.
      if (!bike.state.crashed) {
        bike.state.speed = Math.max(bike.state.speed, v140);
        bike.state.vz = Math.max(bike.state.vz, v140);
      }
      bike.update(1 / 30);
      expect(Number.isFinite(bike.state.x)).toBe(true);
      expect(Number.isFinite(bike.state.y)).toBe(true);
      expect(Number.isFinite(bike.state.z)).toBe(true);
      expect(Number.isFinite(bike.state.vx)).toBe(true);
      expect(Number.isFinite(bike.state.vz)).toBe(true);
      expect(Number.isFinite(bike.state.heading)).toBe(true);
      // Must never pass south through the building footprint.
      expect(bike.state.z).toBeLessThan(20.0);
    }

    // Case 2: straight east at 140 km/h into world.bounds.maxX.
    bike.place(0, 0, Math.PI / 2);
    bike.state.crashed = false;
    bike.state.crashTimer = 0;
    bike.state.speed = v140;
    bike.state.kmh = 140;
    bike.state.vx = v140;
    bike.state.vz = 0;

    for (let i = 0; i < 600; i++) {
      bike.update(1 / 30);
      expect(Number.isFinite(bike.state.x)).toBe(true);
      expect(Number.isFinite(bike.state.z)).toBe(true);
      expect(Number.isFinite(bike.state.vx)).toBe(true);
      expect(Number.isFinite(bike.state.vz)).toBe(true);
      expect(bike.state.x).toBeGreaterThanOrEqual(city.bounds.minX);
      expect(bike.state.x).toBeLessThanOrEqual(city.bounds.maxX);
      expect(bike.state.z).toBeGreaterThanOrEqual(city.bounds.minZ);
      expect(bike.state.z).toBeLessThanOrEqual(city.bounds.maxZ);
    }

    bike.dispose();
    input.dispose();
  });

  it('round-trips toWorld and toLocal accurately for arbitrary positions and headings', () => {
    const { bike, input } = makeBikeHarness(500);
    const outW: Vec3 = { x: 0, y: 0, z: 0 };
    const outL: Vec3 = { x: 0, y: 0, z: 0 };

    const cases: Array<[number, number, number, number, number, number, number]> = [
      [0, 0, 0, 0, 1.2, 0.5, -0.8],
      [42.5, -18.3, Math.PI / 2, 0, 0.3, 1.4, 2.2],
      [-77.1, 105.4, -2.17, 6.0, -1.5, 0.9, 3.1],
      [12.0, -55.0, 2.85, 0, 0.0, 0.0, 0.0],
    ];

    for (const [bx, bz, h, by, lx, ly, lz] of cases) {
      bike.place(bx, bz, h, by);
      bike.toWorld(lx, ly, lz, outW);
      bike.toLocal(outW.x, outW.y, outW.z, outL);
      expect(outL.x).toBeCloseTo(lx, 5);
      expect(outL.y).toBeCloseTo(ly, 5);
      expect(outL.z).toBeCloseTo(lz, 5);
    }

    // Check facing east (+x) at heading = PI/2 maps local +z forward to +x and local +x left to -z.
    bike.place(10, 20, Math.PI / 2, 0);
    bike.toWorld(0, 0, 2, outW);
    expect(outW.x).toBeCloseTo(12, 5);
    expect(outW.z).toBeCloseTo(20, 5);
    bike.toWorld(1, 0, 0, outW);
    expect(outW.x).toBeCloseTo(10, 5);
    expect(outW.z).toBeCloseTo(19, 5);

    bike.dispose();
    input.dispose();
  });

  it('reverses smoothly below -1.5 m/s when holding brake from rest without cancelling against braking', () => {
    const { bike, input } = makeBikeHarness(500);
    bike.place(0, 0, 0);
    input.setTouch({ throttle: 0, brake: 1, steer: 0, superman: false, wheelie: false });

    let prevZ = bike.state.z;
    let movedBack = 0;
    for (let i = 0; i < 120; i++) {
      bike.update(1 / 60);
      if (i > 10) {
        expect(bike.state.vz).toBeLessThan(0);
        expect(bike.state.z).toBeLessThanOrEqual(prevZ);
      }
      movedBack = bike.state.z;
      prevZ = bike.state.z;
    }

    expect(bike.state.vz).toBeLessThan(-1.5);
    expect(bike.state.vz).toBeGreaterThanOrEqual(-2.85);
    expect(movedBack).toBeLessThan(-2.0);

    bike.dispose();
    input.dispose();
  });

  it('never lets an obstacle pinned beside a wall or world boundary push the bike inside or outside bounds', () => {
    const { bike, input, world, city } = makeBikeHarness(100);
    const wall: BuildingFootprint = {
      pts: [
        [10, -20],
        [20, -20],
        [20, 20],
        [10, 20],
      ],
      h: 20,
      district: 'bukit_bintang',
      style: 'commercial',
    };
    world.registerChunkColliders('pin_wall', [wall], []);

    // Case 1: obstacle presses bike directly against the building west wall (x = 10).
    bike.setObstacles([
      { id: 201, x: 9.0, z: 0, halfW: 0.9, halfL: 2.2, heading: 0, speed: 0 },
    ]);
    bike.place(9.6, 0, 0);
    input.setTouch({ throttle: 0, brake: 0, steer: 0 });
    stepMany((dt) => bike.update(dt), 60, 1 / 60);
    // Bike radius 0.39 must never penetrate west wall at x = 10.
    expect(bike.state.x).toBeLessThanOrEqual(10.0 - 0.39 + 1e-4);
    expect(Number.isFinite(bike.state.x)).toBe(true);

    // Case 2: obstacle presses bike directly against world.bounds.maxX (x = 100).
    bike.setObstacles([
      { id: 202, x: 98.8, z: 0, halfW: 0.9, halfL: 2.2, heading: 0, speed: 0 },
    ]);
    bike.place(99.6, 0, 0);
    stepMany((dt) => bike.update(dt), 60, 1 / 60);
    expect(bike.state.x).toBeLessThanOrEqual(city.bounds.maxX - 0.39 + 1e-4);
    expect(bike.state.x).toBeGreaterThanOrEqual(city.bounds.minX + 0.39 - 1e-4);
    expect(Number.isFinite(bike.state.x)).toBe(true);

    bike.dispose();
    input.dispose();
  });

  it('transitions smoothly across road and raised 0.14 m sidewalk kerbs without crashing or burying tires', () => {
    const { bike, input, world } = makeBikeHarness(250);
    // Start on road (x = 5, width = 14 so road edge is x = 7.15) heading east onto raised sidewalk.
    bike.place(5.0, 0, Math.PI * 0.5, ROAD_Y);
    bike.state.vx = 6.5;
    bike.state.vz = 0;
    bike.state.speed = 6.5;
    bike.state.kmh = 6.5 * 3.6;
    input.setTouch({ throttle: 0.25, brake: 0, steer: 0 });

    expect(world.groundY(5.0, 0, 0)).toBe(ROAD_Y);
    expect(world.groundY(10.0, 0, 0)).toBeCloseTo(SIDEWALK_Y, 4);

    let crossedKerbFrames = 0;
    let maxStepJump = 0;
    let prevY = bike.state.y;
    for (let i = 0; i < 60; i++) {
      bike.update(1 / 60);
      expect(bike.state.crashed).toBe(false);
      expect(bike.state.grounded).toBe(true);
      expect(bike.state.onElevated).toBe(false);
      maxStepJump = Math.max(maxStepJump, Math.abs(bike.state.y - prevY));
      prevY = bike.state.y;
      if (bike.state.x > 7.5) crossedKerbFrames++;
    }

    // Reached raised sidewalk smoothly with tires resting cleanly near SIDEWALK_Y (0.14 m).
    expect(crossedKerbFrames).toBeGreaterThan(15);
    expect(bike.state.x).toBeGreaterThan(9.5);
    expect(bike.state.y).toBeGreaterThanOrEqual(SIDEWALK_Y - 0.005);
    expect(bike.state.y).toBeLessThanOrEqual(SIDEWALK_Y + 0.005);
    // Kerb rise must be damped smoothly rather than snapping all 0.14 m in one 60 Hz frame.
    expect(maxStepJump).toBeLessThan(0.10);

    // Ride back west onto the road and verify prompt descent back to ROAD_Y (0.0 m) within 0.12 s.
    bike.place(7.4, 0, -Math.PI * 0.5, SIDEWALK_Y);
    bike.state.vx = -6.5;
    bike.state.speed = 6.5;
    bike.state.kmh = 6.5 * 3.6;
    for (let i = 0; i < 10; i++) {
      bike.update(1 / 60);
      expect(bike.state.crashed).toBe(false);
      expect(bike.state.grounded).toBe(true);
    }
    expect(bike.state.x).toBeLessThan(6.8);
    expect(bike.state.y).toBeLessThan(0.015);

    bike.dispose();
    input.dispose();
  });

  it('builds createKapcaiModel with zero exposed shoulder/elbow joint spheres and a ground contact shadow quad', () => {
    const model = createKapcaiModel(QUALITY.high);
    const riderGroup = model.group.getObjectByName('kapcai-rider');
    expect(riderGroup).toBeDefined();

    // Verify jointInst (4-instance SphereGeometry batch for shoulders/elbows) has been completely removed.
    const sphereInsts: THREE.InstancedMesh[] = [];
    riderGroup?.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh && obj.geometry instanceof THREE.SphereGeometry) {
        sphereInsts.push(obj);
      }
    });
    expect(sphereInsts.some((inst) => inst.count === 4)).toBe(false);

    // Verify soft radial ground contact shadow quad exists flat under the bike root.
    const shadow = model.group.getObjectByName('kapcai-contact-shadow');
    expect(shadow).toBeInstanceOf(THREE.Mesh);
    if (shadow instanceof THREE.Mesh) {
      expect(shadow.position.y).toBeCloseTo(0.025, 3);
      const mat = shadow.material as THREE.MeshBasicMaterial;
      expect(mat.depthWrite).toBe(false);
    }

    model.dispose();
  });
});
