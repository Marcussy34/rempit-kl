# Rempit KL: Visual Parity & 1:1 Kuala Lumpur Realism Overhaul Design

**Date:** 2026-12-29
**Status:** Ready for Owner Approval (Builder Check Completed & Resolved)
**Approach Selected:** Approach A (Full Visual Stack Overhaul + 1:1 KL OSM Map Upgrade + Hero KL Corridor Polish)

---

## 1. Intent and Why

Rempit KL already has complete core gameplay (5-speed kapcai riding, lane-splitting, traffic, pedestrians, AES cameras, 3-star Polis chases, on-foot dismount, mamak hubs, sprint, tapau deliveries, photo hunt, audio, and bilingual HUD), but visually it still reads as a rough prototype rather than a real Kuala Lumpur street game.

Comparing our screenshots ([bukit-bintang-day.jpg](../../screenshots/bukit-bintang-day.jpg) and [klcc-skyline.jpg](../../screenshots/klcc-skyline.jpg)) directly against frames from the `busdriver.sg` X launch trailer (`zeyu1337/status/2136738328385053095`) exposed six structural causes:

1. **Sunken, broken street-to-building ground geometry:** Narrow 2.1 m sidewalks sit below asphalt (`0.008 m`), leaving huge dark empty voids around KLCC and Bukit Bintang; asphalt looks blue-tinted and blotchy; road markings overlap messily inside junctions; and wide landmark suppression circles (`95 m` around KLCC) deleted real neighboring OSM buildings.
2. **Harsh lighting and zero post bloom:** Raw ACES output with cool dark shadows and no glow pass makes headlights, brake lights, streetlamps, signs, and tropical daylight look flat.
3. **Cloned facades and flat 2D shopfronts:** One shared curtain-wall glass texture turns KLCC into identical striped boxes, and ground-floor shops are flat painted rectangles with zero recessed 3D depth or Malaysian street signage.
4. **Small, muddy trees:** 6 m dark tree blobs sit far back from roads instead of 12 to 15 m overarching tropical rain trees casting crisp dappled leaf shadows onto sunlit asphalt.
5. **Toy-like rider, mannequin pedestrians, and floating vehicles:** Spherical shoulder joints pop out on the rider; pedestrians look like featureless beige cylinders; traffic cars lack dark ground contact shadows; and the on-foot avatar is built from primitive boxes.
6. **Weak spawn framing and sparse street life:** Spawning diagonally on the crossing box aims straight into a grey Monorail girder instead of framing a deep sunlit Kuala Lumpur boulevard with walkable mamak/kopi stalls and local character.

This overhaul fixes all six structural causes across the shared rendering pipeline and upgrades the OSM compiler so Kuala Lumpur feels genuinely 1:1 in street layout, building footprints, multi-part tower heights, sidewalks, bus stops, and iconic landmarks on both desktop and phones.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **True 1:1 real-life KL layout and massing:** Real OSM roads, lanes, one-ways, flyovers, Monorail, rivers, parks, pedestrian plazas, continuous block sidewalks, `building:part` 3D stepped tiers, hybrid 1:1 OSM podiums + exact-centroid hero towers/frontages, real `highway=bus_stop` positions, real `natural=tree` spots, real transit station totems, and real named POIs within the 3.7 x 3.5 km KL core.
- **Street-level visual parity with the `busdriver.sg` trailer:** Sunlit warm tropical daylight and dusk/night mood, soft aerial haze, subtle selective bloom on desktop (glow sprites on mobile), neutral warm charcoal tarmac with subtle grates/manholes/patches and thin lane markings, raised tiled granite/brick sidewalks right up to building walls, 4 varied architectural styles packed into 2 draw-call-safe chunk materials, real 3D recessed ground-floor shopfronts with lit interiors and varied Malaysian signboards, overarching 12 to 15 m rain trees casting crisp dappled leaf shadows, natural sculpted rider/pedestrians/cars with contact shadows, and walkable 3D roadside kopi/mamak stalls.
- **Unmistakable Kuala Lumpur hero framing:** Spawn along real one-way Jalan Bukit Bintang framing a deep boulevard vista toward Lot 10 (Cube 10), Bukit Bintang Crossing, and the overhead Monorail; overhaul KLCC so 1:1 Suria KLCC, Menara Maxis, real OSM KLCC Park & Symphony Lake, and full 452 m Petronas Twin Towers read cleanly with zero empty asphalt wasteland.
- **Cross-device stability:** Preserve all working gameplay, physics, audio, HUD, tests, and smooth mobile playability (`q=low` portrait & landscape).

### Non-Goals
- No WebGPU rewrite (keep universal Three.js WebGL2 `WebGLRenderer`).
- No Google Photorealistic 3D Tiles or paid map APIs (photogrammetry melts up close at street level, costs money, and breaks offline static hosting).
- No external `.glb` model packs, React runtime HUD, WASM physics, or backend server.
- No copying of code, shaders, or assets from `zeyu2001/busdriver.sg` (`license: null`). Every shader, geometry generator, and texture is clean-room original code.
- No new gameplay modes or economy rewrites beyond dressing existing `mamak`/`tapau`/`bengkel` hubs with real 3D stalls and props.

