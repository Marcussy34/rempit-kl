# Rempit KL Visual Parity & 1:1 Kuala Lumpur Overhaul Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Do NOT run `git commit` or `git push` unless explicitly requested by the user.

**Goal:** Upgrade Rempit KL's OpenStreetMap world compiler, ground/street geometry, warm tropical lighting + selective bloom, 4-style architecture + 3D recessed ground-floor shopfronts, overarching rain trees + dappled shadows, sculpted rider/pedestrians/traffic, and hybrid 1:1 Bukit Bintang / Jalan Alor / KLCC landmarks + walkable mamak stalls to match the visual craft of the `busdriver.sg` launch trailer on desktop and mobile.

**Architecture:** First upgrade the offline Python OSM compiler (`tools/world/`) and shared elevation/crossing/surface foundation (`src/world/{world,chunk.worker,ground,scans}.ts`) so every street, raised sidewalk, zebra crossing, and 1:1 `building:part` footprint sits on an exact unified datum. Next fan out four file-disjoint visual systems in parallel (`sky/post/main/camera`, `buildings/stream`, `flora`, and `actors + game/{bike,peds,foot}`), keeping strictly 2 building wall materials per chunk and tight global instancing so mobile stays `<= 180` draw calls. Finally align hybrid 1:1 hero landmarks, walkable 3D mamak stalls, bus shelters, station totems, and micro-decals, and verify every view visually against the `busdriver.sg` trailer frames.

**Tech Stack:** TypeScript, Three.js (`^0.175.0`, WebGL2 `WebGLRenderer`, `EffectComposer`, `UnrealBloomPass`, `OutputPass`), Vite, Python 3.12 (`shapely`, `numpy`, `cwebp`, `pytest`), Vitest, Playwright.

**Spec:** [docs/superpowers/specs/2026-12-29-visual-parity-overhaul-design.md](../specs/2026-12-29-visual-parity-overhaul-design.md)

## Global Constraints

- **Desktop (`q = 'high'`):** `<= 450` full-frame draw calls (including shadows and post passes), `<= 2.5M` triangles, 60 fps target, `2048x2048` `PCFShadowMap` (`shadowSpan = 120`), `EffectComposer` + `RenderPass` + `UnrealBloomPass` + `OutputPass`.
- **Mobile (`q = 'low'`):** `<= 180` draw calls hard cap (target `<= 168`), `<= 600k` triangles, 30+ fps target, `1024x1024` `PCFShadowMap` (`shadowSpan = 48`), direct `renderer.render()` with zero extra FBO post passes (lightweight instanced additive glow sprites instead).
- **Per-chunk material cap:** Strictly 2 chunk building wall materials (`glassMat` + `plasterMat`) plus `roofMat`, `zincMat`, `neonMat` (zero extra draw calls per chunk). Every building/actor material strictly `<= 5` texture samplers; ground `baseMat` strictly `<= 10` samplers.
- **Global batching caps:** Road + sidewalk micro-decals = `1` `InstancedMesh`; vehicle + bike contact shadows = `1` `InstancedMesh`; pedestrian contact shadows = `1` `InstancedMesh`; mobile light glow sprites = `1` `InstancedMesh`; mobile dappled tree shadows = `1` `InstancedMesh`; all 6 mamak/tapau stalls = `2` static merged meshes (opaque + translucent); all KL transit station totems = `1` `InstancedMesh`.
- **Payload caps:** Total `dist/` `< 20 MB`; `public/world/` (`city.bin` + `blocks.bin`) `< 2.8 MB`; `public/scan/` `< 7.5 MB`.
- **Coordinates & vertical datum:** `1 unit = 1 metre`, `+x` east, `+z` south, `+y` up, models face `+z`, left-hand Malaysian traffic, origin `(0, 0)` = Bukit Bintang Crossing (`lat 3.1466, lon 101.7113`). Elevations: `ROAD_Y = 0.0` (visual asphalt `0.015..0.035`), `PARK_Y = 0.10`, `SIDEWALK_Y = 0.14`, `RIVER_Y = -1.20`, elevated bridges = `deckY`.
- **Shader & GPU hygiene:** Every custom `ShaderMaterial` includes `#include <tonemapping_fragment>` and `#include <colorspace_fragment>`. Every geometry, material, texture, `InstancedMesh`, and `RenderTarget` disposes cleanly. Use `THREE.PCFShadowMap` only.
- **Naming, clean-room & tone:** Real public street, district, transit station, and civic landmark names plus plain `"POLIS"` text; fictional local parodies for malls, shops, and delivery apps (`Cube 10`, `Bintang Pavilion`, `TapauNow`, `Restoran Maju 24J`, `Kedai Kopi Pak Mat`, `Klinik Bintang`, etc.). Zero corporate logos, zero official PDRM crests, zero gore, zero verbatim copying from `zeyu2001/busdriver.sg` (`license: null`).
- **Git & punctuation rules:** NEVER run `git commit` or `git push`. NEVER use em dashes (`U+2014`), en dashes (`U+2013`), or fake double hyphens in code, comments, docs, or UI strings.

## Review Focus

1. **Malformed OSM `building:part` & concave sidewalk boolean subtractions (`Task 1`):** Self-intersecting rings, `min_height >= height`, or chunk sidewalk polygons punched by roads/rivers must never produce NaN vertices, empty sidewalks, or exceed `< 2.8 MB` combined binary size.
2. **Smooth elevation transitions across `ROAD_Y (0)` / `SIDEWALK_Y (0.14)` / `PARK_Y (0.10)` / `deckY` (`Task 2`, `Task 6`):** Riding onto a raised sidewalk at 50 km/h, dismounting near a mamak stall, or riding under an elevated bridge must smoothly follow the correct vertical surface without burying tires/shoes 14 cm or snapping onto a flyover overhead.
3. **Full-frame draw-call accounting & `EffectComposer` resize hygiene (`Task 3`):** Setting `renderer.info.autoReset = false` and resetting before `RenderPass` must report true full-frame calls (never `1` from `OutputPass`), and resizing/portrait-landscape switches must cleanly resize composer buffers with zero leaks or stretched frames.
4. **Zero Z-fighting on 3D recessed shopfronts & hybrid 1:1 hero frontages (`Task 4`, `Task 7`):** Narrow building footprints (`< 2.5 m` deep) must skip recessed inward push-back so opposite walls never invert or poke through; Cube 10, Pavilion, and Suria KLCC frontages must sit cleanly proud of their 1:1 OSM footprints without double-wall flicker; every material stays `<= 5` samplers.
5. **Signalized zebra crossing safety & zero-signal test fallback (`Task 2`, `Task 6`):** Pedestrians must stay on `+0.14 m` sidewalks until their signalized zebra walk phase turns green, step down smoothly onto asphalt inside the zebra, and gracefully stay on sidewalks in synthetic test cities with zero signals.

---

### Task 1: 1:1 Kuala Lumpur OSM Map Upgrade & Binary Re-Compilation

**Files:**
- Modify: `tools/world/fetch_osm.py`
- Modify: `tools/world/config.py`
- Modify: `tools/world/build.py`
- Modify: `src/core/types.ts`
- Test: `tests/test_world_builder.py`
- Regenerate: `public/world/city.bin`, `public/world/blocks.bin`

