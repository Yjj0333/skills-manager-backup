---
name: ai-frontend-scaffolder
description: Design unified frontend architecture and skeleton before writing any pages. Use when the user mentions "搭前端", "前端骨架", "前端架构", "前端规范", "设计风格", or asks how to structure their frontend project. Also use when the user complains their AI-written frontend looks inconsistent across pages.
---

# AI Frontend Scaffolder

Guide users through designing a unified frontend skeleton before writing any pages. Discussion in Chinese; outputs in English.

**Core principle:** The problem with AI-written frontends is not ugly pages — it is no unified rules. Design the skeleton first, then build page by page.

## Pipeline Position

This is **Stage 4 of 9** in the AI Project Toolkit pipeline:

1. **ai-project-briefing** — clarify product idea, MVP, scope, flows, business objects
2. **ai-tech-advisor** — choose the technical route and stack
3. **ai-db-designer** — design database from business objects and flows
4. **ai-frontend-scaffolder** — design frontend skeleton and UI rules
5. **ai-backend-api-planner** — design backend responsibilities, API boundaries, auth, validation
6. **backend-skeleton-builder** — build minimal runnable backend skeleton with rules-first approach
7. **backend-architecture-reviewer** — verify and accept the backend architecture
8. **backend-security-checkpoint** — audit API and permission security
9. **backend-deploy-checkpoint** — pre-launch checklist: secrets, build & start, database backup + migration, smoke test, rollback

Stage 3 and 4 (ai-db-designer and ai-frontend-scaffolder) can run in parallel after Stage 2.

Before starting, read `specs/project-brief-spec.md` and `specs/tech-stack-spec.md` if they exist. If no tech stack spec exists, recommend `ai-tech-advisor` first unless the user already provides frontend framework and UI library choices.
After generating `specs/frontend-skeleton-spec.md`, recommend `ai-backend-api-planner` (Stage 5) as the next stage. If `specs/db-design-spec.md` does not exist yet, remind the user that Stage 3 `ai-db-designer` can run first or in parallel.

## When to Use

- Starting to build the frontend of a project
- User complains AI-written frontend looks inconsistent
- After tech stack is chosen, before writing frontend code

**When NOT to use:**
- Project has no frontend (pure API service)
- User just wants to modify a single page
- Backend-only work

## Auto-Detect Existing Context

Scan the project root and `specs/` (older projects may keep these at the project root):

| File | Action if found |
|------|----------------|
| `specs/project-brief-spec.md` (+ `specs/modules/*.md`) | Read for Chinese SRS roles, module boundaries, and Chapter 3 use-case flows / `可选事件流` (to plan routes and loading/empty/error states) |
| `specs/tech-stack-spec.md` | Read for frontend framework + UI library choice |
| `specs/frontend-skeleton-spec.md` | Read and offer to update rather than start fresh |
| `specs/db-design-spec.md` | Read for business object context |
| `.stitch/DESIGN.md`, `.stitch/metadata.json` | Read existing Stitch design system & project ID if Stitch MCP is used |
| `src/`, `pages/`, `components/` | Scan current project state |

If `specs/tech-stack-spec.md` is NOT found, ask user about frontend framework and UI library before proceeding.

## Interaction Flow

1. **Confirm frontend framework & UI library** — from spec or user input
2. **Determine design style** — references or AI recommendation
3. **Define design tokens** — colors, typography, spacing, borders, shadows
4. **Set directory & module rules** — structure based on framework
5. **Define style system** — component reuse, i18n, theme
6. **Confirm and generate** — spec doc + AI rules + token file
7. **Offer code generation** — ask before generating

## Adaptive Depth Strategy

- **Detailed answer** → Summarize, confirm, move on quickly
- **Short answer** → Ask one follow-up
- **Unsure** → Recommend based on project type with reasoning

Always one question per message.

## Step 1: Confirm Frontend Framework and UI Library

If `specs/tech-stack-spec.md` exists:

> 我看到你之前选的技术栈用了 [framework] + [UI library]，继续用这套吗？

If no spec exists, ask framework first:

> 你准备用什么前端框架？
> - A) React — 生态最大，AI 最熟悉
> - B) Vue — 中文生态好，上手快
> - C) Next.js — React 全栈，适合 SEO
> - D) Nuxt.js — Vue 全栈
> - E) 小程序原生 / Taro / uni-app
> - F) 不确定，帮我选

Then ask UI library:

> UI 组件库用哪个？
> - A) Ant Design（React，企业级）
> - B) Element Plus（Vue，中文生态好）
> - C) MUI（React，Material Design）
> - D) shadcn/ui（React，可定制性强）
> - E) 已包含在框架中
> - F) 不确定，帮我选

## Step 2: Determine Design Style

