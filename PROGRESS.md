# Rust-SillyTavern 项目进度表 (`PROGRESS.md`)

> 本文件用于追踪 **当前开发进度、明确下一步从哪里开始、每个任务的验收标准（DoD）以及进度核验方式**。
> 完整架构规范与原版 SillyTavern `v1.19.1` 全功能总目标见 [`agent.md`](./agent.md)。

---

## 1. 进度总览看板（Dashboard）

- **当前所处阶段**：`全部里程碑（Init + M0–M5）100% 达成`（**38 / 38 任务全绿 · Windows `.exe` + Android `.apk` 双端发布就绪**）
- **当前明确起点**：所有核心路线图任务已完成，可直接安装使用双端产物，或按需转入真实设备反馈调优与增量迭代
- **最新本地提交 / 云盘同步**：`main` 分支（每次完成单个任务后提交并运行 `.\scripts\sync-gdrive.ps1`）
- **双端发布产物**：
  - Windows 便携版：`dist-win\Rust-SillyTavern.exe`（31.25 MB，内含 PC ↔ Android 局域网同步）
  - Android 安装包：`dist-android\Rust-SillyTavern-arm64.apk`（31.25 MB，`arm64-v8a`，APK Signature Scheme v2 已签名，`minSdk 24 / targetSdk 35`）

| 里程碑 | 阶段名称 | 状态 | 任务进度 | 阶段核心出口标志（过关条件） |
|---|---|---|---|---|
| **Init** | 规范与环境准备 | ✅ 已完成 | 3 / 3 (100%) | `agent.md`、本地 Rust `.toolchain` 编译通过、Google 云盘同步打通 |
| **M0** | 工程骨架与双端基座 | ✅ 已完成 | 5 / 5 (100%) | Windows 弹出 Tauri 2 窗口，显示仿酒馆 9 图标外壳并连通内嵌 Axum + SQLite |
| **M1** | **Windows MVP 可玩闭环** | ✅ 已完成 | 8 / 8 (100%) | 导入真实角色卡/世界书/预设，Prompt 逐字对齐原版，流式聊天+存库+产出 `.exe` |
| **M2** | **中文酒馆核心玩法达标** | ✅ 已完成 | 7 / 7 (100%) | 双通道正则 + `iframe` 状态栏 + 变量 + Slash/QR + 酒馆助手常用 API + 主题 |
| **M3** | **老 JS 扩展生态兼容** | ✅ 已完成 | 6 / 6 (100%) | `getContext()` / `eventSource` + 模块路径重写 + 免 `git` 装插件 + 群聊 + 附件/总结 |
| **M4** | **官方全功能齐平** | ✅ 已完成 | 5 / 5 (100%) | 向量 RAG、翻译、TTS/STT、生图、表情差分、Data Maid、Logprobs/Tool Calling |
| **M5** | **Android `.apk` 原生发布** | ✅ 已完成 | 4 / 4 (100%) | 编出可安装 `.apk`、后台生成保活、SAF 导入导出、PC↔手机局域网同步 |

> **状态图例**：`⬜ 未开始` · `🔄 进行中` · `✅ 已完成` · `⛔ 阻塞` · `⏭️ 已延后`

---

## 2. 从哪里开始？（明确执行起点与依赖顺序）

整个项目严格采用 **垂直切片（Vertical Slice）** 推进——**先打通最小端到端闭环（能打开窗口 → 能导入真实卡 → 能连 API 正常聊天），再逐层叠加高级玩法与老扩展兼容**，避免前期铺摊子太大导致烂尾。

### ✅ Init：规范与环境准备（已完成）
| 编号 | 任务 | 状态 | 验收标准（DoD） |
|---|---|---|---|
| `INIT-1` | 建立仓库、`.gitignore` 与 `agent.md` 总纲 | ✅ | `agent.md` 明确技术路线、规范、9 图标前端设计与 ST v1.19.1 全功能清单 |
| `INIT-2` | 项目内独立安装 Rust 工具链并验证 MSVC 链接 | ✅ | `.toolchain/` 下 `rustc 1.100.1` + `clippy` + `rustfmt` 可编出并运行 `.exe` |
| `INIT-3` | 配置 Google 云盘 Git 同步（`gdrive`） | ✅ | `.\scripts\sync-gdrive.ps1` 成功推送且云盘不含 `.toolchain/` |

