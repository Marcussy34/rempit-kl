# Rempit KL: End Goal, Target Quality Bar, and Reference Guide

This document defines the north-star vision for **Rempit KL**, the visual and gameplay quality bar every feature must meet, what has already been built versus what comes next, and the exact external references and materials contributors and AI agents should study.

---

## 1. End Goal (North Star)

Build the definitive browser-based 3D Kuala Lumpur motorbike ("Rempit / Kapcai") exploration and arcade street game for Malaysians to explore their city and for foreigners to experience Kuala Lumpur and Bukit Bintang from street level.

When someone opens a shared link from WhatsApp, X, or TikTok on either a phone or a desktop browser, the experience should deliver:

1. **Instant, unmistakable Kuala Lumpur recognition:**
   - Spawning at Bukit Bintang Crossing immediately frames real KL urban character: glass-and-emerald Cube 10, Bintang Pavilion entrance and crystal fountain, overhead KL Monorail viaduct with moving trains, lush tropical rain trees over brick sidewalks, live traffic lights, Malaysian highway-green road gantries, Jalan Alor's glowing food street, and the Petronas Twin Towers and Menara KL rising in warm atmospheric haze.
   - Riding across the 3.7 x 3.5 km KL core connects Bukit Bintang, Jalan Alor, KLCC (Petronas Twin Towers & Suria KLCC), Menara KL on Bukit Nanas, TRX Exchange 106, Merdeka 118, Kampung Baru timber houses with Saloma Link overhead, Petaling Street, Dataran Merdeka, and elevated AKLEH viaducts.
   - Structured so expanding to 6 x 6 km or wider Klang Valley later only requires adjusting `BOUNDS_GEO` in `tools/world/config.py` and re-running the offline OSM compiler.
2. **Expressive, joyful Malaysian kapcai riding:**
   - Responsive 5-speed underbone kapcai handling (0 to 80 km/h city punch, ~115 km/h upright, ~140 km/h in Superman aero tuck), banking lean, wheelies, and narrow 0.78 m lane-splitting ("celah-celah") through real left-hand Malaysian traffic.
   - Smooth third-person chase camera (default), detailed first-person digital handlebar cockpit, and photo orbit camera.
3. **Living KL street culture and playful arcade rules:**
   - Left-hand Malaysian traffic (Myvi, Saga, Taxi, Van, City Bus, kapcai, TapauNow delivery riders) obeying traffic lights and honking when cut off.
   - Pedestrians strolling sidewalks and scramble crossings who hop clear or tumble comically and scold in warm Manglish/Malay (zero gore, zero harm, zero jokes mocking race or religion).
   - Speed limits, AES speed camera flashes with greyscale saman cards, and 0 to 3 star Polis Trafik chases culminating in Star 3 Sekatan Jalan Raya roadblocks with one kapcai-width escape gap.
   - Street-level dismount anywhere with bike recall, outdoor mamak and Jalan Alor stalls (teh tarik, roti canai, char kuey teow boosts), live spinning 3D Bengkel workshop customization, Night Street Sprint, Tapau Express deliveries, and a 10-landmark KL Photo Hunt.
4. **First-class bilingual and cross-device polish:**
   - Smooth performance on both mid-range phones and desktops, fast initial load, pure static hosting (Vercel / Cloudflare Pages, zero backend), English default UI with live EN / BM toggle, and Manglish/Malay street dialogue with toggleable English glosses.

---

## 2. Target Quality Bar (What "Good" Must Look Like)

The single most important lesson from building Rempit KL is that **working mechanics with flat low-poly graphics feel like a toy prototype, not a real city**. Every visual change must be judged like a picky Malaysian art director comparing screenshots directly against **busdriver.sg** and **BikeNYC**.

### 2.1 Visual Realism Pillars (Non-Negotiable)

