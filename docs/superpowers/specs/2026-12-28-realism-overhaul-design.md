# Rempit KL: Visual Realism Overhaul Specification (Approach 3)

**Date:** 2026-12-28
**Status:** Ready for owner approval
**Project Root:** `rempit-kl`
**Scope:** Bukit Bintang + Jalan Alor + KLCC corridor realism overhaul first, verified live on desktop and on phone over Tailscale before expanding the same upgraded architecture to outer districts.

---

## 1. Intent and Why

The initial playable build has working Kuala Lumpur OSM roads, traffic, physics, audio, and UI, but visually reads like a flat, blocky low-poly prototype compared to **busdriver.sg** and **BikeNYC**.

Comparing live frames of **busdriver.sg** side-by-side against our build identified six concrete causes:
1. Synthetic Python-noise surface textures instead of real CC0 photographic PBR scans (albedo, normal, and roughness maps).
2. No `scene.environment` sky IBL cubemap, making glass towers, chrome, windshields, and wet asphalt render dark or lifeless.
3. Dark flat-box buildings with sparse dot-windows and a neon-green Cube 10 box, instead of real mullioned curtain-wall glass, architectural facades, colonnades, and rooftop detail.
4. Solid geometric tree blobs instead of branched trunks with alpha-cutout leaf cluster cards.
5. Empty intersections lacking streetlamps with warm ground light pools, traffic light poles with live red/amber/green signals, green Malaysian overhead road gantries, raised kerbs, and pedestrian barriers.
6. Dark dusk default (`18:45`) with shadows disabled on phones (`q=low`), blocky stick-figure rider with a white cross on its back, boxy cars, and a crowded mobile HUD.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **Genuine street-level realism on both phone and desktop:** Spawning at Bukit Bintang immediately looks grounded, photographic, and recognizably Kuala Lumpur (real textured asphalt and brick/granite pavements, reflected sky on glass curtain walls, dappled sunlit rain trees, glowing streetlamp pools, live traffic lights, Malaysian green road gantries, realistic Lot 10 / Pavilion architecture, overhead Monorail with real concrete grain, and Petronas Twin Towers / KL Tower rising in warm atmospheric haze).
- **Luminous golden-afternoon default (`16:30`) with real mobile shadows:** Default time shifts from `18:45` to `16:30` (warm tropical late afternoon) so every normal map, tree shadow, and glass reflection pops immediately, while keeping live switching to Morning (`09:00`), Golden Dusk (`18:45`), Night (`21:00`), and Monsoon Rain. Mobile (`q=low`) enables a crisp, tight-frustum `1024x1024` `PCFShadowMap` following the bike (`radius 45 m`) so phones have grounded shadows too.
- **Zero regressions in existing systems:** Keep our compiled `public/world/city.bin` and `blocks.bin`, physics, traffic, pedestrians, Polis Trafik, on-foot mode, jobs, WebAudio, and bilingual EN/BM support working and passing all 57 Vitest + 17 Pytest tests.
- **Fast phone verification gate (Approach 3):** Complete the full visual pipeline upgrade focused on Bukit Bintang, Jalan Alor, and the KLCC corridor first, serve it on Tailscale (`http://<tailscale-ip>:5181/`) for owner phone testing, and only then roll out upgraded heritage/outer-district facades if desired.

### Non-Goals
- No WebGPU migration (stays universal Three.js WebGL2 so iOS Safari and Android Chrome work reliably).
- No external 3D `.glb` packs, no paid map APIs, no corporate trademarks or official PDRM crests.
- No gameplay/physics rewrite (bike handling, traffic AI, law system, jobs, and audio stay intact).

### Anti-Goals (Failure Conditions)
- Neon toy-box primary colors (like the current lime-green Cube 10 block).
- Flat untextured black ground/sidewalks or pitch-black metallic glass from missing `scene.environment`.
- Blocky stick-figure rider or rectangular-box vehicles.
- Cluttered phone screen where HUD buttons hide more than ~15% of the viewport.
- Exceeding GPU or payload budgets (`<= 450` desktop / `<= 180` mobile draw calls, `dist/` `< 20 MB`).

---

## 3. Approaches Considered and Selected

