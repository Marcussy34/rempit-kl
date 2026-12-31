import { gzipSync } from 'node:zlib';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildDistrictBuildings, createBuildingMaterials, shouldSuppressBuilding } from '../src/world/buildings.ts';
import { buildBintangPavilion, buildCube10 } from '../src/world/landmarks/bukit_bintang.ts';
import { buildPetronas } from '../src/world/landmarks/petronas.ts';
import { gunzipBytes, readChunks } from '../src/world/load.ts';
import { createProps } from '../src/world/props.ts';
import type { ScanTextures } from '../src/world/scans.ts';
import { filterChunkColliderBuildings } from '../src/world/stream.ts';
import { createWorld, PARK_Y, RIVER_Y, ROAD_Y, SIDEWALK_Y } from '../src/world/world.ts';
import type {
  BuildingFootprint,
  ChunkData,
  CityData,
  LandmarkAnchor,
  Poly2D,
  PushHit,
  QualityConfig,
  RoadEdge,
  Vec3,
} from '../src/core/types.ts';

function buildSyntheticKlw1(records: Array<[string, object]>): Uint8Array {
  const index: Array<[string, number]> = [];
  const payloads: Uint8Array[] = [];

  for (const [key, obj] of records) {
    const gz = new Uint8Array(gzipSync(Buffer.from(JSON.stringify(obj), 'utf8')));
    index.push([key, gz.length]);
    payloads.push(gz);
  }

  const headerBytes = new TextEncoder().encode(JSON.stringify(index));
  const totalLen = 8 + headerBytes.length + payloads.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);

  out[0] = 'K'.charCodeAt(0);
  out[1] = 'L'.charCodeAt(0);
  out[2] = 'W'.charCodeAt(0);
  out[3] = '1'.charCodeAt(0);
  view.setUint32(4, headerBytes.length, true);
  out.set(headerBytes, 8);

  let offset = 8 + headerBytes.length;
  for (const payload of payloads) {
    out.set(payload, offset);
    offset += payload.length;
  }
  return out;
}

function streamFromChunks(bytes: Uint8Array, sizes: number[]): ReadableStream<Uint8Array> {
  let cursor = 0;
  let sizeIdx = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (cursor >= bytes.length) {
        controller.close();
        return;
      }
      const chunkLen = sizes[sizeIdx % sizes.length];
      sizeIdx++;
      const end = Math.min(bytes.length, cursor + chunkLen);
      // Copy slice so each enqueue mimics independent network buffers.
      controller.enqueue(bytes.slice(cursor, end));
      cursor = end;
    },
  });
}

function makeTestCity(): CityData {
  const edges: RoadEdge[] = [
    {
      id: 1,
      a: 1,
      b: 2,
      pts: [
        [0, 0, 0],
        [0, 0, -100],
      ],
      lanesF: 1,
      lanesB: 1,
      width: 7,
      speed: 60,
      oneway: false,
      cls: 'secondary',
      name: 'Jalan Northbound',
      elevated: false,
    },
    {
      id: 2,
      a: 3,
      b: 4,
      pts: [
        [-50, 0, 50],
        [50, 0, 50],
      ],
      lanesF: 2,
      lanesB: 1,
      width: 10.5,
      speed: 60,
      oneway: false,
      cls: 'primary',
      name: 'Jalan Asymmetric',
      elevated: false,
    },
    {
      id: 3,
      a: 5,
      b: 6,
      pts: [
        [100, 0, 0],
        [150, 6, 0],
        [250, 6, 0],
        [300, 0, 0],
      ],
      lanesF: 2,
      lanesB: 0,
      width: 8,
      speed: 80,
      oneway: true,
      cls: 'motorway',
      name: 'AKLEH Flyover',
      elevated: true,
    },
    {
      id: 4,
      a: 7,
      b: 8,
      pts: [
        [100, 0, 0],
        [300, 0, 0],
      ],
      lanesF: 1,
      lanesB: 1,
      width: 8,
      speed: 50,
      oneway: false,
      cls: 'secondary',
      name: 'Street Under AKLEH',
      elevated: false,
    },
  ];

  return {
    origin: { lat: 3.1466, lon: 101.7113 },
    bounds: { minX: -500, maxX: 500, minZ: -500, maxZ: 500 },
    nodes: [
      { id: 10, x: 0, z: 0, y: 0, junction: true, signal: true },
      { id: 11, x: 40, z: 0, y: 0, junction: true, signal: true },
    ],
    edges,
    signals: [
      { nodeId: 10, cycle: 60, offset: 7.5, green: 24, amber: 3.5, axes: [0, Math.PI / 2] },
      { nodeId: 11, cycle: 50, offset: 12, green: 20, amber: 3, axes: [1.2, 1.32] },
    ],
    monorail: [],
    cameras: [],
    landmarks: [
      { id: 'kl_tower', name: 'KL Tower', x: -300, y: 28, z: -300, radius: 70, district: 'city' },
    ],
    hubs: [],
    routes: [],
  };
}

