# CONVENTIONS

This is the repository-level contract for code, comments, and UI patterns. Keep
it short and rule-focused so it can be loaded before non-trivial work. It does
not replace [`DESIGN.md`](DESIGN.md).

| For…                                       | Read…                                                          |
| ------------------------------------------ | -------------------------------------------------------------- |
| The visual system (palette, type, spacing) | [`DESIGN.md`](DESIGN.md)                                       |
| Local setup, checks, and package workflow  | [`docs/development.md`](docs/development.md)                   |
| Repository workflow and contribution rules | [`AGENTS.md`](AGENTS.md), [`CONTRIBUTING.md`](CONTRIBUTING.md) |

The rules below are defaults. If a change must depart from them, say why in the
pull request.

## Comments

Default to writing no comments. Code should be self-explanatory through
well-named identifiers, types, and structure.

Reserve comments for non-obvious or out-of-band exceptions:

- Hidden constraints or surprising invariants the reader cannot infer from the
  code.
- Workarounds for specific bugs in upstream libraries or platforms.
- Behavior that would mislead a reader who has not been told otherwise.

Do not:

- Narrate _what_ the code does. The diff and the identifiers already do that.
- Reference the pull request, issue, or task; those belong in the pull request
  description.

If a reviewer might ask "why?", leave a one-line WHY. Otherwise the comment is
not pulling its weight. This applies to source code, infrastructure as code
(Terraform, Kubernetes manifests), and CI workflows alike.

## UI

The full visual system lives in [`DESIGN.md`](DESIGN.md). This section is the
contract every change touching UI must respect.

### Tokens, not literals

- Reference CSS variables (`packages/ui/src/theme.css`) or Tailwind utilities
  tied to them. Never hardcode hex colors, pixel spacing, radii, shadows, or
  font declarations in component code.
- Add a new brand token to `packages/ui/src/theme.css` first, then reference it
  everywhere else.
- Semantic tokens only; the `--*-rgb` raw-triplet form is not used. Use
  `color-mix(in srgb, var(--token) N%, transparent)` for alpha effects.

### Typography

Product UI uses two type families and two weights:

- **Denim** (sans) for headings, labels, and buttons.
- **STK Bureau Serif** for body copy.
- **Regular** (`--font-weight-regular`, 400) and **Strong**
  (`--font-weight-semibold`, 600); nothing renders at 500, 700, or 900.

Additional rules:

- H1 is reserved for page titles. One per page.
- Body base is 17px (`1.0625rem`); never below 14px.
- Body line-height is at least 1.5.
- Serif and sans are not mixed within the same text block.

### Color roles

- The primary CTA uses ink background with signal text. One primary CTA per
  screen.
- Heading text uses `--ink`; body uses `--ink-soft`; captions use
  `--ink-muted`.
- The default surface is cream, elevated cards sit on white, and the page
  background is a light neutral — never pure white, never pure black.
- The lime signal color is never used as a background for large areas.
- Pure black is never used for text.

### Spacing, radii, and shadows

- The spacing scale is the only source of values; arbitrary pixel values are
  not introduced. Section-to-section spacing is at least 64px.
- Radii: `sm: 6px` (inline code, badges), `md: 8px` (inputs), `lg: 12px`
  (cards, code blocks), `xl: 16px` (feature cards, hero, CTAs). Buttons never use
  `rounded-full`.
- Shadows are warm-toned and limited to `shadow-sm` (cards on cream),
  `shadow-md` (dropdowns and popovers), and `shadow-lg` (modals and sheets).
  Heavier shadows are not used.

### Layout and responsive behavior

- Container: `max-width: 1280px`, centered on the page background, with side
  padding of `clamp(16px, 4vw, 48px)`.
- Card grids: CSS grid with a minimum 280px column and 16–24px gaps.
- Dashboard surfaces: a 256px fixed sidebar plus the content area.
- Mobile (<640px): single column, stacked cards, no sidebar, full-width
  buttons; touch targets are at least 44×44px.
- Tablet (640–1024px): two columns where appropriate.
- Desktop (>1024px): sidebar plus content. The sidebar collapses to a hamburger
  menu below 1024px. Section spacing scales from 64px desktop to 48px tablet to
  32px mobile.

### Dark mode and stories

Every new component supports both light and dark themes. A shared component in
`packages/ui` ships with a Storybook story that covers both themes.

### Common pitfalls

- Mixing serif and sans in the same text block.
- Hardcoded colors or pixel values.
- Centered body text; body copy stays left-aligned.
- More than two font weights on one screen.
- Rebaselining a visual snapshot to silence a red check.

## Verification

Before opening a pull request, run the checks that match the change:

```bash
pnpm type-check
pnpm build
pnpm test
pnpm lint
pnpm boundary:check
pnpm license:check
pnpm exec prettier --check .
```

The full local workflow is in [`docs/development.md`](docs/development.md).
