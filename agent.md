# Rust-SillyTavern (`agent.md`)

> 本文档是 `Rust-SillyTavern` 项目的唯一事实来源（Single Source of Truth），面向所有参与开发的开发者与 AI Agent。
> **任何代码提交、架构调整或功能开发前，必须先阅读并遵守本规范；日常任务拆解、验收标准与实时推进状态见 [`PROGRESS.md`](./PROGRESS.md)，每完成一项任务须同步更新 `PROGRESS.md` 与本文档第 5 节进度状态。**

---

## 1. 项目定位与核心目标

### 1.1 背景与愿景
原版 SillyTavern（当前对标上游 **`v1.19.1`**）功能极其丰富、社区生态深厚，但底层架构历史包袱沉重（Node.js + Express + 原生 JS + jQuery 全局可变状态 + 散落文件读写），导致部署门槛高、大角色库/长对话性能差、Android 端需借助 Termux 折腾。

**Rust-SillyTavern** 采用 **策略 A（现代混合重写）**：用现代架构重塑底层与前端，同时最大限度继承原版酒馆的数据资产、前端核心玩法与第三方 JS 扩展生态。

### 1.2 三大核心目标
1. **彻底重构老架构**：以 **Rust** 承担数据资产、Prompt/世界书引擎、LLM 网关与 SQLite 存储；以 **TypeScript + 现代 Web 前端** 替代原生 jQuery 界面。
2. **最大程度继承原版生态**：
   - **数据资产 ~100% 无损兼容**：角色卡（PNG/JSON v1/v2/v3/CharX）、世界书、正则、预设、聊天记录（JSONL）、主题、背景图、用户人设，均可无损导入导出。
   - **高频前端玩法原生化**：双通道正则、安全 `iframe` HTML/CSS/JS 状态栏、变量系统、Slash 命令、快捷回复、以及兼容酒馆助手（JS-Slash-Runner / `TavernHelper`）提供给角色卡的常用前端 API。
   - **老 JS 扩展兼容层（ST-Compat Shim）**：通过 `window.SillyTavern.getContext()` 垫片、ES Module 路径重写与经典设置面板挂载容器，兼容约 70%–80%+ 社区主流第三方扩展。
3. **单一代码库双端原生交付（Windows 优先 → Android 跟进）**：
   - 基于 **Tauri 2**，前期先在 **Windows** 上完整跑通并编译 `.exe`；
   - 架构从第一天起遵守跨平台约束，后续可直接通过 `cargo tauri android build` 编译为独立 **Android `.apk`**，彻底告别 Node.js 与 Termux。

### 1.3 明确的非目标（Out of Scope，避免范围失控）
- **不兼容**依赖 Node.js 后端运行时的 SillyTavern `server-plugins`（服务端插件），此类需求统一以 Rust 原生模块替代。
- **不承诺 100% 兼容**深度硬改原版内部私有函数或强耦合原版冷门 CSS 布局的极端 DOM 魔改插件（但必须保护本文档第 3.4 节列出的核心兼容锚点）。
- **不使用**纯 Rust GUI 框架（如 egui/Iced）替代 WebView，因为富文本状态栏、CSS 主题与老 JS 扩展强依赖浏览器内核。

---

## 2. 技术栈与核心架构决策（ADR）

### 2.1 选定技术栈

| 层级 | 选型 | 选型理由 |
|---|---|---|
| 应用外壳与打包 | **Tauri 2** | 原生支持 Windows `.exe`（WebView2）与 Android `.apk`（System WebView + NDK），体积小、内存低 |
| Rust 本地服务 | **Axum + Tokio + Reqwest** | 进程内嵌 Loopback HTTP/WebSocket/SSE 服务，统一双端行为 |
| 持久化存储 | **SQLite (`sqlx` / `rusqlite`, WAL + FTS5)** | 毫秒级打开大角色库与上万楼聊天、全文搜索、抗崩溃，同时支持导出标准 JSONL |
| 正则引擎 | **`regex` + `fancy-regex`（Rust 侧）+ 浏览器 `RegExp`（Display 侧）** | 兼容酒馆大量使用的前后瞻断言与反向引用 |
| 分词计数 | **`tiktoken-rs` + `tokenizers`** | 原生高速精确统计 OpenAI / Claude / Llama / Gemini 等常见模型 Token |
| 前端框架 | **TypeScript（strict）+ React 19 + Vite + Zustand + Tailwind CSS** | 生态最成熟、AI 协作稳定、虚拟滚动（`@tanstack/react-virtual`）与移动端性能优秀 |
| 兼容垫片层 | **独立模块 `compat/st-shim/`（TS）+ 按需轻量 jQuery** | 与现代主 UI 隔离，支持一键开关兼容模式 |

### 2.2 关键架构决策记录（ADR）

- **ADR-01：Tauri 2 进程内嵌 Loopback HTTP 服务（`127.0.0.1:<随机端口>`）**
  WebView 不只靠 `invoke()` 通信，而是直接加载进程内 Rust `axum` 启动的本地 HTTP 服务（通过启动期一次性随机 Token + Origin 校验防本机越权）。
  - 收益：老扩展的 `fetch('/api/...')`、本地头像/背景资源 URL、角色卡 `iframe` 状态栏、ES Module 动态 `import` 全部开箱即用；LLM API 经 Rust 转发彻底无 CORS；未来一键开启局域网开关即可电脑/手机互传数据。
