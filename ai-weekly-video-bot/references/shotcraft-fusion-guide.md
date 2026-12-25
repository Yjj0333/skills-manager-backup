# Shotcraft 电影感融合与 GitHub 高星大片实现指南（v3 正主）

本文档定义 `ai-weekly-video-bot` v3 在 **模式一（1A：AI 科技周报融合电影感口播）** 与 **模式二（1B：每周 GitHub 高星开源项目强鼓点宣传片）** 下的镜头语法、真实源码路径与硬性禁令。所有路径均基于本机已安装的 `video-shotcraft` 实盘核实。

---

## 一、三大铁律（违反任一条即退化回 PPT）

1. **禁止“左半屏缩略网页白框 + 右半屏要点白卡”的汇报 PPT 双栏**：
   - 真实网页（官方博客、GitHub 仓库、ArXiv 论文）必须用 `src/shotcraft/PageCam.tsx` **全屏 1920×1080 出血铺开**，依靠 2.5D 透视俯仰（`rotX/rotY/persp`）与光学景深（`dof`）推近到真正可读的字号（`zoom: 1.15 → 1.65`），而不是缩在 `1120px` 小框里变成 10px 蚂蚁字。
   - 全片全屏单主角镜头（全幅 2.5D `PageCam` / 单主角聚焦 `<Stage>` / 3D 终端 / 全屏动态图表）占比必须 **≥ 65%**；连续两镜严禁复用同一构图。
2. **禁止「假用卡」（复制模板卡进 `src/cards/` 却在场景里手搓裸 `div`）**：
   - 开工第一步必跑 `scaffold_shotcraft_kit.py --remotion-dir <remotion目录> --copy-demos <逗号分隔的真实demo路径>`，将 `PageCam`、`Polish`、`Look`、`DigitRoll`、`ClipCard` 以及本片选定的真实 `demos/*.tsx` 注入工程；
   - 项目自有的 `scripts/verify_scene_craft.py` 同时做卡片保真/真实挂载与场景组件扫描：复制进 `src/cards/` 却未被真实 `import` 并挂载渲染的卡片直接 `FAIL: UNUSED_CARD`，与 `video-talkcraft/template/cards` 相似度不足 0.55 直接 `FAIL: CARD_FIDELITY_FAIL`，零真组件的裸 `div` 场景直接 `FAIL: BARE_DIV_SCENE`。**不要依赖 `.gemini` 下会被 skills-manager 更新的 `card_lint.py` 作为唯一 Usage Gate。**
3. **纹理宽高严格 `≤ 4096px`**：
   - 一律使用 v3 `capture_webpage.py`（默认 `1920×1080` @ 2× = `3840px` 宽，自动按兴趣点切出 `slices/*.png` `3840 × ≤3840 px` + `cutouts/*.png` 元素抠图）；严禁把超过 `4096px` 的整页长图放进 `public/`。

---

## 二、模式一（1A · AI 科技周报盘点）五类标准电影感镜头配方

> 工程基底：`video-talkcraft`（字级 `timing.json` 时间锚点 + `5199` 多轨工作台契约）× `scaffold_shotcraft_kit.py` 注入的 `src/shotcraft/` 套件 + `mix_bgm_ducking.py`（`-22dB/-14dB` 自动闪避 BGM）。

### 1. 高能电影感开场（Hook · 0–15s）
- **真实源码选型**（经 `--copy-demos` 拷入 `src/demos/`）：
  - `opening/spotlight-hero-card/SpotlightHeroCard.tsx`
  - `opening/orbit-ring-title-open/OrbitRingTitleOpen.tsx`
  - `opening/dataviz-landscape-open/DatavizLandscapeOpen.tsx`
- **视觉命门**：使用 `<Stage look={LOOKS.midnight}>`（或 `aurora` / `porcelain`）建立带主光斑、地平线光带、暗角与胶片颗粒的深邃舞台；主标题用 `<TextReveal variant="rise" by="char" ease={EASE.snappy} />` 从遮罩线下利落升起，单屏只留一个视觉焦点。

