---
version: alpha
name: Headways
description: >
  AI fluency platform for enterprise teams. Light-first editorial aesthetic
  with warm cream backgrounds, deep forest ink, lime signal accents, and
  serif typography. The design evokes a premium broadsheet crossed with a
  modern SaaS product.
colors:
  primary: '#1A2615'
  secondary: '#5A7A52'
  tertiary: '#4A7E38'
  neutral: '#F9F7F5'
  white: '#FFFFFF'
  surface: '#F7F7F7'
  accent: '#B4FB6D'
  ink-soft: '#2D4A26'
  rule: '#E5E0D8'
  rule-strong: '#C9C0B4'
  accent-tint: '#E6F4D7'
  signal-hover: '#9FF73B'
typography:
  h1:
    fontFamily: Denim
    fontSize: 3rem
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: -0.02em
  h2:
    fontFamily: Denim
    fontSize: 2rem
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: -0.01em
  h3:
    fontFamily: Denim
    fontSize: 1.5rem
    fontWeight: 600
    lineHeight: 1.3
  body-lg:
    fontFamily: STK Bureau Serif
    fontSize: 1.125rem
    fontWeight: 400
    lineHeight: 1.55
  body-md:
    fontFamily: STK Bureau Serif
    fontSize: 1.0625rem
    fontWeight: 400
    lineHeight: 1.55
  body-sm:
    fontFamily: STK Bureau Serif
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: Denim
    fontSize: 0.75rem
    fontWeight: 600
    lineHeight: 1
    letterSpacing: 0.08em
  mono:
    fontFamily: JetBrains Mono
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.6
rounded:
  sm: 4px
  md: 6px
  lg: 8px
  xl: 16px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  2xl: 48px
  3xl: 64px
  4xl: 96px
elevation:
  shadow-sm: '0 1px 3px rgba(26,38,21,0.04)'
  shadow-md: '0 4px 16px rgba(26,38,21,0.06)'
  shadow-lg: '0 24px 80px -12px rgba(26,38,21,0.06)'
breakpoints:
  mobile: 640px
  tablet: 1024px
  desktop: 1280px
components:
  button-primary:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.accent}'
    rounded: '{rounded.md}'
    typography: '{typography.label}'
    height: 36px
    padding: '0 16px'
  button-secondary:
    backgroundColor: '{colors.rule}'
    textColor: '{colors.primary}'
    rounded: '{rounded.md}'
    height: 36px
    padding: '0 16px'
  button-ghost:
    backgroundColor: 'transparent'
    textColor: '{colors.tertiary}'
    rounded: '{rounded.md}'
    height: 36px
    padding: '0 16px'
  card:
    backgroundColor: '{colors.neutral}'
    textColor: '{colors.ink-soft}'
    rounded: '{rounded.lg}'
    padding: '24px'
  card-elevated:
    backgroundColor: '{colors.accent-tint}'
    textColor: '{colors.primary}'
    rounded: '{rounded.lg}'
    padding: '24px'
  input:
    backgroundColor: '{colors.white}'
    textColor: '{colors.primary}'
    rounded: '{rounded.md}'
    height: 36px
    padding: '0 12px'
    typography: '{typography.body-sm}'
  nav:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.secondary}'
    height: 64px
    padding: '0 24px'
  badge:
    backgroundColor: '{colors.signal-hover}'
    textColor: '{colors.primary}'
    rounded: '{rounded.sm}'
    typography: '{typography.label}'
    padding: '4px 8px'
---

## Visual Theme & Atmosphere

Headways is an AI fluency platform that captures how senior employees
think with AI, then guides everyone else through those workflows.

**Mood:** Calm, confident, grounded. Premium editorial broadsheet meets
modern SaaS. The visual language communicates warmth and approachability
while maintaining technical sophistication.

**Density:** Medium. Generous whitespace with clear content hierarchy.
Content breathes; nothing feels cramped. Section spacing is 64-96px.

**Design philosophy:** Nature-rooted palette (forest ink, warm cream,
lime signal). Two-typeface editorial system. Light-first with full dark
mode. Minimal shadows, warm-toned when present. One high-energy accent
color used sparingly for maximum impact.