- **ADR-02：数据资产无损透传原则（`#[serde(flatten)]`）**
  所有对应 SillyTavern JSON Schema 的 Rust 结构体（角色卡、世界书条目、预设、消息记录、主题等）**必须**包含：
  ```rust
  #[serde(flatten)]
  pub extra_fields: serde_json::Map<String, serde_json::Value>,
  ```
  确保导入原版资产、修改部分字段后再导出，绝不丢失第三方扩展写入的私有字段（如 `extensions.regex_scripts`、`extensions.tavern_helper`、`extra.swipe_info` 等）。
- **ADR-03：双通道正则与安全渲染分离**
  - **Prompt 通道**（发给 AI 前生效）：在 Rust Prompt 管线内执行，支持 `fancy-regex` 兜底 lookaround/backreference；
  - **Display 通道**（仅影响界面展示）：在前端用浏览器原生 `RegExp` 执行，与原版 JS 语义 100% 一致。
- **ADR-04：老扩展 ES Module 路径动态重写**
  Rust HTTP 服务在提供 `data/extensions/third-party/**/*.js` 静态文件时，对经典相对路径导入（如 `../../../../script.js`、`../../../scripts/extensions.js`、`../../../scripts/world-info.js` 等）进行透明重写，指向 `/compat/st-shim/*.js` 垫片模块，使老扩展无需改源码即可加载。
- **ADR-05：Windows 优先，但从 Day 1 强制遵守 Android 兼容护栏**
  1. 禁止硬编码 Windows 盘符或反斜杠 `\`，路径一律使用 `std::path::PathBuf` + 统一抽象 `AppPaths`；
  2. 禁止在核心逻辑中调用外部系统命令行（如 `git`、`python`、`ffmpeg`）；扩展安装必须通过纯 HTTP 下载 GitHub ZIP 归档（或纯 Rust `gix`）实现；
  3. 数据读写全部走内部数据目录抽象，文件导入导出走可插拔接口（Windows 走本地对话框，Android 走 SAF）；
  4. 长流式生成任务预留平台保活钩子（Windows 为空实现，Android 接 Kotlin Foreground Service + WakeLock）。

---

## 3. 前期工程与代码规范

### 3.1 目标仓库目录结构

```text
D:\GAME\Rust-SillyTavern\
├── agent.md                      # 项目总纲、规范、UI 设计与全量进度清单（本文件）
├── Cargo.toml                    # Rust Workspace 根配置
├── .gitignore
├── crates/
│   ├── core/                     # 共享领域模型、错误类型、AppPaths、配置、宏与通用工具
│   ├── assets/                   # 无损资产解析/导出：角色卡(PNG/CharX/JSON)、世界书、预设、JSONL、主题
│   ├── storage/                  # SQLite Schema、迁移脚本、FTS5 检索、备份与 Data Maid
│   ├── prompt/                   # Prompt Manager、世界书触发引擎、宏替换、正则(fancy-regex)、Tokenizer
│   ├── llm/                      # 各家 LLM API 适配器、统一 SSE 流式抽象、Tool Calling、Reasoning 解析
│   └── server/                   # Axum HTTP/WS 服务、ST 兼容路由、静态资源与老扩展 import 路径重写
├── src-tauri/                    # Tauri 2 原生外壳（Windows .exe / Android .apk 入口与平台插件）
├── frontend/                     # 现代 Web 前端（Vite + React 19 + TS + Tailwind + Zustand）
│   ├── src/
│   │   ├── app/                  # 路由、应用初始化、全局布局壳
│   │   ├── components/           # 通用基础 UI 组件（全走设计 Token）
│   │   ├── features/             # 按业务域划分（chat / characters / worldinfo / presets / extensions / settings 等）
│   │   ├── compat/               # ST-Compat 垫片层（getContext / eventSource / TavernHelper 桥接 / 经典挂载区）
│   │   ├── stores/               # Zustand 状态管理
│   │   ├── styles/               # 设计 Token CSS 变量与经典酒馆暗黑拟态主题
│   │   └── i18n/                 # 中/英双语词条（默认简体中文 + 英文）
└── tests/
    └── golden/                   # Prompt 组装 Golden Test 夹具（对齐原版 ST 抓包输出）
```

### 3.2 Rust 编码规范
- **编译与检查门禁**：提交前必须通过 `cargo fmt --all --check`、`cargo clippy --workspace --all-targets -- -D warnings` 与 `cargo test --workspace`。
- **安全边界**：`crates/core`、`crates/assets`、`crates/prompt`、`crates/llm` 强制 `#![forbid(unsafe_code)]`。
- **错误处理**：库 crate（`core/assets/storage/prompt/llm`）使用 `thiserror` 定义结构化错误枚举；应用边界（`server/src-tauri`）统一转换为标准 JSON 错误响应。业务路径禁止 `unwrap()` / `expect()`。
- **异步纪律**：禁止在 Tokio 异步任务里直接做重 CPU 运算（如大 PNG 解码、大世界书/向量扫描、大批量正则），必须走 `tokio::task::spawn_blocking`。
- **SQLite 规范**：所有表结构变更通过版本化 SQL Migration 管理；开启 WAL 模式与外键约束；严禁手拼 SQL 字符串。