### 2. 官方博客 / 论文 2.5D 沉浸深读 + DOM 抠图破框浮起（核心证据镜）
- **真实源码参考**：
  - `src/shotcraft/PageCam.tsx`
  - `camera/depth-layer-moves/MultiplaneReal.tsx`
  - `camera/steep-tilt-glide/SteepTiltGlide.tsx`
  - `ui-entrance/research-card-stack-scroll/ResearchCardStackScroll.tsx`
  - `rhythm/speed-ramp-freeze/FreezeAnnotateReal.tsx`
- **标准代码骨架（全幅 2.5D 推轨 + 词锚破框浮起）**：
  ```tsx
  import { PageCam, EASE, ramp, mix, softShadow, Sheen } from '../shotcraft';

  // 1. 全屏 2.5D 网页斜机位推轨（吃 slices.json 里的 3840x<=3840 切片与局部坐标 cx/localY）
  <PageCam
    src="pages/anthropic/slices/slice_0_hero.png"
    pageW={1920}
    pageH={1920}
    bg="#0b0d14"
    dof={{ focusY: 260, strength: 5 }}
    blur={mix(0, 4, liftP)}
    saturate={mix(1, 0.75, liftP)}
    keys={[
      { frame: 0,   cx: 960, cy: 460, zoom: 0.96, rotX: 14, rotY: -11, rotZ: -1.2, persp: 1300 },
      { frame: 75,  cx: target.cx, cy: target.localY, zoom: 1.48, rotX: 7, rotY: -5, rotZ: -0.4, persp: 1400 },
      { frame: 180, cx: target.cx, cy: target.localY + 40, zoom: 1.56, rotX: 6, rotY: -4, rotZ: 0, persp: 1450 },
    ]}
  />

  // 2. 讲到核心结论词锚时，DOM 元素抠图（cutouts/*.png）从页面破框浮起 + 双层物理接触影 + 单次扫光
  {liftP > 0.01 && (
    <div style={{
      position: 'absolute', left: '50%', top: '48%',
      transform: `translate(-50%, -50%) scale(${mix(0.88, 1.06, liftP)}) translateY(${mix(28, 0, liftP)}px)`,
      opacity: liftP, borderRadius: 18, overflow: 'hidden',
      boxShadow: softShadow(mix(8, 52, liftP), { color: '#050814', strength: 1.6 }),
    }}>
      <Img src={staticFile('pages/anthropic/cutouts/cutout_1_article_p.png')} style={{ width: 1080, display: 'block' }} />
      <Sheen progress={sheenP} strength={0.38} />
    </div>
  )}
  ```

### 3. 开源项目 / 命令行 / 代码演示镜
- **真实源码选型**：
  - `camera/terminal-3d/Terminal3D.tsx`
  - `ui-entrance/deck-deal-flyin/DeckDealFlyin.tsx`
  - `effects/scanline-annotate-focus/ScanlineAnnotateFocus.tsx`
  - `src/shotcraft/DigitRoll.tsx`（Star 数 / 参数量滚轮计数，禁止普通静态数字或 `toLocaleString` 跳变）

### 4. 基准跑分与对比反转镜
- **真实源码选型**：
  - Shotcraft：`data/chart-live-moves/AxisRescaleShockV2.tsx`、`effects/slam-entrance-moves/ScoreSlam.tsx`、`data/before-after-slider-scrub/BeforeAfterSliderScrub.tsx`、`data/scroll-brake-moves/BrakeReticleLock.tsx`
  - Talkcraft（必须真实 `import` 渲染并按 `LOOKS` 蒙皮）：`bar-chart-growth.tsx`、`chart-grow.tsx`、`strike-and-replace.tsx`
- **质感加乘**：快速入场/换位包裹 `<SpeedBlur vx={vx} vy={vy}>`（由 `velocity()` 求中心差分速度，静止帧零开销）。

### 5. 换幕转场与收尾总结
- **真实源码选型**：`transition/shot-transitions/WhipBrakeReal.tsx`、`transition/shot-transitions/PortalWipeV2.tsx`、`outro/ui-strip-away-outro/UiStripAwayOutro.tsx`。

---

## 三、模式二（1B · 每周 GitHub 高星开源项目大片）黄金 6 镜规范