**Interfaces:**
- Consumes: Existing `BOUNDS_GEO`, `ORIGIN`, `CHUNK_SIZE`, Overpass API / `.cache/osm/kl_raw.json`.
- Produces:
  - `src/core/types.ts` additions:
    - `BuildingFootprint`: optional `minH?: number`, `color?: string`, `material?: string`, `roofShape?: string`, `hasShops?: boolean`, `heroTag?: 'lot10' | 'pavilion' | 'suria_klcc'`.
    - `RoadEdge` and `RoadSegment`: optional `sa?: number`, `sb?: number` (junction mouth setbacks in metres at node `a` and node `b`), plus `signalA?: boolean`, `signalB?: boolean` on `RoadSegment` so `chunk.worker.ts` draws zebra stripes cleanly behind every signalized stop bar.
    - `PropSpot`: optional `name?: string` (supports `kind: 'bus_stop' | 'tree' | 'station' | 'signal' | 'lamp' | 'aes_camera'`).
    - `CityData`: optional `heroColliders?: Array<{ id: string; pts: Poly2D; h: number }>` for freestanding hero towers whose OSM footprints are suppressed (`Petronas` shafts, `KL Tower`, `Merdeka 118`, `TRX 106`, `Sultan Abdul Samad`), plus `busStops?: PropSpot[]` and `stations?: PropSpot[]` so `props.ts` and `menus.ts` read real KL bus stops and transit stations directly at boot.
  - Regenerated `public/world/city.bin` + `public/world/blocks.bin` (`< 2.8 MB` combined).

- [ ] **Step 1: Add failing unit tests in `tests/test_world_builder.py`**

Add tests covering:
- `test_building_parts_and_malformed_min_height`: synthetic OSM building with 2 `building:part` children (one valid `min_height: "15"`, `height: "60"`, `building:colour: "#c8d4dc"`, one malformed `min_height: "50"` >= `height: "20"`) emits finite parts with `0 <= minH < h`, preserves `color`, and falls back safely when parts cover `< 50%`.
- `test_continuous_sidewalks_and_junction_setbacks`: intersecting primary/secondary roads emit non-empty chunk `sidewalks` outside road buffers and finite `sa >= 0`, `sb >= 0` setbacks on edges/segments (`sa + sb < edge_length`).
- `test_exact_footprint_suppression_preserves_neighbors_and_keeps_1to1_malls`: OSM buildings matching `Lot 10`, `Pavilion Kuala Lumpur`, and `Suria KLCC` stay rendered with `heroTag` (`lot10`/`pavilion`/`suria_klcc`), while exact freestanding tower footprints (`The Exchange 106`, `Merdeka 118`, `MR6 Bukit Bintang`, tall Petronas shafts) are suppressed without removing a neighboring building 45 m away.
- `test_bus_stop_tree_and_station_props_emitted`: OSM `highway=bus_stop`, `natural=tree`, and `railway=station` nodes emit deduplicated `PropSpot` entries (`bus_stop` snapped to nearest road kerb, `station` carrying `name`).
- `test_compiled_kl_binaries_stay_under_budget`: verify `city.bin + blocks.bin < 2.8 MB`, `0_0` chunk is first, `trx` and `merdeka_118` anchors sit within 10 m of real OSM centroids, and `chunk["sidewalks"]` covers Bukit Bintang and KLCC chunks.

- [ ] **Step 2: Run pytest to verify the new tests fail**

Run: `cd /Users/marcus/Projects/rempit-kl && .venv-world/bin/pytest tests/test_world_builder.py -v`
Expected: FAIL on the newly added tests.

- [ ] **Step 3: Update `src/core/types.ts` and `tools/world/config.py`**

In `src/core/types.ts`, add optional fields on `BuildingFootprint` (`minH?`, `color?`, `material?`, `roofShape?`, `hasShops?`, `heroTag?`), `RoadEdge`/`RoadSegment` (`sa?`, `sb?`, plus `signalA?`/`signalB?` on `RoadSegment`), `PropSpot` (`name?`), and `CityData` (`heroColliders?`, `busStops?`, `stations?`).
In `tools/world/config.py`:
- Update `trx` landmark `lat`/`lon` to real OSM `The Exchange 106` centroid (`x ~ 828, z ~ 532`, computed via `to_lat`/`to_lon` against `.cache/osm/kl_raw.json`) and `merdeka_118` to real OSM `Merdeka 118` centroid (`x ~ -1171, z ~ 537`).
- Keep `ORIGIN`, `BOUNDS_GEO`, `CHUNK_SIZE`, `DEG_LAT_M`, `DEG_LON_M` identical to `src/core/shared.ts`.

- [ ] **Step 4: Expand `tools/world/fetch_osm.py` and re-fetch KL Overpass cache**

Add Overpass queries inside `BOUNDS_GEO` for `way["building:part"]`, `relation["building:part"]`, `way["highway"~"pedestrian|footway"]["area"="yes"]`, `way["place"="square"]`, `node["highway"="bus_stop"]`, `node["railway"~"station|stop"]`, `node["natural"="tree"]`, `node["shop"]`, and `node["amenity"~"restaurant|cafe|fast_food|clinic|pharmacy|bank"]`.
Run `fetch_osm.py --force` (outside sandbox for network) and cache to `.cache/osm/kl_raw.json`. If Overpass times out on a mirror, retry mirror fallback cleanly.

- [ ] **Step 5: Implement 1:1 compilation upgrades in `tools/world/build.py`**

Implement:
- `building:part` extraction with safe `parse_min_height(tags, h)` (`0 <= minH < h - 2.0`), `building:colour`, `building:material`, `roof:shape`. Replace parent building with its valid `building:part` polygons whenever combined part area covers `>= 50%` of parent area; otherwise keep parent polygon.
- Exact footprint-only hero classification:
  - Tag real 1:1 mall footprints matching `Lot 10` (`heroTag: "lot10"`), `Pavilion Kuala Lumpur` (`heroTag: "pavilion"`), and `Suria KLCC` low podium (`h <= 45`, `heroTag: "suria_klcc"`) so they STAY in `chunk.buildings` at full 1:1 scale and collision!
  - Omit ONLY exact freestanding custom tower / civic / station OSM footprints (`Petronas` tall shafts `h > 45` within 70 m of Petronas anchor, `Menara Kuala Lumpur` / `KL Tower` within 55 m, `Merdeka 118` within 58 m of updated anchor, `The Exchange 106` within 48 m of updated anchor, `Sultan Abdul Samad` named/within 55 m, `MR6 Bukit Bintang` station footprint along Monorail). Emit compact `heroColliders` in `city.bin` for freestanding custom towers (`Petronas` twin footprints, `KL Tower`, `Merdeka 118`, `TRX`, `Sultan Abdul Samad`).