---

### ✅ M0：工程骨架与双端基座（已完成）
> **目标**：把地基一次性打牢，在 Windows 上跑起一个“空的但结构完整的酒馆窗口”，证明 Tauri 2 + 内嵌 Axum + SQLite + React 9 图标外壳全链路畅通。

| 编号 | 任务 | 依赖 | 状态 | 验收标准（DoD） |
|---|---|---|---|---|
| `M0-1` | 初始化 Rust Workspace（`crates/core`、`assets`、`storage`、`prompt`、`llm`、`server`）与 `.gitattributes` | `INIT-3` | ✅ | `cargo check --workspace` 与 `cargo clippy --workspace -- -D warnings` 全绿 |
| `M0-2` | 实现 `crates/storage`（SQLite WAL + FTS5 + Migration 框架）与 `AppPaths` 跨平台路径抽象 | `M0-1` | ✅ | 自动建库并跑通初始化迁移测试；全程零硬编码 Windows 路径 |
| `M0-3` | 实现 `crates/server`（Axum Loopback `127.0.0.1:<随机端口>` + 启动一次性 Token 鉴权 + `/api/health`） | `M0-2` | ✅ | 带 Token 请求 `/api/health` 返回 200，无 Token/跨站请求返回 401/403 |
| `M0-4` | 初始化 `frontend/`（Vite + React 19 + TS strict + Tailwind + Zustand + i18n）与仿酒馆 9 图标外壳 | `M0-1` | ✅ | 页面呈现暗色玻璃拟态 9 图标顶栏 + 对话舞台 + 底部输入区，保留全部 ST-Compat 锚点 ID，支持桌面/手机断点 |
| `M0-5` | 接入 `src-tauri/`（Tauri 2 外壳内嵌启动 Axum，WebView 指向 Loopback URL） | `M0-3`, `M0-4` | ✅ | Windows 下实测弹出原生窗口、前后端连通、关闭窗口无残留进程 |

---

### ✅ M1：Windows MVP 可玩闭环（已完成）
> **目标**：把你平时玩酒馆的角色卡、世界书、预设、聊天记录直接导进来，连上主流大模型流畅对话，并能编出 Windows `.exe`。

