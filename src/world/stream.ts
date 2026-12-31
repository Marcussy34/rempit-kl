import * as THREE from 'three';
import { CHUNK_SIZE } from '../core/shared.ts';
import type { BuildingFootprint, ChunkData, CityData, LandmarkAnchor, QualityConfig, Vec3, WorldApi } from '../core/types.ts';
import { buildDistrictBuildings, createBuildingMaterials, shouldSuppressBuilding } from './buildings.ts';
import type { ChunkBuildError, ChunkBuildRequest, ChunkBuildResult, MeshBuffers } from './chunk.worker.ts';
import { createFlora, type FloraSystem } from './flora.ts';
import { applyGroundScans, createChunkMaterials, type ChunkMaterials } from './ground.ts';
import { createLandmarks, type LandmarksSystem } from './landmarks/index.ts';
import { readChunks } from './load.ts';
import { createMonorail, type MonorailSystem } from './monorail.ts';
import { createProps, type PropsSystem } from './props.ts';
import { loadScans, type ScanTextures } from './scans.ts';

export interface FullWorldHandle {
  stream: WorldStream;
  scans: ScanTextures;
  flora: FloraSystem;
  props: PropsSystem;
  monorail: MonorailSystem;
  landmarks: LandmarksSystem;
  update(playerX: number, playerZ: number, dt: number, time?: number): void;
  dispose(): void;
}

export interface ChunkHooks {
  /** If true, the worker omits placeholder building shells so hooks can render rich buildings. */
  replaceBuildings?: boolean;
  /** Optional filter selecting which chunk buildings register ground-level 2D colliders. */
  filterColliderBuildings?: (buildings: BuildingFootprint[]) => BuildingFootprint[];
  /** Called on the main thread when a chunk mounts into the scene. */
  onChunkData?: (chunk: ChunkData, group: THREE.Group) => void;
  /** Called when a chunk is unloaded or disposed. */
  onChunkRemove?: (key: string) => void;
}

// Keeps 1:1 ground-level buildings (including all heroTag malls) while skipping elevated minH skybridges and suppressed legacy boxes.
export function filterChunkColliderBuildings(
  buildings: BuildingFootprint[],
  landmarks?: LandmarkAnchor[],
): BuildingFootprint[] {
  return buildings.filter(
    (b) => (b.minH ?? 0) < 3.0 && !shouldSuppressBuilding(b, landmarks),
  );
}

export interface WorldStream {
  /** Resolves once the initial priority ring around (0, 0) has mounted. */
  ready: Promise<void>;
  /** Resolves once all known chunks within radius of (cx, cz) are mounted (or failed). */
  waitForRing(cx: number, cz: number, radius: number): Promise<void>;
  /** Total chunk entries reported by the blocks.bin index. */
  readonly totalChunks: number;
  /** Currently mounted chunk count. */
  readonly loadedCount: number;
  /** Currently visible chunk count. */
  readonly visibleCount: number;
  /** Update visibility and trigger lazy chunk builds around player coordinates. */
  update(playerX: number, playerZ: number): void;
  /** Terminate workers, dispose geometries, and unregister colliders. */
  dispose(): void;
}

interface MountedChunk {
  key: string;
  cx: number;
  cz: number;
  group: THREE.Group;
  ownedMeshes: THREE.Mesh[];
  shadowMeshes: THREE.Mesh[];
}

function parseChunkKey(key: string): [number, number] {
  const parts = key.split('_');
  return [Number(parts[0]) || 0, Number(parts[1]) || 0];
}