- Attach `hasShops: true` to buildings within 12 m of any OSM `shop` or food/clinic/bank `amenity` node.
- Continuous urban sidewalk polygons per chunk: take the chunk box (or union of buffered urban roads `width * 0.5 + 42 m`, pedestrian plazas, and building footprints + 12 m) minus the union of ground drivable road buffers (`width * 0.5`), water polygons, and park polygons; simplify exterior rings (`0.45 m` tol, keep area `>= 10 m^2`, split polygons with holes cleanly via `shapely` or store exterior contours cleanly without overlapping road ribbons) so raised sidewalks seamlessly fill from every kerb to every building wall! Note: to avoid covering road islands inside polygons with holes, use `shapely.ops.triangulate` or split holed polygons by vertical/horizontal cut lines into hole-free simple `Poly2D` rings so `ShapeUtils.triangulateShape(contour, [])` in `chunk.worker.ts` ALWAYS renders road openings accurately!
- Compute per-edge `sa` and `sb` junction mouth setbacks from the widest incident crossing edge at nodes `a` and `b` (`clamp(maxCrossingHalfW + 1.5, 0, segLen * 0.35)` when node is a junction, else `0`), and set `signalA` / `signalB` booleans on `RoadSegment` whenever node `a` or `b` is a traffic signal.
- Emit deduplicated `tree` entries into `chunk.props`, and emit deduplicated `busStops` (snapped to nearest ground road kerb) and `stations` (`name` included) into both `city["busStops"]` / `city["stations"]` and `chunk.props`.
- Re-run `.venv-world/bin/python tools/world/build.py` to generate fresh `public/world/city.bin` and `public/world/blocks.bin` (`< 2.8 MB` combined).

- [ ] **Step 6: Verify tests and typecheck**

Run:
- `cd /Users/marcus/Projects/rempit-kl && .venv-world/bin/pytest tests/test_world_builder.py -v`
- `cd /Users/marcus/Projects/rempit-kl && npm run typecheck`
Expected: All pytest tests PASS, `city.bin + blocks.bin < 2.8 MB`, `tsc --noEmit` 0 errors.

---

### Task 2: Unified Elevation Datum, Signalized Zebra Crossings, Raised Sidewalks, Neutral Tarmac & Upgraded CC0 Scans

**Files:**
- Modify: `tools/scans.py` (regenerate `public/scan/{hi,lo}/` with cleaner neutral asphalt/flagstone scans + airier bipinnate `leaves.webp`/`leaves.a.webp` with 35 to 45% sky gaps)
- Modify: `src/world/scans.ts`
- Modify: `src/world/world.ts`
- Modify: `src/world/chunk.worker.ts`
- Modify: `src/world/ground.ts`
- Modify: `tests/world.test.ts`
- Modify: `tests/foot_jobs.test.ts`

**Interfaces:**
- Consumes: Task 1's `RoadSegment.sa/sb`, continuous hole-free `chunk.sidewalks`, `city.heroColliders`, `city.signals`.
- Produces:
  - Exported constants in `src/world/world.ts`: `ROAD_Y = 0`, `PARK_Y = 0.10`, `SIDEWALK_Y = 0.14`, `RIVER_Y = -1.2`.
  - `WorldApi` optional method `crossingsNear?(x: number, z: number, radius: number): ZebraCrossing[]` (and `crossings: readonly ZebraCrossing[]` on `world`) where `ZebraCrossing = { nodeId: number; x0: number; z0: number; x1: number; z1: number; axisHeading: number; roadHeading: number; width: number }`.
  - `world.groundY(x, z, curY)` returning `deckY` (elevated), `RIVER_Y` (water), `0` (road), `0.10` (park), `0.14` (sidewalk/plaza).
  - `world.pushOut(...)` checking both registered chunk buildings and `city.heroColliders`.
  - Upgraded `public/scan/{hi,lo}/` (`< 7.5 MB`) including crisp airy `leaves.webp` + `leaves.a.webp` for Task 5 dappled leaf shadows.

- [ ] **Step 1: Add failing tests in `tests/world.test.ts` and update elevation expectations in `tests/foot_jobs.test.ts`**

Add tests in `tests/world.test.ts`:
- `groundY returns 0 on road, 0.10 in park, 0.14 on raised sidewalk, -1.2 in river, and deckY on elevated bridge`
- `crossingsNear returns deterministic zebra crossings behind signalized intersection stop bars and empty array when city has no signals`
- `pushOut respects city.heroColliders for freestanding hero towers`
Update off-road `groundY` assertions in `tests/world.test.ts` and `tests/foot_jobs.test.ts` to assert `0.14` on sidewalks and `0` on roads.

- [ ] **Step 2: Run vitest to confirm new tests fail**

Run: `cd /Users/marcus/Projects/rempit-kl && npx vitest run tests/world.test.ts tests/foot_jobs.test.ts`
Expected: FAIL on the new datum/crossing/heroCollider assertions.

- [ ] **Step 3: Upgrade `tools/scans.py` and re-pack `public/scan/`**

- Update `gen_rain_leaves(512)` in `tools/scans.py` to paint crisper, smaller bipinnate tropical leaflets with **35 to 45% open sky gaps** between twig sprays so Three.js `PCFShadowMap` casts true lace-like dappled leaf shadows across sunlit roads, while keeping solid silhouette dilation cleanly anti-aliased.
- Check if a cleaner CC0 Poly Haven asphalt (`asphalt_04` or `asphalt_pit_lane`) and light granite slab tile (`concrete_tiles_02` or `stone_tiles_02`) fit within `< 7.0 MB` total `public/scan/`; if available and cleaner than `asphalt_02`, swap/add cleanly in `tools/scans.py` (update `MAX_TOTAL_BYTES = 7.5 * 1024 * 1024`) and run `.venv-world/bin/python tools/scans.py`.

- [ ] **Step 4: Implement elevation datum, zebra crossings & hero colliders in `src/world/world.ts`**

- Export `ROAD_Y = 0`, `PARK_Y = 0.10`, `SIDEWALK_Y = 0.14`, `RIVER_Y = -1.2`.
- Update `groundY(x, z, curY)` to return `deckY` (elevated), `RIVER_Y` (water), `0` when on a ground road (`nearestEdge` within `edge.width * 0.5 + 0.15`), `0.10` inside registered `parks`, and `0.14` otherwise (sidewalk/plaza).
- Precompute `ZebraCrossing[]` from `city.signals` + incident ground edges using `sa`/`sb` setback distances (`stopDist = clamp(setback, 3.0, edgeLen * 0.35)`), exposing `crossingsNear(x, z, radius)` via a lightweight grid.
- Index `city.heroColliders` once on `createWorld(city)` and include them inside `pushOut()`.

- [ ] **Step 5: Implement raised continuous sidewalks, clean junction markings, zebra bars & neutral tarmac in `src/world/chunk.worker.ts` and `src/world/ground.ts`**

- In `chunk.worker.ts`:
  - Raise `addSidewalk` top surface to `y = 0.14` with crisp `0.14 m` bevelled kerb walls dropping to `y = -0.02`, and raise `parks` to `y = 0.10`.
  - Update `buildRoad`: terminate edge lines, centerlines, and lane dashes cleanly at `sa` and `sb` setbacks (never drawing lane paint across intersections); use crisp thin `0.11 m` off-white lane dashes (`0xe6e2d8`) and `0.12 m` yellow kerb lines on major roads; draw solid white `0.35 m` stop bars + clean `2.6 m` zebra crosswalk bars right behind `sa`/`sb` on every edge arm terminating at a signalized node (`edge.signalA` / `edge.signalB` or matched from chunk signal props!).
