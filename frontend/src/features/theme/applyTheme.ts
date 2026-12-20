import type { ThemePreset } from '@/api/m2Client';

const THEME_STYLE_ID = 'rst-theme-custom-css';
const USER_STYLE_ID = 'rst-user-custom-css';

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
  '--rst-bar-bg': 'rgba(0, 0, 0, 0.25)',
  '--rst-input-bg': 'rgba(0, 0, 0, 0.35)',
  '--rst-card-bg': 'rgba(0, 0, 0, 0.2)',
  '--rst-muted': '#94a3b8',
};

function isLightCssColor(color?: string | null): boolean {
  if (!color) return false;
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
  }
  if (typeof theme.chat_width === 'number' && theme.chat_width >= 25 && theme.chat_width <= 100) {
    root.style.setProperty('--rst-chat-max-width', `${Math.round(theme.chat_width * 14)}px`);
  }
  if (typeof theme.font_scale === 'number' && theme.font_scale >= 0.6 && theme.font_scale <= 1.6) {
    root.style.fontSize = `${Math.round(theme.font_scale * 16)}px`;
  }

  // Adapt sub-bar, input surface, and muted text contrast automatically for light themes (e.g. 月亮浅眠)
  if (isLightCssColor(theme.chat_tint_color) || isLightCssColor(theme.blur_tint_color)) {
    root.style.setProperty('--rst-bar-bg', 'rgba(0, 0, 0, 0.04)');
    root.style.setProperty('--rst-input-bg', 'rgba(255, 255, 255, 0.72)');
    root.style.setProperty('--rst-card-bg', 'rgba(0, 0, 0, 0.035)');
    root.style.setProperty('--rst-muted', '#6b6258');
  }

  setStyleTag(THEME_STYLE_ID, theme.custom_css ?? '');
}

export function applyUserCustomCss(css: string) {
  setStyleTag(USER_STYLE_ID, css);
}