### Anti-Goals (Immediate Rejection Criteria)
- Any empty flat dark ground slab visible between road kerbs and building walls in Bukit Bintang, Jalan Alor, or KLCC.
- Identical cloned window grid wallpaper across adjacent KLCC towers.
- Protruding spherical shoulder or elbow balls on the rider, or featureless naked-looking mannequin pedestrians standing in traffic lanes.
- Overlapping thick yellow crossing hatches clashing with lane centerlines.
- Exceeding hard performance or download budgets on desktop or mobile (`<= 450` / `<= 180` draw calls).
- Real corporate logos, official PDRM crests, gore, or jokes mocking race or religion.

---

## 3. Hard Constraints and Budgets

- **Desktop (`q = 'high'`):** `<= 450` draw calls (full frame including shadows and post passes), `<= 2.5M` triangles, 60 fps target, `2048x2048` `PCFShadowMap` (`shadowSpan = 120`), `EffectComposer` + `RenderPass` + `UnrealBloomPass` + `OutputPass`.
- **Mobile (`q = 'low'`):** `<= 180` draw calls hard cap (target `<= 168` for headroom), `<= 600k` triangles, 30+ fps target, `1024x1024` `PCFShadowMap` (`shadowSpan = 48`, kept tight to prevent shadow-pass draw-call growth), direct `renderer.render()` with zero extra post-processing FBO passes (using lightweight instanced additive glow sprites for headlights, taillights, and lamps).
- **Per-chunk draw-call discipline:** Keep **strictly 2 chunk wall materials** (`glassMat` + `plasterMat`) plus `roofMat`/`zincMat`/`neonMat` so Pillars 4 and 7 add **zero extra draw calls per chunk**. All new global layers must batch aggressively: road + sidewalk decals in `1` `InstancedMesh`, vehicle + bike contact shadows in `1` `InstancedMesh`, pedestrian contact shadows in `1` `InstancedMesh`, mobile glow sprites in `1` `InstancedMesh`, mobile tree dapple shadows in `1` `InstancedMesh`, all 6 mamak/tapau stalls merged into `2` static meshes (opaque + translucent dispensers), and all KL transit station totems in `1` `InstancedMesh`.
- **Sampler cap:** Every building/actor material strictly `<= 5` texture samplers; ground `baseMat` strictly `<= 10` texture samplers (safe on mobile WebGL2).
- **Static payload:** Total `dist/` `< 20 MB` (target `~10 to 13 MB`); `public/world/` (`city.bin` + `blocks.bin`) `< 2.8 MB`; `public/scan/` `< 7.5 MB`.
- **Coordinates & vertical datum:** `1 unit = 1 metre`, `+x` east, `+z` south, `+y` up, models face `+z`, left-hand Malaysian traffic, origin `(0, 0)` = Bukit Bintang Crossing (`lat 3.1466, lon 101.7113`). Elevation datum: ground road asphalt = `0.00 m` (visual ribbons `0.015..0.035 m`), parks = `+0.10 m`, raised sidewalks and plazas = `+0.14 m`, rivers = `-1.20 m`, elevated bridges = `deckY`.
- **Shader & GPU hygiene:** Every custom `ShaderMaterial` includes `#include <tonemapping_fragment>` and `#include <colorspace_fragment>`. Every created geometry, material, texture, `InstancedMesh`, and `RenderTarget` disposes cleanly. Use `THREE.PCFShadowMap` only.
- **Naming & tone:** Real public street, district, transit station, and civic landmark names plus plain `"POLIS"` text; fictional local-sounding names for commercial malls, shops, and delivery apps (`Cube 10`, `Bintang Pavilion`, `TapauNow`, `Restoran Maju 24J`, `Kedai Kopi Pak Mat`, `Klinik Bintang`, `Kedai Kain Aminah`, etc.).
- **Punctuation rule:** Zero em dashes (`U+2014`), en dashes (`U+2013`), or fake double hyphens (`--`) in code comments, docs, or UI copy.

---

## 4. Approaches Considered

1. **Approach A (Selected): Full Visual Stack Overhaul + 1:1 KL OSM Map Upgrade + Hero KL Corridor Polish.**
   Upgrade the offline OSM compiler for genuine 1:1 layout and massing (`building:part`, continuous raised sidewalks, real bus stops/trees/stations/POIs, hybrid 1:1 OSM podiums + exact-centroid hero towers) and overhaul every shared visual system (ground/streets, warm lighting + selective bloom, 4 architectural families packed into 2 chunk materials + 3D recessed ground-floor shopfronts, overarching rain trees with dappled shadows, sculpted rider/pedestrians/traffic with contact shadows, and walkable KL roadside stalls + cinematic spawn and KLCC vista).
   *Trade-off:* Structured 7-task visual rebuild, but every shared system lifts the entire 3.7 x 3.5 km city at once while preserving all existing gameplay and phone compatibility.
2. **Approach B (Rejected): Single-Block 400 m Showcase Vertical Slice First.**
   Limit the visual overhaul to one Bukit Bintang + Jalan Alor block before upgrading KLCC or shared city shaders.
   *Trade-off:* Nearly all visual defects live in shared city systems (`chunk.worker.ts`, `ground.ts`, `buildings.ts`, `flora.ts`, `sky.ts`, `actors/`), so splitting off KLCC and outer streets adds rework without saving much effort.
