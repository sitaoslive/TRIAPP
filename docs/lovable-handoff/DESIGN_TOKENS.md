# Design Tokens — Trinity

Canonical palette and typography, reconciled against the actual theme files
at main `23807a6`. Machine-readable copy: `tokens.json` in this folder.

## Palette

| Token | Value | Role |
|---|---|---|
| `trinity-black` | `#000000` | App background |
| `trinity-graphite` | `#161616` | Surface / panel |
| `trinity-orange` | `#FF6A00` | Focal accent (primary actions, active states) — sparingly, not everywhere |
| `editorial-white` | `#F4F3EF` | Primary text on dark |
| `trinity-smoke` | `#B3B3B3` | Secondary/muted text |
| `trinity-border` | `#2A2A2A` | Borders/dividers (web only, see discrepancies) |

## Typography

| Role | Family | Notes |
|---|---|---|
| Headlines | Archivo ExtraBold | Editorial, tight letter-spacing (`-0.02em` on web headings) |
| Body | Inter | UI text, labels, data |
| Pull quotes | Cormorant Garamond, italic | Editorial accents only |

## Reconciliation against the repo (honest discrepancies)

- `apps/web/src/app/globals.css` defines exactly the five canonical colors as
  CSS variables (`--trinity-black/graphite/orange/white/smoke`, lowercase
  hex) plus an extra `--trinity-border: #2a2a2a` that has no Android
  counterpart token. Font stacks name Inter (body), Archivo (headings), and
  Cormorant Garamond italic (`.editorial-accent`) — but **no font loading is
  present** in `layout.tsx`/`globals.css` at this SHA, so web rendering
  falls back to system fonts unless the families are installed locally.
  Archivo weight is not pinned to ExtraBold in CSS.
- `apps/android/.../theme/TrinityTheme.kt` defines the same five colors
  (`TrinityBlack/Graphite/Orange`, `EditorialWhite`, `TrinitySmoke`) in a
  Material 3 `darkColorScheme` (primary orange, background black, surface
  graphite, onSurfaceVariant smoke). **No custom typography** is set —
  Android currently uses the Material default typeface, so Archivo/Inter/
  Cormorant are spec-only on native today.
- Ad-hoc colors exist outside the token set in web components (e.g. focus
  outline `#f97316`, TRI orb/panel shades `#111/#101010/#181818`, showroom
  inline styles). A Lovable client should use the canonical tokens above and
  treat ad-hoc shades as drift to consolidate, not as additional brand
  colors. The one functional exception worth keeping: a visible
  `:focus-visible` outline and reduced-motion handling already exist in
  `globals.css` — preserve both behaviors.

## Usage rules

- Rich near-black surfaces; orange is a focal accent (primary voice control,
  active tab, key CTA), never a wash.
- Minimum 44–48dp touch targets; contrast-checked text (editorial white /
  smoke on black/graphite); scalable text; reduced motion respected.
- No generic "AI dashboard" clutter; editorial hierarchy over dense grids.