describe('readChunks and gunzipBytes', () => {
  it('parses KLW1 streams split across header, index, and payload boundaries', async () => {
    const records: Array<[string, object]> = [
      ['0_0', { key: '0_0', cx: 0, cz: 0, seq: 1 }],
      ['-1_0', { key: '-1_0', cx: -1, cz: 0, seq: 2 }],
      ['1_-1', { key: '1_-1', cx: 1, cz: -1, seq: 3 }],
    ];
    const bin = buildSyntheticKlw1(records);
    // Prime chunk sizes force splits across magic, length uint32, JSON index, and gzip bodies.
    const stream = streamFromChunks(bin, [1, 2, 3, 5, 7, 11]);

    let receivedIndex: Array<[string, number]> = [];
    const seenKeys: string[] = [];
    const seenPayloads: Uint8Array[] = [];

    await readChunks(
      stream,
      (index) => {
        receivedIndex = index;
      },
      (key, gzBytes) => {
        seenKeys.push(key);
        seenPayloads.push(gzBytes);
      },
    );

    expect(receivedIndex.map(([k]) => k)).toEqual(['0_0', '-1_0', '1_-1']);
    expect(seenKeys).toEqual(['0_0', '-1_0', '1_-1']);

    for (let i = 0; i < records.length; i++) {
      const plain = await gunzipBytes(seenPayloads[i]);
      const parsed = JSON.parse(new TextDecoder().decode(plain));
      expect(parsed).toEqual(records[i][1]);
    }
  });

  it('rejects streams with invalid KLW1 magic or truncated payload', async () => {
    const bad = new Uint8Array([0x42, 0x41, 0x44, 0x31, 0, 0, 0, 0]);
    await expect(
      readChunks(
        streamFromChunks(bad, [8]),
        () => {},
        () => {},
      ),
    ).rejects.toThrow(/KLW1/i);

    const valid = buildSyntheticKlw1([['0_0', { ok: true }]]);
    const truncated = valid.slice(0, valid.length - 5);
    await expect(
      readChunks(
        streamFromChunks(truncated, [13]),
        () => {},
        () => {},
      ),
    ).rejects.toThrow(/truncat/i);
  });
});

