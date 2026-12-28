# Rempit KL Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Rempit KL, a fast-loading browser 3D Kuala Lumpur motorbike exploration and arcade street game covering a 3.7 x 3.5 km KL core centered on Bukit Bintang for both desktop and mobile browsers.

**Architecture:** Clean TypeScript, Vite, and Three.js (`WebGLRenderer`) static web app with zero React overhead on the 3D render loop and no WASM physics engine. An offline Python OpenStreetMap pipeline compiles real KL streets, lanes, flyovers, rivers, parks, and classified buildings into two gzipped binary files (`city.bin` and `blocks.bin`) streamed closest-first via Web Workers, paired with handcrafted procedural KL landmarks, custom kapcai physics, instanced traffic and pedestrians, WebAudio synthesis, and Playwright screenshot plus robot verification.

**Tech Stack:** TypeScript, Vite, Three.js (`WebGLRenderer`), Vitest, Playwright (headless Chromium), Python 3 (`uv`, `numpy`, `shapely`, `requests`), WebAudio API, `DecompressionStream('gzip')`.

**Spec:** `docs/superpowers/specs/2026-12-27-kl-rempit-simulator-design.md`

## Global Constraints

- Coordinate system: 1 unit = 1 metre; `+x` east, `+z` south, `+y` up; models face `+z`; origin on ground at center; left-hand traffic.
- World origin `(0, 0)` = Bukit Bintang crossing (`lat 3.1466, lon 101.7113`); playable bounds offset northwest (`lon 101.6890..101.7225`, `lat 3.1360..3.1675`, ~3.7 x 3.5 km, 300 m chunks).
- Vertical world model: flat `y = 0` street plane, recessed Klang/Gombak rivers, sculpted Bukit Nanas hill under Menara KL, playable elevated AKLEH and arterial flyovers, overhead Monorail guideway, underground tunnels stripped in v1.
- Desktop (`q = 'high'`) budget: <= 450 draw calls, <= 2.5M triangles, 60 fps target, `PCFShadowMap` shadows, subtle emissive glow.
- Mobile (`q = 'low'`) budget: <= 180 draw calls, <= 600k triangles, 30+ fps target, no heavy post-processing passes.
- Asset policy: procedural TypeScript geometry, WebAudio synthesis, at most 15 CC0 scanned WebP surface textures (<= 1024 px), total static payload under 20 MB, no external `.glb` packs, no paid map APIs, no backend server.
- Naming & tone policy: real public street, district, and civic landmark names plus plain "POLIS" text (no official PDRM crests or corporate logos); private retail chains, malls, delivery apps, and transit signage use stylized lookalikes or local parodies; warm Malaysian humour, zero gore/blood, no jokes mocking race or religion.
- Localization: English default UI with live EN / BM (Bahasa Malaysia) toggle; Manglish and Malay street subtitles with toggleable English translation glosses.
- Git policy: do not run `git commit` or `git push` unless explicitly requested by the user.

## Review Focus

1. **Malformed OSM tags** (missing `lanes`, string `maxspeed` like `"50 km/h"` or `"60;80"`, missing `height`/`building:levels`): `tools/world/build.py` must parse or default cleanly without emitting `NaN`, zero-width roads, or invalid polygons (pinned in Task 2).
2. **High-speed kapcai tunneling (140 km/h Superman):** Sub-stepped movement and circle push-out in `src/game/bike.ts` must never pass through buildings or escape the world boundary (pinned in Task 5).
3. **Dismount and bike recall on busy streets or flyovers:** `src/game/foot.ts` must always place the player on valid ground and relocate recalled bikes onto the nearest drivable road edge clear of buildings (pinned in Task 7).
4. **Pre-gesture WebAudio lock and `q=low` mobile budget:** `src/audio/` must safely no-op before first user interaction (`AudioContext` suspended), and `q=low` must stay within 180 draw calls and zero console errors on mobile viewports (pinned in Task 8 and Task 9).
5. **Bilingual EN/BM parity and corrupted `localStorage`:** Every UI key must resolve in both `en` and `bm`, every dialogue entry must have both local text and English gloss, and malformed `localStorage` JSON must reset cleanly without throwing (pinned in Task 7 and Task 8).

---

## File Structure Overview

