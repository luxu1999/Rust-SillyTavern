import { useEffect, useMemo, useRef, useState } from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { api } from '@/api/client';
import { m2Api } from '@/api/m2Client';
import { useAppStore } from '@/stores/appStore';
import { executeStScript } from '@/features/stscript/engine';

export interface ContentSegment {
  kind: 'markdown' | 'html';
  content: string;
}

const HTML_FENCE_RE = /```html\s*\n([\s\S]*?)```/gi;
const RAW_HTML_BLOCK_RE =
  /(<!doctype\s+html[\s\S]*?<\/html>|<html[\s\S]*?<\/html>|<style[\s\S]*?<\/style>\s*<div[\s\S]*<\/div>|<div[^>]*style=[^>]*>[\s\S]*<\/div>)/i;

/**
 * Splits a Display-channel message into plain Markdown segments and rich HTML/CSS/JS status-bar segments.
 */
export function splitMessageSegments(text: string): ContentSegment[] {
  const segments: ContentSegment[] = [];
  let lastIdx = 0;

  // 1. Extract fenced ```html ... ``` blocks containing complex HTML/CSS/JS status panels
  for (const match of text.matchAll(HTML_FENCE_RE)) {
    const start = match.index ?? 0;
    const htmlBody = match[1] ?? '';
    const looksLikeStatusCard =
      /<(div|style|script|table|section|svg|html|!doctype)/i.test(htmlBody);
    if (!looksLikeStatusCard) continue;

    if (start > lastIdx) {
      segments.push({ kind: 'markdown', content: text.slice(lastIdx, start) });
    }
    segments.push({ kind: 'html', content: htmlBody });
    lastIdx = start + match[0].length;
  }

  const tail = text.slice(lastIdx);
  if (tail) {
    // 2. Also detect raw HTML status cards produced directly by Display Regex scripts
    const rawMatch = tail.match(RAW_HTML_BLOCK_RE);
    if (rawMatch && rawMatch.index !== undefined) {
      const before = tail.slice(0, rawMatch.index);
      const htmlChunk = rawMatch[0];
      const after = tail.slice(rawMatch.index + htmlChunk.length);
      if (before.trim()) segments.push({ kind: 'markdown', content: before });
      segments.push({ kind: 'html', content: htmlChunk });
      if (after.trim()) segments.push({ kind: 'markdown', content: after });
    } else {
      segments.push({ kind: 'markdown', content: tail });
    }
  }

  return segments.length > 0 ? segments : [{ kind: 'markdown', content: text }];
}

function readThemeVarsCss(): string {
  const style = getComputedStyle(document.documentElement);
  const keys = [
    '--SmartThemeBodyColor',
    '--SmartThemeEmColor',
    '--SmartThemeQuoteColor',
    '--SmartThemeUnderlineColor',
    '--SmartThemeBlurTintColor',
    '--SmartThemeChatTintColor',
    '--SmartThemeShadowColor',
    '--SmartThemeBorderColor',
    '--SmartThemeFastUIBgColor',
    '--rst-accent',
  ];
  const decls = keys
    .map((k) => `${k}: ${style.getPropertyValue(k).trim() || 'inherit'};`)
    .join('\n');
  return `:root {\n${decls}\n}\nhtml, body { margin: 0; padding: 0; background: transparent; color: var(--SmartThemeBodyColor); font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; overflow-x: hidden; }`;
}

/**
 * Lightweight TavernHelper / JS-Slash-Runner RPC bridge injected inside trusted status-bar iframes (M2-5).
 */
