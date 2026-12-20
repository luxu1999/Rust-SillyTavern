export type Locale = 'zh-CN' | 'en';

export type DrawerId =
  | 'ai-config'
  | 'api-connections'
  | 'formatting'
  | 'world-info'
  | 'user-settings'
  | 'backgrounds'
  | 'extensions'
  | 'personas'
  | 'characters';

interface Dictionary {
  appName: string;
  stageTag: string;
  drawers: Record<DrawerId, { title: string; subtitle: string }>;
  pinLeft: string;
  pinRight: string;
  unpin: string;
  close: string;
  healthConnected: string;
  healthConnecting: string;
  healthDisconnected: string;
  healthRefresh: string;
  composerPlaceholder: string;
  send: string;
  stop: string;
  optionsMenu: string;
  extensionsMenu: string;
  attach: string;
  reasoningTitle: string;
  classicExtensionsZone: string;
  classicExtensionsHint: string;
  welcomeBadge: string;
  welcomeTitle: string;
  welcomeDesc: string;
  milestoneNext: string;
  storageLabel: string;
  dataRootLabel: string;
  chatWidthLabel: string;
  languageLabel: string;
  quickReplies: string[];
  sampleUserMsg: string;
  sampleAssistantReasoning: string;
  sampleAssistantMsg: string;
}