| 编号 | 任务 | 依赖 | 状态 | 验收标准（DoD） |
|---|---|---|---|---|
| `M1-1` | 角色卡无损引擎（PNG `chara`/`ccv3` + JSON 解析/导出 + 缩略图缓存 + SQLite 索引） | `M0-2` | ✅ | 真实角色卡 Round-trip 导入再导出不丢 `extensions` 私有字段 |
| `M1-2` | 世界书、预设、聊天记录 `.jsonl` 无损导入/导出与 SQLite 落盘 | `M0-2` | ✅ | 导入原版世界书/预设/上千楼 `.jsonl` 毫秒级打开，导出可被原版 ST 重新识别 |
| `M1-3` | Prompt 组装管线 v1（Prompt Manager 排序 + 基础世界书触发 + Author's Note + 常用宏 + Tokenizer） | `M1-1`, `M1-2` | ✅ | 通过 `tests/golden/` 3 组 Golden Test + 真实预设/世界书/聊天拼装测试 + Prompt Inspector |
| `M1-4` | LLM 网关 v1（OpenAI 兼容协议 + Anthropic Claude + Google Gemini 原生适配器 + Secrets 隔离） | `M0-3` | ✅ | 支持 SSE 流式输出、实时中止（Abort）、API 连通性测试、Key 隔离存于 `secrets.json` |
| `M1-5` | 核心聊天闭环 UI（欢迎页、虚拟滚动 `#chat`、流式渲染、Reasoning 思考块折叠、Swipe、编辑/重生成/续写/隐藏） | `M0-5`, `M1-3`, `M1-4` | ✅ | `@tanstack/react-virtual` 虚拟滚动 + Markdown + 思考块折叠 + Swipe 左右翻页 |
| `M1-6` | 顶部核心面板完善：角色库（搜索/标签/收藏/编辑）、用户人设（Persona）、世界书编辑器、预设与 API 面板 | `M1-5` | ✅ | 完整覆盖日常单人角色扮演全流程，无需手改数据库或 JSON |
| `M1-7` | 构建校验与 Windows `.exe` 打包（单文件绿色便携版 `dist-win\Rust-SillyTavern.exe`） | `M1-6` | ✅ | 26.3 MB 独立 `.exe` 脱离项目目录启动、建库、关窗零残留通过 |
| `M1-8` | **M1 里程碑真机回归验收**（用 `测试\` 目录真实预设/世界书/5.32 MB 聊天记录全链路回归） | `M1-7` | ✅ | `m1_e2e` HTTP+SSE 端到端测试与真实样本全通过（26/26 项全绿） |

---

### ✅ M2：中文酒馆核心玩法达标（已完成）
> **目标**：让市面上带状态栏、复杂正则、变量系统、酒馆助手脚本的精美角色卡直接畅玩。

| 编号 | 任务 | 依赖 | 状态 | 验收标准（DoD） |
|---|---|---|---|---|
| `M2-1` | 双通道正则引擎（Prompt 侧 Rust `regex` + `fancy-regex`；Display 侧浏览器 `RegExp`；全局+预设+局部卡正则） | `M1-3` | ✅ | 前瞻断言/反向引用正则测试与实时测试器全部通过 |
| `M2-2` | 安全 `iframe` HTML/CSS/JS 状态栏渲染沙箱 + 自适应高度 + 视口外自动休眠 | `M2-1` | ✅ | 独立 `srcDoc` 沙箱继承 SmartTheme CSS 变量，`IntersectionObserver` 视口外自动休眠 |
| `M2-3` | 变量系统（聊天局部 + 全局 JSON 变量、点路径宏读写、可视化查看编辑器） | `M1-3` | ✅ | 嵌套点路径读写与 Prompt 宏展开集成测试通过 |
| `M2-4` | Slash Commands / STscript 核心引擎 + 输入框自动补全 + Quick Replies 快捷回复栏 `#qr--bar` | `M2-3` | ✅ | 管道命令、`/` 自动补全弹窗与自定义快捷按钮栏全部就绪 |
| `M2-5` | 酒馆助手（`TavernHelper`）常用卡片前端 API 原生桥接 | `M2-2`, `M2-4` | ✅ | `postMessage` RPC 桥接 `getVariables`/`replaceVariables`/`triggerSlash`/`getChatMessages` 等高频接口 |
| `M2-6` | 聊天分支树 / 书签 Checkpoint、全文搜索（FTS5）、批量编辑（Bulk Edit） | `M1-5` | ✅ | 任意楼层建分支、可视化分支树弹窗、多选批量隐藏/显示/删除全通过 |
| `M2-7` | 主题编辑器（Theme JSON 导入导出）、Custom CSS、背景图管理、Connection Profiles、Text Completion 后端（Ollama/llama.cpp/Kobold）与世界书高级规则（递归/概率/延迟/互斥权重组） | `M1-6` | ✅ | `月亮浅眠.json` 主题无损验证通过，世界书递归与互斥权重组单测通过 |

---

### ✅ M3：老 JS 扩展生态兼容 + 团队协作/常用内置扩展（已完成）
> **目标**：跑通社区主流第三方 JS 扩展，并补齐群聊与高频官方内置扩展。