> 接下来确定整体设计风格。你可以：
> - A) 给我几个你喜欢的网站链接，我来分析
> - B) 给我几张参考截图
> - C) 用文字描述你想要的感觉
> - D) 不确定，你推荐一个
> - E) 从现有 Google Stitch 项目导入/同步设计系统（若已启用 Stitch MCP，通过 `list_projects` / `list_design_systems` 或 `stitch::extract-design-md` 提取）

**If user provides references:** Analyze and extract color palette, typography, spacing rhythm, component style, layout pattern. Present structured summary.

**If user is unsure,** recommend based on project type:
- SaaS tool → Modern minimal, clean cards
- Content platform → Reading-optimized, clear hierarchy
- Admin panel → Enterprise style, high info density
- AI product → Tech-forward, dark mode, subtle animations
- Marketing site → Bold typography, visual impact

## Step 3: Define Design Tokens

Based on design style, propose tokens as a structured table:

| Category | Token | Value | Usage |
|----------|-------|-------|-------|
| Color | primary | #1677FF | Buttons, links, active states |
| Color | bg | #FFFFFF | Page background |
| Color | text | #1F1F1F | Body text |
| Typography | font-family | Inter, system-ui | All text |
| Typography | font-size-base | 14px | Body text |
| Spacing | space-unit | 8px | Base spacing unit |
| Spacing | page-padding | 24px | Page container |
| Border | radius-base | 8px | Cards, buttons |
| Shadow | shadow-md | 0 4px 12px rgba(0,0,0,0.08) | Cards, dropdowns |

> 这些 Token 是项目所有样式的统一来源，AI 写页面时不允许硬编码颜色和字号。
> 若项目接入 **Stitch MCP**，`.stitch/DESIGN.md`（或 Stitch Design System）与 `specs/design-tokens.json` 必须保持单一视觉真源同步，禁止两边手动各自漂移。

Confirm with user, adjust as needed.

## Step 4: Set Directory and Module Rules

Propose framework-specific **Strict Feature-First / FSD (Feature-Sliced Design)** directory structure inside the frontend root defined in `specs/tech-stack-spec.md` (`frontend/`, `miniprogram/`, `app/`, `admin/`, or project root for full-stack Next.js).

```
src/
  app/            # App bootstrap, global providers, router wiring
  pages/          # Route entry pages ONLY (compose widgets/features, thin shell)
  widgets/        # Page-level composite blocks (Header, Sidebar, OrderSummaryPanel)
  features/       # Self-contained business domains (auth/, orders/, inbound/)
    <domain>/
      index.ts    # ONLY public barrel export — external imports MUST use this
      ui/         # Domain UI components (private to this feature)
      model/      # Domain hooks, stores, state machines (private)
      api/        # Domain API calls mapped to OpenAPI types (private)
  entities/       # Core read-only domain types & display primitives (user/, product/)
  shared/         # PURE technical utilities ONLY (ui/Button, api/client, tokens, i18n, utils)
```

**Strict Module Boundary & Dependency Rules (Machine-Enforced):**
1. **One-way dependency hierarchy**: `app → pages → widgets → features → entities → shared`. Lower layers NEVER import upper layers; `shared/` MUST contain zero business logic.
2. **No cross-feature deep imports**: Feature A may import Feature B ONLY via `features/B/index.ts` (never `features/B/model/...` or `features/B/ui/...`).
3. **Static boundary linter**: Configure `eslint-plugin-boundaries` (or `dependency-cruiser`) so violating imports fail `npm run lint` / `verify` automatically instead of relying on AI memory.
4. **OpenAPI contract alignment**: `shared/api/client` + `features/*/api/` consume types generated from or locked to the backend OpenAPI 3.1 spec (or `specs/backend-api-spec.md`), rather than hand-inventing request/response shapes.

Ask user to confirm or adjust feature domain names.

## Step 5: Define Style System

### 5a. Component Reuse Rule

> 组件复用规则：UI 结构出现超过 2 次，必须封装为可复用组件。
> 优先级：UI 组件库组件 > 基于组件库封装 > 从零写

### 5b. Multi-language

> 是否需要支持多语言？
> - A) 目前只需要中文
> - B) 需要中英双语
> - C) 未来可能需要，先预留

If B/C: all user-facing text must go through translation files.

### 5c. Theme

> 是否需要主题切换（暗色模式）？
> - A) 只需要默认主题
> - B) 需要亮色/暗色切换
> - C) 未来可能需要，先预留

If B/C: define theme token structure with CSS variables.

### 5d. UI State Rules (loading / empty / error)

> 三态规范：所有列表和详情页必须统一三种状态的组件与样式——loading（加载中）、empty（空数据）、error（请求失败）。
> AI 写页面时不允许自行发明状态样式：空态要告诉用户该做什么（附引导按钮），错误态必须提供重试入口。
> 状态组件放在 `components/ui/`，全站复用。

**Responsive rule:** mobile-first with ONE breakpoint (768px) by default; desktop-only admin panels may fix the layout width instead.

### 5e. Real API & Zero-Mock Boundary Rule

