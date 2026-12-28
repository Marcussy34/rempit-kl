# Rempit KL Visual Realism Overhaul Implementation Plan (Approach 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Elevate Rempit KL's visual fidelity to match **busdriver.sg** and **BikeNYC** on both desktop and mobile browsers, focusing first on Bukit Bintang, Jalan Alor, and the KLCC corridor using real CC0 Poly Haven PBR scans, sky IBL reflections, draw-call-safe mobile shadows, architectural curtain-wall and shophouse facades, branched alpha-cutout tropical trees, dense KL street furniture, sculpted rider/kapcai/vehicles, and a minimal uncluttered HUD.

**Architecture:** Retains our verified OSM binary world (`city.bin` and `blocks.bin`), physics, traffic/ped/law/jobs/audio systems, and universal WebGL2 Three.js engine while rebuilding the surface, lighting, architecture, foliage, street-prop, vehicle/rider, and HUD layers. Every material stays within `<= 5` WebGL texture units for mobile GPU safety, and mobile (`q=low`) enables tight-frustum `1024x1024` `PCFShadowMap` shadows without exceeding 180 draw calls.

**Tech Stack:** TypeScript, Vite, Three.js (`WebGLRenderer`, `PMREMGenerator`, `PCFShadowMap`), Poly Haven CC0 1K PBR textures (`cwebp`), Vitest, Pytest, Playwright (`tools/shot.mjs`, `tools/robot.mjs`).

**Spec:** `docs/superpowers/specs/2026-12-28-realism-overhaul-design.md`

## Global Constraints

- Coordinate system: 1 unit = 1 metre; `+x` east, `+z` south, `+y` up; models face `+z`; left-hand traffic.
- Default time: `16:30` (golden tropical late afternoon) on both Title Tour and riding start; Morning (`08:30`), Golden Afternoon (`16:30`), Golden Dusk (`18:45`), Night (`21:30`), and Monsoon Rain remain live-switchable.
- Desktop (`q = 'high'`) budget: `<= 450` draw calls, `<= 2.5M` triangles, `2048x2048` `PCFShadowMap` (`shadowSpan = 120`).
- Mobile (`q = 'low'`) budget: `<= 180` draw calls, `<= 600k` triangles, `1024x1024` `PCFShadowMap` (`shadowSpan = 48`, `baseMesh.castShadow = false`, shadow casters restricted to bike, nearby vehicles, hero landmarks, and tree trunks).
- Mobile GPU sampler budget: `<= 5` active texture units per material (no single uber-shader binding 9+ PBR textures).
- Asset policy: real CC0 Poly Haven PBR textures cached in `.cache/scans/` and packed into `public/scan/{hi,lo}/*.webp` (`<= 6 MB` total across both tiers), total `dist/` payload `< 20 MB`, zero `.glb` packs, zero corporate trademarks or official PDRM crests.
- Punctuation rule: NEVER use em dashes (U+2014), en dashes (U+2013), or fake double hyphens in any code, comment, UI copy, doc, or report.
- Git policy: DO NOT run `git init`, `git commit`, or `git push`.

## Review Focus

1. **Mobile WebGL2 16-sampler limit:** Splitting glass curtain wall, plaster/brick wall, and pitched roof into distinct `MeshStandardMaterial`s (`<= 5` samplers each) prevents black shader failures on iOS Safari and mid-range Android (pinned in Task R2).
2. **Mobile shadow pass draw-call explosion:** Enabling `QUALITY.low.shadows = true` counts shadow passes in `renderer.info.render.calls`; restricting shadow casters and `shadowSpan = 48` keeps `q=low` strictly `<= 180` draw calls (pinned in Task R1 and Task R5).
3. **PMREM `scene.environment` disposal and rebuild hygiene:** Rebuilding the sky environment map only on discrete hour/rain threshold changes and disposing previous `RenderTarget`s prevents GPU memory leaks during time/weather cycling (pinned in Task R1).
4. **Alpha-cutout foliage rendering without z-sorting artifacts:** Using `alphaTest: 0.45` (`transparent: false`, `depthWrite: true`) on angled rain-tree and palm foliage cards prevents alpha-sorting pop and keeps draw calls `<= 4` (pinned in Task R3).
5. **Minimal HUD E2E and touch overlap parity:** Moving secondary buttons into a collapsible Menu drawer must preserve EN/BM switching, Bengkel/Map/Album/Settings access, keyboard shortcuts, and zero overlaps on portrait (`390x844`) and landscape (`844x390`) phones (pinned in Task R5).