describe('createWorld query engine', () => {
  it('returns 0 on flat streets, elevated deck height on flyovers, and -1.2 in rivers', () => {
    const world = createWorld(makeTestCity());
    const river: Poly2D = [
      [-100, 120],
      [-60, 120],
      [-60, 180],
      [-100, 180],
    ];
    const park: Poly2D = [
      [-200, -100],
      [-150, -100],
      [-150, -50],
      [-200, -50],
    ];
    world.registerChunkColliders('test_chunk', [], [river], [park]);

    // Flat street surface.
    expect(world.groundY(0, -50, 0)).toBe(0);
    expect(world.surface(0, -50, 0)).toBe('road');

    // Underneath elevated AKLEH at street level stays at y = 0.
    expect(world.groundY(200, 0, 0)).toBe(0);
    expect(world.surface(200, 0, 0)).toBe('road');

    // On elevated AKLEH deck returns 6.0.
    expect(world.groundY(200, 0, 5.8)).toBeCloseTo(6.0, 2);

    // Approaching AKLEH ramp interpolates smoothly upward (at x=125 halfway between 100 and 150 -> y=3.0).
    expect(world.groundY(125, 0, 2.4)).toBeCloseTo(3.0, 2);
    expect(world.groundY(108, 0, 0.2)).toBeCloseTo((8 / 50) * 6, 2);

    // Recessed river polygon returns -1.2 when near ground level.
    expect(world.groundY(-80, 150, 0)).toBeCloseTo(-1.2, 4);
    expect(world.surface(-80, 150, 0)).toBe('water');

    // Registered park reports grass and park elevation datum.
    expect(world.surface(-175, -75, 0)).toBe('grass');
    expect(world.groundY(-175, -75, 0)).toBeCloseTo(PARK_Y, 4);

    // Off-road sidewalk outside rivers and parks sits at raised sidewalk datum (+0.14 m).
    expect(world.groundY(-20, -50, 0)).toBeCloseTo(SIDEWALK_Y, 4);

    // Unregistering removes river and park colliders cleanly, restoring raised sidewalk datum.
    world.unregisterChunkColliders?.('test_chunk');
    expect(world.groundY(-80, 150, 0)).toBeCloseTo(SIDEWALK_Y, 4);
  });

  it('groundY returns 0 on road, 0.10 in park, 0.14 on raised sidewalk, -1.2 in river, and deckY on elevated bridge', () => {
    expect(ROAD_Y).toBe(0);
    expect(PARK_Y).toBeCloseTo(0.10, 5);
    expect(SIDEWALK_Y).toBeCloseTo(0.14, 5);
    expect(RIVER_Y).toBeCloseTo(-1.2, 5);

    const world = createWorld(makeTestCity());
    const river: Poly2D = [
      [-100, 120],
      [-60, 120],
      [-60, 180],
      [-100, 180],
    ];
    const park: Poly2D = [
      [-200, -100],
      [-150, -100],
      [-150, -50],
      [-200, -50],
    ];
    world.registerChunkColliders('datum_chunk', [], [river], [park]);

    // Ground road returns ROAD_Y = 0.
    expect(world.groundY(0, -50, 0)).toBe(ROAD_Y);
    // Registered park returns PARK_Y = 0.10.
    expect(world.groundY(-175, -75, 0)).toBeCloseTo(PARK_Y, 4);
    // Off-road sidewalk/plaza returns SIDEWALK_Y = 0.14.
    expect(world.groundY(25, -50, 0)).toBeCloseTo(SIDEWALK_Y, 4);
    // Recessed river returns RIVER_Y = -1.2.
    expect(world.groundY(-80, 150, 0)).toBeCloseTo(RIVER_Y, 4);
    // Elevated viaduct deck returns deckY = 6.0.
    expect(world.groundY(200, 0, 5.8)).toBeCloseTo(6.0, 2);
  });

  it('crossingsNear returns deterministic zebra crossings behind signalized intersection stop bars and empty array when city has no signals', () => {
    const city = makeTestCity();
    city.edges = [
      {
        id: 101,
        a: 10,
        b: 20,
        pts: [
          [0, 0, 0],
          [0, 0, -80],
        ],
        lanesF: 2,
        lanesB: 2,
        width: 12,
        speed: 50,
        oneway: false,
        cls: 'primary',
        name: 'Jalan Utara',
        elevated: false,
        sa: 6.0,
        sb: 4.0,
      },
      {
        id: 102,
        a: 21,
        b: 10,
        pts: [
          [-80, 0, 0],
          [0, 0, 0],
        ],
        lanesF: 2,
        lanesB: 2,
        width: 10,
        speed: 50,
        oneway: false,
        cls: 'primary',
        name: 'Jalan Barat',
        elevated: false,
        sa: 4.0,
        sb: 5.0,
      },
      {
        id: 103,
        a: 10,
        b: 22,
        pts: [
          [0, 6, 0],
          [80, 6, 0],
        ],
        lanesF: 2,
        lanesB: 0,
        width: 8,
        speed: 80,
        oneway: true,
        cls: 'motorway',
        name: 'Elevated Overpass',
        elevated: true,
        sa: 4.0,
        sb: 4.0,
      },
    ];
    city.signals = [
      { nodeId: 10, cycle: 60, offset: 0, green: 24, amber: 3.5, axes: [0, Math.PI / 2] },
    ];

    const world = createWorld(city);
    const near = world.crossingsNear?.(0, 0, 25) ?? [];
    // Two ground arms incident to signalized node 10; elevated overpass excluded.
    expect(near).toHaveLength(2);
    expect(world.crossings).toHaveLength(2);

    const northArm = near.find((c) => Math.abs((c.x0 + c.x1) * 0.5) < 1);
    const westArm = near.find((c) => Math.abs((c.z0 + c.z1) * 0.5) < 1);
    expect(northArm).toBeDefined();
    expect(westArm).toBeDefined();

    // North arm setback sa = 6.0; zebra center sits behind setback at z = -(6.0 + 1.3) = -7.3.
    expect(northArm!.nodeId).toBe(10);
    expect(northArm!.width).toBeCloseTo(12, 3);
    expect((northArm!.z0 + northArm!.z1) * 0.5).toBeCloseTo(-7.3, 2);
    expect(Math.hypot(northArm!.x1 - northArm!.x0, northArm!.z1 - northArm!.z0)).toBeGreaterThan(12);

    // West arm setback sb = 5.0; zebra center sits behind setback at x = -(5.0 + 1.3) = -6.3.
    expect(westArm!.nodeId).toBe(10);
    expect(westArm!.width).toBeCloseTo(10, 3);
    expect((westArm!.x0 + westArm!.x1) * 0.5).toBeCloseTo(-6.3, 2);

    // Axis heading across zebra must be orthogonal to roadHeading.
    const orthDiff = Math.abs(Math.sin(northArm!.axisHeading - northArm!.roadHeading));
    expect(orthDiff).toBeCloseTo(1, 3);

    // Far away query returns empty array.
    expect(world.crossingsNear?.(350, 350, 20)).toEqual([]);

    // City with no signals returns empty crossings.
    const quietCity = makeTestCity();
    quietCity.signals = [];
    const quietWorld = createWorld(quietCity);
    expect(quietWorld.crossings).toEqual([]);
    expect(quietWorld.crossingsNear?.(0, 0, 200)).toEqual([]);
  });

  it('pushOut respects city.heroColliders for freestanding hero towers', () => {
    const city = makeTestCity();
    city.heroColliders = [
      {
        id: 'petronas_1',
        pts: [
          [60, 60],
          [80, 60],
          [80, 80],
          [60, 80],
        ],
        h: 452,
      },
    ];
    const world = createWorld(city);
    const hit: PushHit = { nx: 0, nz: 0, depth: 0, kind: 'building' };

    // Just outside west face (x = 59, radius = 2 overlaps x = 60 by 1 m).
    expect(world.pushOut(59, 70, 0, 2, hit)).toBe(true);
    expect(hit.kind).toBe('building');
    expect(hit.nx).toBeCloseTo(-1, 3);
    expect(hit.nz).toBeCloseTo(0, 3);
    expect(hit.depth).toBeCloseTo(1, 3);

    // Above tower height clears collider.
    expect(world.pushOut(70, 70, 460, 1, hit)).toBe(false);
  });

  it('pushes overlapping circles out of buildings with unit normals and clamps bounds', () => {
    const world = createWorld(makeTestCity());
    const bld: BuildingFootprint = {
      pts: [
        [20, 20],
        [40, 20],
        [40, 40],
        [20, 40],
      ],
      h: 20,
      district: 'bukit_bintang',
      style: 'commercial',
    };
    world.registerChunkColliders('0_0', [bld], []);

    const hit: PushHit = { nx: 0, nz: 0, depth: 0, kind: 'building' };

    // Just outside left wall (x = 19, radius = 2 overlaps x = 20 by 1m).
    const hitLeft = world.pushOut(19, 30, 0, 2, hit);
    expect(hitLeft).toBe(true);
    expect(hit.kind).toBe('building');
    expect(hit.depth).toBeCloseTo(1, 3);
    expect(hit.nx).toBeCloseTo(-1, 3);
    expect(hit.nz).toBeCloseTo(0, 3);
    expect(Math.hypot(hit.nx, hit.nz)).toBeCloseTo(1, 5);

    // Center inside footprint still yields outward unit normal.
    const hitInside = world.pushOut(30, 22, 0, 1, hit);
    expect(hitInside).toBe(true);
    expect(hit.depth).toBeGreaterThan(2);
    expect(hit.nz).toBeCloseTo(-1, 3);
    expect(Math.hypot(hit.nx, hit.nz)).toBeCloseTo(1, 5);

    // Above roof skips building collision.
    expect(world.pushOut(30, 30, 25, 1, hit)).toBe(false);

    // Outside world bounds clamps inward with unit normal.
    const hitBound = world.pushOut(505, 0, 0, 2, hit);
    expect(hitBound).toBe(true);
    expect(hit.kind).toBe('bounds');
    expect(hit.nx).toBeCloseTo(-1, 3);
    expect(hit.nz).toBeCloseTo(0, 3);
    expect(hit.depth).toBeCloseTo(7, 3);
    expect(Math.hypot(hit.nx, hit.nz)).toBeCloseTo(1, 5);
  });

  it('places dir=1 lanes on the left side of travel for Malaysian left-hand traffic', () => {
    const city = makeTestCity();
    const world = createWorld(city);
    const out: Vec3 = { x: 0, y: 0, z: 0 };

    // Edge 1 runs north (0,0) -> (0,-100). Left of north is west (-x).
    world.lanePoint(city.edges[0], 50, 0, 1, out);
    expect(out.x).toBeLessThan(0);
    expect(out.x).toBeCloseTo(-1.75, 3);
    expect(out.z).toBeCloseTo(-50, 3);

    // Reverse dir=-1 runs south; its left is east (+x).
    world.lanePoint(city.edges[0], 50, 0, -1, out);
    expect(out.x).toBeGreaterThan(0);
    expect(out.x).toBeCloseTo(1.75, 3);
    expect(out.z).toBeCloseTo(-50, 3);

    // Edge 2 runs east (-50,50) -> (50,50), width 10.5, lanesF=2, lanesB=1 (laneW=3.5).
    // Left of east is north (-z).
    world.lanePoint(city.edges[1], 50, 0, 1, out);
    expect(out.x).toBeCloseTo(0, 3);
    expect(out.z).toBeCloseTo(50 - 3.5, 3);
    world.lanePoint(city.edges[1], 50, 1, 1, out);
    expect(out.z).toBeCloseTo(50, 3);
    // Reverse dir=-1 travels west; its left is south (+z).
    world.lanePoint(city.edges[1], 50, 0, -1, out);
    expect(out.z).toBeCloseTo(50 + 3.5, 3);
  });

  it('cycles signalState through green, amber, red without simultaneous orthogonal greens', () => {
    const world = createWorld(makeTestCity());
    const states0 = new Set<string>();
    const states90 = new Set<string>();

    for (let t = 0; t < 60; t += 0.5) {
      const a = world.signalState(10, 0, t);
      const b = world.signalState(10, Math.PI / 2, t);
      states0.add(a);
      states90.add(b);
      expect(a === 'green' && b === 'green').toBe(false);
    }

    expect(states0).toEqual(new Set(['green', 'amber', 'red']));
    expect(states90).toEqual(new Set(['green', 'amber', 'red']));

    // Even when raw OSM axes are nearly collinear (node 11), orthogonal headings stay exclusive.
    for (let t = 0; t < 50; t += 0.5) {
      const a = world.signalState(11, 1.2, t);
      const b = world.signalState(11, 1.2 + Math.PI / 2, t);
      expect(a === 'green' && b === 'green').toBe(false);
    }
  });

  it('returns net corner displacement for multi-building pushOut overlaps', () => {
    const world = createWorld(makeTestCity());
    const bldWest: BuildingFootprint = {
      pts: [
        [-20, -20],
        [0, -20],
        [0, 20],
        [-20, 20],
      ],
      h: 20,
      district: 'bukit_bintang',
      style: 'commercial',
    };
    const bldNorth: BuildingFootprint = {
      pts: [
        [-20, -20],
        [20, -20],
        [20, 0],
        [-20, 0],
      ],
      h: 20,
      district: 'bukit_bintang',
      style: 'commercial',
    };
    world.registerChunkColliders('corner', [bldWest, bldNorth], []);

    const hit: PushHit = { nx: 0, nz: 0, depth: 0, kind: 'building' };
    // Circle at (1.4, 1.2) with radius 2 overlaps east face of bldWest (x=0 -> dx=+0.6)
    // and south face of bldNorth (z=0 -> dz=+0.8). Net displacement is (0.6, 0.8), length 1.0.
    expect(world.pushOut(1.4, 1.2, 0, 2, hit)).toBe(true);
    expect(hit.kind).toBe('building');
    expect(hit.nx).toBeCloseTo(0.6, 4);
    expect(hit.nz).toBeCloseTo(0.8, 4);
    expect(hit.depth).toBeCloseTo(1.0, 4);
    expect(Math.hypot(hit.nx, hit.nz)).toBeCloseTo(1, 5);
  });

  it('assigns direction and lane using the asymmetric divider in nearestEdge', () => {
    const world = createWorld(makeTestCity());
    // Edge 2 runs east (-50,50) -> (50,50), width 10.5, lanesF=2, lanesB=1 (laneW=3.5).
    // Forward left is north (-z); divider sits at z = 50 + 1.75 = 51.75.
    const kerbForward = world.nearestEdge(0, 50 - 3.5, 20, 0);
    expect(kerbForward?.dir).toBe(1);
    expect(kerbForward?.lane).toBe(0);

    // Center point z = 50.5 is south of road midpoint but still inside forward lane 1.
    const innerForward = world.nearestEdge(0, 50.5, 20, 0);
    expect(innerForward?.dir).toBe(1);
    expect(innerForward?.lane).toBe(1);

    // Reverse lane lies south of divider at z = 53.5.
    const reverseLane = world.nearestEdge(0, 53.5, 20, 0);
    expect(reverseLane?.dir).toBe(-1);
    expect(reverseLane?.lane).toBe(0);
  });

  it('checks vertical separation in surface() and prevents ramp/deck teleport in groundY()', () => {
    const city = makeTestCity();
    // Remove ground street under AKLEH so only the elevated y=6 bridge sits above the river.
    city.edges = city.edges.filter((e) => e.id !== 4);
    const world = createWorld(city);
    const riverUnderBridge: Poly2D = [
      [180, -20],
      [220, -20],
      [220, 20],
      [180, 20],
    ];
    world.registerChunkColliders('bridge_river', [], [riverUnderBridge]);

    // Ground level under the y=6 viaduct reports water; on top of the deck reports road.
    expect(world.surface(200, 0, 0)).toBe('water');
    expect(world.surface(200, 0, 6)).toBe('road');

    // On the ramp at x=120, deckY = (20/50)*6 = 2.4 m; curY=0 must not teleport up onto deck.
    expect(world.groundY(120, 0, 0)).toBeCloseTo(SIDEWALK_Y, 4);
    // Low ramp at x=108 (deckY=0.96 m) must not pull airborne entities down from y=20.
    expect(world.groundY(108, 0, 20)).toBeCloseTo(SIDEWALK_Y, 4);
  });
});

