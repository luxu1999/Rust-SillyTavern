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
};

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

  setStyleTag(THEME_STYLE_ID, theme.custom_css ?? '');
}

export function applyUserCustomCss(css: string) {
  setStyleTag(USER_STYLE_ID, css);
}
