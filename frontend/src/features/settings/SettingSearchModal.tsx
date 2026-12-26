import { useMemo, useState } from 'react';
import { Search, X, ArrowRight } from 'lucide-react';
import type { DrawerId } from '@/i18n/messages';
import { useM4Store } from '@/stores/m4Store';
import { useUiStore } from '@/stores/uiStore';

interface SettingEntry {
  titleZh: string;
  titleEn: string;
  keywords: string;
  drawer: DrawerId;
}

const SETTINGS_INDEX: readonly SettingEntry[] = [
  { titleZh: '导入 / 切换预设 & Prompt Manager', titleEn: 'Presets & Prompt Manager', keywords: 'preset prompt order temperature max tokens 预设 提示词 温度 排序', drawer: 'ai-config' },
  { titleZh: '高阶采样 / Logit Bias / CFG / Logprobs / Tool Calling', titleEn: 'Advanced Samplers, Logprobs, Tools', keywords: 'top_k min_p seed cfg logit bias logprobs tool calling function 采样 种子 工具', drawer: 'ai-config' },
  { titleZh: '作者注释 (Author Note)', titleEn: "Author's Note", keywords: 'author note depth 作者注释 深度', drawer: 'ai-config' },
  { titleZh: 'API 连接 / 密钥 / Connection Profiles / NovelAI / AI Horde', titleEn: 'API Connections & Profiles', keywords: 'api key openai claude gemini deepseek ollama novelai horde 火山 minimax 密钥 连接', drawer: 'api-connections' },
  { titleZh: 'Tokenizer 分词引擎设置', titleEn: 'Tokenizer Engine', keywords: 'tokenizer tiktoken cl100k o200k 分词', drawer: 'formatting' },
  { titleZh: '世界书导入与条目编辑 (World Info / Lorebook)', titleEn: 'World Info / Lorebook', keywords: 'world info lorebook 递归 互斥 世界书 条目', drawer: 'world-info' },
  { titleZh: '软件版本检查与自动更新 (GitHub)', titleEn: 'Software Update & Auto-Check', keywords: 'update version upgrade github apk exe 检查更新 自动更新 版本 升级', drawer: 'user-settings' },
  { titleZh: '主题 JSON 导入 & Custom CSS', titleEn: 'Themes & Custom CSS', keywords: 'theme css smarttheme color 主题 配色 样式 月亮浅眠', drawer: 'user-settings' },
  { titleZh: 'PC ↔ Android 局域网 Wi-Fi 互传同步 & 迁移包', titleEn: 'LAN Wi-Fi Cross-Device Sync', keywords: 'lan wifi sync android mobile transfer 同步 局域网 互传 手机', drawer: 'user-settings' },
  { titleZh: '聊天记录快照备份与恢复', titleEn: 'Chat Backups', keywords: 'backup restore jsonl 备份 恢复 快照', drawer: 'user-settings' },
  { titleZh: 'Data Maid 数据清理 & 数据库 VACUUM', titleEn: 'Data Maid Storage Cleaner', keywords: 'data maid clean orphan vacuum 清理 体检 数据库', drawer: 'user-settings' },
  { titleZh: 'MovingUI 布局对齐与气泡风格', titleEn: 'MovingUI & Bubble Style', keywords: 'movingui layout bubble flat document 布局 气泡 宽度', drawer: 'user-settings' },
  { titleZh: '多用户本地账户管理', titleEn: 'Multi-User Accounts', keywords: 'user account multi admin 多用户 账号', drawer: 'user-settings' },
  { titleZh: '背景图上传与切换', titleEn: 'Backgrounds', keywords: 'background wallpaper 背景 壁纸', drawer: 'backgrounds' },
  { titleZh: '正则脚本（双通道 Prompt / Display）', titleEn: 'Regex Scripts', keywords: 'regex 正则 替换 状态栏', drawer: 'extensions' },
  { titleZh: '变量查看与编辑（Local / Global）', titleEn: 'Variables', keywords: 'variables getvar setvar 变量', drawer: 'extensions' },
  { titleZh: '快捷回复 (Quick Replies) & STscript', titleEn: 'Quick Replies & Slash Commands', keywords: 'quick reply qr slash stscript 快捷回复 命令', drawer: 'extensions' },
  { titleZh: '剧情总结 (Memory / Summarize)', titleEn: 'Memory / Summarize', keywords: 'summary summarize memory 总结 长期记忆', drawer: 'extensions' },
  { titleZh: 'Token Counter 实时分词切片器', titleEn: 'Token Counter', keywords: 'token counter 分词器 统计', drawer: 'extensions' },
  { titleZh: 'Vectors 向量存储与 RAG 记忆召回', titleEn: 'Vectors & RAG Memory', keywords: 'vector rag embedding databank 向量 召回 记忆', drawer: 'extensions' },
  { titleZh: '双向翻译 & TTS 语音合成 / STT', titleEn: 'Translate, TTS & STT', keywords: 'translate tts stt voice speech 翻译 语音 朗读', drawer: 'extensions' },
  { titleZh: 'AI 生图 (ComfyUI / WebUI / OpenAI) & 识图 & 图库', titleEn: 'Image Generation, Captioning & Gallery', keywords: 'image sd comfyui webui caption gallery 生图 识图 图库', drawer: 'extensions' },
  { titleZh: '表情差分立绘 (Expressions) & 对话统计 (Stats)', titleEn: 'Expressions & Chat Stats', keywords: 'expression sprite emotion stats 表情 立绘 统计', drawer: 'extensions' },
  { titleZh: '第三方老 JS 扩展管理 & ST-Compat 兼容层', titleEn: 'Third-Party Extensions & ST-Compat', keywords: 'extension plugin github zip compat jquery 插件 扩展 兼容', drawer: 'extensions' },
  { titleZh: '用户人设管理 (Personas)', titleEn: 'Personas', keywords: 'persona user avatar 人设 头像', drawer: 'personas' },
  { titleZh: '角色卡库 (PNG / JSON / CharX) & 多角色群聊', titleEn: 'Characters, CharX & Group Chats', keywords: 'character card charx group chat 角色卡 群聊', drawer: 'characters' },
];