| 编号 | 任务 | 依赖 | 状态 | 验收标准（DoD） |
|---|---|---|---|---|
| `M3-1` | Rust 扩展文件服务 + ES Module 相对路径动态重写（`script.js` / `scripts/*.js`） | `M0-3` | ✅ | `/scripts/extensions/third-party/*` 自动重写老路径至 `/compat/st-shim/*.js`，`m3_e2e` 实测通过 |
| `M3-2` | 免 `git` 第三方扩展管理器（GitHub ZIP / 本地 `.zip` 安装、启停、卸载） | `M3-1` | ✅ | 支持 GitHub URL 下载 ZIP 与本地 `.zip` 上传（含 Zip-Slip 校验），全程免 `git` CLI |
| `M3-3` | `ST-Compat` 垫片层（`window.SillyTavern.getContext()` + `eventSource` + 经典设置区 `#extensions_settings` + 按需懒加载 jQuery） | `M3-1` | ✅ | `stShim.ts` 完整桥接 Prompt 注入、自定义 Slash 命令与事件总线，jQuery 独立拆包按需加载 |
| `M3-4` | 群聊（Group Chats：多角色成员管理、自然/轮流/手动点名发言策略、单成员静音、点名栏） | `M1-6` | ✅ | SQLite Migration v3 落库，支持点名栏与自然提及选角，`m3_e2e` 验证通过 |
| `M3-5` | 高频内置扩展：多模态 Vision 图片/文档附件、AI 总结（Memory/Summarize）、Token Counter 切片可视化、JSONL 快照备份与恢复 | `M2-7` | ✅ | OpenAI/Claude/Gemini 多模态图片透传、文档注入、AI 总结、`tiktoken` 切片与备份恢复全部打通 |
| `M3-6` | 社区 Top 20 热门扩展兼容性实测清单与架构说明（`docs/EXT_COMPAT.md`） | `M3-3` | ✅ | 输出分级兼容矩阵文档 [`docs/EXT_COMPAT.md`](./docs/EXT_COMPAT.md)，明确原生替代、ST-Compat 支持与边界 |

---

### ✅ M4：官方全功能齐平（多模态与长尾高阶能力）（已完成）
| 编号 | 任务 | 依赖 | 状态 | 验收标准（DoD） |
|---|---|---|---|---|
| `M4-1` | Vectors 向量存储与 RAG 召回（SQLite Migration v4 + 离线 CJK/英文 256 维嵌入 + OpenAI `/embeddings` + Auto-RAG 注入） | `M3-5` | ✅ | 聊天/世界书/Data Bank 切片向量化、余弦召回与 Prompt 自动注入通过 `m4_e2e` 验证 |
| `M4-2` | Translate 双向翻译（LLM / LibreTranslate）+ TTS 语音合成/自动朗读（系统语音 / OpenAI TTS）+ STT 语音输入（Web Speech / Whisper 代理） | `M3-5` | ✅ | 扩展中心「翻译/语音」与聊天栏朗读/麦克风按钮全链路可用 |
| `M4-3` | 生图接入（OpenAI / Automatic1111 WebUI / ComfyUI）+ Image Captioning 识图 + 图库/Assets + CharX (`.charx`) 无损导入/导出 | `M3-5` | ✅ | `.charx` 导入自动提取图库与导出往返通过单测与 `m4_e2e` 验证 |
| `M4-4` | Expressions 表情差分立绘与情绪识别 + Tool Calling + Logprobs + CFG/Logit Bias/高阶采样 + Prompt Caching + Stats 统计 | `M3-4` | ✅ | 立绘上传/情绪分类/对话统计/高阶参数透传与 `m4_e2e` 全通过 |
| `M4-5` | Data Maid 孤儿文件扫描清理与 `VACUUM`、全局设置搜索 (`Ctrl+K`)、MovingUI 布局与气泡风格、多用户账户、NovelAI & AI Horde 后端 | `M3-6` | ✅ | Data Maid 实测清理与多用户接口通过 `m4_e2e`，Windows 便携版 `.exe` 30.2 MB 产出 |

---