- `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `gallery.html`
- `tools/world/`: `config.py`, `fetch_osm.py`, `build.py`
- `tools/`: `scans.py`, `shot.mjs`, `robot.mjs`
- `src/core/`: `shared.ts`, `events.ts`, `types.ts`, `input.ts`
- `src/world/`: `load.ts`, `world.ts`, `chunk.worker.ts`, `stream.ts`, `ground.ts`, `sky.ts`, `scans.ts`, `buildings.ts`, `flora.ts`, `monorail.ts`, `landmarks/{index,petronas,kl_tower,merdeka118,trx,bukit_bintang,heritage}.ts`
- `src/actors/`: `kapcai.ts`, `handlebars.ts`, `fleet.ts`, `peds.ts`
- `src/game/`: `bike.ts`, `camera.ts`, `traffic.ts`, `peds.ts`, `law.ts`, `foot.ts`, `jobs.ts`, `save.ts`, `lines.ts`
- `src/audio/`: `audio.ts`, `engine.ts`, `sfx.ts`, `radio.ts`
- `src/ui/`: `i18n.ts`, `hud.ts`, `touch.ts`, `menus.ts`, `style.css`
- `src/dev/`: `gallery.ts`, `demos/{hello,world,bukit_bintang,skyline,kapcai,traffic}.ts`
- `src/main.ts`
- `tests/`: `core.test.ts`, `world.test.ts`, `bike.test.ts`, `systems.test.ts`, `foot_jobs.test.ts`, `audio_i18n.test.ts`, `test_world_builder.py`

---

### Task 1: Project Scaffold, Core Contracts, and Visual Test Harness

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `gallery.html`
- Create: `src/core/shared.ts`, `src/core/events.ts`, `src/core/types.ts`, `src/core/input.ts`
- Create: `src/dev/gallery.ts`, `src/dev/demos/hello.ts`, `tools/shot.mjs`
- Test: `tests/core.test.ts`

**Interfaces:**
- Produces in `src/core/shared.ts`:
  - `ORIGIN = { lat: 3.1466, lon: 101.7113 }`, `BOUNDS_GEO = { minLon: 101.6890, maxLon: 101.7225, minLat: 3.1360, maxLat: 3.1675 }`, `CHUNK_SIZE = 300`
  - `toX(lon: number): number`, `toZ(lat: number): number`, `toLat(z: number): number`, `toLon(x: number): number`
  - `clamp(v: number, lo: number, hi: number): number`, `damp(a: number, b: number, lambda: number, dt: number): number`, `wrapAngle(a: number): number`
  - `G: { uTime: { value: number }; uWet: { value: number }; uRain: { value: number }; uNight: { value: number }; uWind: { value: number }; uSunDir: { value: THREE.Vector3 } }`
- Produces in `src/core/events.ts`:
  - `EventMap`, `EventBus` (`on`, `off`, `emit`, `clear`)
- Produces in `src/core/types.ts`:
  - `QualityTier = 'low' | 'high'`, `QualityConfig`, `CameraMode = 'chase' | 'firstperson' | 'photo'`, `GameMode = 'title' | 'ride' | 'foot' | 'bengkel' | 'map' | 'album'`
  - `DistrictId = 'bukit_bintang' | 'jalan_alor' | 'klcc' | 'trx' | 'kampung_baru' | 'heritage' | 'city'`
  - `RoadEdge`, `RoadNode`, `WorldApi`, `BikeState`, `HudState`, `SaveState`, `Game`
- Produces in `src/core/input.ts`:
  - `InputState`, `createInput(target?: Window): InputController`
- Produces in `src/dev/gallery.ts`:
  - `Stage` interface and `registerDemo(name: string, fn: (stage: Stage) => void | Promise<void>)`

- [ ] **Step 1: Initialize project config and dependencies**

Create `package.json` (`three`, `@types/three`, `vite`, `typescript`, `vitest`, `playwright-core`), `tsconfig.json` (strict TS, ES2022, bundler resolution), `vite.config.ts` (multi-entry for `index.html` and `gallery.html`, port `5180`), `index.html`, and `gallery.html`. Run `npm install`.

- [ ] **Step 2: Write failing unit tests for core utilities, `EventBus`, and `InputController`**

Create `tests/core.test.ts` asserting:
- `toX(ORIGIN.lon) === 0` and `toZ(ORIGIN.lat) === 0`, `+x` increases east (`toX(101.72) > 0`), `+z` increases south (`toZ(3.14) > 0`), round-trip `toLon(toX(lon))` within `1e-5`.
- `EventBus.emit` invokes subscribers in order, `off` unsubscribes cleanly.
- `createInput` maps `KeyW`/`ArrowUp` to `throttle = 1`, `ShiftLeft` to `wheelie = true`, `Space` to `superman = true`, and supports touch state overrides via `setTouch(partial)`.

- [ ] **Step 3: Run tests to verify they fail**

Run: `npx vitest run tests/core.test.ts`
Expected: FAIL because `src/core/*` files do not exist yet.

- [ ] **Step 4: Implement `src/core/shared.ts`, `src/core/events.ts`, `src/core/types.ts`, and `src/core/input.ts`**

Implement the exact exported signatures above, using equirectangular projection around `ORIGIN` (`cos(3.1466 deg) * 111320` for X, `-110574` for Z) and typed `EventMap` covering `bike:bump`, `bike:nearmiss`, `bike:stunt`, `law:flash`, `law:heat`, `law:busted`, `ped:scold`, `say`, `job:start`, `job:done`, `photo:snap`, `mode:change`, and `ui:lang`.

- [ ] **Step 5: Verify core tests and typecheck pass**

Run: `npx vitest run tests/core.test.ts && npm run typecheck`
Expected: PASS, 0 TypeScript errors.

- [ ] **Step 6: Implement `src/dev/gallery.ts`, `src/dev/demos/hello.ts`, and `tools/shot.mjs`**

`gallery.html?d=<name>&q=high|low&hour=18.75&rain=0` boots a Three.js `WebGLRenderer` canvas, renders the named demo, exposes `window.__gallery` (`setCam`, `stats()` returning `{ drawCalls, triangles }`), and prints console errors. `tools/shot.mjs <path> <out.png> [--cam x,y,z>tx,ty,tz@fov] [--mobile]` launches headless Chromium via `playwright-core`, waits for ready, captures the PNG, logs draw calls/triangles, and fails non-zero on any page/console error.

- [ ] **Step 7: Verify visual gallery screenshot harness**

Start Vite dev server on port 5180, run `node tools/shot.mjs '/gallery.html?d=hello' /tmp/rempit-hello.png`, confirm exit code 0 and valid PNG output, then stop dev server.

---

### Task 2: Offline OpenStreetMap-to-KL Binary World Builder

**Files:**
- Create: `tools/world/config.py`, `tools/world/fetch_osm.py`, `tools/world/build.py`
- Create: `tests/test_world_builder.py`
- Output: `public/world/city.bin`, `public/world/blocks.bin`

**Interfaces:**
- Produces `public/world/city.bin` (gzipped JSON):
  - `{ origin, bounds, nodes, edges, signals, monorail, cameras, landmarks, hubs, routes }`
  - `nodes`: `Array<{ id, x, z, y, junction: boolean, signal?: boolean }>`
  - `edges`: `Array<{ id, a, b, pts: [number, number, number][], lanesF, lanesB, width, speed, oneway, cls, name, elevated: boolean }>`
- Produces `public/world/blocks.bin` (`KLW1` binary container):
  - Header: ASCII `'KLW1'` (`0x31574c4b` u32 LE) + `indexByteLen` (u32 LE) + UTF-8 JSON index `Array<[chunkKey: string, byteLen: number]>` sorted by distance to `(0, 0)` + concatenated gzipped JSON chunk blobs.
  - Each chunk (`300 x 300 m`): `{ key, cx, cz, roads, sidewalks, buildings, parks, water, props }` where each building carries `{ pts: [number, number][], h: number, district: DistrictId, style: string, name?: string }`.

- [ ] **Step 1: Set up Python world-builder environment and write failing tests**

Create a `uv` venv in `.venv-world` with `numpy`, `shapely`, `requests`, `pytest`. Create `tests/test_world_builder.py` covering:
- Projection & bounding box check: Bukit Bintang (`3.1466, 101.7113`), Petronas Towers (`3.1579, 101.7116`), KL Tower (`3.1528, 101.7038`), Dataran Merdeka (`3.1488, 101.6937`), Kampung Baru (`3.1620, 101.7060`), TRX (`3.1422, 101.7189`), and Merdeka 118 (`3.1413, 101.7007`) all project inside `BOUNDS_GEO`.
- **Review Focus #1 (Malformed OSM tags):** Feeding synthetic OSM elements with missing `lanes`, `maxspeed="60;80"`, `maxspeed="50 mph"`, `height="approx 12m"`, and `tunnel="yes"` produces valid finite widths, speeds in `30..90`, heights `>= 4`, zero `NaN` values, and skips tunnel ways.
- `KLW1` container packing and unpacking verifies chunk sorting (chunk `0_0` nearest Bukit Bintang appears first) and gzip round-trip.

- [ ] **Step 2: Run Python tests to verify they fail**

Run: `.venv-world/bin/pytest tests/test_world_builder.py -v`
Expected: FAIL because `tools/world/*` modules do not exist yet.

- [ ] **Step 3: Implement `tools/world/config.py`, `tools/world/fetch_osm.py`, and `tools/world/build.py`**

- `config.py`: exact `ORIGIN`, `BOUNDS_GEO`, district polygons (`bukit_bintang`, `jalan_alor`, `klcc`, `trx`, `kampung_baru`, `heritage`), landmark anchor coordinates, and curated AES camera and route waypoints.
- `fetch_osm.py`: fetches roads, monorail guideway, buildings, water, and parks for `BOUNDS_GEO` from Overpass API (with mirror fallback and local cache under `.cache/osm/kl_raw.json`).
- `build.py`: parses cached OSM JSON, filters out `tunnel=yes` and indoor ways, computes left-hand lane counts and widths, resolves elevated flyover/AKLEH node heights via Dijkstra ramp decay (clamped at level intersections), extracts the KL Monorail spline, trims buildings back 1.5 m from main roads to leave clean sidewalks, classifies building districts/heights, assigns default speeds (`50..80`), and packs `public/world/city.bin` and `public/world/blocks.bin`.

- [ ] **Step 4: Run tests and compile real KL OSM world data**

Run: `.venv-world/bin/pytest tests/test_world_builder.py -v && .venv-world/bin/python tools/world/fetch_osm.py && .venv-world/bin/python tools/world/build.py`
Expected: All tests PASS; `public/world/city.bin` and `public/world/blocks.bin` generated, combined size `< 12 MB`, with `> 1000` road edges and `> 2000` buildings.

---

### Task 3: World Loader, Chunk Streaming Worker, Roads/Water/Terrain, and Sky/Weather

**Files:**
- Create: `src/world/load.ts`, `src/world/world.ts`, `src/world/chunk.worker.ts`, `src/world/stream.ts`, `src/world/ground.ts`, `src/world/sky.ts`
- Create: `src/dev/demos/world.ts`
- Test: `tests/world.test.ts`

**Interfaces:**
- Consumes: `src/core/shared.ts`, `src/core/types.ts`, `public/world/{city,blocks}.bin`
- Produces:
  - `loadCity(url?: string): Promise<CityData>` and `readChunks(stream, onIndex, onRecord)` in `src/world/load.ts`
  - `createWorld(city: CityData): WorldApi` in `src/world/world.ts`:
    - `groundY(x: number, z: number, curY?: number): number`
    - `surface(x: number, z: number, y?: number): 'road' | 'sidewalk' | 'grass' | 'water'`
    - `pushOut(x: number, z: number, y: number, r: number, out: PushHit): boolean`
    - `nearestEdge(x: number, z: number, maxDist?: number, y?: number): EdgeMatch | null`
    - `lanePoint(edge: RoadEdge, s: number, lane: number, dir: 1 | -1, out: Vec3): void`
    - `signalState(nodeId: number, heading: number, time: number): 'green' | 'amber' | 'red'`
    - `registerChunkColliders(key: string, buildings: BuildingFootprint[], water: Poly2D[]): void`
  - `createStream(scene, world, quality): WorldStream` in `src/world/stream.ts`
  - `createSky(scene, renderer, quality): SkySystem` (`setHour(h)`, `setRain(r)`, `update(dt, playerPos)`) in `src/world/sky.ts`

- [ ] **Step 1: Write failing unit tests for `load.ts` and `world.ts`**

Create `tests/world.test.ts` asserting:
- `readChunks` parses a synthetic `KLW1` stream and yields records in order.
- `world.groundY` returns `0` on flat streets, returns elevated deck height when on an elevated flyover edge (`curY` near deck), and returns `-1.2` in river polygons.
- `world.pushOut` pushes a circle overlapping a registered building footprint cleanly outside with unit normal `(nx, nz)` and clamps inside `bounds`.
- `world.signalState` cycles cleanly between `'green'`, `'amber'`, and `'red'` with orthogonal phases never green simultaneously.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/world.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement `load.ts`, `world.ts`, `chunk.worker.ts`, `stream.ts`, `ground.ts`, and `sky.ts`**

- `chunk.worker.ts` decompresses chunk payloads off the main thread and builds transferable `Float32Array`/`Uint32Array` geometry buffers for roads, sidewalks, water, and building shells with baked vertex-color contact AO.
- `ground.ts` renders road asphalt with left-hand Malaysian road markings (white dashed lanes, yellow junction boxes, Bukit Bintang scramble crosswalk stripes), kerbs, recessed animated Klang/Gombak rivers, sculpted Bukit Nanas hill mesh, and elevated AKLEH concrete viaduct decks with guardrails.
- `sky.ts` defaults to `18.75` (6:45 PM golden dusk), updates global `G` uniforms (`uNight`, `uWet`, `uRain`, `uSunDir`), renders sky dome + tropical cumulus + `PCFShadowMap` sun/moon light + monsoon rain particle sheet.

- [ ] **Step 4: Run unit tests, typecheck, and visual gallery check**

Create `src/dev/demos/world.ts` loading real `city.bin` + nearby Bukit Bintang chunks.
Run: `npx vitest run tests/world.test.ts && npm run typecheck`
Capture Playwright screenshots of `/gallery.html?d=world&hour=18.75` and `/gallery.html?d=world&hour=21&rain=1` via `tools/shot.mjs` and inspect them visually.

---

### Task 4: Procedural KL Buildings, Scanned Surfaces, Tropical Flora, Monorail, and Hero Landmarks

**Files:**
- Create: `tools/scans.py`, `src/world/scans.ts`, `src/world/buildings.ts`, `src/world/flora.ts`, `src/world/monorail.ts`
- Create: `src/world/landmarks/index.ts`, `src/world/landmarks/petronas.ts`, `src/world/landmarks/kl_tower.ts`, `src/world/landmarks/merdeka118.ts`, `src/world/landmarks/trx.ts`, `src/world/landmarks/bukit_bintang.ts`, `src/world/landmarks/heritage.ts`
- Modify: `src/world/stream.ts` (wire building meshes, flora, monorail, and landmarks)
- Create: `src/dev/demos/bukit_bintang.ts`, `src/dev/demos/skyline.ts`

**Interfaces:**
- Consumes: `src/core/shared.ts`, `src/core/types.ts`, `src/world/world.ts`, `src/world/stream.ts`
- Produces:
  - `loadScans(quality: QualityConfig): Promise<ScanTextures>` in `src/world/scans.ts` (<= 15 WebP textures <= 1024 px with crisp procedural fallback)
  - `buildDistrictBuildings(chunk, scans, quality): THREE.Group` in `src/world/buildings.ts`
  - `createFlora(quality): FloraSystem` (`addChunk`, `removeChunk`) in `src/world/flora.ts`
  - `createMonorail(scene, trackPts, quality): { update(dt: number): void }` in `src/world/monorail.ts`
  - `createLandmarks(scene, city, quality): { update(dt: number): void; anchors: LandmarkAnchor[] }` in `src/world/landmarks/index.ts`

- [ ] **Step 1: Prepare CC0 surface textures (`tools/scans.py` + `src/world/scans.ts`)**

Generate or fetch <= 12 compact CC0 WebP PBR textures (asphalt, wet asphalt roughness, pavement tile, concrete, plaster, roof terracotta, foliage) in `public/scan/` (<= 1024 px, total < 3 MB) with deterministic procedural canvas fallbacks so offline runs never break.

- [ ] **Step 2: Implement district buildings (`src/world/buildings.ts`), flora (`src/world/flora.ts`), and KL Monorail (`src/world/monorail.ts`)**

- `buildings.ts`: district-specific procedural facades with baked vertex AO and shared `G` shader uniforms:
  - `bukit_bintang`: illuminated mall curtain walls, glowing animated canvas LED billboards, shopfront awnings.
  - `jalan_alor`: dense glowing parody signboards, warm overhead string lights, red plastic curb tables, wok steam sprites.
  - `heritage`: KL five-foot-way shophouses with pastel shutters and terracotta pitched roofs.
  - `kampung_baru`: timber walls, stilts/porches, corrugated zinc roofs.
  - `klcc` / `trx` / `city`: lit high-rise office windows (night glow driven by `G.uNight`).
- `flora.ts`: instanced tropical rain trees and street palms along boulevards and KLCC Park.
- `monorail.ts`: elevated twin concrete beam viaduct and support columns following the OSM monorail spline, plus animated two-car monorail trains gliding smoothly above Bukit Bintang.

- [ ] **Step 3: Implement handcrafted KL hero landmarks (`src/world/landmarks/`)**

- `bukit_bintang.ts`: stylized Pavilion-inspired stepped entrance and crystal fountain plaza, bright-green Cube 10 corner, Bukit Bintang junction landmark billboards, and Jalan Alor gateway arch.
- `petronas.ts`: twin 8-pointed star towers (452 m scale), double-deck skybridge, stainless facade bands, pinnacles, Suria-style podium, and KLCC Park lake.
- `kl_tower.ts`: Menara KL tapered shaft, observation pod, spire, and glowing night crown atop the sculpted Bukit Nanas hill.
- `merdeka118.ts`: faceted diamond glass skyscraper and tall spire.
- `trx.ts`: Exchange 106 tapered shaft and illuminated night crown.
- `heritage.ts`: Dataran Merdeka Sultan Abdul Samad Moorish clock tower facade + green padang, Petaling Street red gateway arch, and Saloma Link curved glowing pedestrian bridge arches.

- [ ] **Step 4: Visual inspection and budget verification via Playwright gallery**

Create `src/dev/demos/bukit_bintang.ts` and `src/dev/demos/skyline.ts`. Run `npm run typecheck`, then capture and visually inspect Playwright screenshots from:
- Bukit Bintang crossing (street level 10 m, close 2 m, dusk & night, `q=high` and `q=low`)
- Jalan Alor night strip
- KLCC / Petronas Twin Towers + Kampung Baru / Saloma Link skyline view
Verify draw calls `<= 450` (`high`) / `<= 180` (`low`), triangles `<= 2.5M` / `<= 600k`, and zero console/shader warnings. Fix any visual defects before moving on.

---

### Task 5: Procedural Kapcai Bike, Rider, First-Person Handlebars, Bike Physics, and Cameras

**Files:**
- Create: `src/actors/kapcai.ts`, `src/actors/handlebars.ts`, `src/game/bike.ts`, `src/game/camera.ts`
- Create: `src/dev/demos/kapcai.ts`
- Test: `tests/bike.test.ts`

**Interfaces:**
- Consumes: `src/core/shared.ts`, `src/core/events.ts`, `src/core/types.ts`, `src/world/world.ts`
- Produces:
  - `KapcaiStyle = { paint: number; rim: number; sticker: 'none' | 'racing' | 'stripe' | 'flame'; exhaust: 'stock' | 'open' | 'racing' }`
  - `createKapcaiModel(quality: QualityConfig): KapcaiModel` (`group`, `setStyle`, `setPose({ steer, lean, wheelie, superman, wheelSpin, throttle, brake, indicator, blink, head })`, `dispose`)
  - `createHandlebars(quality: QualityConfig): HandlebarRig` (`group`, `update(state)`)
  - `createBike(g: Game): BikeController` (`state: BikeState`, `update(dt)`, `place(x, z, heading, y?)`, `setStyle(style)`, `toWorld`, `toLocal`)
  - `createCamera(g: Game): CameraController` (`camera`, `mode`, `setMode`, `update(dt)`, `shake(amount)`)

- [ ] **Step 1: Write failing unit tests for kapcai physics and edge cases**

Create `tests/bike.test.ts` asserting:
- Accelerating from rest reaches `> 70 km/h` within 5 seconds and shifts smoothly through gears `1..5`, topping out near `~115 km/h` upright (`<= 122 km/h`).
- Holding `superman` above `60 km/h` reduces aerodynamic drag and raises top speed toward `~140 km/h` while reducing max turn rate compared to upright.
- Holding `wheelie` while accelerating raises `state.wheeliePitch > 0.25` and emits `bike:stunt`.
- Narrow `0.78 m` capsule passes cleanly between two traffic obstacles spaced `1.2 m` apart and emits `bike:nearmiss` when passing within `0.6 m` above `40 km/h`.
- **Review Focus #2 (140 km/h tunneling):** Running 600 fixed steps at `140 km/h` directly into a building footprint and into the map boundary never passes through the building or leaves `world.bounds`, and produces zero `NaN` values.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/bike.test.ts`
Expected: FAIL because `src/game/bike.ts` does not exist yet.

- [ ] **Step 3: Implement `src/actors/kapcai.ts`, `src/actors/handlebars.ts`, `src/game/bike.ts`, and `src/game/camera.ts`**

- `kapcai.ts`: procedural Malaysian underbone kapcai (Y15ZR / EX5 silhouette) with alloy/spoked wheels, headlight/tail/indicator emissives, customizable paint/rim/sticker/exhaust, exhaust smoke puffs, plus articulated helmeted rider animating lean, wheelie weight shift, and horizontal Superman pose.
- `handlebars.ts`: first-person handlebar cockpit with side mirrors and procedural canvas digital dash (speed, RPM bar, gear, heat stars).
- `bike.ts`: sub-stepped fixed-step (`dt <= 1/30`, splits steps when `speed * dt > 0.35 m` to eliminate tunneling) kapcai dynamics, wet-road grip scaling from `G.uWet`, forgiving glancing collision wobble, comical heavy crash tumble + 1.4 s auto-remount, and soft auto-braking U-turn near map edges.
- `camera.ts`: third-person spring chase camera (default) with subtle speed FOV widening and turn roll, first-person handlebar mode, and orbit photo mode.

- [ ] **Step 4: Run unit tests, typecheck, and visual inspection**

Run: `npx vitest run tests/bike.test.ts && npm run typecheck`
Create `src/dev/demos/kapcai.ts` showing normal, banking lean, wheelie, Superman, and first-person views; capture and inspect Playwright screenshots via `tools/shot.mjs`.

---

### Task 6: KL Traffic Fleet, Pedestrians, and Polis Trafik / AES Law System

**Files:**
- Create: `src/actors/fleet.ts`, `src/actors/peds.ts`, `src/game/traffic.ts`, `src/game/peds.ts`, `src/game/law.ts`
- Create: `src/dev/demos/traffic.ts`
- Test: `tests/systems.test.ts`

**Interfaces:**
- Consumes: `src/core/types.ts`, `src/core/events.ts`, `src/world/world.ts`, `src/game/bike.ts`
- Produces:
  - `createTraffic(g: Game): TrafficSystem` (`cars: TrafficCar[]`, `update(dt)`, `shove(car, vx, vz)`)
  - `createPeds(g: Game): PedSystem` (`update(dt)`)
  - `createLaw(g: Game): LawSystem` (`heat: 0 | 1 | 2 | 3`, `fines: number`, `roadblockActive: boolean`, `brokeErrandActive: boolean`, `update(dt)`, `payOrErrand()`)

- [ ] **Step 1: Write failing unit tests for traffic, pedestrians, AES cameras, and Polis Trafik**

Create `tests/systems.test.ts` asserting:
- Traffic cars follow left-hand lanes, brake smoothly when approaching a `'red'` signal, and resume on `'green'`.
- Pedestrians near an approaching bike jump clear (never killed/removed), set scold cooldown, and emit `ped:scold` with a non-empty dialogue key.
- Passing an AES camera above `edge.speed + 10` emits `law:flash` with speed and fine amount; repeat violations or stunts near patrol units escalate `heat` `0 -> 1 -> 2 -> 3`.
- At `heat === 3`, `law.ts` spawns a Sekatan Jalan Raya roadblock ahead of the player with an explicit kapcai-width (`>= 1.5 m`) navigable gap; breaking line of sight for 18 seconds reduces heat back to `0`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/systems.test.ts`
Expected: FAIL because modules do not exist yet.

- [ ] **Step 3: Implement `fleet.ts`, `peds.ts`, `traffic.ts`, `game/peds.ts`, and `law.ts`**

- `fleet.ts`: instanced procedural Malaysian vehicles (Myvi-style hatchback, Saga-style sedan, kapcai & TapauNow delivery bikes, city bus, taxi, white van, and plain-"POLIS" patrol bikes and MPVs with animated blue/red lightbars).
- `peds.ts`: instanced casual locals and tourists with walk/cross/jump-clear/scold animations along sidewalks, Bukit Bintang scramble crossing, and Jalan Alor.
- `law.ts`: AES speed cameras with white flash and greyscale saman snapshot trigger, 1 to 3 star pursuit AI, Star 3 roadblock cones + patrol cars with kapcai gap, RM fine deduction, and outdoor roadside broke-errand when wallet < fine.

- [ ] **Step 4: Run unit tests, typecheck, and visual gallery check**

Run: `npx vitest run tests/systems.test.ts && npm run typecheck`
Create `src/dev/demos/traffic.ts` showcasing KL vehicles, Polis Trafik roadblock, and pedestrians; capture and inspect Playwright screenshot via `tools/shot.mjs`.

---

### Task 7: On-Foot Exploration, Mamak Stalls, Side Jobs, Photo Hunt, and Save State

**Files:**
- Create: `src/game/foot.ts`, `src/game/jobs.ts`, `src/game/save.ts`
- Test: `tests/foot_jobs.test.ts`

**Interfaces:**
- Consumes: `src/core/types.ts`, `src/core/events.ts`, `src/world/world.ts`, `src/game/bike.ts`, `src/game/camera.ts`
- Produces:
  - `createFoot(g: Game): FootSystem` (`active: boolean`, `dismount()`, `mount()`, `recallBike()`, `interact()`, `update(dt)`)
  - `createJobs(g: Game): JobsSystem` (`activeJob`, `startSprint()`, `startTapau()`, `snapPhoto()`, `update(dt)`)
  - `loadSave(): SaveState`, `persistSave(s: SaveState): void`, `DEFAULT_SAVE: SaveState` in `src/game/save.ts`

- [ ] **Step 1: Write failing unit tests for dismount/recall, jobs, photo hunt, and save state**

Create `tests/foot_jobs.test.ts` asserting:
- **Review Focus #3 (Dismount & recall safety):** Dismounting while stopped places the player outside the bike capsule clear of buildings; walking 120 m away and calling `recallBike()` places the kapcai onto the nearest valid road edge clear of buildings (`pushOut === false`).
- Interacting near a mamak / Jalan Alor stall grants a temporary boost (`boostTimer > 0`) and emits `say`.
- `startSprint()` spawns rival kapcai NPCs along the Bukit Bintang -> Jalan Ampang -> KLCC -> AKLEH loop and pays RM on finish; `startTapau()` awards RM when reaching the target drop within the timer.
- `snapPhoto()` scores 1 to 3 stars when framing a KL Photo Hunt landmark anchor and stores the entry in `SaveState.album` (capped at 18 photos).
- **Review Focus #5 (Corrupted `localStorage`):** `loadSave()` with invalid JSON or missing nested fields returns a valid `DEFAULT_SAVE` without throwing.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/foot_jobs.test.ts`
Expected: FAIL because modules do not exist yet.

- [ ] **Step 3: Implement `src/game/save.ts`, `src/game/foot.ts`, and `src/game/jobs.ts`**

Implement street-level dismount anywhere with bike recall, outdoor mamak/Jalan Alor stall interactions (teh tarik / roti canai / char kuey teow), Night Street Sprint with 4 rival kapcai AI riders, Tapau Express timed nasi lemak deliveries, and 10-landmark KL Photo Hunt scoring.

- [ ] **Step 4: Run unit tests and typecheck**

Run: `npx vitest run tests/foot_jobs.test.ts && npm run typecheck`
Expected: PASS.

---

### Task 8: Procedural WebAudio Sound Engine and Localized EN/BM Dialogue

**Files:**
- Create: `src/audio/audio.ts`, `src/audio/engine.ts`, `src/audio/sfx.ts`, `src/audio/radio.ts`
- Create: `src/ui/i18n.ts`, `src/game/lines.ts`
- Test: `tests/audio_i18n.test.ts`

**Interfaces:**
- Consumes: `src/core/events.ts`, `src/core/types.ts`
- Produces:
  - `createAudio(events: EventBus): AudioSystem` (`unlock()`, `update(dt, state)`, `play(sfx)`, `nextRadio()`, `setMuted(m)`, `stationName`, `dispose()`)
  - `Lang = 'en' | 'bm'`, `t(key: I18nKey, lang: Lang): string`, `I18N_KEYS` in `src/ui/i18n.ts`
  - `DialogueLine = { id: string; speaker: string; text: string; en: string }`, `pickLine(category: LineCategory): DialogueLine` in `src/game/lines.ts`

- [ ] **Step 1: Write failing unit tests for audio safety and bilingual parity**

Create `tests/audio_i18n.test.ts` asserting:
- **Review Focus #4 (Pre-gesture WebAudio lock):** Calling `audio.update(...)`, `audio.play('horn')`, and `audio.nextRadio()` before `audio.unlock()` (or when `AudioContext` is absent in headless/Node environments) never throws.
- **Review Focus #5 (Bilingual EN/BM & subtitle gloss parity):** Every key in `I18N_KEYS` returns non-empty distinct strings for `'en'` and `'bm'` (never returns raw key names); every entry across all `LineCategory` groups in `lines.ts` has non-empty `text` (Manglish/Malay) and `en` (English translation gloss).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/audio_i18n.test.ts`
Expected: FAIL because modules do not exist yet.

- [ ] **Step 3: Implement `src/audio/*`, `src/ui/i18n.ts`, and `src/game/lines.ts`**

- `engine.ts`: procedural WebAudio kapcai synth (fundamental + harmonics + bandpass exhaust tone, gear-shift momentary cut, exhaust crackle presets for `stock`/`open`/`racing`).
- `sfx.ts`: kapcai horn, lane-split whoosh, AES shutter flash, two-tone police siren, tropical rain pink-noise filter, UI click.
- `radio.ts`: 3 procedural WebAudio synth channels (KL Night Lo-Fi, Retro Rock Kapak Synth, City Pop Cruise).
- `i18n.ts` and `lines.ts`: complete EN/BM UI copy and warm, natural Manglish/Malay lines with clean English translation notes.

- [ ] **Step 4: Run unit tests and typecheck**

Run: `npx vitest run tests/audio_i18n.test.ts && npm run typecheck`
Expected: PASS.

---

### Task 9: HUD, Mobile Touch Controls, Bengkel 3D Turntable, Main Entrypoint, and End-to-End Robot Verification

**Files:**
- Create: `src/ui/style.css`, `src/ui/hud.ts`, `src/ui/touch.ts`, `src/ui/menus.ts`, `src/main.ts`
- Create: `tools/robot.mjs`

**Interfaces:**
- Consumes: All modules from Tasks 1 through 8.
- Produces:
  - Full playable app at `index.html` supporting query flags (`?free`, `?q=low|high`, `?hour=18.75`, `?rain=0|1`, `?lang=en|bm`, `?mute`, `?view=chase|firstperson`).
  - `window.__game` dev/robot hook (`teleport(x, z, h)`, `sim(seconds, stepFn?)`, `stats()` returning `{ drawCalls, triangles, fps, chunkCount, cars, peds }`, `setHour`, `setRain`, `setLang`).

- [ ] **Step 1: Implement `src/ui/style.css`, `src/ui/hud.ts`, `src/ui/touch.ts`, and `src/ui/menus.ts`**

- `hud.ts`: crisp KL street HUD with speedometer, gear, road speed limit sign, heat stars, RM balance, near-miss/wheelie/Superman combo popups, mini-map canvas, AES greyscale saman photo card, subtitles with toggleable English gloss, and quick time/weather/language buttons.
- `touch.ts`: responsive phone controls for both portrait and landscape (left-thumb steer pads, right-thumb Go/Brake + Wheelie + Superman, compact icons for camera, horn, map, dismount/interact, bike recall).
- `menus.ts`: live Bukit Bintang title tour overlay ("Start Riding", "Night Sprint", "Tapau Express", "Bengkel", "Map", "Album", "Settings"), Bengkel garage modal with a live spinning 3D kapcai turntable (paint, rims, stickers, exhaust), interactive pan/zoom KL street map overlay, Photo Album viewer, and Settings panel (EN/BM toggle, English subtitle gloss toggle, quality tier, time, weather, mute).

- [ ] **Step 2: Implement `src/main.ts` and `tools/robot.mjs`**

- `main.ts`: auto-detects desktop (`high`) vs phone (`low`) quality (overridable via `?q=` or Settings), initializes Three.js `WebGLRenderer`, streams `city.bin` + `blocks.bin`, spawns the player at Bukit Bintang crossing at `18:45` dusk facing Lot 10 / Pavilion / KLCC skyline, wires all systems in fixed deterministic step order (`bike`, `foot`, `traffic`, `peds`, `law`, `jobs`, `monorail`, `sky`, `camera`, `audio`, `hud`), and binds `window.__game`.
- `tools/robot.mjs`: launches headless Chromium via Playwright, tests desktop (`1440x900`, `q=high`), mobile portrait (`390x844`, `q=low`), and mobile landscape (`844x390`, `q=low`), runs an automated robot ride from Bukit Bintang to Jalan Alor, KLCC, Kampung Baru, and Dataran Merdeka, triggers wheelie/Superman/AES flash/dismount/Bengkel/EN-BM toggle, asserts zero console/page errors and draw-call/triangle budgets, and saves verification screenshots.

- [ ] **Step 3: Full verification pass**

Run:
1. `npx vitest run` (all TS unit tests pass)
2. `.venv-world/bin/pytest tests/test_world_builder.py -v` (all Python world tests pass)
3. `npm run typecheck && npm run build` (clean production bundle in `dist/`, total payload `< 20 MB`)
4. Start preview server (`npm run preview`) and run `node tools/robot.mjs http://localhost:5181 /tmp/rempit-verify`
5. Visually inspect every generated screenshot (Bukit Bintang dusk, Bukit Bintang night rain, KLCC skyline, first-person handlebars, Bengkel turntable, mobile portrait & landscape HUD) and fix any visual or gameplay glitches until everything looks sharp and passes cleanly.
