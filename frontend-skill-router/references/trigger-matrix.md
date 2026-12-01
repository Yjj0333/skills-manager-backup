# Trigger Matrix

Use this reference when more than one frontend skill could apply. Prefer one primary skill, one or two supporting skills, and one validation gate.

## Installed Skill Roles

### A. Impeccable & UI Quality Guardrails

| Skill | What It Does | Trigger When User Says Or Needs | Do Not Use As |
|---|---|---|---|
| `impeccable` | Unified v4+ production frontend design, UX review, polish, hardening, audit, live iteration (bundles 22 sub-commands in `reference/*.md`: `polish`, `critique`, `audit`, `harden`, `bolder`, `quieter`, `distill`, `animate`, `colorize`, `typeset`, `layout`, `delight`, `overdrive`, `clarify`, `adapt`, `optimize`, `onboard`, `shape`, `extract`, `init`, `document`, `live`) | app UI, dashboard/仪表盘, admin/后台, product flow/产品流程, forms/表单, settings/设置, onboarding/引导, empty states/空状态, UX copy/文案, responsive/响应式, a11y/无障碍, performance/性能, polish/打磨, critique/评审, harden/生产化, colorize/配色, typeset/排版, layout/布局, live variant/实时调优 | Backend-only work |
| `baseline-ui` | Tailwind/component quality gate: accessibility, animation limits, typography utilities, layout anti-patterns | Tailwind, React views, UI components/组件, icon-only buttons/纯图标按钮, cn utility, Radix/Base UI/React Aria primitives, h-dvh, z-index scale, skeletons/骨架屏, empty/error states/空状态/错误状态 | Icon design, brand identity, broad visual concepting |
| `full-output-enforcement` | Completeness guard for long output | full code/完整代码, no placeholders/不要占位, don't truncate/不要截断, exhaustive file/完整文件, complete implementation/完整实现 | Design taste or routing decisions |

### B. Google Stitch MCP Suite (Requires `stitch` MCP Server)

| Skill | What It Does | Trigger When User Says Or Needs | Do Not Use As |
|---|---|---|---|
| `stitch::generate-design` | Text/image-to-screen generation, targeted edits, and layout/color variants via Stitch MCP (`generate_screen_from_text`, `edit_screens`, `generate_variants`) | Stitch 生成界面/原型, 文生界面, 草图/截图导入 Stitch 编辑, 生成多个设计变体, edit Stitch screen | Production API wiring without code conversion |
| `stitch::manage-design-system` | Create/update Stitch Design System (`upload_design_md`, `create_design_system_from_design_md`, `apply_design_system`) and retrieve Stitch assets | 同步设计系统到 Stitch, 管理 Stitch design system, 统一多屏视觉规范, 从 Stitch 拉取资产 | Standalone code refactoring |
| `design-md` | Analyze Stitch project screens and synthesize semantic `.stitch/DESIGN.md` | 提取 Stitch 设计文档, 从 Stitch 生成 `DESIGN.md`, 整理设计规范文档 | Direct React/Vue implementation |
| `taste-design` | Generate premium, anti-generic Stitch-ready `DESIGN.md` | 从零写高质量 Stitch `DESIGN.md`, 定义 Stitch 品牌与防模板化视觉体系 | Code audit |
| `enhance-prompt` | Transform vague UI ideas into structured Stitch-optimized prompts | 优化 Stitch 提示词, 把模糊界面想法改写成 Stitch 提示词 | Non-Stitch backend specs |
| `site-md` | Synthesize project constitution & sitemap into `.stitch/SITE.md` for `stitch-loop` | 规划 Stitch 多页站点蓝图, 站点地图/路线图 `SITE.md` | Single-component styling |
| `stitch-loop` | Autonomous baton-passing multi-page site builder via `.stitch/next-prompt.md` + Stitch MCP | 批量/循环生成 Stitch 多页网站, stitch-loop 自动构建多页面 | Complex stateful enterprise backend integration |
| `stitch::react-components` | Convert downloaded Stitch HTML/screens into modular Vite + React TypeScript components (must refactor into FSD + strip `mockData.ts` for toolkit apps) | Stitch 转 React 组件, 把 Stitch 页面落成 React 代码 | Static HTML-only sites |
| `react-vite-dashboard` | Convert Stitch designs into React + Vite dashboards with TanStack Query and accessible tokens (must align with toolkit FSD + real APIs) | Stitch 转管理后台/仪表盘, Stitch dashboard 转 React + TanStack Query | Marketing landing pages |
| `shadcn-ui` | Integrate and customize shadcn/ui components alongside Stitch designs | shadcn/ui 组件集成, Stitch 配 shadcn/ui, Tailwind + Radix 组件库搭建 | Vue/Element Plus projects |
| `stitch::react-native` | Convert Stitch designs into React Native `StyleSheet` components | Stitch 转 React Native 移动端组件 | Web-only React apps |
| `stitch::code-to-design` | Push existing frontend apps (React/Vite/Vue/Angular) into Stitch as design screens + design system | 现有前端代码导入 Stitch, code to Stitch, 把现有页面搬进 Stitch 改版 | Greenfield text-to-design |
| `stitch::extract-static-html` | Extract self-contained static HTML (inlined CSS/images) from built apps for Stitch upload | 导出单文件静态 HTML, 捕获页面当前状态上传 Stitch | Dynamic backend SSR architecture |
| `stitch::extract-design-md` | Extract `DESIGN.md` from local source or live sites when Stitch MCP is absent or as pre-step | 从现有代码/网页提取 `DESIGN.md` | Pure backend work |
| `stitch::upload-to-stitch` | Upload large local images, HTML, or `DESIGN.md` (>5KB) to Stitch avoiding MCP base64 truncation | 上传大体积 `DESIGN.md`/截图/HTML 到 Stitch | Small edits via `edit_screens` |
| `remotion` | Generate smooth walkthrough videos from Stitch project screens via Remotion | Stitch 项目演示视频, 产品界面漫游视频, Remotion 录屏动画 | Interactive web app UI |