### ✅ M5：Android `.apk` 原生发布与跨端同步（已完成）
| 编号 | 任务 | 依赖 | 状态 | 验收标准（DoD） |
|---|---|---|---|---|
| `M5-1` | 配置 Android SDK/NDK 与 Tauri 2 Android 工程，成功编出 `aarch64` `.apk` | `M1-7` | ✅ | 已通过 `.\scripts\build-android-apk.ps1` 产出签名可装的 `dist-android\Rust-SillyTavern-arm64.apk`（31.25 MB，含 `arm64-v8a` `librust_sillytavern_lib.so`） |
| `M5-2` | Android Kotlin 前台服务插件（Foreground Service + WakeLock） | `M5-1` | ✅ | `KeepAliveService.kt`（`dataSync` 前台服务 + 15 分钟安全上限 `PARTIAL_WAKE_LOCK`）与 `MainActivity.kt` JS 桥接并在生成启停时自动触发 |
| `M5-3` | Android SAF 文件选择器导入/导出 + 移动端触控/软键盘/省电深度调优 | `M5-1` | ✅ | `adjustResize` + `interactive-widget=resizes-content` 软键盘适配、WebView `content/file/DOM` 访问与全量离线同步包 SAF 导入导出 |
| `M5-4` | 局域网 Wi-Fi 互传管理页与 PC ↔ Android 增量同步 | `M5-1` | ✅ | 6 位 PIN 局域网共享服务 + 手机网页互传门户 + 端到端一键拉取（严格排除 `secrets.json`），`m5_sync_e2e` 实测通过 |

---

## 3. 如何查看与核验项目进度？（实操指南）

你可以用 **4 种由浅入深的方式**随时掌握真实进度，不需要逐行看代码：

### 方式 1：看两张表（10 秒全局视角）
- **看“做到哪、下一步干啥”**：打开本文件 [`PROGRESS.md`](./PROGRESS.md) 顶部的**总览看板**与当前阶段任务表（云盘路径 `G:\我的云端硬盘\Project\Rust-SillyTavern\PROGRESS.md` 也可随时在手机/网页端查看）。
- **看“距离原版酒馆全功能还差多少”**：打开 [`agent.md`](./agent.md) 第 5 节的 11 大功能域勾选清单。

### 方式 2：看 Git 提交记录（追踪真实产出节奏）
在 `D:\GAME\Rust-SillyTavern` 执行：
```powershell
git log --oneline -n 20        # 查看最近 20 次原子提交
git log --stat -n 5            # 查看最近 5 次具体改了哪些文件
```
每次完成一个编号任务（如 `M0-1`、`M1-3`），都会有对应的一条规范提交，并同步到 Google 云盘。

### 方式 3：跑本地自动化体检（防止“看起来做完了其实坏了”）
激活项目 Rust 环境后运行：
```powershell
. .\scripts\use-rust.ps1
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```
（进入 M0/M1 后，我们会在 `scripts/` 下提供一个一键 `scripts/status.ps1`，自动统计 `PROGRESS.md` / `agent.md` 的完成百分比并跑完所有测试，直接输出一份健康报告。）