---

### Task R1: Real CC0 Poly Haven PBR Scans, PMREM Sky IBL, Afternoon Default (`16:30`), and Mobile Shadows

**Files:**
- Modify: `tools/scans.py`, `src/world/scans.ts`, `src/core/shared.ts`, `src/world/sky.ts`, `src/world/ground.ts`, `src/world/stream.ts`
- Output: `public/scan/hi/*.webp`, `public/scan/lo/*.webp` (10 Poly Haven PBR sets + 2 botanical leaf/palm alpha sheets)
- Test: `tests/world.test.ts` (keep existing + verify `QUALITY.low.shadows === true`, `16:30` default/IBL safety in Node)

**Interfaces:**
- Produces in `src/world/scans.ts`:
  - `PbrScanSet = { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture }`
  - `AlphaScanSet = { map: THREE.Texture; alphaMap: THREE.Texture }`
  - `ScanTextures`: `{ asphalt: PbrScanSet; brickPave: PbrScanSet; pavers: PbrScanSet; concrete: PbrScanSet; plaster: PbrScanSet; brickWall: PbrScanSet; roofTile: PbrScanSet; zincRoof: PbrScanSet; bark: PbrScanSet; grass: PbrScanSet; leaves: AlphaScanSet; palm: AlphaScanSet; /* backwards-compat aliases if needed */ dispose(): void }`
  - `loadScans(quality: QualityConfig): Promise<ScanTextures>` loading `/scan/hi/` on `high` and `/scan/lo/` on `low` with `THREE.SRGBColorSpace` on albedo and `THREE.NoColorSpace` on normal/roughness/alpha, plus crisp deterministic procedural canvas fallback if offline.
- Produces in `src/world/sky.ts`:
  - Dynamic `PMREMGenerator` sky IBL assigned to `scene.environment` (rebuilt only when `hour`/`rain` changes meaningfully, cleanly disposed on rebuild and `dispose()`), default `hour = 16.5` (`16:30`), `shadowSpan = quality.tier === 'low' ? 48 : 120`, bright tropical cumulus sky dome + warm sun + cool sky bounce.

- [ ] **Step 1:** Upgrade `tools/scans.py` to download the 10 verified Poly Haven CC0 1K PBR sets (`asphalt_02`, `brick_pavement_02`, `concrete_pavers_02`, `brushed_concrete_03`, `clay_plaster`, `brick_wall_04`, `clay_roof_tiles_02`, `corrugated_iron_02`, `bark_brown_02`, `grass_ground`) with local `.cache/scans/` caching, convert `Diffuse`, `nor_gl`, and `Rough` via `cwebp` into `public/scan/hi/` (`1024 px`) and `public/scan/lo/` (`512 px`), and generate crisp botanical multi-leaflet rain-tree (`leaves.webp`, `leaves.a.webp`) and palm frond (`palm.webp`, `palm.a.webp`) sheets with photographic color/vein variation. Keep total `public/scan/` `<= 6 MB`.
- [ ] **Step 2:** Update `src/world/scans.ts` to expose `PbrScanSet` / `AlphaScanSet` loading `hi` vs `lo` tiers with proper `SRGBColorSpace` vs `NoColorSpace` and procedural fallbacks.
- [ ] **Step 3:** Update `src/core/shared.ts` (`QUALITY.low.shadows = true`, `shadowMapSize: 1024`), `src/world/sky.ts` (default `16.5`, PMREM sky IBL `scene.environment` with leak-free disposal, richer daytime cumulus sky & sunlit warmth, `shadowSpan` 48 low / 120 high), `src/world/stream.ts` (`baseMesh.castShadow = false` on chunk pads), and `src/world/ground.ts` (wire `asphalt`, `brickPave`, `pavers`, `concrete`, `grass` albedo + normal + roughness maps, raised bevelled yellow/black Malaysian kerbs, and gutter AO darkening).
- [ ] **Step 4:** Verify `npx vitest run && npm run typecheck` and capture Playwright screenshots of `/gallery.html?d=world&hour=16.5` (`q=high` and `q=low --mobile`), confirming real photographic surface texture, sky reflections, mobile shadows, and draw calls well within budget.

