# Brand Guidelines: Rempit KL

_Direction: KL Motorsport & Expressway_
_Last updated: 2026-12-29_

## Brand Voice & Aesthetic

Rempit KL uses a disciplined Malaysian urban motorsport and expressway wayfinding visual system. Every interface surface stays neutral, matte, and legible so the sunlit 3D Kuala Lumpur world stays the hero.

- No rainbow text gradients or neon cyan accents.
- No purple or blue-navy tinted backdrops.
- No default browser system fonts on visible screens.
- Crisp 1px hairline borders, matte obsidian surfaces, and restrained accent hierarchy.

## Color System

| Token | Value | Role |
| --- | --- | --- |
| `--rkl-bg-void` | `#0a0b0d` | Loading screen void, full-bleed backdrop |
| `--rkl-surface-1` | `rgba(14, 15, 18, 0.82)` | Primary frosted charcoal overlays (title card, HUD pills, menu drawer) |
| `--rkl-surface-2` | `#121418` | Modal frames (Bengkel, KL Map, Photo Album, Settings) |
| `--rkl-surface-3` | `#1c1f25` | Interactive controls, secondary buttons, cards |
| `--rkl-surface-hover` | `#252932` | Hover elevation on buttons and list rows |
| `--rkl-border` | `rgba(255, 255, 255, 0.11)` | Standard 1px hairline divider and frame border |
| `--rkl-border-strong` | `rgba(255, 255, 255, 0.20)` | Focused or emphasized border |
| `--rkl-text` | `#f4f3ef` | Primary off-white text (high contrast on charcoal) |
| `--rkl-muted` | `#9ba1ac` | Secondary labels, subtitles, hints |
| `--rkl-subtle` | `#6c727e` | Micro-labels, coordinates, keyboard caps |
| `--rkl-accent` | `#e5a00d` | Signal amber: primary CTA, RM currency prefix, active tab, focus ring |
| `--rkl-accent-hover` | `#f2b229` | Primary CTA hover |
| `--rkl-accent-ink` | `#110e07` | High-contrast ink on amber controls |
| `--rkl-highway` | `#0b6e4f` | Malaysian JKR expressway emerald: KL badge, street name sign, GO pad, Bengkel highlight |
| `--rkl-danger` | `#dc3545` | Motorsport crimson: speed limit ring, police heat, brake pad, AES ticket |
| `--rkl-info` | `#3b82f6` | Police siren alternate and landmark map pins |

## Typography (Self-Hosted WOFF2 in `public/fonts/`)

- **Display (`--rkl-font-display`):** `Barlow Condensed` (600, 700, 800). Used for the `REMPIT KL` wordmark, modal headers, speedometer numeral, and combo banner.
- **UI & Body (`--rkl-font-sans`):** `Plus Jakarta Sans` (400, 500, 600, 700). Used for all buttons, menus, navigation text, Bahasa Melayu and English copy.
- **Telemetry & Numerals (`--rkl-font-mono`):** `JetBrains Mono` (500, 700) with `font-variant-numeric: tabular-nums`. Used for RM balances, coordinates, gear, speed limit, AES saman ticket, and keyboard keycaps.

## Icons & Motion

- **Icons:** Iconsax-aligned 24x24 rounded-stroke inline SVGs (`stroke-width: 1.75`, round caps and joins) from `src/ui/icons.ts`.
- **Timing:** `100ms` micro (hover, press, focus), `150ms` short (popovers, drawers), `220ms` medium (modals, toasts) with `cubic-bezier(0, 0, 0.2, 1)`. Never `transition: all`.
- **Accessibility:** Visible 2px amber `:focus-visible` ring on all interactive buttons, `@media (hover: hover)` hover guards, and full `@media (prefers-reduced-motion: reduce)` disablement.
