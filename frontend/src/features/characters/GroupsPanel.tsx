import { useState } from 'react';
import {
  Users,
  Plus,
  Edit3,
  Trash2,
  Save,
  ArrowLeft,
  Volume2,
  VolumeX,
  MessageSquarePlus,
} from 'lucide-react';
import { m3Api, type StoredGroup } from '@/api/m3Client';
import { useAppStore } from '@/stores/appStore';
import { useM3Store } from '@/stores/m3Store';
import { useUiStore } from '@/stores/uiStore';

export function GroupsPanel() {
  const locale = useUiStore((s) => s.locale);
  const closeDrawer = useUiStore((s) => s.closeDrawer);
  const zh = locale === 'zh-CN';

  const characters = useAppStore((s) => s.characters);
  const openGroupChat = useAppStore((s) => s.openGroupChat);
  const groups = useM3Store((s) => s.groups);
  const refreshGroups = useM3Store((s) => s.refreshGroups);

  const [editing, setEditing] = useState<StoredGroup | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const startCreate = () => {
    setEditing({
      id: '',
      name: zh ? '新建群聊' : 'New Group Chat',
      members: characters.slice(0, 2).map((c) => c.id),
      muted: [],
      activation_strategy: 0,
      allow_self_responses: false,
      description: '',
    });
    setNotice(null);
  };

  const toggleMember = (charId: string) => {
    if (!editing) return;
    const exists = editing.members.includes(charId);
    const members = exists
      ? editing.members.filter((id) => id !== charId)
      : [...editing.members, charId];
    const muted = exists ? editing.muted.filter((id) => id !== charId) : editing.muted;
    setEditing({ ...editing, members, muted });
  };

  const toggleMuted = (charId: string) => {
    if (!editing) return;
    const muted = editing.muted.includes(charId)
      ? editing.muted.filter((id) => id !== charId)
      : [...editing.muted, charId];
    setEditing({ ...editing, muted });
  };

  const handleSave = async () => {
    if (!editing) return;
    if (editing.members.length === 0) {
      setNotice(zh ? '请至少选择 1 位群聊角色' : 'Select at least 1 character');
      return;
    }
    await m3Api.upsertGroup(editing);
    await refreshGroups();
    setEditing(null);
    setNotice(zh ? '群聊已保存' : 'Group saved');
  };

  if (editing) {
    return (
      <div className="space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setEditing(null)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--SmartThemeBorderColor)] px-2.5 py-1 text-[var(--SmartThemeEmColor)] hover:bg-white/10"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {zh ? '返回列表' : 'Back'}
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1 rounded-md bg-[var(--rst-accent)] px-3 py-1 font-medium text-slate-950 hover:brightness-110"
          >
            <Save className="h-3.5 w-3.5" /> {zh ? '保存群聊' : 'Save Group'}
          </button>
        </div>

        <label className="block space-y-1">
          <span className="text-[var(--rst-muted)]">{zh ? '群聊名称' : 'Group Name'}</span>
          <input
            value={editing.name}
            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
            className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2.5 py-1.5 text-sm"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[var(--rst-muted)]">{zh ? '发言触发策略' : 'Activation Strategy'}</span>
          <select
            value={editing.activation_strategy}
            onChange={(e) =>
              setEditing({ ...editing, activation_strategy: Number(e.target.value) })
            }
            className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-2.5 py-1.5"
          >
            <option value={0}>
              {zh ? '自然触发（按消息提及优先，否则轮流）' : 'Natural (Mention priority, then round-robin)'}
            </option>
            <option value={1}>{zh ? '列表顺序轮流 (Round-Robin)' : 'List Order (Round-Robin)'}</option>
            <option value={2}>{zh ? '手动点击角色发言 (Manual)' : 'Manual Selection'}</option>
          </select>
        </label>

        <label className="flex cursor-pointer items-center gap-2 text-[11px]">
          <input
            type="checkbox"
            checked={editing.allow_self_responses}
            onChange={(e) => setEditing({ ...editing, allow_self_responses: e.target.checked })}
          />
          <span>{zh ? '允许同一角色连续回复' : 'Allow self-responses'}</span>
        </label>

        <label className="block space-y-1">
          <span className="text-[var(--rst-muted)]">{zh ? '群聊简介（可选）' : 'Description (optional)'}</span>
          <textarea
            rows={2}
            value={editing.description}
            onChange={(e) => setEditing({ ...editing, description: e.target.value })}
            className="w-full rounded-md border border-[var(--SmartThemeBorderColor)] bg-black/30 p-2"
          />
        </label>

        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-[var(--rst-muted)]">
            {zh
              ? `选择群成员（已选 ${editing.members.length} 人）`
              : `Select Members (${editing.members.length})`}
          </div>
          {characters.length === 0 ? (
            <div className="rounded border border-dashed border-[var(--SmartThemeBorderColor)] p-3 text-center text-[var(--rst-muted)]">
              {zh ? '请先导入或创建角色卡。' : 'Import or create characters first.'}
            </div>
          ) : (
            <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
              {characters.map((ch) => {
                const inGroup = editing.members.includes(ch.id);
                const isMuted = editing.muted.includes(ch.id);
                return (
                  <div
                    key={ch.id}
                    className={[
                      'flex items-center justify-between rounded-md border px-2 py-1.5',
                      inGroup
                        ? 'border-[var(--rst-accent)]/60 bg-[var(--rst-accent-soft)]'
                        : 'border-[var(--SmartThemeBorderColor)] bg-black/20',
                    ].join(' ')}
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={inGroup}
                        onChange={() => toggleMember(ch.id)}
                      />
                      <span className="truncate font-medium text-[var(--SmartThemeBodyColor)]">
                        {ch.name}
                      </span>
                    </label>
                    {inGroup && (
                      <button
                        type="button"
                        title={isMuted ? (zh ? '已静音（点击恢复）' : 'Muted') : (zh ? '点击静音' : 'Mute')}
                        onClick={() => toggleMuted(ch.id)}
                        className={[
                          'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px]',
                          isMuted
                            ? 'bg-red-500/20 text-red-300'
                            : 'text-[var(--rst-muted)] hover:bg-white/10',
                        ].join(' ')}
                      >
                        {isMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                        {isMuted ? (zh ? '静音' : 'Muted') : (zh ? '发言' : 'Active')}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {notice && <div className="text-[11px] text-amber-300">{notice}</div>}
      </div>
    );
  }

  return (
    <div className="space-y-3 text-xs">
      <div className="flex items-center justify-between">
        <span className="text-[var(--rst-muted)]">
          {zh ? '多角色同屏互动，支持点名与轮流发言' : 'Multi-character group chats'}
        </span>
        <button
          type="button"
          onClick={startCreate}
          className="inline-flex items-center gap-1 rounded-md bg-[var(--rst-accent)] px-3 py-1.5 font-medium text-slate-950 hover:brightness-110"
        >
          <Plus className="h-3.5 w-3.5" /> {zh ? '新建群聊' : 'New Group'}
        </button>
      </div>

      {notice && (
        <div className="rounded-md border border-[var(--SmartThemeBorderColor)] bg-black/25 px-2.5 py-1.5 text-[11px] text-[var(--SmartThemeEmColor)]">
          {notice}
        </div>
      )}

      {groups.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--SmartThemeBorderColor)] p-6 text-center text-[var(--rst-muted)]">
          {zh
            ? '暂无群聊，点击「新建群聊」组合多个角色卡。'
            : 'No groups yet. Click "New Group" to combine character cards.'}
        </div>
      ) : (
        <div className="space-y-2">
          {groups.map((g) => {
            const memberNames = g.members
              .map((mid) => characters.find((c) => c.id === mid)?.name)
              .filter((x): x is string => Boolean(x));
            return (
              <div
                key={g.id}
                className="flex items-center gap-2.5 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-2.5 transition hover:border-[var(--rst-accent)]/60 hover:bg-white/[0.04]"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-accent-soft)] text-[var(--rst-accent)]">
                  <Users className="h-4 w-4" />
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await openGroupChat(g.id);
                    closeDrawer();
                  }}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-semibold text-[var(--SmartThemeBodyColor)]">
                      {g.name}
                    </span>
                    <span className="rounded bg-white/10 px-1.5 py-0.2 text-[10px] text-[var(--rst-muted)]">
                      {g.members.length} {zh ? '人' : 'chars'}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[var(--rst-muted)]">
                    {memberNames.length > 0
                      ? memberNames.join(' · ')
                      : zh
                        ? '无有效成员'
                        : 'No active members'}
                  </div>
                </button>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    title={zh ? '进入群聊' : 'Open group chat'}
                    onClick={async () => {
                      await openGroupChat(g.id);
                      closeDrawer();
                    }}
                    className="rounded p-1.5 text-[var(--rst-accent)] hover:bg-white/10"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title={zh ? '编辑群聊' : 'Edit group'}
                    onClick={() => setEditing(g)}
                    className="rounded p-1.5 text-[var(--rst-muted)] hover:bg-white/10 hover:text-[var(--SmartThemeBodyColor)]"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title={zh ? '删除群聊' : 'Delete group'}
                    onClick={async () => {
                      await m3Api.deleteGroup(g.id);
                      await refreshGroups();
                    }}
                    className="rounded p-1.5 text-[var(--rst-muted)] hover:bg-red-500/20 hover:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