---

### Task R2: Architectural Curtain-Wall & Shophouse Facades + Redesigned Realistic Bukit Bintang

**Files:**
- Modify: `src/world/buildings.ts`, `src/world/landmarks/bukit_bintang.ts`, `src/world/landmarks/index.ts`, `src/world/stream.ts`

**Interfaces:**
- Consumes: `ScanTextures` (`plaster`, `brickWall`, `roofTile`, `zincRoof`, `pavers`, `concrete`), `G`, `scene.environment`.
- Produces:
  - `src/world/buildings.ts`: split architectural materials (`<= 5` samplers each):
    1. `glassMat`: high-res `1024x1024` procedural curtain-wall glass albedo + normal + roughness + emissive atlas (anodized aluminum mullions, horizontal spandrel floor bands, subtle per-pane sky tint & office blind variation, selective warm night glow, `metalness: 0.72`, `roughness: 0.16` catching `scene.environment` sky reflections!).
    2. `plasterMat`: Poly Haven `clay_plaster` + procedural recessed architectural window/arcade/shutter facade overlay + normal map + rooftop concrete parapets and mechanical HVAC penthouses!
    3. `roofMat`: Poly Haven `clay_roof_tiles_02` / `corrugated_iron_02` albedo + normal + roughness for heritage shophouses and Kampung Baru pitched roofs.
    4. `signMat`: realistic backlit Jalan Alor & Bukit Bintang signage with proper aspect ratios and dark steel mounting frames.
  - `src/world/landmarks/bukit_bintang.ts`:
    - **Cube 10 (Lot 10 inspired):** Completely redesigned refined architectural mall: dark charcoal aluminum + deep emerald tinted glass curtain-wall podium with horizontal architectural fins, recessed ground-floor glass retail arcades, cantilevered glass canopy, corner architectural glass tower with sleek curved digital LED display (realistic dark pixel-pitch grid & tasteful KL twilight visual, NOT flat neon green or pastel rainbow), and crisp restrained `"CUBE 10"` architectural signage.
    - **Bintang Pavilion:** Refined limestone/travertine stepped colonnade with fluted pilasters, dark bronze mullioned glass atrium catching `scene.environment`, granite plaza steps (`pavers` PBR), and shimmering multi-tier crystal water fountain.
    - **Jalan Alor:** Upgraded red/gold gateway arch with architectural bracket detailing, warm string-light catenary garlands, and realistic curbside hawker atmosphere.

- [ ] **Step 1:** Rebuild `src/world/buildings.ts` with separated PBR materials (`<= 5` texture units each), `1024x1024` curtain-wall and commercial facade atlases (albedo, normal, roughness, night emissive), 3D rooftop parapets/HVAC boxes, ground-floor shopfront arcades, and crisp Jalan Alor signage.
- [ ] **Step 2:** Redesign `src/world/landmarks/bukit_bintang.ts` (Cube 10, Bintang Pavilion, Bukit Bintang Crossing, Jalan Alor arch) so Bukit Bintang reads like real Kuala Lumpur glass/stone architecture at both `16:30` afternoon and `21:00` night.
- [ ] **Step 3:** Verify `npx vitest run && npm run typecheck` and inspect Playwright screenshots (`/gallery.html?d=bukit_bintang&hour=16.5`, `hour=21`, `q=low --mobile`, Pavilion close-up, Jalan Alor), confirming zero neon toy-box look, crisp reflections, and draw calls within budget.

---

### Task R3: Multi-Branched Alpha-Cutout Tropical Flora, Dense KL Street Furniture, and Upgraded Monorail

**Files:**
- Modify: `src/world/flora.ts`, `src/world/monorail.ts`, `src/world/stream.ts`
- Create: `src/world/props.ts`