| Pillar | Reject (Prototype Look) | Target Quality Bar (Ship Standard) |
| --- | --- | --- |
| **Surface Materiality** | Flat untextured colors or blurry synthetic noise. | Real CC0 photographic PBR scans (albedo + OpenGL normal + roughness maps) tiled at real-world metre scales on asphalt, brick sidewalks, granite pavers, weathered concrete, plaster, brick walls, terracotta tiles, zinc roofs, bark, and turf. |
| **Lighting & Sky IBL** | Dark muddy scenes with `scene.environment = null` (causing glass and metal to render pitch black) and zero shadows on phones. | Dynamic `PMREMGenerator` sky IBL assigned to `scene.environment` so glass towers, windshields, chrome, and wet roads reflect sky and clouds. Luminous golden late-afternoon default (`16:30`) with volumetric cumulus sky, aerial depth fog, crisp `2048` desktop shadows, and tight-frustum `1024` mobile shadows (`shadowSpan = 48`). |
| **Buildings & Landmarks** | Dark extruded boxes with pasted dot windows, flat empty rooftops, and neon primary-color blocks. | High-res procedural mullioned glass curtain walls (anodized mullions, spandrel bands, per-pane sky tint variation, blinds, selective warm night glow), weathered shophouse facades with five-foot-way arcades and louvered shutters, 3D rooftop parapets and HVAC penthouses, and restrained architectural hero landmarks (dark-emerald glass Cube 10, limestone/bronze Pavilion, mullioned Suria KLCC podium, brushed-steel Petronas Twin Towers). |
| **Tropical Flora** | Solid spheres, cones, or icosahedrons stuck on cylinders. | Multi-branched tapered trunks with real bark normal/albedo maps topped by angled intersecting alpha-cutout leaf cluster cards (`alphaTest: 0.45`, `depthWrite: true`, sunlit-crown to shaded-underside vertex gradient, gentle wind sway) and arched feathered palm fronds, all batched in `<= 4` `InstancedMesh` draw calls. |
| **Street Furniture & Night Mood** | Bare intersections with only painted road lines. | Dense instanced KL streetscape (`<= 10` draw calls): slender galvanized streetlamps casting warm amber sidewalk light pools at night, cantilevered traffic light poles synced live to `world.signalState`, Malaysian highway-green overhead road gantries, raised yellow-black kerbs, pedestrian guardrails, yellow/black bollards, and glass bus shelters. |
| **Rider, Kapcai & Traffic** | Blocky stick-figure limbs, loud geometric patterns on the rider's back, rectangular box cars. | Tailored dark matte riding jacket with subtle shoulder piping, glossy full-face aero helmet with sky-reflecting tinted visor, bevelled metallic kapcai fairing with crisp `"WKL 1337"` plate, and contoured extruded Malaysian vehicles with wheel arches, raked reflective windshields, bevel-cleared headlights/DRLs/taillights, and grounded paint tones. |
| **HUD & Mobile UX** | Crowded 8-button top toolbars and stacked status cards covering 35%+ of the phone screen. | Razor-clean minimal HUD (`busdriver.sg` standard): ~90% viewport open to the 3D city, frameless circular bottom-left mini-map + green street pill, clean bottom-right speedo + red-ring speed limit, top-left cash chip + conditional heat stars (hidden at 0), and only `CAM` + `MENU` top-right opening a tidy quick-action drawer. Zero overlaps in portrait (`390x844`) and landscape (`844x390`). |

### 2.2 Hard Technical & Performance Budgets

- **Desktop (`q = 'high'`):** `<= 450` draw calls, `<= 2.5M` triangles, 60 fps target, `2048x2048` `PCFShadowMap` (`shadowSpan = 120`), `hi` (`1024 px`) PBR scans.
- **Mobile (`q = 'low'`):** `<= 180` draw calls (target `<= 160` with headroom), `<= 600k` triangles, 30+ fps target, `1024x1024` `PCFShadowMap` (`shadowSpan = 48`), `lo` (`512 px`) PBR scans.
- **Mobile WebGL2 texture-unit cap:** Strictly `<= 5` active texture samplers per material (never combine 9+ PBR maps into one uber-shader; split glass, plaster, and roof materials cleanly).
- **Static bundle budget:** Total `dist/` payload `< 20 MB` (currently `~6.9 MB` including real KL OSM binaries and 68 Poly Haven WebP PBR scans). Zero external `.glb` packs, zero React runtime on the render loop, zero WASM physics engines, zero paid map APIs, zero backend server.
- **Shader & GPU hygiene:** Every custom `ShaderMaterial` must include `#include <tonemapping_fragment>` and `#include <colorspace_fragment>`. Every `InstancedMesh`, `BufferGeometry`, `Material`, `CanvasTexture`, and `PMREMGenerator` `RenderTarget` must dispose cleanly. Never use `PCFSoftShadowMap` (removed in modern Three.js; use `PCFShadowMap`).
- **Naming, tone & safety:** Real public street, district, and civic landmark names plus plain `"POLIS"` text on patrol units. Fictional parodies for commercial malls, delivery apps, and shops (`"Cube 10"`, `"Bintang Pavilion"`, `"TapauNow"`, `"Alor Wok"`). Zero real corporate logos, zero official PDRM crests, zero gore, and zero jokes mocking race or religion.