### 3.3 TypeScript / 前端编码规范
- 开启 `"strict": true`、`noUnusedLocals`、`noUnusedParameters`；业务代码禁止使用 `any`（ST-Compat 垫片边界允许显式 `unknown` + 注释说明）。
- **状态单一真相源**：主 UI 状态统一由 Zustand Store 管理；ST-Compat 垫片通过订阅/代理与 Store 同步，严禁新 UI 代码直接操作 jQuery DOM。
- **零硬编码配色**：所有颜色、圆角、毛玻璃模糊度、字号必须引用 CSS Token 变量，以支持主题系统与用户 Custom CSS。
- **国际化优先**：所有界面文案从第一天走 `i18n` 词条，支持简体中文（默认）与英文切换。
- **性能规范**：聊天列表强制使用虚拟滚动；消息内的 HTML/JS 状态栏 `iframe` 必须支持**视口外自动休眠/按需渲染**，防止长对话卡顿或移动端发热。

### 3.4 测试与回归铁律
1. **Prompt 组装 Golden Test（最高优先级测试）**：在 `tests/golden/` 中保留原版 SillyTavern 真实导出的请求 JSON（覆盖 Chat Completion 预设、世界书递归/深度插入、Author's Note、正则替换、宏展开），Rust `crates/prompt` 输出必须逐字一致。
2. **资产 Round-trip 无损测试**：任意真实角色卡（含 `extensions` 私有字段）、世界书、预设、JSONL 聊天记录，经过 `导入 -> 存库 -> 导出` 后，核心字段与未知扩展字段均不得丢失。
3. **安全测试**：验证本地 HTTP 服务拒绝无 Token 的跨站请求；验证 `iframe` 状态栏沙箱在用户未授权时不会泄露 API Key / Secrets。

### 3.5 Git 版本管理规范
- **默认主分支**：`main`（始终保持可编译、测试通过状态）。
- **分支策略**：大功能或实验性改动使用短生命周期分支（`feat/<name>`、`fix/<name>`、`refactor/<name>`），通过后再合并回 `main`。
- **提交信息规范（Conventional Commits）**：
  - 格式：`<type>(<scope>): <简明中文或英文描述>`
  - `type`：`feat` / `fix` / `refactor` / `docs` / `test` / `chore` / `perf` / `style`
  - 示例：`feat(assets): support CharaCard v3 PNG iTXt lossless import/export`
- **提交纪律**：每次 commit 聚焦单一职责；严禁将真实 API Key、私人聊天记录（`*.jsonl` / `*.db`）、带版权私人角色卡提交进仓库。

### 3.6 AI Agent 协作规则
1. 开始任何开发任务前，先读取本 `agent.md` 确认架构约束、DOM 锚点契约和当前阶段目标。
2. 不得随意删除或重命名第 4.4 节列出的 ST-Compat 核心 DOM ID / class。
3. 新增 Rust crate 依赖前优先评估体积、跨平台（Windows + Android NDK）编译兼容性，避免引入依赖系统原生 C 库的重型 crate。
4. 每完成一个里程碑或清单条目，同步勾选第 5 节的进度框并在 commit 中记录。

---

## 4. 统一前端设计规范（兼容原版酒馆心智模型）

### 4.1 核心设计原则
- **老玩家零学习成本迁移**：沿用 SillyTavern 经典的**“顶部 9 图标功能抽屉 + 居中沉浸式对话舞台 + 底部输入与快捷操作栏”**空间布局，老玩家打开 3 秒就能找到预设、API、世界书、角色卡、人设、扩展和正则在哪里。
- **现代美学与交互升级**：去除原版拥挤杂乱的表单堆叠，采用**暗色毛玻璃拟态（Dark Glassmorphism）**作为默认视觉语言，配合清晰分组、全局设置搜索、流畅动画与虚拟滚动。
- **一套布局双端自适应**：桌面端（Windows `.exe`）支持左右双栏固定（Pin）；移动端（Android `.apk`）自动折叠为全屏/底部抽屉与单手触控操作。