1. **Approach 1 (Full City-Wide Visual Overhaul in One Pass):** Rebuild PBR scans, sky IBL, facades, flora, street props, vehicles, and HUD across all districts at once. Longer wait before phone review.
2. **Approach 2 (Desktop-First WebGPU + GTAO, Rejected):** Highest desktop AO fidelity, but unreliable on iOS Safari and mid-range Android phones.
3. **Approach 3 (Selected by Owner): Bukit Bintang + KLCC Realism Overhaul First, Then City-Wide.** Build the complete photorealistic PBR rendering pipeline (real CC0 scans, PMREM sky IBL, mobile shadows, curtain-wall & shophouse facades, redesigned realistic Cube 10 / Pavilion / Jalan Alor, branched alpha-cutout rain trees, dense KL street furniture, sculpted kapcai/rider/vehicles, minimal `busdriver.sg`-style HUD) and verify it live on phone over Tailscale before expanding outer heritage/residential districts.

---

## 4. Technical Design (The 6 Visual Pillars)

### Pillar 1: Real CC0 Photographic PBR Scans (`tools/scans.py`, `src/world/scans.ts`)
- Fetch real CC0 1K photographic texture sets directly from Poly Haven's public API (`api.polyhaven.com`, verified CC0 public domain), cached locally under `.cache/scans/` for deterministic offline rebuilds:
  1. `asphalt_02` (road asphalt albedo + normal + roughness)
  2. `brick_pavement_02` (KL red/warm brick sidewalks)
  3. `concrete_pavers_02` (Bukit Bintang & Pavilion granite/concrete plaza slabs)
  4. `brushed_concrete_03` (Monorail viaduct piers, beams, AKLEH flyovers, curbs)
  5. `clay_plaster` (tropical shophouse & mall concrete/plaster walls)
  6. `brick_wall_04` (heritage masonry walls)
  7. `clay_roof_tiles_02` (Malaysian terracotta shophouse roofs)
  8. `corrugated_iron_02` (Kampung Baru zinc roofs)
  9. `bark_brown_02` (tropical rain tree bark)
  10. `grass_ground` (KLCC Park & Bukit Nanas tropical turf)
- Pack each material into compact WebP pairs in `public/scan/hi/` (`1024 px` desktop) and `public/scan/lo/` (`512 px` mobile):
  - `<name>.webp` (sRGB albedo)
  - `<name>.n.webp` (linear OpenGL normal map, `THREE.NoColorSpace`)
  - `<name>.r.webp` (linear roughness map, `THREE.NoColorSpace`, or packed into roughness channel)
- Plus crisp `512 px` botanical alpha-cutout textures (`leaves.webp` + `leaves.a.webp`, `palm.webp` + `palm.a.webp`) with photographic leaf venation and natural color variation so canopy cards catch sunlight realistically.
- Total `public/scan/` budget: `<= 6 MB` across both `hi` and `lo` tiers (keeps full `dist/` around 7 to 9 MB, well under 20 MB).

### Pillar 2: Sky IBL Reflections (`scene.environment`), Atmospheric Lighting, and Mobile Shadows (`src/world/sky.ts`)
- Generate a dynamic equirectangular/PMREM sky environment map via `THREE.PMREMGenerator` from our procedural sky dome + warm horizon bounce + subtle urban ground bounce, assigned to `scene.environment` (rebuilt cleanly only when time-of-day preset or rain state changes, zero per-frame allocation).
- Shift default time to **`16:30` (golden tropical late afternoon)** on both the Title Tour and riding start (updating the Afternoon weather preset from `14:00` to `16:30`, builder call): crisp warm sunlight, luminous blue-gold sky dome with volumetric layered cumulus clouds, realistic warm-cool atmospheric depth haze (`FogExp2` tuned so Bukit Bintang stays crystal clear while Petronas/KL Tower sit in gentle tropical aerial perspective).
- **Real shadows on both desktop and mobile (draw-call safe):**
  - Desktop (`q=high`): `2048x2048` `PCFShadowMap`, `120 m` frustum following player.
  - Mobile (`q=low`): `1024x1024` `PCFShadowMap`, `48 m` tight frustum following player. To stay strictly within `<= 180` draw calls on mobile (`renderer.info.render.calls` includes shadow passes), set `baseMesh.castShadow = false` on chunk ground pads and restrict `castShadow = true` on `q=low` to the player kapcai, nearby vehicles, hero landmarks, and tree trunks (avoiding expensive per-leaf `customDepthMaterial` shadow passes on mobile).
- **Mobile WebGL2 16-sampler safety (builder call):** Keep each material strictly within `<= 5` texture units by splitting glass curtain-wall, plastered/brick wall, and pitched roof materials cleanly instead of packing 9+ samplers into one uber-shader, and route `scans.ts` to `/scan/hi/` (`high`) and `/scan/lo/` (`low`).
- **Warm streetlamp ground light pools:** Baked additive/soft light-cone ground decals (`InstancedMesh`, 1 draw call!) underneath streetlamps at dusk/night (`G.uNight` driven) so sidewalks and brick paving glow warmly under every lamp without expensive dynamic `PointLight`s!