### C. Visual Taste, Redesign & Image Concept Skills

| Skill | What It Does | Trigger When User Says Or Needs | Do Not Use As |
|---|---|---|---|
| `design-taste-frontend` | Anti-generic landing, portfolio, marketing, editorial, visual redesign implementation | landing page/落地页, portfolio/作品集, marketing site/营销页, official website/官网, brand page/品牌页, non-templated website/不模板化, visual redesign/视觉重设计, premium consumer/高端消费, agency/创意代理, editorial/编辑感, Awwwards-lite | Dense dashboards, product workflows, data tables |
| `redesign-existing-projects` | Audit and upgrade existing UI without changing stack or behavior | make this existing site/app premium/把现有项目变高级, modernize/现代化, redesign/重设计, improve what is there/在现有基础上优化, keep functionality/不破坏功能 | Greenfield blank-slate design |
| `image-to-code` | Image-first website design and high-fidelity implementation | screenshot to code/截图转代码, image to website/图片转网页, match this mockup/还原设计稿, generated comp to frontend/设计图转前端, high visual fidelity/高保真还原 | Pure UX audit, mobile-only concept images |
| `imagegen-frontend-web` | Premium website section reference images, one image per section | generate website concepts/出网页概念图, landing page design references/落地页参考图, visual comps for every section/每个 section 出图, image direction before coding/先出图再写代码 | Code generation, mobile app screens |
| `imagegen-frontend-mobile` | Premium mobile app screen and flow images | iOS/Android app mockups/移动端 mockup, onboarding flow images/引导流程图, mobile screen concepts/手机界面概念图, phone mockups/手机壳展示 | Websites, desktop dashboards, code |
| `brandkit` | Brand identity boards, logo systems, visual worlds, guideline imagery | brand kit/品牌板, logo direction/logo 方向, identity deck/品牌提案, icon language/图标语言, visual world/视觉世界, brand guidelines/品牌规范 | Component accessibility checks |
| `gpt-taste` | High-motion Awwwards/GSAP page engineering | kinetic landing page/高动效落地页, scroll pinning/滚动固定, animated bento/动效 bento, cinematic campaign/电影感 campaign, advanced GSAP/高级 GSAP, huge editorial spacing/大留白编辑感 | Quiet product UI, accessibility-first dashboards |
| `high-end-visual-design` | Premium agency visual overlay: typography, haptic cards, cinematic spacing, polished motion | make it feel expensive/更高级, high-end agency/高端代理商质感, $150k build, premium visual polish/高级视觉打磨 | Safety-critical utilitarian UI as a primary router |
| `minimalist-ui` | Clean editorial/utilitarian minimalism | minimalist/极简, calm/克制, document-style/文档感, warm monochrome/暖单色, flat bento, no gradients/不要渐变, no heavy shadows/不要重阴影 | Rich brand/campaign motion |
| `industrial-brutalist-ui` | Swiss mechanical, terminal, tactical telemetry aesthetic | brutalist/粗粝主义, declassified/解密档案感, command center/指挥中心, telemetry/遥测, raw industrial dashboard/工业仪表盘, devtool with edge/开发者工具硬核风 | Soft consumer onboarding |
| `stitch-design-taste` | `taste-skill` style semantic `DESIGN.md` prompt rules | taste-skill 风格 `DESIGN.md`, semantic design system prompt/语义化设计系统提示词 | Direct Stitch MCP asset upload (use `stitch::manage-design-system`) |
| `design-taste-frontend-v1` | Legacy v1 taste rules | user explicitly asks for v1/明确要 v1, older project depends on previous taste-skill behavior/旧项目依赖旧规则 | Default new frontend routing |

