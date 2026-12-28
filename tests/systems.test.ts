import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/events.ts';
import { QUALITY } from '../src/core/shared.ts';
import type { CityData, Vec3 } from '../src/core/types.ts';
import { createWorld } from '../src/world/world.ts';
import { createTraffic } from '../src/game/traffic.ts';
import { createPeds } from '../src/game/peds.ts';
import { createLaw } from '../src/game/law.ts';

function makeSignalCity(): CityData {
  return {
    origin: { lat: 3.1466, lon: 101.7113 },
    bounds: {
      minX: -600,
      maxX: 600,
      minZ: -600,
      maxZ: 600,
    },
    nodes: [
      { id: 1, x: 0, z: -120, y: 0, junction: false },
      { id: 2, x: 0, z: 0, y: 0, junction: true, signal: true },
      { id: 3, x: 0, z: 120, y: 0, junction: false },
      { id: 4, x: -120, z: 0, y: 0, junction: false },
      { id: 5, x: 120, z: 0, y: 0, junction: false },
    ],
    edges: [
      {
        id: 10,
        a: 1,
        b: 2,
        pts: [
          [0, 0, -120],
          [0, 0, 0],
        ],
        lanesF: 2,
        lanesB: 2,
        width: 14,
        speed: 50,
        oneway: false,
        cls: 'primary',
        name: 'Jalan Bukit Bintang',
        elevated: false,
      },
      {
        id: 11,
        a: 2,
        b: 3,
        pts: [
          [0, 0, 0],
          [0, 0, 120],
        ],
        lanesF: 2,
        lanesB: 2,
        width: 14,
        speed: 50,
        oneway: false,
        cls: 'primary',
        name: 'Jalan Bukit Bintang',
        elevated: false,
      },
      {
        id: 12,
        a: 4,
        b: 2,
        pts: [
          [-120, 0, 0],
          [0, 0, 0],
        ],
        lanesF: 2,
        lanesB: 2,
        width: 14,
        speed: 50,
        oneway: false,
        cls: 'primary',
        name: 'Jalan Sultan Ismail',
        elevated: false,
      },
      {
        id: 13,
        a: 2,
        b: 5,
        pts: [
          [0, 0, 0],
          [120, 0, 0],
        ],
        lanesF: 2,
        lanesB: 2,
        width: 14,
        speed: 50,
        oneway: false,
        cls: 'primary',
        name: 'Jalan Sultan Ismail',
        elevated: false,
      },
    ],
    signals: [
      {
        nodeId: 2,
        cycle: 40,
        offset: 0,
        green: 14,
        amber: 3,
        // Axis 0 is N-S (heading 0), axis 1 is E-W (heading PI/2).
        // t in [0, 14): N-S green; t in [14, 17): N-S amber; t in [17, 40): N-S red.
        axes: [0, Math.PI * 0.5],
      },
    ],
    monorail: [],
    cameras: [
      {
        id: 'aes_bb_1',
        x: 0,
        z: 40,
        heading: 0,
        speed: 60,
        edgeId: 11,
        name: 'Jalan Bukit Bintang',
      },
    ],
    landmarks: [],
    hubs: [],
    routes: [],
  };
}

function makePlayerBike(x: number, y: number, z: number, heading: number, kmh: number) {
  const speed = kmh / 3.6;
  return {
    x,
    y,
    z,
    vx: Math.sin(heading) * speed,
    vz: Math.cos(heading) * speed,
    heading,
    speed,
    kmh,
    rpm: 0.5,
    gear: 3 as const,
    steer: 0,
    lean: 0,
    wheeliePitch: 0,
    wheelie: false,
    superman: false,
    wheelSpin: 0,
    throttle: 0.7,
    brake: 0,
    indicator: 0 as const,
    crashed: false,
    crashTimer: 0,
    comboPoints: 0,
    comboTimer: 0,
    boostTimer: 0,
    grounded: true,
    onElevated: false,
  };
}

// Compute the lateral interval [min, max] occupied by an obstacle projected onto the road cross-axis.
function obstacleCrossSpan(
  obs: { x: number; z: number; heading: number; halfW: number; halfL: number },
  centerX: number,
  centerZ: number,
  roadHeading: number,
): [number, number] {
  const rx = -Math.cos(roadHeading);
  const rz = Math.sin(roadHeading);
  const cx = (obs.x - centerX) * rx + (obs.z - centerZ) * rz;

  const ox = Math.cos(obs.heading);
  const oz = -Math.sin(obs.heading);
  const fx = Math.sin(obs.heading);
  const fz = Math.cos(obs.heading);
  const halfSpan =
    Math.abs(ox * rx + oz * rz) * obs.halfW +
    Math.abs(fx * rx + fz * rz) * obs.halfL;
  return [cx - halfSpan, cx + halfSpan];
}