**Interfaces:**
- Consumes: `ScanTextures` (`bark`, `leaves`, `palm`, `concrete`), `WorldApi` (`signalState`, `city`), `G`.
- Produces:
  - `src/world/flora.ts`: sculpted tapered multi-branched rain-tree trunks (`bark` albedo + normal) splitting into 3 to 5 boughs + dense angled alpha-cutout leaf cluster cards (`leaves.map` + `leaves.alphaMap`, `alphaTest: 0.45`, sunlit-top to shaded-bottom vertex color gradient, wind sway) and curved segmented palm trunks with arching feathered palm frond cards (`palm.map` + `palm.alphaMap`), all in `<= 4` `InstancedMesh` draw calls! Also lines Bukit Bintang / Jalan Sultan Ismail / Jalan Ampang boulevards and KLCC Park densely with lush tropical street trees!
  - `src/world/props.ts`: `createProps(scene, world, scans, quality): PropsSystem` (`update(dt, time)`, `dispose()`), rendering in `<= 10` instanced draw calls:
    - Slender galvanized Malaysian streetlamp poles lining major Bukit Bintang / KLCC streets + warm `G.uNight`-scaled ground glow pool decals on sidewalks (`InstancedMesh`).
    - Live cantilevered traffic light poles at `city.signals` junctions with dark visor hoods and glowing red/amber/green LED lenses driven live by `world.signalState(...)`.
    - Malaysian reflective green overhead road gantries (`JALAN BUKIT BINTANG`, `KLCC / AMPANG`, `JALAN ALOR`, `DATARAN MERDEKA`) spanning key Bukit Bintang approaches.
    - Pedestrian metal guardrails at crossings, yellow/black sidewalk bollards, and glass-panel KL bus shelters.
  - `src/world/monorail.ts`: wire `scans.concrete` (albedo + normal + roughness) onto guideway beams & T-piers, add metallic rail conductor strip & underside ribs, and make two-car Monorail train windows reflect `scene.environment` sky cleanly.

- [ ] **Step 1:** Rebuild `src/world/flora.ts` with branched bark trunks and photographic alpha-cutout leaf/palm cluster cards (`alphaTest: 0.45`, `<= 4` draw calls, mobile shadows on trunks only).
- [ ] **Step 2:** Create `src/world/props.ts` (streetlamps + warm night light pools, live traffic light poles, green KL road gantries, pedestrian guardrails, bollards, bus shelters) and wire it into `attachFullWorld` in `src/world/stream.ts`, plus upgrade `src/world/monorail.ts` with real concrete PBR normal/roughness and glossy train bodies.
- [ ] **Step 3:** Verify `npx vitest run && npm run typecheck`, capture and inspect Playwright screenshots of `/gallery.html?d=bukit_bintang&hour=16.5`, `hour=21`, and `q=low --mobile`, comparing directly against `/tmp/ref-busdriver-night.png` for tree canopy realism, warm streetlamp sidewalk pools, traffic lights, and draw-call caps (`<= 450` high, `<= 180` low).

---

### Task R4: Sculpted Rider, Metallic Kapcai Fairing, and Contoured Malaysian Vehicles

**Files:**
- Modify: `src/actors/kapcai.ts`, `src/actors/fleet.ts`, `src/actors/peds.ts`

**Interfaces:**
- Preserves all existing exported signatures (`createKapcaiModel`, `createFleetRenderer`, `createPedRenderer`) so `bike.ts`, `traffic.ts`, `peds.ts`, `menus.ts`, and all unit tests remain 100% compatible!

- [ ] **Step 1:** Upgrade `src/actors/kapcai.ts`:
  - Remove the blocky white cross (`+`) on the rider's back! Sculpt a tapered dark matte textile riding jacket with realistic collar, shoulder panels, subtle muted reflective piping across the shoulder blades, dark tapered denim pants, riding gloves, sneakers, and a sleek glossy full-face helmet with a curved dark tinted visor catching `scene.environment` sky reflections!
  - Refine the kapcai fairing/cowling with sculpted bevelled front legshield, glossy metallic clearcoat-like paint (`metalness: 0.38, roughness: 0.20`), brushed aluminum fork sliders, detailed headlamp reflector lens, rear suspension spring detail, and realistic rubber tire/alloy rim contrast.
- [ ] **Step 2:** Upgrade `src/actors/fleet.ts`:
  - Upgrade Myvi, Saga, Taxi, Van, Bus, and Polis MPV from boxy blocks to sculpted multi-point extruded side-profile bodies (sloped hood, raked windshield & rear glass with dark reflective sky-catching `metalness: 0.8, roughness: 0.12`, sculpted fenders/bumpers, wheel-arch cutouts with recessed rounded tires, front radiator grille, side mirrors, crisp headlights & red brake-light bars, clean plain `"POLIS"` / `"TAPAU"` liveries), staying `<= 14` `InstancedMesh` draw calls total!