- In `ground.ts`:
  - Re-tune `roadMat`: UV scale `0.30` (eliminating blotchy macro blobs), neutral warm charcoal tarmac (`#46494f`, zero blue cast), subtle lane tire-wear shading, and stronger wet-road specular reflectivity (`roughness -> 0.08` when `uWet = 1`).
  - Re-tune `baseMat`: lift `pavers` into warm sunlit creamy-grey granite flagstones (`#c8c2b6`) blended with warm KL brick sidewalks (`brick_pave`) along Bukit Bintang/heritage areas, with contact AO near building bases.
  - Clean up `buildBukitBintangCrossing`: align yellow box and scramble zebra bars cleanly to Bukit Bintang Crossing with restrained weathered yellow (`#d9a524`) and zero overlapping double white lines.
  - Keep `buildMalaysianKerbs` flush with the `+0.14 m` sidewalk kerb top (`kerbH = 0.15`) so kerbs never clip through sidewalks.

- [ ] **Step 6: Verify tests and typecheck**

Run: `cd /Users/marcus/Projects/rempit-kl && npx vitest run && npm run typecheck`
Expected: All Vitest suites PASS, `tsc --noEmit` 0 errors.

---

### Task 3: Warm Tropical Lighting, Aerial Haze, Selective Post-Processing Bloom & Boulevard Spawn Vista

*(Parallel-safe with Tasks 4, 5, and 6 after Task 2 completes.)*

**Files:**
- Create: `src/world/post.ts`
- Modify: `src/world/sky.ts`
- Modify: `src/game/camera.ts`
- Modify: `src/main.ts`
- Test: `tests/world.test.ts` (add post-pipeline unit check) or `tests/core.test.ts`

**Interfaces:**
- Consumes: `THREE.WebGLRenderer`, `THREE.Scene`, `THREE.PerspectiveCamera`, `QualityConfig`, shared `G.uNight`, `G.uRain`, `G.uWet`.
- Produces:
  - `src/world/post.ts`: `export interface PostPipeline { render(): void; resize(w: number, h: number): void; dispose(): void; readonly enabled: boolean; }` and `export function createPostPipeline(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, quality: QualityConfig): PostPipeline`.
  - Updated `DEFAULT_HOUR = 15.75` and Jalan Bukit Bintang boulevard spawn (`SPAWN_X = 68, SPAWN_Z = -68, SPAWN_HEADING = -0.90`, snapped cleanly to nearest Jalan Bukit Bintang road point at boot) in `src/main.ts`.
  - Accurate full-frame `renderer.info.render.calls` and `triangles` accounting (`renderer.info.autoReset = false` + reset at frame start) in `src/main.ts`.

- [ ] **Step 1: Add unit test for `createPostPipeline` mobile bypass and desktop disposal**

Add a test in `tests/core.test.ts` verifying `createPostPipeline` sets `enabled = false` on `quality.tier === 'low'` and calls `renderer.render(scene, camera)` directly without constructing extra FBOs, and disposes cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd /Users/marcus/Projects/rempit-kl && npx vitest run tests/core.test.ts`
Expected: FAIL because `src/world/post.ts` does not exist yet.

- [ ] **Step 3: Implement `src/world/post.ts`**

- Import `EffectComposer` from `three/examples/jsm/postprocessing/EffectComposer.js`, `RenderPass` from `three/examples/jsm/postprocessing/RenderPass.js`, `UnrealBloomPass` from `three/examples/jsm/postprocessing/UnrealBloomPass.js`, and `OutputPass` from `three/examples/jsm/postprocessing/OutputPass.js`.
- On `quality.tier === 'low'`: `enabled = false`, `render()` simply calls `renderer.render(scene, camera)`.
- On `quality.tier === 'high'`: construct a half-float MSAA `WebGLRenderTarget` (`type: THREE.HalfFloatType`, `samples: 4`), attach `EffectComposer`, `RenderPass`, `UnrealBloomPass`, and `OutputPass`. Inside `render()`, update bloom smoothly from `G.uNight.value`: daytime (`threshold: 1.05, strength: 0.16, radius: 0.35`) to dusk/night (`threshold: 0.82, strength: 0.36, radius: 0.52`), then call `composer.render()`.
- Implement `resize(w, h)` and full `dispose()` (composer, renderTarget, bloomPass).

- [ ] **Step 4: Warm up `src/world/sky.ts` tropical daylight, dusk, aerial haze & wet night reflections**

- Change initial default hour to `15.75`.
- Warm daytime sun (`0xfff1d4`, intensity `2.85`) and hemisphere bounce (`sky 0x9ecaff`, `ground 0x8c7b68`, intensity `1.32`) so shadows read warm creamy-grey instead of cold blue.
- Tune aerial perspective `FogExp2`: pale tropical azure (`0xc6d9ea`, density `0.00046` desktop / `0.00082` mobile) by day, warm lilac-rose (`0x6b5068`) at dusk (`18.75`), deep indigo (`0x14192b`) at night (`21.5`).
- Boost wet night IBL ground bounce and sky dome cloud contrast so damp roads and glass reflect warm KL city light.

- [ ] **Step 5: Wire `post.ts`, accurate full-frame stats, Jalan Bukit Bintang spawn & chase camera framing in `src/main.ts` and `src/game/camera.ts`**

- In `src/main.ts`:
  - Set `DEFAULT_HOUR = 15.75` and update `WEATHER_PRESETS` afternoon label to `Afternoon 15:45` / `Petang 15:45`.
  - Move spawn onto real one-way Jalan Bukit Bintang (`SPAWN_X = 68, SPAWN_Z = -68, SPAWN_HEADING = -0.90`, snapped to `world.nearestEdge(68, -68, 25, 0)` if needed so spawn is guaranteed dead-center on clean asphalt facing SW toward Bukit Bintang Crossing, Cube 10, and the Monorail).
  - Create `post = createPostPipeline(renderer, scene, cameraCtrl.camera, quality)`, resize it in `window.resize`, dispose on teardown.
  - Set `renderer.info.autoReset = false`; right before `post.render()`, call `renderer.info.reset()`, run `post.render()`, and snapshot `lastDrawCalls = renderer.info.render.calls` and `lastTriangles = renderer.info.render.triangles` so `window.__game.stats()` always reflects the full rendered frame accurately (never `1` from `OutputPass`).
- In `src/game/camera.ts`:
  - Refine chase framing (`height = 1.92`, `backDist = 4.25`, `lookY = 1.25`) so the rider sits cleanly in the lower third and the boulevard canopy and buildings frame the upper viewport openly.

- [ ] **Step 6: Verify tests and typecheck**

Run: `cd /Users/marcus/Projects/rempit-kl && npx vitest run tests/core.test.ts && npm run typecheck`
Expected: PASS, 0 TS errors.

---

### Task 4: Four Architectural Facade Families & Real 3D Recessed Ground-Floor Shopfronts (Strictly 2 Chunk Wall Materials)

*(Parallel-safe with Tasks 3, 5, and 6 after Task 2 completes.)*

**Files:**
- Modify: `src/world/buildings.ts`
- Modify: `src/world/stream.ts`
- Test: `tests/world.test.ts` (verify `minH`, `heroTag`, recessed shop geometry, and sampler cap)

**Interfaces:**
- Consumes: Task 1's `BuildingFootprint` (`minH?`, `color?`, `material?`, `roofShape?`, `hasShops?`, `heroTag?`), `ScanTextures`, `QualityConfig`.
- Produces:
  - `createBuildingMaterials(scans, anisotropy)`: keeps **strictly 2 chunk wall materials** (`glassMat` and `plasterMat`, each `<= 4` samplers) plus `roofMat`, `zincMat`, `neonMat`, `steamMat`.
  - `buildDistrictBuildings(chunk, scans, quality, landmarks, sharedMats)`: supports 1:1 `minH`, `heroTag` styling (`lot10` emerald glass, `pavilion` warm travertine, `suria_klcc` brushed silver-glass), 4 facade styles, and 3D recessed `kaki lima` shopfronts with `BAND_SHOP_INTERIOR` and 24-tile `signAtlas`.
  - `src/world/stream.ts`: skips suppressing real 1:1 `heroTag` malls while continuing to register 1:1 chunk colliders cleanly.

- [ ] **Step 1: Add unit test in `tests/world.test.ts` for `buildDistrictBuildings`**

Test that:
- A building with `minH: 18, h: 42` creates geometry strictly `>= 18 m` (never extruding down to `y = 0`).
- Buildings with `heroTag: 'lot10'`, `'pavilion'`, `'suria_klcc'` are NOT suppressed by `shouldSuppressBuilding`.
- Total chunk mesh material count for buildings stays `<= 6` (only `glassMat`, `plasterMat`, `roofMat`, `zincMat`, `neonMat`, `steamMat`) with every material `<= 4` custom texture maps.
- Narrow buildings (`< 2.5 m` wide) do not emit recessed inward shop walls that invert/cross the opposite wall.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd /Users/marcus/Projects/rempit-kl && npx vitest run tests/world.test.ts`
Expected: FAIL on the new `minH` and `heroTag` assertions.

