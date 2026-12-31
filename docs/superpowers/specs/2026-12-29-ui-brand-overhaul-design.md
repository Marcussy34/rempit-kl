# Project A Design Spec: Studio-Grade UI & Brand Overhaul

## Goal

Replace the placeholder `system-ui` typography, purple-navy radial backgrounds, rainbow orange-to-teal gradients, and neon cyan workshop accents across Rempit KL with a cohesive, studio-grade Malaysian urban motorsport and expressway design system (`KL Motorsport & Expressway`).

## Scope & Files

- `brand.md`: Canonical color, font, icon, and motion tokens for all future UI work.
- `public/fonts/`: Self-hosted latin WOFF2 files for `Barlow Condensed` (600/700/800), `Plus Jakarta Sans` (400/500/600/700), and `JetBrains Mono` (500/700) (~170 KB total, zero FOUT, offline-safe).
- `src/ui/icons.ts`: Zero-dependency Iconsax-aligned inline SVG icon builder (camera, menu, wrench, map, sun, radio, photo, globe, volume, volumeOff, settings, arrowLeft, arrowRight, close, play).
- `index.html`: Preload primary fonts, set obsidian `#0a0b0d` theme-color and body base, refine SVG favicon, and render the clean architectural loading screen (`REMPIT` + JKR emerald `KL` badge, KL coordinates eyebrow, 2px signal-amber rail).
- `src/ui/style.css`: Full CSS token and component overhaul across loading screen, title overlay, driving HUD, menu drawer, combo banner, AES saman card, minimap, speedometer, Bengkel workshop, KL map, photo album, settings, and responsive mobile portrait/landscape touch pads. Add `:focus-visible`, `@media (hover: hover)`, and `@media (prefers-reduced-motion: reduce)`.
- `src/ui/hud.ts`: Wire Iconsax icons into `CAM`, `MENU`, and drawer rows; render structured keycap + label prompts; harmonize minimap canvas palette with neutral daylight cartography and JKR emerald accents.
- `src/ui/menus.ts`: Build crisp `REMPIT` + `KL` lockup on title screen, add Iconsax icons to secondary title buttons and modal close buttons, replace neon cyan Bengkel 3D turntable studio lighting and plinth with matte dark concrete studio bay + anodized graphite plinth + fine brushed-amber trim ring, refine full KL map canvas typography (`Plus Jakarta Sans`) and dark neutral cartography.
- `src/ui/touch.ts`: Replace raw Unicode arrows with crisp Iconsax chevron SVGs while preserving exact pointer-capture multi-touch behavior and EN/BM labels.

## Guardrails & Compatibility

- Preserve every existing DOM class hook asserted by `tools/robot.mjs` (`.rkl-title-card .rkl-btn-primary`, `.rkl-modal-head .rkl-btn`, `.rkl-toolbar .rkl-tool-btn`, `.rkl-menu-btn`, `.rkl-menu-drawer`, `.rkl-drawer-item`, `.rkl-drawer-label`, `.rkl-parts-grid`, `.rkl-touch`, etc.).
- Keep `dist/` well under 20 MB, desktop draw calls `<= 450`, mobile draw calls `<= 180`, and zero HUD overlaps on desktop (`1440x900`), mobile portrait (`390x844`), and mobile landscape (`844x390`).
- Zero corporate trademarks or verbatim `busdriver.sg` code.