- [ ] **Step 3:** Refine `src/actors/peds.ts` with cleaner shoulder/hip proportions and natural casual KL streetwear palette.
- [ ] **Step 4:** Verify `npx vitest run && npm run typecheck`, capture and visually inspect `/gallery.html?d=kapcai&hour=16.5` and `/gallery.html?d=traffic&hour=16.5` (close 2 m & street 10 m) via `tools/shot.mjs`.

---

### Task R5: Minimal `busdriver.sg`-Style Mobile & Desktop HUD, `16:30` Default, and E2E Robot Update

**Files:**
- Modify: `src/ui/hud.ts`, `src/ui/touch.ts`, `src/ui/style.css`, `src/ui/menus.ts`, `src/main.ts`, `tools/robot.mjs`, `tests/foot_jobs.test.ts` (if `DEFAULT_SAVE` or `16:30` checks need alignment)

**Interfaces:**
- Preserves all `window.__game` methods, query flags (`?free`, `?q=`, `?hour=`, `?rain=`, `?lang=`, `?mute`, `?view=`), EN/BM localization, Bengkel 3D turntable, KL Map, Photo Album, and Settings.

- [ ] **Step 1:** Redesign `src/ui/hud.ts`, `src/ui/touch.ts`, and `src/ui/style.css` to a razor-clean minimal layout inspired by `busdriver.sg`:
  - Bottom-left: clean circular mini-map (`108 px` desktop, `80 px` mobile) with district name + Malaysian green street sign pill (`Bukit Bintang` / `Jalan Sultan Ismail`), no bulky card frame.
  - Bottom-right: crisp large tabular `km/h` readout + compact gear pill + Malaysian red-ring circular speed limit sign (`50`).
  - Top-left: compact RM cash readout (preserving localized label) + heat stars (hidden when `heat === 0`, pulsing red/blue when chased).
  - Top-right: just **two** sleek translucent buttons: **`Cam`** and **`Menu` (`≡`)**. Tapping `Menu` opens a compact floating quick-action drawer with Bengkel, KL Map, Time/Weather cycle, Radio, Photo, EN/BM switch, Mute, and Settings (keeping ~90% of the mobile viewport pure 3D Kuala Lumpur!).
  - Mobile touch controls (`touch.ts`): sleek low-opacity circular/pill thumb pads tucked cleanly along bottom-left/bottom-right edges (zero overlap in both portrait `390x844` and landscape `844x390`).
- [ ] **Step 2:** Update default time in `src/main.ts` and `src/world/sky.ts` to `16.5` (`16:30` golden tropical afternoon) for both Title Tour and riding start, update the Afternoon preset to `16:30` (`hour: 16.5`), and refine the Title screen card so Bukit Bintang at `16:30` shines behind a minimal translucent card.
- [ ] **Step 3:** Update `tools/robot.mjs` selectors for the new minimal HUD + Menu drawer and capture desktop (`16:30` afternoon, `21:00` night rain, first-person, KLCC, Bengkel) + mobile portrait (`390x844`, `q=low`) + mobile landscape (`844x390`, `q=low`), asserting `<= 450` desktop / `<= 180` mobile draw calls, `<= 2.5M` / `<= 600k` tris, `0` overlaps, and `0` console/page errors!

---

### Task R6: Final Whole-Overhaul Review, Fresh Full Verification, and Live Tailscale Preview

- [ ] **Step 1:** Run Final Whole-Overhaul Reviewer (`pro`, read-only) inspecting all changed modules and screenshots side-by-side against `/tmp/ref-busdriver-night.png`, and run one fix wave if any Critical/Important issue is found.
- [ ] **Step 2:** Run fresh verification commands: `npx vitest run`, `.venv-world/bin/pytest tests/test_world_builder.py -v`, `npm run typecheck`, `npm run build` (`dist/ < 20 MB`), and `node tools/robot.mjs http://localhost:5181 /tmp/rempit-verify-v2`.
- [ ] **Step 3:** Inspect final mobile portrait, mobile landscape, Bukit Bintang afternoon, Bukit Bintang night, and KLCC screenshots directly, then serve `npm run preview -- --host 0.0.0.0 --port 5181 --strictPort` over LAN/Tailscale verified with `curl 200 OK` for live phone inspection.
