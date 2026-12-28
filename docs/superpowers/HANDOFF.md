# Rempit KL: Session Resume Handoff

**Updated:** 2026-12-27
**Project Root:** `rempit-kl`
**Status:** Complete (Tasks 1 through 9 implemented, reviewed, and verified)

---

## 1. Exact Resume Checklist (Run Immediately After `/compact`)

1. Read the subagent execution skill (`superpowers:subagent-driven-development`).
2. Read the approved spec: `docs/superpowers/specs/2026-12-27-kl-rempit-simulator-design.md`.
3. Read the approved 9-task plan: `docs/superpowers/plans/2026-12-27-rempit-kl-plan.md`.
4. Call `update_steps` with all 9 tasks (Task 1 set to `in_progress`).
5. Begin **Task 1: Project Scaffold, Core Contracts, and Visual Test Harness** using the `subagent-driven-development` workflow (fresh implementer subagent + reviewer check per task).

---

## 2. Completed Milestones

- [x] Research completed on `busdriver.sg` and `BikeNYC` rendering/world architectures.
- [x] Brainstorming completed with owner (Approach A selected).
- [x] Design specification drafted, builder-reviewed by subagent, updated with owner decisions, and **approved by Mr. Marcus**.
- [x] 9-task implementation plan drafted, self-reviewed, and **approved by Mr. Marcus** with **Subagent-driven** execution selected.
- [ ] Task 1 through Task 9 implementation (not started yet).

Current files in `rempit-kl`:
- `docs/superpowers/specs/2026-12-27-kl-rempit-simulator-design.md`
- `docs/superpowers/plans/2026-12-27-rempit-kl-plan.md`
- `docs/superpowers/HANDOFF.md`

---

## 3. Confirmed Owner Decisions & Non-Negotiable Constraints

- **Audience & Platform:** Built for Malaysians to explore KL and for foreigners to experience KL and Bukit Bintang, working smoothly on both **phones (`q=low`, <= 180 draw calls, <= 600k triangles, 30+ fps)** and **desktop (`q=high`, <= 450 draw calls, <= 2.5M triangles, 60 fps)**.
- **Selected Approach (Approach A):** Universal Three.js (`WebGLRenderer`, `PCFShadowMap`), TypeScript + Vite, vanilla DOM HUD (no React runtime overhead on render loop), no WASM physics engine, no external `.glb` packs, <= 15 CC0 scanned WebP surface textures (<= 1024 px), total static payload < 20 MB.
- **Map Bounds & Origin:**
  - World origin `(0, 0)` = Bukit Bintang crossing (`lat 3.1466, lon 101.7113`).
  - Offset ~3.7 x 3.5 km bounding box (`lon 101.6890..101.7225`, `lat 3.1360..3.1675`) so Bukit Bintang, Jalan Alor, KLCC, KL Tower, TRX, Kampung Baru, Saloma Link, Merdeka 118, Petaling Street, Dataran Merdeka, and an AKLEH stretch all sit cleanly inside map barriers. Expandable later by changing bounds in `tools/world/config.py`.
  - Coordinate convention: 1 unit = 1 metre; `+x` east, `+z` south, `+y` up; models face `+z`; left-hand traffic.
- **Vertical Model:** Flat `y = 0` street plane + recessed Klang/Gombak rivers + sculpted Bukit Nanas hill under Menara KL (skyline hill landmark) + playable elevated AKLEH and arterial flyovers + overhead KL Monorail viaduct with animated trains; underground tunnels stripped in v1.
- **Default Lighting:** Golden hour / early dusk (`18:45`), with live time-of-day (Morning, Afternoon, Dusk, Night) and monsoon rain switcher.
- **Branding & Tone:**
  - Real public street, district, and civic landmark names (Bukit Bintang, Jalan Alor, Petronas Twin Towers, KL Tower, Merdeka 118, Dataran Merdeka, Kampung Baru, Saloma Link, KLCC Park) plus plain "POLIS" text on patrol vehicles (no official PDRM crests or corporate logos).
  - Private retail chains, malls, delivery apps, and transit signage use stylized lookalikes or local parodies (e.g., "TapauNow", "Cube 10", "Bintang Pavilion").
  - Warm, playful Malaysian humour; zero gore/blood; pedestrians jump clear or tumble comically and scold; no jokes mocking race or religion.
- **Localization:** English default UI with live EN / BM (Bahasa Malaysia) toggle; Manglish and Malay street dialogue subtitles with toggleable English translation glosses underneath.
- **On-Foot & Bengkel:** Street-level dismount anywhere (sidewalks, plazas, parks) + one-tap bike recall; Bengkel is a UI overlay with a live spinning 3D kapcai turntable; broke-errand is a quick outdoor street-level task; no enterable 3D interiors or walkable elevated footbridges in v1.

---

## 4. Reference & Environment Notes (No Need to Re-Research)

- **busdriver.sg reference (`https://github.com/zeyu2001/busdriver.sg`):** Public repo with **`license: null`** (never copy code verbatim; build cleanly from scratch). Proven patterns we adopt: offline Python (`numpy` + `shapely`) OSM-to-binary chunks (`city.bin` + `KLW1` chunked gzipped JSON container streamed closest-first via Web Workers and `DecompressionStream('gzip')`), ~100-line custom fixed-step vehicle physics, shared global `G` shader uniforms (`uTime`, `uWet`, `uRain`, `uNight`, `uWind`, `uSunDir`) via `onBeforeCompile`, baked vertex AO, WebAudio procedural synth, standalone `gallery.html` + Playwright screenshot & robot verification.
- **BikeNYC reference (`https://bikenyc.netlify.app/`):** Uses Three.js WebGPU + AO + AVIF facade textures. Inspires our Bukit Bintang architectural density, animated glowing billboards, and visual polish bar while keeping WebGL2 compatibility for phones.
- **Local Toolchain (verified on this Mac):**
  - Node `v24+`, npm `11+`, Python `3.12+`, `uv`.
  - Network operations (`npm install`, `uv pip install`, Overpass OSM fetch, CC0 texture fetch) require `BypassSandbox: true`; local builds/tests run sandboxed first.
- **Mandatory Rules for Main Agent and Every Subagent Prompt:**
  - Start every reply to the user with `"Mr. Marcus,"`.
  - NEVER use em dashes (U+2014), en dashes (U+2013), or fake double hyphens in any output, code comment, doc, or UI string. Include this rule verbatim in every subagent brief.
  - Open every subagent brief with the goal.
  - NEVER run `git commit` or `git push` unless explicitly requested by the user.
