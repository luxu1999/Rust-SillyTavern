import { create } from 'zustand';
import { api } from '@/api/client';
import {
  m4Api,
  type LocalUserRecord,
  type RagQueryConfig,
  type SpriteEntry,
  type TokenLogprob,
  type ToolCallEvent,
  type VectorCollectionSummary,
} from '@/api/m4Client';

export interface TtsConfig {
  mode: 'browser' | 'openai';
  autoSpeak: boolean;
  base_url: string;
  model: string;
  voice: string;
  speed: number;
}

export interface TranslateConfig {
  targetLang: string;
  provider: 'llm' | 'libretranslate';
  endpointUrl: string;
}

export interface AdvancedSamplerConfig {
  top_k: number | null;
  min_p: number | null;
  repetition_penalty: number | null;
  seed: number | null;
  cfg_scale: number | null;
  logit_bias_json: string;
  logprobs: boolean;
  top_logprobs: number;
  tools_json: string;
  prompt_caching: boolean;
  stop_strings: string;
}

export interface MovingUiConfig {
  stageAlign: 'center' | 'left' | 'right';
  bubbleStyle: 'default' | 'flat' | 'document';
}

export type ImageGenProvider = 'comfyui' | 'openai' | 'a1111' | 'gemini' | 'pollinations';

export interface ImageGenConfig {
  provider: ImageGenProvider;
  base_url: string;
  model: string;
  negative_prompt: string;
  width: number;
  height: number;
  steps: number;
  cfg_scale: number | null;
  seed: number | null;
  sampler_name: string;
  scheduler: string;
  timeout_secs: number;
  comfy_workflow_json: string;
  auto_send_to_chat: boolean;
}

interface M4State {
  collections: VectorCollectionSummary[];
  ragConfig: RagQueryConfig;
  ttsConfig: TtsConfig;
  translateConfig: TranslateConfig;
  expressionsEnabled: boolean;
  activeSprites: SpriteEntry[];
  currentEmotion: string;
  advancedSamplers: AdvancedSamplerConfig;
  lastLogprobs: TokenLogprob[];
  lastToolCalls: ToolCallEvent[];
  movingUi: MovingUiConfig;
  imageGenConfig: ImageGenConfig;
  settingSearchOpen: boolean;
  users: LocalUserRecord[];
  activeUserHandle: string;

  bootstrapM4: () => Promise<void>;
  refreshCollections: () => Promise<void>;
  refreshSprites: (charId: string | null) => Promise<void>;
  refreshUsers: () => Promise<void>;
  setRagConfig: (patch: Partial<RagQueryConfig>) => Promise<void>;
  setTtsConfig: (patch: Partial<TtsConfig>) => Promise<void>;
  setTranslateConfig: (patch: Partial<TranslateConfig>) => void;
  setExpressionsEnabled: (enabled: boolean) => Promise<void>;
  setAdvancedSamplers: (patch: Partial<AdvancedSamplerConfig>) => Promise<void>;
  setLastDiagnostics: (logprobs: TokenLogprob[], toolCalls: ToolCallEvent[]) => void;
  setMovingUi: (patch: Partial<MovingUiConfig>) => Promise<void>;
  setImageGenConfig: (patch: Partial<ImageGenConfig>) => Promise<void>;
  setSettingSearchOpen: (open: boolean) => void;
  setActiveUserHandle: (handle: string) => void;
  detectEmotionForText: (text: string) => Promise<void>;
  speakText: (text: string) => Promise<void>;
}

const DEFAULT_RAG: RagQueryConfig = {
  enabled: false,
  collections: [],
  top_k: 4,
  min_score: 0.15,
  depth: 2,
};

const DEFAULT_TTS: TtsConfig = {
  mode: 'browser',
  autoSpeak: false,
  base_url: 'https://api.openai.com/v1',
  model: 'tts-1',
  voice: 'alloy',
  speed: 1.0,
};

const DEFAULT_SAMPLERS: AdvancedSamplerConfig = {
  top_k: null,
  min_p: null,
  repetition_penalty: null,
  seed: null,
  cfg_scale: null,
  logit_bias_json: '',
  logprobs: false,
  top_logprobs: 3,
  tools_json: '',
  prompt_caching: false,
  stop_strings: '',
};

const DEFAULT_MOVING_UI: MovingUiConfig = {
  stageAlign: 'center',
  bubbleStyle: 'default',
};

const DEFAULT_IMAGE_GEN: ImageGenConfig = {
  provider: 'comfyui',
  base_url: 'http://127.0.0.1:8188',
  model: '',
  negative_prompt: 'lowres, worst quality, low quality, blurry, deformed, bad anatomy',
  width: 896,
  height: 1152,
  steps: 24,
  cfg_scale: 2.5,
  seed: -1,
  sampler_name: '',
  scheduler: '',
  timeout_secs: 300,
  comfy_workflow_json: '',
  auto_send_to_chat: true,
};