- [ ] **Step 3: Upgrade `glassMat` (dual-style glass atlas) & `plasterMat` (6-band architectural + shop interior atlas) in `src/world/buildings.ts`**

- **Dual-style `glassMat` (`<= 4` samplers):**
  - Generate a `1024x1024` (or `2048x1024` desktop / `1024x512` mobile) 2-column horizontal-split glass PBR atlas (`u in [0..0.5)` = Style 0 high-contrast Wisma Atria / Menara Maxis diagonal-framed structural glass; `u in [0.5..1.0)` = Style 1 sleek KLCC/TRX silver-spandrel horizontal architectural glass with mechanical refuge louvers).
  - Add per-vertex `aStyle` attribute (`0` or `1`) on the `glass` `BufferGeometry` and inject a minimal `onBeforeCompile` UV wrap in `glassMat` (`vec2 gUv = vec2(fract(vGlassUv.x) * 0.492 + 0.004 + vGlassStyle * 0.5, fract(vGlassUv.y));` sampling `map`, `normalMap`, `roughnessMap`, `emissiveMap` cleanly with zero seam bleeding and **ZERO extra draw calls**!).
  - Respect OSM `bld.color` when valid hex, and assign diverse tower palettes (cool silver, teal-emerald, champagne-bronze, slate-blue, pearl-grey) plus `heroTag === 'lot10'` emerald glass and `heroTag === 'suria_klcc'` bright silver-blue curtain wall!
- **6-band `plasterMat` (`<= 4` samplers):**
  - Expand `createArchitecturalAtlas` to `1024x2048` (`512x1024` on mobile `anisotropy <= 2`) with 6 distinct vertical V-bands:
    1. `BAND_SHOP_INTERIOR` (`0.00..0.18`): 4 varied warm-lit 3D-perspective KL retail room interiors (kopitiam counter & marble tables, mini-mart lit shelves, boutique/electronics showcase, clinic/optician warm reception) so recessed shop windows reveal real indoor depth!
    2. `BAND_STONE_COMMERCIAL` (`0.19..0.37`): Warm sunlit limestone/travertine office & mall facade (`busdriver.sg` `00:12` & `00:24` style) with crisp deeply shadowed rectangular window bays and projecting horizontal concrete slab ledges.
    3. `BAND_SHOPHOUSE` (`0.38..0.56`): Pastel Malaysian shophouse upper floor with pilasters, louvered wooden shutters, casement windows, rainwater drip shading, and split AC outdoor boxes.
    4. `BAND_KAMPUNG_TIMBER` (`0.57..0.73`): Horizontal painted Malay timber siding and wooden louvers for Kampung Baru.
    5. `BAND_CONCRETE` (`0.74..0.86`): Architectural concrete piers, colonnade lintels, parapets, flat roofs, and stone plinths.
    6. `BAND_HVAC` (`0.87..0.99`): Rooftop mechanical louvers and exhaust fans.
- Expand `signAtlas` to `1024x768` (24 crisp 2:1 parody/local Malaysian shop fascia tiles: `RESTORAN MAJU 24J`, `KEDAI KOPI AH SENG`, `KLINIK BINTANG`, `FARMASI CERIA`, `KEDAI MOTOR PAK DIN`, `KEDAI KAIN AMINAH`, `OPTIK SENTRAL`, `ROTI CANAI MAJU`, `PASAR MINI 88`, `ALOR WOK`, `SATE BINTANG`, `TAPAU NOW`, `TUISYEN CERDIK`, `DOBI EXPRESS`, `KEDAI BUKU KL`, `BAK KUT TEH ALOR`, `KOPI KAW`, `DURIAN KING`, `NASI KANDAR JAYA`, `WARUNG BINTANG`, `SALON RAMBUT KL`, `KEDAI JAMU`, `KEDAI ROTI`, `TEH TARIK 24J`).

- [ ] **Step 4: Implement real 3D recessed `kaki lima` shopfronts & `minH` geometry in `buildDistrictBuildings` (`src/world/buildings.ts`) and clean suppression in `src/world/stream.ts`**

- Update `shouldSuppressBuilding(bld, landmarks)`:
  - Always return `false` when `bld.heroTag` is set (`lot10`, `pavilion`, `suria_klcc`) so 1:1 OSM malls render and collide natively!
  - Since Task 1 `build.py` already strips exact freestanding tower OSM footprints (`Petronas` shafts, `KL Tower`, `Merdeka 118`, `TRX`, `Sultan Abdul Samad`, `MR6`), tighten fallback `HERO_SUPPRESS_RADIUS` only to guard legacy synthetic test chunks without wiping out real neighbors.
- Honor `yBase = Math.max(0, bld.minH ?? 0)` (for `yBase === 0`, ground plinth extends to `0.10` so walls root seamlessly into the `+0.14 m` raised sidewalk!).
- For ground-level edges (`yBase === 0`, `len >= 4.5 m`, footprint area `>= 28 m^2` and inward clearance `>= 2.2 m` verified so narrow buildings never invert) on Bukit Bintang, Jalan Alor, Heritage, commercial, mall, and `hasShops` buildings:
  - Desktop `high` everywhere, mobile `low` inside inner chunks (`Math.abs(chunk.cx) <= 1 && Math.abs(chunk.cz) <= 1`):
  - Emit real 3D colonnade masonry piers (`0.55 m` deep x `0.48 m` wide every `4.8 to 6.0 m`), an overhead fascia lintel beam (`y = 3.55..4.4 m`), recessed ceiling soffit, and a recessed shopfront wall pushed `0.55 m` inward mapped to `BAND_SHOP_INTERIOR` on `plasterMat`!
  - Mount crisp individual parody shop fascia signs on the lintel beam via `neonMat` (mode `1`, 24-tile `signAtlas`) plus sloped striped/corrugated awnings via `zincMat`!