export const MESSAGES: Record<Locale, Dictionary> = {
  'zh-CN': {
    appName: 'Rust-SillyTavern',
    stageTag: 'M0 基座验证版',
    drawers: {
      'ai-config': {
        title: 'AI 响应配置',
        subtitle: '预设、采样参数与 Prompt Manager（M1 接入）',
      },
      'api-connections': {
        title: 'API 连接',
        subtitle: 'OpenAI 兼容 / Claude / Gemini 与 Connection Profiles（M1 接入）',
      },
      formatting: {
        title: '高级格式化',
        subtitle: 'Instruct Mode、Context 模板、Reasoning 思考块与 Tokenizer（M1/M2）',
      },
      'world-info': {
        title: '世界书 (World Info)',
        subtitle: '全局/角色/聊天绑定世界书与递归触发引擎（M1/M2）',
      },
      'user-settings': {
        title: '用户设置',
        subtitle: '主题配色、对话宽度、语言、Custom CSS 与备份',
      },
      backgrounds: {
        title: '背景管理',
        subtitle: '背景图分组、上传与角色绑定（M2 接入）',
      },
      extensions: {
        title: '扩展中心',
        subtitle: '内置扩展（正则/快捷回复/总结/RAG）与老 JS 扩展兼容挂载区',
      },
      personas: {
        title: '用户人设',
        subtitle: '多人设切换、角色锁定与人设世界书绑定（M1 接入）',
      },
      characters: {
        title: '角色与群聊管理',
        subtitle: '角色卡库（PNG v2/v3 / CharX / JSON）、标签筛选与导入导出（M1 接入）',
      },
    },
    pinLeft: '固定到左侧',
    pinRight: '固定到右侧',
    unpin: '取消固定',
    close: '关闭',
    healthConnected: 'Rust 核心服务已连接',
    healthConnecting: '正在连接 Rust 核心服务…',
    healthDisconnected: '未连接到 Rust 核心服务',
    healthRefresh: '重新检测',
    composerPlaceholder: '输入消息或 /斜杠命令（M0 布局预览，M1 接入真实 LLM 流式对话）…',
    send: '发送',
    stop: '停止',
    optionsMenu: '聊天选项菜单',
    extensionsMenu: '扩展魔棒菜单',
    attach: '添加附件',
    reasoningTitle: '思考过程（Reasoning · 可折叠预览）',
    classicExtensionsZone: '经典扩展兼容挂载区（ST-Compat）',
    classicExtensionsHint:
      '此处保留 #extensions_settings 与 #extensions_settings2 稳定 DOM 锚点，供 M3 老 JS 扩展自动挂载设置面板，不影响现代主界面布局。',
    welcomeBadge: 'M0 骨架已就绪 · Tauri 2 + Axum + SQLite',
    welcomeTitle: '欢迎回到熟悉的酒馆布局',
    welcomeDesc:
      '顶部 9 图标抽屉顺序与原版 SillyTavern 保持 1:1 一致，底层已替换为 Rust 进程内服务与 SQLite (WAL + FTS5)，并预留完整 ST-Compat DOM 锚点。',
    milestoneNext: '下一步进入 M1：导入你的真实角色卡 / 世界书 / 预设 / 聊天记录，打通流式对话。',
    storageLabel: 'SQLite 存储引擎',
    dataRootLabel: '数据根目录',
    chatWidthLabel: '对话舞台宽度',
    languageLabel: '界面语言',
    quickReplies: ['继续生成', '检查 Prompt', '测试状态栏', '新建分支'],
    sampleUserMsg: '打开酒馆大门，确认新引擎运转正常。',
    sampleAssistantReasoning:
      '检测 Loopback 会话 Token、SQLite WAL + FTS5 状态与 ST-Compat DOM 锚点……全部就绪。',
    sampleAssistantMsg:
      '炉火已经点亮。当前是 **M0 架构验证界面**：顶部 9 个抽屉按钮支持展开与桌面端左右 Pin 固定，聊天区域、思考块折叠、Swipe 切换与底部快捷回复栏均已按原版酒馆心智模型就位。',
  },
  en: {
    appName: 'Rust-SillyTavern',
    stageTag: 'M0 Foundation',
    drawers: {
      'ai-config': {
        title: 'AI Response Configuration',
        subtitle: 'Presets, samplers & Prompt Manager (M1)',
      },
      'api-connections': {
        title: 'API Connections',
        subtitle: 'OpenAI-Compatible / Claude / Gemini & Connection Profiles (M1)',
      },
      formatting: {
        title: 'AI Response Formatting',
        subtitle: 'Instruct Mode, Context Template, Reasoning & Tokenizer (M1/M2)',
      },
      'world-info': {
        title: 'World Info',
        subtitle: 'Global / Character / Chat lorebooks & recursive triggers (M1/M2)',
      },
      'user-settings': {
        title: 'User Settings',
        subtitle: 'Theme palette, chat width, language, Custom CSS & backups',
      },
      backgrounds: {
        title: 'Backgrounds',
        subtitle: 'Background gallery, folders & per-character bindings (M2)',
      },
      extensions: {
        title: 'Extensions',
        subtitle: 'Built-in extensions & legacy ST-Compat mount zone',
      },
      personas: {
        title: 'Persona Management',
        subtitle: 'User personas, character locks & persona lorebooks (M1)',
      },
      characters: {
        title: 'Character Management',
        subtitle: 'Character library (PNG v2/v3 / CharX / JSON), tags & groups (M1)',
      },
    },
    pinLeft: 'Pin left',
    pinRight: 'Pin right',
    unpin: 'Unpin',
    close: 'Close',
    healthConnected: 'Rust core connected',
    healthConnecting: 'Connecting to Rust core…',
    healthDisconnected: 'Rust core disconnected',
    healthRefresh: 'Retry',
    composerPlaceholder: 'Type a message or /slash command (M0 shell preview, LLM lands in M1)…',
    send: 'Send',
    stop: 'Stop',
    optionsMenu: 'Chat options',
    extensionsMenu: 'Extensions wand menu',
    attach: 'Attach file',
    reasoningTitle: 'Reasoning (collapsible preview)',
    classicExtensionsZone: 'Classic Extension Mount Zone (ST-Compat)',
    classicExtensionsHint:
      'Preserves #extensions_settings and #extensions_settings2 stable DOM anchors for legacy JS extensions in M3 without polluting the modern UI.',
    welcomeBadge: 'M0 Shell Ready · Tauri 2 + Axum + SQLite',
    welcomeTitle: 'Familiar Tavern Layout, Modern Rust Core',
    welcomeDesc:
      'The 9 top-bar drawers match SillyTavern 1:1 for effortless migration, backed by an embedded Rust Axum loopback service, SQLite (WAL + FTS5), and stable ST-Compat DOM anchors.',
    milestoneNext: 'Next up in M1: lossless card/worldbook/preset/JSONL import & streaming chat.',
    storageLabel: 'SQLite Engine',
    dataRootLabel: 'Data Root',
    chatWidthLabel: 'Chat Stage Width',
    languageLabel: 'Interface Language',
    quickReplies: ['Continue', 'Inspect Prompt', 'Test Status Bar', 'New Branch'],
    sampleUserMsg: 'Push open the tavern door and verify the new engine.',
    sampleAssistantReasoning:
      'Checking loopback session token, SQLite WAL + FTS5 status, and ST-Compat DOM anchors... all nominal.',
    sampleAssistantMsg:
      'The hearth is lit. You are looking at the **M0 Foundation Shell**: all 9 SillyTavern top-bar drawers, left/right desktop pinning, collapsible reasoning blocks, swipe controls, and the quick-reply bar are wired and ready for M1.',
  },
};
