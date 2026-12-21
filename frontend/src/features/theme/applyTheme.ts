import type { ThemePreset } from '@/api/m2Client';

interface AndroidUiBridge {
  setSystemBars?: (bgColorHex: string, isLight: boolean) => void;
}

const THEME_STYLE_ID = 'rst-theme-custom-css';
const USER_STYLE_ID = 'rst-user-custom-css';

const DEFAULT_BACKDROP =
  'radial-gradient(circle at 18% 15%, rgba(92, 124, 250, 0.2), transparent 45%), radial-gradient(circle at 82% 80%, rgba(168, 85, 247, 0.15), transparent 48%), linear-gradient(160deg, #0d1018 0%, #141926 52%, #0c0f17 100%)';

const DEFAULT_SMART_VARS: Record<string, string> = {
  '--SmartThemeBodyColor': '#e4e7f0',
  '--SmartThemeEmColor': '#9eb2d6',
  '--SmartThemeQuoteColor': '#e8b87d',
  '--SmartThemeUnderlineColor': '#6ea8fe',
  '--SmartThemeBlurTintColor': 'rgba(18, 21, 30, 0.78)',
  '--SmartThemeChatTintColor': 'rgba(14, 17, 25, 0.72)',
  '--SmartThemeShadowColor': 'rgba(0, 0, 0, 0.55)',
  '--SmartThemeBorderColor': 'rgba(255, 255, 255, 0.11)',
  '--rst-blur': '14px',
  '--rst-backdrop-bg': DEFAULT_BACKDROP,
  '--rst-surface-bg': 'rgba(14, 17, 25, 0.72)',
  '--rst-bar-bg': 'rgba(0, 0, 0, 0.25)',
  '--rst-input-bg': 'rgba(0, 0, 0, 0.35)',
  '--rst-card-bg': 'rgba(0, 0, 0, 0.2)',
  '--rst-muted': '#94a3b8',
  '--rst-success': '#4ade80',
  '--rst-warning': '#fbbf24',
  '--rst-danger': '#f87171',
};

function parseRgbaAlpha(color?: string | null): number {
  if (!color) return 0;
  const m = color.match(/rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)/i);
  if (m) return Number(m[1]);
  return 1;
}

function isLightCssColor(color?: string | null): boolean {
  if (!color || parseRgbaAlpha(color) <= 0.05) return false;
  const rgba = color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgba) {
    const lum = 0.299 * Number(rgba[1]) + 0.587 * Number(rgba[2]) + 0.114 * Number(rgba[3]);
    return lum > 165;
  }
  const hex = color.trim().match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const r = parseInt(hex[1].slice(0, 2), 16);
    const g = parseInt(hex[1].slice(2, 4), 16);
    const b = parseInt(hex[1].slice(4, 6), 16);
    return 0.299 * r + 0.587 * g + 0.114 * b > 165;
  }
  return false;
}

function toOpaqueHexColor(color: string | null | undefined, fallbackHex: string): string {
  if (!color) return fallbackHex;
  const trimmed = color.trim();
  const hex6 = trimmed.match(/^#([0-9a-f]{6})$/i);
  if (hex6) return `#${hex6[1]}`;
  const hex3 = trimmed.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (hex3) return `#${hex3[1]}${hex3[1]}${hex3[2]}${hex3[2]}${hex3[3]}${hex3[3]}`;
  const rgba = trimmed.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgba) {
    const hex = [rgba[1], rgba[2], rgba[3]]
      .map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0'))
      .join('');
    return `#${hex}`;
  }
  return fallbackHex;
}

function syncAndroidSystemBars(bgColor: string | null | undefined, isLight: boolean) {
  const bridge = (window as unknown as { __RST_ANDROID_UI__?: AndroidUiBridge }).__RST_ANDROID_UI__;
  if (!bridge?.setSystemBars) return;
  const fallback = isLight ? '#f5eade' : '#141824';
  try {
    bridge.setSystemBars(toOpaqueHexColor(bgColor, fallback), isLight);
  } catch {
    // ignore non-Android or WebView bridge errors
  }
}

function extractCustomBodyBg(customCss?: string | null): string | null {
  if (!customCss) return null;
  const match = customCss.match(
    /(?:body\s*,\s*#chat|#chat\s*,\s*body|body)\s*\{[^}]*background(?:-color)?\s*:\s*([^;!}]+)/i,
  );
  if (match && match[1]) {
    const candidate = match[1].trim();
    if (candidate && candidate !== 'transparent' && !candidate.startsWith('var(')) {
      return candidate;
    }
  }
  return null;
}

function setStyleTag(id: string, css: string) {
  let el = document.getElementById(id) as HTMLStyleElement | null;
  if (!css.trim()) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('style');
    el.id = id;
    document.head.appendChild(el);
  }
  el.textContent = css;
}