function buildTavernHelperBridgeScript(frameId: string, mesIndex: number): string {
  return `<script>
(function() {
  const FRAME_ID = ${JSON.stringify(frameId)};
  const MES_ID = ${mesIndex};
  let rpcSeq = 0;
  const pending = new Map();
  const listeners = new Map();

  function rpc(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++rpcSeq;
      pending.set(id, { resolve, reject });
      window.parent.postMessage({ __rst_rpc: true, frameId: FRAME_ID, id, method, params }, '*');
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error('TavernHelper RPC timeout: ' + method));
        }
      }, 8000);
    });
  }

  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.__rst_rpc_reply && d.frameId === FRAME_ID) {
      const p = pending.get(d.id);
      if (p) {
        pending.delete(d.id);
        if (d.error) p.reject(new Error(d.error));
        else p.resolve(d.result);
      }
    } else if (d.__rst_event) {
      const set = listeners.get(d.name);
      if (set) set.forEach((fn) => { try { fn(d.payload); } catch (_) {} });
    }
  });

  const helper = {
    getCurrentMessageId: () => MES_ID,
    getVariables: (opts) => rpc('getVariables', opts || { type: 'chat' }),
    replaceVariables: (vars, opts) => rpc('replaceVariables', { vars, opts: opts || { type: 'chat' } }),
    insertOrAssignVariables: (patch, opts) => rpc('insertOrAssignVariables', { patch, opts: opts || { type: 'chat' } }),
    triggerSlash: (cmd) => rpc('triggerSlash', { cmd }),
    getChatMessages: (range) => rpc('getChatMessages', { range }),
    setChatMessages: (updates) => rpc('setChatMessages', { updates }),
    eventOn: (name, fn) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
    },
    eventOnce: (name, fn) => {
      const wrap = (payload) => {
        const set = listeners.get(name);
        if (set) set.delete(wrap);
        fn(payload);
      };
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(wrap);
    },
    eventRemoveListener: (name, fn) => {
      const set = listeners.get(name);
      if (set) set.delete(fn);
    },
    eventEmit: (name, payload) => {
      window.parent.postMessage({ __rst_event_emit: true, frameId: FRAME_ID, name, payload }, '*');
    },
  };

  window.TavernHelper = helper;
  window.getVariables = helper.getVariables;
  window.replaceVariables = helper.replaceVariables;
  window.insertOrAssignVariables = helper.insertOrAssignVariables;
  window.triggerSlash = helper.triggerSlash;
  window.getChatMessages = helper.getChatMessages;
  window.setChatMessages = helper.setChatMessages;
  window.eventOn = helper.eventOn;
  window.eventOnce = helper.eventOnce;
  window.eventRemoveListener = helper.eventRemoveListener;
  window.eventEmit = helper.eventEmit;
  window.getCurrentMessageId = helper.getCurrentMessageId;

  // Forward standard SillyTavern globals from parent in zero-plugin fallback mode
  try {
    const pw = window.parent;
    if (pw && pw !== window) {
      if (!window.SillyTavern && pw.SillyTavern) window.SillyTavern = pw.SillyTavern;
      if (!window._ && pw._) window._ = pw._;
      if (!window.toastr && pw.toastr) window.toastr = pw.toastr;
      if (!window.jQuery && pw.jQuery) {
        const pJq = pw.jQuery;
        const localJq = function (sel, ctx) {
          if (typeof sel === 'function') {
            if (document.readyState !== 'loading') sel(localJq);
            else document.addEventListener('DOMContentLoaded', () => sel(localJq));
            return localJq;
          }
          if (typeof sel === 'string' && !sel.trim().startsWith('<')) {
            return pJq(sel, ctx || document);
          }
          return pJq(sel, ctx);
        };
        Object.setPrototypeOf(localJq, pJq);
        Object.assign(localJq, pJq);
        window.$ = window.jQuery = localJq;
      }
    }
  } catch (_) {}

  function reportHeight() {
    const docEl = document.documentElement;
    const body = document.body;
    const h = Math.max(
      docEl ? docEl.scrollHeight : 0,
      body ? body.scrollHeight : 0,
      body ? body.offsetHeight : 0,
      24,
    );
    window.parent.postMessage({ __rst_resize: true, frameId: FRAME_ID, height: h }, '*');
  }
  window.addEventListener('load', reportHeight);
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(reportHeight);
    ro.observe(document.documentElement);
    if (document.body) ro.observe(document.body);
  }
  if (typeof MutationObserver !== 'undefined') {
    let rafPending = false;
    const mo = new MutationObserver(() => {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        reportHeight();
      });
    });
    if (document.documentElement) {
      mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    }
  }
  setTimeout(reportHeight, 60);
  setTimeout(reportHeight, 350);
  setTimeout(reportHeight, 1000);
})();
</script>`;
}

interface StatusBarFrameProps {
  html: string;
  mesIndex: number;
  allowScripts: boolean;
  zh: boolean;
}