describe('traffic system', () => {
  it('follows left-hand lanes, brakes to a stop before a red signal, and resumes on green', () => {
    const city = makeSignalCity();
    const world = createWorld(city);
    const events = new EventBus();
    const playerPos: Vec3 = { x: 0, y: 0, z: 300 };
    const traffic = createTraffic({
      world,
      events,
      quality: { ...QUALITY.low, trafficCap: 1 },
      playerPos,
    });

    expect(traffic.cars.length).toBeGreaterThanOrEqual(1);
    const car = traffic.cars[0];
    // Position car on edge 10 moving south (dir=1, left-hand side -> +x east side of centreline).
    const laneOut: Vec3 = { x: 0, y: 0, z: 0 };
    world.lanePoint(city.edges[0], 82, 0, 1, laneOut);
    car.edgeId = 10;
    car.s = 82;
    car.lane = 0;
    car.dir = 1;
    car.x = laneOut.x;
    car.y = laneOut.y;
    car.z = laneOut.z;
    car.heading = 0;
    car.speed = 11;
    car.targetSpeed = 12;

    // Confirm Malaysia left-hand lane placement (+x when heading south +z).
    expect(car.x).toBeGreaterThan(0);
    expect(world.signalState(2, 0, 22)).toBe('red');

    // Step 6 s during the red phase (t = 22 -> 28 s). Car must stop before node 2 (z = 0).
    for (let i = 0; i < 60 * 6; i++) {
      traffic.update(1 / 60, 22 + i / 60);
    }

    expect(car.z).toBeLessThan(0);
    expect(car.z).toBeGreaterThan(-16);
    expect(car.speed).toBeLessThan(0.5);
    // Still in left-hand lane (+x side).
    expect(car.x).toBeGreaterThan(0);

    const stoppedZ = car.z;

    // Now switch to green phase (t = 40 -> 45 s). Car must resume moving forward past the stop line.
    for (let i = 0; i < 60 * 5; i++) {
      traffic.update(1 / 60, 40 + i / 60);
    }

    expect(car.z).toBeGreaterThan(stoppedZ + 8);
    expect(car.speed).toBeGreaterThan(4);
    traffic.dispose();
  });
});

describe('pedestrian system', () => {
  it('makes nearby peds dodge/tumble without removing them, emits ped:scold with dialogue key, and enforces cooldown', () => {
    const city = makeSignalCity();
    const world = createWorld(city);
    const events = new EventBus();
    const playerPos: Vec3 = { x: 0, y: 0, z: -20 };
    const bike = makePlayerBike(0, 0, -20, 0, 42);

    const scolds: Array<{ lineId: string; text: string }> = [];
    events.on('ped:scold', (payload) => scolds.push(payload));

    const pedSys = createPeds({
      world,
      events,
      quality: { ...QUALITY.low, pedCap: 12 },
      playerPos,
      bike,
    });

    const initialCount = pedSys.peds.length;
    expect(initialCount).toBeGreaterThan(0);

    // Keep other sidewalk peds away so we isolate the target ped's cooldown behavior.
    for (let i = 1; i < pedSys.peds.length; i++) {
      pedSys.peds[i].x = 150 + i * 2;
      pedSys.peds[i].z = 150;
    }

    // Place one ped directly in front of the approaching bike path.
    const target = pedSys.peds[0];
    target.x = 1.2;
    target.y = 0.18;
    target.z = -17.5;
    target.state = 'walk';
    target.stateTimer = 0;

    // Approach closely at 42 km/h so the ped hops clear or tumbles.
    for (let i = 0; i < 40; i++) {
      const dt = 1 / 60;
      bike.z += bike.vz * dt;
      playerPos.z = bike.z;
      pedSys.update(dt, i * dt);
    }

    expect(pedSys.peds.length).toBe(initialCount);
    expect(['dodge', 'tumble']).toContain(target.state);
    expect(scolds.length).toBeGreaterThanOrEqual(1);
    expect(scolds[0].lineId.length).toBeGreaterThan(0);
    expect(scolds[0].text.length).toBeGreaterThan(0);

    // Keep buzzing right next to the same ped immediately after: cooldown prevents scold spam.
    const scoldsAfterFirst = scolds.length;
    bike.x = target.x;
    bike.z = target.z;
    playerPos.x = target.x;
    playerPos.z = target.z;
    for (let i = 0; i < 30; i++) {
      pedSys.update(1 / 60, 1 + i / 60);
    }
    expect(scolds.length).toBe(scoldsAfterFirst);
    expect(pedSys.peds.length).toBe(initialCount);

    // Advance past recovery duration: ped gets back up and is still present.
    playerPos.x = 200;
    bike.x = 200;
    for (let i = 0; i < 60 * 3; i++) {
      pedSys.update(1 / 60, 2 + i / 60);
    }
    expect(pedSys.peds.length).toBe(initialCount);
    expect(['walk', 'cross']).toContain(target.state);
    pedSys.dispose();
  });
});