function bufferToGeometry(buf: MeshBuffers): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(buf.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(buf.normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(buf.colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(buf.uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(buf.indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

// Streams KLW1 chunks from blocks.bin through a small Web Worker pool, closest-first.
export function createStream(
  scene: THREE.Scene,
  world: WorldApi,
  quality: QualityConfig,
  hooks?: ChunkHooks,
  url = '/world/blocks.bin',
  sharedMaterials?: ChunkMaterials,
): WorldStream {
  const ownsMaterials = !sharedMaterials;
  const materials = sharedMaterials ?? createChunkMaterials();

  const rootGroup = new THREE.Group();
  rootGroup.name = 'world-chunks';
  scene.add(rootGroup);

  const mounted = new Map<string, MountedChunk>();
  const deferredPayloads = new Map<string, Uint8Array>();
  const inFlight = new Set<string>();
  const queue: Array<{ key: string; gzBytes: Uint8Array }> = [];

  const workerCount = quality.tier === 'low' ? 2 : 3;
  const workers: Worker[] = [];
  const workerBusy: boolean[] = [];
  const workerKeys: Array<string | null> = [];

  let disposed = false;
  let totalChunks = 0;
  let lastPlayerCx = 0;
  let lastPlayerCz = 0;
  let priorityRemaining = new Set<string>();
  let indexReceived = false;
  let allKnownKeys: string[] = [];
  let finishedKeys = new Set<string>();
  const ringWaiters: Array<{ keys: string[]; resolve: () => void }> = [];
  let resolveReady!: () => void;
  let rejectReady!: (err: unknown) => void;
  let readySettled = false;

  const ready = new Promise<void>((res, rej) => {
    resolveReady = res;
    rejectReady = rej;
  });

  function checkWaiters(): void {
    for (let i = ringWaiters.length - 1; i >= 0; i--) {
      const w = ringWaiters[i];
      if (w.keys.every((k) => finishedKeys.has(k) || mounted.has(k))) {
        ringWaiters.splice(i, 1);
        w.resolve();
      }
    }
  }

  function checkReady(): void {
    checkWaiters();
    if (readySettled || !indexReceived) return;
    if (priorityRemaining.size === 0) {
      readySettled = true;
      resolveReady();
    }
  }

  function waitForRing(cx: number, cz: number, radius: number): Promise<void> {
    if (disposed || !indexReceived) return Promise.resolve();
    const keys = allKnownKeys.filter((k) => {
      const [kx, kz] = parseChunkKey(k);
      return isWithinRadius(kx, kz, cx, cz, radius);
    });
    if (keys.length === 0 || keys.every((k) => finishedKeys.has(k) || mounted.has(k))) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      ringWaiters.push({ keys, resolve });
    });
  }

  function isWithinRadius(cx: number, cz: number, pcx: number, pcz: number, r: number): boolean {
    const dx = cx - pcx;
    const dz = cz - pcz;
    const pad = quality.tier === 'low' ? -0.15 : 0.35;
    return dx * dx + dz * dz <= (r + pad) * (r + pad);
  }

  function isWithinShadowRadius(cx: number, cz: number, pcx: number, pcz: number): boolean {
    return Math.max(Math.abs(cx - pcx), Math.abs(cz - pcz)) <= 1;
  }

  function pumpWorkers(): void {
    if (disposed) return;
    for (let i = 0; i < workers.length; i++) {
      if (workerBusy[i] || queue.length === 0) continue;
      const item = queue.shift()!;
      workerBusy[i] = true;
      workerKeys[i] = item.key;
      inFlight.add(item.key);

      const req: ChunkBuildRequest = {
        type: 'build',
        key: item.key,
        gzBytes: item.gzBytes,
        includeShells: !hooks?.replaceBuildings,
      };
      workers[i].postMessage(req, [item.gzBytes.buffer]);
    }
  }

  function mountChunk(res: ChunkBuildResult): void {
    if (disposed) return;
    const { key, chunk } = res;

    // Remove previous copy if ever rebuilt, disposing only meshes owned by stream.ts.
    const prev = mounted.get(key);
    if (prev) {
      hooks?.onChunkRemove?.(key);
      world.unregisterChunkColliders?.(key);
      for (const mesh of prev.ownedMeshes) {
        mesh.geometry.dispose();
      }
      rootGroup.remove(prev.group);
      mounted.delete(key);
    }

    const group = new THREE.Group();
    group.name = `chunk-${key}`;
    const ownedMeshes: THREE.Mesh[] = [];

    if (res.base) {
      const baseMesh = new THREE.Mesh(bufferToGeometry(res.base), materials.baseMat);
      baseMesh.receiveShadow = true;
      baseMesh.castShadow = false;
      baseMesh.name = `base-${key}`;
      group.add(baseMesh);
      ownedMeshes.push(baseMesh);
    }

    if (res.roads) {
      const roadMesh = new THREE.Mesh(bufferToGeometry(res.roads), materials.roadMat);
      roadMesh.receiveShadow = true;
      roadMesh.name = `roads-${key}`;
      group.add(roadMesh);
      ownedMeshes.push(roadMesh);
    }

    if (res.water) {
      const waterMesh = new THREE.Mesh(bufferToGeometry(res.water), materials.waterMat);
      waterMesh.name = `water-${key}`;
      group.add(waterMesh);
      ownedMeshes.push(waterMesh);
    }

    const colliderBuildings = hooks?.filterColliderBuildings
      ? hooks.filterColliderBuildings(chunk.buildings)
      : filterChunkColliderBuildings(chunk.buildings);

    world.registerChunkColliders(
      key,
      colliderBuildings,
      chunk.water,
      chunk.parks.map((p) => p.pts),
    );

    hooks?.onChunkData?.(chunk, group);

    // Collect shadow-casting building meshes so only chunks near the directional shadow frustum cast shadows.
    const shadowMeshes: THREE.Mesh[] = [];
    if (quality.shadows && quality.tier !== 'low') {
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.castShadow) {
          shadowMeshes.push(obj);
        }
      });
    }
    const nearShadow = isWithinShadowRadius(chunk.cx, chunk.cz, lastPlayerCx, lastPlayerCz);
    for (const sm of shadowMeshes) {
      sm.castShadow = nearShadow;
    }

    group.visible = isWithinRadius(chunk.cx, chunk.cz, lastPlayerCx, lastPlayerCz, quality.chunkRadius);
    rootGroup.add(group);
    mounted.set(key, { key, cx: chunk.cx, cz: chunk.cz, group, ownedMeshes, shadowMeshes });

    priorityRemaining.delete(key);
    finishedKeys.add(key);
    checkReady();
  }

  function setupWorkers(): void {
    for (let i = 0; i < workerCount; i++) {
      const worker = new Worker(new URL('./chunk.worker.ts', import.meta.url), { type: 'module' });
      workerBusy.push(false);
      workerKeys.push(null);
      worker.addEventListener('message', (ev: MessageEvent<ChunkBuildResult | ChunkBuildError>) => {
        workerBusy[i] = false;
        const assignedKey = workerKeys[i];
        workerKeys[i] = null;
        const data = ev.data;
        if (!data) {
          if (assignedKey !== null) {
            inFlight.delete(assignedKey);
            priorityRemaining.delete(assignedKey);
            finishedKeys.add(assignedKey);
            checkReady();
          }
          pumpWorkers();
          return;
        }
        inFlight.delete(data.key);
        if (data.type === 'built') {
          mountChunk(data);
        } else {
          console.error(`Chunk worker failed for ${data.key}: ${data.error}`);
          priorityRemaining.delete(data.key);
          finishedKeys.add(data.key);
          checkReady();
        }
        pumpWorkers();
      });
      worker.addEventListener('error', (ev) => {
        workerBusy[i] = false;
        const failedKey = workerKeys[i];
        workerKeys[i] = null;
        if (failedKey !== null) {
          inFlight.delete(failedKey);
          priorityRemaining.delete(failedKey);
          finishedKeys.add(failedKey);
          checkReady();
        }
        console.error('Chunk worker error:', ev.message);
        pumpWorkers();
      });
      workers.push(worker);
    }
  }

  function enqueueRecord(key: string, gzBytes: Uint8Array): void {
    if (disposed) return;
    const [cx, cz] = parseChunkKey(key);
    const buildRadius = quality.chunkRadius + 1;
    // On low quality mobile tier, defer distant chunks until the player approaches.
    if (quality.tier === 'low' && !isWithinRadius(cx, cz, lastPlayerCx, lastPlayerCz, buildRadius)) {
      deferredPayloads.set(key, gzBytes);
      return;
    }
    queue.push({ key, gzBytes });
    pumpWorkers();
  }

  async function startStreaming(): Promise<void> {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to fetch chunk archive ${url}: HTTP ${res.status}`);
    }

    const bodyStream = res.body ?? new ReadableStream<Uint8Array>({
      async start(controller) {
        const bytes = new Uint8Array(await res.arrayBuffer());
        controller.enqueue(bytes);
        controller.close();
      },
    });

    const priorityRadius = Math.min(2, quality.chunkRadius);

    await readChunks(
      bodyStream,
      (index) => {
        totalChunks = index.length;
        indexReceived = true;
        allKnownKeys = index.map(([k]) => k);
        for (const [key] of index) {
          const [cx, cz] = parseChunkKey(key);
          if (isWithinRadius(cx, cz, 0, 0, priorityRadius)) {
            priorityRemaining.add(key);
          }
        }
        checkReady();
      },
      (key, gzBytes) => {
        enqueueRecord(key, gzBytes);
      },
    );
  }

  setupWorkers();
  startStreaming().catch((err) => {
    if (!readySettled && !disposed) {
      readySettled = true;
      rejectReady(err);
    }
    console.error('World stream failed:', err);
  });

  function update(playerX: number, playerZ: number): void {
    if (disposed) return;
    const pcx = Math.floor(playerX / CHUNK_SIZE);
    const pcz = Math.floor(playerZ / CHUNK_SIZE);
    lastPlayerCx = pcx;
    lastPlayerCz = pcz;

    // Wake deferred chunks on low tier as the rider enters build radius.
    if (deferredPayloads.size > 0) {
      const buildRadius = quality.chunkRadius + 1;
      for (const [key, gzBytes] of deferredPayloads) {
        const [cx, cz] = parseChunkKey(key);
        if (isWithinRadius(cx, cz, pcx, pcz, buildRadius) && !mounted.has(key) && !inFlight.has(key)) {
          deferredPayloads.delete(key);
          queue.push({ key, gzBytes });
        }
      }
      pumpWorkers();
    }

    for (const entry of mounted.values()) {
      const visible = isWithinRadius(entry.cx, entry.cz, pcx, pcz, quality.chunkRadius);
      entry.group.visible = visible;
      if (entry.shadowMeshes.length > 0) {
        const nearShadow = visible && isWithinShadowRadius(entry.cx, entry.cz, pcx, pcz);
        for (const sm of entry.shadowMeshes) {
          sm.castShadow = nearShadow;
        }
      }
    }
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const worker of workers) {
      worker.terminate();
    }
    workers.length = 0;
    queue.length = 0;
    deferredPayloads.clear();

    for (const [key, entry] of mounted) {
      hooks?.onChunkRemove?.(key);
      world.unregisterChunkColliders?.(key);
      for (const mesh of entry.ownedMeshes) {
        mesh.geometry.dispose();
      }
      rootGroup.remove(entry.group);
    }
    mounted.clear();
    scene.remove(rootGroup);

    if (ownsMaterials) {
      materials.roadMat.dispose();
      materials.baseMat.dispose();
      materials.waterMat.dispose();
    }
  }

  return {
    ready,
    get totalChunks() {
      return totalChunks;
    },
    get loadedCount() {
      return mounted.size;
    },
    get visibleCount() {
      let count = 0;
      for (const entry of mounted.values()) {
        if (entry.group.visible) count++;
      }
      return count;
    },
    update,
    waitForRing,
    dispose,
  };
}

// Mounts scans, district procedural buildings, tropical flora, KL Monorail, and all hero landmarks.
export async function attachFullWorld(
  scene: THREE.Scene,
  world: WorldApi,
  city: CityData,
  quality: QualityConfig,
  sharedMaterials?: ChunkMaterials,
  url = '/world/blocks.bin',
): Promise<FullWorldHandle> {
  const scans = await loadScans(quality);
  if (sharedMaterials) {
    applyGroundScans(sharedMaterials, scans);
  }
  const bldMats = createBuildingMaterials(scans, quality.tier === 'low' ? 2 : 8);
  const flora = createFlora(scene, quality, scans, city.landmarks, world);
  const props = createProps(scene, world, scans, quality);
  const monorailPts: Vec3[] = city.monorail.map(([x, y, z]) => ({ x, y, z }));
  // Keep signalized road junctions clear of monorail support piers.
  const clearZones = city.nodes
    .filter((n) => n.signal)
    .map((n) => ({ x: n.x, z: n.z, r: 18 }));
  const monorail = createMonorail(scene, monorailPts, quality, scans, clearZones);
  const landmarks = createLandmarks(scene, city, quality, scans);

  // Track only per-chunk building geometries so chunk removal never disposes shared assets.
  const chunkGeos = new Map<string, { group: THREE.Group; geos: THREE.BufferGeometry[] }>();

  const stream = createStream(
    scene,
    world,
    quality,
    {
      replaceBuildings: true,
      filterColliderBuildings(buildings) {
        return filterChunkColliderBuildings(buildings, city.landmarks);
      },
      onChunkData(chunk, group) {
        const bldGroup = buildDistrictBuildings(chunk, scans, quality, city.landmarks, bldMats);
        const geos: THREE.BufferGeometry[] = [];
        bldGroup.traverse((obj) => {
          if (obj instanceof THREE.Mesh && obj.geometry instanceof THREE.BufferGeometry) {
            geos.push(obj.geometry);
          }
        });
        group.add(bldGroup);
        chunkGeos.set(chunk.key, { group: bldGroup, geos });
        flora.addChunk(chunk);
      },
      onChunkRemove(key) {
        const entry = chunkGeos.get(key);
        if (entry) {
          for (const g of entry.geos) g.dispose();
          entry.group.parent?.remove(entry.group);
          chunkGeos.delete(key);
        }
        flora.removeChunk(key);
      },
    },
    url,
    sharedMaterials,
  );

  let simClock = 0;

  return {
    stream,
    scans,
    flora,
    props,
    monorail,
    landmarks,
    update(playerX: number, playerZ: number, dt: number, time?: number) {
      simClock += dt;
      const clock = time ?? simClock;
      stream.update(playerX, playerZ);
      bldMats.update();
      flora.update(dt, playerX, playerZ);
      props.update(dt, clock);
      monorail.update(dt);
      landmarks.update(dt, playerX, playerZ);
    },
    dispose() {
      stream.dispose();
      flora.dispose();
      props.dispose();
      monorail.dispose();
      landmarks.dispose();
      bldMats.dispose();
      scans.dispose();
    },
  };
}