---

## 3. References and Relevant Materials

Use these verified references when designing, benchmarking, or extending Rempit KL.

### 3.1 Primary Game References

1. **busdriver.sg ("Next Stop, Lah!")** by Zayne Zhang
   - Live app: `https://busdriver.sg/`
   - Public GitHub repo: `https://github.com/zeyu2001/busdriver.sg`
   - Launch post: `https://x.com/zeyu1337/status/2136738328385053095`
   - **What to study:**
     - Offline Python OSM-to-binary world builder (`city.bin` + chunked gzipped JSON streamed closest-first via Web Workers and `DecompressionStream('gzip')`).
     - Real CC0 scanned PBR surface library (`public/scan/hi/` + `lo/`) giving asphalt, brick sidewalks, granite slabs, bark, and leaves authentic micro-relief.
     - `scene.environment` sky IBL reflections + warm streetlamp light pools across brick paving at night.
     - Branched tropical rain trees with alpha-cutout leaf cards (`alphaTest`) and warm/cool canopy shading.
     - Minimalist HUD framing (frameless circular mini-map + green street pill + clean right-corner speedo) and dual-orientation mobile playability.
     - Visual-agent verification workflow: standalone `gallery.html` demos + headless Playwright screenshot (`tools/shot.mjs`) and autonomous robot testers (`tools/robot.mjs`) inspected visually across close (2 m), street (10 m), skyline, dusk/night, and mobile `q=low` views.
   - **Strict legal rule:** The `zeyu2001/busdriver.sg` GitHub repository has **`license: null`** (all rights reserved). Study its visual bar, architecture concepts, and verification methodology only; **NEVER copy code, shaders, or assets verbatim**.

2. **BikeNYC** by Anmol Tukrel
   - Live app: `https://bikenyc.netlify.app/`
   - Build thread: `https://x.com/anmoltukrel/status/2135147978532737435`
   - **What to study:**
     - Street-level architectural density, varied facade detailing, lively urban streetscapes, and crisp bicycle/rider silhouette craft.
     - Multi-agent specialization pattern: isolating focused sub-tasks (trees, facades, vehicles, audio, verification) and iterating with visual feedback rather than shipping first-pass boxes.
     - Rendering note: BikeNYC targets desktop-first Three.js WebGPU with live screen-space AO (`ao()`). Rempit KL intentionally uses universal WebGL2 (`WebGLRenderer`) with baked vertex AO, photographic PBR normal/roughness maps, and `PMREMGenerator` sky IBL so mid-range Malaysian Android phones and iOS Safari run reliably.

### 3.2 Photorealistic CC0 Surface Texture Sources

- **Poly Haven Texture Catalog API (CC0 Public Domain, no API key required):**
  - Catalog endpoint: `https://api.polyhaven.com/assets?t=textures`
  - Per-asset file manifest: `https://api.polyhaven.com/files/<asset_id>` (`Diffuse`, `nor_gl`, `Rough`, `arm` at `1k` JPG/PNG)
  - Currently wired 10 CC0 sets in `tools/scans.py`:
    1. `asphalt_02` (road asphalt)
    2. `brick_pavement_02` (KL red/warm brick sidewalks)
    3. `concrete_pavers_02` (Bukit Bintang & Pavilion granite/concrete plaza slabs)
    4. `brushed_concrete_03` (Monorail viaduct, AKLEH flyovers, kerbs)
    5. `clay_plaster` (tropical plaster commercial walls)
    6. `brick_wall_04` (heritage shophouse masonry)
    7. `clay_roof_tiles_02` (Malaysian terracotta pitched shophouse roofs)
    8. `corrugated_iron_02` (Kampung Baru zinc roofs)
    9. `bark_brown_02` (tropical rain tree bark)
    10. `grass_ground` (KLCC Park & Bukit Nanas turf)