/**
 * Applies a SillyTavern ThemePreset (e.g. `月亮浅眠.json`) to CSS SmartTheme tokens & custom CSS.
 */
export function applyThemePreset(theme: ThemePreset | null) {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(DEFAULT_SMART_VARS)) {
    root.style.setProperty(k, v);
  }
  root.style.removeProperty('font-size');

  if (!theme) {
    setStyleTag(THEME_STYLE_ID, '');
    syncAndroidSystemBars('#141824', false);
    return;
  }

  if (theme.main_text_color) root.style.setProperty('--SmartThemeBodyColor', theme.main_text_color);
  if (theme.italics_text_color) root.style.setProperty('--SmartThemeEmColor', theme.italics_text_color);
  if (theme.quote_text_color) root.style.setProperty('--SmartThemeQuoteColor', theme.quote_text_color);
  if (theme.underline_text_color) {
    root.style.setProperty('--SmartThemeUnderlineColor', theme.underline_text_color);
  }
  if (theme.blur_tint_color) root.style.setProperty('--SmartThemeBlurTintColor', theme.blur_tint_color);
  if (theme.chat_tint_color) root.style.setProperty('--SmartThemeChatTintColor', theme.chat_tint_color);
  if (theme.shadow_color) root.style.setProperty('--SmartThemeShadowColor', theme.shadow_color);
  if (theme.border_color) root.style.setProperty('--SmartThemeBorderColor', theme.border_color);
  if (typeof theme.blur_strength === 'number') {
    root.style.setProperty('--rst-blur', `${theme.blur_strength}px`);
    root.style.setProperty('--SmartThemeBlurStrength', `${theme.blur_strength}px`);
  }
  if (typeof theme.font_scale === 'number' && theme.font_scale >= 0.6 && theme.font_scale <= 1.6) {
    root.style.fontSize = `${Math.round(theme.font_scale * 16)}px`;
  }

  // Seamlessly adapt full-window backdrop & chat surface so light themes (e.g. 月亮浅眠)
  // never show harsh dark navy borders around the stage.
  const customBodyBg = extractCustomBodyBg(theme.custom_css);
  const isLight =
    isLightCssColor(customBodyBg) ||
    isLightCssColor(theme.chat_tint_color) ||
    isLightCssColor(theme.blur_tint_color);
  const chatTintOpaque = parseRgbaAlpha(theme.chat_tint_color) > 0.1;

  if (customBodyBg) {
    root.style.setProperty('--rst-backdrop-bg', customBodyBg);
    root.style.setProperty(
      '--rst-surface-bg',
      chatTintOpaque && theme.chat_tint_color ? theme.chat_tint_color : customBodyBg,
    );
  } else if (isLight) {
    const fallbackLight = theme.blur_tint_color || '#f8f5f0';
    root.style.setProperty('--rst-backdrop-bg', fallbackLight);
    root.style.setProperty(
      '--rst-surface-bg',
      chatTintOpaque && theme.chat_tint_color ? theme.chat_tint_color : fallbackLight,
    );
  } else if (chatTintOpaque && theme.chat_tint_color) {
    root.style.setProperty('--rst-surface-bg', theme.chat_tint_color);
  }

  if (isLight) {
    root.style.setProperty('--rst-bar-bg', 'rgba(139, 90, 43, 0.06)');
    root.style.setProperty('--rst-input-bg', 'rgba(255, 255, 255, 0.82)');
    root.style.setProperty('--rst-card-bg', 'rgba(255, 250, 240, 0.85)');
    root.style.setProperty('--rst-muted', '#6b6258');
    root.style.setProperty('--rst-success', '#15803d');
    root.style.setProperty('--rst-warning', '#b45309');
    root.style.setProperty('--rst-danger', '#dc2626');
    if (parseRgbaAlpha(theme.border_color) <= 0.05) {
      root.style.setProperty('--SmartThemeBorderColor', 'rgba(139, 90, 43, 0.22)');
    }
  }

  // Override hardcoded narrow `#chat .mes { max-width: 800px }` only when user wants full width,
  // while keeping theme aesthetics intact.
  setStyleTag(THEME_STYLE_ID, theme.custom_css ?? '');
  syncAndroidSystemBars(
    customBodyBg || (isLight ? theme.blur_tint_color : theme.chat_tint_color),
    isLight,
  );
}

export function applyUserCustomCss(css: string) {
  setStyleTag(USER_STYLE_ID, css);
}
