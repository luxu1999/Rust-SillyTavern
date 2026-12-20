import { api } from '@/api/client';
import { m2Api } from '@/api/m2Client';
import { getCustomSlashHandler } from '@/compat/stShim';
import { useAppStore } from '@/stores/appStore';

export interface SlashCommandDef {
  name: string;
  usage: string;
  descriptionZh: string;
  descriptionEn: string;
}

export const SLASH_COMMANDS_CATALOG: readonly SlashCommandDef[] = [
  { name: '/setvar', usage: '/setvar key=hp 100', descriptionZh: '设置当前聊天局部变量', descriptionEn: 'Set local chat variable' },
  { name: '/getvar', usage: '/getvar hp', descriptionZh: '读取当前聊天局部变量', descriptionEn: 'Get local chat variable' },
  { name: '/addvar', usage: '/addvar key=hp 10', descriptionZh: '对局部变量累加数值或拼接', descriptionEn: 'Add to local variable' },
  { name: '/flushvar', usage: '/flushvar hp', descriptionZh: '删除指定局部变量', descriptionEn: 'Delete local variable' },
  { name: '/setglobalvar', usage: '/setglobalvar key=theme dark', descriptionZh: '设置全局变量', descriptionEn: 'Set global variable' },
  { name: '/getglobalvar', usage: '/getglobalvar theme', descriptionZh: '读取全局变量', descriptionEn: 'Get global variable' },
  { name: '/echo', usage: '/echo 你好', descriptionZh: '在顶部显示一条提示消息', descriptionEn: 'Show toast banner message' },
  { name: '/send', usage: '/send 你好', descriptionZh: '以用户身份发送消息（不自动生成）', descriptionEn: 'Append user message' },
  { name: '/sys', usage: '/sys 旁白内容', descriptionZh: '插入系统旁白消息', descriptionEn: 'Insert system narration' },
  { name: '/trigger', usage: '/trigger', descriptionZh: '触发 AI 生成回复', descriptionEn: 'Trigger AI generation' },
  { name: '/continue', usage: '/continue', descriptionZh: '继续生成上一条回复', descriptionEn: 'Continue last reply' },
  { name: '/regen', usage: '/regen', descriptionZh: '重新生成（新增 Swipe）', descriptionEn: 'Regenerate new swipe' },
  { name: '/impersonate', usage: '/impersonate', descriptionZh: '让 AI 代写用户回复', descriptionEn: 'Impersonate user reply' },
  { name: '/hide', usage: '/hide 0', descriptionZh: '隐藏指定楼层（不发给 AI）', descriptionEn: 'Hide message by index' },
  { name: '/unhide', usage: '/unhide 0', descriptionZh: '取消隐藏指定楼层', descriptionEn: 'Unhide message by index' },
  { name: '/branch', usage: '/branch 分支名', descriptionZh: '从当前最新楼层创建分支', descriptionEn: 'Create chat branch' },
  { name: '/help', usage: '/help', descriptionZh: '列出所有可用斜杠命令', descriptionEn: 'List slash commands' },
];

export interface ScriptExecutionResult {
  output: string;
  toast?: string;
}

function setNestedPath(obj: Record<string, unknown>, path: string, val: unknown): Record<string, unknown> {
  const parts = path.split('.').filter(Boolean);
  if (parts.length <= 1) {
    return { ...obj, [path]: val };
  }
  const clone: Record<string, unknown> = structuredClone(obj);
  let cursor: Record<string, unknown> = clone;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (typeof cursor[k] !== 'object' || cursor[k] === null || Array.isArray(cursor[k])) {
      cursor[k] = {};
    }
    cursor = cursor[k] as Record<string, unknown>;
  }
  cursor[parts[parts.length - 1]] = val;
  return clone;
}

function getNestedPath(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split('.').filter(Boolean);
  let cursor: unknown = obj;
  for (const p of parts) {
    if (cursor && typeof cursor === 'object' && p in (cursor as Record<string, unknown>)) {
      cursor = (cursor as Record<string, unknown>)[p];
    } else {
      return '';
    }
  }
  return cursor;
}

function parseKeyAndValue(args: string): { key: string; value: string } {
  const trimmed = args.trim();
  const named = trimmed.match(/^key=(\S+)\s*([\s\S]*)$/);
  if (named) {
    return { key: named[1], value: named[2].trim() };
  }
  const spaceIdx = trimmed.indexOf(' ');
  if (spaceIdx < 0) return { key: trimmed, value: '' };
  return { key: trimmed.slice(0, spaceIdx), value: trimmed.slice(spaceIdx + 1).trim() };
}

/**
 * Splits a STscript pipeline by unquoted `|` and executes each command sequentially,
 * passing `{{pipe}}` between stages.
 */
