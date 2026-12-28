import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { gunzipBytes, readChunks } from '../src/world/load.ts';
import { createWorld } from '../src/world/world.ts';
import type { BuildingFootprint, CityData, Poly2D, PushHit, RoadEdge, Vec3 } from '../src/core/types.ts';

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

    // Registered park reports grass.
    expect(world.surface(-175, -75, 0)).toBe('grass');

    // Unregistering removes river and park colliders cleanly.
    world.unregisterChunkColliders?.('test_chunk');
    expect(world.groundY(-80, 150, 0)).toBe(0);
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
    expect(world.groundY(120, 0, 0)).toBe(0);
    // Low ramp at x=108 (deckY=0.96 m) must not pull airborne entities down from y=20.
    expect(world.groundY(108, 0, 20)).toBe(0);
  });
});
