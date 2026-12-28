# Rempit KL: Design Specification

**Date:** 2026-12-27
**Status:** Ready for owner approval
**Proposed Repo Location:** `rempit-kl` (builder call; confirmable by owner)

---

## 1. Intent and Why

Build a browser-based 3D Kuala Lumpur motorbike ("Rempit / Kapcai") exploration and arcade street game for the Malaysian community and for foreigners who want to experience KL and Bukit Bintang.

The game combines two proven reference points:
* **BikeNYC's visual density and architectural craft:** recognizable streets, rich landmark silhouettes, glowing signage, and strong sense of place.
* **busdriver.sg's third-person riding POV, mobile compatibility, and playful street rules:** speed limits, traffic, pedestrians, police chases, and quick side activities.

Because players in Malaysia will share and open the link via WhatsApp, X, and TikTok, the game must run smoothly on both phones and desktops with a fast initial load.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
* **Immediate KL recognition:** Spawning at Bukit Bintang immediately shows the Bukit Bintang crossing, Lot 10 green facade, Pavilion entrance and crystal fountain, overhead KL Monorail viaduct with moving trains, glowing billboards, and the Petronas Twin Towers and KL Tower on the skyline.
* **Real KL street network, expandable later:** Compile real OpenStreetMap roads, lanes, flyovers, parks, rivers, and building footprints for a focused 3.5 x 3.5 km KL core, structured so widening the map to 6 x 6 km later only requires changing the bounding box and re-running the world builder.
* **Expressive kapcai riding:** Responsive third-person chase camera (default) plus first-person handlebar view, banking lean, wheelies, Superman aero tuck, and narrow lane-splitting ("celah-celah") through KL traffic.
* **Playful KL street life:** Speed limits and AES speed cameras, left-hand KL traffic, jaywalking pedestrians who dodge and scold in Manglish/Malay, Polis Trafik chases with roadblocks, day/dusk/night lighting plus monsoon rain, and hop-off-bike exploration at mamak stalls and Jalan Alor.
* **Desktop + phone performance:** 60 fps on desktop (`high` quality) and 30+ fps on mid-range phones (`low` quality), first playable load under 10 seconds, total asset payload under 20 MB.
* **Visual verification built in:** A standalone asset preview gallery (`gallery.html`) and Playwright screenshot/robot scripts so every landmark, district, and street is inspected visually during development.