## Color Palette & Roles

The palette uses warm, organic tones with a single electric accent.

| Name         | Hex     | Role                                 |
| :----------- | :------ | :----------------------------------- |
| Ink          | #1A2615 | Primary text, headings, CTA bg       |
| Ink Soft     | #2D4A26 | Secondary text, body copy            |
| Ink Muted    | #5A7A52 | Tertiary text, captions, metadata    |
| Cream        | #F9F7F5 | Card surfaces, content containers    |
| Page         | #F7F7F7 | Page background                      |
| Rule         | #E5E0D8 | Borders, dividers                    |
| Rule Strong  | #C9C0B4 | Emphasized borders                   |
| Accent       | #4A7E38 | Links, active states                 |
| Accent Tint  | #E6F4D7 | Hover backgrounds, subtle washes     |
| Signal       | #B4FB6D | Primary CTA text, badges, highlights |
| Signal Hover | #9FF73B | Signal hover/pressed state           |

### Usage rules

- The primary CTA is ink background (#1A2615) with signal text (#B4FB6D)
- Never use signal/lime as a background color for large areas
- Cream (#F9F7F5) is the default surface; white (#FFFFFF) for elevated cards
- Text hierarchy: ink for headings, ink-soft for body, ink-muted for captions
- The page background (#F7F7F7) is always visible behind the main container

## Typography Rules

Headways uses two type families for a distinct editorial voice:

| Style   | Family           | Size      | Weight | Tracking | Usage               |
| :------ | :--------------- | :-------- | :----- | :------- | :------------------ |
| H1      | Denim            | 3rem      | 600    | -0.02em  | Page titles         |
| H2      | Denim            | 2rem      | 600    | -0.01em  | Section headings    |
| H3      | Denim            | 1.5rem    | 600    | normal   | Subsection headings |
| Body LG | STK Bureau Serif | 1.125rem  | 400    | normal   | Lead paragraphs     |
| Body MD | STK Bureau Serif | 1.0625rem | 400    | normal   | Standard body text  |
| Body SM | STK Bureau Serif | 0.875rem  | 400    | normal   | Captions, metadata  |
| Label   | Denim            | 0.75rem   | 600    | 0.08em   | Buttons, badges     |
| Mono    | JetBrains Mono   | 0.875rem  | 400    | normal   | Code, technical IDs |

### Rules

- H1 is reserved for page titles. One per page.
- Body text base is 17px (1.0625rem), never below 14px.
- Headings use Denim (sans-serif); body uses Bureau Serif (serif). Never mix these roles.
- Prose headings (blog/docs) use weight 400 for a lighter editorial feel.
- Line-height for body text is always 1.5 or higher.
- Never use more than two font weights on a single screen.
- Product UI (packages/ui, apps/web, apps/docs) uses exactly two weights: Regular (400, `--font-weight-regular`) and Strong (600, `--font-weight-semibold`); nothing renders at 500, 700, or 900.

## Component Stylings

### Buttons

| Variant   | Background   | Text         | Border         | Radius | State              |
| :-------- | :----------- | :----------- | :------------- | :----- | :----------------- |
| Primary   | #1A2615 ink  | #B4FB6D lime | none           | 6px    | hover: opacity 0.9 |
| Secondary | transparent  | #1A2615 ink  | 1px solid rule | 6px    | hover: bg cream    |
| Ghost     | transparent  | #4A7E38      | none           | 6px    | hover: bg tint     |
| Brand     | #B4FB6D lime | #1A2615 ink  | none           | 6px    | hover: #9FF73B     |

All buttons: Denim semi-bold, 0.08em tracking, rounded-md (6px). Height and text
size come from the control-size ladder below — 12px through `md`, 14px at
`lg`/`xl`, 16px at `2xl`. Horizontal padding stays per-component.

### Control sizes

One ladder, shared by every button and form control, defined in
`packages/ui/src/components/ui/control-size.ts`. The same `size` is the same
height on a `Button`, `Input`, `NativeSelect` and `SelectTrigger`, so a row of
them lines up without anyone writing a height.

| `size` | Height | Typical use                          |
| :----- | :----- | :----------------------------------- |
| `xs`   | 24px   | Dense table-row actions              |
| `sm`   | 28px   | Toolbars, inline chips               |
| `md`   | 32px   | Compact forms, card headers          |
| `lg`   | 36px   | Default. Page forms, primary actions |
| `xl`   | 40px   | Prominent single actions             |
| `2xl`  | 48px   | Auth screens, marketing-weight CTAs  |

Never set a height class on a control. Pass `size`. If a row looks uneven, the
controls are on different rungs, and the fix is the rung, not a `min-h-*`.

`xs` through `md` keep 12px text at every width, because a 16px line does not fit
in a 24px box. iOS Safari zooms the viewport when a focused field is under 16px,
so those three rungs are desktop-only for `Input` and `NativeSelect`. On a form a
phone will fill, stay at `lg` or above.

### Cards

| Variant     | Background | Border         | Shadow    | Radius |
| :---------- | :--------- | :------------- | :-------- | :----- |
| Default     | #F9F7F5    | none           | shadow-sm | 8px    |
| Elevated    | #FFFFFF    | 1px solid rule | shadow-md | 8px    |
| Interactive | #FFFFFF    | 1px solid rule | hover: +  | 8px    |

**Composition rules:**

- Slots stack with a **16px gap** (`gap-4`); section padding is 24px (`py-6`/`px-6`).
- **Supporting copy belongs in `CardContent`, never the header.** By default a `CardHeader` holds only the `CardTitle` (and an optional `CardAction`). Put descriptions, metadata, and body text inside `CardContent`.
- **`CardSubtitle` is opt-in.** It renders a muted subtitle directly under the title in the header. Use it **only when explicitly asked for a header subtitle**; otherwise default to copy in `CardContent`. Never pair `CardSubtitle` with a `CardAction` in the same header; keep that header to title + action and move the copy to content.

### Tables

`@repo/ui/table` has two variants:

| Variant     | Border/background   | Edge cell padding               | Use inside                                    |
| :---------- | :------------------ | :------------------------------ | :-------------------------------------------- |
| `contained` | own (default)       | normal (`px-4` both edges)      | anywhere — bare `<div>` wrapper is fine       |
| `flush`     | none (caller's job) | **zeroed** on first/last column | `CardContent` only (its `px-6` fills the gap) |

**Rule: never wrap a `flush` table in a bare `<div>`.** `flush` strips the
first column's left padding and the last column's right padding via a
`[&_tr>*:first-child]:pl-0` selector — this selector has higher CSS
specificity than any `px-*`/`pl-*` class you put directly on a `TableHead`/
`TableCell`, so it wins regardless of what the cell's own className says. It's
designed so the table's edge cells line up flush with a `CardContent`'s
`px-6` padding (see `super/orgs.$id.tsx`, `super/_index.tsx` for the correct
pattern). Nest `flush` tables in `CardContent`, not a hand-rolled
`bg-card border rounded` wrapper — that combination silently produces a
header/first-column touching the container's left edge. If you're not
inside a `CardContent`, use `contained` (it draws its own border, background,
and padding) instead of trying to recreate the same box by hand.

**Fixed-width columns:** when a column needs an explicit width, add
`table-fixed` to `<Table>` and put the **same** `w-*` class on both the
`TableHead` and every corresponding `TableCell` in that column — a width
hint on only one side still renders correctly (browsers share one column
width across `<thead>`/`<tbody>`), but symmetry keeps the intent legible and
matches every other exact-width table in the codebase.

**Multi-line cells:** a `TableCell` defaults to `align-middle`. If one
column in a row wraps to two lines (e.g. a title + subtitle) and sibling
columns hold single-line content, add `align-top` to every cell in that row
— otherwise the single-line cells center against the _whole_ two-line
height and end up looking vertically offset from the title line instead of
level with it.

### Inputs

- Background: white (#FFFFFF)
- Border: 1px solid rule (#E5E0D8)
- Focus: border shifts to ink (#1A2615), no colored ring
- Radius: 6px (md)
- Font: inherits the body face
- Height and text size: from the control-size ladder above, via `size`

Dropdowns: use `NativeSelect` for uncontrolled form posts and `Select` when the
value is controlled React state. A bare `<select>` is not allowed — the browser
draws its picker arrow at the border-box edge, where `padding-right` cannot move
it, so the label runs into the chevron.

### Navigation

- Background: page (#F7F7F7) or transparent
- Links: ink-muted text, hover to ink
- CTA: primary button (ink bg, signal text)
- Logo: Headways wordmark in ink
- Height: 64px
- Scroll behavior: shrink to floating glass pill

### Overlays & Drawers

- Dialogs, drawers, and popovers sit on the elevated surface (white in light mode, a lifted surface in dark) above the page background; modals and drawers carry shadow-lg.
- Drawers slide in from a screen edge (300-500ms ease-in-out), never appearing instantly. The scrim fades in alongside.
- The nav-aware drawer (e.g. notifications) docks beside the sidebar, stays non-modal so the nav and app remain clickable, and slides out from behind the pinned nav.

### Resizable panels

- Every horizontally resizable container uses `PanelResizeHandle` with `useResizablePanel` from `@repo/ui/resizable-panel`. Never draw a bespoke grip, pill or dotted handle.
- The handle rests invisible over the panel's own border. Hover, keyboard focus and drag light that border in a 1px `foreground-lighter` line whose top and bottom 10% fade out, with the `col-resize` cursor.
- Column edges shared with the page straddle the border (`inset="straddle"`). Rounded or clipped card panels keep the handle inside (`inset="inside"`), and the line stops short of the corners.
- The resizable container carries no border; the content inside it draws the edge, so the line always lands on that border.
- Widths persist per user in localStorage, step 16px on the arrow keys, and clamp to the panel's min and max.

### Charts

- Bar charts: every bar gets a subtly rounded outer edge (rounded top for vertical bars, rounded right for horizontal), applied to all series in grouped charts, not just one.
- Line charts: include a gradient area fill under the line by default; opt out for a plain line (e.g. multi-series charts where overlapping fills get muddy).
- Series colors come from the `--chart-1`-`--chart-6` tokens so both themes stay legible.

## Layout Principles

### Container

Max-width 1280px, centered on gray page. Side padding:
`clamp(16px, 4vw, 48px)`.

### Spacing scale

| Token | Value | Usage                                 |
| :---- | :---- | :------------------------------------ |
| xs    | 4px   | Tight gaps, icon padding              |
| sm    | 8px   | Inline spacing, small gaps            |
| md    | 16px  | Default component padding, stack gaps |
| lg    | 24px  | Section internal padding              |
| xl    | 32px  | Card padding, major gaps              |
| 2xl   | 48px  | Section separators                    |
| 3xl   | 64px  | Page section spacing                  |
| 4xl   | 96px  | Hero spacing, major vertical rhythm   |

### Grid

- Content: single-column centered, max-width constrained
- Cards: CSS grid, auto-fill, min 280px columns
- Dashboard: sidebar (256px fixed) + content area
- Gap between grid items: 16-24px

### Whitespace philosophy

Generous. Content breathes. Section-to-section spacing is 64px minimum,
96px for major transitions. Cards have 24px internal padding. Never crowd
elements.

## Depth & Elevation

Warm-toned shadows using rgba(26,38,21,...) instead of pure black.

| Level     | Surface | Shadow    | Usage                     |
| :-------- | :------ | :-------- | :------------------------ |
| Page      | #F7F7F7 | none      | Base page background      |
| Container | #F9F7F5 | none      | Main content area (cream) |
| Card      | #FFFFFF | shadow-sm | Elevated cards on cream   |
| Raised    | #FFFFFF | shadow-md | Dropdowns, popovers       |
| Overlay   | #FFFFFF | shadow-lg | Modals, drawers           |

### Shadow tokens

| Token     | Value                                 |
| :-------- | :------------------------------------ |
| shadow-sm | 0 1px 3px rgba(26,38,21,0.04)         |
| shadow-md | 0 4px 16px rgba(26,38,21,0.06)        |
| shadow-lg | 0 24px 80px -12px rgba(26,38,21,0.06) |

### Shapes

| Token | Value | Usage                              |
| :---- | :---- | :--------------------------------- |
| sm    | 4px   | Badges, tags, small chips          |
| md    | 6px   | Inputs, buttons, inline code       |
| lg    | 8px   | Cards, dialogs, code blocks        |
| xl    | 16px  | Feature cards, hero elements, CTAs |

## Do's and Don'ts

### Do

- Use the ink-on-lime pattern only for the single most important CTA per screen
- Maintain WCAG AA contrast ratios (4.5:1 for normal text)
- Use the spacing scale consistently; never invent arbitrary pixel values
- Keep the editorial serif/sans split: Denim for headings, Bureau Serif for body
- Reference CSS custom properties instead of hardcoding hex values
- Test both light and dark modes when building new components

### Don't

- Use the lime signal color (#B4FB6D) as a background for large areas
- Mix serif and sans-serif within the same text block
- Use pure black (#000000) for text; always use ink (#1A2615)
- Use pure white (#FFFFFF) as the page background; use page (#F7F7F7)
- Center-align body text; always left-align for readability
- Use more than two font weights on a single screen
- Apply shadows heavier than shadow-lg; the aesthetic is light and airy
- Use rounded-full (pills) for buttons; max is rounded-xl (16px)
- Build a one-off resize grip; every resizable container shares `PanelResizeHandle`

## Responsive Behavior

| Breakpoint | Width    | Layout                                   |
| :--------- | :------- | :--------------------------------------- |
| Mobile     | < 640px  | Single column, stacked cards, no sidebar |
| Tablet     | 640-1024 | Two-column where appropriate             |
| Desktop    | > 1024px | Full sidebar + content, grid layouts     |

### Touch targets

- Minimum 44x44px for all interactive elements on mobile
- Opt in with the `touchTarget` prop on `Button`, `Input`, `NativeSelect` and
  `SelectTrigger`. It grows the control to 44px and returns it to the rung
  height at a breakpoint: `touchTarget` releases at `sm`, `touchTarget="md"` at
  `md`. Writing `min-h-11` at the call site is how controls ended up stuck at
  44px on desktop.
- A stacked mobile form needs the prop on every control in it, not just the
  submit button, or the fields and the button step apart on a phone.
- Buttons: full-width on mobile, auto-width on desktop
- Nav: collapses to hamburger menu below 1024px

### Collapsing strategy

- Sidebar: hidden below 1024px, replaced by hamburger
- Card grids: stack vertically below 640px
- Hero: image height reduces, text size scales down
- Section spacing: 64px desktop, 48px tablet, 32px mobile

## Agent Prompt Guide

Quick reference for AI coding agents generating Headways UI.

### Color reference

```
Background:  #F7F7F7 (page) / #F9F7F5 (cream) / #FFFFFF (elevated)
Text:        #1A2615 (heading) / #2D4A26 (body) / #5A7A52 (muted)
Brand:       #B4FB6D (signal) / #4A7E38 (accent) / #609E1A (links)
Borders:     #E5E0D8 (rule) / #C9C0B4 (strong)
Destructive: hsl(10 78% 54%)
Warning:     hsl(30 80% 48%)
```

### Ready-to-use patterns

**Primary CTA:**

```html
<button
  style="background:#1A2615; color:#B4FB6D; border-radius:6px; padding:12px 24px; font-family:Denim; font-size:12px; font-weight:600; letter-spacing:0.08em; text-transform:uppercase;"
>
  Start Free Diagnostic
</button>
```

**Card on cream:**

```html
<div
  style="background:#FFFFFF; border:1px solid #E5E0D8; border-radius:8px; padding:24px; box-shadow:0 1px 3px rgba(26,38,21,0.04);"
>
  <h3 style="font-family:Denim; color:#1A2615;">Card Title</h3>
  <p style="font-family:'STK Bureau Serif'; color:#2D4A26;">Card content</p>
</div>
```

**Page layout:**

```html
<body style="background:#F7F7F7;">
  <div style="max-width:1280px; margin:0 auto; padding:0 clamp(16px,4vw,48px);">
    <!-- Content here -->
  </div>
</body>
```