### 方式 4：用“黄金测试卡库”真机验收（最诚实的进度尺）
在项目外（例如 `D:\GAME\ST-Test-Corpus\`，**不要放进 Git**）准备 5 组你平时真正在用的样本：
1. **标准角色卡 + 常用预设 + 原版酒馆抓包 Prompt**（验 M1 Prompt 逐字一致）；
2. **复杂递归/深度插入世界书卡**（验 M1/M2 世界书引擎）；
3. **带复杂正则 + HTML/CSS/JS 状态栏的卡**（验 M2 双通道正则与 iframe 沙箱）；
4. **依赖酒馆助手（JS-Slash-Runner）变量的卡**（验 M2 `TavernHelper` 桥接）；
5. **几千楼的真实长聊天 `.jsonl`**（验 M1 SQLite 与虚拟滚动性能）。

每个里程碑结束时，拿这 5 组真样本跑一遍，全部达标才算真正进入下一阶段。

---

## 4. 变更日志（Milestone Log）

| 日期 | 里程碑/任务 | 摘要 | Commit |
|---|---|---|---|
| 2026-12-20 | `INIT-1` | 初始化仓库、`.gitignore` 与 `agent.md`（对标 ST v1.19.1 全功能与统一前端设计） | `3d16ed5` |
| 2026-12-20 | `INIT-2`, `INIT-3` | `.toolchain/` 独立安装 Rust `1.100.1` + MSVC 编译验证 + 配置 Google 云盘 `gdrive` 远端同步 | `54ecf2c` |
| 2026-12-20 | `Init` | 新增项目进度表 `PROGRESS.md` 并明确 M0–M5 任务拆分与验收标准 | `331c8bb` |
| 2026-12-20 | `M0-1` ~ `M0-5` | 完成 M0 全阶段：Rust Workspace 6 Crate、SQLite WAL+FTS5、Axum Loopback 鉴权服务、React 仿酒馆 9 图标毛玻璃外壳、Tauri 2 Windows 原生窗口实测通过 | `56c9079` |
| 2026-12-20 | `M1-1` ~ `M1-8` | 完成 M1 Windows MVP 全阶段：无损 PNG/世界书/预设/JSONL 引擎、Prompt Manager + Golden Tests、OpenAI/Claude/Gemini SSE 流式网关与 Secrets 隔离、完整 React 聊天与 5 大面板、26.3 MB 单文件绿色版 `Rust-SillyTavern.exe` 独立实测通过 | `c6190dc` |
| 2026-12-20 | `M2-1` ~ `M2-7` | 完成 M2 中文酒馆核心玩法：双通道正则、安全 `iframe` 状态栏+视口休眠+`TavernHelper` 桥接、局部/全局变量、STscript/QR、分支树/批量编辑、`月亮浅眠` 主题导入+Custom CSS、背景、连接方案、本地 Text Completion 与世界书递归/互斥组（31/31 测试全绿） | `c551f9a` |
| 2026-12-20 | `M3-1` ~ `M3-6` | 完成 M3 老 JS 扩展生态兼容与高频内置扩展：ES Module 路径重写 + `/compat/st-shim/*`、免 Git GitHub/ZIP 扩展管理器、`ST-Compat` 垫片与按需 jQuery、多角色群聊（Migration v3 + 点名栏）、多模态 Vision/文档附件、Memory/Summarize、Token Counter 切片、JSONL 备份恢复与 `docs/EXT_COMPAT.md`（33/33 测试全绿 + 28.5 MB 便携版 `.exe`） | `db54e3f` |
| 2026-12-20 | `UX Fix` | 统一升级全站导入交互：新增预设/世界书/主题/角色卡/正则/JSONL 待导入预览与显式「确认导入」按钮、最顶层 `z-50` 浮层 Toast 与抽屉底部「确定 / 完成」栏 | `bee4e54` |
| 2026-12-20 | `M4-1` ~ `M4-5` | 完成 M4 官方全功能齐平：SQLite Migration v4 离线/远程向量 RAG 与自动召回、双向翻译 + TTS/STT、OpenAI/A1111/ComfyUI 生图 + 识图 + 图库 + CharX、表情差分立绘、Tool Calling + Logprobs + CFG/Logit Bias + Prompt Caching + Stats、Data Maid 清理、Ctrl+K 全局设置搜索、MovingUI、多用户与 NovelAI/AI Horde（36/36 测试全绿 + 30.2 MB 便携版 `.exe`） | `910b159` |
| 2026-12-20 | `UI Polish` | 移除重复欢迎横幅卡片、修复浅色主题全屏铺满布局与对比度、聊天/全面板补充显式「返回」与酒馆聊天菜单（关闭/保存/新建分支） | `7acab30`, `ad132f2` |
| 2026-12-20 | `M5-1` ~ `M5-4` | 完成 M5 Android 原生发布与跨端同步：配置 Android SDK/NDK + `aarch64-linux-android`、编写 Kotlin `KeepAliveService`（Foreground Service + WakeLock）与 WebView 桥接、适配软键盘与 SAF 导入导出、实现 6 位 PIN 局域网 Wi-Fi 互传同步（严禁导出 Secrets），`37/37` 测试全绿，双端产出 `Rust-SillyTavern-arm64.apk` (31.25 MB) 与 `Rust-SillyTavern.exe` (31.25 MB) | *M5 完成提交* |
