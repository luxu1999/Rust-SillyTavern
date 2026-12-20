# Rust-SillyTavern 第三方扩展兼容性矩阵 (`ST-Compat`)

> 文档对应里程碑：**M3 (`M3-1` ～ `M3-6`)** · 对齐上游 SillyTavern `v1.19.x` 前端扩展规范。

---

## 1. `ST-Compat` 架构原理

为了在不退回原版 Node.js + 全局 jQuery 面条架构的前提下，最大化复用 SillyTavern 社区的第三方前端扩展，Rust-SillyTavern 采用了 **三层隔离兼容设计**：

1. **后端透明 ES Module 路径重写（Rust `rst-server`）**
   - 第三方扩展托管在本地目录 `data/extensions/third-party/<ext_id>/`，通过 `/scripts/extensions/third-party/<ext_id>/*` 提供服务。
   - 请求 `.js` / `.mjs` 时，Rust 服务端自动将老扩展中的相对导入（如 `../../../../script.js`、`../../../extensions.js`、`../../../slash-commands.js`、`../../../world-info.js`、`../../../power-user.js`、`../../../st-context.js`、`../../../utils.js`、`../../../popup.js`、`../../../events.js`、`../../../openai.js`）重写为虚拟兼容模块 `/compat/st-shim/<module>.js`，无需手动修改任何扩展源码。
2. **前端 `ST-Compat` 垫片运行时 (`frontend/src/compat/stShim.ts`)**
   - 全局暴露 `window.SillyTavern.getContext()` 与 `window.__RST_ST_SHIM__`。
   - 提供核心 API：`chat`、`characters`、`characterId`、`chatId`、`name1`、`name2`、`eventSource` (`APP_READY` / `CHAT_CHANGED` / `MESSAGE_SENT` / `MESSAGE_RECEIVED` / `GENERATION_STARTED` / `GENERATION_ENDED` 等)、`extensionSettings` + `saveSettingsDebounced`、`setExtensionPrompt`（直接注入 Rust Prompt 组装管道）、`registerSlashCommand`（直接接入 STscript `/` 命令解析器）、`executeSlashCommands`、`substituteParams`、`callGenericPopup`、`getRequestHeaders`。
   - **按需懒加载 jQuery**：`jquery` 被 Vite 独立拆分（`jquery-*.js`），仅在启用了老扩展兼容层或安装第三方扩展时才按需加载，不影响纯净启动性能。
   - **DOM 契约锚点**：永久保活 `#top-settings-holder`、`#sheld`、`#chat`、`.mes[mesid]`、`.mes_text`、`.mes_reasoning`、`#form_sheld`、`#send_textarea`、`#qr--bar`、`#extensions_settings`、`#extensions_settings2` 与 `--SmartTheme*` 变量。
3. **免 Git 跨端扩展安装器（Windows `.exe` & Android `.apk` 通用）**
   - 禁止依赖宿主机的 `git` 命令行：支持直接输入 GitHub 仓库地址（Rust `reqwest` 下载对应分支 ZIP 归档）或上传本地 `.zip` 扩展包，经 Zip-Slip 路径安全校验后解压并自动剥离顶层单目录包装。

---

## 2. 社区高频 Top 20 扩展兼容性分级矩阵

状态图例：
- 🟢 **原生内建**：Rust-SillyTavern 已使用 Rust/React 原生重写，**无需再安装老 JS 插件**，性能、持久化与移动端体验更优。
- 🟦 **ST-Compat 支持**：可通过免 Git 安装器直接安装并通过 `ST-Compat` 兼容层运行（覆盖标准 API、事件、Prompt 注入、Slash 命令与 `#extensions_settings` 挂载）。
- 🟨 **部分兼容 / 演进中**：核心功能或常见卡包场景可用，但依赖原版私有内部函数或深度 DOM 篡改的高级特性需按需适配。
- 🔴 **明确不支持（及替代路线）**：依赖原版 Node.js 后端 Server Plugin 或系统本地进程调用。