- [ ] **Step 5: Verify tests and typecheck**

Run: `cd /Users/marcus/Projects/rempit-kl && npx vitest run tests/world.test.ts && npm run typecheck`
Expected: PASS, 0 TS errors.

---

### Task 5: Monumental Overarching Rain Trees, Planter Pits & Hybrid Dappled Leaf Shadows

*(Parallel-safe with Tasks 3, 4, and 6 after Task 2 completes.)*

**Files:**
- Modify: `src/world/flora.ts`

**Interfaces:**
- Consumes: Task 1's real OSM `tree` props in `chunk.props`, Task 2's `world.groundY(x, z)` (`SIDEWALK_Y = 0.14`, `PARK_Y = 0.10`) and crisp airy `scans.leaves` (`leaves.webp` + `leaves.a.webp`), shared `G.uTime`, `G.uWind`, `G.uSunDir`, `G.uNight`.
- Produces:
  - `createFlora(...)`: 12 to 15 m overarching rain trees with integrated granite/grate sidewalk tree planter pits, luminous olive-emerald canopy shading with sunlit translucency, custom alpha-tested `MeshDepthMaterial` casting real dappled leaf shadows on desktop `q=high`, and `1` batched `InstancedMesh` of sun-aligned dappled leaf shadow decals on mobile `q=low` (total `<= 5` draw calls on mobile, `<= 4` on desktop).

- [ ] **Step 1: Upgrade rain-tree trunk, arching boughs, planter pit & canopy geometry in `src/world/flora.ts`**

- Scale `buildRainTrunkGeo()` to mature KL Samanea saman boulevard proportions (`trunk` height to `3.6 m`, root flare + integrated `1.8 x 1.8 m` raised granite kerb & dark recessed iron-grate tree planter base sitting flush at `y = 0..0.06 m`, splitting into 5 wide arching boughs extending `4.5 to 6.5 m` outward with underside clearance `>= 4.8 m` over road lanes).
- Rebuild `buildRainCanopyGeo()` into a lush broad umbrella crown (`y = 5.4..13.8 m`, radius `5.8 to 7.2 m`) of 26 cupped, angled leaf-spray cards using Task 2's airy bipinnate `leaves.webp`/`leaves.a.webp`, with warm sunlit olive-emerald crown vertex colors (`#a4cb60` top, `#6a923c` mid, `#3f5c2a` shaded underside).
- Add subtle backlit sun-translucency lift in `rainLeafMat.onBeforeCompile` (warm yellow-green rim glow when sunlight passes through leaf edges) while keeping `alphaTest: 0.48`, `depthWrite: true`, `transparent: false`.

- [ ] **Step 2: Wire hybrid dappled leaf shadows (desktop real alpha depth pass + mobile 1-draw-call dapple decal)**

- **Desktop (`q = 'high'`):** Attach `rainCanopies.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, alphaMap: scans?.leaves.alphaMap ?? null, alphaTest: 0.48 })` (with matching wind sway vertex transform in `onBeforeCompile` so shadows sway cleanly with leaves!) and set `rainCanopies.castShadow = true`.
- **Mobile (`q = 'low'`):** Keep `rainCanopies.castShadow = false` (protecting mobile TBDR GPUs) and add **1 batched `InstancedMesh`** (`dappleMesh`) of soft dappled-leaf shadow quads using a compact `128x128` procedural canvas leaf-dapple alpha texture (`depthWrite: false`, `polygonOffset: true`, `opacity` scaled smoothly by `(1 - G.uNight.value) * (1 - G.uRain.value * 0.7)`), positioned at `y = groundY + 0.015` and offset gently along `-G.uSunDir.xz * 2.4` under each rain tree!

- [ ] **Step 3: Upgrade boulevard & park placement to honor OSM trees and sit cleanly at `world.groundY(x, z)`**

- Anchor every tree vertically on `world ? world.groundY(px, pz) : 0` (plus Bukit Nanas hill elevation on Bukit Nanas) so sidewalk trees sit cleanly on `+0.14 m` paving with their integrated tree grate flush, and park trees sit cleanly at `+0.10 m`.
- Pull boulevard street trees closer to kerbs (`road.width * 0.5 + 1.65 m` where sidewalk width allows, keeping `1.35 m` clearance from asphalt edge and `16 m` clearance from signal poles) so their 6 m canopy radius genuinely arches OVER sunlit Kuala Lumpur streets!
- Dispose all new geometries, materials, `customDepthMaterial`, and dapple canvas textures cleanly inside `dispose()`.

- [ ] **Step 4: Verify typecheck and unit tests**

Run: `cd /Users/marcus/Projects/rempit-kl && npx vitest run && npm run typecheck`
Expected: All tests PASS, 0 TS errors.

---

### Task 6: Sculpted Rider (Zero Ball Joints), Dressed Malaysian Pedestrians, Grounded Traffic Contact Shadows & Signalized Crossing AI

*(Parallel-safe with Tasks 3, 4, and 5 after Task 2 completes.)*

**Files:**
- Modify: `src/actors/kapcai.ts`
- Modify: `src/actors/peds.ts`
- Modify: `src/actors/fleet.ts`
- Modify: `src/game/peds.ts`
- Modify: `src/game/foot.ts`
- Modify: `src/game/bike.ts`
- Modify: `tests/bike.test.ts`
- Modify: `tests/systems.test.ts`

**Interfaces:**
- Consumes: Task 2's `world.groundY(x, z, curY)` (`SIDEWALK_Y = 0.14`), `world.crossingsNear(x, z, radius)`, `world.signalState`, `G.uNight`.
- Produces:
  - `src/actors/kapcai.ts`: seamless shoulder/elbow rider (zero `jointInst` spheres), natural `16 deg` forward street posture, commuter sling bag, dual-tone aero helmet, +12% substantial rear kapcai profile, radial ground contact shadow quad, bloom-intensity brake/headlight emitters.
  - `src/actors/peds.ts`: varied Malaysian outfits (collared/striped shirts, baju kurung/batik tunics, backpacks, hair & tudung silhouettes) + `1` `InstancedMesh` of ground contact shadow ovals.
  - `src/actors/fleet.ts`: `1` `InstancedMesh` of ground contact shadow quads under every vehicle, crisp rear license plates, enhanced metallic clearcoat/sky reflections, bloom-ready headlight/brake/siren emissives + `1` `InstancedMesh` of additive light glow sprites on `q = 'low'`.
  - `src/game/peds.ts`: sidewalk-only strolling at `world.groundY(x, z)` + crossing ONLY at `world.crossingsNear` synced to `world.signalState` (gracefully sidewalk-only when a synthetic test city has no signals).
  - `src/game/foot.ts`: sculpted articulated walking rider avatar replacing boxy `makeRiderAvatarGeo()`, hub rings anchored at `world.groundY(x, z) + 0.018`.
  - `src/game/bike.ts`: smooth kerb vertical transition across `0.0 <-> 0.14 m` sidewalks without stuck hits or buried tires.

- [ ] **Step 1: Add failing tests in `tests/bike.test.ts` and `tests/systems.test.ts`**

