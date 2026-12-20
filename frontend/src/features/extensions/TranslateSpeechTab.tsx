import { useState } from 'react';
import { Languages, Volume2, Mic, Loader2, Play } from 'lucide-react';
import { m4Api } from '@/api/m4Client';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useM4Store } from '@/stores/m4Store';
import { useUiStore } from '@/stores/uiStore';

export function TranslateSpeechTab() {
  const locale = useUiStore((s) => s.locale);
  const zh = locale === 'zh-CN';

  const connection = useAppStore((s) => s.connection);
  const showToast = useM2Store((s) => s.showToast);

  const ttsConfig = useM4Store((s) => s.ttsConfig);
  const setTtsConfig = useM4Store((s) => s.setTtsConfig);
  const translateConfig = useM4Store((s) => s.translateConfig);
  const setTranslateConfig = useM4Store((s) => s.setTranslateConfig);
  const speakText = useM4Store((s) => s.speakText);

  const [srcText, setSrcText] = useState('');
  const [translated, setTranslated] = useState('');
  const [translating, setTranslating] = useState(false);
  const [ttsSample, setTtsSample] = useState(
    zh ? '欢迎来到 Rust-SillyTavern 酒馆，语音合成已就绪。' : 'Welcome to Rust-SillyTavern TTS.',
  );

  const runTranslate = async () => {
    if (!srcText.trim() || translating) return;
    setTranslating(true);
    try {
      const res = await m4Api.translate({
        text: srcText,
        target_lang: translateConfig.targetLang,
        provider: translateConfig.provider,
        endpoint_url: translateConfig.endpointUrl,
        llm:
          translateConfig.provider === 'llm'
            ? {
                provider: connection.provider,
                base_url: connection.base_url,
                model: connection.model,
              }
            : undefined,
      });
      setTranslated(res.translated);
      showToast(zh ? '翻译完成' : 'Translation complete', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setTranslating(false);
    }
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Bidirectional Translator */}
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
          <Languages className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
          {zh ? '双向翻译（LLM / LibreTranslate）' : 'Bidirectional Translate'}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <select
            value={translateConfig.provider}
            onChange={(e) =>
              setTranslateConfig({ provider: e.target.value as 'llm' | 'libretranslate' })
            }
            className="rounded border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-2 py-1"
          >
            <option value="llm">{zh ? '使用当前 LLM 翻译' : 'Active LLM'}</option>
            <option value="libretranslate">LibreTranslate HTTP</option>
          </select>
          <select
            value={translateConfig.targetLang}
            onChange={(e) => setTranslateConfig({ targetLang: e.target.value })}
            className="rounded border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-2 py-1"
          >
            <option value="Simplified Chinese">简体中文</option>
            <option value="English">English</option>
            <option value="Japanese">日本語</option>
            <option value="Korean">한국어</option>
          </select>
        </div>
        {translateConfig.provider === 'libretranslate' && (
          <input
            value={translateConfig.endpointUrl}
            onChange={(e) => setTranslateConfig({ endpointUrl: e.target.value })}
            placeholder="http://127.0.0.1:5000/translate"
            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1 font-mono"
          />
        )}
        <textarea
          rows={3}
          value={srcText}
          onChange={(e) => setSrcText(e.target.value)}
          placeholder={zh ? '输入要翻译的对话或角色卡文本…' : 'Enter text to translate…'}
          className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 p-2"
        />
        <button
          type="button"
          disabled={!srcText.trim() || translating}
          onClick={() => void runTranslate()}
          className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1.5 font-medium text-slate-950 disabled:opacity-40"
        >
          {translating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Languages className="h-3.5 w-3.5" />}
          {zh ? '立即翻译' : 'Translate'}
        </button>
        {translated && (
          <div className="whitespace-pre-wrap rounded border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-[var(--SmartThemeBodyColor)]">
            {translated}
          </div>
        )}
      </div>

      {/* TTS Voice Synthesis */}
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
            <Volume2 className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
            {zh ? 'TTS 语音合成与自动朗读' : 'TTS Voice Synthesis'}
          </span>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px]">
            <input
              type="checkbox"
              checked={ttsConfig.autoSpeak}
              onChange={(e) => void setTtsConfig({ autoSpeak: e.target.checked })}
            />
            {zh ? '收到 AI 回复自动朗读' : 'Auto-speak replies'}
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <select
            value={ttsConfig.mode}
            onChange={(e) => void setTtsConfig({ mode: e.target.value as 'browser' | 'openai' })}
            className="rounded border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-2 py-1"
          >
            <option value="browser">{zh ? '系统内置语音 (免 Key)' : 'Browser System TTS'}</option>
            <option value="openai">{zh ? 'OpenAI / GPT-SoVITS 兼容接口' : 'OpenAI / Custom TTS API'}</option>
          </select>
          <label className="flex items-center gap-1.5 text-[11px]">
            <span className="text-[var(--rst-muted)]">{zh ? '语速' : 'Speed'}</span>
            <input
              type="number"
              step={0.1}
              min={0.5}
              max={2.0}
              value={ttsConfig.speed}
              onChange={(e) => void setTtsConfig({ speed: Number(e.target.value) })}
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
            />
          </label>
        </div>

        {ttsConfig.mode === 'openai' && (
          <div className="grid grid-cols-3 gap-1.5">
            <input
              value={ttsConfig.base_url}
              onChange={(e) => void setTtsConfig({ base_url: e.target.value })}
              placeholder="Base URL"
              className="col-span-3 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1 font-mono"
            />
            <input
              value={ttsConfig.model}
              onChange={(e) => void setTtsConfig({ model: e.target.value })}
              placeholder="tts-1"
              className="col-span-1 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1 font-mono"
            />
            <input
              value={ttsConfig.voice}
              onChange={(e) => void setTtsConfig({ voice: e.target.value })}
              placeholder="alloy / nova"
              className="col-span-2 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1 font-mono"
            />
          </div>
        )}

        <div className="flex gap-1.5">
          <input
            value={ttsSample}
            onChange={(e) => setTtsSample(e.target.value)}
            className="flex-1 rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
          />
          <button
            type="button"
            onClick={async () => {
              try {
                await speakText(ttsSample);
              } catch (err) {
                showToast(err instanceof Error ? err.message : String(err), 'error');
              }
            }}
            className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1 font-medium text-slate-950"
          >
            <Play className="h-3.5 w-3.5" /> {zh ? '试听' : 'Speak'}
          </button>
        </div>
      </div>

      {/* STT hint */}
      <div className="flex items-start gap-2 rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] bg-black/15 p-3 text-[11px] text-[var(--rst-muted)]">
        <Mic className="mt-0.5 h-4 w-4 shrink-0 text-[var(--rst-accent)]" />
        <span>
          {zh
            ? 'STT 语音输入已集成到聊天底部输入栏的麦克风按钮（支持 WebView 原生语音识别，后端同时提供 OpenAI Whisper /api/stt/transcribe 代理接口）。'
            : 'STT voice input is integrated in the chat composer mic button (Browser SpeechRecognition + /api/stt/transcribe Whisper proxy).'}
        </span>
      </div>
    </div>
  );
}