export const useM4Store = create<M4State>((set, get) => ({
  collections: [],
  ragConfig: DEFAULT_RAG,
  ttsConfig: DEFAULT_TTS,
  translateConfig: {
    targetLang: 'Simplified Chinese',
    provider: 'llm',
    endpointUrl: '',
  },
  expressionsEnabled: true,
  activeSprites: [],
  currentEmotion: 'neutral',
  advancedSamplers: DEFAULT_SAMPLERS,
  lastLogprobs: [],
  lastToolCalls: [],
  movingUi: DEFAULT_MOVING_UI,
  imageGenConfig: DEFAULT_IMAGE_GEN,
  settingSearchOpen: false,
  users: [],
  activeUserHandle: 'default',

  bootstrapM4: async () => {
    try {
      const [collections, users, settings] = await Promise.all([
        m4Api.listVectorCollections(),
        m4Api.listUsers(),
        api.getSettings(),
      ]);
      const ragConfig =
        settings.m4_rag && typeof settings.m4_rag === 'object'
          ? { ...DEFAULT_RAG, ...(settings.m4_rag as Partial<RagQueryConfig>) }
          : DEFAULT_RAG;
      const ttsConfig =
        settings.m4_tts && typeof settings.m4_tts === 'object'
          ? { ...DEFAULT_TTS, ...(settings.m4_tts as Partial<TtsConfig>) }
          : DEFAULT_TTS;
      const advancedSamplers =
        settings.m4_samplers && typeof settings.m4_samplers === 'object'
          ? { ...DEFAULT_SAMPLERS, ...(settings.m4_samplers as Partial<AdvancedSamplerConfig>) }
          : DEFAULT_SAMPLERS;
      const movingUi =
        settings.m4_moving_ui && typeof settings.m4_moving_ui === 'object'
          ? { ...DEFAULT_MOVING_UI, ...(settings.m4_moving_ui as Partial<MovingUiConfig>) }
          : DEFAULT_MOVING_UI;
      const imageGenConfig =
        settings.m4_image_gen && typeof settings.m4_image_gen === 'object'
          ? { ...DEFAULT_IMAGE_GEN, ...(settings.m4_image_gen as Partial<ImageGenConfig>) }
          : DEFAULT_IMAGE_GEN;
      const expressionsEnabled =
        typeof settings.m4_expressions_enabled === 'boolean'
          ? settings.m4_expressions_enabled
          : true;

      set({
        collections,
        users,
        ragConfig,
        ttsConfig,
        advancedSamplers,
        movingUi,
        imageGenConfig,
        expressionsEnabled,
      });
    } catch {
      // ignore offline startup
    }
  },

  refreshCollections: async () => set({ collections: await m4Api.listVectorCollections() }),

  refreshSprites: async (charId) => {
    if (!charId) {
      set({ activeSprites: [], currentEmotion: 'neutral' });
      return;
    }
    try {
      const activeSprites = await m4Api.listSprites(charId);
      set({ activeSprites });
    } catch {
      set({ activeSprites: [] });
    }
  },

  refreshUsers: async () => set({ users: await m4Api.listUsers() }),

  setRagConfig: async (patch) => {
    const next = { ...get().ragConfig, ...patch };
    set({ ragConfig: next });
    await api.putSettings({ m4_rag: next });
  },

  setTtsConfig: async (patch) => {
    const next = { ...get().ttsConfig, ...patch };
    set({ ttsConfig: next });
    await api.putSettings({ m4_tts: next });
  },

  setTranslateConfig: (patch) =>
    set((s) => ({ translateConfig: { ...s.translateConfig, ...patch } })),

  setExpressionsEnabled: async (enabled) => {
    set({ expressionsEnabled: enabled });
    await api.putSettings({ m4_expressions_enabled: enabled });
  },

  setAdvancedSamplers: async (patch) => {
    const next = { ...get().advancedSamplers, ...patch };
    set({ advancedSamplers: next });
    await api.putSettings({ m4_samplers: next });
  },

  setLastDiagnostics: (lastLogprobs, lastToolCalls) => set({ lastLogprobs, lastToolCalls }),

  setMovingUi: async (patch) => {
    const next = { ...get().movingUi, ...patch };
    set({ movingUi: next });
    await api.putSettings({ m4_moving_ui: next });
  },

  setImageGenConfig: async (patch) => {
    const next = { ...get().imageGenConfig, ...patch };
    set({ imageGenConfig: next });
    await api.putSettings({ m4_image_gen: next });
  },

  setSettingSearchOpen: (settingSearchOpen) => set({ settingSearchOpen }),
  setActiveUserHandle: (activeUserHandle) => set({ activeUserHandle }),

  detectEmotionForText: async (text) => {
    if (!text.trim()) return;
    try {
      const res = await m4Api.classifyExpression(text);
      set({ currentEmotion: res.emotion });
    } catch {
      // ignore
    }
  },

  speakText: async (text) => {
    const clean = text.replace(/<[^>]+>/g, '').trim();
    if (!clean) return;
    const cfg = get().ttsConfig;
    if (cfg.mode === 'openai') {
      const blob = await m4Api.ttsSpeakBlob({
        text: clean.slice(0, 4000),
        base_url: cfg.base_url,
        model: cfg.model,
        voice: cfg.voice,
        speed: cfg.speed,
      });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
    } else if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean.slice(0, 2000));
      utter.rate = cfg.speed || 1;
      window.speechSynthesis.speak(utter);
    }
  },
}));