### 4.2 桌面端与移动端空间布局蓝图

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ [#top-settings-holder] 顶部 9 图标导航栏（1:1 对齐原版酒馆顺序）               │
│  [1 预设/AI] [2 API] [3 格式化] [4 世界书] [5 设置] [6 背景] [7 扩展] [8 人设] [9 角色] │
├──────────────────┬─────────────────────────────────────┬───────────────────┤
│ [#left-nav-panel]│            [#sheld]                 │ [#right-nav-panel]│
│ 左侧抽屉(可 Pin)  │        主对话舞台（背景全屏透出）      │ 右侧抽屉(可 Pin)   │
│                  │  ┌───────────────────────────────┐  │                   │
│ 默认承载：        │  │ [#chat] 虚拟滚动消息流         │  │ 默认承载：         │
│ • AI 响应配置     │  │  ┌─────────────────────────┐ │  │ • 角色卡列表/筛选   │
│ • Prompt Manager │  │  │ .mes[mesid] 单条消息卡片  │ │  │ • 群聊管理         │
│ • 或世界书编辑    │  │  │  [头像] 角色名   [操作栏] │ │  │ • 角色详情/编辑    │
│                  │  │  │  ▶ 思维链(.mes_reasoning) │ │  │ • 角色绑定世界书   │
│                  │  │  │  正文(.mes_text)          │ │  │                   │
│                  │  │  │  [iframe 状态栏沙箱区]    │ │  │                   │
│                  │  │  │  ◀ 1 / 3 ▶ (Swipe 切换)   │ │  │                   │
│                  │  │  └─────────────────────────┘ │  │                   │
│                  │  └───────────────────────────────┘  │                   │
│                  │  ┌───────────────────────────────┐  │                   │
│                  │  │ [#qr--bar] 快捷回复按钮栏      │  │                   │
│                  │  │ [#form_sheld] 底部输入合成区   │  │                   │
│                  │  │ [≡][🪄][📎][#send_textarea][▶] │  │                   │
│                  │  └───────────────────────────────┘  │                   │
└──────────────────┴─────────────────────────────────────┴───────────────────┘
```

### 4.3 顶部 9 图标抽屉精确映射（与原版 SillyTavern 一致）

| 顺序 | 兼容 DOM ID | 面板名称（中/英） | 核心职责 | 桌面端行为 |
|---|---|---|---|---|
| 1 | `ai-config-button` | AI 响应配置（AI Response Config） | 预设选择、采样参数、Prompt Manager 排序、Context/Max Tokens | 左侧滑出，支持 Pin 固定 |
| 2 | `sys-settings-button` | API 连接（API Connections） | 后端类型、Endpoint、API Key（Secrets）、模型选择、Connection Profiles、连通测试 | 顶部/左侧抽屉 |
| 3 | `advanced-formatting-button` | 高级格式化（AI Response Formatting） | Instruct Mode、Context Template、System Prompt、Reasoning 思考块起止标记、Tokenizer | 顶部/左侧抽屉 |
| 4 | `WI-SP-button` | 世界书（World Info / Lorebook） | 全局/角色/聊天绑定世界书、条目编辑、触发规则与扫描设置、导入导出 | 居中宽抽屉或左侧 Pin |
| 5 | `user-settings-button` | 用户设置（User Settings） | 主题配色、字号/聊天宽度、Custom CSS、语言、安全与备份、Data Maid、设置搜索 | 居中/顶部抽屉 |
| 6 | `backgrounds-button` | 背景管理（Backgrounds） | 背景图浏览、文件夹分组、上传、绑定到当前角色/聊天、适应方式 | 顶部抽屉 |
| 7 | `extensions-settings-button` | 扩展中心（Extensions） | **原生内置扩展**（正则、快捷回复、总结、向量 RAG、TTS、生图、翻译、表情、附件、图库、Token 计数器）+ **第三方扩展管理** + **经典扩展挂载区** | 右侧/居中抽屉 |
| 8 | `persona-management-button` | 用户人设（Persona Management） | 多人设头像与描述、默认人设、按角色/聊天锁定、绑定人设世界书 | 右侧抽屉 |
| 9 | `rightNavHolder` | 角色管理（Character Management） | 角色卡与群聊列表、搜索/标签/收藏筛选、导入 PNG/CharX/JSON、创建/编辑角色 | 右侧滑出，支持 Pin 固定 |

### 4.4 ST-Compat DOM 稳定锚点与主题 Token 契约
为保证老 JS 扩展和用户 Custom CSS 尽可能平滑迁移，前端**必须稳定保留**以下关键 DOM 锚点与语义变量：

| 锚点 / 变量 | 所在位置 | 用途 |
|---|---|---|
| `#top-settings-holder` | 顶部导航栏根容器 | 老扩展追加顶部图标或样式覆盖 |
| `#sheld` / `#chat` | 主舞台与消息列表容器 | 消息样式、宽度控制、滚动监听 |
| `.mes[mesid]` / `.mes_text` / `.mes_reasoning` | 每条消息卡片、正文区、思考块 | 主题 CSS、消息装饰扩展、状态栏挂载 |
| `#form_sheld` / `#send_textarea` / `#send_but` / `#mes_stop` | 底部输入区、输入框、发送/停止按钮 | 快捷输入扩展、Slash 命令自动补全 |
| `#options_button` / `#extensionsMenuButton` / `#qr--bar` | 左下角菜单、魔棒扩展菜单、快捷回复栏 | 第三方扩展注册菜单入口 |
| `#extensions_settings` / `#extensions_settings2` | 扩展抽屉内的“经典扩展设置区” | 老扩展自动 `append()` 设置面板的隔离容器 |
| `#left-nav-panel` / `#right-nav-panel` | 左/右可固定抽屉容器 | 布局主题、宽度调整 |
| `--SmartThemeBodyColor`、`--SmartThemeEmColor`、`--SmartThemeQuoteColor`、`--SmartThemeBlurTintColor`、`--SmartThemeShadowColor`、`--SmartThemeBorderColor` | `:root` CSS 变量 | 兼容原版 SillyTavern 主题配色体系 |

### 4.5 响应式断点规范（兼顾 Windows 桌面与 Android 手机）
- **Desktop Wide（`>= 1280px`）**：允许左右抽屉同时 Pin，中央对话区保持舒适阅读宽度（默认 `860px`，支持设置滑块调整至 `100%`）。
- **Desktop Compact / Tablet（`768px – 1279px`）**：最多单侧 Pin，另一侧以覆盖层抽屉展开。
- **Mobile（`< 768px`，Android `.apk` 主场景）**：
  - 顶部 9 图标保持单行等宽触控区（最小点击热区 `40×40px`）；
  - 所有抽屉以全屏滑入面板或底部 Bottom Sheet 呈现；
  - 底部输入栏适配安全区域（`env(safe-area-inset-bottom)`）与软键盘弹起；
  - 消息操作按钮支持长按或轻量展开，避免挤压正文阅读空间。

---

## 5. 原版酒馆（SillyTavern v1.19.1）全量功能清单与进度目标

> 对标 SillyTavern `v1.19.1` 全部核心模块与内置扩展，作为本项目的长期功能目标与进度追踪看板。
> - **状态**：`[ ]` 未开始 · `[/]` 进行中 · `[x]` 已完成
> - **优先级**：`P0`（MVP 必做）· `P1`（核心完整体验）· `P2`（生态与高级能力）· `P3`（锦上添花/长尾能力）
> - **里程碑**：`M0` 骨架 · `M1` Windows MVP · `M2` 中文酒馆核心玩法 · `M3` 生态与老扩展兼容 · `M4` 高级/多模态全家桶 · `M5` Android APK 与跨端同步

### 5.1 工程基建、Tauri 2 外壳与构建发布
- [x] `P0` `M0` 初始化项目仓库、`.gitignore`、`agent.md` 与 Git 版本管理
- [x] `P0` `M0` 初始化 Rust Workspace（`crates/*`）与 Vite + React + TS 前端骨架
- [x] `P0` `M0` 搭建 Tauri 2 外壳 + 进程内嵌 `axum` Loopback HTTP 服务（随机端口 + Session Token）
- [x] `P0` `M0` 搭建 SQLite（WAL + FTS5）初始化与版本化 Migration 框架
- [x] `P0` `M1` Windows `.exe`（NSIS 安装包 + 绿色便携版）打包与自动化校验
- [x] `P1` `M5` Android `.apk`（Tauri 2 + NDK `aarch64`）编译打包
- [x] `P1` `M5` Android 生成期 Foreground Service + WakeLock 保活插件
- [x] `P1` `M5` Android SAF 文件导入导出 + 局域网 Wi-Fi 互传管理页

### 5.2 数据资产与无损兼容层（`crates/assets` + `crates/storage`）
- [x] `P0` `M1` 角色卡导入/导出：PNG `tEXt`/`iTXt`（CharaCard v1 / v2 / v3）与 JSON（`serde(flatten)` 无损）
- [x] `P1` `M2` 角色卡 CharX（`.charx` ZIP 含多资产）导入/导出
- [x] `P0` `M1` 世界书（World Info / Lorebook）JSON 导入/导出与无损保留
- [x] `P0` `M1` 预设（Chat Completion Preset & Text Completion Preset）JSON 导入/导出
- [x] `P0` `M1` 正则脚本（全局正则 & 角色卡内嵌 `extensions.regex_scripts`）JSON 导入/导出
- [x] `P0` `M1` 聊天记录 `.jsonl` 实时无损导入/导出（含 `swipes`、`swipe_id`、`swipe_info`、`extra`）
- [x] `P1` `M2` 主题（Theme JSON）与 Custom CSS 导入/导出
- [x] `P1` `M2` 背景图与角色头像缩略图自动生成与缓存（`thumbnails`）
- [x] `P1` `M3` 自动聊天备份（`chat-backups`）与一键全量迁移备份包（导出/恢复）
- [x] `P2` `M4` 数据清理工具（Data Maid：扫描清理孤儿聊天、无用备份、冗余缓存图片）

### 5.3 LLM API 接入与连接管理（`crates/llm`）
- [x] `P0` `M1` 统一流式 SSE 代理、中断取消（Abort）、错误诊断与重试机制
- [x] `P0` `M1` **Chat Completion** 主流适配器：OpenAI（及任意 OpenAI Compatible / Custom URL）、Anthropic Claude、Google Gemini、OpenRouter、DeepSeek
- [x] `P1` `M2` 更多 Chat Completion 适配器：Azure OpenAI、Volcengine（火山引擎）、MiniMax、NanoGPT、Mistral、Cohere、xAI、Groq
- [x] `P1` `M2` **Text Completion** 后端适配器：Ollama、llama.cpp、KoboldCpp、TextGenWebUI（Oobabooga）、vLLM、TabbyAPI / Aphrodite
- [x] `P2` `M4` 特色后端：NovelAI、AI Horde
- [x] `P0` `M1` Secrets 密钥隔离存储（API Key 不随普通配置明文导出）
- [x] `P1` `M2` Connection Manager / Connection Profiles（API 配置方案一键切换与绑定预设）
- [x] `P1` `M2` Prompt Caching（Claude / OpenAI / Gemini 缓存头与断点支持）
- [x] `P1` `M2` 推理思考块（Reasoning / Thinking）原生协议解析（Claude Thinking、DeepSeek R1、Gemini Thinking、`<think>` 标签）
- [x] `P2` `M3` Tool Calling / Function Calling 调度框架
- [x] `P2` `M4` Token Logprobs 展示与点击重采样、Custom Request Headers/Body 覆写、Request Compression

### 5.4 Prompt 工程与上下文引擎（`crates/prompt`）
- [x] `P0` `M1` **Prompt Manager**（Chat Completion 提示词模块拖拽排序、启用/禁用、角色 `system/user/assistant`、插入深度 `@D`、注入位置）
- [x] `P0` `M1` **Prompt Golden Test 回归测试套件**（对齐原版 ST v1.19 真实抓包输出）
- [x] `P0` `M1` **Itemized Prompts / Prompt Inspector**（发送前/发送后逐块预览最终 Prompt 与 Token 分布）
- [x] `P0` `M1` **World Info（世界书）完整引擎**：
  - [x] `P0` `M1` 主键/次键、正则键、大小写敏感/全词匹配、Selective 逻辑（AND ANY / NOT ALL / NOT ANY / AND ALL）
  - [x] `P0` `M1` 插入位置（`before_char` / `after_char` / `before_an` / `after_an` / `@D` 指定深度 / `EM Top/Bottom`）与 Order 排序
  - [x] `P0` `M1` 扫描深度、Token 预算控制、常驻（Constant）与禁用
  - [x] `P1` `M2` 递归触发（防递归、禁止被递归、最大递归步数）、触发概率（Probability）、Sticky / Cooldown / Delay 时效控制、Inclusion Group 互斥权重组
  - [ ] `P1` `M2` 作用域绑定：全局世界书、角色主/辅世界书、聊天绑定世界书、人设绑定世界书
- [x] `P0` `M1` 基础宏系统（`{{char}}`、`{{user}}`、`{{persona}}`、`{{scenario}}`、`{{time}}`、`{{date}}`、`{{random}}`、`{{pick}}`、`{{roll}}`、`{{lastMessage}}`、`{{getvar}}` / `{{setvar}}` 等）
- [x] `P0` `M1` **Author's Note**（作者注释：支持聊天/角色级设置、插入深度与角色类型）与 **Character's Note**
- [x] `P0` `M1` 多引擎 **Tokenizer**（`tiktoken` cl100k/o200k、Llama/SentencePiece/HF `tokenizers`、估算回退）
- [ ] `P1` `M2` **Instruct Mode / Context Template / System Prompt / Chat Templates**（面向 Text Completion 模型）
- [ ] `P1` `M2` Reasoning 自动解析、折叠展示、可选是否发回上下文
- [x] `P2` `M4` Sampler 采样参数全集（Temperature / Top-P / Top-K / Min-P / Typical-P / TFS / Repetition Penalty / DRY / XTC / Mirostat / Seed / Stop Strings）
- [x] `P2` `M4` Logit Bias 预设管理与 CFG Scale 支持

### 5.5 核心聊天体验与消息交互
- [x] `P0` `M1` 欢迎页（Welcome Screen：最近聊天快速续聊、快捷导入卡片）
- [x] `P0` `M1` 虚拟滚动消息流、Markdown 渲染、代码高亮、平滑流式打字显示
- [x] `P0` `M1` 基础对话操作：发送、停止生成、继续生成（Continue）、重新生成（Regenerate）、代写（Impersonate）、静默续写、隐藏楼层（Hide / Exclude from Prompt）
- [x] `P0` `M1` **Swipes**（单楼层多候选回复生成、左右切换、删除单条 Swipe）与 **Swipe Picker** 网格选择
- [x] `P0` `M1` 消息编辑、删除、回溯重来、插入系统/旁白消息
- [x] `P1` `M2` **聊天分支与书签（Branches & Checkpoints / Bookmarks）**，支持可视化分支树切换
- [x] `P1` `M2` 聊天记录全文搜索（基于 SQLite FTS5）与按楼层跳转
- [x] `P1` `M2` 批量编辑模式（Bulk Edit Overlay：多选删除/隐藏/分支）
- [x] `P1` `M3` **群聊（Group Chats）**：多角色成员管理、发言策略（自然顺序 / 列表顺序 / 手动点名 / 静音 / 合并卡片模式）、群聊头像合成
- [x] `P2` `M4` 聊天统计（Stats：总字数、消息数、生成耗时/Tokens per second）、输入区 Markdown 快捷格式化、全键盘快捷键与无障碍（a11y）

### 5.6 角色卡、用户人设与资产管理
- [x] `P0` `M1` 角色卡库：网格/列表切换、搜索、排序、收藏（Favorites）、标签（Tags）多条件过滤与管理
- [x] `P0` `M1` 角色卡编辑器：名称、描述、性格、场景、首条消息（First Message）、多开场白（Alternate Greetings）、示例对话、创作者备注、标签、系统提示词覆写
- [x] `P0` `M1` **用户人设（Persona Management）**：多套人设（头像/名称/描述/位置）、设为默认、锁定到指定角色或单个聊天、绑定人设世界书
- [x] `P1` `M2` **背景管理（Backgrounds）**：上传、文件夹分类、批量管理、绑定角色/聊天专属背景、模糊/亮度/适应方式
- [x] `P2` `M3` **角色图库（Gallery）** 与 **资产管理（Assets）**（支持 CharX 内嵌多图/音频等）

### 5.7 前端高级玩法核心（中文酒馆核心竞争力，原生一等公民）
- [x] `P0` `M2` **双通道 Regex 引擎**：
  - [x] `P0` `M2` 支持全局正则 + 角色卡局部正则（Scoped Regex），导入卡片自动识别并可一键开关
  - [x] `P0` `M2` 完整支持作用对象（用户输入 / AI 输出 / Slash 命令 / 世界书）、仅影响展示（Markdown Only）vs 仅影响提示词（Prompt Only）、最小/最大生效深度、宏替换模式、测试预览器
- [x] `P0` `M2` **HTML / CSS / JS 状态栏与富文本沙箱渲染**：
  - [x] `P0` `M2` 检测消息中的 HTML/代码块，按安全策略在独立 `iframe` 中无缝自适应高度渲染（自动继承主题 CSS 变量）
  - [x] `P0` `M2` 视口外旧楼层 `iframe` 自动休眠/恢复机制（保障 PC 与 Android 手机流畅不发热）
- [x] `P0` `M2` **变量系统（Variables）**：支持聊天局部变量（Local）与全局变量（Global），支持 JSON 嵌套路径读写、可视化变量查看/编辑器
- [x] `P1` `M2` **Slash Commands / STscript 核心引擎**：解析管道 `|`、变量赋值 `/setvar` `/getvar`、条件 `/if`、弹窗 `/popup`、触发生成 `/trigger`、发送消息 `/send` `/sendas`、控制流与输入框自动补全（Autocomplete）
- [x] `P1` `M2` **Quick Replies（快捷回复）**：全局与聊天级 QR 集合、底部快捷按钮栏 `#qr--bar`、自动执行触发器（启动/发送前/收到回复后）、绑定 STscript
- [x] `P1` `M2` **酒馆助手（JS-Slash-Runner / `TavernHelper`）核心卡片 API 原生桥接**：为 `iframe` 内角色卡脚本提供 `getVariables` / `replaceVariables` / `triggerSlash` / `eventOn` / `eventEmit` / `getChatMessages` / `setChatMessages` / `getLorebookEntries` 等高频接口

### 5.8 界面个性化与定制
- [x] `P0` `M1` 默认暗色毛玻璃主题（贴近原版酒馆审美）+ 全量 `--SmartTheme*` CSS 变量体系
- [x] `P1` `M2` 主题编辑器（配色、字体、字号、聊天气泡风格：默认/扁平/文档模式、聊天区域宽度、头像形状）与 Theme JSON 导入/导出
- [x] `P1` `M2` **Custom CSS** 实时编辑与生效
- [x] `P1` `M2` **设置全局搜索（Setting Search）**（输入关键词直达任意面板配置项）
- [x] `P2` `M4` MovingUI 可拖拽/自定义面板布局与预设保存

### 5.9 多模态与官方内置扩展全家桶
- [x] `P1` `M3` **Attachments / Data Bank**：消息附带图片（多模态 Vision）与文档（TXT/MD/PDF）注入上下文
- [x] `P1` `M3` **Memory / Summarize**：基于 LLM 自动生成/滚动更新对话总结并注入 Prompt
- [x] `P1` `M3` **Token Counter**：独立分词调试弹窗，实时高亮 Token 切分结果
- [x] `P2` `M4` **Vectors（向量存储 / RAG）**：支持聊天记录、世界书、Data Bank 切片向量化（本地/API Embedding）与相似度召回
- [x] `P2` `M4` **Translate（翻译）**：输入翻译、AI 回复自动翻译与双语对照显示
- [x] `P2` `M4` **TTS & Audio Player**：接入 OpenAI TTS / Edge TTS / GPT-SoVITS / ElevenLabs / 系统语音，支持角色音色绑定与自动朗读
- [x] `P2` `M4` **STT（语音输入）**：浏览器/Whisper API 语音转文字
- [x] `P2` `M4` **Stable Diffusion / Image Generation**：接入 ComfyUI / A1111 WebUI / OpenAI Image / NovelAI 生图
- [x] `P2` `M4` **Image Captioning（识图）**：调用多模态模型或本地接口为图片生成文字描述
- [x] `P3` `M4` **Expressions / Sprites（表情差分立绘）**、情绪分类（Classify）与 Live2D/VRM 扩展接入

### 5.10 老 JS 扩展生态兼容层（`frontend/src/compat/` + `crates/server`）
- [x] `P1` `M3` Rust 扩展文件代理 + **ES Module 相对路径动态重写**（映射 `script.js`、`scripts/extensions.js`、`scripts/world-info.js`、`scripts/slash-commands.js`、`scripts/power-user.js` 等）
- [x] `P1` `M3` 第三方扩展管理器：通过 GitHub URL 直接下载 ZIP / 纯 Rust 拉取安装、版本更新、启停开关、卸载（Windows 与 Android 均不依赖系统 `git`）
- [x] `P1` `M3` **`window.SillyTavern.getContext()` 完整核心契约**：暴露 `chat`、`characters`、`characterId`、`extensionSettings`、`saveSettingsDebounced`、`setExtensionPrompt`、`registerSlashCommand`、`executeSlashCommands`、`substituteParams`、`callGenericPopup`、`getRequestHeaders`、`onlineStatus` 等
- [x] `P1` `M3` **`eventSource` 与 `event_types` 事件总线**：覆盖 `APP_READY`、`CHAT_CHANGED`、`MESSAGE_SENT`、`MESSAGE_RECEIVED`、`MESSAGE_UPDATED`、`MESSAGE_DELETED`、`MESSAGE_SWIPED`、`GENERATION_STARTED`、`GENERATION_ENDED`、`GENERATION_AFTER_COMMANDS`、`WORLDINFO_UPDATED`、`SETTINGS_LOADED` 等
- [x] `P1` `M3` 经典扩展设置隔离挂载容器（`#extensions_settings` / `#extensions_settings2`）+ 兼容模式按需加载轻量 jQuery
- [x] `P2` `M3` 社区 Top 20 热门第三方扩展实测适配清单与兼容性文档

### 5.11 安全、多用户与跨端同步
- [x] `P0` `M1` Loopback 随机 Session Token 与严格 Origin 校验
- [x] `P1` `M2` 角色卡 `iframe` 沙箱权限策略（默认隔离敏感 API，可按角色/全局信任授权）
- [x] `P2` `M4` 多用户账户体系（独立数据目录、密码登录，兼容局域网共享部署模式）
- [x] `P2` `M5` 局域网 Web 管理与增量同步（PC ↔ Android 一键同步角色卡、世界书、预设与聊天记录）

---

## 6. 分阶段里程碑路线图

| 里程碑 | 阶段名称 | 核心交付物与验收标准 |
|---|---|---|
| **M0** | 工程骨架与双端基座 | Rust Workspace + Tauri 2 + 内嵌 Axum + SQLite + React 9 图标外壳在 Windows 上启动跑通 |
| **M1** | **Windows MVP 可玩闭环** | 导入现有角色卡/世界书/预设/JSONL；通过 Prompt Golden Test；对接 OpenAI/Claude/Gemini/DeepSeek 流式对话、Swipe、分支编辑；打通 Windows `.exe` 打包 |
| **M2** | **中文酒馆核心玩法达标** | 双通道正则 + 安全 `iframe` 状态栏 + 视口外休眠 + 变量系统 + Slash/QR + 酒馆助手常用卡片 API + 主题/Custom CSS；畅玩市面上绝大多数精美角色卡 |
| **M3** | **老 JS 扩展生态兼容** | ES Module 路径重写 + `getContext()`/`eventSource` 垫片 + 免 `git` 扩展安装器 + `#extensions_settings` 挂载 + 群聊 + 附件/总结，打通主流第三方扩展 |
| **M4** | **官方全功能齐平** | 向量 RAG、翻译、TTS/STT、生图、表情差分、Data Maid、Logprobs、Tool Calling、MovingUI |
| **M5** | **Android `.apk` 原生发布** | Tauri 2 Android `.apk` 编译、生成期前台服务保活、SAF 导入导出、移动端深度打磨、局域网 PC↔手机同步 |

---

## 7. 当前环境记录与待办前置

- **项目路径**：`D:\GAME\Rust-SillyTavern`
- **Google 云盘同步镜像**：`G:\我的云端硬盘\Project\Rust-SillyTavern`（已配置为 Git remote `gdrive`，通过 `git push gdrive main` 或 `.\scripts\sync-gdrive.ps1` 同步完整版本历史与干净源码，绝不同步 `.toolchain/`、`target/`、`node_modules/`）
- **本机开发环境（已验证，2026-12-20）**：
  - `git`：`2.48.1`
  - `node` / `pnpm`：Node `v24.15.0` / pnpm `11.21.0`
  - `rust`：**项目独立安装于 `.toolchain/`**（`rustc 1.100.1` / `cargo 1.100.1` / `clippy` / `rustfmt`，默认目标 `x86_64-pc-windows-msvc`；执行 `. .\scripts\use-rust.ps1` 激活当前终端）
  - Windows 原生构建依赖：Visual Studio Community 2022（C++ x86/x64 工具链）、Windows SDK `10.0.26100.0`、Edge WebView2 Runtime `159.0.4402.55`
  - Android SDK / NDK（M5 已配置并验证通过）：Android Studio JBR (OpenJDK `21.0.10`)、Android SDK (`D:\StudioS\SDK`, Platforms `android-35` / `android-36`)、NDK `27.2.12479018`、项目 `.toolchain/` 内 `aarch64-linux-android` Rust 目标；执行 `.\scripts\build-android-apk.ps1` 一键产出 `dist-android\Rust-SillyTavern-arm64.apk`

---

## 8. GitHub 推送与更新文档铁律（Release & Changelog Discipline）

每次向 GitHub（`origin/main`）推送代码或更新安装包时，**必须**同步维护更新记录文档，严禁静默推送：

1. **强制更新 `CHANGELOG.md`**：
   - 每次推送都必须在 [CHANGELOG.md](./CHANGELOG.md) 顶部清晰记录本次更新的日期、版本号/提交说明，并分类写明：**新增功能（Added）**、**修复问题（Fixed）**、**体验/性能优化（Improved）** 与 **使用/升级注意事项**。
2. **安装包发布核验与版本号同步**：
   - 每次打包或发布新版本前，**必须先运行 `.\scripts\bump-version.ps1 <X.Y.Z>`（或 `-Patch`）**，统一同步更新 `Cargo.toml`、`src-tauri/tauri.conf.json`、`frontend/package.json` 以及 Android `tauri.properties`（`versionName` 与递增 `versionCode`），确保 `.apk` 安装界面、`.exe` 版本信息、`/api/health`、`CHANGELOG.md` 与 Git Tag 版本号完全一致。
   - 若本次更新重新打包了桌面端或安卓端，**仅允许推送纯净版** `dist-win/Rust-SillyTavern.exe` 与 `dist-android/Rust-SillyTavern-arm64.apk`；推送前必须确认 `*-preloaded.apk` 处于 `.gitignore` 忽略状态且纯净 `.apk` 内无任何 `preload.zip`、数据库或 API 密钥。
   - 同步刷新 `CHANGELOG.md` 中的安装包体积与 `SHA-256` 校验值、同步更新 `README.md` 顶部的预编译下载表，并打上递增的语义化 Git Tag（如 `v0.5.5` → `v0.5.6`）执行 `git push origin main --tags`。
3. **私人云盘同步**：
   - GitHub 推送完毕后，执行 `.\scripts\sync-gdrive.ps1` 将源码、纯净版以及本地预装测试版 APK 同步至 `G:\我的云端硬盘\Project\Rust-SillyTavern`。