3. **Approach C (Rejected): WebGPU Rewrite (`BikeNYC` Style) or Google 3D Tiles.**
   Switch to WebGPU with live GTAO, or stream Google Photorealistic 3D Tiles.
   *Trade-off:* WebGPU breaks reliable iOS Safari and mid-range Malaysian Android phones; Google 3D Tiles require paid API keys, bloat downloads past 100 MB, and melt into blurry photogrammetry blobs at street level. The `busdriver.sg` trailer proves plain WebGL2 + 1:1 OSM + procedural craft hits the target visual bar cleanly.

---

## 5. Technical Design

### Pillar 1: 1:1 Kuala Lumpur OSM Map Upgrade (`tools/world/fetch_osm.py`, `tools/world/build.py`, `tools/world/config.py`, `src/core/types.ts`)

1. **Expanded Overpass Fetch (`fetch_osm.py`):**
   Add queries inside the existing `BOUNDS_GEO` (`3.7 x 3.5 km` KL core) for:
   - `way["building:part"]` and `relation["building:part"]` (real stepped podiums, setbacks, and tower tiers with `height`, `min_height`, `building:colour`, `building:material`, `roof:shape`).
   - `way["highway"~"pedestrian|footway"]["area"="yes"]` and `way["place"="square"]` (real pedestrian plazas such as Bukit Bintang walkways, KLCC Esplanade, Dataran Merdeka approaches).
   - `node["highway"="bus_stop"]` and `node["railway"~"station|stop"]` (real KL bus stop shelter positions and Monorail/LRT/MRT station entrances).
   - `node["natural"="tree"]` (real mapped KLCC Park, Bukit Nanas, and boulevard tree anchors).
   - `node["shop"]`, `node["amenity"~"restaurant|cafe|fast_food|clinic|pharmacy|bank"]` (real ground-floor commercial density markers so recessed shopfronts activate where real KL shops exist).
2. **1:1 Compilation (`build.py`), Anchor Alignment (`config.py`), & Data Contract (`types.ts`):**
   - **Exact OSM landmark centroids (`config.py`):** Align `trx` (`The Exchange 106` real OSM centroid `~ (828, 532)`) and `merdeka_118` (`Merdeka 118` real OSM centroid `~ (-1171, 537)`) onto their exact real-life coordinates so custom towers never clip into restored real neighboring buildings (`Kimpton Naluria`, TRX neighboring towers).
   - **Hybrid 1:1 OSM podium + exact-footprint hero replacement:**
     - Suppress **only exact OSM footprints** of freestanding custom hero towers and civic monuments: `Petronas Tower 1 & 2` tower shafts (tall parts `h > 45 m` inside the twin-tower footprints), `KL Tower`, `Merdeka 118`, `TRX Exchange 106`, `Sultan Abdul Samad`, and `MR6 Bukit Bintang` station footprint (owned by `monorail.ts`).
     - Keep the full real 1:1 OSM `building:part` podium footprints of **Suria KLCC (`242 x 230 m`)**, **Lot 10 (`89 x 132 m`)**, and **Pavilion KL (`349 x 199 m`)** rendered and colliding at 1:1 real-life scale (tagged with matching architectural styles so Lot 10 renders in dark-emerald glass, Pavilion KL in warm travertine, and Suria KLCC in brushed silver-glass curtain wall), and preserve every real neighbor (`Menara Maxis`, `Public Bank`, `Starhill`, `Fahrenheit 88`, `Sungei Wang`, `KLCC Convention Centre`) untouched!
     - Mark exact suppressed OSM footprints (`heroSuppressed: true` or omit them during `build.py` while registering compact custom colliders for freestanding hero towers in `world.ts`) so visual geometry and physics colliders always match 1:1.
   - **Building parts & metadata:** Extend `BuildingFootprint` with optional `minH?: number`, `color?: string`, `material?: string`, `roofShape?: string`, and `hasShops?: boolean`. When an OSM building contains `building:part` children covering `>= 50%` of its footprint, emit those `building:part` polygons (preserving `minH` and `h`) instead of flattening the building to one box.
   - **Continuous urban sidewalk aprons (zero dark voids):** Per chunk, compute the union of ground-level drivable road buffers (`width * 0.5`) plus water and park polygons, and subtract it from the chunk's urban ground envelope (covering all non-road land around roads, plazas, and buildings). Emit clean simplified sidewalk polygons (`0.45 m` tolerance) so raised paved sidewalks seamlessly meet every kerb, park border, and building wall with zero barren dark voids.
   - **Road-junction setbacks (`sa`, `sb`):** Compute per-edge junction mouth setbacks (`sa`, `sb` in metres from the widest crossing edge at nodes `a` and `b`) and include `sa?: number`, `sb?: number` on `RoadSegment` and `RoadEdge` so lane dashes, edge lines, yellow kerbs, and stop bars terminate cleanly at intersection mouths.
   - **Real bus stops, trees, and stations:** Emit `{ kind: 'bus_stop' | 'tree' | 'station', x, z, heading, name? }` into chunk `props` (snapping bus stops to nearest ground road edge kerb, and deduplicating stations within 35 m).
   - **Size control:** Keep `city.bin + blocks.bin` strictly `< 2.8 MB` combined and maintain full `tests/test_world_builder.py` coverage plus new tests for `minH`, `sa/sb`, continuous sidewalks, and exact footprint suppression.

