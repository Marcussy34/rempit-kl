# Rempit KL

A browser-based 3D Kuala Lumpur kapcai motorbike exploration and arcade street game built with TypeScript, Vite, and Three.js (`WebGLRenderer`), designed for both desktop and mobile browsers.

Ride through a real OpenStreetMap-compiled 3.7 x 3.5 km Kuala Lumpur core centered on Bukit Bintang Crossing, with Jalan Alor, KLCC (Petronas Twin Towers & Suria KLCC), Menara KL on Bukit Nanas, TRX Exchange 106, Merdeka 118, Kampung Baru, Saloma Link, Petaling Street, Dataran Merdeka, and elevated AKLEH viaducts.

For the full product vision, target visual and gameplay quality bar, architectural principles, and reference materials, read **[docs/VISION_AND_QUALITY.md](docs/VISION_AND_QUALITY.md)**.

## Quick Start

```sh
npm install
npm run dev        # http://localhost:5180
npm run build      # production static bundle in dist/ (~6.9 MB)
npm run preview    # http://localhost:5181
```

To test on a phone over local Wi-Fi or Tailscale:

```sh
npm run build
npm run preview -- --host 0.0.0.0 --port 5181 --strictPort
```

Then open `http://<your-ip>:5181/` (or `http://<your-ip>:5181/?free` to jump straight into Bukit Bintang).

## Controls & Query Flags

### Desktop Controls
- `W / S` or `Up / Down`: Throttle, brake, and reverse
- `A / D` or `Left / Right`: Steer and bank lean
- `Shift`: Wheelie (while accelerating)
- `Space`: Superman aero tuck (above 60 km/h, boosts top speed toward 140 km/h)
- `C`: Cycle camera (Third-person chase, First-person digital handlebar cockpit, Photo orbit)
- `E`: Dismount / mount bike, order at mamak stalls, or open Bengkel
- `R`: Recall parked bike onto nearest clear road edge
- `M`: Interactive KL Street Map and district fast-travel
- `P`: Snap photo for the 10-landmark KL Photo Hunt
- `H`: Horn, `Z / X`: Left / right turn indicators
- `Q`: Cycle WebAudio radio stations, `T`: Cycle time of day and monsoon rain, `Esc`: Pause / close overlays

### Phone Controls
- Responsive touch controls appear automatically in both portrait and landscape orientations (steer pads left, Go / Brake / Wheelie / Superman right, context action pills bottom center, `CAM` and `MENU` top right).

### URL Query Flags
- `?free`: Skip the title tour and spawn directly on Bukit Bintang Crossing
- `?q=low|high`: Force mobile (`low`) or desktop (`high`) quality tier
- `?hour=16.5`: Start at a specific hour (`0..24`, default `16.5` golden afternoon)
- `?rain=0|1`: Set monsoon rain intensity
- `?lang=en|bm`: Start in English or Bahasa Malaysia
- `?mute`: Start with audio muted
- `?view=chase|firstperson|photo`: Start in a specific camera mode

## Repository Layout

- `src/core/`: Coordinate projection (`ORIGIN`, `BOUNDS_GEO`, `CHUNK_SIZE`), global shader uniforms `G`, `EventBus`, `InputController`, shared types
- `src/world/`: `KLW1` binary loader, Web Worker chunk builder, road/collision engine, sky/PMREM IBL/rain, Poly Haven PBR scans, architectural buildings, tropical flora, Malaysian street furniture (`props.ts`), KL Monorail, and handcrafted KL landmarks
- `src/actors/`: Sculpted kapcai and rider, first-person digital handlebar cockpit, instanced KL traffic and Polis fleet, instanced pedestrians
- `src/game/`: Sub-stepped kapcai physics, cameras, traffic AI, pedestrian AI, AES cameras and 0 to 3 star Polis Trafik chases, on-foot mode and mamak stalls, Night Street Sprint, Tapau Express, KL Photo Hunt, save state, and Manglish/Malay dialogue lines
- `src/audio/`: Procedural WebAudio kapcai engine synth, street SFX, monsoon rain, police sirens, and 3 synth radio stations
- `src/ui/`: Minimal HUD, dual-orientation touch controls, live Bukit Bintang title tour, 3D Bengkel turntable workshop, interactive KL map, photo album, settings, and EN/BM localization
- `src/dev/`: Standalone visual showcase (`gallery.html?d=bukit_bintang|skyline|kapcai|traffic|world|hello`)
- `tools/world/`: Offline Python OpenStreetMap pipeline (`config.py`, `fetch_osm.py`, `build.py`) compiling `public/world/city.bin` and `public/world/blocks.bin`
- `tools/scans.py`: Downloads and packs CC0 Poly Haven photographic PBR scans into `public/scan/{hi,lo}/`
- `tools/shot.mjs` & `tools/robot.mjs`: Headless Playwright screenshot and end-to-end desktop/mobile robot verification
- `docs/`: Vision and quality bar (`docs/VISION_AND_QUALITY.md`), design specs, and implementation plans

## Rebuilding World Data & Textures

Pre-compiled KL world binaries (`public/world/`) and packed CC0 PBR scans (`public/scan/`) are committed so the project runs out of the box. To rebuild them from scratch:

```sh
# Rebuild real KL OpenStreetMap world binaries
uv venv --python 3.12 .venv-world
uv pip install --python .venv-world/bin/python numpy shapely requests pytest
.venv-world/bin/python tools/world/fetch_osm.py
.venv-world/bin/python tools/world/build.py

# Re-fetch and pack CC0 Poly Haven PBR surface scans (requires cwebp)
.venv-world/bin/python tools/scans.py
```

## Verification & Tests

```sh
npx vitest run                                      # TypeScript unit tests (57 tests)
.venv-world/bin/pytest tests/test_world_builder.py  # Python world-builder tests (17 tests)
npm run typecheck                                   # Strict tsc --noEmit
npm run build                                       # Production bundle check
node tools/robot.mjs http://localhost:5181 /tmp/out # Desktop + mobile Playwright E2E
```

## Credits & Licensing Notes

- **Map data:** Copyright OpenStreetMap contributors, available under the Open Database Licence (ODbL). `public/world/*.bin` is derived from OpenStreetMap data.
- **Scanned PBR surfaces:** [Poly Haven](https://polyhaven.com/) (CC0 Public Domain).
- **3D engine:** [Three.js](https://threejs.org/) (MIT).
- **Inspirations:** Conceptually inspired by [busdriver.sg](https://busdriver.sg) and [BikeNYC](https://bikenyc.netlify.app/). All source code, 3D procedural geometry, shaders, audio synths, and UI in Rempit KL are original clean-room implementations.
- **Branding:** Uses real public Malaysian street, district, and civic landmark names with plain `"POLIS"` markings on patrol units. Commercial malls, delivery services, and shopfronts use fictional local parodies with zero real corporate logos or official agency crests.