### Pillar 3: Realistic Architectural Facades & Redesigned Bukit Bintang (`src/world/buildings.ts`, `src/world/landmarks/bukit_bintang.ts`, `src/world/ground.ts`)
- **High-resolution procedural architectural facade atlases (`1024x1024` albedo + normal + roughness + emissive maps):**
  - **Glass Curtain Wall (`klcc`, `trx`, `bukit_bintang` towers):** Crisp anodized aluminum mullion grids, spandrel floor bands, subtle per-pane sky tint variation, realistic office blinds/interior depth silhouettes, and warm selective night lighting (using `scene.environment` reflections + roughness variation so glass genuinely gleams!).
  - **Concrete/Plaster Commercial & Shophouse Facades (`bukit_bintang`, `jalan_alor`, `heritage`):** Weathered tropical plaster combined with recessed window frames, dark interior backing, louvered shutters, AC condenser boxes, five-foot-way ground-floor arcades/shopfronts with glass display windows and roll-up shutters, and rooftop parapet walls + mechanical HVAC boxes.
- **Completely redesigned Bukit Bintang hero architecture (`bukit_bintang.ts`):**
  - **Cube 10 (Lot 10 inspired):** Replace the flat neon-green cube with a refined architectural dark-charcoal glass & forest-emerald ribbed curtain-wall mall podium, recessed ground-floor retail bays, cantilevered entrance canopy, corner architectural glass tower with sleek curved digital media facade (muted realistic LED display with dark pixel-pitch grid, not pastel rainbow), and crisp restrained `"CUBE 10"` architectural signage.
  - **Bintang Pavilion:** Refined limestone/travertine stepped facade with fluted columns, dark bronze mullioned glass atrium, warm recessed architectural uplighting, terraced granite steps, and multi-tier crystal water fountain with sparkling water surface.
  - **Jalan Alor:** Real weathered shophouse rows with projecting lit shop signs (proper aspect ratios, dark steel brackets, glowing diffusers), realistic catenary lantern strands, curbside hawker canopies, and red/blue plastic tables.
- **Road & Sidewalk Ground Realism (`ground.ts`, `chunk.worker.ts`):**
  - Wire real Poly Haven `asphalt_02` (albedo + normal + roughness), `brick_pavement_02` / `concrete_pavers_02` sidewalks, raised 3D bevelled yellow/black Malaysian kerbs, subtle road-edge grime/gutter AO darkening, crisp lane arrows, and realistic wet-asphalt reflection sheen when `G.uRain > 0`.

### Pillar 4: Real Multi-Branched Tropical Trees & Dense KL Street Furniture (`src/world/flora.ts`, `src/world/props.ts`)
- **Multi-branched rain trees & curved palms (`flora.ts`):**
  - Replace geometric blobs with sculpted tapered bark trunks (`bark_brown_02` normal + albedo) splitting into 3 to 5 spreading boughs, topped with layered angled foliage cards (`leaves.webp` + `leaves.a.webp`, `alphaTest: 0.45`, vertex-colored sun/shade gradient from bright sunlit crown tips to deep shaded underside, wind sway via `G.uWind`), rendered in `<= 4` `InstancedMesh` draw calls total!
  - Palms with curved segmented trunks and arching feathered palm-frond cards (`palm.webp` + `palm.a.webp`).
- **KL Street Furniture (`src/world/props.ts`: all instanced, `<= 10` draw calls total!):**
  - **Malaysian streetlamps:** Slender galvanized double-arm median poles and single-arm sidewalk poles placed automatically along Bukit Bintang, Jalan Sultan Ismail, Jalan Raja Chulan, and Jalan Ampang edges, paired with warm night ground glow pools.
  - **Live traffic light poles:** L-shaped cantilevered poles at `city.signals` junctions with dark visor hoods and glowing red/amber/green LED lenses synchronized live with `world.signalState(...)`!
  - **Malaysian green overhead road gantries:** Real highway-style truss gantries with reflective green signs (`JALAN BUKIT BINTANG`, `KLCC / AMPANG`, `JALAN ALOR`, `DATARAN MERDEKA`) at hero approaches.
  - **Sidewalk details:** Pedestrian metal guardrails near crossings, yellow/black bollards, KL bus shelters with glass panels, and street bins around Bukit Bintang.

