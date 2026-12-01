---
name: frontend-skill-router
description: "Frontend router for UI design, Google Stitch MCP prototyping, GSAP motion, redesign, and quality audits (页面设计/Stitch参考图/动效/视觉重构/调用哪个前端skill)."
---

# Frontend Skill Router

Front door for **concrete UI build, Google Stitch MCP visual prototyping, redesign, GSAP motion, screenshot-to-code, and UI audits**. It complements `ai-frontend-scaffolder` (which owns Stage 4 skeleton specs, FSD layout, design tokens, and Zero-Mock API rules — route broad skeleton/architecture planning there).

> Detailed role definitions, pairings, conflict rules, and EN/ZH examples live in [references/trigger-matrix.md](references/trigger-matrix.md). Read it on demand when disambiguating multiple skills.

## Installed Skill Tiers (By Preset)

1. **`开发` Core (Always-On)**:
   - `impeccable` — unified v4+ production UI skill (all 22 sub-commands: `polish`, `critique`, `audit`, `harden`, `bolder`, `quieter`, `distill`, `animate`, `colorize`, `typeset`, `layout`, `delight`, `overdrive`, `clarify`, `adapt`, `optimize`, `onboard`, `shape`, `extract`, `init`, `document`, `live` live in `impeccable/reference/*.md`).
   - `design-taste-frontend` — landing pages, marketing sites, portfolios, editorial sites.
   - `baseline-ui` — final Tailwind / component / a11y guardrail.
2. **`Stitch-设计参考` Preset (Initial Visual Prototypes & Design System Sync)**:
   - Design system & prompts: `stitch::manage-design-system`, `design-md`, `taste-design`, `enhance-prompt`, `site-md`, `stitch::extract-design-md`, `stitch::upload-to-stitch`
   - Generation / variants / multi-page loop: `stitch::generate-design`, `stitch-loop`
   - Stitch → Code & demo: `stitch::react-components`, `react-vite-dashboard`, `shadcn-ui`, `stitch::react-native`, `remotion`
   - Code → Stitch: `stitch::code-to-design`, `stitch::extract-static-html`
3. **`前端-动效视觉` Preset (On-Demand Motion, Brand & Style Extensions)**:
   - GSAP (6): `gsap-core`, `gsap-react`, `gsap-scrolltrigger`, `gsap-timeline`, `gsap-performance`, `gsap-frameworks` (Vue/Nuxt/Svelte)
   - Visual / brand / image: `gpt-taste`, `brandkit`, `redesign-existing-projects`, `image-to-code`, `imagegen-frontend-web`, `imagegen-frontend-mobile`, `high-end-visual-design`, `minimalist-ui`, `industrial-brutalist-ui`, `full-output-enforcement`

## Quick Routing Table

| Artifact / Intent | Primary | Support | Validation |
|---|---|---|---|
| Production app UI, dashboard, forms, polish/audit | `impeccable` | existing design system / `shadcn-ui` | `baseline-ui` |
| Landing page, portfolio, marketing, editorial | `design-taste-frontend` | `high-end-visual-design` (if needed) | `baseline-ui` |
| Existing site/app visual upgrade | `redesign-existing-projects` | `impeccable` (app) / `design-taste-frontend` (site) | `baseline-ui` |
| Stitch visual prototype / edit / variants | `stitch::generate-design` | `stitch::manage-design-system`, `enhance-prompt` | Stitch screenshot audit |
| Stitch `DESIGN.md` & MCP sync | `stitch::manage-design-system` | `design-md` or `taste-design`; `stitch::upload-to-stitch` (>5KB) | User confirmation first |
| Stitch multi-page prototype loop | `stitch-loop` | `site-md`, `design-md` | Browser vs `.stitch/designs/` |
| Stitch screen → React / Dashboard / RN | `stitch::react-components` / `react-vite-dashboard` / `stitch::react-native` | `impeccable`, `shadcn-ui` | `baseline-ui` + FSD & Zero-Mock check |
| Existing frontend code → Stitch | `stitch::code-to-design` | `stitch::extract-static-html`, `stitch::extract-design-md`, `stitch::upload-to-stitch` | `get_screen` check |
| Screenshot/mockup → code | `image-to-code` | style overlay or Stitch Image Flow | `baseline-ui` |
| Brand board / logo / icon language | `brandkit` | `high-end-visual-design` | `baseline-ui` (on build) |
| GSAP motion (React vs Vue/Svelte) | surface skill or `gpt-taste` | `gsap-react` (React) / `gsap-frameworks` (Vue/Svelte) + `gsap-core`/`gsap-scrolltrigger`/`gsap-timeline` | `gsap-performance` |

## Essential Guardrails & Sequencing

1. **Availability & Fallback Check**: Confirm `stitch` MCP tools and selected preset skills exist in the active session before invoking. If `Stitch-设计参考` or `前端-动效视觉` is toggled off (or `stitch` MCP is unavailable), fall back cleanly to `impeccable` / `design-taste-frontend` and mention briefly why.
2. **Stitch Design System First**: For new Stitch projects, align `.stitch/DESIGN.md` with `specs/design-tokens.json` and pause for user confirmation before uploading via `stitch::manage-design-system`. Never leak hex codes or font names into new generation prompts once bound.
3. **Stitch → Production Code Hygiene (FSD + Zero-Mock)**:
   - `.stitch/designs/` is design staging only.
   - When converting Stitch HTML to code (`stitch::react-components`, `react-vite-dashboard`), refactor into `specs/frontend-skeleton-spec.md` FSD layers (`app → pages → widgets → features/<domain> → entities → shared`), wire real `features/*/api/` endpoints, and **strip/relocate generated `src/data/mockData.ts`** (preview-only mocks belong exclusively in dev-gated `mocks/`, never inside formal `pages/`/`components/`/`features/`/`services/` or silent `catch` fallbacks).
4. **Toolkit & Style Discipline**: Inspect existing code first; do not override `specs/project-brief-spec.md`, `specs/tech-stack-spec.md`, or `specs/frontend-skeleton-spec.md`. Run `baseline-ui` last on Tailwind/component edits; use `full-output-enforcement` only when completeness is at risk.

## Output Shape

Before acting, print a compact routing note, then proceed with the workflow:

```text
Skill stack: primary=<skill>; support=<skill(s)>; validation=<skill or checks>.
Reason: <one sentence tied to the user's artifact>.
```