> **零 Mock 生产红线：**
> 1. 正式 `pages/`、`components/`、`services/` 目录**严禁硬编码业务 Mock 数据**（如 `MOCK_*`、`mockOrders`、`dummyList`、`sampleData`）。
> 2. **严禁 `try/catch` 静默降级兜底 Mock**：接口请求失败或返回异常时，绝不允许在 `catch` 中静默返回假数据掩盖故障，必须渲染 `components/ui/` 的统一 `ErrorState` 并提供重试入口。
> 3. **后端未就绪前的唯一合规预览方式**：仅当用户明确要求先行预览界面时，Mock 数据必须独立隔离在 `mocks/` 目录（如 MSW 或独立 mock adapter），严格受 `DEV && VITE_USE_MOCK === 'true'`（或对应框架 dev 环境变量）开关控制且**默认关闭**；生产构建必须禁用该开关，真实接口就绪后立即在 `services/` 走真实 API 联调。
> 4. **Stitch 生成代码的落地护栏**：通过 Stitch MCP（如 `stitch::react-components`）生成的 `src/data/mockData.ts` 或静态演示数据**严禁直接留在正式 `pages/`、`components/`、`features/`、`services/` 生产路径中**；`.stitch/designs/` 仅作设计暂存区，转入正式前端代码时必须拆入 FSD 对应分层，预览期数据移至 dev-gated `mocks/`，联调期直接接入 `features/<domain>/api/` 真实 OpenAPI 接口。

## Step 6: Confirm and Generate

> 以上是前端骨架的完整设计。确认后我会生成：
> 1. `specs/frontend-skeleton-spec.md` — 前端骨架规范（英文）
> 2. `ai-rules/` — AI 规则文件（多平台）
> 3. `specs/design-tokens.json` — 设计 Token
> 4. （可选，若启用 Stitch MCP）`.stitch/DESIGN.md`（及 `.stitch/SITE.md` / `.stitch/metadata.json`），并在你确认摘要后同步到 Stitch Design System
>
> 确认生成吗？

## Step 7: Generate Outputs

### 1. `specs/frontend-skeleton-spec.md` (English)

Contains: tech stack, design style, design tokens table, directory structure, module boundaries, component reuse rules, style system (i18n/theme), UI state rules (loading/empty/error), Zero-Mock API wiring boundary (`services/` vs dev-only `mocks/`), Phase 1 deliverables, AI agent constraints.

### 2. `ai-rules/` directory

Platform-specific rules: AGENTS.md / CLAUDE.md / .cursorrules covering directory conventions, component reuse, token constraints, no hardcoding, and Zero-Mock purity (never place mock arrays or silent catch-to-mock fallbacks inside `pages/`/`components/`/`services/`).

### 3. `specs/design-tokens.json`

From `references/design-token-template.ts`, customized for this project.

### 4. `.stitch/DESIGN.md` & Stitch MCP Sync (Optional, when Stitch MCP is active)

If the user opts into **Stitch MCP**, keep `.stitch/DESIGN.md` aligned with `specs/design-tokens.json` (using `design-md` / `taste-design` structure, plus optional `.stitch/SITE.md` via `site-md`), then **pause and ask for explicit user confirmation** (display name, colors, fonts, roundness) before invoking `stitch::manage-design-system` (`upload_design_md` + `create_design_system_from_design_md`, and `create_project` / `get_project` if no `.stitch/metadata.json` exists yet).

## Step 8: Offer Code Generation

> 前端骨架规范已生成。接下来我可以帮你：
>
> - **A) 生成项目骨架代码** — 目录结构、配置、Token、基础布局组件
> - **B) 生成骨架 + 首页** — 骨架基础上加首页模板
> - **C) 先用 Stitch MCP 生成关键页面原型** — 通过 `stitch::generate-design` / `stitch-loop` 出视觉稿，确认后再按 FSD 骨架落代码
> - **D) 暂时不需要** — 我先看看文档

## Red Flags

| Thought | Reality |
|---------|---------|
| Skip design style, just use defaults | Style inconsistency is the #1 AI frontend problem |
| Tokens are overkill for small projects | Even 3-page sites benefit from consistent tokens |
| User said "just make it look good" | Still must confirm a specific style direction |
| Directory structure doesn't matter yet | It matters MORE before coding starts |
| "Return mock data in `catch` so the page doesn't fail" | Silent catch-to-mock hides real backend failures and ships fake behavior to production |

## Common Mistakes

1. Starting to write pages without skeleton — guarantees inconsistency
2. Not defining component reuse rules — leads to duplicate code everywhere
3. Hardcoding styles instead of using tokens — makes redesign painful
4. Skipping module boundaries — AI will mix unrelated features in one folder
5. Embedding hardcoded mock lists or `catch { return MOCK }` fallbacks inside `pages/` or `services/` instead of wiring real APIs and `ErrorState`