### Pillar 2: Raised Paved Sidewalks, Neutral Tarmac, Street Micro-Decals, Elevation Datum & Clean Intersections (`src/world/chunk.worker.ts`, `src/world/ground.ts`, `src/world/world.ts`, `src/world/scans.ts`, `tools/scans.py`)

1. **Unified Vertical Elevation Datum (`world.ts`, `bike.ts`, `chunk.worker.ts`):**
   - `SIDEWALK_Y = 0.14`, `PARK_Y = 0.10`, `ROAD_Y = 0.0`, `RIVER_Y = -1.20`.
   - `world.groundY(x, z, curY)` returns: `deckY` on elevated bridges, `RIVER_Y` in rivers, `0.0` on ground roads (`nearestEdge` within `edge.width * 0.5 + 0.15`), `0.10` inside park polygons, and `0.14` on raised sidewalks/plazas.
   - `bike.ts` rides smoothly up and down the `0.14 m` kerb using smooth vertical damping (letting riders park at mamak stalls or hop kerbs naturally without invisible barriers or sinking tires).
   - All ground props, streetlamp pools (`groundY + 0.015`), hub rings (`groundY + 0.018`), mamak stalls, bus shelters, tree planters, pedestrians, and on-foot avatars anchor directly on `world.groundY(x, z)`. Update `groundY` expectations in `tests/world.test.ts` and `tests/foot_jobs.test.ts` to cover road (`0`) and sidewalk (`0.14`) datums explicitly.
2. **Raised Continuous Sidewalks & Kerbs (`chunk.worker.ts`, `ground.ts`):**
   - Extrude chunk `sidewalks` at `y = +0.14 m` with crisp `0.14 m` kerb walls dropping to `y = -0.02 m` along road borders, and raise `parks` cleanly to `y = +0.10 m` so lawns sit neatly inside sidewalk kerb edging instead of sinking below asphalt.
   - Lift `baseMat` paving tones into warm sunlit creamy-grey granite flagstones (`#c8c2b6`) blended with warm KL interlocking brick walkways (`brick_pave`) along Bukit Bintang and heritage streets, plus subtle contact AO near `y = 0.14..0.45 m` building bases.
   - Add up to 2 optional CC0 Poly Haven scans via `tools/scans.py` if total `public/scan/` stays `< 6.5 MB` (e.g., clean light granite flagstone tiles and cleaner medium-grain asphalt).
3. **Smooth Neutral Asphalt, Clean Junctions & Signalized Zebra Crossings (`chunk.worker.ts`, `ground.ts`, `world.ts`):**
   - Re-tune `roadMat` UV tiling from `0.14` (blotchy) to `0.30` with neutral warm charcoal (`#46494f`, zero blue cast), subtle lane-center tire wear, and kerbside gutter shading.
   - Terminate all lane dashes and edge markings strictly at `sa` / `sb` setbacks so **zero lane lines cross through any intersection**. Draw crisp thin `0.11 m` off-white dashes (`#e6e2d8`), thin `0.12 m` Malaysian yellow kerb lines on major arteries, solid white stop bars at `sa` / `sb`, and **clean visual zebra crosswalk stripes** at every signalized intersection arm right behind each stop bar!
   - Expose signalized zebra crossing segments in `world.ts` (`crossings` query derived deterministically from `city.signals` + incident edges + `sa`/`sb`) so pedestrians cross exclusively on real painted zebras synced to `world.signalState`.
   - Clean up `buildBukitBintangCrossing` in `ground.ts` with restrained weathered yellow paint (`#d9a524`) and crisp non-overlapping diagonal scramble stripes aligned cleanly to the real intersection.
4. **Batched Street Micro-Decals (`props.ts`):**
   - Add **1 batched `InstancedMesh`** using a compact 2x2 canvas decal atlas (`polygonOffset`, `alphaTest: 0.2` or soft transparent fade) placing cast-iron manhole covers, kerbside storm-drain grates, subtle asphalt repair patches, and crossing yellow tactile paving strips across Bukit Bintang, Jalan Alor, and KLCC (`+1` draw call total).

### Pillar 3: Warm Tropical Lighting, Aerial Haze & Selective Post-Processing (`src/world/sky.ts`, `src/world/post.ts`, `src/main.ts`)

1. **Luminous Tropical Daylight, Dusk & Night Mood (`sky.ts`):**
   - Set default time to `15.75` (warm golden-cream KL afternoon sun casting angled crisp dappled tree shadows across streets without dark canyon collapse).
   - Warm lighting balance: cream sun (`#fff1d4`, intensity `2.85`), airy sky-blue + warm-granite hemisphere bounce (`sky #9ecaff`, `ground #8c7b68`, intensity `1.32`) so shaded building walls and sidewalks read creamy warm-grey instead of cold blue.
   - Soft aerial perspective fog (`FogExp2`, pale tropical azure `#c6d9ea` by day, warm lilac-rose `#6b5068` at dusk, deep indigo `#14192b` at night) fading distant KL skyline towers smoothly like the `busdriver.sg` trailer.
   - Strong wet-road night specular boost during Monsoon Rain (`roughness -> 0.08`, richer IBL + warm streetlight reflections on damp asphalt).
