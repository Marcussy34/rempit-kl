import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { EventBus } from '../src/core/events.ts';
import { createInput } from '../src/core/input.ts';
import { QUALITY } from '../src/core/shared.ts';
import type { CityData, PhotoEntry, PushHit, SaveState } from '../src/core/types.ts';
import { createBike } from '../src/game/bike.ts';
import { createFoot } from '../src/game/foot.ts';
import { createJobs } from '../src/game/jobs.ts';
import {
  DEFAULT_SAVE,
  MAX_ALBUM_PHOTOS,
  SAVE_KEY,
  addAlbumPhoto,
  hasSavedState,
  loadSave,
  persistSave,
} from '../src/game/save.ts';
import { createWorld, PARK_Y, ROAD_Y, SIDEWALK_Y } from '../src/world/world.ts';

function makeTestCity(): CityData {
  return {
    origin: { lat: 3.1466, lon: 101.7113 },
    bounds: {
      minX: -500,
      maxX: 500,
      minZ: -500,
      maxZ: 500,
    },
    nodes: [
      { id: 1, x: -200, z: 0, y: 0, junction: false },
      { id: 2, x: 200, z: 0, y: 0, junction: false },
      { id: 3, x: 0, z: -200, y: 0, junction: false },
      { id: 4, x: 0, z: 200, y: 0, junction: false },
    ],
    edges: [
      {
        id: 1,
        a: 1,
        b: 2,
        pts: [
          [-200, 0, 0],
          [200, 0, 0],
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
        id: 2,
        a: 3,
        b: 4,
        pts: [
          [0, 0, -200],
          [0, 0, 200],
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
    signals: [],
    monorail: [],
    cameras: [],
    landmarks: [
      {
        id: 'petronas',
        name: 'Petronas Twin Towers',
        x: 0,
        y: 0,
        z: -120,
        radius: 60,
        district: 'klcc',
        photoPoints: 300,
      },
      {
        id: 'bukit_bintang',
        name: 'Bukit Bintang Crossing',
        x: 0,
        y: 0,
        z: 0,
        radius: 40,
        district: 'bukit_bintang',
        photoPoints: 200,
      },
      {
        id: 'jalan_alor',
        name: 'Jalan Alor',
        x: -100,
        y: 0,
        z: 40,
        radius: 35,
        district: 'jalan_alor',
        photoPoints: 200,
      },
      {
        id: 'trx',
        name: 'TRX Exchange 106',
        x: 150,
        y: 0,
        z: 80,
        radius: 50,
        district: 'trx',
        photoPoints: 260,
      },
      {
        id: 'merdeka_118',
        name: 'Merdeka 118',
        x: -180,
        y: 0,
        z: 140,
        radius: 55,
        district: 'heritage',
        photoPoints: 300,
      },
      {
        id: 'kl_tower',
        name: 'KL Tower',
        x: -120,
        y: 28,
        z: -120,
        radius: 50,
        district: 'city',
        photoPoints: 280,
      },
      {
        id: 'dataran_merdeka',
        name: 'Dataran Merdeka',
        x: -220,
        y: 0,
        z: -40,
        radius: 60,
        district: 'heritage',
        photoPoints: 250,
      },
      {
        id: 'petaling_street',
        name: 'Petaling Street',
        x: -190,
        y: 0,
        z: 70,
        radius: 40,
        district: 'heritage',
        photoPoints: 200,
      },
      {
        id: 'saloma_link',
        name: 'Saloma Link',
        x: -70,
        y: 0,
        z: -150,
        radius: 45,
        district: 'kampung_baru',
        photoPoints: 240,
      },
      {
        id: 'klcc_park',
        name: 'KLCC Park',
        x: 80,
        y: 0,
        z: -130,
        radius: 60,
        district: 'klcc',
        photoPoints: 210,
      },
    ],
    hubs: [
      {
        id: 'mamak_bb',
        kind: 'mamak',
        name: 'Mamak Simpang Bintang',
        x: 20,
        z: 12,
        y: 0,
        district: 'bukit_bintang',
      },
      {
        id: 'tapau_alor',
        kind: 'tapau',
        name: 'Jalan Alor Wok Stall',
        x: -60,
        z: 12,
        y: 0,
        district: 'jalan_alor',
      },
      {
        id: 'bengkel_bb',
        kind: 'bengkel',
        name: 'Bengkel Pak Din',
        x: 50,
        z: 12,
        y: 0,
        district: 'bukit_bintang',
      },
    ],
    routes: [
      {
        id: 'night_street_sprint',
        kind: 'sprint',
        name: 'Night Street Sprint: Bukit Bintang',
        pts: [
          [0, 0],
          [80, 0],
          [160, 0],
          [0, 0],
        ],
        distance: 320,
        reward: 450,
        parSeconds: 45,
      },
      {
        id: 'tapau_alor_klcc',
        kind: 'tapau',
        name: 'Tapau Express: Jalan Alor to KLCC',
        pts: [
          [-60, 12],
          [0, 0],
          [80, -100],
        ],
        distance: 180,
        reward: 220,
        parSeconds: 30,
      },
    ],
  };
}

function makeRig() {
  const city = makeTestCity();
  const world = createWorld(city);
  // Register buildings right next to the road kerb to stress dismount and recall safety.
  world.registerChunkColliders(
    'test_0_0',
    [
      {
        // Tight along the north edge of Jalan Bukit Bintang (road edge is z = -7).
        pts: [
          [-15, -7.2],
          [15, -7.2],
          [15, -25],
          [-15, -25],
        ],
        h: 20,
        district: 'bukit_bintang',
        style: 'mall',
      },
      {
        // Right beside the south kerb near x = 120 to test recall push-out near a wall.
        pts: [
          [110, 7.2],
          [145, 7.2],
          [145, 28],
          [110, 28],
        ],
        h: 18,
        district: 'bukit_bintang',
        style: 'shop',
      },
    ],
    [],
    [
      [
        [100, 30],
        [150, 30],
        [150, 70],
        [100, 70],
      ],
    ],
  );
  const events = new EventBus();
  const input = createInput();
  const bike = createBike({ world, events, input, quality: QUALITY.low });
  const save: SaveState = loadSave({ getItem: () => null });
  const playerPos = { x: 0, y: 0, z: 0 };
  const foot = createFoot({ world, events, input, bike, playerPos, save });
  const storageMap = new Map<string, string>();
  const storage = {
    getItem: (k: string) => storageMap.get(k) ?? null,
    setItem: (k: string, v: string) => {
      storageMap.set(k, v);
    },
  };
  const jobs = createJobs({ world, events, bike, save, foot, playerPos, storage });
  return { city, world, events, input, bike, save, playerPos, foot, jobs, storageMap };
}

describe('save state resilience (Review Focus #5)', () => {
  it('recovers cleanly to DEFAULT_SAVE on invalid JSON, wrong root types, and throwing storage', () => {
    const badInputs = [
      '{bad',
      '',
      '[]',
      '42',
      'null',
      'true',
      '"hello"',
      JSON.stringify({ cash: 'nope', style: null, album: 'oops' }),
      JSON.stringify({
        cash: -50,
        finesPaid: -10,
        deliveriesDone: -3,
        bestSprintMs: -1,
        lang: 'fr',
        quality: 'ultra',
        showGloss: 'yes',
        style: { paint: Number.NaN, rim: -5, sticker: 'neon', exhaust: 'jet' },
        ownedPaints: ['bad', -1],
        ownedRims: [null],
        ownedStickers: ['invalid'],
        ownedExhausts: ['invalid'],
      }),
    ];

    for (const raw of badInputs) {
      const s = loadSave({ getItem: () => raw });
      expect(s.version).toBe(DEFAULT_SAVE.version);
      expect(s.cash).toBe(DEFAULT_SAVE.cash);
      expect(s.finesPaid).toBe(DEFAULT_SAVE.finesPaid);
      expect(s.deliveriesDone).toBe(0);
      expect(s.bestSprintMs).toBeNull();
      expect(s.lang).toBe('en');
      expect(s.quality).toBe('high');
      expect(s.showGloss).toBe(true);
      expect(s.style).toEqual(DEFAULT_SAVE.style);
      expect(s.album).toEqual([]);
      expect(s.ownedPaints).toContain(DEFAULT_SAVE.style.paint);
      expect(s.ownedRims).toContain(DEFAULT_SAVE.style.rim);
      expect(s.ownedStickers).toContain(DEFAULT_SAVE.style.sticker);
      expect(s.ownedExhausts).toContain(DEFAULT_SAVE.style.exhaust);
      // Fresh clone guarantee.
      s.cash = 9999;
      expect(DEFAULT_SAVE.cash).toBe(250);
    }

    const throwing = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(() => loadSave(throwing)).not.toThrow();
    expect(loadSave(throwing)).toEqual(DEFAULT_SAVE);
    expect(() => persistSave(loadSave(throwing), throwing)).not.toThrow();
    expect(persistSave(loadSave(throwing), throwing)).toBe(false);
  });

  it('persists valid state, upgrades lower-star album entries, and caps album at 18', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    let s = loadSave(storage);
    s.cash = 600;
    s.lang = 'bm';
    s.bestSprintMs = 55123;

    const first: PhotoEntry = {
      id: 'p1',
      landmarkId: 'petronas',
      title: 'Petronas Twin Towers',
      stars: 1,
      timestamp: 100,
    };
    const upgraded: PhotoEntry = {
      id: 'p2',
      landmarkId: 'petronas',
      title: 'Petronas Twin Towers',
      stars: 3,
      timestamp: 200,
    };
    const worse: PhotoEntry = {
      id: 'p3',
      landmarkId: 'petronas',
      title: 'Petronas Twin Towers',
      stars: 2,
      timestamp: 300,
    };

    s = addAlbumPhoto(s, first);
    s = addAlbumPhoto(s, upgraded);
    s = addAlbumPhoto(s, worse);
    expect(s.album).toHaveLength(1);
    expect(s.album[0].stars).toBe(3);

    for (let i = 0; i < 22; i++) {
      s = addAlbumPhoto(s, {
        id: `cap_${i}`,
        landmarkId: `lm_${i}`,
        title: `Landmark ${i}`,
        stars: i % 2 === 0 ? 2 : 1,
        timestamp: 1000 + i,
      });
    }
    expect(s.album).toHaveLength(MAX_ALBUM_PHOTOS);
    expect(MAX_ALBUM_PHOTOS).toBe(18);
    expect(persistSave(s, storage)).toBe(true);
    expect(store.has(SAVE_KEY)).toBe(true);

    const loaded = loadSave(storage);
    expect(loaded.cash).toBe(600);
    expect(loaded.lang).toBe('bm');
    expect(loaded.bestSprintMs).toBe(55123);
    expect(loaded.album).toHaveLength(MAX_ALBUM_PHOTOS);
  });

  it('strips unsafe photo.dataUrl protocols and reports saved presence accurately', () => {
    const emptyStore = { getItem: () => null };
    expect(hasSavedState(emptyStore)).toBe(false);

    const poisonedPayload = JSON.stringify({
      album: [
        {
          id: 'bad_ext',
          landmarkId: 'petronas',
          title: 'Petronas',
          stars: 3,
          timestamp: 100,
          dataUrl: 'https://evil.example/x.png',
        },
        {
          id: 'bad_js',
          landmarkId: 'kl_tower',
          title: 'KL Tower',
          stars: 2,
          timestamp: 101,
          dataUrl: 'javascript:alert(1)',
        },
        {
          id: 'bad_svg',
          landmarkId: 'trx',
          title: 'TRX',
          stars: 2,
          timestamp: 102,
          dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=',
        },
        {
          id: 'good_jpeg',
          landmarkId: 'saloma_link',
          title: 'Saloma Link',
          stars: 3,
          timestamp: 103,
          dataUrl: 'data:image/jpeg;base64,abcd',
        },
      ],
    });
    const store = { getItem: () => poisonedPayload };
    expect(hasSavedState(store)).toBe(true);

    const loaded = loadSave(store);
    expect(loaded.album.find((e) => e.landmarkId === 'petronas')?.dataUrl).toBeUndefined();
    expect(loaded.album.find((e) => e.landmarkId === 'kl_tower')?.dataUrl).toBeUndefined();
    expect(loaded.album.find((e) => e.landmarkId === 'trx')?.dataUrl).toBeUndefined();
    expect(loaded.album.find((e) => e.landmarkId === 'saloma_link')?.dataUrl).toBe(
      'data:image/jpeg;base64,abcd',
    );
  });
});

describe('on-foot exploration, dismount/recall safety, and mamak stalls (Review Focus #3)', () => {
  it('dismounts cleanly outside the bike capsule and clear of adjacent buildings', () => {
    const { world, events, bike, foot } = makeRig();
    const modes: Array<{ mode: string; prev: string }> = [];
    events.on('mode:change', (ev) => modes.push(ev));

    // Park right beside the north building wall (z = -7.2) facing east so left side points into wall.
    bike.place(0, -6.5, Math.PI * 0.5, 0);
    expect(foot.dismount()).toBe(true);
    expect(foot.active).toBe(true);

    const hit: PushHit = { nx: 0, nz: 0, depth: 0, kind: 'building' };
    expect(world.pushOut(foot.state.x, foot.state.z, foot.state.y, 0.38, hit)).toBe(false);
    expect(foot.state.x).toBeGreaterThanOrEqual(world.bounds.minX);
    expect(foot.state.x).toBeLessThanOrEqual(world.bounds.maxX);
    expect(foot.state.z).toBeGreaterThanOrEqual(world.bounds.minZ);
    expect(foot.state.z).toBeLessThanOrEqual(world.bounds.maxZ);
    expect(Math.hypot(foot.state.x - bike.state.x, foot.state.z - bike.state.z)).toBeGreaterThan(0.8);
    expect(modes).toEqual([{ mode: 'foot', prev: 'ride' }]);

    // Refuse dismount while moving fast.
    expect(foot.mount()).toBe(true);
    expect(foot.active).toBe(false);
    bike.state.vx = 10;
    bike.state.speed = 10;
    bike.state.kmh = 36;
    expect(foot.dismount()).toBe(false);
  });

  it('recalls bike 120 m away onto nearest drivable road edge clear of buildings', () => {
    const { world, events, input, bike, foot } = makeRig();
    const toasts: string[] = [];
    events.on('say', (ev) => toasts.push(ev.text));

    bike.place(0, -3.5, Math.PI * 0.5, 0);
    expect(foot.dismount()).toBe(true);

    // Move player ~126 m away near the south-east building wall (wall push moves them to the kerb).
    foot.state.x = 126;
    foot.state.z = 8.5;
    foot.state.y = 0;

    // Confirm input works without throwing and verify road, park, and sidewalk datums.
    input.setTouch({ throttle: 0, steer: 0 });
    foot.update(0.016);
    expect(world.groundY(20, 12, 0)).toBeCloseTo(SIDEWALK_Y, 4);
    expect(world.groundY(125, 50, 0)).toBeCloseTo(PARK_Y, 4);
    expect(world.groundY(0, 0, 0)).toBe(ROAD_Y);

    expect(foot.recallBike()).toBe(true);
    const hit: PushHit = { nx: 0, nz: 0, depth: 0, kind: 'building' };
    expect(world.pushOut(bike.state.x, bike.state.z, bike.state.y, 0.45, hit)).toBe(false);
    expect(bike.state.y).toBe(ROAD_Y);
    expect(bike.state.speed).toBe(0);
    expect(bike.state.kmh).toBe(0);
    expect(Math.hypot(bike.state.x - foot.state.x, bike.state.z - foot.state.z)).toBeLessThanOrEqual(35);
    expect(world.surface(bike.state.x, bike.state.z, bike.state.y)).toBe('road');
    expect(toasts.length).toBeGreaterThan(0);
  });

  it('grants mamak food boost and emits say when interacting near mamak or Jalan Alor stalls', () => {
    const { events, bike, foot } = makeRig();
    const said = vi.fn();
    const modeChanged = vi.fn();
    events.on('say', said);
    events.on('mode:change', modeChanged);

    bike.place(20, 12, 0, 0);
    expect(foot.dismount()).toBe(true);
    foot.state.x = 20;
    foot.state.z = 12;
    foot.update(0.016);
    expect(foot.state.y).toBeCloseTo(SIDEWALK_Y, 4);

    expect(foot.interact()).toBe(true);
    expect(foot.state.boostTimer).toBeGreaterThan(0);
    expect(bike.state.boostTimer).toBeGreaterThan(0);
    expect(said).toHaveBeenCalled();

    // Jalan Alor tapau stall also acts as food hub.
    foot.state.x = -60;
    foot.state.z = 12;
    foot.state.boostTimer = 0;
    foot.update(0.016);
    expect(foot.interact()).toBe(true);
    expect(foot.state.boostTimer).toBeGreaterThan(0);

    // Bengkel triggers bengkel mode transition.
    foot.state.x = 50;
    foot.state.z = 12;
    foot.update(0.016);
    expect(foot.interact()).toBe(true);
    expect(modeChanged).toHaveBeenCalledWith({ mode: 'bengkel', prev: 'foot' });
  });

  it('prefers ground road edge over overhead flyover, skips early break, and filters nearHub by height', () => {
    const city: CityData = {
      origin: { lat: 3.1466, lon: 101.7113 },
      bounds: { minX: -400, maxX: 400, minZ: -400, maxZ: 400 },
      nodes: [
        { id: 1, x: -200, z: 0, y: 8, junction: false },
        { id: 2, x: 200, z: 0, y: 8, junction: false },
        { id: 3, x: -200, z: 95, y: 0, junction: false },
        { id: 4, x: 200, z: 95, y: 0, junction: false },
        { id: 5, x: -200, z: 120, y: 0, junction: false },
        { id: 6, x: 200, z: 120, y: 0, junction: false },
      ],
      edges: [
        {
          id: 1,
          a: 1,
          b: 2,
          pts: [
            [-200, 8, 0],
            [200, 8, 0],
          ],
          lanesF: 2,
          lanesB: 2,
          width: 14,
          speed: 80,
          oneway: false,
          cls: 'motorway',
          name: 'Elevated Flyover',
          elevated: true,
        },
        {
          id: 2,
          a: 3,
          b: 4,
          pts: [
            [-200, 0, 95],
            [200, 0, 95],
          ],
          lanesF: 2,
          lanesB: 2,
          width: 10,
          speed: 50,
          oneway: false,
          cls: 'secondary',
          name: 'Ground Street',
          elevated: false,
        },
        {
          id: 3,
          a: 5,
          b: 6,
          pts: [
            [-200, 0, 120],
            [200, 0, 120],
          ],
          lanesF: 2,
          lanesB: 2,
          width: 10,
          speed: 50,
          oneway: false,
          cls: 'secondary',
          name: 'Farther Ground Street',
          elevated: false,
        },
      ],
      signals: [],
      monorail: [],
      cameras: [],
      landmarks: [],
      hubs: [
        { id: 'mamak_ground', kind: 'mamak', name: 'Mamak Ground', x: 0, z: 0, y: 0 },
      ],
      routes: [],
    };
    const world = createWorld(city);
    // Wall hugging north side of Ground Street (z = 95, halfW = 5 -> kerb z = 90).
    world.registerChunkColliders(
      'flyover_test',
      [
        {
          pts: [
            [-20, 89.8],
            [20, 89.8],
            [20, 80],
            [-20, 80],
          ],
          h: 12,
          district: 'city',
          style: 'shop',
        },
      ],
      [],
      [],
    );
    const events = new EventBus();
    const input = createInput();
    const bike = createBike({ world, events, input, quality: QUALITY.low });
    const foot = createFoot({ world, events, input, bike });

    // Player standing on the ground directly beneath the elevated flyover (95 m from ground road).
    bike.place(0, 0, 0, 0);
    expect(foot.dismount()).toBe(true);
    foot.state.x = 0;
    foot.state.z = 0;
    foot.state.y = 0;
    expect(foot.recallBike()).toBe(true);
    const hit: PushHit = { nx: 0, nz: 0, depth: 0, kind: 'building' };
    expect(bike.state.y).toBe(0);
    expect(bike.state.z).toBeGreaterThan(85);
    expect(bike.state.z).toBeLessThan(105);
    expect(world.pushOut(bike.state.x, bike.state.z, bike.state.y, 0.45, hit)).toBe(false);

    // Player parked on the elevated flyover (y = 8) should not trigger the ground-level hub.
    foot.state.x = 0;
    foot.state.z = 0;
    foot.state.y = 8;
    foot.update(0.016);
    expect(foot.state.nearHub).toBeNull();

    // Closer ground street test: standing at z = 111 between edge 2 (z = 95) and edge 3 (z = 120).
    // Even if an earlier edge yields a road spot within 35 m, recall must pick the globally closer road (z = 120).
    foot.state.x = 0;
    foot.state.z = 111;
    foot.state.y = 0;
    expect(foot.recallBike()).toBe(true);
    expect(Math.abs(bike.state.z - 120)).toBeLessThan(6);
    expect(world.pushOut(bike.state.x, bike.state.z, bike.state.y, 0.45, hit)).toBe(false);
  });

  it('aligns hub rings and [E] proximity to the counter-front of oriented mamak/tapau hubs', () => {
    const city = makeTestCity();
    city.hubs = [
      {
        id: 'mamak_bb',
        kind: 'mamak',
        name: 'Mamak Simpang Bintang',
        x: 20,
        z: 18,
        y: 0,
        heading: 1.46,
        district: 'bukit_bintang',
      },
      {
        id: 'tapau_alor',
        kind: 'tapau',
        name: 'Jalan Alor Wok Stall',
        x: -60,
        z: 18,
        y: 0,
        heading: 0.67,
        district: 'jalan_alor',
      },
    ];
    const world = createWorld(city);
    const events = new EventBus();
    const input = createInput();
    const bike = createBike({ world, events, input, quality: QUALITY.low });
    const scene = new THREE.Scene();
    const foot = createFoot({ world, events, input, bike, scene });

    const rings = scene.getObjectByName('kl_hub_rings') as THREE.InstancedMesh | undefined;
    expect(rings).toBeInstanceOf(THREE.InstancedMesh);

    const m4 = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    for (let i = 0; i < city.hubs.length; i++) {
      const h = city.hubs[i];
      const heading = h.heading ?? 0;
      const expectedX = h.x + Math.sin(heading) * 1.9;
      const expectedZ = h.z + Math.cos(heading) * 1.9;
      rings!.getMatrixAt(i, m4);
      pos.setFromMatrixPosition(m4);
      expect(pos.x).toBeCloseTo(expectedX, 4);
      expect(pos.z).toBeCloseTo(expectedZ, 4);

      // Stand at the counter-front ring and verify [E] proximity and interaction succeed.
      bike.place(expectedX, expectedZ, 0, 0);
      foot.update(0.016);
      expect(foot.state.nearHub?.id).toBe(h.id);
      expect(foot.interact()).toBe(true);
    }

    foot.dispose();
  });

  it('keeps all 6 compiled KL mamak/tapau stalls and counter-front rings aligned within HUB_RANGE_M', () => {
    const cityBin = readFileSync(resolve(process.cwd(), 'public/world/city.bin'));
    const city = JSON.parse(gunzipSync(cityBin).toString('utf8')) as CityData;
    const world = createWorld(city);
    const events = new EventBus();
    const input = createInput();
    const bike = createBike({ world, events, input, quality: QUALITY.low });
    const scene = new THREE.Scene();
    const foot = createFoot({ world, events, input, bike, scene });

    const rings = scene.getObjectByName('kl_hub_rings') as THREE.InstancedMesh | undefined;
    expect(rings).toBeInstanceOf(THREE.InstancedMesh);

    const expectedIds = [
      'mamak_bb',
      'mamak_kgbaru',
      'mamak_klcc',
      'mamak_petaling',
      'tapau_alor',
      'tapau_changkat',
    ];
    const m4 = new THREE.Matrix4();
    const pos = new THREE.Vector3();

    for (const id of expectedIds) {
      const idx = city.hubs.findIndex((h) => h.id === id);
      expect(idx).toBeGreaterThanOrEqual(0);
      const hub = city.hubs[idx];
      expect(typeof hub.heading).toBe('number');
      expect(Number.isFinite(hub.heading)).toBe(true);

      rings!.getMatrixAt(idx, m4);
      pos.setFromMatrixPosition(m4);
      const distStallToRing = Math.hypot(pos.x - hub.x, pos.z - hub.z);
      expect(distStallToRing).toBeLessThanOrEqual(2.5);
      expect(world.surface(pos.x, pos.z, 0)).not.toBe('road');

      // Standing at the counter-front ring must resolve this exact hub for [E] interaction.
      bike.place(pos.x, pos.z, 0, 0);
      foot.update(0.016);
      expect(foot.state.nearHub?.id).toBe(id);
    }

    foot.dispose();
  });
});

describe('side jobs and KL Photo Hunt', () => {
  it('runs Night Street Sprint with 4 rivals, advances checkpoints, and pays RM on finish', () => {
    const { events, bike, save, jobs } = makeRig();
    const started: string[] = [];
    const done: Array<{ kind: string; success: boolean; reward: number; timeMs?: number }> = [];
    events.on('job:start', (ev) => started.push(ev.kind));
    events.on('job:done', (ev) => done.push(ev));

    bike.place(0, 0, Math.PI * 0.5, 0);
    expect(jobs.startSprint()).toBe(true);
    expect(started).toEqual(['sprint']);
    expect(jobs.activeJob?.kind).toBe('sprint');
    if (jobs.activeJob?.kind !== 'sprint') throw new Error('expected sprint job');
    expect(jobs.activeJob.rivals).toHaveLength(4);

    const startCash = save.cash;
    // Ride through checkpoints 1, 2, 3.
    const route = [
      [80, 0],
      [160, 0],
      [0, 0],
    ];
    for (const [x, z] of route) {
      bike.place(x, z, Math.PI * 0.5, 0);
      jobs.update(0.5);
    }

    expect(jobs.activeJob).toBeNull();
    expect(done).toHaveLength(1);
    expect(done[0].kind).toBe('sprint');
    expect(done[0].success).toBe(true);
    expect(done[0].reward).toBeGreaterThan(0);
    expect(save.cash).toBe(startCash + done[0].reward);
    expect(save.bestSprintMs).not.toBeNull();
  });

  it('completes Tapau Express delivery within timer and fails cleanly on timeout', () => {
    const { events, bike, save, jobs } = makeRig();
    const done: Array<{ kind: string; success: boolean; reward: number }> = [];
    events.on('job:done', (ev) => done.push(ev));

    // Success path: start at pickup (-60, 12) and reach dropoff (80, -100) within 30s.
    bike.place(-60, 12, 0, 0);
    const startCash = save.cash;
    expect(jobs.startTapau()).toBe(true);
    jobs.update(1.0);
    bike.place(80, -100, 0, 0);
    jobs.update(0.5);

    expect(jobs.activeJob).toBeNull();
    expect(done[0].kind).toBe('tapau');
    expect(done[0].success).toBe(true);
    expect(done[0].reward).toBeGreaterThan(0);
    expect(save.cash).toBe(startCash + done[0].reward);
    expect(save.deliveriesDone).toBe(1);

    // Timeout path: step 0.1 s frames (jobs.update clamps dt to 0.1 s for tab-switch safety).
    bike.place(0, 0, 0, 0);
    expect(jobs.startTapau()).toBe(true);
    for (let i = 0; i < 310; i++) {
      jobs.update(0.1);
    }
    expect(jobs.activeJob).toBeNull();
    expect(done[1].kind).toBe('tapau');
    expect(done[1].success).toBe(false);
    expect(done[1].reward).toBe(0);
  });

  it('cancels an active sprint cleanly with job:done before starting tapau', () => {
    const { events, bike, jobs } = makeRig();
    const log: string[] = [];
    events.on('job:start', (ev) => log.push(`start:${ev.kind}`));
    events.on('job:done', (ev) =>
      log.push(`done:${ev.kind}:${ev.success}:${ev.reward}`),
    );

    bike.place(0, 0, Math.PI * 0.5, 0);
    expect(jobs.startSprint()).toBe(true);
    expect(jobs.startTapau()).toBe(true);
    expect(jobs.activeJob?.kind).toBe('tapau');
    expect(log).toEqual([
      'start:sprint',
      'done:sprint:false:0',
      'start:tapau',
    ]);

    // Missing route ID must fail without cancelling the active job.
    expect(jobs.startSprint('does_not_exist')).toBe(false);
    expect(jobs.activeJob?.kind).toBe('tapau');
    expect(log).toHaveLength(3);
  });

  it('scores 1 to 3 stars on KL Photo Hunt landmarks, updates album, and emits photo:snap', () => {
    const { events, bike, save, jobs } = makeRig();
    const snaps: Array<{ landmarkId: string; stars: number; reward: number }> = [];
    events.on('photo:snap', (ev) =>
      snaps.push({ landmarkId: ev.entry.landmarkId, stars: ev.entry.stars, reward: ev.reward }),
    );

    expect(jobs.photoHuntIds).toHaveLength(10);

    // Point outward from the SE corner where no landmark sits in front of the lens.
    bike.place(450, 450, Math.PI * 0.25, 0);
    const miss = jobs.snapPhoto();
    expect(miss.snapped).toBe(false);
    expect(miss.stars).toBe(0);

    // Frame Petronas straight ahead (north, heading = PI) from sweet-spot 75 m away -> 3 stars.
    const startCash = save.cash;
    bike.place(0, -45, Math.PI, 0);
    const hit = jobs.snapPhoto('data:image/jpeg;base64,abc');
    expect(hit.snapped).toBe(true);
    expect(hit.landmarkId).toBe('petronas');
    expect(hit.stars).toBe(3);
    expect(hit.reward).toBeGreaterThan(0);
    expect(save.album).toHaveLength(1);
    expect(save.album[0].landmarkId).toBe('petronas');
    expect(save.cash).toBe(startCash + hit.reward);
    expect(jobs.completedPhotos.has('petronas')).toBe(true);
    expect(snaps).toHaveLength(1);

    // Repeat identical 3-star shot pays no duplicate reward.
    const repeat = jobs.snapPhoto();
    expect(repeat.snapped).toBe(true);
    expect(repeat.reward).toBe(0);

    // Off-center frame of TRX (south-east of player at (80, 80) facing east-ish) -> 1 or 2 stars.
    bike.place(80, 80, Math.PI * 0.5 + 0.6, 0);
    const side = jobs.snapPhoto();
    expect(side.snapped).toBe(true);
    expect(side.landmarkId).toBe('trx');
    expect(side.stars).toBeGreaterThanOrEqual(1);
    expect(side.stars).toBeLessThanOrEqual(2);
    expect(save.album).toHaveLength(2);

    // Re-framing TRX dead center upgrades it to 3 stars and pays the delta reward.
    bike.place(80, 80, Math.PI * 0.5, 0);
    const upgraded = jobs.snapPhoto();
    expect(upgraded.snapped).toBe(true);
    expect(upgraded.landmarkId).toBe('trx');
    expect(upgraded.stars).toBe(3);
    expect(upgraded.reward).toBeGreaterThan(0);
    expect(save.album.find((e) => e.landmarkId === 'trx')?.stars).toBe(3);
  });

  it('mounts lightweight 3D visuals under the 6 draw-call budget and disposes cleanly', () => {
    const city = makeTestCity();
    const world = createWorld(city);
    const events = new EventBus();
    const input = createInput();
    const bike = createBike({ world, events, input, quality: QUALITY.low });
    const save = loadSave({ getItem: () => null });
    const scene = new THREE.Scene();

    const foot = createFoot({ world, events, input, bike, save, scene });
    const jobs = createJobs({ world, events, bike, save, foot, scene });

    // Count mesh objects added by foot + jobs (should be <= 6 total).
    let meshCount = 0;
    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        meshCount++;
      }
    });
    expect(meshCount).toBeLessThanOrEqual(6);

    bike.place(0, 0, Math.PI * 0.5, 0);
    expect(foot.dismount()).toBe(true);
    expect(jobs.startSprint()).toBe(true);
    foot.update(0.016);
    jobs.update(0.016);

    foot.dispose();
    jobs.dispose();
    let remaining = 0;
    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        remaining++;
      }
    });
    expect(remaining).toBe(0);
  });
});