export function SettingSearchModal() {
  const open = useM4Store((s) => s.settingSearchOpen);
  const setOpen = useM4Store((s) => s.setSettingSearchOpen);
  const toggleDrawer = useUiStore((s) => s.toggleDrawer);
  const locale = useUiStore((s) => s.locale);
  const zh = locale === 'zh-CN';

  const [query, setQuery] = useState('');

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SETTINGS_INDEX;
    return SETTINGS_INDEX.filter(
      (item) =>
        item.titleZh.toLowerCase().includes(q) ||
        item.titleEn.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q),
    );
  }, [query]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/60 p-4 pt-16 backdrop-blur-xs">
      <div className="absolute inset-0" onClick={() => setOpen(false)} aria-hidden="true" />
      <div className="rst-glass relative z-10 flex max-h-[75vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border shadow-2xl">
        <div className="flex items-center gap-2 border-b border-[var(--SmartThemeBorderColor)] px-3.5 py-2.5">
          <Search className="h-4 w-4 text-[var(--rst-accent)]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              zh
                ? '全局搜索任意功能或设置（如：预设、RAG、TTS、生图、清理、群聊）…'
                : 'Search any setting or feature (Ctrl+K)…'
            }
            className="flex-1 bg-transparent text-sm text-[var(--SmartThemeBodyColor)] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] px-2 py-1 text-xs text-[var(--rst-muted)] hover:border-[var(--rst-accent)] hover:text-[var(--SmartThemeBodyColor)]"
          >
            <X className="h-3.5 w-3.5" /> {zh ? '返回' : 'Close'}
          </button>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto p-2 text-xs">
          {matches.length === 0 ? (
            <div className="p-6 text-center text-[var(--rst-muted)]">
              {zh ? '未找到匹配设置项' : 'No matching settings'}
            </div>
          ) : (
            matches.map((item, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setOpen(false);
                  setQuery('');
                  toggleDrawer(item.drawer);
                }}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-transparent px-3 py-2 text-left hover:border-[var(--rst-accent)]/50 hover:bg-[var(--rst-accent-soft)]"
              >
                <span className="font-medium text-[var(--SmartThemeBodyColor)]">
                  {zh ? item.titleZh : item.titleEn}
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--rst-accent)]" />
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