### Non-Goals (v1)
* No multiplayer, accounts, leaderboards, or backend server. Pure static web bundle deployable to Vercel or Cloudflare Pages, with progress saved in `localStorage`.
* No paid map APIs (no Google Photorealistic 3D Tiles, no Mapbox tokens).
* No external 3D `.glb`/`.gltf` model packs and no WASM rigid-body physics engines (no Rapier/Ammo/Cannon).
* No real trademarked corporate logos or official agency crests (no Grab, Foodpanda, McDonald's, Petronas wordmark, or official PDRM crests).
* **Confirmed naming boundary:** Real public street, district, and public/civic landmark names are used (Bukit Bintang, Jalan Alor, Petronas Twin Towers, KL Tower / Menara KL, Merdeka 118, Dataran Merdeka, Kampung Baru, Saloma Link, KLCC Park), along with plain "POLIS" text on patrol vehicles (no official PDRM crests). Private retail chains, delivery apps, transit operators, and commercial mall shopfronts use playful stylized lookalike signage and local parodies (e.g., "TapauNow", "Bintang Pavilion", "Cube 10", "KL Monorail" styled cleanly without corporate logos).
* No gore, blood, fatal collisions, or humour mocking race or religion.

### Anti-Goals (Failure Conditions)
* Generic flat grey extruded boxes that read like a 3D map viewer instead of Kuala Lumpur.
* Heavy, sluggish bike handling that feels like a car or bus instead of a snappy kapcai.
* Broken shaders, crashes, or slideshow frame rates on mobile Safari or mid-range Android.
* Empty, silent roads where nothing rewarding or funny happens for long stretches.

---

## 3. Approaches Considered and Selected

We evaluated three architectural paths:

1. **Approach A: Universal Three.js WebGL2 + Offline OSM Chunk Pipeline (Selected).** Clean TypeScript + Vite + Three.js (`WebGLRenderer`) engine. An offline Python builder converts OSM data for the 3.5 x 3.5 km KL core into two gzipped binary files streamed closest-first via Web Workers. Visual richness comes from handcrafted procedural landmarks, glowing Bukit Bintang billboard shaders, baked vertex AO, wet monsoon asphalt reflections, desktop-tier glow, and a tiny set of CC0 scanned PBR surface textures. Works reliably on desktop and mobile phones.
2. **Approach B: Three.js WebGPU-First with WebGL Fallback (Rejected).** Offers native WebGPU GTAO and bloom closer to BikeNYC on desktop, but WebGPU + TSL fallback paths add real risk of shader glitches and cold-start stutters on Malaysian mid-range Android phones and older iOS Safari.
3. **Approach C: MapLibre GL Live Vector Map + Three.js Overlay (Rejected).** Covers all of Klang Valley quickly, but flat extruded map boxes look sterile at street level and make elevated highway driving, custom Bukit Bintang street furniture, and crisp collisions awkward.

Owner selected **Approach A**.

---

## 4. World Scope and Offline OSM Pipeline

### Geography, Coordinates, and Vertical World Model
* **World origin (`0, 0`):** Bukit Bintang crossing (Jalan Bukit Bintang x Jalan Sultan Ismail, `lat 3.1466, lon 101.7113`).
* **Playable bounding box (~3.7 km east-west x 3.5 km north-south, builder call):** Offset northwest of the origin (box center approx `lat 3.1520, lon 101.7055`, spanning roughly `lon 101.6890` to `101.7225` and `lat 3.1360` to `3.1675`) so every hero district sits comfortably inside the map edge barriers without clipping Dataran Merdeka or Kampung Baru (~150 chunks at 300m x 300m, well under the 20 MB budget).
* **Coordinate system:** 1 unit = 1 metre. `+x` east, `+z` south, `+y` up. Models face `+z` with model origin on the ground at center. Left-hand traffic (Malaysia drives on the left).
* **Vertical world model (builder call):** Flat `y = 0` street plane for clean mobile FPS and glitch-free road-to-building joins, plus:
  * Recessed Klang and Gombak river channels below `y = 0`.
  * Sculpted Bukit Nanas green hill rising under Menara KL (skyline hill landmark; Jalan Puncak stays visual rather than a steep DEM climb in v1).
  * Playable elevated viaducts and ramps computed via OSM bridge/layer ramp interpolation for AKLEH and major arterial flyovers, plus the non-drivable overhead KL Monorail concrete guideway.
  * Underground tunnels (SMART, KLCC/Pavilion/TRX basement tunnels) are stripped in v1 to avoid underground portal complexity.
* **Key districts and landmarks included inside the playable bounds:**
  * **Bukit Bintang (hero detail zone):** Jalan Bukit Bintang, Jalan Sultan Ismail, Bukit Bintang scramble crossing, stylized Pavilion-inspired entrance and crystal fountain plaza, bright-green Cube 10 corner, Sungei Wang / BB Plaza block, Jalan Alor night food street, Changkat Bukit Bintang, Berjaya Times Square silhouette, and the elevated Monorail viaduct with animated trains.
  * **KLCC & Skyline:** Petronas Twin Towers (8-pointed star towers, skybridge, spires), Suria-style podium, KLCC Park, and Menara KL (KL Tower) atop Bukit Nanas.
  * **TRX & Southern Edge:** The Exchange 106 with illuminated crown and TRX plaza.
  * **Kampung Baru:** Traditional timber houses with pitched zinc roofs framed directly against the KLCC skyline, plus the curved glowing Saloma Link pedestrian bridge (visual landmark overhead).
  * **Heritage Core:** Merdeka 118 faceted spire, Petaling Street archway and shophouses, and Dataran Merdeka (Sultan Abdul Samad clock tower facade and green padang).
  * **Major Arteries:** Jalan Ampang, Jalan Tun Razak, Jalan Raja Chulan, Jalan Pudu, and a playable elevated stretch of AKLEH.
* **World edge:** Clean highway gantries and soft auto-braking U-turn barriers at the map boundary so players never fall off the world.

### Offline World Builder (`tools/world/`)
* Python scripts (`uv` managed environment with `numpy`, `shapely`, `requests`) query OpenStreetMap Overpass API once and cache raw JSON locally for deterministic offline rebuilds.
* Extracts and processes:
  * Road lane graph (left-hand drive lanes, one-ways, speed limits, junctions, traffic signals, pedestrian crossings).
  * Multi-layer bridge and flyover elevations (AKLEH ramps, road flyovers, and KL Monorail guideway spline).
  * Building footprints classified by district and OSM tags (`bukit_bintang_mall`, `jalan_alor`, `shophouse`, `kampung`, `glass_tower`, `civic`, `residential`), set slightly back from road kerbs to leave clean sidewalks.
  * Parks, green hills (Bukit Nanas), and rivers (Klang and Gombak).
* Compiles to two static files in `public/world/`:
  * `city.bin`: gzipped JSON containing the global road graph, junctions, signal groups, monorail track, speed cameras, landmark anchors, and race/delivery routes.
  * `blocks.bin`: custom binary container (`KLW1`) of 300m x 300m gzipped JSON chunks ordered closest-to-Bukit-Bintang first, decompressed on demand in Web Workers using browser `DecompressionStream('gzip')`.

---

## 5. Visual Craft, Lighting, and Performance Budgets

### Visual Direction
* Grounded, vibrant, warm tropical Kuala Lumpur, avoiding flat toy-box colours or sterile grey map blocks.
* **Default start time (my call):** Late golden hour / early dusk (`18:45`), so players immediately see warm tropical daylight across the skyline alongside glowing Bukit Bintang LED billboards, Jalan Alor string lights, and lit Petronas Towers. Players can switch time of day (Morning, Afternoon, Dusk, Night) and weather (Clear, Monsoon Rain) at any time from the HUD/settings.
* **Bukit Bintang hero polish:**
  * Animated procedural LED billboard panels along Jalan Bukit Bintang and the Lot 10 / Pavilion junction.
  * Overhead concrete Monorail guideway pillars and animated two-car monorail trains gliding above Jalan Sultan Ismail and Jalan Imbi.
  * Jalan Alor lined with glowing parody signboards, hanging warm string lights, red plastic street tables, and wok steam particles.
* **Materials and Textures:**
  * Shared global shader uniforms (`uTime`, `uWet`, `uRain`, `uNight`, `uWind`, `uSunDir`) wired through `onBeforeCompile`.
  * Baked vertex-color contact ambient occlusion at building bases, kerbs, and overhangs.
  * Curated CC0 scanned PBR surface textures (Poly Haven / ambientCG, max 15 WebP textures at <= 1024px) for asphalt, pavement tiles, plaster, and foliage, combined with procedural canvas atlases for facades, road markings, and neon signs.

### Performance Budgets
* **Desktop (`q = 'high'`):** <= 450 draw calls, <= 2.5M triangles, 60 fps target, `PCFShadowMap` directional shadows, subtle emissive neon glow pass.
* **Mobile (`q = 'low'`):** <= 180 draw calls, <= 600k triangles, 30+ fps target, no heavy post-processing passes, shorter shadow/chunk draw distance, lower traffic/pedestrian caps.
* **Load target:** First playable frame in Bukit Bintang under 10 seconds on a normal mobile connection; full static payload under 20 MB.

---

## 6. Kapcai Bike, Physics, Cameras, and Controls

### Player Bike and Rider
* Procedural detailed Malaysian kapcai (inspired by Y15ZR / EX5 proportions) with spinning wheels, working headlight/brake light/indicators, license plate, and exhaust smoke/backfire puffs.
* Procedural articulated rider wearing a helmet and street jacket who leans into corners, shifts weight during wheelies, and stretches horizontally across the seat during Superman pose.
* Local **Bengkel** customization menu (unlocked with in-game RM earned from stunts, races, and deliveries): bike paint liveries, rim colors, sticker kits, and exhaust tone presets.

### Physics (`src/game/bike.ts`)
* Custom fixed-timestep arcade-sim physics (`dt <= 1/30`, zero external physics engine).
* **Handling:** 5-speed sequential kapcai gearbox, crisp low-end city acceleration (0 to 80 km/h quickly), top speed ~115 km/h upright and ~140 km/h in Superman tuck. Speed-scaled steering with chassis banking roll up to ~40 degrees.
* **Stunts & Rempit Moves:**
  * **Wheelie:** Hold Shift (or Wheelie button) while accelerating to pitch the front wheel up. Earns style combo RM and raises police heat if spotted, with softer steering while up.
  * **Superman Pose:** Hold Space (or Superman button) above 60 km/h to tuck flat on the seat. Reduces drag for maximum top speed and awards high combo points, while widening the turning radius.
  * **Lane-Splitting ("Celah-Celah"):** Narrow 0.78 m collision width lets the bike slip cleanly between stopped or moving cars. Passing within 0.6 m of a vehicle above 40 km/h awards a near-miss bonus and subtle whoosh feedback.
* **Collisions:** Smooth circle push-out against buildings and kerbs; light traffic scrapes wobble the bike and trigger honks; heavy head-on crashes trigger a brief comical tumble and fast remount (no blood, no harsh fail states).

### Cameras and Controls
* **Cameras:**
  * **Third-person chase (default):** Dynamic spring-follow camera with subtle speed FOV widening and corner roll.
  * **First-person handlebar view (`C`):** Procedural handlebars, mirrors, working digital kapcai dash (speed, RPM bar, gear, heat indicator).
  * **Photo mode (`P`):** Free-frame snapshot saved to a local in-browser album.
* **Desktop controls:** `W/S` or `Up/Down` throttle/brake, `A/D` or `Left/Right` steer, `Shift` wheelie, `Space` Superman, `H` horn, `Z/X` signals, `E` get off / interact, `C` camera, `M` street map, `P` photo, `Q` radio, `T` cycle time/weather.
* **Mobile touch controls (both portrait and landscape):** Responsive steer pads (left thumb), Go/Brake pedals plus Wheelie/Superman triggers (right thumb), and compact top/side icons for camera, horn, map, and context-sensitive interact.

---

## 7. Gameplay Systems (KL Street Life)

All systems run through a single `EventBus` and shared `Game` interface (`src/core/types.ts`), keeping modules cleanly decoupled.

* **KL Traffic (`src/game/traffic.ts`):** Instanced left-hand lane-following fleet with recognizable Malaysian silhouettes (compact hatchback Myvi-style, sedan Saga-style, kapcai and parody delivery riders, RapidKL-style city buses, taxis, white vans). Traffic obeys red lights, yields at junctions, and honks when cut off.
* **Pedestrians (`src/game/peds.ts`):** Instanced locals and tourists walking sidewalks and crossing Bukit Bintang scramble crosswalks and Jalan Alor. Never harmed: near-hits or bumps cause them to hop clear or tumble comically, get up, and shout short Manglish/Malay lines ("Oi, jalan bapak kau ke?!", "Slow sikit bro!", "Abang, tengok depan lah!").
* **Speed Limits, AES Cameras, and Polis Trafik (`src/game/law.ts`):**
  * Speed limits come from OSM tags (50 to 80 km/h). Passing an AES speed camera above the limit triggers a white flash, a greyscale saman photo card, and a fine.
  * Heat levels (0 to 3 stars) climb from repeated speeding, stunts near patrol cars, or bumping traffic/pedestrians.
  * **Star 1:** Single Polis Trafik patrol bike/MPV chases with flashing lights and siren.
  * **Star 2:** Faster pursuit with multiple units.
  * **Star 3:** Temporary **Sekatan Jalan Raya (Roadblock)** spawns ahead with orange cones and patrol cars, leaving one kapcai-width escape gap.
  * Breaking line of sight cools heat down; stopping or getting boxed in issues an in-game RM fine (or a funny short errand if broke, such as washing bikes at the bengkel).
* **On-Foot Exploration, Bengkel, and Optional Activities (`src/game/foot.ts`, `src/game/jobs.ts`):**
  * **Street-level dismount anywhere:** Press `E` when stopped to park the kapcai anywhere on street-level sidewalks, plazas, or parks (Bukit Bintang, Jalan Alor, KLCC Park, Dataran Merdeka), with a one-tap recall button if you walk far from your bike. Elevated pedestrian bridges (like Saloma Link) remain visual landmarks and there are no enterable 3D shop interiors in v1.
  * **Bengkel Garage UI:** Accessible from the pause/title menu or roadside bengkel markers as a clean UI overlay featuring a 3D spinning turntable of your kapcai (paint liveries, rims, stickers, exhaust sound presets). If caught broke by police, the broke-errand is a quick, humorous outdoor street-level task (such as scrubbing bikes outside the roadside bengkel or picking up cones) with witty commentary, no extra interior scene required.
  * Interact with mamak / Jalan Alor stalls outdoors to order teh tarik, roti canai, or char kuey teow (gives a temporary boost and funny subtitle banter).
  * Optional quick jobs and street runs (triggered on demand or via phone pings, never forced):
    * **Night Street Sprint:** Point-to-point race against 3 to 5 rival kapcai NPCs through Jalan Bukit Bintang, Jalan Ampang, KLCC, and AKLEH.
    * **Tapau Express:** Timed hot nasi lemak delivery weaving through peak Bukit Bintang traffic.
    * **KL Photo Hunt:** Snap 10 iconic KL landmarks for album stars and RM rewards.

---

## 8. Audio, Dialogue, and Localization

* **Procedural WebAudio Engine (`src/audio/`):**
  * Synthesized kapcai engine (2-stroke / single-cylinder harmonics tied to RPM, gear shift cut, and loud exhaust crackle presets).
  * Street ambience, monsoon rain, near-miss whoosh, horn, AES camera shutter, and police sirens.
  * 3 procedural synth radio stations (KL Night Lo-Fi, Retro Rock Kapak Synth, City Pop Cruise).
* **Language and Subtitles (`src/ui/i18n.ts`, `src/game/lines.ts`):**
  * **UI localization:** Defaults to English with a clean **EN / BM (Bahasa Malaysia)** toggle in Settings (and title screen) covering menus, HUD labels, saman cards, Bengkel, and job prompts.
  * **Dialogue subtitles:** Short, warm, natural Manglish and Bahasa Malaysia lines for pedestrians, police chatter, rival riders, and mamak uncles, paired with a small toggleable English translation note underneath (enabled by default when UI is set to English, optional to turn off for pure local mode).
  * Lightweight synthesized speech/radio blips in v1, with hooks ready to drop in pre-generated Gemini TTS voice clips later without changing gameplay code.

---

## 9. Architecture and Automated Verification

* **Stack:** TypeScript, Vite, Three.js (WebGL2), vanilla HTML/CSS HUD (no React runtime overhead on the render loop).
* **Core layout:**
  * `tools/world/`: Offline Python OSM-to-binary world builder.
  * `src/core/`: Shared types, constants, coordinate helpers, `EventBus`, input manager.
  * `src/world/`: Binary chunk loader, Web Worker geometry builder, districts/buildings, hero KL landmarks, flora, sky/weather, street props.
  * `src/actors/`: Player kapcai + rider, first-person handlebars, instanced traffic fleet, instanced pedestrians, Polis Trafik units.
  * `src/game/`: Bike physics, camera, traffic AI, pedestrian AI, law/police, on-foot mode, jobs/races, photo album, save state.
  * `src/audio/`: WebAudio mixer, kapcai engine synth, SFX, radio.
  * `src/ui/`: Title screen (touring Bukit Bintang), HUD (speedo, heat stars, mini-map, combo popups, subtitles), touch controls, Bengkel garage, map overlay, settings.
  * `src/dev/` & `tools/`: Standalone `gallery.html` visual showcase and Playwright automated screenshot + robot rider scripts (`tools/shot.mjs`, `tools/robot.mjs`, `tools/soak.mjs`).
* **Verification bar:** Every major module has a gallery demo checked via Playwright screenshots (close 2 m, street 10 m, skyline far, dusk/night, mobile viewport, and `q=low`), plus `tsc --noEmit` and robot soak tests verifying zero console errors, zero leaks, and budget compliance.

---

## 10. Explicitly Left to the Builder

* Exact binary layout and compression tuning of `city.bin` and `blocks.bin`.
* Exact vertex budgets, LOD distances, and procedural canvas texture dimensions within the Section 5 draw-call/triangle caps.
* Exact kapcai physics tuning numbers (lean damping, wheelie torque, Superman drag coefficient, camera spring stiffness), to be tuned via playtesting.
* Internal file subdivisions inside `src/world/`, `src/actors/`, `src/game/`, `src/audio/`, and `src/ui/`.
* Selection of the exact <= 15 CC0 Poly Haven / ambientCG surface textures.
* Phased implementation milestones and build order (to be detailed in the implementation plan).