- **ambientCG (CC0 Public Domain):** `https://ambientcg.com/` (great backup catalog for additional Malaysian masonry, granite, painted plaster, metal louvers, or foliage textures).

### 3.3 OpenStreetMap & Kuala Lumpur Geographic References

- **OpenStreetMap Overpass API (ODbL):** `https://overpass-api.de/api/interpreter` (with mirrors `overpass.kumi.systems` and `lz4.overpass-api.de` configured in `tools/world/fetch_osm.py`).
- **Coordinate System & Origin (`src/core/shared.ts` & `tools/world/config.py`):**
  - `1 unit = 1 metre`, `+x` east, `+z` south, `+y` up, models face `+z`, left-hand Malaysian traffic.
  - World origin `(0, 0)` = Bukit Bintang Crossing (`lat 3.1466, lon 101.7113`).
  - Current playable bounds (`~3.7 x 3.5 km`, 168 chunks at `300 m`): `lon 101.6890..101.7225`, `lat 3.1360..3.1675`.
  - Exact projection constants: `DEG_LAT_M = 110574`, `DEG_LON_M = cos(3.1466 deg) * 111320`.
- **Key Real-World Kuala Lumpur Architectural Landmarks to Study Visually (Street View / Photography):**
  - **Bukit Bintang Crossing:** Lot 10 green-framed glass mall and corner digital screen (parodied as Cube 10), Pavilion KL stepped plaza and multi-tier crystal fountain (parodied as Bintang Pavilion), overhead KL Monorail concrete viaduct and Bukit Bintang Station, diagonal scramble crosswalk and yellow junction box.
  - **Jalan Alor:** Dense two-to-three-storey heritage shophouses, bright projecting hawker signboards, hanging warm string lanterns, red plastic curbside tables, night food market energy.
  - **KLCC:** Petronas Twin Towers (8-pointed Rub el Hizb star plan, stainless steel horizontal bands, double-deck skybridge, twin spires), curved mullioned glass Suria KLCC podium, KLCC Park lake and rain trees.
  - **Bukit Nanas & Skyline:** Menara KL (KL Tower) atop forested Bukit Nanas hill, Merdeka 118 faceted diamond skyscraper and spire, The Exchange 106 (TRX) tapered glass shaft and glowing crown.
  - **Heritage Core & Kampung Baru:** Sultan Abdul Samad Moorish clock tower and copper domes facing Dataran Merdeka padang, Petaling Street crimson gateway arch and covered shophouses, Kampung Baru traditional timber houses with pitched zinc roofs framed directly against KLCC, and the curved glowing LED ribbed Saloma Link bridge over the Klang River.

### 3.4 Engine, Audio, and Verification Technical References

- **Three.js Documentation (MIT):** `https://threejs.org/docs/` (focus on `WebGLRenderer`, `PMREMGenerator`, `PCFShadowMap`, `InstancedMesh`, `BufferGeometryUtils.mergeGeometries`, `Material.onBeforeCompile`, `SRGBColorSpace` vs `NoColorSpace`).
- **WebAudio API (MDN):** `https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API` (pre-gesture `AudioContext` unlock, oscillator harmonics, `WaveShaperNode`, `BiquadFilterNode`).
- **Compression Streams API (MDN):** `https://developer.mozilla.org/en-US/docs/Web/API/DecompressionStream` (streaming gzip chunk decompression inside Web Workers).
- **Internal Project Design & Plan Archive:**
  - Core Game Spec: [docs/superpowers/specs/2026-12-27-kl-rempit-simulator-design.md](superpowers/specs/2026-12-27-kl-rempit-simulator-design.md)
  - Core 9-Task Plan: [docs/superpowers/plans/2026-12-27-rempit-kl-plan.md](superpowers/plans/2026-12-27-rempit-kl-plan.md)
  - Realism Overhaul Spec (Approach 3): [docs/superpowers/specs/2026-12-28-realism-overhaul-design.md](superpowers/specs/2026-12-28-realism-overhaul-design.md)
  - Realism Overhaul 6-Task Plan: [docs/superpowers/plans/2026-12-28-realism-overhaul-plan.md](superpowers/plans/2026-12-28-realism-overhaul-plan.md)

---

## 4. Current Status & Roadmap to Complete the Vision

