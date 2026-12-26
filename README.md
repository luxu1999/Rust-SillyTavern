<div align="center">

# Rust-SillyTavern

**用 Rust + Tauri v2 + React 19 现代重构的新一代跨端 SillyTavern 客户端**  
**A Modern Cross-Platform Rewrite of SillyTavern Powered by Rust, Tauri v2 & React 19**

[![Rust](https://img.shields.io/badge/Rust-Edition_2024_%7C_forbid(unsafe__code)-orange?logo=rust)](https://www.rust-lang.org/)
[![Tauri](https://img.shields.io/badge/Tauri-v2_(Windows_.exe_%2B_Android_.apk)-24C8D8?logo=tauri)](https://v2.tauri.app/)
[![React](https://img.shields.io/badge/React-19_%2B_TypeScript_strict-61DAFB?logo=react)](https://react.dev/)
[![SQLite](https://img.shields.io/badge/SQLite-WAL_%2B_FTS5-003B57?logo=sqlite)](https://www.sqlite.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./Cargo.toml)

[中文文档](#-中文文档) · [English Documentation](#-english-documentation) · [更新记录 / Changelog](./CHANGELOG.md)

</div>

---

## 📦 一键直接下载纯净版安装包 / 1-Click Direct Downloads

> 仓库仅发布**纯净版安装包**（不含任何个人预设、世界书、角色卡、聊天记录或 API 密钥），开箱即用。点击下方按钮或链接即可**直接开始下载**，也可前往 [GitHub Releases 发布页](https://github.com/luxu1999/Rust-SillyTavern/releases/latest) 查看历史版本与更新记录（[CHANGELOG.md](./CHANGELOG.md)）。

<div align="center">

[![Download Windows Setup](https://img.shields.io/badge/⬇️_点击直接下载_Windows_安装包_(.exe)-v0.6.5_(9.22_MB)-0078D6?style=for-the-badge&logo=windows)](https://github.com/luxu1999/Rust-SillyTavern/releases/latest/download/Rust-SillyTavern-Setup.exe)
&nbsp;&nbsp;
[![Download Android APK](https://img.shields.io/badge/⬇️_点击直接下载_Android_纯净版_(.apk)-v0.6.5_(33.90_MB)-3DDC84?style=for-the-badge&logo=android&logoColor=white)](https://github.com/luxu1999/Rust-SillyTavern/releases/latest/download/Rust-SillyTavern-arm64.apk)

</div>

| 平台 / Platform | 一键直链下载 / Direct Download | 备用仓库直链 / Mirror | 版本 / Version | 大小 / Size | 说明 / Notes |
| :--- | :--- | :--- | :--- | ---: | :--- |
| **Windows (x64)** | [**⬇️ Rust-SillyTavern-Setup.exe**](https://github.com/luxu1999/Rust-SillyTavern/releases/latest/download/Rust-SillyTavern-Setup.exe) | [Raw 直链](https://github.com/luxu1999/Rust-SillyTavern/raw/main/dist-win/Rust-SillyTavern-Setup.exe) | `v0.6.5` | 9.22 MB | 标准 NSIS 安装向导（支持自选路径、桌面快捷方式与卸载），支持应用内一键检查与升级 |
| **Android (ARM64)** | [**⬇️ Rust-SillyTavern-arm64.apk**](https://github.com/luxu1999/Rust-SillyTavern/releases/latest/download/Rust-SillyTavern-arm64.apk) | [Raw 直链](https://github.com/luxu1999/Rust-SillyTavern/raw/main/dist-android/Rust-SillyTavern-arm64.apk) | `v0.6.5` (`6005`) | 33.90 MB | 纯净安装包，支持启动自动检查更新、SHA-256 校验与覆盖升级保留数据 |

---

# 🇨🇳 中文文档

## 目录

1. [项目目的与背景](#1-项目目的与背景)
2. [Rust 在项目中的核心作用与解决的原版缺陷](#2-rust-在项目中的核心作用与解决的原版缺陷)
3. [整体架构与技术栈](#3-整体架构与技术栈)
4. [核心功能全景](#4-核心功能全景)
5. [生态兼容：数据无损 & 老 JS 插件零修改运行](#5-生态兼容数据无损--老-js-插件零修改运行)
6. [安全与隐私设计](#6-安全与隐私设计)
7. [仓库目录结构](#7-仓库目录结构)
8. [构建、运行与双端打包指南](#8-构建运行与双端打包指南)

---

## 1. 项目目的与背景

原版 [SillyTavern](https://github.com/SillyTavern/SillyTavern) 拥有极其丰富的角色扮演功能与活跃的中文/国际社区生态（角色卡、世界书、复杂正则、前端美化卡片、酒馆助手等第三方扩展），但其底层历史包袱较重：基于 **Node.js + Express + 原生 JS/jQuery 全局可变状态 + 散落 JSON/JSONL 文件读写**。这导致了部署门槛高、长对话和大资产库卡顿、移动端严重依赖 Termux 折腾、以及安全边界薄弱等一系列痛点。

**Rust-SillyTavern** 的核心目标是打造一个**现代架构重写、同时最大程度继承原版酒馆生态**的双端原生客户端：

1. **彻底革新底层与前端架构**：以 **Rust** 重写资产解析、SQLite 持久化、Prompt/世界书组装、双通道正则、Tokenizer、多模型 LLM 流式网关与本地服务；以 **React 19 + TypeScript (strict) + Zustand + Tailwind CSS v4** 重写现代化响应式前端。
2. **无缝继承原版酒馆生态**：
   - **数据资产无损互通**：原版角色卡（PNG `chara`/`ccv3`、JSON v1/v2/v3、`.charx`）、世界书、Chat Completion 预设、正则脚本、聊天记录（`.jsonl`）、SmartTheme 主题（含 Custom CSS）、人设与背景图均可无损导入、编辑与导出，保留所有第三方扩展私有字段。
   - **第三方老 JS 插件免修改兼容**：主动对齐官方 `#chat > .mes` DOM 契约、`window.SillyTavern.getContext()`、`eventSource`、`Showdown + DOMPurify` 渲染管线、ES Module 路径动态重写与免 Git ZIP 安装器，直接运行 `JS-Slash-Runner`（酒馆助手）、`st-memory-enhancement`（记忆增强表格）等主流社区扩展。
3. **单一代码库，Windows `.exe` + Android `.apk` 双端开箱即用**：基于 **Tauri v2**，无需安装 Node.js、Python、Git 或 Termux，即可直接打包为独立 Windows 便携版 `.exe` 与 Android ARM64 `.apk`，并内置 PC ↔ 手机局域网安全互传同步。

---

## 2. Rust 在项目中的核心作用与解决的原版缺陷

在本项目中，**Rust 并非“套壳装饰”，而是承担了全部核心计算、数据存储、网络协议、安全隔离与插件透明代理的重任**（`crates/` 共 6 个独立 Workspace Crate + `src-tauri` 跨端外壳，全局启用 `#![forbid(unsafe_code)]` 禁止不安全内存操作）。

下表详细对比了原版 Node.js 架构的核心缺陷与 Rust 的针对性解法：

| 痛点维度 | 原版 SillyTavern (Node.js) 的架构缺陷 | Rust 在本项目中的作用与解决方案 |
| :--- | :--- | :--- |
| **部署与跨端门槛** | 强依赖 Node.js、npm 与 Git；Android 端需要安装 Termux、配置 Linux 环境、后台常驻极易被杀进程。 | **单文件原生二进制 + Tauri v2**：将 Rust 内嵌服务、SQLite（`rusqlite bundled`）与 React 前端全部打包进单个 Windows `.exe`（约 35 MB）和 Android `.apk`（约 33 MB）；移动端通过 Kotlin Foreground Service + WakeLock 保障长流式生成不断连。 |
| **万楼长对话与大资产库性能** | 上千张角色卡与几千楼聊天以散落 PNG / JSON / JSONL 文件直接扫描读取，列表加载慢、全文搜索耗时、断电易损坏文件。 | **Rust `rst-storage` + SQLite WAL + FTS5**：开启 WAL 并发写入与外键约束、版本化 SQL Migration、毫秒级加载角色库与千楼聊天记录、内建 FTS5 毫秒级全文搜索与局部向量存储，同时仍支持 100% 无损导出标准 `.jsonl`。 |
| **大文本正则、世界书与分词卡顿** | JS 单线程事件循环上执行大世界书递归扫描、多条复杂正则和分词统计，容易阻塞 UI 或出现 GC 停顿。 | **Rust `rst-prompt` 零 GC 原生引擎**：原生 `tiktoken-rs` (`cl100k_base`/`o200k_base`) 精确分词与切片高亮；`regex` + `fancy-regex` 支持前后瞻断言与反向引用；世界书递归扫描、概率/延迟/互斥权重组（Inclusion Groups）在 Tokio `spawn_blocking` 线程池中并行计算，零 GC 抖动。 |
| **资产导入导出丢失扩展字段** | 强类型重写若只解析已知字段，导出时会丢失第三方插件写入角色卡/世界书/预设的私有扩展数据。 | **Rust `rst-assets` 无损透传架构**：所有 SillyTavern Schema 结构体统一使用 `#[serde(flatten)] pub extra_fields`，配合原生 `image` / `zip` / `crc32fast` 解析 PNG `tEXt` 块与 `.charx`，确保 `导入 → 编辑 → 导出` 零字段丢失。 |
| **多模型流式网关与思考过程管理** | 浏览器直连存在 CORS 限制；不同厂商（OpenAI / Claude / Gemini / 本地推理）的流式协议与思考字段不统一，容易出现思考过程混入正文回传。 | **Rust `rst-llm` 统一异步网关**：基于 `tokio` + `reqwest (rustls-tls)` 统一封装 OpenAI 兼容、Anthropic Claude、Google Gemini、Ollama/llama.cpp/Kobold、NovelAI、AI Horde 协议；支持流式/非流式切换、实时 `Abort` 中断、`reasoning_effort` / `show_thoughts` / `thinkingConfig` 精细透传，并将原生思考流与正文流在协议层严格分离。 |
| **API 密钥与本地服务安全** | 本地服务常无鉴权或直接暴露密钥配置，第三方插件或跨站网页存在窃取 API Key 的风险。 | **Rust `rst-core` + `rst-server` 零信任本地边界**：API Key 独立保存在后端 `secrets.json`，永远不下发给前端或任何插件；内嵌 Axum 仅绑定 `127.0.0.1:<随机端口>`，启用启动一次性随机 Token + `HttpOnly` Cookie + `Origin/Host` 跨站拦截；局域网同步强制排除 `secrets.json`。 |
| **老 JS 插件无 Git 安装与运行** | 原版依赖宿主机 `git clone` / `git pull` 安装更新插件，且插件硬编码相对路径导入 `../../../../script.js`，脱离原版目录树即崩溃。 | **Rust `rst-server` 透明代理与重写引擎**：内置纯 Rust HTTP + Windows 系统代理自动探测（`winreg`）+ 多镜像（GitHub/jsDelivr）ZIP 安装与版本更新器，全程免 Git；托管第三方插件 `.js`/`.mjs` 时动态识别目录深度并透明重写核心模块导入路径至 `/compat/st-shim/*.js`，实现**零修改插件源码直接运行**。 |

---

## 3. 整体架构与技术栈

### 系统架构图

```mermaid
flowchart TB
    subgraph Shell["Tauri v2 原生外壳 (Windows .exe / Android .apk)"]
        subgraph WebView["WebView2 (Win) / System WebView (Android)"]
            UI["React 19 + TypeScript (strict) + Tailwind CSS v4 + Zustand"]
            Render["Showdown + DOMPurify + @scope(.mes_text) 渲染管线"]
            Compat["ST-Compat 兼容层 (getContext / eventSource / jQuery 按需加载)"]
            Plugins["第三方未修改 JS 插件 (JS-Slash-Runner / 记忆表格等)"]
            UI --> Render
            UI <--> Compat
            Compat <--> Plugins
        end

        subgraph RustCore["进程内嵌 Rust 后端 (#![forbid(unsafe_code)])"]
            Server["rst-server (Axum 0.8 + Tokio)<br/>Loopback 随机端口 · Token/Cookie 鉴权 · ES Module 路径重写 · LAN 同步"]
            Prompt["rst-prompt<br/>Prompt Manager · 世界书递归 · fancy-regex · 宏 · tiktoken-rs"]
            LLM["rst-llm (reqwest + rustls)<br/>OpenAI / Claude / Gemini / 本地推理 · SSE 流式 · Reasoning 分离"]
            Assets["rst-assets<br/>PNG / CharX / JSONL / Preset / WorldInfo / Theme 无损编解码"]
            Storage["rst-storage (rusqlite bundled)<br/>SQLite WAL · FTS5 全文检索 · Migration · 本地向量 RAG"]
            Core["rst-core<br/>AppPaths 跨平台路径 · Secrets 密钥隔离 · 系统代理探测"]

            Server --> Prompt
            Server --> LLM
            Server --> Assets
            Server --> Storage
            Server --> Core
            Prompt --> Assets
            Storage --> Assets
            LLM --> Core
        end

        AndroidKeepAlive["Android Kotlin KeepAliveService<br/>Foreground Service + WakeLock 保活"]
        WebView <-->|"127.0.0.1:<port> HTTP / SSE / Multipart"| Server
        UI -.->|"长生成保活桥接"| AndroidKeepAlive
    end
```

### 核心技术栈清单

| 层级 | 核心技术与依赖 | 说明 |
| :--- | :--- | :--- |
| **跨端容器** | **Tauri v2**, Windows WebView2, Android System WebView + NDK + Kotlin | 单代码库编译 Windows 便携 `.exe` 与 Android ARM64 `.apk` |
| **Rust 后端语言** | **Rust (Edition 2024)**, `#![forbid(unsafe_code)]`, `thiserror`, `tracing` | 零 unsafe 内存安全、结构化错误与可观测日志 |
| **异步网络服务** | **Tokio 1**, **Axum 0.8**, **Tower / Tower-HTTP**, **Reqwest 0.12 (`rustls-tls`)** | 进程内 Loopback HTTP/SSE 服务、多模型网关与无 Git 插件拉取 |
| **存储与检索** | **SQLite (`rusqlite 0.35 bundled`)**, **WAL 模式**, **FTS5 全文索引** | 零外部数据库依赖、抗崩溃、毫秒级长对话检索与内置向量召回 |
| **文本与资产引擎** | **`serde` / `serde_json`**, **`tiktoken-rs`**, **`regex` + `fancy-regex`**, **`image`**, **`zip`**, **`crc32fast`** | 无损资产透传、精准分词、兼容 JS 语义的高级正则与 PNG/CharX 编解码 |
| **现代 Web 前端** | **React 19**, **TypeScript 5.8 (strict)**, **Vite 6**, **Tailwind CSS v4**, **Zustand 5** | 单一真相源状态管理、设计 Token 主题系统、中英双语 i18n |
| **渲染与虚拟化** | **`@tanstack/react-virtual`**, **`showdown`**, **`dompurify`**, **`lucide-react`** | 万楼 60fps 虚拟滚动、官方级 Markdown/HTML/CSS 隔离渲染与自定义右侧滑块栏 |
| **老生态兼容库** | **ST-Compat Shim** + 按需拆包 `jquery` / `lodash` / `handlebars` / `fuse.js` / `moment` / `localforage` / `yaml` / `FontAwesome` | 与主 UI 隔离，仅在启用兼容层时按需加载 |

---

## 4. 核心功能全景

- **全量酒馆资产管理**：角色卡（PNG v1/v2/v3、JSON、`.charx` 多图包）、世界书（World Info）、Chat Completion 预设、用户人设（Persona）、聊天记录（`.jsonl`）、SmartTheme 主题（含 Custom CSS）与背景图，全流程提供**导入预览 + 显式确认**与无损导出。
- **高还原度 Prompt 组装引擎**：完整支持 Prompt Manager 排序（含全局 `100001` 槽位与 Marker）、System/User/Assistant 角色控制与连续 System 压缩、世界书常量/关键词/正则/递归触发/概率/延迟/互斥权重组（Inclusion Groups）、Author's Note 深度注入、宏替换与扩展动态宏、以及实时 **Prompt Inspector 审计视图**。
- **多模型 LLM 网关与原生思考管理**：
  - 支持 **OpenAI 兼容（OpenAI / DeepSeek / OpenRouter / Groq / xAI / 火山方舟 / MiniMax 等）**、**Anthropic Claude**、**Google Gemini**、**本地 Text Completion（Ollama / llama.cpp / Kobold）**、**NovelAI**、**AI Horde**，支持 Connection Profiles 一键切换。
  - 原生暴露 `Streaming`、`Request Reasoning`、`Reasoning Effort`、`Frequency/Presence Penalty`、`Top-A`、`Top-K`、`Min-P`、`Repetition Penalty`、`CFG`、`Seed`、`Logit Bias`、`Logprobs`、`Tool Calling`、`Prompt Caching`、`Continue Prefill`、`Media Inlining`、`Web Search` 等全量参数。
  - 思考过程（Reasoning）独立存库不回传上下文，提供自动展开/隐藏/`<think>` 拆分偏好开关。
- **现代聊天舞台与高级交互**：
  - 直系 `#chat > .mes` 虚拟化消息流、自定义抗主题遮挡右侧滑块栏、悬浮「直达底部」、进入对话自动精准定位于最新楼层顶部；
  - Swipe 左右翻页、编辑、重生成、续写、代写（Impersonate）、隐藏楼层、批量编辑（Bulk Edit）、任意楼层**可视化分支树（Branches & Checkpoints）**、FTS5 全局聊天全文搜索、新建聊天快捷入口。
- **双通道正则、变量与自动化**：
  - Prompt 通道（Rust `fancy-regex`）与 Display 通道（浏览器 `RegExp`），支持 Global → Preset → Character Card 三级作用域与深度区间；
  - 嵌套点路径局部/全局变量编辑器、STscript 斜杠命令管道（含 `/` 自动补全）与 `#qr--bar` 快捷回复栏。
- **内置高频扩展全齐平**：
  - **多角色群聊（Group Chats）**：支持自然提及、轮流、手动点名发言与成员静音；
  - **多模态与长期记忆**：Vision 图片/文档附件、AI 剧情总结（Summarize）、内置离线/远程 **Vectors RAG 向量召回**、Token Counter 切片可视化、JSONL 快照备份与恢复；
  - **多媒体与辅助**：双向翻译（LLM / LibreTranslate）、TTS 朗读 / STT 语音输入、生图（OpenAI / A1111 WebUI / ComfyUI）与识图图库、角色表情差分立绘、数据统计、Data Maid 孤儿清理与 `VACUUM`、`Ctrl+K` 全局设置搜索、MovingUI 布局定制、多用户管理。
- **跨端协同（Windows ↔ Android）**：
  - 6 位一次性 PIN 局域网 Wi-Fi 互传同步（支持网页门户与端到端一键拉取，自动过滤密钥文件）；
  - Android 端支持 SAF 离线同步包导入导出、软键盘自适应布局与后台流式生成保活。

---

## 5. 生态兼容：数据无损 & 老 JS 插件零修改运行

Rust-SillyTavern 通过 **四层客户端主动适配** 实现了与原版酒馆插件生态的深度兼容（无需修改任何第三方插件源码）：

1. **后端透明 ES Module 路径重写（`crates/server/src/extensions.rs`）**：根据插件文件所处目录深度，自动将老扩展（包括 Vite/Rollup 压缩包）中对 `../../../../script.js`、`../../../scripts/*.js`、`lib.js` 等核心模块的相对导入重定向至虚拟垫片模块 `/compat/st-shim/*.js`，同时保留插件内部相对导入与单例语义，并自动为未知导入符号生成安全兜底代理。
2. **官方 DOM 与事件契约对齐**：
   - 保持 `#chat > .mes[mesid]` 直系子节点结构、`.mes_text`（与 React 重渲染隔离）、`.extraMesButtons`、`.mes_reasoning_details`、`#top-settings-holder`、`#extensions_settings`、`#extensions_settings2`（内置 32 个官方 `.extension_container` 锚点）、`#extensionsMenu`、`<dialog class="popup">` 与 `--SmartTheme*` 变量；
   - 在 DOM 提交后准确派发 `APP_READY`、`CHAT_CHANGED`、`CHAT_LOADED`、`USER_MESSAGE_RENDERED`、`CHARACTER_MESSAGE_RENDERED`、`MESSAGE_SENT`、`MESSAGE_RECEIVED`、`MESSAGE_EDITED`、`MESSAGE_SWIPED`、`MESSAGE_DELETED`、`GENERATION_STARTED`、`GENERATION_ENDED` 等 100+ 官方事件。
3. **官方级消息渲染与插件渲染权让渡**：
   - 使用 `Showdown + DOMPurify + @scope (.mes_text)` 渲染管线正确解析内联 HTML/CSS 卡片（思维链折叠、天气时间头、`<details>` 摘要等）；
   - 前端代码块以标准 `<pre><code>` 输出，优先交由已安装的前端渲染插件（如 `JS-Slash-Runner`）原生接管；仅当未安装此类插件时，自动启用内置 `StatusBarFrame` 无侵入兜底沙箱（含 `TavernHelper` RPC 桥接与视口外休眠）。
4. **免 Git 扩展管理与多镜像更新**：支持通过 GitHub URL 或本地 `.zip` 安装（含 Zip-Slip 安全校验），打开扩展面板自动检测更新，内置 Windows 系统代理探测与多镜像回退，支持单插件更新与一键批量更新。

> 详细社区 Top 20 扩展兼容矩阵请参阅 [`docs/EXT_COMPAT.md`](./docs/EXT_COMPAT.md)。

---

## 6. 安全与隐私设计

- **源码零 API 信息**：仓库源码及完整 Git 历史中不包含任何真实 API Key、私人中转地址、个人聊天记录或数据库文件；`.gitignore` 默认严格排除 `secrets.json`、`*.db`、`*.jsonl`、`.env*`、`data/`、`dist-win/`、`dist-android/` 与本地测试目录。
- **后端密钥隔离**：所有厂商 API Key 仅存储在本地应用数据目录的 `secrets.json` 中，由 Rust 后端直接附加到上游请求头，绝不暴露给浏览器前端、前端状态树、第三方插件或局域网同步包。
- **防本机越权与跨站攻击**：进程内嵌 HTTP 服务仅监听 `127.0.0.1` 随机端口，采用启动期 256-bit 随机 Token + `HttpOnly / SameSite=Strict` Cookie 鉴权，并严格校验 `Origin` / `Host` 头。
- **消息与样式安全边界**：消息正文经 `DOMPurify` 清洗（拦截内联 `<script>` 与危险事件处理器），内联 `<style>` 剔除 `@import` / `javascript:` 并限制在 `@scope (.mes_text)` 内生效。

---

## 7. 仓库目录结构

```text
Rust-SillyTavern/
├── Cargo.toml                    # Rust Workspace 根配置 (Edition 2024, forbid(unsafe_code))
├── README.md                     # 中英双语项目说明文档（本文件）
├── CHANGELOG.md                  # 双语版本更新记录与安装包校验清单
├── agent.md                      # 架构规范、ADR 决策与 ST v1.19.1 全功能对标清单
├── PROGRESS.md                   # M0–M5 里程碑推进记录与验收标准
├── dist-win/                     # Windows 便携版预编译产物（Rust-SillyTavern.exe）
├── dist-android/                 # Android ARM64 纯净版预编译 APK（严禁提交带数据版本）
├── docs/
│   └── EXT_COMPAT.md             # 第三方扩展 ST-Compat 兼容原理与矩阵
├── crates/
│   ├── core/                     # 跨平台 AppPaths、Secrets 密钥隔离、系统代理探测、通用错误
│   ├── assets/                   # PNG/CharX/JSON 角色卡、世界书、预设、JSONL、主题无损编解码
│   ├── storage/                  # SQLite (WAL + FTS5) Schema、Migration、备份、向量与 Data Maid
│   ├── prompt/                   # Prompt Manager、世界书递归触发、宏、fancy-regex、tiktoken-rs
│   ├── llm/                      # OpenAI / Claude / Gemini / 本地推理 / 长尾 Provider 与流式 Reasoning
│   └── server/                   # Axum HTTP/SSE 服务、鉴权、ST 兼容路由、插件重写与 LAN 同步
├── src-tauri/                    # Tauri v2 桌面与 Android 入口（含 Android Kotlin 保活服务）
├── frontend/                     # React 19 + TypeScript + Vite 6 + Tailwind v4 + Zustand 前端
│   └── src/
│       ├── api/                  # REST / SSE 客户端封装
│       ├── compat/               # ST-Compat 垫片运行时、按需库打包与插件 UI 兼容样式
│       ├── components/           # 顶栏、聊天舞台、抽屉与全局搜索等核心骨架
│       ├── features/             # 聊天渲染、角色库、世界书、预设、正则、扩展、主题、同步等模块
│       ├── stores/               # Zustand 状态树
│       ├── styles/               # SmartTheme CSS 变量与主题样式
│       └── i18n/                 # 简体中文 / 英文词条
├── scripts/                      # 工具链激活、Windows .exe / Android .apk 打包与状态检查脚本
└── tests/golden/                 # 对齐原版 SillyTavern 的 Prompt 组装 Golden Test 夹具
```

---

## 8. 构建、运行与双端打包指南

### 环境依赖
- **Rust**：Stable 工具链（Edition 2024，支持项目内 `.toolchain/` 或系统全局 `rustup`）
- **Node.js & pnpm**：Node.js 20+ 与 `pnpm`（用于构建 `frontend/`）
- **Windows**：Visual Studio C++ Build Tools + WebView2 Runtime（Win10/11 通常已预装）
- **Android（可选）**：JDK 21、Android SDK、Android NDK 与 Rust `aarch64-linux-android` target

### 日常开发与测试

```powershell
# 1. 安装前端依赖并构建前端静态产物
pnpm --dir frontend install
pnpm --dir frontend build

# 2. 运行全工作区格式检查、Clippy 零警告门禁与全部 48 项自动化测试
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

### 一键打包双端产物

```powershell
# 打包独立 Windows 便携版 -> dist-win/Rust-SillyTavern.exe
.\scripts\build-win-exe.ps1

# 打包可安装 Android ARM64 APK -> dist-android/Rust-SillyTavern-arm64.apk
.\scripts\build-android-apk.ps1
```

> 也可以直接运行独立无头服务 `cargo run -p rst-server --bin rst-server`（支持 `RST_DATA_DIR`、`RST_FRONTEND_DIST`、`RST_PORT` 环境变量）在浏览器中调试。

---

# 🇬🇧 English Documentation

## Table of Contents

1. [Project Purpose & Motivation](#1-project-purpose--motivation)
2. [What Role Rust Plays & Which Legacy Defects It Solves](#2-what-role-rust-plays--which-legacy-defects-it-solves)
3. [Architecture & Tech Stack](#3-architecture--tech-stack)
4. [Feature Highlights](#4-feature-highlights)
5. [Ecosystem Compatibility: Lossless Assets & Zero-Modification Legacy Plugins](#5-ecosystem-compatibility-lossless-assets--zero-modification-legacy-plugins)
6. [Security & Privacy Boundaries](#6-security--privacy-boundaries)
7. [Repository Structure](#7-repository-structure)
8. [Build, Test & Cross-Platform Packaging](#8-build-test--cross-platform-packaging)

---

## 1. Project Purpose & Motivation

The original [SillyTavern](https://github.com/SillyTavern/SillyTavern) built an extraordinary ecosystem of character cards, lorebooks, regex pipelines, interactive HTML status cards, and community extensions. However, its legacy foundation (**Node.js + Express + global mutable jQuery state + thousands of loose JSON/JSONL files on disk**) creates severe friction: high installation overhead, sluggish performance on large character libraries and multi-thousand-message chats, fragile Termux-based workarounds on Android, and weak secret/origin isolation.

**Rust-SillyTavern** is a ground-up **modern hybrid rewrite** designed around three core objectives:

1. **Replace the Legacy Engine & Frontend**: Rebuild asset codecs, SQLite persistence, prompt/lorebook assembly, regex, tokenization, multi-provider LLM streaming, and local serving in **Rust**, paired with a clean **React 19 + TypeScript (strict) + Zustand + Tailwind CSS v4** interface.
2. **Preserve the Existing SillyTavern Ecosystem**:
   - **Lossless Data Round-Tripping**: Import, edit, and export character cards (PNG `chara`/`ccv3`, JSON v1/v2/v3, `.charx`), World Info lorebooks, Chat Completion presets, regex scripts, `.jsonl` chat logs, SmartTheme JSONs (including Custom CSS), personas, and backgrounds without stripping unknown extension fields.
   - **Zero-Modification Third-Party JS Extension Support**: Proactively align the client with official SillyTavern contracts (`#chat > .mes` direct-child DOM, `window.SillyTavern.getContext()`, `eventSource`, `Showdown + DOMPurify` message formatting, depth-aware ES Module import rewriting, and Git-free ZIP installation) so popular community extensions such as `JS-Slash-Runner` and `st-memory-enhancement` run unmodified.
3. **Single Codebase, Native Windows `.exe` & Android `.apk`**: Powered by **Tauri v2**, ship standalone installable/portable binaries on both desktop and mobile—no Node.js, Python, Git, or Termux required—complete with PIN-protected LAN Wi-Fi sync between PC and phone.

---

## 2. What Role Rust Plays & Which Legacy Defects It Solves

In this repository, **Rust is not a thin launcher wrapper—it powers the entire core engine** across 6 dedicated workspace crates plus the `src-tauri` shell, enforcing `#![forbid(unsafe_code)]` workspace-wide and zero Clippy warnings (`-D warnings`).

| Problem Area | Legacy SillyTavern (Node.js) Limitation | How Rust Solves It in Rust-SillyTavern |
| :--- | :--- | :--- |
| **Deployment & Mobile Friction** | Requires Node.js, npm, and Git; running on Android forces users into Termux with frequent background process kills. | **Single Native Binary + Tauri v2**: Bundles the Rust backend, embedded SQLite (`rusqlite bundled`), and React UI into one portable Windows `.exe` (~35 MB) and one signed Android ARM64 `.apk` (~33 MB), paired with an Android Kotlin Foreground Service + WakeLock for uninterrupted long streaming generations. |
| **Large Library & Long-Chat I/O** | Scanning thousands of loose PNG/JSON/JSONL files causes slow startup, painful search, and crash-corruption risks. | **`rst-storage` (SQLite WAL + FTS5)**: Versioned SQL migrations, WAL concurrent transactions, foreign keys, instant loading of 1,000+ turn chats, millisecond FTS5 full-text search, and local vector storage—while still exporting lossless standard `.jsonl`. |
| **Heavy Prompt, Lorebook & Regex Workloads** | Single-threaded JS event loop stalls and GC pauses during recursive lorebook scans, complex regex chains, and tokenization. | **`rst-prompt` Native Zero-GC Engine**: Native `tiktoken-rs` (`cl100k_base` / `o200k_base`) token counting and chunk inspection, `regex` + `fancy-regex` for lookaround/backreference compatibility, and recursive World Info evaluation (probability, delay, inclusion groups) offloaded cleanly via Tokio `spawn_blocking`. |
| **Extension Field Loss During Rewrites** | Strongly typed rewrites often drop custom third-party plugin metadata when re-saving cards, presets, or chats. | **`rst-assets` Lossless Schema Design**: Every SillyTavern struct uses `#[serde(flatten)] pub extra_fields` alongside native `image`, `zip`, and `crc32fast` PNG `tEXt` / `.charx` codecs so round-trip `import → edit → export` preserves 100% of unknown fields. |
| **Fragmented Multi-LLM Streaming & Reasoning** | Browser CORS restrictions, inconsistent provider streaming formats, and thinking blocks leaking back into conversation history. | **`rst-llm` Unified Async Gateway**: Built on `tokio` + `reqwest (rustls-tls)` for OpenAI-compatible APIs, Anthropic Claude, Google Gemini, local Text Completion (Ollama/llama.cpp/Kobold), NovelAI, and AI Horde—supporting streaming/non-streaming toggle, instant `Abort`, `reasoning_effort` / `show_thoughts` / `thinkingConfig`, and strict protocol-level separation of `reasoning` from message history. |
| **Weak Local Security & Key Exposure** | Local servers often lack origin/CSRF protection or expose raw keys near browser/plugin contexts. | **`rst-core` + `rst-server` Zero-Trust Loopback Boundary**: API keys live strictly in backend-only `secrets.json` (never sent to WebView, plugins, or LAN sync). Embedded Axum binds `127.0.0.1:<ephemeral port>` with a boot-time random 256-bit token, `HttpOnly` cookie auth, and strict `Origin`/`Host` validation. |
| **Git Dependency & Fragile Plugin Imports** | Extensions rely on host `git` CLI and hardcoded relative imports like `../../../../script.js` that break outside the original directory tree. | **`rst-server` Transparent Module Rewriter & Git-Free Installer**: Pure Rust HTTP ZIP downloader with Windows system proxy auto-detection (`winreg`), multi-mirror GitHub/jsDelivr fallback, Zip-Slip validation, and depth-aware ES Module rewriting to `/compat/st-shim/*.js`—letting unmodified community plugins load and update cleanly on both Windows and Android. |

---

## 3. Architecture & Tech Stack

### Core Stack Summary

- **Desktop & Mobile Shell**: Tauri v2 (Windows WebView2 / Android System WebView + NDK + Kotlin `KeepAliveService`)
- **Backend (Rust Edition 2024, `#![forbid(unsafe_code)]`)**:
  - `rst-core`: Cross-platform `AppPaths`, backend-isolated `secrets.json`, Windows system proxy auto-detection, typed errors (`thiserror`)
  - `rst-assets`: Lossless codecs for PNG/JSON/CharX cards, Worldbooks, Chat Completion presets, JSONL chat logs, and SmartTheme JSONs
  - `rst-storage`: Embedded SQLite (`rusqlite` bundled, WAL + FTS5), schema migrations, snapshots, local vector store, and Data Maid cleanup
  - `rst-prompt`: Prompt Manager (`100001` global ordering & markers), recursive World Info scanner, macro engine + dynamic extension macros, `fancy-regex` prompt channel, `tiktoken-rs` tokenizer
  - `rst-llm`: Async multi-provider streaming/non-streaming client (`tokio`, `reqwest` with `rustls-tls`), reasoning stream splitter, abort control, multimodal Vision attachments, Tool Calling, Logprobs
  - `rst-server`: Embedded Axum 0.8 loopback server, Token/Cookie CSRF guard, ST legacy API routes, depth-aware ES Module import rewriter, Git-free extension manager & updater, PIN-authenticated LAN sync
- **Frontend**: React 19, TypeScript 5.8 (`strict`), Vite 6, Tailwind CSS v4, Zustand 5, `@tanstack/react-virtual`, `showdown`, `dompurify`, `lucide-react`, bilingual `i18n` (`zh-CN` / `en-US`)
- **Legacy Plugin Compatibility (`ST-Compat`)**: Isolated shim runtime (`window.SillyTavern.getContext()`, 100+ `event_types`, classic `#extensions_settings`/`#extensions_settings2`/`#extensionsMenu`/`<dialog class="popup">` anchors) with on-demand code-split `jquery`, `lodash`, `handlebars`, `fuse.js`, `moment`, `localforage`, `yaml`, and FontAwesome

---

## 4. Feature Highlights

- **Lossless Asset Hub**: Characters (PNG v1/v2/v3, JSON, `.charx`), World Info lorebooks, Chat Completion presets, Personas, `.jsonl` chat histories, SmartTheme JSONs + Custom CSS, and backgrounds—all with explicit import previews and lossless round-trip export.
- **Faithful Prompt & Lorebook Pipeline**: Golden-tested Prompt Manager ordering, system-message squashing, recursive World Info scanning with probability/delay/inclusion groups, Author's Note at depth, macro expansion, and a live **Prompt Inspector**.
- **Complete LLM & Reasoning Controls**: Full native preset parameters (`stream_openai`, `show_thoughts`, `reasoning_effort`, `frequency_penalty`, `presence_penalty`, `top_a`, `top_k`, `min_p`, `repetition_penalty`, `cfg_scale`, `seed`, `logit_bias`, `logprobs`, `tools`, `prompt_caching`, `continue_prefill`, `media_inlining`, `enable_web_search`), isolated reasoning storage (never re-injected into context), and global UI preferences (default collapsed, hide reasoning, optional `<think>` extraction).
- **Modern Virtualized Chat Stage**: Direct-child `#chat > .mes` virtualization, theme-proof custom right scrollbar rail, floating Jump-to-Bottom, automatic landing at the top of the latest message, Swipes, inline edit/regenerate/continue/impersonate/hide, bulk editing, visual **Branch & Checkpoint Tree**, FTS5 global full-text search, and one-click New Chat creation.
- **Dual-Channel Regex, Variables & Automation**: Prompt-channel Rust `fancy-regex` + Display-channel browser `RegExp` (Global → Preset → Card scopes with depth bounds), nested dot-path chat/global variables, STscript slash command pipeline with `/` autocomplete, and `#qr--bar` Quick Replies.
- **Built-In Power Features**: Multi-character **Group Chats**, Vision image & document attachments, AI Summarization, offline/remote **Vectors RAG**, Token Counter visualizer, JSONL backups, bidirectional Translation, TTS/STT, Image Generation (OpenAI / A1111 / ComfyUI) + Captioning + Gallery, Character Expressions, Stats, Data Maid + `VACUUM`, `Ctrl+K` global settings search, MovingUI, Multi-User support, and **6-digit PIN LAN Wi-Fi Sync** (PC ↔ Android).

---

## 5. Ecosystem Compatibility: Lossless Assets & Zero-Modification Legacy Plugins

Rather than patching individual third-party extensions, Rust-SillyTavern implements universal SillyTavern client contracts:

1. **Depth-Aware ES Module Import Rewriting**: Served third-party `.js`/`.mjs` files automatically rewrite SillyTavern core imports (`../../../../script.js`, `../../../scripts/*.js`, `lib.js`, etc.) to `/compat/st-shim/*.js` while preserving intra-extension imports and singleton module semantics.
2. **Official DOM & Lifecycle Contract**: Direct-child `#chat > .mes[mesid]` elements, React-isolated `.mes_text` DOM nodes (so jQuery/Vue plugin mutations survive React re-renders), `.extraMesButtons`, `.mes_reasoning_details`, 32 official `.extension_container` anchors, `<dialog class="popup">`, and full lifecycle events (`CHAT_LOADED`, `USER_MESSAGE_RENDERED`, `CHARACTER_MESSAGE_RENDERED`, `MESSAGE_EDITED`, `MESSAGE_SWIPED`, `MESSAGE_DELETED`, etc.).
3. **Official Showdown + DOMPurify Rendering & Plugin Renderer Ownership**: Inline HTML/CSS regex cards (thought folds, weather headers, `<details>` summaries) render cleanly with CSS strictly confined via `@scope (.mes_text)`. Fenced HTML code blocks emit standard `<pre><code>` so installed frontend renderer plugins (such as `JS-Slash-Runner`) claim and render them natively; when no renderer plugin is active, an upgraded non-invasive fallback `StatusBarFrame` (with `TavernHelper` RPC bridge and off-viewport hibernation) handles rendering automatically.
4. **Git-Free Extension Management & Auto Update Checking**: Install via GitHub URL or local `.zip`, auto-check updates on opening Extensions Hub (with system proxy & multi-mirror support), and update individually or in batch.

See [`docs/EXT_COMPAT.md`](./docs/EXT_COMPAT.md) for the detailed compatibility matrix.

---

## 6. Security & Privacy Boundaries

- **Zero Secrets in Repository**: Audited across the full working tree and Git commit history—no real API keys, private relay URLs, user chat logs, or databases exist in the repo. `.gitignore` strictly excludes `secrets.json`, `*.db`, `*.jsonl`, `.env*`, `data/`, build artifacts, and local test corpora.
- **Strict Secret Isolation**: API keys are stored only in `secrets.json` inside the local app data directory, read exclusively by Rust when dispatching upstream LLM requests, and excluded from browser payloads, third-party extensions, and LAN sync bundles.
- **Loopback CSRF Protection**: The embedded Axum server binds strictly to `127.0.0.1` on an ephemeral port, enforces a per-boot random 256-bit token + `HttpOnly` cookie session, and rejects foreign `Origin`/`Host` headers.
- **Sanitized Message Rendering**: All message HTML passes through `DOMPurify`, and inline `<style>` tags strip `@import`/`javascript:` and are scoped inside `@scope (.mes_text)`.

---

## 7. Repository Structure

```text
Rust-SillyTavern/
├── Cargo.toml                    # Rust Workspace root (Edition 2024, forbid(unsafe_code))
├── README.md                     # Bilingual project documentation (this file)
├── CHANGELOG.md                  # Bilingual release notes & binary SHA-256 checksums
├── agent.md                      # Architecture spec, ADRs, and ST v1.19.1 feature checklist
├── PROGRESS.md                   # Milestone roadmap (M0–M5) & verification log
├── dist-win/                     # Prebuilt portable Windows executable (Rust-SillyTavern.exe)
├── dist-android/                 # Prebuilt clean Android ARM64 APK (preloaded APKs strictly excluded)
├── docs/EXT_COMPAT.md            # ST-Compat architecture & Top 20 plugin compatibility matrix
├── crates/
│   ├── core/                     # AppPaths, secrets store, system proxy detection, core errors
│   ├── assets/                   # Lossless PNG/CharX/JSON/Worldbook/Preset/JSONL/Theme codecs
│   ├── storage/                  # SQLite WAL + FTS5, migrations, backups, vectors, Data Maid
│   ├── prompt/                   # Prompt Manager, recursive World Info, macros, regex, tiktoken
│   ├── llm/                      # Multi-provider async streaming/non-streaming LLM gateway
│   └── server/                   # Axum loopback server, auth, ST shims, extension & LAN sync APIs
├── src-tauri/                    # Tauri v2 desktop & Android shell (incl. Kotlin KeepAliveService)
├── frontend/                     # React 19 + TypeScript + Vite 6 + Tailwind v4 + Zustand UI
├── scripts/                      # Toolchain helpers & Windows/Android release build scripts
└── tests/golden/                 # Official SillyTavern prompt-assembly golden test fixtures
```

---

## 8. Build, Test & Cross-Platform Packaging

### Prerequisites
- **Rust**: Stable toolchain (Edition 2024)
- **Node.js & pnpm**: Node.js 20+ and `pnpm`
- **Windows**: Visual Studio C++ Build Tools + WebView2 Runtime
- **Android (Optional)**: JDK 21, Android SDK/NDK, and Rust target `aarch64-linux-android`

### Build & Verify

```powershell
# 1. Install frontend dependencies & build production bundle
pnpm --dir frontend install
pnpm --dir frontend build

# 2. Run formatting, zero-warning Clippy lints, and all 48 workspace tests
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

### Package Release Binaries

```powershell
# Build portable Windows executable -> dist-win/Rust-SillyTavern.exe
.\scripts\build-win-exe.ps1

# Build signed Android ARM64 APK -> dist-android/Rust-SillyTavern-arm64.apk
.\scripts\build-android-apk.ps1
```

You can also run the standalone headless backend directly via `cargo run -p rst-server --bin rst-server` (configurable with `RST_DATA_DIR`, `RST_FRONTEND_DIST`, and `RST_PORT`).

---

## License

Released under the [MIT License](./Cargo.toml).  
SillyTavern is a separate upstream project; Rust-SillyTavern is an independent modern rewrite focused on cross-platform performance and ecosystem compatibility.