export async function executeStScript(rawScript: string): Promise<ScriptExecutionResult> {
  const stages = rawScript
    .split(/\s*\|\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  let pipe = '';
  let toast: string | undefined;

  for (const stage of stages) {
    const expanded = stage.replace(/\{\{pipe\}\}/gi, pipe);
    if (!expanded.startsWith('/')) {
      pipe = expanded;
      continue;
    }

    const spaceIdx = expanded.indexOf(' ');
    const cmd = (spaceIdx < 0 ? expanded : expanded.slice(0, spaceIdx)).toLowerCase();
    const args = spaceIdx < 0 ? '' : expanded.slice(spaceIdx + 1).trim();

    const state = useAppStore.getState();
    const chatId = state.activeChat?.id;

    switch (cmd) {
      case '/echo': {
        pipe = args || pipe;
        toast = pipe;
        break;
      }
      case '/help': {
        toast = SLASH_COMMANDS_CATALOG.map((c) => c.name).join('  ');
        pipe = toast;
        break;
      }
      case '/setvar': {
        if (!chatId) throw new Error('No active chat for /setvar');
        const { key, value } = parseKeyAndValue(args);
        const cur = await m2Api.getChatVars(chatId);
        const next = setNestedPath(cur, key, value || pipe);
        await m2Api.putChatVars(chatId, next);
        pipe = value || pipe;
        break;
      }
      case '/getvar': {
        if (!chatId) throw new Error('No active chat for /getvar');
        const cur = await m2Api.getChatVars(chatId);
        const val = getNestedPath(cur, args.replace(/^key=/, '').trim());
        pipe = typeof val === 'string' ? val : JSON.stringify(val ?? '');
        break;
      }
      case '/addvar': {
        if (!chatId) throw new Error('No active chat for /addvar');
        const { key, value } = parseKeyAndValue(args);
        const cur = await m2Api.getChatVars(chatId);
        const prev = getNestedPath(cur, key);
        const numPrev = Number(prev ?? 0);
        const numAdd = Number(value || pipe);
        const nextVal =
          !Number.isNaN(numPrev) && !Number.isNaN(numAdd)
            ? numPrev + numAdd
            : `${String(prev ?? '')}${value || pipe}`;
        const next = setNestedPath(cur, key, nextVal);
        await m2Api.putChatVars(chatId, next);
        pipe = String(nextVal);
        break;
      }
      case '/flushvar': {
        if (!chatId) throw new Error('No active chat for /flushvar');
        const key = args.replace(/^key=/, '').trim();
        const cur = await m2Api.getChatVars(chatId);
        const copy = { ...cur };
        delete copy[key];
        await m2Api.putChatVars(chatId, copy);
        pipe = '';
        break;
      }
      case '/setglobalvar': {
        const { key, value } = parseKeyAndValue(args);
        const cur = await m2Api.getGlobalVars();
        const next = setNestedPath(cur, key, value || pipe);
        await m2Api.putGlobalVars(next);
        pipe = value || pipe;
        break;
      }
      case '/getglobalvar': {
        const cur = await m2Api.getGlobalVars();
        const val = getNestedPath(cur, args.replace(/^key=/, '').trim());
        pipe = typeof val === 'string' ? val : JSON.stringify(val ?? '');
        break;
      }
      case '/send': {
        if (!chatId) throw new Error('No active chat for /send');
        const text = args || pipe;
        const userName =
          state.personas.find((p) => p.id === state.activePersonaId)?.name ||
          state.activeChat?.header.user_name ||
          'User';
        await api.appendMessage(chatId, { role: 'user', name: userName, content: text });
        await state.openChat(chatId);
        pipe = text;
        break;
      }
      case '/sys': {
        if (!chatId) throw new Error('No active chat for /sys');
        const text = args || pipe;
        await api.appendMessage(chatId, { role: 'system', name: 'System', content: text });
        await state.openChat(chatId);
        pipe = text;
        break;
      }
      case '/trigger': {
        await state.runGenerate('normal');
        break;
      }
      case '/continue': {
        await state.runGenerate('continue');
        break;
      }
      case '/regen': {
        await state.runGenerate('regenerate');
        break;
      }
      case '/impersonate': {
        await state.runGenerate('impersonate');
        break;
      }
      case '/hide':
      case '/unhide': {
        if (!chatId) throw new Error('No active chat');
        const idx = Number(args.trim());
        const target = state.activeChat?.messages.find((m) => m.mes_index === idx);
        if (target) {
          await api.patchMessage(target.id, { is_hidden: cmd === '/hide' });
          await state.openChat(chatId);
        }
        break;
      }
      case '/branch': {
        if (!chatId || !state.activeChat) throw new Error('No active chat');
        const lastIdx =
          state.activeChat.messages[state.activeChat.messages.length - 1]?.mes_index ?? 0;
        const branched = await m2Api.branchChat(chatId, lastIdx, args || undefined);
        await state.refreshChats();
        await state.openChat(branched.id);
        toast = `Branched: ${branched.title}`;
        break;
      }
      default: {
        const customHandler = getCustomSlashHandler(cmd);
        if (customHandler) {
          const namedArgs: Record<string, string> = {};
          const restTokens: string[] = [];
          for (const token of args.split(/\s+/).filter(Boolean)) {
            const eq = token.indexOf('=');
            if (eq > 0 && !token.startsWith('=')) {
              namedArgs[token.slice(0, eq)] = token.slice(eq + 1);
            } else {
              restTokens.push(token);
            }
          }
          const valueArg = restTokens.join(' ') || pipe;
          const result = await customHandler(namedArgs, valueArg);
          if (result !== undefined && result !== null) {
            pipe = typeof result === 'string' ? result : JSON.stringify(result);
          }
        } else {
          toast = `Unknown command: ${cmd}`;
        }
      }
    }
  }

  return { output: pipe, toast };
}