2. **Selective Post-Processing Pipeline (`src/world/post.ts`, wired in `src/main.ts`):**
   - Export `createPostPipeline(renderer, scene, camera, quality)` with `render()`, `resize(w, h)`, and `dispose()`.
   - On **`q = 'high'` (desktop):** `EffectComposer` (half-float MSAA `WebGLRenderTarget`) -> `RenderPass` -> `UnrealBloomPass` -> `OutputPass`, tuned dynamically by `G.uNight`: daytime (`threshold: 1.05, strength: 0.16, radius: 0.35`), dusk/night (`threshold: 0.82, strength: 0.36, radius: 0.52`).
   - On **`q = 'low'` (mobile):** Direct `renderer.render(scene, camera)` with zero extra FBO passes; pair with **1 global `InstancedMesh`** of lightweight additive light-halo glow sprites on active headlights, brake lights, and streetlamp heads so phones stay 30+ fps and luminous at dusk/night.
   - **Accurate draw-call accounting (`main.ts`):** Set `renderer.info.autoReset = false`, call `renderer.info.reset()` at frame start before rendering, and report full-frame `renderer.info.render.calls` and `triangles` in `window.__game.stats()` (verifying `<= 450` desktop including post passes and `<= 180` mobile!).

### Pillar 4: Four Architectural Facade Families + Real 3D Recessed Ground-Floor Shopfronts in 2 Chunk Materials (`src/world/buildings.ts`)

1. **Four Distinct Architectural Styles Packed into 2 Chunk Materials (`<= 4` Samplers Each, Zero Extra Draw Calls Per Chunk):**
   - **`glassMat` (2 distinct glass tower families in 1 material):** Generate a `1024x1024` 2-band (or `2048x1024` desktop / `1024x512` mobile) dual-style curtain-wall PBR atlas (`map`, `normalMap`, `roughnessMap`, `emissiveMap`) + tiny `onBeforeCompile` fractional UV wrapping driven by a per-vertex `aStyle` attribute (`0` = Wisma Atria / Menara Maxis diagonal-and-vertical high-contrast reflective glass; `1` = TRX / KLCC horizontal brushed-silver spandrel & recessed floor-ledge glass). Modulate each tower's tint via OSM `bld.color` or deterministic KL tower palettes so neighboring KLCC towers never look cloned!
   - **`plasterMat` (Stone Commercial + Heritage Shophouse + 3D Recessed Shop Interior + Concrete/HVAC in 1 vertical-banded PBR atlas):** Pack 6 crisp horizontal-repeating bands (`1024x2048` desktop / `512x1024` mobile, 4 samplers total):
     1. `BAND_SHOP_INTERIOR`: 4 varied warm-lit 3D-perspective KL retail room interiors (kopitiam counter & tables, convenience store shelves, retail display racks, clinic/optician lobby) for recessed ground-floor shop backs!
     2. `BAND_STONE_COMMERCIAL`: Warm sunlit limestone/travertine office & mall facades with deep shadowed window reveals and projecting concrete sunshade ledges (`busdriver.sg` `00:12` & `00:24` look!).
     3. `BAND_SHOPHOUSE`: Malaysian pastel shophouse upper stories (`ochre, sage, coral, cream, mint`) with colonial pilasters, louvered wooden shutters, and wall-mounted split AC condensers.
     4. `BAND_KAMPUNG_TIMBER`: Warm painted timber planks and shutters for Kampung Baru houses.
     5. `BAND_CONCRETE`: Clean architectural stucco, colonnade piers, lintels, parapets, and party walls.
     6. `BAND_HVAC`: Louvered mechanical penthouses and chiller units.
   - Honor real OSM `bld.minH` (so elevated podium bridges and multi-tier `building:part` setbacks float/step accurately at 1:1 real heights!) and style Lot 10 (`emerald` tint), Pavilion KL (`warm travertine`), and Suria KLCC (`silver-glass`) faithfully on their 1:1 OSM footprints!
2. **Real 3D Recessed Ground-Floor Shopfronts (`kaki lima` Depth, Zero Extra Chunk Draw Calls):**
   - On street-facing ground-floor edges (`y = 0..4.4 m`, length `>= 4.5 m`) of commercial, mall, shophouse, Bukit Bintang, Jalan Alor, Heritage, and `hasShops` buildings:
     - Build **real 3D structural colonnade piers** (`0.55 m` deep pillars spaced every `4.5 to 6.0 m`), an overhead fascia lintel beam (`y = 3.55..4.4 m`), and push the shopfront glass & interior backdrop **inward `0.55 m`** using `BAND_SHOP_INTERIOR` on `plasterMat`!
     - Mount crisp individual 3D fascia signboards (`signAtlas` expanded to 24 local parody/generic KL shop names: `RESTORAN MAJU 24J`, `KEDAI KOPI AH SENG`, `KLINIK BINTANG`, `FARMASI CERIA`, `KEDAI MOTOR PAK DIN`, `KEDAI KAIN AMINAH`, `OPTIK SENTRAL`, `ROTI CANAI MAJU`, `PASAR MINI 88`, `ALOR WOK`, `SATE BINTANG`, `TAPAU NOW`, `TUISYEN CERDIK`, `DOBI EXPRESS`, `KEDAI BUKU KL`, `BAK KUT TEH ALOR`, etc.) on the lintel via `neonMat`, plus sloped fabric/corrugated shop awnings (`zincMat`).
     - On `q = 'low'` (mobile), emit full 3D recessed bays inside the inner priority chunks (`|cx| <= 1, |cz| <= 1`) and lightweight flush bays further out to protect triangle budgets (`<= 600k`).