export function StatusBarFrame({ html, mesIndex, allowScripts, zh }: StatusBarFrameProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const frameId = useMemo(
    () => `rst-frame-${mesIndex}-${Math.random().toString(36).slice(2, 8)}`,
    [mesIndex],
  );
  const [height, setHeight] = useState(140);
  const [isVisible, setIsVisible] = useState(true);

  // Off-viewport hibernation via IntersectionObserver (protects PC & Android WebView memory)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setIsVisible(entry.isIntersecting);
      },
      { rootMargin: '360px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Listen for auto-height resize & TavernHelper RPC requests from this iframe
  useEffect(() => {
    const onMessage = async (ev: MessageEvent) => {
      const data = ev.data as Record<string, unknown> | null;
      if (!data || typeof data !== 'object' || data.frameId !== frameId) return;

      if (data.__rst_resize && typeof data.height === 'number') {
        setHeight(Math.max(32, Math.min(30000, Math.ceil(data.height) + 8)));
        return;
      }

      if (data.__rst_rpc && typeof data.id === 'number' && typeof data.method === 'string') {
        const reply = (result?: unknown, error?: string) => {
          iframeRef.current?.contentWindow?.postMessage(
            { __rst_rpc_reply: true, frameId, id: data.id, result, error },
            '*',
          );
        };

        try {
          const state = useAppStore.getState();
          const chatId = state.activeChat?.id;
          const params = (data.params ?? {}) as Record<string, unknown>;

          switch (data.method) {
            case 'getVariables': {
              const scope = (params.type as string) || 'chat';
              if (scope === 'global') {
                reply(await m2Api.getGlobalVars());
              } else if (chatId) {
                reply(await m2Api.getChatVars(chatId));
              } else {
                reply({});
              }
              break;
            }
            case 'replaceVariables': {
              const vars = (params.vars ?? {}) as Record<string, unknown>;
              const opts = (params.opts ?? {}) as { type?: string };
              if (opts.type === 'global') {
                reply(await m2Api.putGlobalVars(vars));
              } else if (chatId) {
                reply(await m2Api.putChatVars(chatId, vars));
              } else {
                reply({});
              }
              break;
            }
            case 'insertOrAssignVariables': {
              const patch = (params.patch ?? {}) as Record<string, unknown>;
              const opts = (params.opts ?? {}) as { type?: string };
              if (opts.type === 'global') {
                const cur = await m2Api.getGlobalVars();
                reply(await m2Api.putGlobalVars({ ...cur, ...patch }));
              } else if (chatId) {
                const cur = await m2Api.getChatVars(chatId);
                reply(await m2Api.putChatVars(chatId, { ...cur, ...patch }));
              } else {
                reply({});
              }
              break;
            }
            case 'triggerSlash': {
              const cmd = String(params.cmd ?? '');
              const out = await executeStScript(cmd);
              reply(out.output);
              break;
            }
            case 'getChatMessages': {
              const msgs = state.activeChat?.messages ?? [];
              reply(
                msgs.map((m) => ({
                  message_id: m.mes_index,
                  name: m.name,
                  role: m.role,
                  is_hidden: m.is_hidden,
                  message: m.content,
                  swipes: m.swipes,
                  swipe_id: m.swipe_id,
                })),
              );
              break;
            }
            case 'setChatMessages': {
              const updates = (params.updates ?? []) as {
                message_id: number;
                message?: string;
              }[];
              const msgs = state.activeChat?.messages ?? [];
              for (const upd of updates) {
                const target = msgs.find((m) => m.mes_index === upd.message_id);
                if (target && typeof upd.message === 'string') {
                  await api.patchMessage(target.id, { content: upd.message });
                }
              }
              if (chatId) await state.openChat(chatId);
              reply(true);
              break;
            }
            default:
              reply(undefined, `Unsupported RPC method: ${data.method}`);
          }
        } catch (err) {
          reply(undefined, err instanceof Error ? err.message : String(err));
        }
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [frameId]);

  const srcDoc = useMemo(() => {
    const themeCss = `<style>${readThemeVarsCss()}</style>`;
    const bridge = allowScripts ? buildTavernHelperBridgeScript(frameId, mesIndex) : '';
    if (/<html[\s>]/i.test(html)) {
      if (/<head[\s>]/i.test(html)) {
        return html.replace(/<head([^>]*)>/i, `<head$1>${themeCss}${bridge}`);
      }
      return html.replace(/<html([^>]*)>/i, `<html$1><head><meta charset="utf-8">${themeCss}${bridge}</head>`);
    }
    if (/<head[\s>]/i.test(html)) {
      const injected = html.replace(/<head([^>]*)>/i, `<head$1><meta charset="utf-8">${themeCss}${bridge}`);
      return `<!doctype html><html>${injected}</html>`;
    }
    return `<!doctype html><html><head><meta charset="utf-8">${themeCss}${bridge}</head><body>${html}</body></html>`;
  }, [html, allowScripts, frameId, mesIndex]);

  return (
    <div
      ref={containerRef}
      className="my-2 overflow-hidden rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20"
    >
      <div className="flex items-center justify-between border-b border-white/5 bg-black/25 px-2.5 py-1 text-[10px] text-[var(--rst-muted)]">
        <span className="inline-flex items-center gap-1">
          {allowScripts ? (
            <ShieldCheck className="h-3 w-3 text-emerald-400" />
          ) : (
            <ShieldAlert className="h-3 w-3 text-amber-400" />
          )}
          {allowScripts
            ? zh
              ? '状态栏沙箱 · TavernHelper API 已桥接'
              : 'Status Bar Sandbox · TavernHelper Bridge Active'
            : zh
              ? '状态栏沙箱（脚本已禁用，可在扩展中心开启）'
              : 'Status Bar Sandbox (Scripts disabled)'}
        </span>
        {!isVisible && <span>{zh ? '已休眠' : 'Hibernated'}</span>}
      </div>

      {isVisible ? (
        <iframe
          ref={iframeRef}
          data-rst-fallback="true"
          title={`status-bar-${mesIndex}`}
          sandbox={allowScripts ? 'allow-scripts allow-same-origin allow-forms allow-popups' : ''}
          srcDoc={srcDoc}
          style={{ width: '100%', height: `${height}px`, border: 'none', display: 'block' }}
        />
      ) : (
        <div
          style={{ height: `${height}px` }}
          className="flex items-center justify-center text-xs text-[var(--rst-muted)]"
        >
          {zh ? '视口外状态栏已自动休眠…' : 'Off-viewport status bar hibernated…'}
        </div>
      )}
    </div>
  );
}
