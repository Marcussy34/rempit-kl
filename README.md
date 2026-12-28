# Rempit KL 🇲🇾🏍️

**Ride a Malaysian kapcai motorbike around Kuala Lumpur, right inside your web browser.**

No apps to download from the App Store. No fancy gaming PC needed. Just open it on your laptop or phone, hop on your kapcai at Bukit Bintang, and explore Kuala Lumpur at your own pace.

![Riding a kapcai across Bukit Bintang Crossing in Kuala Lumpur](docs/screenshots/bukit-bintang-day.jpg)

---

## What Can You Do in This Game?

Think of it as a fun, chill virtual tour of Kuala Lumpur on a motorbike, with a bit of cheeky Malaysian street humour:

- **Explore real KL streets and famous landmarks:** Start right at **Bukit Bintang Crossing** under the **KL Monorail**, then ride over to **Jalan Alor**, **Petronas Twin Towers & KLCC**, **KL Tower (Menara KL)**, **TRX**, **Merdeka 118**, **Kampung Baru**, **Saloma Link**, **Petaling Street**, and **Dataran Merdeka**.
- **Do classic kapcai moves:** Squeeze cleanly between cars in KL traffic (*celah-celah*), pop a **wheelie**, or go full **Superman** pose on open roads.
- **Watch out for speed cameras and Polis:** Go too fast past an AES speed camera and you will get flashed with a *saman*! Keep speeding and Polis Trafik will chase you (and even set up a *Sekatan Jalan Raya* roadblock with one narrow gap for your bike).
- **Park your bike and walk around:** Stop anywhere, get off your kapcai, stroll around Bukit Bintang or Jalan Alor, and order *teh tarik*, *roti canai*, or *char kuey teow* from roadside stalls. Walked too far? Tap one button to call your bike back.
- **Visit the Bengkel (Workshop):** Earn in-game RM from stunts, street sprints, *Tapau Express* food deliveries, and taking landmark photos, then paint your bike, swap rims, add stickers, or change your exhaust sound.
- **Change the weather anytime:** Switch between sunny golden afternoon, sunset dusk, KL night lights, and heavy tropical monsoon rain.
- **English & Bahasa Malaysia:** Switch the whole game between English and BM anytime. Street pedestrians and uncles speak natural Manglish and Malay, with helpful English translations underneath for friends from overseas.

---

## Screenshots

### Rainy KL Night at Bukit Bintang
![Riding at Bukit Bintang during a rainy Kuala Lumpur night](docs/screenshots/bukit-bintang-night-rain.jpg)

### Cruising Up to KLCC & Petronas Twin Towers
![Approaching the Petronas Twin Towers and Suria KLCC on a kapcai](docs/screenshots/klcc-skyline.jpg)

### Customizing Your Kapcai at the Bengkel
![Customizing paint, rims, stickers, and exhaust in the 3D Bengkel workshop](docs/screenshots/bengkel-workshop.jpg)

### Works on Your Phone Too (Portrait & Landscape)
<p align="center">
  <img src="docs/screenshots/phone-portrait.jpg" alt="Playing Rempit KL on a mobile phone in portrait mode" width="340" />
</p>

---

## How to Play

### On a Phone
- **Left thumb:** Tap the left and right arrows to steer.
- **Right thumb:** Hold **GO** to accelerate, **BRK** to brake or reverse, **WHL** for a wheelie, and **SUP** for Superman pose (once you are moving fast).
- **Middle buttons:** Tap **E** to get off your bike or order food, **HONK** to honk at traffic, and **SNAP** to take a landmark photo.
- **Top right:** Tap **CAM** to switch between behind-the-bike view and first-person handlebars, or tap **MENU** for the KL Map (you can fast-travel to KLCC, Jalan Alor, Dataran Merdeka, and more!), Bengkel workshop, Weather, Radio, and English / BM language switch.

### On a Computer (Keyboard)
| Button | What it does |
| --- | --- |
| **W / S** or **Up / Down** | Go forward / Brake & reverse |
| **A / D** or **Left / Right** | Steer left and right |
| **Shift** | Pop a wheelie |
| **Space** | Superman pose (above 60 km/h) |
| **C** | Change camera view (behind bike / handlebars / photo) |
| **E** | Get off bike / get back on / order at mamak stall |
| **R** | Call your parked bike back to you |
| **M** | Open the KL Map (click any place to jump there!) |
| **P** | Take a photo of a KL landmark |
| **H** | Honk horn |
| **T** | Switch time of day and rain |
| **Q** | Change radio station |

---

## How to Run It on Your Computer (Step by Step)