### D. GSAP Motion Suite

| Skill | What It Does | Trigger When User Says Or Needs | Do Not Use As |
|---|---|---|---|
| `gsap-core` | Core GSAP tweens, eases, `gsap.to`/`from`/`fromTo`, staggers, matchMedia | GSAP 动画基础, ease 曲线, stagger 错落动效, 响应式 `gsap.matchMedia` | Framework lifecycle alone |
| `gsap-react` | `@gsap/react` `useGSAP()` hook, scope ref, `contextSafe`, clean React unmount | React 里用 GSAP, Next.js GSAP, `useGSAP`, React 动画内存泄漏清理 | Vue/Svelte projects |
| `gsap-scrolltrigger` | Scroll-driven triggers, pinning, scrub, snap, `ScrollTrigger.refresh()` | 滚动触发动画, ScrollTrigger, pin 吸顶固定, scrub 视差, 滚动进度联动 | Static micro-hover transitions |
| `gsap-timeline` | Multi-step sequenced animations, labels, position parameters, nested timelines | GSAP 时间线编排, 多段连续开场动画, timeline 同步编排 | Simple single-property hover |
| `gsap-performance` | GPU-accelerated transforms/opacity, avoiding layout thrashing, `ScrollTrigger` batching | 动画卡顿优化, GSAP 掉帧, 60fps 动效调优, avoid layout reflow | Visual art direction |
| `gsap-frameworks` | GSAP patterns for Vue/Nuxt/Svelte/SvelteKit: mounted DOM, scoped selectors, cleanup, ScrollTrigger refresh | GSAP with Vue/Nuxt/Svelte/SvelteKit, onMounted, onMount, onUnmounted, ScrollTrigger cleanup/清理, plugin registration/插件注册 | React GSAP (use `gsap-react`) |

## Primary Skill Decision Tree

1. If the user asks for **Stitch MCP** screen design, editing, or variants, choose `stitch::generate-design` (ensure `stitch::manage-design-system` has synced `DESIGN.md` for new projects).
2. If the user asks to create/extract/sync a Stitch **Design System (`DESIGN.md`)**, choose `stitch::manage-design-system` (paired with `design-md` or `taste-design`).
3. If the user asks to build a multi-page Stitch site autonomously, choose `stitch-loop` (+ `site-md`).
4. If the user asks to convert Stitch screens into code:
   - Dashboard / TanStack Query app → `react-vite-dashboard`
   - General Vite/React components → `stitch::react-components` (+ `shadcn-ui` if shadcn stack)
   - React Native → `stitch::react-native`
   - Walkthrough video → `remotion`
   *(Always apply FSD layer refactoring & Zero-Mock `mockData.ts` cleanup afterward for toolkit apps.)*
5. If the user asks to import existing frontend code back into Stitch, choose `stitch::code-to-design`.
6. If the deliverable is a brand board, logo, identity, visual world, or icon-language concept, choose `brandkit`.
7. If the deliverable is mobile screen images or app-flow images (without Stitch), choose `imagegen-frontend-mobile`.
8. If the deliverable is website reference images only (without Stitch), choose `imagegen-frontend-web`.
9. If the deliverable is code that must match a screenshot/mockup/generated image, choose `image-to-code`.
10. If the work is an existing UI upgrade, choose `redesign-existing-projects`, then pick the surface companion:
    - product/app/dashboard companion: `impeccable`
    - landing/portfolio/marketing companion: `design-taste-frontend`
