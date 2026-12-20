import { useState } from 'react';
import { Sparkles, Trash2, Users, Layout, RefreshCw, Plus } from 'lucide-react';
import { m4Api, type DataMaidReport } from '@/api/m4Client';
import { useM2Store } from '@/stores/m2Store';
import { useM4Store } from '@/stores/m4Store';
import { useUiStore } from '@/stores/uiStore';

export function M4SettingsSections() {
  const locale = useUiStore((s) => s.locale);
  const zh = locale === 'zh-CN';
  const showToast = useM2Store((s) => s.showToast);

  const movingUi = useM4Store((s) => s.movingUi);
  const setMovingUi = useM4Store((s) => s.setMovingUi);
  const users = useM4Store((s) => s.users);
  const activeUserHandle = useM4Store((s) => s.activeUserHandle);
  const refreshUsers = useM4Store((s) => s.refreshUsers);
  const setActiveUserHandle = useM4Store((s) => s.setActiveUserHandle);

  const [maidReport, setMaidReport] = useState<DataMaidReport | null>(null);
  const [maidBusy, setMaidBusy] = useState(false);

  const [newHandle, setNewHandle] = useState('');
  const [newDisplay, setNewDisplay] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const runScan = async () => {
    setMaidBusy(true);
    try {
      setMaidReport(await m4Api.scanDataMaid());
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setMaidBusy(false);
    }
  };

  const runClean = async () => {
    setMaidBusy(true);
    try {
      const res = await m4Api.cleanDataMaid({
        clean_thumbnails: true,
        clean_avatars: true,
        clean_old_backups: true,
        vacuum_db: true,
      });
      setMaidReport(await m4Api.scanDataMaid());
      showToast(
        zh
          ? `Data Maid 清理完成：释放 ${(res.freed_bytes / 1024).toFixed(1)} KB，数据库已 VACUUM`
          : `Cleaned ${(res.freed_bytes / 1024).toFixed(1)} KB & VACUUMed DB`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setMaidBusy(false);
    }
  };

  return (
    <div className="space-y-4 text-xs">
      {/* MovingUI Layout Presets */}
      <div className="space-y-2.5 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
          <Layout className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
          {zh ? 'MovingUI 布局与气泡风格' : 'MovingUI & Bubble Style'}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[11px] text-[var(--rst-muted)]">
              {zh ? '聊天舞台对齐' : 'Chat Stage Alignment'}
            </span>
            <select
              value={movingUi.stageAlign}
              onChange={(e) =>
                void setMovingUi({ stageAlign: e.target.value as 'center' | 'left' | 'right' })
              }
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-2 py-1"
            >
              <option value="center">{zh ? '居中（经典酒馆）' : 'Center (Classic)'}</option>
              <option value="left">{zh ? '靠左（留右立绘区）' : 'Left'}</option>
              <option value="right">{zh ? '靠右（留左立绘区）' : 'Right'}</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-[var(--rst-muted)]">
              {zh ? '消息气泡模式' : 'Message Bubble Style'}
            </span>
            <select
              value={movingUi.bubbleStyle}
              onChange={(e) =>
                void setMovingUi({
                  bubbleStyle: e.target.value as 'default' | 'flat' | 'document',
                })
              }
              className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-slate-900 px-2 py-1"
            >
              <option value="default">{zh ? '默认卡片式' : 'Default Cards'}</option>
              <option value="flat">{zh ? '扁平流式 (Flat)' : 'Flat'}</option>
              <option value="document">{zh ? '小说文档模式 (Document)' : 'Document'}</option>
            </select>
          </label>
        </div>
      </div>

      {/* Data Maid */}
      <div className="space-y-2.5 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
            <Sparkles className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
            {zh ? 'Data Maid 数据清理体检' : 'Data Maid Storage Cleaner'}
          </span>
          <div className="flex gap-1.5">
            <button
              type="button"
              disabled={maidBusy}
              onClick={() => void runScan()}
              className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-white/5 px-2.5 py-1 hover:bg-white/10"
            >
              <RefreshCw className={`h-3 w-3 ${maidBusy ? 'animate-spin' : ''}`} />
              {zh ? '扫描' : 'Scan'}
            </button>
            <button
              type="button"
              disabled={maidBusy}
              onClick={() => void runClean()}
              className="rounded bg-[var(--rst-accent)] px-2.5 py-1 font-medium text-slate-950 disabled:opacity-40"
            >
              {zh ? '一键清理 + VACUUM' : 'Clean + VACUUM'}
            </button>
          </div>
        </div>
        {maidReport && (
          <div className="grid grid-cols-2 gap-1.5 rounded border border-white/10 bg-black/25 p-2 text-[11px] text-[var(--SmartThemeEmColor)]">
            <div>SQLite DB: <strong>{(maidReport.db_size_bytes / 1024).toFixed(1)} KB</strong></div>
            <div>{zh ? '向量切片' : 'Vector Chunks'}: <strong>{maidReport.vector_chunks}</strong></div>
            <div>{zh ? '孤儿缩略图' : 'Orphan Thumbs'}: <strong>{maidReport.orphan_thumbnails.length}</strong></div>
            <div>{zh ? '孤儿头像' : 'Orphan Avatars'}: <strong>{maidReport.orphan_avatars.length}</strong></div>
            <div>{zh ? '备份文件' : 'Backups'}: <strong>{maidReport.backup_files}</strong></div>
            <div>{zh ? '图库文件' : 'Gallery'}: <strong>{maidReport.gallery_files}</strong></div>
          </div>
        )}
      </div>

      {/* Multi-User Mode */}
      <div className="space-y-2 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-black/20 p-3">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
          <Users className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
          {zh ? `多用户账户管理 (${users.length})` : `Multi-User Accounts (${users.length})`}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          <input
            value={newHandle}
            onChange={(e) => setNewHandle(e.target.value)}
            placeholder={zh ? '账号 ID' : 'handle'}
            className="rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
          />
          <input
            value={newDisplay}
            onChange={(e) => setNewDisplay(e.target.value)}
            placeholder={zh ? '显示名称' : 'Display name'}
            className="rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
          />
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder={zh ? '密码（可选）' : 'Password'}
            className="rounded border border-[var(--SmartThemeBorderColor)] bg-black/30 px-2 py-1"
          />
        </div>
        <button
          type="button"
          disabled={!newHandle.trim()}
          onClick={async () => {
            try {
              const u = await m4Api.createUser({
                handle: newHandle,
                display_name: newDisplay,
                password: newPassword,
                is_admin: users.length === 0,
              });
              setNewHandle('');
              setNewDisplay('');
              setNewPassword('');
              await refreshUsers();
              setActiveUserHandle(u.handle);
              showToast(zh ? `已创建用户：${u.display_name}` : `Created user ${u.display_name}`, 'success');
            } catch (err) {
              showToast(err instanceof Error ? err.message : String(err), 'error');
            }
          }}
          className="inline-flex items-center gap-1 rounded bg-[var(--rst-accent)] px-2.5 py-1 font-medium text-slate-950 disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" /> {zh ? '添加本地用户' : 'Add User'}
        </button>
        {users.length > 0 && (
          <div className="space-y-1 pt-1">
            {users.map((u) => (
              <div
                key={u.id}
                className="flex items-center justify-between rounded border border-white/10 bg-black/25 px-2.5 py-1"
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveUserHandle(u.handle);
                    showToast(zh ? `已切换本地用户：${u.display_name}` : `Switched to ${u.display_name}`, 'info');
                  }}
                  className="text-left"
                >
                  <span className="font-medium text-[var(--SmartThemeBodyColor)]">
                    {u.display_name}
                  </span>{' '}
                  <span className="font-mono text-[10px] text-[var(--rst-muted)]">
                    @{u.handle}
                    {u.is_admin ? ' · Admin' : ''}
                    {activeUserHandle === u.handle ? (zh ? ' · 当前' : ' · Active') : ''}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await m4Api.deleteUser(u.id);
                    await refreshUsers();
                  }}
                  className="rounded p-1 text-[var(--rst-muted)] hover:text-red-300"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