If you have never run a project from GitHub before, no worries. Just follow these four simple steps:

1. **Install Node.js (one-time setup):** Go to [nodejs.org](https://nodejs.org/), download the big green **LTS** button, and install it like any normal app.
2. **Download this project:** Click the green **Code** button near the top of this page, click **Download ZIP**, and unzip the folder onto your Desktop.
3. **Open Terminal (Mac) or Command Prompt (Windows):** Open that unzipped `rempit-kl` folder in Terminal, then copy and paste these two lines one by one and press **Enter**:
   ```sh
   npm install
   npm run dev
   ```
4. **Open your browser:** Go to `http://localhost:5180` in Chrome, Safari, or Edge, click **Start Riding**, and enjoy KL!

*(Note: All Kuala Lumpur map files and textures are already included, so you do not need any accounts, passwords, or extra downloads.)*

---

## Project Vision & Quality Guide

Curious where this project is heading, what visual quality bar we are building toward, or which reference projects inspired it? Read our full guide here:

- **[docs/VISION_AND_QUALITY.md](docs/VISION_AND_QUALITY.md):** The end goal, visual realism checklist, roadmap, and all references (including **busdriver.sg**, **BikeNYC**, OpenStreetMap, and Poly Haven).

---

<details>
<summary><strong>For Developers (Commands, Architecture, & Rebuilding Map Data)</strong></summary>

### Useful Commands
```sh
npm run dev                                         # Local dev server (http://localhost:5180)
npm run build                                       # Production static bundle in dist/ (~6.9 MB)
npm run preview -- --host 0.0.0.0 --port 5181       # Preview on local Wi-Fi or Tailscale for phone testing
npx vitest run                                      # TypeScript unit tests (57 tests)
.venv-world/bin/pytest tests/test_world_builder.py  # Python OpenStreetMap pipeline tests (17 tests)
npm run typecheck                                   # TypeScript strict check
node tools/robot.mjs http://localhost:5181 /tmp/out # Desktop + mobile Playwright E2E verification
```

### Handy URL Shortcuts
- `/?free` skips the title screen straight into Bukit Bintang
- `/?q=low` or `/?q=high` forces mobile or desktop graphics quality
- `/?hour=21&rain=1` starts directly in rainy KL night
- `/?lang=bm` starts in Bahasa Malaysia
- `/gallery.html?d=bukit_bintang` (also `skyline`, `kapcai`, `traffic`, `world`) opens isolated 3D visual previews

### Folder Overview
- `src/core/`: Coordinate projection, global shader uniforms, event bus, keyboard and touch input
- `src/world/`: OpenStreetMap chunk streaming worker, roads, sky & IBL reflections, Poly Haven PBR scans, architectural buildings, tropical trees, Malaysian street furniture, KL Monorail, and KL hero landmarks
- `src/actors/`: Kapcai bike & rider, first-person handlebars, instanced Malaysian traffic & Polis fleet, instanced pedestrians
- `src/game/`: Custom fixed-step kapcai physics, cameras, traffic/pedestrian/Polis AI, on-foot mode, side jobs, photo hunt, save state, Manglish/Malay dialogue
- `src/audio/`: 100% WebAudio synthesized engine, street SFX, sirens, rain, and 3 radio stations
- `src/ui/`: Minimal HUD, dual-orientation phone touch controls, Bengkel 3D turntable, KL Map, Photo Album, Settings, EN/BM localization
- `tools/world/` & `tools/scans.py`: Offline Python OpenStreetMap compiler and CC0 Poly Haven texture packer

### Rebuilding Map Data & Surface Scans From Scratch
```sh
uv venv --python 3.12 .venv-world
uv pip install --python .venv-world/bin/python numpy shapely requests pytest
.venv-world/bin/python tools/world/fetch_osm.py
.venv-world/bin/python tools/world/build.py
.venv-world/bin/python tools/scans.py
```

</details>

---

## Credits & Friendly Note

- **Map data:** Copyright OpenStreetMap contributors (ODbL).
- **Photographic surface textures:** [Poly Haven](https://polyhaven.com/) (CC0 Public Domain).
- **3D web engine:** [Three.js](https://threejs.org/) (MIT).
- **Inspired by:** [busdriver.sg](https://busdriver.sg) and [BikeNYC](https://bikenyc.netlify.app/). Every line of code, 3D model, shader, and sound in Rempit KL is written cleanly from scratch.
- Real public Malaysian street, district, and landmark names are used alongside playful local parodies for malls and shops (no real company logos or official agency crests). Keep it safe on real Malaysian roads!