- In `tests/bike.test.ts`: verify riding smoothly from road (`groundY = 0`) onto sidewalk (`groundY = 0.14`) smoothly raises `bike.state.y` toward `0.14` without crashing or burying tires; verify `createKapcaiModel` has zero protruding shoulder joint spheres (`jointInst` removed).
- In `tests/systems.test.ts`: verify pedestrians in `createPeds` stay on raised sidewalks outside active zebra crossings and step onto road only inside `crossingsNear` when signal is green (and stay cleanly on sidewalks when `crossingsNear` returns empty).

- [ ] **Step 2: Run vitest to confirm new tests fail**

Run: `cd /Users/marcus/Projects/rempit-kl && npx vitest run tests/bike.test.ts tests/systems.test.ts`
Expected: FAIL on the new assertions.

- [ ] **Step 3: Upgrade rider & kapcai in `src/actors/kapcai.ts` and kerb smoothing in `src/game/bike.ts`**

- In `src/actors/kapcai.ts`:
  - Remove `jointInst` completely (no protruding shoulder/elbow spheres!). Widen `upperArmGeo` top radius (`0.064`) tucked cleanly inside the sculpted deltoid shoulder cap of `buildLoftedTorso()`, and align `foreArmGeo` top smoothly into `upperArmGeo` bottom.
  - Tilt rider torso naturally forward `0.28 rad` (~16 deg) in upright cruising, smoothly deepening into Superman tuck; add a subtle dark cordura commuter sling bag / compact backpack merged into the torso group for a realistic Malaysian commuter silhouette.
  - Refine helmet with glossy pearl-white + dark graphite rear aero vent fin + reflective smoked visor; widen rear tire, seat tail bolster, and rear fairing by ~12% for substantial chase-view presence.
  - Add a soft radial dark ground contact shadow quad (`y = 0.025 m`, `depthWrite: false`, `polygonOffset`) under the bike + increase `brakeMat` and `headlightMat` emissive intensity (`1.8` braking, `2.2` headlight) to catch desktop bloom cleanly.
- In `src/game/bike.ts`:
  - Ensure vertical tracking smoothly damps `state.y` toward `g.world.groundY(state.x, state.z, state.y)` when crossing a `0.14 m` kerb (`Math.abs(targetY - state.y) <= 0.25`) so climbing onto a sidewalk feels crisp and realistic without false air/crash triggers.

- [ ] **Step 4: Upgrade pedestrians in `src/actors/peds.ts` and signalized crossing AI in `src/game/peds.ts`**

- In `src/actors/peds.ts`:
  - Add realistic Malaysian outfit geometry & variation: longer tunic/baju kurung skirt variant merged or scaled per seed, distinct hair & draping tudung/hijab silhouette, small backpacks on ~35% of pedestrians, richer natural streetwear palette (soft stripes/muted polos/batik maroon/emerald/navy/cream), and **1 `InstancedMesh` of soft radial contact shadow ovals** (`y = p.y + 0.015 m`) beneath every pedestrian's shoes!
- In `src/game/peds.ts`:
  - Anchor every sidewalk pedestrian cleanly at `p.y = g.world.groundY(p.x, p.z)`.
  - Replace random mid-block crossing spawns with queries to `g.world.crossingsNear(px, pz, SPAWN_RADIUS)`: crossing pedestrians wait cleanly on the `+0.14 m` sidewalk at one end of an active zebra crossing until `g.world.signalState(c.nodeId, c.roadHeading, time) === 'red'` (meaning cross-traffic stopped and walk phase is green!), then stride across at `y = 0.02 m` to the opposite sidewalk! Preserve dodge/tumble/scold interactions cleanly.

- [ ] **Step 5: Upgrade traffic contact shadows, license plates & glow sprites in `src/actors/fleet.ts` and sculpted on-foot avatar in `src/game/foot.ts`**

- In `src/actors/fleet.ts`:
  - Add **1 `InstancedMesh`** of soft dark radial ground contact shadow quads sized per vehicle `(halfW * 2.25, halfL * 2.15)` placed at `y = v.y + 0.028 m` (`depthWrite: false`, `polygonOffset`) so every vehicle looks grounded on asphalt!
  - Boost metallic paint `envMapIntensity: 1.4` and windshield reflections; push headlight (`emissiveIntensity: 1.85`), brake (`1.95`), and siren (`2.4`) materials above bloom threshold; on `quality.tier === 'low'`, add **1 batched `InstancedMesh`** of soft additive headlight/taillight glow halo sprites visible at dusk/night (`G.uNight.value > 0.15`).
  - Dispose all new geometries/materials/textures cleanly in `dispose()`.
- In `src/game/foot.ts`:
  - Replace primitive box `makeRiderAvatarGeo()` with a sculpted tapered walking rider avatar (matching charcoal jacket, dark denim jeans, sneakers, natural arms/head with hair/cap, subtle leg/arm walk swing via simple bob/stride), and place hub rings + avatar cleanly at `g.world.groundY(x, z)`.

- [ ] **Step 6: Verify tests and typecheck**

Run: `cd /Users/marcus/Projects/rempit-kl && npx vitest run && npm run typecheck`
Expected: All Vitest tests PASS, 0 TS errors.

---

### Task 7: Hybrid 1:1 Hero Landmarks (Bukit Bintang, KLCC, TRX, Merdeka 118), Walkable 3D Mamak Stalls, Transit Totems, Street Micro-Decals & Full Visual Parity Verification

**Files:**
- Modify: `src/world/landmarks/bukit_bintang.ts`
- Modify: `src/world/landmarks/petronas.ts`
- Modify: `src/world/landmarks/index.ts`
- Modify: `src/world/props.ts`
- Modify: `src/ui/menus.ts` (update KLCC fast-travel vista coordinates to Jalan Ampang / NW Esplanade facing Twin Towers + Suria KLCC)
- Modify: `tools/robot.mjs` (verify new Jalan Bukit Bintang spawn, KLCC vista, dusk, night rain, mobile portrait & landscape strictly within `<= 450` / `<= 180` draw calls)

**Interfaces:**
- Consumes: Task 1's 1:1 OSM `Lot 10`, `Pavilion KL`, `Suria KLCC`, `KLCC Park` + `Symphony Lake`, `TRX`/`Merdeka 118` exact centroids, `bus_stop`/`station` props; Task 2's `world.groundY(x, z)` (`SIDEWALK_Y = 0.14`); Task 3's bloom thresholds and Jalan Bukit Bintang spawn.
- Produces:
  - Hybrid 1:1 hero landmarks aligned flush to real OSM mall footprints with zero double-wall Z-fighting or duplicate lake.
  - Batched 3D walkable KL Kopi / Mamak Stalls at all 6 `mamak`/`tapau` hubs (`2` global merged meshes: opaque + translucent drink dispensers) including apron-wearing stall uncle/abang, red plastic tables, potted palms, and sleeping ginger cat `"Oyen"`, plus a Jalan Alor roadside durian stall cluster.
  - Upgraded KL bus shelters at real OSM `bus_stop` locations (glowing ad lightboxes, route-number totem poles, green KL litter bins), `1` `InstancedMesh` of KL MRT/LRT/Monorail station entrance totems, and `1` `InstancedMesh` of road + sidewalk micro-decals (manholes, storm-drain grates, asphalt patches, yellow tactile paving).