describe('law system (AES cameras, heat, roadblock, cooldown, payOrErrand)', () => {
  it('flashes AES speed cameras above limit + 10 km/h and escalates heat 0 -> 1 -> 2 -> 3 cleanly', () => {
    const city = makeSignalCity();
    const world = createWorld(city);
    const events = new EventBus();
    const playerPos: Vec3 = { x: 0, y: 0, z: 40 };
    const bike = makePlayerBike(0, 0, 40, 0, 95);

    const flashes: Array<{ speed: number; limit: number; fine: number; cameraId?: string }> = [];
    const heatChanges: Array<{ heat: number; prev: number }> = [];
    events.on('law:flash', (p) => flashes.push(p));
    events.on('law:heat', (p) => heatChanges.push(p));

    const law = createLaw({
      world,
      events,
      quality: QUALITY.high,
      playerPos,
      bike,
    });

    // At 95 km/h past a 60 km/h AES camera (> 70 km/h), emit law:flash and bump heat to 1.
    law.update(1 / 60, 1);
    expect(flashes.length).toBe(1);
    expect(flashes[0].cameraId).toBe('aes_bb_1');
    expect(flashes[0].limit).toBe(60);
    expect(flashes[0].speed).toBeGreaterThanOrEqual(90);
    expect(flashes[0].fine).toBeGreaterThan(0);
    expect(law.fines).toBe(flashes[0].fine);
    expect(law.heat).toBe(1);
    expect(law.units.length).toBe(1);

    // Drive past below trigger threshold later: no extra flash.
    bike.kmh = 65;
    bike.speed = 65 / 3.6;
    law.update(1 / 60, 12);
    expect(flashes.length).toBe(1);

    // Escalate via stunts near patrol unit (2 -> 3) and verify clean integer progression.
    law.addHeat(1, 'stunt');
    law.update(1 / 60, 13);
    expect(law.heat).toBe(2);
    expect(law.units.length).toBeGreaterThanOrEqual(2);
    expect(law.units.length).toBeLessThanOrEqual(3);

    law.addHeat(1, 'stunt');
    law.update(1 / 60, 14);
    expect(law.heat).toBe(3);
    expect(heatChanges.map((h) => [h.prev, h.heat])).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
    law.dispose();
  });

  it('activates a Star 3 Sekatan Jalan Raya roadblock ahead with an explicit kapcai gap >= 1.5 m', () => {
    const city = makeSignalCity();
    const world = createWorld(city);
    const events = new EventBus();
    const playerPos: Vec3 = { x: 2.5, y: 0, z: -80 };
    const bike = makePlayerBike(2.5, 0, -80, 0, 80);

    const law = createLaw({
      world,
      events,
      quality: QUALITY.high,
      playerPos,
      bike,
    });

    law.addHeat(3, 'test_max_heat');
    law.update(1 / 60, 1);

    expect(law.roadblockActive).toBe(true);
    expect(law.roadblock.active).toBe(true);
    expect(law.roadblock.gapWidth).toBeGreaterThanOrEqual(1.5);
    expect(law.roadblock.obstacles.length).toBeGreaterThanOrEqual(2);

    // Verify distance ahead along road heading (+z).
    const aheadDist = law.roadblock.z - playerPos.z;
    expect(aheadDist).toBeGreaterThanOrEqual(70);
    expect(aheadDist).toBeLessThanOrEqual(130);

    // Verify actual obstacle spacing contains a contiguous navigable kapcai gap >= 1.5 m.
    const spans = law.roadblock.obstacles
      .map((obs) => obstacleCrossSpan(obs, law.roadblock.x, law.roadblock.z, law.roadblock.heading))
      .sort((a, b) => a[0] - b[0]);

    let maxGap = 0;
    for (let i = 1; i < spans.length; i++) {
      const gap = spans[i][0] - spans[i - 1][1];
      if (gap > maxGap) maxGap = gap;
    }
    expect(maxGap).toBeGreaterThanOrEqual(1.5);
    law.dispose();
  });

  it('cools heat back to 0 and clears roadblock after > 85 m evasion for 18 s', () => {
    const city = makeSignalCity();
    const world = createWorld(city);
    const events = new EventBus();
    const playerPos: Vec3 = { x: 0, y: 0, z: 0 };
    const bike = makePlayerBike(0, 0, 0, 0, 90);

    const law = createLaw({
      world,
      events,
      quality: QUALITY.high,
      playerPos,
      bike,
    });

    law.addHeat(3, 'chase');
    law.update(1 / 60, 1);
    expect(law.heat).toBe(3);
    expect(law.roadblockActive).toBe(true);

    // Break line of sight (> 85 m away from all active Polis units).
    playerPos.x = 500;
    playerPos.z = 500;
    bike.x = 500;
    bike.z = 500;

    // After 10 s, heat is still active.
    for (let i = 0; i < 100; i++) {
      law.update(0.1, 2 + i * 0.1);
    }
    expect(law.heat).toBe(3);

    // After total 19 s (> 18 s cooldown), heat resets cleanly to 0 and clears roadblock/units.
    for (let i = 0; i < 90; i++) {
      law.update(0.1, 12 + i * 0.1);
    }
    expect(law.heat).toBe(0);
    expect(law.roadblockActive).toBe(false);
    expect(law.units.length).toBe(0);
    law.dispose();
  });

  it('pays fines from wallet when sufficient and starts brokeErrandActive when short on cash', () => {
    const city = makeSignalCity();
    const world = createWorld(city);
    const events = new EventBus();
    const playerPos: Vec3 = { x: 0, y: 0, z: 40 };
    const bike = makePlayerBike(0, 0, 40, 0, 100);

    const law = createLaw({
      world,
      events,
      quality: QUALITY.high,
      playerPos,
      bike,
    });

    law.update(1 / 60, 1);
    const due = law.fines;
    expect(due).toBeGreaterThan(0);

    // Broke wallet triggers roadside errand chore instead of negative cash.
    const brokeRes = law.payOrErrand(due - 1);
    expect(brokeRes.paid).toBe(0);
    expect(brokeRes.errandStarted).toBe(true);
    expect(law.brokeErrandActive).toBe(true);

    // Completing errand steps clears the fine and errand flag.
    let done = false;
    for (let i = 0; i < 200; i++) {
      if (law.completeErrandStep(0.1)) {
        done = true;
        break;
      }
    }
    expect(done).toBe(true);
    expect(law.brokeErrandActive).toBe(false);
    expect(law.fines).toBe(0);

    // New fine paid cleanly when wallet has enough cash.
    law.update(1 / 60, 15);
    const secondDue = law.fines;
    expect(secondDue).toBeGreaterThan(0);
    const paidRes = law.payOrErrand(secondDue + 100);
    expect(paidRes.paid).toBe(secondDue);
    expect(paidRes.errandStarted).toBe(false);
    expect(law.brokeErrandActive).toBe(false);
    expect(law.fines).toBe(0);
    law.dispose();
  });

  it('decays fractional heat (< 1) after the grace window so isolated bumps do not stack', () => {
    const city = makeSignalCity();
    const world = createWorld(city);
    const events = new EventBus();
    const playerPos: Vec3 = { x: 0, y: 0, z: 0 };
    const bike = makePlayerBike(0, 0, 0, 0, 20);

    const law = createLaw({
      world,
      events,
      quality: QUALITY.high,
      playerPos,
      bike,
    });

    law.addHeat(0.6, 'bump');
    expect(law.heat).toBe(0);

    // Wait 7 s (> 4 s grace + decay window for 0.6 at 0.35/s).
    for (let i = 0; i < 70; i++) {
      law.update(0.1, i * 0.1);
    }

    // A second isolated 0.6 bump must still stay at 0 stars instead of stacking to 1.2 -> 1.
    law.addHeat(0.6, 'bump');
    expect(law.heat).toBe(0);
    law.dispose();
  });

  it('does not flash a rider traveling opposite to the AES camera heading', () => {
    const city = makeSignalCity();
    const world = createWorld(city);
    const events = new EventBus();
    const playerPos: Vec3 = { x: 0, y: 0, z: 40 };
    // Camera faces heading 0 (+z); rider travels north (heading PI, -z).
    const bike = makePlayerBike(0, 0, 40, Math.PI, 105);

    let flashes = 0;
    events.on('law:flash', () => {
      flashes++;
    });

    const law = createLaw({
      world,
      events,
      quality: QUALITY.high,
      playerPos,
      bike,
    });

    law.update(1 / 60, 1);
    expect(flashes).toBe(0);
    expect(law.fines).toBe(0);
    expect(law.heat).toBe(0);
    law.dispose();
  });
});

