import { useEffect, useRef, useState } from 'react';
import { Smile, BarChart3, Upload, Trash2, RefreshCw } from 'lucide-react';
import { m4Api, type ChatStatsReport } from '@/api/m4Client';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useM4Store } from '@/stores/m4Store';
import { useUiStore } from '@/stores/uiStore';

const EMOTIONS = ['neutral', 'joy', 'love', 'anger', 'sadness', 'surprise', 'fear'] as const;

export function ExpressionsStatsTab() {
  const locale = useUiStore((s) => s.locale);
  const zh = locale === 'zh-CN';

  const activeCharacter = useAppStore((s) => s.activeCharacter);
  const activeChat = useAppStore((s) => s.activeChat);
  const showToast = useM2Store((s) => s.showToast);

  const expressionsEnabled = useM4Store((s) => s.expressionsEnabled);
  const activeSprites = useM4Store((s) => s.activeSprites);
  const currentEmotion = useM4Store((s) => s.currentEmotion);
  const setExpressionsEnabled = useM4Store((s) => s.setExpressionsEnabled);
  const refreshSprites = useM4Store((s) => s.refreshSprites);

  const [selectedEmotion, setSelectedEmotion] = useState<string>('joy');
  const [globalStats, setGlobalStats] = useState<ChatStatsReport | null>(null);
  const [chatStats, setChatStats] = useState<ChatStatsReport | null>(null);
  const spriteFileRef = useRef<HTMLInputElement>(null);

  const loadStats = async () => {
    try {
      const g = await m4Api.getGlobalStats();
      setGlobalStats(g);
      if (activeChat) {
        setChatStats(await m4Api.getChatStats(activeChat.id));
      } else {
        setChatStats(null);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadStats();
  }, [activeChat?.id]);

  return (
    <div className="space-y-3 text-xs">
      {/* Expressions / Sprites */}
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
            <Smile className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
            {zh ? '表情差分立绘 (Expressions)' : 'Character Expressions'}
          </span>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px]">
            <input
              type="checkbox"
              checked={expressionsEnabled}
              onChange={(e) => void setExpressionsEnabled(e.target.checked)}
            />
            {zh ? '对话实时展示立绘' : 'Show on stage'}
          </label>
        </div>

        {!activeCharacter ? (
          <p className="text-[11px] text-[var(--rst-muted)]">
            {zh ? '请先打开一个角色对话，再为该角色上传各情绪立绘（neutral / joy / love / anger 等）。' : 'Select a character first to manage expression sprites.'}
          </p>
        ) : (
          <>
            <div className="text-[11px] text-[var(--rst-muted)]">
              {zh
                ? `当前角色：${activeCharacter.name} · 识别情绪：${currentEmotion}`
                : `Character: ${activeCharacter.name} · Emotion: ${currentEmotion}`}
            </div>
            <div className="flex gap-1.5">
              <select
                value={selectedEmotion}
                onChange={(e) => setSelectedEmotion(e.target.value)}
                className="flex-1 rounded border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-2 py-1"
              >
                {EMOTIONS.map((e) => (
                  <option key={e} value={e}>
                    {e}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => spriteFileRef.current?.click()}
                className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1 font-medium text-slate-950"
              >
                <Upload className="h-3.5 w-3.5" /> {zh ? '上传立绘' : 'Upload Sprite'}
              </button>
              <input
                ref={spriteFileRef}
                type="file"
                accept="image/png,image/webp,image/jpeg,image/gif"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  try {
                    await m4Api.uploadSprite(activeCharacter.id, selectedEmotion, f);
                    await refreshSprites(activeCharacter.id);
                    showToast(
                      zh ? `已上传 ${selectedEmotion} 表情立绘` : `Uploaded ${selectedEmotion} sprite`,
                      'success',
                    );
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : String(err), 'error');
                  }
                }}
              />
            </div>

            {activeSprites.length > 0 && (
              <div className="grid grid-cols-3 gap-2 pt-1">
                {activeSprites.map((sp) => (
                  <div
                    key={sp.filename}
                    className="group relative overflow-hidden rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/30"
                  >
                    <img src={sp.url} alt={sp.emotion} className="h-24 w-full object-contain" />
                    <div className="bg-black/60 px-1.5 py-0.5 text-center font-mono text-[10px]">
                      {sp.emotion}
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await m4Api.deleteSprite(activeCharacter.id, sp.filename);
                        await refreshSprites(activeCharacter.id);
                      }}
                      className="absolute right-1 top-1 rounded bg-black/70 p-1 text-red-300 opacity-0 group-hover:opacity-100"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* Chat & Global Stats */}
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
            <BarChart3 className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
            {zh ? '对话数据统计 (Stats)' : 'Chat Statistics'}
          </span>
          <button
            type="button"
            onClick={() => void loadStats()}
            className="rounded p-1 text-[var(--rst-muted)] hover:bg-white/10"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>

        {chatStats && (
          <div className="rounded border border-[var(--rst-accent)]/40 bg-[var(--rst-accent-soft)] p-2.5">
            <div className="mb-1 font-semibold text-[var(--rst-accent)]">
              {zh ? '当前对话统计' : 'Active Chat'}
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <div>{zh ? '总楼层' : 'Messages'}: <strong>{chatStats.total_messages}</strong></div>
              <div>{zh ? '总字符' : 'Chars'}: <strong>{chatStats.total_chars.toLocaleString()}</strong></div>
              <div>{zh ? '中文字符' : 'CJK'}: <strong>{chatStats.cjk_chars.toLocaleString()}</strong></div>
              <div>{zh ? 'AI 均长' : 'Avg AI'}: <strong>{chatStats.avg_assistant_chars}</strong></div>
            </div>
          </div>
        )}

        {globalStats && (
          <div className="rounded border border-white/10 bg-black/25 p-2.5">
            <div className="mb-1 font-semibold text-[var(--SmartThemeBodyColor)]">
              {zh ? '全库累计统计' : 'All Chats Combined'}
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-[11px] text-[var(--SmartThemeEmColor)]">
              <div>{zh ? '对话总数' : 'Chats'}: <strong>{globalStats.total_chats}</strong></div>
              <div>{zh ? '消息总数' : 'Messages'}: <strong>{globalStats.total_messages}</strong></div>
              <div>{zh ? '总字数/字符' : 'Total Chars'}: <strong>{globalStats.total_chars.toLocaleString()}</strong></div>
              <div>{zh ? '候选 Swipes' : 'Swipes'}: <strong>{globalStats.total_swipes}</strong></div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