- [ ] **Step 1: Adapt `src/world/landmarks/bukit_bintang.ts` and `petronas.ts` to hybrid 1:1 OSM footprints**

- In `src/world/landmarks/bukit_bintang.ts`:
  - **Cube 10 (`buildCube10`):** Since real 1:1 OSM `Lot 10` (`89 x 132 m`) now renders natively in emerald curtain-wall glass from Task 4, slim `buildCube10` into a precision-aligned architectural corner showcase mounted cleanly proud of Lot 10's Bukit Bintang Crossing corner: the sculpted dark-bezel curved emerald LED media wall, corner double-height anodized colonnade canopy, and brushed-gold `"CUBE 10"` corner crown fascia (eliminating redundant full-box overlap and zero Z-fighting!).
  - **Bintang Pavilion (`buildBintangPavilion`):** Since real 1:1 OSM `Pavilion KL` (`349 x 199 m`) now renders natively in warm travertine stone from Task 4, mount the monumental fluted entrance columns, cantilevered dark-bronze canopy, granite Spanish Steps, `"BINTANG PAVILION"` fascia, and sculpted 3-tier Crystal Lotus Fountain cleanly on Pavilion's real Jalan Bukit Bintang frontage plaza (anchored at `SIDEWALK_Y = 0.14`).
  - Raise `buildBukitBintangCorner` and `buildJalanAlorArch` bases cleanly to `SIDEWALK_Y = 0.14` (keeping road arch pillars on sidewalks clear of asphalt!).
- In `src/world/landmarks/petronas.ts`:
  - Keep the 452 m 8-pointed Rub el Hizb **Petronas Twin Towers** + double-deck Skybridge + twin spires rising cleanly out of real 1:1 OSM `Suria KLCC` (removing the tiny `130 x 85 m` oval substitute podium and retiring the fake duplicate `lake` at `z = +74` so real 1:1 OSM `Suria KLCC`, `Menara Maxis`, and `KLCC Park` + `Symphony Lake` shine natively!).
  - Refine `steelMat` shader on the Twin Towers for crisp brushed stainless-steel spandrel flutes, deeply reflective silver-azure glazing catching sky IBL, and clean bloom-catching dusk/night spire uplighting.
  - Add animated Symphony Lake fountain plumes positioned on the real OSM Symphony Lake basin (`KLCC Park` SE of Suria KLCC) so the park side is alive too!
- In `src/ui/menus.ts`:
  - Update the KLCC fast-travel point to **Jalan Ampang / NW Esplanade** (exact drivable road point facing SE cleanly across the plaza toward Suria KLCC and both full 452 m Petronas Twin Towers with Menara Maxis flanking!) and verify zero clipping.

- [ ] **Step 2: Build walkable 3D KL Mamak/Kopi Stalls, Bus Shelter Lightboxes, Transit Station Totems & Street Micro-Decals in `src/world/props.ts`**

- Anchor every sidewalk prop (streetlamps, traffic light poles, bus shelters, bollards, guardrails, mamak stalls, station totems) on `world.groundY(x, z)` (`0.14` sidewalks) and lift night streetlamp light pools to `groundY + 0.018` so they glow warmly across raised granite/brick sidewalks!
- **Walkable 3D Kopi / Mamak Stalls (`2` merged static meshes total across all 6 `mamak`/`tapau` hubs):**
  - Merge all opaque geometry (striped green-white / red-white canopy, tiled counter, stainless roti-canai griddle, parody fascia signboard from a crisp 6-row canvas atlas `"KEDAI KOPI PAK MAT"` / `"MAMAK SIMPANG 24J"` / `"ALOR WOK"` / `"KOPI KAMPUNG BARU"` / `"KOPITIAM PETALING"` / `"CHANGKAT NIGHT STALL"`, apron-wearing stall uncle/abang figure behind the counter, red plastic tables & stools, potted tropical plants, curled-up sleeping ginger cat `"Oyen"`, plus a Jalan Alor roadside durian stall awning & basket cluster) into **1 merged opaque mesh**, and all colorful translucent drink dispensers (teh tarik amber, sirap bandung pink, milo chocolate) into **1 merged translucent mesh**!
  - Position each stall cleanly on the raised sidewalk adjacent to its `HubSpot` coordinate (clear of road asphalt and building interiors!).
- **Upgraded Bus Shelters + Green KL Litter Bins:** Place shelters at real OSM `bus_stop` locations (falling back to major corridors where unmapped), adding a vertical glowing ad lightbox (`"TEH TARIK KAW"`, `"VISIT KL"`, `"ROTI CANAI 24J"`), Malaysian bus-stop route-number totem pole, and green cylindrical KL roadside litter bin merged right into the shelter frame geometry (`0` extra draw calls!).
- **KL Transit Station Entrance Totems (`1` `InstancedMesh`):** Place clean modern MRT / LRT / Monorail entrance totems (`M` / `LRT` / `MR` emblem pillar) at real OSM `station` locations across KL.
- **Street Micro-Decals (`1` `InstancedMesh`):** Use a `512x512` 2x2 canvas decal atlas (cast-iron round manhole cover, kerbside storm-drain grate, subtle dark tar asphalt patch, yellow tactile crossing paving strip) instanced across Bukit Bintang, Jalan Alor, and KLCC (`y = 0.042` road / `0.146` sidewalk, `polygonOffset`, `depthWrite: false`).
- **Mobile Additive Glow Sprites (`1` `InstancedMesh` on `q = 'low'` only):** Soft radial warm-amber sprite on visible streetlamp heads at dusk/night so mobile glows warmly without `UnrealBloomPass`.

- [ ] **Step 3: Update `tools/robot.mjs` and run full automated + visual parity verification**

- Update `tools/robot.mjs` so:
  - Shot `02-bb-ride-day.png` captures the new Jalan Bukit Bintang boulevard spawn at `15.75` afternoon.
  - Add a Dusk shot (`18.75`, `03b-bb-dusk-bloom.png`) and closeup Mamak/Shopfront shot (`04b-mamak-shopfront.png`) alongside Night Rain (`04-bb-night-rain.png`), KLCC Skyline (`05-klcc-skyline.png`), Bengkel (`06-bengkel-turntable.png`), Mobile Portrait (`07-mobile-portrait.png`), and Mobile Landscape (`08-mobile-landscape.png`).
  - Strictly assert `drawCalls <= 450` / `triangles <= 2,500,000` on desktop and `drawCalls <= 180` / `triangles <= 600,000` on mobile portrait and landscape, `0` console/page errors, `0` HUD overlaps.
- Run full test and build suite:
  - `cd /Users/marcus/Projects/rempit-kl && npx vitest run`
  - `cd /Users/marcus/Projects/rempit-kl && .venv-world/bin/pytest tests/test_world_builder.py -v`
  - `cd /Users/marcus/Projects/rempit-kl && npm run typecheck && npm run build`
  - Check `du -sh dist` `< 20 MB`, `du -sh public/world` `< 2.8 MB`, `du -sh public/scan` `< 7.5 MB`.
- Run `npm run preview -- --port 5181` (background daemon) + `node tools/robot.mjs http://localhost:5181 /tmp/rempit-verify-v3`, visually inspect EVERY single generated PNG via `read_file` side by side against the `busdriver.sg` trailer frames, fix any visual defect found, and stop the preview server when clean!