### Pillar 5: Grand Overarching Tropical Rain Trees & Dappled Leaf Shadows (`src/world/flora.ts`, `tools/scans.py`)

1. **Monumental KL Rain Trees (12 to 15 m Tall) with Tree Planter Pits:**
   - Rebuild `buildRainTrunkGeo()` and `buildRainCanopyGeo()` at mature Samanea saman boulevard scale: gnarled flared bark trunk rising to `3.6 m`, splitting into 5 wide arching boughs extending `4.5 to 6.5 m` outward (overhanging sidewalks and kerb lanes cleanly above `4.8 m` clearance!).
   - Integrate a square granite-kerb + dark iron-grate **tree planter base** directly into the lower trunk mesh (or shared trunk geometry) so street trees root cleanly into the `+0.14 m` tiled sidewalk with **zero extra draw calls**.
   - Place roadside trees closer to kerbs (`road.width * 0.5 + 1.65 m` where sidewalk width allows, honoring real OSM `tree` props first while respecting signal sightlines).
2. **Crisp Dappled Leaf Shadows (Desktop Real Shadow Pass + Mobile Fast Dapple Decal):**
   - Upgrade `gen_rain_leaves()` in `tools/scans.py` into a sharper, airier bipinnate tropical branch sprig with **35 to 45% open sky gaps** between smaller leaflets.
   - Lift canopy vertex shading to sunlit olive-emerald tops (`#9ec45a` -> `#688f3c`) and warm shaded undersides (`#3c5728`) with soft backlit sun translucency via `onBeforeCompile`.
   - **Desktop (`q = 'high'`):** Attach a custom `MeshDepthMaterial` with `alphaMap: scans.leaves.alphaMap` and `alphaTest: 0.48` to `rainCanopies` (`castShadow = true`) so Three.js `PCFShadowMap` casts real lace-like dappled leaf shadows across sunlit asphalt and sidewalks!
   - **Mobile (`q = 'low'`):** Keep `castShadow` on solid trunks only (protecting mobile TBDR GPU early-Z) and add **1 batched `InstancedMesh`** of soft dappled-leaf shadow decal quads aligned gently with `-G.uSunDir` at `groundY + 0.012` under nearby street trees -> lush dappled boulevard shade at `+1` draw call and near-zero mobile GPU cost!

### Pillar 6: Sculpted Rider, Malaysian Pedestrians, Grounded Traffic & Contact Shadows (`src/actors/kapcai.ts`, `src/actors/peds.ts`, `src/actors/fleet.ts`, `src/game/peds.ts`, `src/game/foot.ts`)

1. **Seamless Sculpted Rider & Grounded Kapcai (`kapcai.ts` & `foot.ts`):**
   - **Eliminate exposed ball joints:** Remove the protruding `jointInst` shoulder/elbow spheres; tuck wider tapered shoulder sleeves cleanly inside the sculpted deltoid contour of the jacket (`rTop = 0.062`) with smooth elbow sleeve transitions.
   - **Natural posture & commuter detail:** Add a natural `16 deg` forward riding lean in normal ride (blending smoothly into Superman aero tuck), a compact matte dark commuter sling bag/backpack across the jacket back, a dual-tone sport full-face helmet with rear aero spoiler & smoked visor, and +12% fuller kapcai rear fender/seat/tire silhouette so the bike reads substantial and grounded from chase view.
   - **Contact shadow & bloom lights:** Add a soft dark radial contact shadow quad right beneath the bike (`y = 0.025 m`), subtle forward headlight ground cone, and bloom-triggering brake-light intensity (`> 1.4` when braking/night).
   - **On-foot rider avatar (`foot.ts`):** Replace boxy `makeRiderAvatarGeo()` with a clean sculpted articulated walking avatar matching the jacket, tapered denim jeans, sneakers, natural stride swing, and casual dark hair/cap.
2. **Dressed Malaysian Pedestrians & Signalized Crossing Pathing (`actors/peds.ts`, `game/peds.ts`):**
   - Upgrade pedestrians with varied authentic KL streetwear silhouettes (collared/striped shirts, baju kurung / batik longer skirts, office slacks, shorts, optional backpacks/totes, natural skin tones, dark hair & colorful tudung/hijab styles) and **1 `InstancedMesh` of soft ground contact shadow ovals** under their feet.
   - Update `game/peds.ts` so ambient pedestrians walk cleanly along raised sidewalks (`y = world.groundY(x, z) = 0.14 m`) and **only cross roads on painted signalized zebra crossings** (waiting on the kerb when the signal is red, stepping down cleanly onto road asphalt `y = 0.02 m` when green).