function makeStubScans(): ScanTextures {
  const tex = () => {
    const t = new THREE.DataTexture(new Uint8Array([180, 180, 180, 255]), 1, 1, THREE.RGBAFormat);
    t.needsUpdate = true;
    return t;
  };
  const pbr = () => ({ map: tex(), normalMap: tex(), roughnessMap: tex() });
  const alpha = () => ({ map: tex(), alphaMap: tex() });
  const asphalt = pbr();
  const brickPave = pbr();
  const leaves = alpha();
  const facadeGlass = tex();
  return {
    asphalt,
    brickPave,
    pavers: pbr(),
    concrete: pbr(),
    plaster: pbr(),
    brickWall: pbr(),
    roofTile: pbr(),
    zincRoof: pbr(),
    bark: pbr(),
    grass: pbr(),
    leaves,
    palm: alpha(),
    asphaltRough: asphalt.roughnessMap,
    pavement: brickPave.map,
    facadeGlass,
    foliage: leaves.map,
    dispose() {},
  };
}

function makeTestQuality(tier: 'high' | 'low' = 'high'): QualityConfig {
  return {
    tier,
    drawDist: 900,
    chunkRadius: 2,
    shadowMapSize: 2048,
    shadows: tier === 'high',
    trafficCap: 40,
    pedCap: 40,
    pixelRatioCap: 2,
    emissiveGlow: true,
  };
}