| # | 社区扩展名称 | 类型 | 兼容状态 | 说明与建议 |
| :-: | :--- | :--- | :---: | :--- |
| 1 | **Regex (正则替换)** | 内置核心 | 🟢 原生内建 | Rust `fancy-regex`（Prompt 通道）+ 浏览器 `RegExp`（Display 通道），完整支持 Global → Preset → Card 三层作用域与深度范围 |
| 2 | **Quick Reply (快捷回复)** | 内置核心 | 🟢 原生内建 | 原生可视化集合编辑器 + `#qr--bar` 快捷栏 + STscript 管道执行 |
| 3 | **Summarize / Memory (剧情总结)** | 内置核心 | 🟢 原生内建 | 扩展中心内置「总结」标签页，支持一键 AI 总结与按深度自动注入 Prompt |
| 4 | **Token Counter (分词统计)** | 内置核心 | 🟢 原生内建 | Rust `tiktoken-rs` (`cl100k_base` / `o200k_base`) 实时高亮切片可视化 |
| 5 | **Chat Backups (自动/快照备份)** | 内置核心 | 🟢 原生内建 | 用户设置内支持一键 JSONL 快照备份、列表管理与独立恢复 |
| 6 | **Attachments / Vision & Data Bank 基础** | 内置核心 | 🟢 原生内建 | 聊天框附件按钮原生支持图片 Vision（OpenAI / Claude / Gemini）与 `.txt/.md/.json/.csv` 注入 |
| 7 | **Connection Profiles (连接配置集)** | 内置核心 | 🟢 原生内建 | API 连接面板一键保存与切换多组服务商/URL/模型配置 |
| 8 | **JS-Slash-Runner / 酒馆助手 (`TavernHelper`)** | 中文社区核心 | 🟨 部分兼容 | 状态栏 `iframe` 沙箱已内置 `TavernHelper` 常用变量读写、Slash 执行、事件监听、高度自适应与 Theme 同步；极复杂直接操作宿主窗口 DOM 的脚本按需扩展 |
| 9 | **MVU / 变量状态栏类卡包脚本** | 中文社区核心 | 🟢 原生内建 | 支持嵌套点路径变量（`{{getvar::a.b}}`）、双通道正则渲染 HTML 状态栏与沙箱双向通信 |
| 10 | **Guidance / 剧情引导 / OOC 注入类插件** | Prompt 注入 | 🟦 ST-Compat 支持 | 依赖 `setExtensionPrompt`、`extension_settings` 与 `#extensions_settings`，可直接运行 |
| 11 | **Prompt Inspector / 词数与耗时统计类插件** | 事件监听 | 🟦 ST-Compat 支持 | 依赖 `eventSource` (`GENERATION_STARTED` / `MESSAGE_RECEIVED` 等) 与 `getContext()`；且内置原生 Prompt Inspector |
| 12 | **Slash Command 扩展类插件（掷骰/宏工具）** | 命令扩展 | 🟦 ST-Compat 支持 | 通过 `registerSlashCommand` / `SlashCommandParser` 注册的命令会自动接入 `#send_textarea` 与快捷回复 |
| 13 | **自定义主题 CSS / 气泡美化插件** | 样式美化 | 🟦 ST-Compat 支持 | 原生导入 ST Theme JSON（已实测《月亮浅眠》）+ 稳定保留 `#chat` / `.mes` / `.mes_text` / `--SmartTheme*` |
| 14 | **Lorebook / World Info 增强工具** | 世界书扩展 | 🟨 部分兼容 | 原生支持递归扫描、触发概率、延迟、Inclusion Groups；依赖原版 `world-info.js` 私有写回 API 的插件需轻量适配 |
| 15 | **Vectors / RAG 向量检索** | 长期记忆 | 🟨 规划中 (M4) | 将在 M4 阶段使用纯 Rust 向量检索（内建 SQLite 存储）原生实现，无需安装第三方插件 |
| 16 | **TTS / STT 语音扩展** | 多媒体 | 🟨 规划中 (M4) | 将在 M4 阶段以原生 Provider 方式接入浏览器 Speech API / OpenAI TTS / Edge / Silero |
| 17 | **Image Generation (SD / ComfyUI / Flux)** | 多媒体 | 🟨 规划中 (M4) | 将在 M4 阶段通过 Rust HTTP 客户端原生对接 WebUI / ComfyUI API |
| 18 | **Character Expressions / Live2D 表情立绘** | 角色表现 | 🟨 规划中 (M4) | 将在 M4 阶段以原生轻量渲染组件实现 |
| 19 | **MovingUI / 重度界面布局魔改插件** | UI 魔改 | 🟨 部分兼容 | React 虚拟列表与原生双侧可钉住抽屉已替代大部分布局需求；深度依赖 jQuery UI `draggable/resizable` 内部 DOM 结构的插件可能失效 |
| 20 | **Node.js Server Plugins（原版 `plugins/` 后端插件）** | 服务端扩展 | 🔴 不支持 | Rust-SillyTavern 不内嵌 Node.js 运行时以保障单文件 `.exe` / Android `.apk` 性能与安全；需要独立后端能力的工具请通过标准 HTTP API 或独立本地服务对接 |

---

## 3. 安全边界说明

- **密钥绝对隔离**：`secrets.json` 仅由 Rust 后端读取，永不下发给浏览器或任何第三方 JS 扩展；`getRequestHeaders()` 仅提供当前会话认证头。
- **沙箱开关可控**：用户可在「扩展中心 → 插件/ST兼容」中随时独立开关 **iframe 交互脚本** 与 **ST-Compat 老扩展兼容层**，单个扩展崩溃不会影响主聊天渲染。
