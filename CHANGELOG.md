# 更新记录 / Changelog

本文档记录 **Rust-SillyTavern** 的重要功能演进、缺陷修复与预编译安装包发布记录。  
本仓库仅发布**纯净版安装包**（不含任何个人预设、世界书、角色卡、聊天记录或 API 密钥）。

This changelog documents notable feature additions, bug fixes, and prebuilt binary releases for **Rust-SillyTavern**.  
Only **clean binaries** (zero personal presets, worldbooks, cards, chats, or API keys) are published in this repository.

---

## [v0.7.0] - 2027-01-01

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | 版本号 / Version | SHA-256 |
| :--- | :--- | ---: | :--- | :--- |
| **Windows (x64 标准安装向导)** | [`dist-win/Rust-SillyTavern-Setup.exe`](./dist-win/Rust-SillyTavern-Setup.exe) | 9.25 MB | `0.7.0` | `757FA9DAE190E679EEB9F4A6754D1CE175BCEF1D323EC56D3F1863052DD4091B` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.97 MB | `0.7.0` (`versionCode=7000`) | `601A36A00888EE4B44AA33BB77F1A7D408C9CFE5A168DC123E24D80C363FAFC4` |

### ✨ 新增 / Added
- **预设面板「作者注释」下方新增实时「当前对话上下文占用」与各模块百分比明细**（[assembler.rs](./crates/prompt/src/assembler.rs)、[generate.rs](./crates/server/src/routes/generate.rs)、[client.ts](./frontend/src/api/client.ts)、[AiConfigPanel.tsx](./frontend/src/features/presets/AiConfigPanel.tsx)）：
  - 在 `AssembledPrompt` 中新增 `ContextBreakdown` 精确分模块 Token 统计（在合并连续 System 消息前即按原始来源归类，即使开启 `squash_system_messages` 依然精确），并把扩展插件注入（`st-purge` / `st-continuity-guard`）、文本附件、RAG 召回与字数控制指令一并计入 `breakdown`、`sections` 与 `total_tokens`。
  - 在预设面板「作者注释 (Author's Note)」正下方实时渲染**彩色分段堆叠进度条**与各模块明细表（**预设提示词 / 角色卡 / 世界书 / 用户人设 / 作者注释 / 扩展插件与附件 / 对话历史**），同时显示各模块精确 Token 数、占当前已用上下文比例与占最大上下文上限比例，并附带一键「刷新」和直达「Prompt 审计」按钮。

### 🐛 修复 / Fixed
- **修复后台扩展 `generateRaw` 请求无法真正中止导致重新生成/发送后长时间排队才开始思考的问题**（[stShim.ts](./frontend/src/compat/stShim.ts)、[appStore.ts](./frontend/src/stores/appStore.ts)）：
  - 为 `runGenerateRawViaRust` 接入 `AbortController` 与外部 `AbortSignal` 支持，并导出 `abortAllGenerateRaw()`；当用户点击「重新生成」、发送新消息、点击「停止生成」或切换聊天时，立刻在 HTTP 层真正断开在途的后台扩展 `generateRaw` 请求（后端释放 `llm_rx` 即刻终止上游连接），避免旧审校/重写请求堵住中转站并发队列。
- **修复主模型报错 `onError` 时误发 `GENERATION_ENDED` 触发插件误动作的 Bug**（[appStore.ts](./frontend/src/stores/appStore.ts)）：
  - `onError` 改为广播 `GENERATION_STOPPED`，防止失败回合被 `st-purge` / `st-continuity-guard` 误判为正常完成而对旧楼层发起额外调用。

---

## [v0.6.9] - 2026-12-31

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | 版本号 / Version | SHA-256 |
| :--- | :--- | ---: | :--- | :--- |
| **Windows (x64 标准安装向导)** | [`dist-win/Rust-SillyTavern-Setup.exe`](./dist-win/Rust-SillyTavern-Setup.exe) | 9.23 MB | `0.6.9` | `3727D8A0CFDDA34C19BF0E7DB6D4A989A9C97371EB31F37FDA2DB887C9A18690` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.96 MB | `0.6.9` (`versionCode=6009`) | `2518AB8E94BFB7E1B6B3996FF87A045AC3CBD6F73DCFE44394D8E028F81CD14A` |

### 🐛 修复 / Fixed
- **全客户端内嵌报错与提示横幅统一改用防主题污染高对比样式，彻底解决浅色主题下粉底粉字看不清的问题**（[theme.css](./frontend/src/styles/theme.css)、[ChatStage.tsx](./frontend/src/components/ChatStage.tsx)、[StatusBanner.tsx](./frontend/src/components/StatusBanner.tsx)、[ApiConnectionsPanel.tsx](./frontend/src/features/api/ApiConnectionsPanel.tsx)、[ExtensionsHubPanel.tsx](./frontend/src/features/extensions/ExtensionsHubPanel.tsx)、[AppUpdateSection.tsx](./frontend/src/features/settings/AppUpdateSection.tsx)、[CharacterEditorView.tsx](./frontend/src/features/characters/CharacterEditorView.tsx)、[LanSyncSection.tsx](./frontend/src/features/settings/LanSyncSection.tsx)）：
  - 将 `#rst-toast-banner` 的防主题覆盖高对比体系抽象为通用 `.rst-alert-banner[data-kind="error|success|warning|info"]`（深红底亮白字 / 深绿底亮白字 / 深琥珀底亮白字 / 深石板底亮白字），覆盖聊天区顶部 `lastError` 横幅、通用 `StatusBanner`、API 连通测试报错框、插件运行/检测报错框、检查更新报错条、角色卡缺世界书警告条以及局域网同步提示卡。
  - 修复在浅色暖调主题（如「月亮浅眠」）下内嵌报错框因 `bg-red-500/15 + text-red-200` 颜色重合导致“一片粉红看不到字”的视觉故障。

### ✨ 改进 / Improved
- **长报错支持内部滚动与一键复制**：聊天顶部报错横幅、`StatusBanner` 与 API 连通性测试报错框均限制最大高度并支持内部滚动（避免大段 JSON 报错遮挡聊天正文），新增一键 **「复制」** 按钮方便排查。

---

## [v0.6.8] - 2026-12-29

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | 版本号 / Version | SHA-256 |
| :--- | :--- | ---: | :--- | :--- |
| **Windows (x64 标准安装向导)** | [`dist-win/Rust-SillyTavern-Setup.exe`](./dist-win/Rust-SillyTavern-Setup.exe) | 9.23 MB | `0.6.8` | `9874919BB85C818EDA722CC0E6E31C97B88EAAA5F22EB2E6B6B86015F28A978C` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.96 MB | `0.6.8` (`versionCode=6008`) | `5D4C5FFFD9FB86946692388BCDE33B57623932E4230F342CCC66CE0254373234` |

### ✨ 新增 / Added
- **生图面板新增一键「刷新模型」与可用生图模型下拉选择**（[m4_api.rs](./crates/server/src/routes/m4_api.rs)、[mod.rs](./crates/server/src/routes/mod.rs)、[m4Client.ts](./frontend/src/api/m4Client.ts)、[ImageGalleryTab.tsx](./frontend/src/features/extensions/ImageGalleryTab.tsx)）：
  - 新增后端 `/api/image/models` 接口，支持根据当前生图 API 地址与专用生图 Key 自动拉取可用模型（兼容 OpenAI 中转站 `/v1/models`、Google Gemini、ComfyUI Checkpoint、Automatic1111 与 Pollinations），并智能将画图模型排在最前。
  - 在「扩展中心 → 生图/图库」模型框右侧新增 **「刷新模型」** 按钮（保存专用生图密钥后也会自动拉取一次），直接从下拉列表一键选择精准模型 ID，彻底告别手输错名。

### ✨ 改进 / Improved
- **防主题污染高对比 Toast 提示框 + 15 秒长停留 + 一键复制报错**（[theme.css](./frontend/src/styles/theme.css)、[App.tsx](./frontend/src/app/App.tsx)、[m2Store.ts](./frontend/src/stores/m2Store.ts)）：
  - 为 `#rst-toast-banner` 增加高优先级主题隔离样式，无论任何浅色/暗色自定义主题 CSS 都无法压暗报错字体（错误框固定深红底纯白高对比字）；
  - 报错提示停留时长延长至 **`15 秒`**，鼠标悬停或手指按住时自动暂停倒计时，并支持选中文本与一键点击 **「复制」** 按钮复制完整报错内容。

---

## [v0.6.7] - 2026-12-29

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | 版本号 / Version | SHA-256 |
| :--- | :--- | ---: | :--- | :--- |
| **Windows (x64 标准安装向导)** | [`dist-win/Rust-SillyTavern-Setup.exe`](./dist-win/Rust-SillyTavern-Setup.exe) | 9.23 MB | `0.6.7` | `1BC47B25C0035F5DE1919C1DC03C586C389D3ECCB1E76E7AE8695354793AE9AB` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.91 MB | `0.6.7` (`versionCode=6007`) | `60FFC792104949CA483EBD47FD86F7AB88F88B81124886EE8DCE59CD7C76580F` |

### 🐛 修复 / Fixed
- **彻底修复浅色主题下顶部 Toast 提示框「黑底黑字看不清」与长报错溢出裁切问题**（[App.tsx](./frontend/src/app/App.tsx)、[ChatStage.tsx](./frontend/src/components/ChatStage.tsx)、[m2Store.ts](./frontend/src/stores/m2Store.ts)）：
  - `info` 提示框文字改为高对比亮白（`text-slate-100`），不再在浅色暖调主题（如「月亮浅眠」）下继承深色正文色导致黑底黑字看不清；
  - 提示正文增加 `min-w-0 flex-1 [overflow-wrap:anywhere]` 与内部滚动，长 JSON / API 报错完整自动换行不再冲出右边框；
  - 修复斜杠命令（如 `/sd` 生图）报错未传 `'error'` 级别的问题，现在统一以醒目红底白字错误框展示，并将错误提示停留时长延长至 `9 秒` 方便完整阅读。

---

## [v0.6.6] - 2026-12-28

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | 版本号 / Version | SHA-256 |
| :--- | :--- | ---: | :--- | :--- |
| **Windows (x64 标准安装向导)** | [`dist-win/Rust-SillyTavern-Setup.exe`](./dist-win/Rust-SillyTavern-Setup.exe) | 9.23 MB | `0.6.6` | `9F9B2E73B10F54CF03E39EA260F4C247F9890C3636A78EC97084032427822202` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.91 MB | `0.6.6` (`versionCode=6006`) | `7C752BFCF7DC2CDA50B2DCFAA9134F785AEF212274D654141EF6DF4A99C05D27` |

### ✨ 新增 / Added
- **预设 Prompt Manager 新增「长按微微放大 + 拖动排序」交互（Windows 鼠标 & Android 触屏双端原生流畅支持）**（[AiConfigPanel.tsx](./frontend/src/features/presets/AiConfigPanel.tsx)、[theme.css](./frontend/src/styles/theme.css)）：
  - 长按任意预设条目约 `300ms`（或按住条目左侧 `⋮⋮` 拖动手柄约 `140ms`），条目会触发**弹性微微放大浮起动画**（`rst-drag-floating`）与高光阴影边框，手机端附带轻微触感震动反馈，直观提示已进入可拖动排序状态。
  - 拖动过程中实时显示当前落点序号（`#N`）与虚线占位槽，拖近列表顶部/底部边缘时自动平滑滚动，方便在包含上百条目的大型预设里快速跨屏排序；普通上下滑动列表时会自动取消长按，完全不干扰正常滚动，原有 `↑ / ↓` 单步微调按钮继续保留。

---

## [v0.6.5] - 2026-12-26

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | 版本号 / Version | SHA-256 |
| :--- | :--- | ---: | :--- | :--- |
| **Windows (x64 标准安装向导)** | [`dist-win/Rust-SillyTavern-Setup.exe`](./dist-win/Rust-SillyTavern-Setup.exe) | 9.22 MB | `0.6.5` | `13303749F8A1B9D71AA932D2AE24FA1D8CE6C61197FDB468A5188CE486BF7E8D` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.90 MB | `0.6.5` (`versionCode=6005`) | `9529F3B112B5A06BDFC82EBDFFC8B1145C44F0F5289E5CC0C7F35923D759F735` |

### ✨ 改进 / Improved
- **代写（`Impersonate`）升级为完整上下文阅读 + 实时语境口吻自适应**（[generate.rs](./crates/server/src/routes/generate.rs)）：
  - 移除原先「仅读最近 10 楼 / 单楼 900 字硬截断」限制，改为按当前预设真实上下文预算（`openai_max_context`，自适应 4K～128K tokens）倒序完整载入全部可见历史楼层（自动剔除 `<thinking>` / HTML / `<summary>` 干扰标签），并同步注入已启用的剧情摘要（Summary）与作者注（Author's Note）。
  - 口吻模仿全面跟随当前这一幕的实时氛围、关系张力与玩家最近发言习惯动态切换（并随当前选中的用户人设与角色卡自动变更），同时继续严格保持「100 字以内、只写用户本人言行、纯净直出、不触发剧情审校插件」。
- **加固 Windows NSIS 构建脚本**（[build-win-exe.ps1](./scripts/build-win-exe.ps1)）：自动探测 Windows SDK `rc.exe` 路径并在编译失败时立即抛出异常。

---

## [v0.6.4] - 2026-12-26

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | 版本号 / Version | SHA-256 |
| :--- | :--- | ---: | :--- | :--- |
| **Windows (x64 标准安装向导)** | [`dist-win/Rust-SillyTavern-Setup.exe`](./dist-win/Rust-SillyTavern-Setup.exe) | 9.24 MB | `0.6.4` | `9D3CDCC900EA68CEB1ABCDEE0F1FD48A2EF11E87B63BD81F95D9DC15EE1CF1CB` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.90 MB | `0.6.4` (`versionCode=6004`) | `16CE71FCBCEA65CF2E7CF7AE9573FBD2865CCA88A92B90BD27256D42C97EC8C7` |

### ✨ 改进 / Improved
- **升级快捷字数按钮 `@D0` 为「分段篇幅配额法」并优化思考模型 Token 安全下限（零额外 API 调用）**（[generate.rs](./crates/server/src/routes/generate.rs)）：
  - 点亮快捷字数档位（含自定义档位）时，后端自动按目标字数动态拆分为 2～8 个连贯叙事小节（例如 `4000字+` 拆为 4 节 × 每节 ≥ 1000 字），明确仅统计 `<now_plot>` 纯叙事正文（排除思考链、摘要与 HTML 代码），并加入实时镜头描写约束与收尾前字数自检，大幅提升单次生成稳定达标率且不增加 API 费用。
  - 优化思考模型 `max_tokens` 安全下限计算：开启思考过程时额外预留 `4000` tokens 思考空间（`4000字+` 抬升至 `12800` tokens，最高上限 `24576`），且绝不会压低用户已设置的更高 `Max Tokens`（如 `80000`）。

---

## [v0.6.3] - 2026-12-26

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | 版本号 / Version | SHA-256 |
| :--- | :--- | ---: | :--- | :--- |
| **Windows (x64 标准安装向导)** | [`dist-win/Rust-SillyTavern-Setup.exe`](./dist-win/Rust-SillyTavern-Setup.exe) | 9.22 MB | `0.6.3` | `0CEF89A14350FDBCC9ECE8432C75AE7D42D76463FD7C62F8C5D4EFCCA51D3DF1` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.91 MB | `0.6.3` (`versionCode=6003`) | `D3A4BAF6AD0A1971F9324C3A2E74E8A849E25C3DE3132BC955FE4C6F3F1EF597` |

### ✨ 改进 / Improved
- **移动端快捷字数栏升级为默认折叠抽屉标签（紧贴「朗读」按钮正上方）**（[ChatStage.tsx](./frontend/src/components/ChatStage.tsx)）：
  - 在手机端「朗读」按钮正上方新增小巧精致的折叠拉耳标签（默认收起，不占底部栏额外高度），未展开时底部仅保留清爽的一行 `朗读 / 重新生成 / 继续 / 代写` 按钮。
  - 点击小标签即可展开铺满整行的 `1000字+ / 2000字+ / 4000字+` 分段选择栏与独立 `⚙` 自定义按钮（且不顶动下方操作栏与输入框位置）；再次点击即可收起，若已选中字数档位，收起后小标签仍会以主题色高亮显示当前字数（如 `2000字+`）方便一眼确认。
  - Windows 桌面端保持原有单行常驻排版不变。

---

## [v0.6.2] - 2026-12-26

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | 版本号 / Version | SHA-256 |
| :--- | :--- | ---: | :--- | :--- |
| **Windows (x64 标准安装向导)** | [`dist-win/Rust-SillyTavern-Setup.exe`](./dist-win/Rust-SillyTavern-Setup.exe) | 9.23 MB | `0.6.2` | `0B047A35534221543048BCD030DFC9A21E9F38E2C339DA0A5CC9B74436BAC042` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.91 MB | `0.6.2` (`versionCode=6002`) | `11E3FAFB870C743DF93B3E4A4D3FE38274D28E8AF2587D10FF04CDDAA25F8DE1` |

### ✨ 改进 / Improved
- **Windows 全面切换为标准 NSIS 图形安装向导（`Rust-SillyTavern-Setup.exe`）**（[tauri.conf.json](./src-tauri/tauri.conf.json)、[build-win-exe.ps1](./scripts/build-win-exe.ps1)、[app_update.rs](./crates/server/src/routes/app_update.rs)）：
  - 支持中英文安装向导、自定义安装路径、自动创建桌面快捷方式与开始菜单入口，并提供系统级卸载程序；启用 LZMA 高压缩，安装包体积由 `34.46 MB` 缩减至 **`9.23 MB`**。
  - 同步升级应用内自动更新模块：优先从 GitHub Releases 直链下载 `Rust-SillyTavern-Setup.exe`，完成 SHA-256 校验后自动退出当前进程并拉起标准安装向导平滑升级（所有本地数据安全保存在用户 `AppData` 目录，升级零丢失）。

### 🐛 修复 / Fixed
- **彻底修复手机端底部功能栏与快捷字数选择栏的挤压、裁切与难点击问题**（[theme.css](./frontend/src/styles/theme.css)、[ChatStage.tsx](./frontend/src/components/ChatStage.tsx)）：
  - 根因修复：移除了移动端样式对 `#qr--bar` 的 `max-height: 36px !important` 强裁切与 `align-items: center` 居中挤压，避免上下边框被截断、按钮缩成极细小条。
  - 移动端重构为两行宽敞对齐布局：第一行 `朗读 / 重新生成 / 继续 / 代写` 铺满整行 4 等宽圆角大按钮（高 `34px`）；第二行 `1000字+ / 2000字+ / 4000字+` 铺满整行均分胶囊栏 + 右侧独立 `36×36px` 自定义齿轮按钮，单手拇指轻松点击不易误触。
  - 将快捷字数自定义弹窗移至 `#send_form` 顶层容器，避免被任何主题样式的 `overflow` 属性裁切，并修复手机端齿轮按钮点击外部关闭逻辑。

---

## [v0.6.1] - 2026-12-26

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | 版本号 / Version | SHA-256 |
| :--- | :--- | ---: | :--- | :--- |
| **Windows (x64 便携版)** | [`dist-win/Rust-SillyTavern.exe`](./dist-win/Rust-SillyTavern.exe) | 34.46 MB | `0.6.1` | `C3D7340AA9DD42EDB1CA544C3F15A6922FBF12D3F6B8D942B3727340953AA952` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.90 MB | `0.6.1` (`versionCode=6001`) | `596002DC334F90D2F78C55DB6EE36B74E512474032A8056D7C390AFA437BF097` |

### ✨ 新增 / Added
- **聊天框快捷字数选择胶囊栏（支持自定义三档 + 严格优先于预设字数模块）**（[ChatStage.tsx](./frontend/src/components/ChatStage.tsx)、[appStore.ts](./frontend/src/stores/appStore.ts)、[generate.rs](./crates/server/src/routes/generate.rs)）：
  - 在底部聊天工具栏新增三档快捷字数选择按钮，默认 **`1000字+`** / **`2000字+`** / **`4000字+`**；点击高亮生效，再点一次已选按钮即可取消恢复预设默认；点击右侧齿轮可自由自定义三个档位的字数并本地持久化。
  - **三层高优先级覆写逻辑（不篡改原预设文件）**：选中快捷字数后，后端本次组装 Prompt 时优先在内存中覆写预设字数模块（兼容 `{{setvar::zishuyaoqiu::...}}` 等变量型与独立字数条目），并在 `@D0` 注入最高优先级字数覆写指令兜底，同时自动抬升 `max_tokens` 安全下限防止高字数截断；代写模式强制忽略该字数按钮。
  - **响应式排版优化**：Windows 桌面端单行竖线分区零增高；Android 手机端自动分为极紧凑两行，拇指一键盲点无需横向查找。

### 🐛 修复 / Fixed
- **重写代写（`Impersonate`）为专属轻量用户口吻通道并彻底隔绝剧情审校误触发**（[generate.rs](./crates/server/src/routes/generate.rs)、[appStore.ts](./frontend/src/stores/appStore.ts)）：
  - 彻底绕开叙事预设的 3000 字/排版标签规则，自动抽取玩家最近 6 条真实发言习惯作为模仿样本，站在 `{{user}}` 视角输出 100 字以内的纯净可发送文案，并自动清理意外带出的叙事标签与角色前缀。
  - 代写结束仅广播 `IMPERSONATE_READY`、不再广播聊天楼层 `GENERATION_ENDED`，彻底避免触发 `st-continuity-guard` 等审校插件。
- **修复续写（`Continue`）楼层逻辑：在上一楼下方新增独立下一楼层并自动接受插件检查**（[generate.rs](./crates/server/src/routes/generate.rs)、[appStore.ts](./frontend/src/stores/appStore.ts)）：
  - 当末尾为 `#102` 时点击「继续」，直接在下方新增 `#103` 流式续写（完整保留 `#102` 原文不动），写完自动跳至 `#103` 开头并照常触发 `st-continuity-guard` 对 `#103` 的全自动审校与修正。

---

## [v0.6.0] - 2026-12-26

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | 版本号 / Version | SHA-256 |
| :--- | :--- | ---: | :--- | :--- |
| **Windows (x64 便携版)** | [`dist-win/Rust-SillyTavern.exe`](./dist-win/Rust-SillyTavern.exe) | 34.38 MB | `0.6.0` | `3044A25C813D750AF4C891580E42B87595EADC6E98223EBA7CB660F7DA1B6567` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.84 MB | `0.6.0` (`versionCode=6000`) | `B3C374D92F2B5030F8BEA5D3ECBEDA714116B8D2F7754C0D2CE6B7C964641325` |

### ✨ 新增 / Added
- **🚀 应用内置「自动检查更新与一键升级」模块（支持 Windows `.exe` 与 Android `.apk`）**：
  - **后端检查与安全下载引擎**（[app_update.rs](./crates/server/src/routes/app_update.rs)、[routes/mod.rs](./crates/server/src/routes/mod.rs)）：
    - 新增 `/api/app/update/check`、`/api/app/update/status`、`/api/app/update/install`；自动经系统代理扫描 GitHub（`raw.githubusercontent.com` → `cdn.jsdelivr.net` → GitHub Tags 多源兜底），解析最新版本与 `CHANGELOG.md` 更新说明。
    - 内置零依赖纯 Rust（`#![forbid(unsafe_code)]`）流式 SHA-256 校验器，下载前自动记录实时进度并严格比对官方 SHA-256，校验不通过自动中止，保护当前版本。
    - **Windows 一键热替换重启**：自动生成静默替换脚本，等待当前进程退出后备份并替换新版 `.exe` 并自动重新启动。
    - **Android 原生安装器调起**（[MainActivity.kt](./src-tauri/gen/android/app/src/main/java/com/rustsillytavern/app/MainActivity.kt)、[AndroidManifest.xml](./src-tauri/gen/android/app/src/main/AndroidManifest.xml)）：新增 `REQUEST_INSTALL_PACKAGES` 权限与 `__RST_ANDROID_UPDATER__` 桥接，通过 `FileProvider` 直接拉起系统「更新 Rust-SillyTavern」安装界面，无缝覆盖升级并保留全部本地数据。
  - **启动自动扫描 + 美化版「用户设置 → 软件更新」面板**（[updateStore.ts](./frontend/src/stores/updateStore.ts)、[AppUpdateSection.tsx](./frontend/src/features/settings/AppUpdateSection.tsx)、[TopNavBar.tsx](./frontend/src/components/TopNavBar.tsx)、[App.tsx](./frontend/src/app/App.tsx)）：
    - 每次打开软件默认自动后台扫描 GitHub 新版本（可随时开关）；无新版本时安静显示「当前已是最新版本」，不弹出多余按钮。
    - 检测到新版本时仅在顶栏「用户设置」齿轮图标右上角显示柔和呼吸微红点与轻量可关闭提示，不打断聊天；点进「用户设置 → 软件版本与自动更新」可查看更新日志、**手动刷新检查更新**、点击 **「⬇️ 立即更新」**（带实时进度条与 MB 读数）或选择 **「暂不更新」** 放着不管。
    - 全套卡片采用 `--SmartTheme*` / `--rst-*` 主题设计 Token，完美适配「月亮浅眠」等浅色暖调主题与暗色玻璃主题；同步接入 `Ctrl+K` 全局设置搜索。

---

## [v0.5.9] - 2026-12-26

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | 版本号 / Version | SHA-256 |
| :--- | :--- | ---: | :--- | :--- |
| **Windows (x64 便携版)** | [`dist-win/Rust-SillyTavern.exe`](./dist-win/Rust-SillyTavern.exe) | 34.11 MB | `0.5.9` | `1D828620E07120E49FFD104207B1230F4D43964D487C3093A5D40CDA4FE3545A` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.70 MB | `0.5.9` (`versionCode=5009`) | `F2E971DC617FD09695790A30250CADA1C042E08A8CE9F778C2FFF6E510169F41` |

### 🐛 修复 / Fixed
- **修复预设面板「+ 新增条目」点击后看不到输入区域的交互 Bug**（[AiConfigPanel.tsx](./frontend/src/features/presets/AiConfigPanel.tsx)）
  - 原先新增条目被静默追加至百余条 Prompt Manager 滚动列表最底部，导致点击后画面除出现「保存修改」外无任何可见变化。
  - 现改为点击「+ 新增条目」后直接在按钮正下方弹出高亮的「✨ 新建提示词条目」内联编辑表单并自动聚焦条目名称，可直接配置名称、角色、注入位置/深度 `@D`/权重、插入列表顶部或末尾及正文内容，并提供「✓ 确认添加并保存」「仅加入列表」「取消」按钮，彻底杜绝空白条目堆积与漏保存。
- **修复生成启动阶段 `GENERATION_STARTED` 事件晚于插件提示词快照的时序 Bug**（[appStore.ts](./frontend/src/stores/appStore.ts)）
  - 调整为先 `await stEventSource.emit(ST_EVENT_TYPES.GENERATION_STARTED, mode)` 再读取 `getActiveExtensionPrompts()`，与原版 SillyTavern 生命周期完全对齐，确保监听 `GENERATION_STARTED` 动态调整提示词槽位的第三方插件（如 `st-continuity-guard`、`st-purge` 等）在本轮生成即刻生效。

### 🔧 工程与仓库整理 / Chore
- `.gitignore` 新增忽略同目录独立扩展子仓库 `/continuity-guard/`。

---

## [v0.5.8] - 2026-12-23

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | 版本号 / Version | SHA-256 |
| :--- | :--- | ---: | :--- | :--- |
| **Windows (x64 便携版)** | [`dist-win/Rust-SillyTavern.exe`](./dist-win/Rust-SillyTavern.exe) | 34.10 MB | `0.5.8` | `C06EA1A7133594E5A33682D1E039509EAEAC304D6DC53833DBA885174AB08936` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.69 MB | `0.5.8` (`versionCode=5008`) | `B9A7B3D867FCE47E5073F1D98771944E76A2B85557F0EE5F46DA0DE316494EBA` |

### ✨ 新增与改进 / Added & Improved
- **AI 生成完毕自动定位至新内容开头**（[ChatStage.tsx](./frontend/src/components/ChatStage.tsx)、[appStore.ts](./frontend/src/stores/appStore.ts)、[DrawerPanel.tsx](./frontend/src/components/DrawerPanel.tsx)）
  - 流式输出期间照常自动跟随到底部；普通发送、空发送或重新生成完成后，自动跳回最新 AI 回复楼层的顶部开头（紧贴在用户消息正下方），并带多帧高度稳定以适配状态栏/插件 iframe 展开。
  - 「继续 (Continue)」续写完成后，自动跳至本次新续写段落的开头（顶部保留少量前文语境衔接），方便无缝接着阅读。
  - 用户手动滚轮、触摸滑动或拖动滑块栏时立即让权取消自动定位；在「用户设置」中新增可持久化的开关「AI 生成完毕后自动跳到新回复开头」（默认开启）。

### 🐛 修复 / Fixed
- **彻底修复向上翻阅聊天记录时每逢用户消息楼层轻微跳动的问题**（[ChatStage.tsx](./frontend/src/components/ChatStage.tsx)、[theme.css](./frontend/src/styles/theme.css)）
  - 虚拟列表新增基于角色/字数/富文本特征的动态初始高度估算与稳定 `getItemKey`（按数据库消息 ID 绑定缓存高度），消除未测量短用户消息（~95px）与原 220px 固定预估值之间的落差。
  - 覆写 `@tanstack/virtual-core` 的 `shouldAdjustScrollPositionOnItemSizeChange`，使视口上方旧楼层（如插件 iframe / 状态栏 / 图片）在向上滚动期间异步撑开高度时也能稳定补偿 `scrollTop`。
  - 在 `#chat` 启用 `overflow-anchor: none`，消除 Chromium / WebView2 原生滚动锚定与虚拟列表的二次冲突跳动。

---

## [v0.5.7] - 2026-12-23

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | 版本号 / Version | SHA-256 |
| :--- | :--- | ---: | :--- | :--- |
| **Windows (x64 便携版)** | [`dist-win/Rust-SillyTavern.exe`](./dist-win/Rust-SillyTavern.exe) | 34.09 MB | `0.5.7` | `97E560583440B8EC30C1DBD5D121722454FDD79E186C9EA11697D7FCAAA38E51` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.68 MB | `0.5.7` (`versionCode=5007`) | `8E45680C2EC6568ECEA8CBE33B49B7A22D004907CD6C6EEE9353EE44136E1AA4` |

### 🐛 修复 / Fixed
- **对齐原版酒馆「空输入框点发送」行为**（[ChatStage.tsx](./frontend/src/components/ChatStage.tsx)）
  - 进入聊天后，即使底部输入框为空（例如刚删掉最新一条 AI 回复、当前末尾为用户消息，或想让 AI 直接续接下一轮回复），点击发送按钮（`✈️`）或按回车不再无反应，而是与原版 SillyTavern `sendTextareaMessage()` 一致，直接触发生成一条新的 AI 回复楼层（不插入空白用户楼层）。
- **修复 Android `.apk` 首页「最近聊天」列表右侧删除按钮不可见的问题**（[theme.css](./frontend/src/styles/theme.css)、[ChatStage.tsx](./frontend/src/components/ChatStage.tsx)）
  - 通过 `@media (hover: none), (pointer: coarse)` 与 `html.rst-android` 仅在移动端触屏设备上常显删除按钮、垂直居中避开主题装饰图标并增加删除确认弹窗防误触；Windows `.exe` 桌面端完全保留原有的鼠标悬停显现效果。

---

## [v0.5.6] - 2026-12-23

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | 版本号 / Version | SHA-256 |
| :--- | :--- | ---: | :--- | :--- |
| **Windows (x64 便携版)** | [`dist-win/Rust-SillyTavern.exe`](./dist-win/Rust-SillyTavern.exe) | 34.09 MB | `0.5.6` | `D6B18D6CBC911A516EC70F5995DBC98F0EC28EB4ABB19A7F4E6FE7196870CDC8` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.68 MB | `0.5.6` (`versionCode=5006`) | `6031FEB62D1E49A9022E684C81F2405EF9213C6875BFA65C27330F134F71C2DA` |

> 升级说明：自 `v0.5.6` 起，Android `.apk`（`versionName` / 单调递增 `versionCode`）与 Windows `.exe` 版本号正式与 Git Release Tag 全面同步，从旧版 `0.1.0 (1000)` 覆盖安装至 `0.5.6 (5006)` 将被系统识别为正式版本升级并完整保留本地数据。

### 🐛 修复 / Fixed
- **彻底修复重新生成与继续生成时的楼层错位及开场白污染 Bug**
  - 后端 [generate.rs](./crates/server/src/routes/generate.rs) 废弃反向盲搜 `last_assistant` 的逻辑，改为严格锚定物理末尾楼层 `chat.messages.last()` 的 `ResolvedGenerationAction` 状态机：
    - 删除最新 AI 回复（此时末尾为用户楼层 `#1`）后再点「重新生成」或「继续」，自动在末尾**新增 AI 回复楼层 `#2`**（不注入误导性 `continue_nudge_prompt`，且完整保留 `#0` 开场白上下文），彻底杜绝新回复被塞进 `#0` 开场白的问题。
    - 对仅包含 `#0` 开场白的新对话实施前后端双重保护：禁止覆盖开场白并给出明确提示；多备选开场白仅允许使用 `< / >` 循环切换。
- **修复每个 Swipe 之间思考过程（Reasoning）串页覆盖的 Bug**
  - 存储层 [repo.rs](./crates/storage/src/repo.rs) 复用消息 `extra_json` 按原版 SillyTavern `swipe_info[i].extra.reasoning` 规范为每条 Swipe 独立持久化思考过程；新增 Swipe 不再继承或覆写旧页思考过程，点击 `< / >` 切页时自动精准还原对应页的思考内容，并无损兼容 `.jsonl` 导出。
- **修复中途点「停止生成 (Abort)」时前后端状态不同步与半截内容假消失**
  - [appStore.ts](./frontend/src/stores/appStore.ts) 改为先通知后端优雅中止并等待带持久化结果的 `done` 事件（附 2 秒安全兜底重同步），确保中断后的半截回复或空重抽状态与 SQLite 100% 一致。

### ✨ 新增与改进 / Added & Improved
- **对齐原版 SillyTavern 的原地流式交互（重新生成 / 继续 / 代写 / 右滑 Swipe）**
  - **原地重新生成**：点击「重新生成」或末尾 AI 楼层右上角 `>` 后，直接在原楼层原地切换为 `< N+1/N+1 >` 流式占位并隐藏旧文，思考过程与正文实时流式渲染在原楼层内，不再在下方冒出多余楼层；生成完成后单次提交并触发插件渲染事件，点击 `<` 可随时翻回旧文。
  - **原地继续**：在末尾 AI 楼层正文下方原地流式拼接续写，并保留/追加原楼层思考过程，不再另起气泡或清空原思考内容。
  - **代写 (`Impersonate`) 直出输入框**：流式文本实时直接输入底部 `#send_textarea`，不再在聊天流中冒充 AI 角色冒泡，中途停止亦保留已生成的半截草稿。
  - **即时 Swipe / 编辑 / 隐藏更新**：末尾 AI 楼层常驻 `< 1/1 >` 支持直接点 `>` 新开候选回复；切页/编辑/隐藏改为本地即时替换楼层，消除整表重载闪烁。
- **全端版本号自动同步与校验体系**
  - 新增统一版本管理脚本 [scripts/bump-version.ps1](./scripts/bump-version.ps1)，一键同步 `Cargo.toml`、`src-tauri/tauri.conf.json`、`frontend/package.json` 与 Android `tauri.properties`（`versionName` + 递增 `versionCode`）。
  - 接入 [scripts/build-win-exe.ps1](./scripts/build-win-exe.ps1) 与 [scripts/build-android-apk.ps1](./scripts/build-android-apk.ps1)，并在 Android 打包结束后自动调用 `aapt2 dump badging` 校验最终 APK 内嵌版本号。

---

## [v0.5.5] - 2026-12-22

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | SHA-256 |
| :--- | :--- | ---: | :--- |
| **Windows (x64 便携版)** | [`dist-win/Rust-SillyTavern.exe`](./dist-win/Rust-SillyTavern.exe) | 34.09 MB | `CB6161DE866CD1296E115A5987FE4B5FA000168EA6D6354758AA88A809277A4A` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.66 MB | `3E2E5BEEF1C0E4FFD1459351F89EF7F2946F1343CF1299863E78743EB3B7684D` |

### ✨ 新增与改进 / Added & Improved
- **全协议 AI 生图模块升级（经本地 MOSS ComfyUI + 模拟远程 OpenAI API 双模式实测通过）**
  - **ComfyUI 自定义工作流引擎**：支持导入任意 ComfyUI API 格式 JSON（兼容 MOSS `UNETLoader + CLIPLoader(moss_image) + EmptyFlux2LatentImage`、Flux、SDXL、SD3.5、SD1.5）；同时支持 SillyTavern `%prompt%` / `%negative_prompt%` / `%width%` / `%height%` / `%steps%` / `%cfg%` / `%seed%` 占位符与原始导出工作流自动识别节点、动态遍历任意 `SaveImage` 输出节点与可配置长超时（默认 300s）。
  - **多生图后端与密钥隔离**：支持 ComfyUI、OpenAI 兼容 `/v1/images/generations`（含独立 `image_api_key` 密钥隔离与 Bearer 鉴权）、Automatic1111/Forge WebUI、Google Gemini 原生出图与 Pollinations；新增 `/api/image/test` 一键连通测试与 `/api/sd/comfy/*` 原版酒馆扩展兼容代理路由。
  - **前端生图工作台与聊天内嵌插图**：配置持久化至 SQLite；新增「AI 从当前剧情提炼画图提示词」、`/sd` 与 `/imagine` 斜杠命令、聊天选项菜单「AI 场景插图 (/sd)」、以及图库一键「发送至当前聊天 / 设为聊天背景 / 查看原图」。

---

## [v0.5.4] - 2026-12-22

### 📦 预编译纯净版安装包 / Prebuilt Clean Releases

| 平台 / Platform | 文件路径 / File | 大小 / Size | SHA-256 |
| :--- | :--- | ---: | :--- |
| **Windows (x64 便携版)** | [`dist-win/Rust-SillyTavern.exe`](./dist-win/Rust-SillyTavern.exe) | 33.93 MB | `397B4F5027F1647590ABD9057F60C85D0E2E4317230E4032D9D7480D13D5A361` |
| **Android (ARM64 纯净版)** | [`dist-android/Rust-SillyTavern-arm64.apk`](./dist-android/Rust-SillyTavern-arm64.apk) | 33.56 MB | `7E72153CB7EF46888E5EE1FD5AD50CA1353BA0BE9CD20527D22039D1CE83454F` |

> 说明：Windows 版下载后直接双击即可运行（首次运行数据自动保存在 `%APPDATA%\com.rustsillytavern.app`）；Android 纯净版支持覆盖安装升级且保留本地数据。

### ✨ 新增与改进 / Added & Improved
- **世界书引擎深度对齐原版 SillyTavern**（`4accef6`）
  - 忽略第三方/Chub 导出 JSON 中残留的极小 `token_budget` 字段（如 `500`），改为与原版酒馆一致的 `max_context × 25%` 动态预算计算，彻底解决大条目（>500 tokens）被静默截断的问题。
  - 修复中英混排句子中英文关键词因 Unicode `\b` 边界失效的问题（改为兼容 JS 语义的 ASCII 词边界，使「遇到Rossi」「找一下Jean」均可准确触发且不误伤子串）。
  - 对齐原版 `order` 预算抢占优先级（高 `order` 优先）与提示词插入顺序（低 `order` 在前、高 `order` 更靠近最新对话）。
  - 修复未填写 Author's Note 时 `position = 2/3`（作者注释前/后）世界书条目被跳过的问题。
  - `Prompt Inspector` 审计弹窗新增世界书 Token 预算用量、触发条数与超预算跳过统计。
- **世界书编辑器完善**（`84d319b`, `2f69ec8`）
  - 修复大世界书（>60 条目）点击「+ 新增条目」被排序隐藏在分页外的问题：新增条目立即置顶高亮并自动聚焦标题，新增未保存提示（`保存 *`）与返回确认。
  - 修复关键词输入框输入中/英文逗号被吞掉导致无法录入多关键词的问题。
  - 解除 60 条硬上限，增加「加载更多 / 全部显示」、按 `Order / UID 倒序` 排序、常驻/关键词筛选，以及折叠式高级触发设置（`Order`、触发概率、`@D Role`、次级关键词与逻辑、忽略预算、递归开关）。
- **Android 全屏幕比例、异形屏与移动端体验优化**（`06aec2e`, `6336539`）
  - 补齐 `AndroidManifest.xml` 全尺寸/任意 DPI 声明、`resizeableActivity="true"`、`android.max_aspect=3.5` 与刘海/挖孔屏（`windowLayoutInDisplayCutoutMode`）配置，适配 18:9 / 19.5:9 / 20:9 / 21:9、折叠屏、平板与自由窗口。
  - 在 `MainActivity.kt` 接入原生 `WindowInsetsCompat`（系统栏 + 挖孔区 + 软键盘 IME），并新增 `__RST_ANDROID_UI__` 桥接，使状态栏/导航栏底色与图标深浅随当前主题（浅色/深色）自动同步。
  - 顶栏 `#top-settings-holder` 改为平滑横向滑动并支持动态 `<` / `>` 提示箭头，完整容纳第三方插件图标且不裁剪弹窗。
  - 精简手机端底部输入区并覆盖桌面主题的厚重外边距与固定 `80px` `#qr--bar` 高度，首页无活跃对话时自动隐藏禁用快捷栏；优化首页角色卡窄屏排版并移除重复的「新建聊天」按钮。
- **角色卡完整编辑器与多级世界书/人设联动**（`5b64d5b`）
  - 新增完整角色卡详情编辑器（基础设定、多开场白、系统提示词覆盖 `{{original}}`、深度提示词 `depth_prompt`、标签、副本复制与头像更换）。
  - 支持全局 → 角色主世界书 → 角色附加世界书 → 当前聊天专属世界书 → 人设世界书 → 角色卡内嵌世界书（支持一键提取与「跳过内嵌副本」开关）多级去重联动。
- **用户人设导入导出 & 预设提示词管理器在线查看/编辑**（`5884d3b`）
  - 支持导入/导出原版 SillyTavern `personas_*.json`、单条 JSON、角色卡及 TXT/MD 人设，完整支持 5 种官方注入位置（`0 / 2 / 3 / 4 / 9`）。
  - 预设「提示词管理器」支持点击任意条目展开查看与编辑完整正文、角色、注入位置、深度、顺序，并支持搜索、复制、新增与删除自定义条目。
- **底部菜单与插件热更新体验**（`e3516d2`, `512f0ac`）
  - 底部选项菜单与扩展快捷菜单改为互斥展开，支持点击空白处、按 `Esc`、点击 iframe 或点击菜单项自动关闭。
  - 扩展静态资源响应禁用 HTTP 缓存（`Cache-Control: no-store`），插件更新后顶部提供一键「立即刷新界面」横幅。

---

## [v0.5.0] - 2026-12-21（M5 跨端与第三方生态兼容里程碑）

- **Android 原生 APK 打包与后台保活**（`9866fe5`, `d1c4326`）：完成 Tauri v2 Android `aarch64` 构建、Kotlin `KeepAliveService` 前台服务 + `WakeLock` 保活、PC ↔ Android 局域网 Wi-Fi PIN 互传同步（强制排除密钥）。
- **零修改运行第三方 ST 插件**（`c358ecd` ~ `573ca11`, `1eb7077`）：
  - 实现 ST-Compat 运行时垫片、ES Module 相对路径透明重写、免 Git 多镜像 ZIP 安装与自动更新检测（支持 Windows 系统代理探测）。
  - 对齐 `#chat > .mes` 直接子节点契约、官方 `Showdown + DOMPurify` 渲染与 `@scope(.mes_text)` 隔离、流式/思考块控制与 `setExtensionPrompt` 位置支持，实测零报错运行 `JS-Slash-Runner`（酒馆助手）、`st-memory-enhancement`（增强记忆表格）与 `st-purge`。
- **聊天阅读与交互体验**（`98659a7`, `a6e1f66`）：新增防主题遮挡的右侧自定义滑块栏、直达底部按钮、进对话定位至最新消息顶部，以及全入口「新建聊天」快捷创建器。

---

## [v0.1.0 ~ v0.4.0] - 2026-12-20（M0–M4 核心重构里程碑）

- **M0–M1 核心底座**：建立 6 个零 `unsafe` Rust Crate（`rst-core / assets / storage / prompt / llm / server`）+ React 19 前端骨架；完成 SQLite WAL + FTS5 持久化、资产无损编解码（PNG/CharX/JSONL/WorldInfo/Preset）、Prompt 组装 Golden Test 与多模型流式网关。
- **M2 玩法增强**：双通道正则引擎（`regex` + `fancy-regex`）、SmartTheme JSON 主题与 Custom CSS、快捷回复与 STscript 斜杠命令、分支树管理、连接配置与变量系统。
- **M3 生态拓展**：群聊（手动/自然点名/轮询）、多模态图片与文档附件、长对话总结、扩展中心框架、本地向量 RAG 与自动备份恢复。
- **M4 完整度收口**：高级采样参数（`top_k/min_p/repetition_penalty/seed/logit_bias/logprobs/tools`）、立绘表情映射、TTS/STT 语音、`Ctrl+K` 全局设置搜索、离线分词器检查器与 Data Maid 数据体检。