function countCustomTextureSamplers(mat: THREE.Material): number {
  if (mat instanceof THREE.MeshStandardMaterial) {
    const mapSlots = [
      mat.map,
      mat.normalMap,
      mat.roughnessMap,
      mat.emissiveMap,
      mat.metalnessMap,
      mat.aoMap,
      mat.alphaMap,
      mat.bumpMap,
      mat.lightMap,
      mat.displacementMap,
    ];
    return mapSlots.filter((t) => t !== null && t !== undefined).length;
  }
  if (mat instanceof THREE.ShaderMaterial) {
    let count = 0;
    for (const u of Object.values(mat.uniforms)) {
      if (u && u.value instanceof THREE.Texture) count++;
    }
    return count;
  }
  return 0;
}

describe('buildDistrictBuildings and hero mall handling', () => {
  it('honors minH so elevated building parts create geometry strictly >= minH', () => {
    const scans = makeStubScans();
    const mats = createBuildingMaterials(scans, 8);
    const chunk: ChunkData = {
      key: '0_0',
      cx: 0,
      cz: 0,
      roads: [],
      sidewalks: [],
      parks: [],
      water: [],
      props: [],
      buildings: [
        {
          pts: [
            [10, 10],
            [26, 10],
            [26, 26],
            [10, 26],
          ],
          minH: 18,
          h: 42,
          district: 'klcc',
          style: 'glass_tower',
        },
      ],
    };

    const group = buildDistrictBuildings(chunk, scans, makeTestQuality('high'), [], mats);
    let vertexCount = 0;
    let minY = Infinity;
    let maxY = -Infinity;

    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const pos = obj.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          const y = pos.getY(i);
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          vertexCount++;
        }
      }
    });

    expect(vertexCount).toBeGreaterThan(0);
    expect(minY).toBeGreaterThanOrEqual(18 - 1e-4);
    expect(maxY).toBeGreaterThanOrEqual(42 - 1e-4);

    mats.dispose();
  });

  it('never suppresses heroTag malls (lot10, pavilion, suria_klcc) in visuals or colliders', () => {
    const landmarks: LandmarkAnchor[] = [
      { id: 'cube_10', name: 'Cube 10', x: 40, y: 0, z: 40, radius: 38, district: 'bukit_bintang' },
      { id: 'bintang_pavilion', name: 'Bintang Pavilion', x: 180, y: 0, z: 180, radius: 58, district: 'bukit_bintang' },
      { id: 'petronas', name: 'Petronas Twin Towers', x: 300, y: 0, z: -300, radius: 95, district: 'klcc' },
    ];

    const lot10: BuildingFootprint = {
      pts: [
        [25, 25],
        [55, 25],
        [55, 55],
        [25, 55],
      ],
      h: 28,
      district: 'bukit_bintang',
      style: 'bukit_bintang_mall',
      name: 'Lot 10',
      heroTag: 'lot10',
      hasShops: true,
    };
    const pavilion: BuildingFootprint = {
      pts: [
        [160, 160],
        [200, 160],
        [200, 200],
        [160, 200],
      ],
      h: 34,
      district: 'bukit_bintang',
      style: 'bukit_bintang_mall',
      name: 'Pavilion Kuala Lumpur',
      heroTag: 'pavilion',
      hasShops: true,
    };
    const suria: BuildingFootprint = {
      pts: [
        [285, -315],
        [315, -315],
        [315, -285],
        [285, -285],
      ],
      h: 26,
      district: 'klcc',
      style: 'commercial',
      name: 'Suria KLCC',
      heroTag: 'suria_klcc',
      hasShops: true,
    };
    const skybridge: BuildingFootprint = {
      pts: [
        [295, -305],
        [305, -305],
        [305, -295],
        [295, -295],
      ],
      minH: 18,
      h: 24,
      district: 'klcc',
      style: 'glass_tower',
    };

    expect(shouldSuppressBuilding(lot10, landmarks)).toBe(false);
    expect(shouldSuppressBuilding(pavilion, landmarks)).toBe(false);
    expect(shouldSuppressBuilding(suria, landmarks)).toBe(false);

    // Collider filtering preserves all 3 heroTag malls while excluding elevated minH >= 3 skybridges.
    const colliders = filterChunkColliderBuildings([lot10, pavilion, suria, skybridge], landmarks);
    expect(colliders.map((b) => b.heroTag)).toEqual(['lot10', 'pavilion', 'suria_klcc']);
  });

  it('caps chunk building materials at <= 6 (strictly 2 wall materials) and every material at <= 4 custom texture samplers', () => {
    const scans = makeStubScans();
    const mats = createBuildingMaterials(scans, 8);
    const chunk: ChunkData = {
      key: '0_0',
      cx: 0,
      cz: 0,
      roads: [],
      sidewalks: [],
      parks: [],
      water: [],
      props: [],
      buildings: [
        {
          pts: [
            [0, 0],
            [24, 0],
            [24, 24],
            [0, 24],
          ],
          h: 60,
          district: 'klcc',
          style: 'glass_tower',
          heroTag: 'suria_klcc',
          hasShops: true,
        },
        {
          pts: [
            [40, 0],
            [64, 0],
            [64, 24],
            [40, 24],
          ],
          h: 26,
          district: 'bukit_bintang',
          style: 'bukit_bintang_mall',
          heroTag: 'lot10',
          hasShops: true,
        },
        {
          pts: [
            [80, 0],
            [104, 0],
            [104, 24],
            [80, 24],
          ],
          h: 32,
          district: 'bukit_bintang',
          style: 'bukit_bintang_mall',
          heroTag: 'pavilion',
          hasShops: true,
        },
        {
          pts: [
            [120, 0],
            [132, 0],
            [132, 12],
            [120, 12],
          ],
          h: 12,
          district: 'jalan_alor',
          style: 'jalan_alor',
          hasShops: true,
        },
        {
          pts: [
            [150, 0],
            [162, 0],
            [162, 12],
            [150, 12],
          ],
          h: 8,
          district: 'kampung_baru',
          style: 'kampung',
        },
      ],
    };

    const group = buildDistrictBuildings(chunk, scans, makeTestQuality('high'), [], mats);
    const uniqueMats = new Set<THREE.Material>();
    let glassHasStyleAttr = false;

    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of matList) {
          uniqueMats.add(m);
          expect(countCustomTextureSamplers(m)).toBeLessThanOrEqual(4);
        }
        if (obj.material === mats.glassMat) {
          glassHasStyleAttr = obj.geometry.attributes.aStyle !== undefined;
        }
      }
    });

    const allowedMats = new Set<THREE.Material>([
      mats.glassMat,
      mats.plasterMat,
      mats.roofMat,
      mats.zincMat,
      mats.neonMat,
      mats.steamMat,
    ]);
    expect(uniqueMats.size).toBeLessThanOrEqual(6);
    for (const m of uniqueMats) {
      expect(allowedMats.has(m)).toBe(true);
    }
    expect(glassHasStyleAttr).toBe(true);

    // Every exported building material also obeys <= 4 custom texture samplers.
    for (const m of allowedMats) {
      expect(countCustomTextureSamplers(m)).toBeLessThanOrEqual(4);
    }

    mats.dispose();
  });

  it('prevents narrow buildings (< 2.5 m wide) from emitting inverted recessed shop walls while wide shopfronts recess 0.55 m inward', () => {
    const scans = makeStubScans();
    const mats = createBuildingMaterials(scans, 8);

    // Narrow 2.0 m x 20.0 m building (area 40 m^2 >= 28 m^2, edges 20 m >= 4.5 m, but width < 2.5 m).
    const narrowChunk: ChunkData = {
      key: '0_0',
      cx: 0,
      cz: 0,
      roads: [],
      sidewalks: [],
      parks: [],
      water: [],
      props: [],
      buildings: [
        {
          pts: [
            [0, 0],
            [20, 0],
            [20, 2.0],
            [0, 2.0],
          ],
          h: 12,
          district: 'bukit_bintang',
          style: 'commercial',
          hasShops: true,
        },
      ],
    };

    const narrowGroup = buildDistrictBuildings(narrowChunk, scans, makeTestQuality('high'), [], mats);
    let narrowRecessedCount = 0;
    narrowGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material === mats.plasterMat) {
        const pos = obj.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          const y = pos.getY(i);
          const z = pos.getZ(i);
          // Ground floor vertices must stay on outer walls (z=0 or z=2.0), never recessed inward.
          if (y < 3.6 && z > 0.05 && z < 1.95) {
            narrowRecessedCount++;
          }
        }
      }
    });
    expect(narrowRecessedCount).toBe(0);

    // Wide 16 m x 16 m Bukit Bintang shop building SHOULD emit recessed walls pushed 0.55 m inward.
    const wideChunk: ChunkData = {
      key: '0_0',
      cx: 0,
      cz: 0,
      roads: [],
      sidewalks: [],
      parks: [],
      water: [],
      props: [],
      buildings: [
        {
          pts: [
            [0, 0],
            [16, 0],
            [16, 16],
            [0, 16],
          ],
          h: 14,
          district: 'bukit_bintang',
          style: 'commercial',
          hasShops: true,
        },
      ],
    };

    const wideGroup = buildDistrictBuildings(wideChunk, scans, makeTestQuality('high'), [], mats);
    let wideRecessedCount = 0;
    let minGroundY = Infinity;
    wideGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material === mats.plasterMat) {
        const pos = obj.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i);
          const y = pos.getY(i);
          const z = pos.getZ(i);
          if (y < minGroundY) minGroundY = y;
          // Recessed shop wall sits 0.55 m inside the perimeter (z = 0.55 or 15.45, or x = 0.55 or 15.45).
          const onRecessZ = Math.abs(z - 0.55) < 0.03 || Math.abs(z - 15.45) < 0.03;
          const onRecessX = Math.abs(x - 0.55) < 0.03 || Math.abs(x - 15.45) < 0.03;
          if (y < 3.6 && (onRecessZ || onRecessX)) {
            wideRecessedCount++;
          }
        }
      }
    });

    expect(wideRecessedCount).toBeGreaterThan(0);
    // Ground-level building bases start cleanly at y = 0.08 m (below 0.14 m sidewalk, above 0 m road).
    expect(minGroundY).toBeCloseTo(0.08, 3);

    mats.dispose();
  });

  it('compiles dual-style glass shader hooks cleanly against Three.js r175 physical shader and routes heroTag facade families', () => {
    const scans = makeStubScans();
    const mats = createBuildingMaterials(scans, 8);

    // Exercise onBeforeCompile directly against Three.js r175 ShaderLib.physical sources.
    const shaderStub = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    };
    mats.glassMat.onBeforeCompile(shaderStub as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);

    expect(shaderStub.vertexShader).toContain('attribute float aStyle;');
    expect(shaderStub.vertexShader).toContain('vGlassStyle = aStyle;');
    expect(shaderStub.vertexShader).toContain('vGlassUv = uv;');
    expect(shaderStub.fragmentShader).toContain('vec2 gUv = vec2(fract(vGlassUv.x) * 0.492 + 0.004 + gStyleIdx * 0.5, fract(vGlassUv.y));');
    expect(shaderStub.fragmentShader).toContain('textureGrad(map, gUv, gDx, gDy)');
    expect(shaderStub.fragmentShader).toContain('textureGrad(normalMap, gUv, gDx, gDy)');
    expect(shaderStub.fragmentShader).toContain('textureGrad(roughnessMap, gUv, gDx, gDy)');
    expect(shaderStub.fragmentShader).toContain('textureGrad(emissiveMap, gUv, gDx, gDy)');
    // Preserve normal_fragment_begin so getTangentFrame uses continuous unwrapped vNormalMapUv.
    expect(shaderStub.fragmentShader).toContain('#include <normal_fragment_begin>');

    // Verify lot10 -> glass Style 0, suria_klcc -> glass Style 1, pavilion -> travertine plaster.
    const checkHero = (heroTag: 'lot10' | 'pavilion' | 'suria_klcc') => {
      const c: ChunkData = {
        key: '0_0',
        cx: 0,
        cz: 0,
        roads: [],
        sidewalks: [],
        parks: [],
        water: [],
        props: [],
        buildings: [
          {
            pts: [
              [0, 0],
              [20, 0],
              [20, 20],
              [0, 20],
            ],
            h: 28,
            district: 'bukit_bintang',
            style: 'bukit_bintang_mall',
            heroTag,
            hasShops: true,
          },
        ],
      };
      return buildDistrictBuildings(c, scans, makeTestQuality('high'), [], mats);
    };

    const lot10Group = checkHero('lot10');
    const lot10Glass = lot10Group.children.find((o) => o instanceof THREE.Mesh && o.material === mats.glassMat) as THREE.Mesh | undefined;
    expect(lot10Glass).toBeDefined();
    expect((lot10Glass!.geometry.attributes.aStyle as THREE.BufferAttribute).getX(0)).toBe(0);

    const suriaGroup = checkHero('suria_klcc');
    const suriaGlass = suriaGroup.children.find((o) => o instanceof THREE.Mesh && o.material === mats.glassMat) as THREE.Mesh | undefined;
    expect(suriaGlass).toBeDefined();
    expect((suriaGlass!.geometry.attributes.aStyle as THREE.BufferAttribute).getX(0)).toBe(1);

    const pavilionGroup = checkHero('pavilion');
    const pavilionGlass = pavilionGroup.children.find((o) => o instanceof THREE.Mesh && o.material === mats.glassMat);
    expect(pavilionGlass).toBeUndefined();

    // Verify low-tier mobile emits recessed shopfronts on inner chunks (0_0) and skips outer chunks (2_0).
    const countRecessed = (cx: number, cz: number) => {
      const c: ChunkData = {
        key: `${cx}_${cz}`,
        cx,
        cz,
        roads: [],
        sidewalks: [],
        parks: [],
        water: [],
        props: [],
        buildings: [
          {
            pts: [
              [0, 0],
              [16, 0],
              [16, 16],
              [0, 16],
            ],
            h: 12,
            district: 'bukit_bintang',
            style: 'commercial',
            hasShops: true,
          },
        ],
      };
      const g = buildDistrictBuildings(c, scans, makeTestQuality('low'), [], mats);
      let count = 0;
      g.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.material === mats.plasterMat) {
          const pos = obj.geometry.attributes.position as THREE.BufferAttribute;
          for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i);
            const y = pos.getY(i);
            const z = pos.getZ(i);
            if (y < 3.6 && (Math.abs(z - 0.55) < 0.03 || Math.abs(x - 0.55) < 0.03)) {
              count++;
            }
          }
        }
      });
      return count;
    };

    expect(countRecessed(0, 0)).toBeGreaterThan(0);
    expect(countRecessed(2, 0)).toBe(0);

    mats.dispose();
  });

  it('extends ground-level 1-story walls up to h for heights in (4.4, 4.65] so roofs never float', () => {
    const scans = makeStubScans();
    const mats = createBuildingMaterials(scans, 8);
    const chunk: ChunkData = {
      key: '0_0',
      cx: 0,
      cz: 0,
      roads: [],
      sidewalks: [],
      parks: [],
      water: [],
      props: [],
      buildings: [
        {
          pts: [
            [0, 0],
            [12, 0],
            [12, 12],
            [0, 12],
          ],
          h: 4.5,
          district: 'bukit_bintang',
          style: 'commercial',
          hasShops: true,
        },
        {
          pts: [
            [20, 0],
            [28, 0],
            [28, 8],
            [20, 8],
          ],
          h: 4.5,
          district: 'city',
          style: 'residential',
        },
      ],
    };

    const group = buildDistrictBuildings(chunk, scans, makeTestQuality('high'), [], mats);
    let maxShopWallY = -Infinity;
    let maxResWallY = -Infinity;

    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material === mats.plasterMat) {
        const pos = obj.geometry.attributes.position as THREE.BufferAttribute;
        const norm = obj.geometry.attributes.normal as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          // Inspect only vertical wall vertices (horizontal normal, |ny| < 0.5).
          if (Math.abs(norm.getY(i)) >= 0.5) continue;
          const x = pos.getX(i);
          const y = pos.getY(i);
          if (x <= 13 && y > maxShopWallY) maxShopWallY = y;
          if (x >= 19 && y > maxResWallY) maxResWallY = y;
        }
      }
    });

    expect(maxShopWallY).toBeCloseTo(4.5, 3);
    expect(maxResWallY).toBeCloseTo(4.5, 3);

    mats.dispose();
  });

  it('builds walkable 3D mamak stalls (2 merged meshes), transit totems, micro-decals, mobile lamp sprites, and hybrid 1:1 landmarks cleanly', () => {
    const city = makeTestCity();
    city.hubs = [
      { id: 'mamak_bb', kind: 'mamak', name: 'Mamak Simpang Bintang', x: -12, z: -20 },
      { id: 'tapau_alor', kind: 'tapau', name: 'Jalan Alor Wok Stall', x: 18, z: -30 },
    ];
    city.busStops = [{ kind: 'bus_stop', x: 8, z: -40, name: 'KL85' }];
    city.stations = [
      { kind: 'station', x: -14, z: -45, name: 'Bukit Bintang (KG)' },
      { kind: 'station', x: 14, z: -55, name: 'KJ10 KLCC' },
    ];
    const world = createWorld(city);
    const scans = makeStubScans();

    const lowScene = new THREE.Scene();
    const lowProps = createProps(lowScene, world, scans, makeTestQuality('low'));
    expect(lowScene.getObjectByName('props-mamak-opaque')).toBeInstanceOf(THREE.Mesh);
    expect(lowScene.getObjectByName('props-mamak-drinks')).toBeInstanceOf(THREE.Mesh);
    expect(lowScene.getObjectByName('props-station-totems')).toBeInstanceOf(THREE.InstancedMesh);
    expect(lowScene.getObjectByName('props-micro-decals')).toBeInstanceOf(THREE.InstancedMesh);
    expect(lowScene.getObjectByName('props-shelter-ads')).toBeInstanceOf(THREE.Mesh);
    expect(lowScene.getObjectByName('props-lamp-sprites')).toBeInstanceOf(THREE.InstancedMesh);
    lowProps.update(0.016, 1.0);
    lowProps.dispose();
    expect(lowScene.children.length).toBe(0);

    const highScene = new THREE.Scene();
    const highProps = createProps(highScene, world, scans, makeTestQuality('high'));
    expect(highScene.getObjectByName('props-lamp-sprites')).toBeUndefined();
    highProps.dispose();
    expect(highScene.children.length).toBe(0);

    const pet = buildPetronas(
      { id: 'petronas', name: 'Petronas Twin Towers', x: 33.3, y: 0, z: -1249.5, radius: 95, district: 'klcc' },
      makeTestQuality('high'),
    );
    expect(pet.group.getObjectByName('klcc-symphony-fountains')).toBeInstanceOf(THREE.InstancedMesh);
    pet.update?.(0.016);
    pet.dispose();

    const c10 = buildCube10(
      { id: 'cube_10', name: 'Cube 10', x: 44.5, y: 0, z: 44.2, radius: 38, district: 'bukit_bintang' },
      makeTestQuality('high'),
      scans,
    );
    const pav = buildBintangPavilion(
      { id: 'bintang_pavilion', name: 'Bintang Pavilion', x: 222.3, y: 0, z: -254.3, radius: 52, district: 'bukit_bintang' },
      makeTestQuality('high'),
      scans,
    );
    expect(c10.group.children.length).toBeGreaterThan(0);
    expect(pav.group.children.length).toBeGreaterThan(0);
    c10.dispose();
    pav.dispose();
  });
});
