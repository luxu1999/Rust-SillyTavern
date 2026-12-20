import type { RegexScript } from '@/api/m2Client';

export const REGEX_PLACEMENT = {
  USER_INPUT: 1,
  AI_OUTPUT: 2,
  SLASH_COMMAND: 3,
  WORLD_INFO: 5,
  REASONING: 6,
} as const;

export interface DisplayMacroContext {
  charName: string;
  userName: string;
}

function parseJsRegex(raw: string): RegExp | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    if (trimmed.startsWith('/') && trimmed.length >= 2) {
      const last = trimmed.lastIndexOf('/');
      if (last > 0) {
        const pattern = trimmed.slice(1, last);
        const flags = trimmed.slice(last + 1);
        if (/^[gimsuydv]*$/.test(flags)) {
          return new RegExp(pattern, flags);
        }
      }
    }
    return new RegExp(trimmed, 'g');
  } catch {
    return null;
  }
}

function expandSimpleMacros(text: string, ctx: DisplayMacroContext, escapeRegex = false): string {
  const esc = (s: string) =>
    escapeRegex ? s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : s;
  return text
    .replace(/\{\{char\}\}/gi, esc(ctx.charName))
    .replace(/\{\{user\}\}/gi, esc(ctx.userName));
}

/**
 * Applies SillyTavern Display-channel Regex Scripts using native browser `RegExp`
 * (100% JS semantic fidelity for lookahead/lookbehind & HTML status-bar transforms).
 */
export function applyDisplayRegexScripts(
  input: string,
  scripts: RegexScript[],
  placement: number,
  depthFromNewest: number,
  ctx: DisplayMacroContext,
): string {
  let out = input;
  for (const script of scripts) {
    if (script.disabled || !script.findRegex.trim()) continue;
    // Display channel applies when markdownOnly is true OR promptOnly is false
    if (!script.markdownOnly && script.promptOnly) continue;
    if (script.placement.length > 0 && !script.placement.includes(placement)) continue;
    if (script.minDepth !== null && script.minDepth !== undefined && depthFromNewest < script.minDepth) {
      continue;
    }
    if (script.maxDepth !== null && script.maxDepth !== undefined && depthFromNewest > script.maxDepth) {
      continue;
    }

    let findPattern = script.findRegex;
    if (script.substituteRegex === 1) {
      findPattern = expandSimpleMacros(findPattern, ctx, false);
    } else if (script.substituteRegex === 2) {
      findPattern = expandSimpleMacros(findPattern, ctx, true);
    }
    const re = parseJsRegex(findPattern);
    if (!re) continue;

    const replaceTpl = expandSimpleMacros(script.replaceString ?? '', ctx, false);
    out = out.replace(re, (fullMatch, ...args) => {
      let cleaned = fullMatch;
      for (const trim of script.trimStrings ?? []) {
        if (trim) cleaned = cleaned.split(trim).join('');
      }
      // Capture groups precede `(offset, string, groups)` in JS String.replace callback
      const groupsCount =
        typeof args[args.length - 1] === 'object' ? args.length - 3 : args.length - 2;
      let res = replaceTpl.replace(/\{\{match\}\}/g, cleaned).replace(/\$&/g, cleaned);
      for (let i = groupsCount; i >= 1; i--) {
        const val = typeof args[i - 1] === 'string' ? args[i - 1] : '';
        res = res.split(`$${i}`).join(val);
      }
      return res;
    });
  }
  return out;
}