describe('Task 6 Fix Round 1 regressions', () => {
  it('integrates shove() into a persistent lateral offset that decays cleanly back to lane', () => {
    const city = makeSignalCity();
    const world = createWorld(city);
    const events = new EventBus();
    const playerPos: Vec3 = { x: 0, y: 0, z: 300 };
    const traffic = createTraffic({
      world,
      events,
      quality: { ...QUALITY.low, trafficCap: 1 },
      playerPos,
    });

    const car = traffic.cars[0];
    const laneOut: Vec3 = { x: 0, y: 0, z: 0 };
    world.lanePoint(city.edges[0], 20, 0, 1, laneOut);
    car.edgeId = 10;
    car.s = 20;
    car.lane = 0;
    car.dir = 1;
    car.x = laneOut.x;
    car.y = laneOut.y;
    car.z = laneOut.z;
    car.heading = 0;
    car.speed = 10;

    const baseLaneX = laneOut.x;
    traffic.shove(car, 7.0, 0);

    let maxOffset = 0;
    for (let i = 0; i < 60; i++) {
      traffic.update(1 / 60, i / 60);
      const off = Math.abs(car.x - baseLaneX);
      if (off > maxOffset) maxOffset = off;
    }
    expect(maxOffset).toBeGreaterThan(0.5);

    // Let offset decay cleanly back toward the lane over 4 more seconds.
    for (let i = 0; i < 240; i++) {
      traffic.update(1 / 60, 1 + i / 60);
    }
    expect(Math.abs(car.x - baseLaneX)).toBeLessThan(0.1);
    traffic.dispose();
  });

  it('ignores overhead flyover riders (y = 6.0) for ground pedestrian dodge and scold', () => {
    const city = makeSignalCity();
    const world = createWorld(city);
    const events = new EventBus();
    const playerPos: Vec3 = { x: 0, y: 6.0, z: -20 };
    const bike = makePlayerBike(0, 6.0, -20, 0, 48);

    let scolds = 0;
    events.on('ped:scold', () => {
      scolds++;
    });

    const pedSys = createPeds({
      world,
      events,
      quality: { ...QUALITY.low, pedCap: 4 },
      playerPos,
      bike,
    });

    const target = pedSys.peds[0];
    target.x = 0.4;
    target.y = 0.18;
    target.z = -18.0;
    target.state = 'walk';
    target.stateTimer = 0;

    for (let i = 0; i < 30; i++) {
      const dt = 1 / 60;
      bike.z += bike.vz * dt;
      playerPos.z = bike.z;
      pedSys.update(dt, i * dt);
    }

    expect(scolds).toBe(0);
    expect(target.state).toBe('walk');
    pedSys.dispose();
  });

  it('keeps sidewalk pedestrians bounded near their road sidewalk and out of buildings for 20 s', () => {
    const city = makeSignalCity();
    const world = createWorld(city);
    // Register a storefront building hugging the east sidewalk of Jalan Bukit Bintang.
    world.registerChunkColliders(
      'test_shopfront',
      [
        {
          pts: [
            [9.8, -110],
            [24, -110],
            [24, -10],
            [9.8, -10],
          ],
          h: 16,
          district: 'bukit_bintang',
          style: 'shophouse',
        },
      ],
      [],
      [],
    );

    const events = new EventBus();
    const playerPos: Vec3 = { x: 0, y: 0, z: 300 };
    const pedSys = createPeds({
      world,
      events,
      quality: { ...QUALITY.low, pedCap: 20 },
      playerPos,
    });

    // Walk for 20 seconds simulated at 20 Hz steps (dt = 0.05 s).
    for (let i = 0; i < 400; i++) {
      pedSys.update(0.05, i * 0.05);
    }

    for (const p of pedSys.peds) {
      const match = world.nearestEdge(p.x, p.z, 25, 0);
      expect(match).not.toBeNull();
      // Every pedestrian stays close to their road corridor (road half-width 7 + sidewalk).
      expect(match!.dist).toBeLessThanOrEqual(match!.edge.width * 0.5 + 4.0);
      // No pedestrian ends up inside the registered east shophouse footprint.
      const insideShop = p.x > 9.9 && p.x < 23.9 && p.z > -109.9 && p.z < -10.1;
      expect(insideShop).toBe(false);
    }
    pedSys.dispose();
  });
});