11. If the surface is product UI, dashboard, admin, app shell, form, workflow, state design, or UX quality, choose `impeccable`.
12. If the surface is landing, portfolio, marketing, editorial, event, product page, or brand website, choose `design-taste-frontend`.
13. If the explicit focus is high-motion creative GSAP page engineering, choose `gpt-taste` (+ `gsap-react` or `gsap-frameworks`).
14. If the explicit focus is only Tailwind/component quality, choose `baseline-ui`.
15. If the explicit focus is GSAP implementation in React/Next.js, choose `gsap-react` (+ `gsap-core`/`gsap-scrolltrigger`/`gsap-timeline`/`gsap-performance`); in Vue/Svelte/Nuxt, choose `gsap-frameworks`.

## Support Skill Pairings

| Primary | Common Support | Why |
|---|---|---|
| `stitch::generate-design` | `stitch::manage-design-system`, `enhance-prompt` | Binds project-level design system and sharpens layout prompts before Stitch calls |
| `stitch::manage-design-system` | `design-md` or `taste-design`, `stitch::upload-to-stitch` | Produces clean `DESIGN.md` and avoids base64 token limits on large uploads |
| `stitch-loop` | `site-md`, `design-md` | Keeps multi-page sitemap and visual style consistent across iterations |
| `stitch::react-components` / `react-vite-dashboard` | `impeccable`, `shadcn-ui`, `baseline-ui` | Refactors flat Stitch output into FSD, strips `mockData.ts` into real API/gated mocks, hardens a11y |
| `stitch::code-to-design` | `stitch::extract-static-html`, `stitch::extract-design-md`, `stitch::upload-to-stitch` | Extracts self-contained HTML + `DESIGN.md` and uploads safely to Stitch |
| `impeccable` | `baseline-ui` | Adds Tailwind/component/a11y guardrails after UX and product decisions |
| `impeccable` | `industrial-brutalist-ui` | Gives a dashboard/devtool a deliberate tactical aesthetic |
| `impeccable` | `minimalist-ui` | Keeps product UI calm, sparse, and editorial |
| `design-taste-frontend` | `baseline-ui` | Verifies implementation quality after visual direction |
| `design-taste-frontend` | `gsap-react` + `gsap-scrolltrigger` | Adds React-safe GSAP motion on marketing/landing pages |
| `redesign-existing-projects` | `impeccable` | Existing product UI redesign |
| `redesign-existing-projects` | `design-taste-frontend` | Existing marketing/portfolio redesign |
| `image-to-code` | `baseline-ui` | Checks accessibility/layout quality after matching the image |
| `brandkit` | `high-end-visual-design` | Adds premium agency-level art direction |
| `gpt-taste` | `gsap-react` + `gsap-scrolltrigger` + `gsap-performance` | Production-safe React GSAP choreography without memory leaks or jank |
| `gpt-taste` | `gsap-frameworks` + `gsap-performance` | Lifecycle-safe GSAP in Vue/Nuxt/Svelte/SvelteKit |
| `gpt-taste` | `baseline-ui` | Catches text overflow, accessible buttons, motion and Tailwind issues |

## Conflict Rules

- `impeccable` v4+ sub-commands: `polish`, `critique`, `audit`, `harden`, `bolder`, `quieter`, `distill`, `animate`, `colorize`, `typeset`, `layout`, `delight`, `overdrive`, `clarify`, `adapt`, `optimize`, `onboard`, `shape`, `extract`, `init`, `document`, `live` are all inside `impeccable` — load `impeccable` + its `reference/<cmd>.md`, never treat them as missing external skills.
- `stitch::manage-design-system` vs `design-md` vs `taste-design` vs `stitch-design-taste`:
  - Existing Stitch screens → `design-md` extracts `.stitch/DESIGN.md`;
  - New Stitch project needing high-taste `DESIGN.md` → `taste-design` (or `stitch-design-taste` if `taste-skill` style preferred);
  - Syncing/applying that `DESIGN.md` to Stitch MCP → `stitch::manage-design-system`.