### Completed (Phase 1: Core Engine + Approach 3 Bukit Bintang & KLCC Realism Overhaul)
- Full offline KL OpenStreetMap pipeline (`5,870` road nodes, `7,236` edges, `267` traffic signals, `253` Monorail points, `168` chunks, `7,476` buildings, `1.0 MB` combined).
- Real Poly Haven CC0 1K PBR scan library (`68` WebP files across `hi`/`lo` tiers, `4.23 MB`), `PMREMGenerator` sky IBL, golden afternoon (`16:30`) default with live Morning / Dusk / Night / Monsoon Rain switching, and mobile shadows (`142` portrait / `158` landscape draw calls on `q=low`).
- Curtain-wall & shophouse architectural facades, redesigned Cube 10 & Bintang Pavilion, mullioned Suria KLCC podium & high-contrast Petronas Twin Towers, branched alpha-cutout rain trees & palms, instanced KL streetlamps with warm night sidewalk pools, live signal-synced traffic lights, Malaysian highway-green overhead gantries, bollards, guardrails, and bus shelters.
- Sculpted tailored-jacket rider, glossy full-face aero helmet, metallic bevelled kapcai, contoured Malaysian traffic & Polis fleet, sub-stepped 5-speed physics (wheelie, Superman, lane-splitting, anti-tunneling), on-foot dismount & bike recall, mamak stalls, Night Street Sprint, Tapau Express, 10-landmark KL Photo Hunt, procedural WebAudio engine/SFX/radio, EN/BM localization + Manglish dialogue glosses, minimal `busdriver.sg`-style HUD, and 3D spinning Bengkel workshop.

### Next Milestones (Phase 2: City-Wide Polish & Depth)
1. **Outer & Heritage District Realism Pass:** Upgrade Dataran Merdeka (Sultan Abdul Samad arches/masonry/copper domes with real PBR scans), Petaling Street (lantern-lined bazaar street life and five-foot-way shophouses), Kampung Baru (detailed Malay timber stilts, carved eaves, and lush kampung gardens framed against KLCC), Saloma Link, Merdeka 118, and TRX Exchange 106 to the exact same visual bar as Bukit Bintang and KLCC.
2. **Street-Level Micro-Detail & KL Surprises:** Add road arrows, bus lane paint, storm drains/manhole covers, sidewalk stalls, roadside mamak canopies with plastic chairs, plus playful Malaysian street encounters (sudden tropical downpour, stalled lorry, stray cat, roadside durian stall) inspired by `busdriver.sg`'s living-city moments.
3. **Audio & Voice Immersion:** Add optional pre-generated Manglish/Malay voice clips (e.g., via Gemini TTS) hooked cleanly into `src/game/lines.ts` alongside the existing WebAudio blips.
4. **Map Expansion (`6 x 6 km`):** Widen `BOUNDS_GEO` in `tools/world/config.py` to include KL Sentral, Mid Valley, Bangsar, Titiwangsa Lake Gardens, and longer AKLEH / Duke highway stretches while keeping chunk streaming smooth and total payload under 20 MB.

---

## 5. Visual Verification Loop (How Every Change Should Be Checked)

Never ship a 3D visual edit blind. Every visual change must pass this loop:

1. **Unit & type checks:** `npx vitest run`, `.venv-world/bin/pytest tests/test_world_builder.py -v`, `npm run typecheck`, `npm run build` (`dist/` `< 20 MB`).
2. **Isolated gallery inspection:** Render close (2 m), street (10 m), skyline, afternoon (`16.5`), night rain (`21&rain=1`), and mobile (`q=low --mobile`) captures using `node tools/shot.mjs '/gallery.html?d=<demo>' /tmp/out.png` and inspect every PNG visually.
3. **Full E2E robot verification:** Run `node tools/robot.mjs http://localhost:5181 /tmp/verify` against `npm run preview` and inspect desktop (`1440x900`), mobile portrait (`390x844`), and mobile landscape (`844x390`) screenshots directly, verifying zero console/page errors, zero HUD overlaps, and strict draw-call/triangle compliance (`<= 450` / `<= 2.5M` desktop, `<= 180` / `<= 600k` mobile).
4. **Real-device phone test:** Serve `npm run preview -- --host 0.0.0.0 --port 5181` over LAN or Tailscale and test on a real iOS/Android phone for touch ergonomics, readability, frame rate, and first-impression realism.