3. **Grounded Malaysian Traffic & Polis Fleet (`fleet.ts`):**
   - Add **1 `InstancedMesh`** of soft dark ground contact shadow quads sized per vehicle (`y = groundY + 0.028 m`) so Myvis, Sagas, Taxis, Buses, Vans, and Polis patrol units look planted on asphalt.
   - Sharpen metallic clearcoat/IBL reflections, add crisp rear license plates (`WKL`/`VKL`/`POLIS`), and raise headlight/brake/siren emissives above bloom threshold on desktop + attach to the mobile additive glow-sprite `InstancedMesh` on `q=low`!

### Pillar 7: Cinematic Spawn Vista, Hybrid 1:1 Hero Landmarks & Walkable KL Street Life (`src/main.ts`, `src/world/landmarks/`, `src/world/props.ts`)

1. **Jalan Bukit Bintang Boulevard Spawn (`main.ts`):**
   - Move default spawn onto real OSM one-way **Jalan Bukit Bintang** (`edge 3755` / `5477`, `x = 68, z = -68, heading = -0.90` rad SW, verified clear on asphalt).
   - Frame 1 showcases a deep sunlit KL boulevard canyon stretching ~95 m down Jalan Bukit Bintang toward Bukit Bintang Crossing: wide raised granite/brick sidewalks on both flanks, real 3D recessed KL shopfronts with varied local signboards and awnings, towering overarching rain trees casting dappled leaf shadows across clean charcoal tarmac, real 1:1 Lot 10 (`Cube 10`) emerald corner media wall and the gliding overhead KL Monorail cleanly framing the mid-ground skyline, and Malaysian traffic flowing naturally with the player!
   - Tune default chase camera (`height = 1.92`, `backDist = 4.25`, `lookY = 1.25`) for balanced horizon and streetscape framing.
2. **Hybrid 1:1 Hero Landmarks (`landmarks/bukit_bintang.ts`, `landmarks/petronas.ts`, `landmarks/trx.ts`, `landmarks/merdeka118.ts`):**
   - **Lot 10 (`Cube 10`):** Keep real 1:1 OSM Lot 10 (`89 x 132 m`) massing rendered in emerald architectural glass, and mount our sculpted curved dark-bezel corner LED media screen, corner colonnade canopy, and `"CUBE 10"` fascia cleanly onto its Bukit Bintang Crossing corner!
   - **Pavilion KL (`Bintang Pavilion`):** Keep real 1:1 OSM Pavilion KL (`349 x 199 m`) massing rendered in warm travertine stone, and mount our monumental fluted entrance columns, bronze canopy, granite Spanish Steps, `"BINTANG PAVILION"` fascia, and 3-tier Crystal Lotus Fountain cleanly on its real Jalan Bukit Bintang entrance plaza!
   - **KLCC & Petronas Twin Towers (`petronas.ts`):** Keep real 1:1 OSM Suria KLCC (`242 x 230 m`), Menara Maxis, Public Bank, and KLCC Park + Symphony Lake intact; retire `petronas.ts`'s fake duplicate lake; refine the 452 m Rub el Hizb Petronas Twin Towers stainless-steel horizontal louvers, recessed azure-silver glazing, double-deck Skybridge, and spires rising directly out of real 1:1 Suria KLCC; upgrade real OSM **KLCC Park & Symphony Lake** water/fountains/trees on the southeast side; and position the KLCC Map fast-travel anchor on **Jalan Ampang / NW Esplanade** framing the full Twin Towers and Suria KLCC cleanly!
   - **TRX & Merdeka 118:** Anchor cleanly on their exact OSM centroids (`(828, 532)` and `(-1171, 537)`) with zero neighbor clipping.
3. **Walkable 3D KL Mamak / Kopi Stalls, Transit Totems & Street Life (`props.ts` + `foot.ts`):**
   - At all 6 `mamak` and `tapau` hubs (`Mamak Simpang Bintang`, `Jalan Alor Wok Stall`, `Mamak Corner Jalan Ampang`, `Kopitiam Petaling`, `Nasi Lemak Kampung Baru`, `Changkat Night Stall`), build detailed 3D **Malaysian roadside Kopi / Mamak Stalls** anchored cleanly on the `+0.14 m` sidewalk and **merged into 2 global static meshes** (opaque + translucent drink dispensers):
     - Striped canopy, tiled counter, 3 colorful translucent drink dispensers (teh tarik, sirap bandung, milo), roti canai griddle, friendly apron-wearing stall uncle/abang standing behind the counter, crisp parody signboard (`"KEDAI KOPI PAK MAT"`, `"MAMAK BINTANG 24J"`, `"ALOR WOK"`), red plastic tables + stools, potted palms, and a curled-up sleeping ginger street cat (**Oyen**)!
   - Upgrade KL bus shelters placed at real OSM `bus_stop` locations with crisp glowing vertical ad lightboxes (`"TEH TARIK KAW"`, `"VISIT KL"`, `"ROTI CANAI 24J"`), Malaysian route-number totem poles, safety bollards, and iconic green/dark-teal KL roadside litter bins (all instanced cleanly).
   - Consume real OSM `kind: 'station'` props via **1 global `InstancedMesh`** of clean KL MRT / LRT / Monorail entrance totems (`M` / `LRT` / `MR`) placed outside KL's ~15 real stations.
   - Add a zero-bloat Jalan Alor roadside durian stall awning & basket cluster along Jalan Alor's raised sidewalk for authentic local flavour.

