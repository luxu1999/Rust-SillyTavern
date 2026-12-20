import { useEffect, useRef, useState } from 'react';
import { Wifi, WifiOff, Download, Upload, Copy, RefreshCw, Loader2 } from 'lucide-react';
import { m5Api, type LanSyncStatus, type SyncImportSummary } from '@/api/m5Client';
import { StatusBanner, type InlineFeedback } from '@/components/StatusBanner';
import { useAppStore } from '@/stores/appStore';
import { useM2Store } from '@/stores/m2Store';
import { useM3Store } from '@/stores/m3Store';
import { useUiStore } from '@/stores/uiStore';

export function LanSyncSection() {
  const locale = useUiStore((s) => s.locale);
  const zh = locale === 'zh-CN';

  const bootstrapAll = useAppStore((s) => s.bootstrapAll);
  const bootstrapM2 = useM2Store((s) => s.bootstrapM2);
  const bootstrapM3 = useM3Store((s) => s.bootstrapM3);
  const showToast = useM2Store((s) => s.showToast);

  const [status, setStatus] = useState<LanSyncStatus>({
    running: false,
    lan_ip: null,
    port: null,
    url: null,
    pin: null,
  });
  const [peerUrl, setPeerUrl] = useState('');
  const [peerPin, setPeerPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<InlineFeedback | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void m5Api.getLanStatus().then(setStatus).catch(() => {});
  }, []);

  const refreshEverything = async () => {
    await Promise.all([bootstrapAll(), bootstrapM2(), bootstrapM3()]);
  };

  const formatSummary = (s: SyncImportSummary) =>
    zh
      ? `同步完成：角色卡 ${s.characters}、世界书 ${s.worldbooks}、预设 ${s.presets}、主题 ${s.themes}、正则 ${s.regex_scripts}、聊天新增 ${s.chats_imported}（跳过重复 ${s.chats_skipped}）`
      : `Synced: ${s.characters} chars, ${s.worldbooks} lore, ${s.presets} presets, ${s.themes} themes, ${s.chats_imported} chats (+${s.chats_skipped} skipped)`;

  const handleToggleLan = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      if (status.running) {
        await m5Api.stopLanSync();
        setStatus({ running: false, lan_ip: null, port: null, url: null, pin: null });
        showToast(zh ? '已关闭局域网 Wi-Fi 互传服务' : 'LAN Sync stopped', 'info');
      } else {
        const next = await m5Api.startLanSync();
        setStatus(next);
        showToast(
          zh ? `局域网同步已启动：${next.url}（PIN: ${next.pin}）` : `LAN Sync started: ${next.url}`,
          'success',
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: msg });
      showToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePullPeer = async () => {
    if (!peerUrl.trim() || !peerPin.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const summary = await m5Api.pullFromPeer(peerUrl, peerPin);
      await refreshEverything();
      const msg = formatSummary(summary);
      setFeedback({ kind: 'success', text: msg });
      showToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: msg });
      showToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleImportBundleFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setFeedback(null);
    try {
      const raw = await file.text();
      const summary = await m5Api.importBundleRaw(raw);
      await refreshEverything();
      const msg = formatSummary(summary);
      setFeedback({ kind: 'success', text: msg });
      showToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: msg });
      showToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-card-bg)] p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--SmartThemeBodyColor)]">
          <Wifi className="h-3.5 w-3.5 text-[var(--rst-accent)]" />
          {zh ? 'PC ↔ Android 局域网 Wi-Fi 互传同步' : 'PC ↔ Android LAN Wi-Fi Sync'}
        </span>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleToggleLan()}
          className={[
            'inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium',
            status.running
              ? 'bg-red-500/80 text-white hover:bg-red-500'
              : 'bg-[var(--rst-accent)] text-slate-950 hover:brightness-110',
          ].join(' ')}
        >
          {status.running ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
          {status.running ? (zh ? '停止共享' : 'Stop') : zh ? '开启本机共享' : 'Start Host'}
        </button>
      </div>

      {status.running && status.url && (
        <div className="space-y-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs font-semibold text-emerald-300">{status.url}</span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(status.url ?? '');
                showToast(zh ? '已复制同步地址' : 'Copied URL', 'success');
              }}
              className="inline-flex items-center gap-1 rounded border border-emerald-400/40 px-2 py-0.5 text-[11px] text-emerald-200 hover:bg-emerald-500/20"
            >
              <Copy className="h-3 w-3" /> {zh ? '复制' : 'Copy'}
            </button>
          </div>
          <div className="text-[11px] text-emerald-200">
            {zh ? '6 位配对码 (PIN)：' : '6-Digit PIN: '}
            <strong className="font-mono text-sm tracking-widest">{status.pin}</strong>
          </div>
          <p className="text-[10px] text-[var(--rst-muted)]">
            {zh
              ? '同一 Wi-Fi 下，在手机端输入上方地址与配对码即可一键同步；或用手机浏览器直接打开该网址互传（严格不含 API Key）。'
              : 'On another device on the same Wi-Fi, enter the URL & PIN below or open the URL in a mobile browser.'}
          </p>
        </div>
      )}

      {/* Pull from remote PC / Android device */}
      <div className="space-y-1.5 border-t border-[var(--SmartThemeBorderColor)] pt-2">
        <div className="text-[11px] font-medium text-[var(--rst-muted)]">
          {zh ? '从另一台设备（如 PC 端）一键拉取同步：' : 'Pull from Peer Device:'}
        </div>
        <div className="flex flex-col gap-1.5 sm:flex-row">
          <input
            value={peerUrl}
            onChange={(e) => setPeerUrl(e.target.value)}
            placeholder="http://192.168.1.100:54321"
            className="flex-1 rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 font-mono text-[11px]"
          />
          <input
            value={peerPin}
            onChange={(e) => setPeerPin(e.target.value)}
            placeholder="6位PIN"
            maxLength={6}
            className="w-full rounded border border-[var(--SmartThemeBorderColor)] bg-[var(--rst-input-bg)] px-2 py-1 font-mono text-[11px] sm:w-24"
          />
          <button
            type="button"
            disabled={!peerUrl.trim() || !peerPin.trim() || busy}
            onClick={() => void handlePullPeer()}
            className="inline-flex items-center justify-center gap-1 rounded bg-[var(--rst-accent)] px-3 py-1 font-medium text-slate-950 disabled:opacity-40"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            {zh ? '拉取同步' : 'Pull'}
          </button>
        </div>
      </div>

      {/* Offline Full Bundle Export / Import (Android SAF compatible) */}
      <div className="flex flex-wrap gap-1.5 border-t border-[var(--SmartThemeBorderColor)] pt-2">
        <a
          href="/api/sync/bundle"
          className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-white/5 px-2.5 py-1 hover:border-[var(--rst-accent)]"
        >
          <Download className="h-3.5 w-3.5" /> {zh ? '导出全量同步包 (.json)' : 'Export Bundle'}
        </a>
        <button
          type="button"
          disabled={busy}
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center gap-1 rounded border border-[var(--SmartThemeBorderColor)] bg-white/5 px-2.5 py-1 hover:border-[var(--rst-accent)]"
        >
          <Upload className="h-3.5 w-3.5" /> {zh ? '导入全量同步包' : 'Import Bundle'}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            void handleImportBundleFile(f);
          }}
        />
      </div>

      <StatusBanner feedback={feedback} onDismiss={() => setFeedback(null)} />
    </div>
  );
}