- `stitch::generate-design` vs `imagegen-frontend-web`: use `stitch::generate-design` when the user wants Stitch MCP screens/HTML/variants; use `imagegen-frontend-web` only when Stitch MCP is unavailable or static concept images are requested.
- `stitch::react-components` / `react-vite-dashboard` vs toolkit Zero-Mock & FSD rules: Stitch build skills default to flat `src/components/` + `src/data/mockData.ts`. In AI Project Toolkit repos, always map output into `specs/frontend-skeleton-spec.md` FSD layers and strip `mockData.ts` from production paths.
- `gsap-react` vs `gsap-frameworks` vs `gsap-core`: use `gsap-react` for React/Next.js (`useGSAP`); use `gsap-frameworks` for Vue/Nuxt/Svelte/SvelteKit; combine with `gsap-core` / `gsap-scrolltrigger` / `gsap-timeline` for motion APIs and `gsap-performance` for 60fps optimization.
- `impeccable` and `design-taste-frontend`: choose by surface. Product tools and dashboards go to `impeccable`; marketing, landing, portfolio, and editorial pages go to `design-taste-frontend`.
- `baseline-ui` and visual design skills: `baseline-ui` validates implementation. It should not choose the art direction.
- `brandkit` and `baseline-ui`: `brandkit` designs identity and icon language; `baseline-ui` checks icon buttons and UI accessibility.
- `high-end-visual-design`, `minimalist-ui`, and `industrial-brutalist-ui`: treat these as style overlays unless the user explicitly asks for that style as the main artifact.
- `full-output-enforcement`: add only when completeness is a risk; it does not decide design.

## Trigger Examples

| User Prompt | Route |
|---|---|
| "Use Stitch MCP to create a design system and generate 3 dashboard variants" | primary `stitch::generate-design`, support `stitch::manage-design-system` + `enhance-prompt`, validation Stitch screenshot audit |
| "Turn these Stitch screens into a Vite + React TanStack Query dashboard" | primary `react-vite-dashboard`, support `impeccable` + `shadcn-ui`, validation `baseline-ui` + FSD/Zero-Mock check |
| "Push our current React app back into Stitch so we can iterate visually" | primary `stitch::code-to-design`, support `stitch::extract-static-html` + `stitch::extract-design-md` + `stitch::upload-to-stitch` |
| "Build a multi-page marketing site in Stitch iteratively" | primary `stitch-loop`, support `site-md` + `design-md`, validation Chrome DevTools comparison |
| "Make this SaaS dashboard feel production-ready" | primary `impeccable`, validation `baseline-ui` |
| "Redesign this old marketing site without breaking behavior" | primary `redesign-existing-projects`, support `design-taste-frontend`, validation `baseline-ui` |
| "Recreate this screenshot as a React page" | primary `image-to-code`, validation `baseline-ui` |
| "Add GSAP ScrollTrigger pinning to this React landing page" | primary `design-taste-frontend` (or `gpt-taste`), support `gsap-react` + `gsap-scrolltrigger`, validation `gsap-performance` + `baseline-ui` |
| "Use GSAP scroll pinning in this Svelte page and clean it up on unmount" | primary `gsap-frameworks`, support `gsap-scrolltrigger` + `gsap-performance` |
| "用 Stitch MCP 根据需求生成几版原型并同步设计系统" | primary `stitch::generate-design`, support `stitch::manage-design-system` + `taste-design` + `enhance-prompt` |
| "把 Stitch 里的设计稿转成 React 组件并接真实接口" | primary `stitch::react-components` (或 `react-vite-dashboard`), support `impeccable` + `shadcn-ui`, validation `baseline-ui` + FSD/Zero-Mock 清理 |
| "把现有前端项目反向导入 Stitch 做改版" | primary `stitch::code-to-design`, support `stitch::extract-static-html` + `stitch::extract-design-md` + `stitch::upload-to-stitch` |
| "把这个 SaaS dashboard 做得更像生产级产品" | primary `impeccable`, validation `baseline-ui` |
| "帮我用 impeccable polish / audit 优化这个页面" | primary `impeccable`, validation `baseline-ui` |
| "React 页面用 GSAP Timeline + ScrollTrigger 做开场动效" | primary `design-taste-frontend`, support `gsap-react` + `gsap-timeline` + `gsap-scrolltrigger`, validation `gsap-performance` |
| "给这个 AI 工具做 logo、品牌板和 icon language" | primary `brandkit`, support `high-end-visual-design` |
| "检查这个 Tailwind component 有没有 UI 问题" | primary `baseline-ui` |
| "完整输出所有文件，不要省略" | add `full-output-enforcement` to the selected primary skill |

## Recommended Routing Note

Use this compact note before acting:

```text
Skill stack: primary=<skill>; support=<skill(s)>; validation=<skill/checks>.
Reason: <why this stack matches the artifact and constraints>.
```

Then continue the task. Do not only recommend skills unless the user asked for advice.