---

## 6. Decisions Made vs Left to the Builder

### Owner Decisions (Locked)
- **Approach A** selected (full visual stack overhaul + 1:1 OSM KL upgrade + Bukit Bintang / Jalan Alor / KLCC polish).
- **1:1 real-life KL mapping** prioritized wherever free OSM data supports it.
- **Both desktop (`q=high`) and mobile (`q=low`)** remain first-class targets; parallel Gemini subagents authorized for execution.
- **No git commit or push** until explicitly requested by the owner.

### Our Engineering Calls (Settled After Builder Check, For Owner Review)
1. **Keep strict `<= 180` mobile / `<= 450` desktop draw-call budgets:** Pack all 4 facade families and 3D recessed shop interiors into the existing 2 chunk wall materials (`glassMat` + `plasterMat`) via UV-atlas/shader partitioning, merge all 6 mamak stalls into 2 static meshes, and batch decals/shadows/glows/station totems into 1 `InstancedMesh` each. Keep mobile `shadowSpan = 48` and count full-frame calls transparently in `stats()`.
2. **Hybrid 1:1 OSM podiums + exact-centroid hero towers & frontages:** Keep massive real 1:1 OSM footprints for Suria KLCC (`242 x 230 m`), Lot 10 (`89 x 132 m`), and Pavilion KL (`349 x 199 m`) rendered and colliding at true scale, mount our handcrafted hero frontages and Twin Towers directly onto them, align TRX and Merdeka 118 to their real OSM centroids, suppress `MR6` where `monorail.ts` owns the station, and retire `petronas.ts`'s duplicate lake in favor of real OSM KLCC Park & Symphony Lake.
3. **Raised sidewalk datum (`groundY = +0.14 m` sidewalk, `+0.10 m` park, `0.0 m` road) with free kerb mounting:** Bikes roll smoothly up and down kerbs so players can park at mamak stalls without sinking tires or invisible walls; all ground props, stalls, hubs, pedestrians, and on-foot avatars sit cleanly at `groundY`.
4. **Synthesized signalized zebra crossings city-wide:** Paint clean zebra crosswalks at every signalized intersection arm behind `sa`/`sb` stop bars, expose them in `world.ts`, and restrict road-crossing pedestrians to those active crossings synced to `world.signalState`.
5. **Hybrid dappled tree shadows:** Real alpha-tested `PCFShadowMap` canopy shadows on desktop `q=high`; solid trunk shadows + 1 batched `InstancedMesh` of sun-aligned dappled leaf shadow decals on mobile `q=low` (protecting mobile TBDR GPU performance).
6. **Real OSM transit stations rendered as instanced KL entrance totems:** Consume `kind: 'station'` props via 1 global `InstancedMesh` in `props.ts` so KL's MRT, LRT, and Monorail stops are recognizable at street level.
7. **Enhanced 1:1 OSM + procedural PBR instead of Google 3D Tiles, selective bloom on desktop only, and default `15.75` afternoon spawn on real one-way Jalan Bukit Bintang (`x = 68, z = -68, heading = -0.90`).**

### Left to the Builder (Implementation Plan)
- Exact Shapely polygon simplification tolerances inside `tools/world/build.py` (within `< 2.8 MB` combined `city.bin + blocks.bin`).
- Exact UV band math and `onBeforeCompile` shader code inside `buildings.ts`, `ground.ts`, `flora.ts`, `post.ts`, and `kapcai.ts`.
- Choosing exact CC0 Poly Haven asset IDs (if swapping `asphalt` or adding a granite flagstone scan in `tools/scans.py`), verified under `< 7.5 MB` total `public/scan/`.
- Exact placement tweaks of mamak stalls, Lot 10 / Pavilion frontages, and KLCC fast-travel angle verified visually via `tools/shot.mjs` and `tools/robot.mjs`.

---

## 7. Verification Gate (Visual Parity Loop)

Every task in the implementation plan must pass both automated checks and visual art-direction checks:
1. **Automated:** `npx vitest run`, `.venv-world/bin/pytest tests/test_world_builder.py -v`, `npm run typecheck`, `npm run build` (`dist/` `< 20 MB`).
2. **Visual inspection (mandatory PNG read after every task):**
   - Capture desktop (`1440x900`, `q=high`) shots at: Jalan Bukit Bintang spawn (Day `15.75`, Dusk `18.75`, Night `21.0`, Monsoon Rain `21.0&rain=1`), 3D recessed shopfront + mamak stall closeup (2 to 5 m), Jalan Alor night food street, KLCC & Petronas Twin Towers vista (both Jalan Ampang front & KLCC Park lake), and Rider/Traffic/Pedestrian closeups.
   - Capture mobile (`q=low`) portrait (`390x844`) and landscape (`844x390`) via `tools/robot.mjs`.
   - Compare every screenshot directly against the extracted `busdriver.sg` trailer frames (`00:12`, `00:16`, `00:24`, `00:28`, `00:32`, `00:36`), verifying draw calls (`<= 450` desktop / `<= 180` mobile), triangles (`<= 2.5M` / `<= 600k`), zero console/shader errors, zero HUD overlaps, and zero clipping/floating artifacts.