> **定位**：60–90 秒产品宣传片级高能视频（单项目深度秀或 Top 3 开源神器快闪）。
> **核心理念**：**音乐先行、强鼓点卡拍（`beatF(n)`）**。默认无冗长口播（纯强节拍 BGM + 巨幅动态排印字卡 + 真实仓库 2.5D 交互实演），亦支持用户可选“30–45 秒极简金句短口播 + BGM 闪避”。
> **交付工作台**：写入 `src/workbench.ts` 清单，交付后通过 `node <video-shotcraft根>/workbench/scripts/open.mjs <工程目录>` 打开 **`5198` 端口 `video-shotcraft` 原生工作台**，并固定双版导出（`github_spotlight.mp4` + `github_spotlight_nobgm.mp4`）。

### 前置数据与节拍准备
1. `fetch_news.py --mode github`（或 `--repo owner/name`）提取：`stars`、`language`、`license`、`pitch`、`install_commands`、`highlights`、`has_benchmark`。
2. `analyze_bgm_beats.py --preset tech-house`（或 `hiphop` / `cat-walk`）生成 `beatsGrid.ts`，所有镜头切点与重音动作一律锚定 `beatF(n)`（误差 `≤ 2f`；整画面大 Slam 全片 `≤ 3` 处）。
3. `capture_webpage.py` 抓取 GitHub 仓库页 `3840 × ≤3840` 切片与 README 架构图/代码块/Benchmark 表 `cutouts/`。

### 黄金 6 镜分镜骨架（约 68–80 秒）

| 镜号 | 拍点时长（参考） | 叙事任务 | 必选 `video-shotcraft` 真实源码组件 |
| :--- | :--- | :--- | :--- |
| **G01 Hook** | `beatF(0)..beatF(16)`（~7.5s） | 一句话痛点反差 / 仓库核心 Slogan 炸场 | `opening/spotlight-hero-card/SpotlightHeroCard.tsx` 或 `opening/fracture/Fracture.tsx` 或 `typography/brand-ink-open/BrandInkOpen.tsx` + `<Stage look={LOOKS.graphite \| LOOKS.lime}>` |
| **G02 Repo Dive & Stars** | `beatF(16)..beatF(40)`（~11s） | GitHub 仓库 2.5D 斜机位俯冲 + Star 里程碑滚轮暴涨 | `src/shotcraft/PageCam.tsx`（`rotX:15, rotY:-14` 俯冲 `#repository-container-header`）+ `DigitRoll.tsx` + `effects/slam-entrance-moves/ScoreSlam.tsx`（卡 `STRONG_KICK_BEATS`） |
| **G03 Zero-to-Run CLI** | `beatF(40)..beatF(72)`（~15s） | README 真实安装与启动命令 3D 终端实演 | `camera/terminal-3d/Terminal3D.tsx` 或 `ui-entrance/document-typewriter-reveal/DocumentTypewriterReveal.tsx`（填入 `install_commands` 真实命令，严禁编造假命令） |
| **G04 Architecture / Features** | `beatF(72)..beatF(108)`（~16s） | 3–4 个杀手级特性物理发牌 + README 架构图破框悬浮 | `ui-entrance/deck-deal-flyin/DeckDealFlyin.tsx` 或 `interaction/canvas-materialize-moves/DiagramCascadeBuild.tsx` + `cutouts/` 架构图 `softShadow(48)` |
| **G05 Benchmark / Ecosystem** | `beatF(108)..beatF(136)`（~13s） | 性能基准碾压（无跑分时展示生态集成矩阵） | 有跑分：`data/chart-live-moves/AxisRescaleShockV2.tsx` / `data/scroll-brake-moves/BrakeReticleLock.tsx`；无跑分：`ui-entrance/integration-hub-map/IntegrationHubMap.tsx` |
| **G06 Open-Source Lockup** | `beatF(136)..beatF(156)`（~9s） | 开源协议（MIT/Apache-2.0）+ `github.com/owner/repo` 字标收束 | `outro/logo-shrink-wordmark-lockup/LogoShrinkWordmarkLockup.tsx` + Freesound `riser → impact → sparkle` 声音收束句式 |