### Pillar 5: Sculpted Kapcai, Realistic Rider, and Contoured Malaysian Vehicles (`src/actors/kapcai.ts`, `src/actors/fleet.ts`, `src/actors/peds.ts`)
- **Rider visual upgrade (`kapcai.ts`):** Remove the harsh white cross (`+`) on the rider's back! Replace blocky limb cylinders with smoothly tapered jacket torso, sculpted collar, dark denim jeans, riding sneakers, gloves, realistic glossy full-face helmet with curved tinted visor (reflecting the sky via `scene.environment`!), and subtle realistic jacket seam/piping accents.
- **Kapcai visual upgrade (`kapcai.ts`):** Smooth beveled front legshield/cowl, glossy clearcoat-like metallic paint (`roughness: 0.22, metalness: 0.35`, catching sky IBL!), chrome fork tubes, detailed headlight reflector lens, realistic tire tread/rim contrast, and proper ground shadow casting.
- **Sculpted Malaysian vehicles (`fleet.ts`):** Upgrade Myvi, Saga, Taxi, Van, Bus, and Polis MPV from boxy blocks to contoured side-profile extruded bodies (sloped hood, angled A-pillars, recessed dark reflective glass windshields catching `scene.environment`, wheel-arch cutouts with proper rounded tires, front radiator grille, side mirrors, crisp headlight/taillight lenses) while keeping the entire fleet under `<= 14` `InstancedMesh` draw calls!

### Pillar 6: Minimal, Uncluttered `busdriver.sg`-Style Mobile & Desktop HUD (`src/ui/hud.ts`, `src/ui/touch.ts`, `src/ui/style.css`)
- Clear out the cluttered 8-button top toolbar and stacked status pills on mobile!
- **Desktop & Mobile HUD layout:**
  - **Bottom-left:** Clean circular mini-map (`108 px` desktop, `82 px` mobile) with crisp district + street name (`Bukit Bintang` / `Jalan Sultan Ismail`), zero pill border clutter.
  - **Bottom-right:** Crisp minimal speedometer (`0 km/h`, gear pill, circular red-ring `50` speed limit sign).
  - **Top-left:** Compact RM cash + heat stars (heat stars only appear when `heat > 0`!).
  - **Top-right:** Single clean **`Menu` (`≡`)** pill + quick **Cam** toggle (all secondary actions, including Map, Bengkel, Time/Weather, Radio, EN/BM, and Settings, live cleanly inside a sleek slide-out drawer or quick-menu strip, freeing 90% of the phone screen for the 3D city!).
  - **Mobile touch controls (`touch.ts`):** Sleek low-opacity floating thumb pads tucked cleanly along bottom edges so the road and bike remain completely unobstructed in both portrait and landscape.

---

## 5. Performance & Verification Gate

- **Budgets:**
  - Desktop (`q=high`): `<= 450` draw calls, `<= 2.5M` triangles, 60 fps target.
  - Mobile (`q=low`): `<= 180` draw calls, `<= 600k` triangles, 30+ fps target (with `1024x1024` tight mobile shadows enabled!).
  - Static payload (`dist/`): `< 20 MB` (target `~7 to 9 MB` including real Poly Haven PBR scans).
- **Before/After Visual Gate:**
  - Update `tools/robot.mjs` HUD selectors to match the minimal HUD layout (keeping a clean localized currency label for EN/BM verification) and assert zero overlaps across desktop, mobile portrait, and mobile landscape.
  - Capture desktop (`1440x900`) and mobile portrait (`390x844`, `q=low`) screenshots at Bukit Bintang Crossing (`16:30` afternoon + `21:00` night + monsoon rain), Jalan Alor, Pavilion, and KLCC approach, visually comparing directly against `/tmp/ref-busdriver-night.png` to verify photographic ground texture, sky reflections, branched alpha-cutout trees, real curtain-wall glass, street furniture, sculpted rider/kapcai/vehicles, and uncluttered mobile HUD.
  - Restart the Tailscale preview server (`http://<tailscale-ip>:5181/`) immediately after verification for live phone inspection.

---

## 6. Explicitly Left to the Builder

- Exact Poly Haven texture tiling scales (`repeat` in metres) and normal-map strength tuning per surface.
- Exact `PMREMGenerator` environment intensity and fog density curves across Morning / Afternoon / Dusk / Night / Rain.
- Exact facade atlas grid dimensions and window/mullion canvas drawing logic.
- Exact geometry vertex counts for sculpted vehicles, rider limbs, and tree branch/card clusters within the draw-call/triangle caps.
