import React, { useState } from 'react';
import {
  FolderOpen,
  Sun,
  Moon,
  Monitor,
  Shield,
  KeyRound,
  Trash2,
  RefreshCw,
  DownloadCloud,
  Copy,
  CheckCircle2,
  AlertCircle,
  Loader2,
  LogIn,
} from 'lucide-react';
import type {
  AppSettings,
  EngineHealth,
  PlatformAuthState,
  PlatformId,
  ThemeMode,
} from '@shared/types';
import { PlatformBadge } from '../components/PlatformBadge';
import { formatDateTime } from '../utils/mediaUrl';

interface SettingsViewProps {
  settings: AppSettings;
  engineHealth: EngineHealth | null;
  authStates: PlatformAuthState[];
  appVersion: string;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onAuthChanged: (states: PlatformAuthState[]) => void;
  onEngineHealthChanged: (health: EngineHealth) => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  engineHealth,
  authStates,
  appVersion,
  onUpdateSettings,
  onAuthChanged,
  onEngineHealthChanged,
  onToast,
}) => {
  const [proxyInput, setProxyInput] = useState(settings.proxyUrl || '');
  const [authBusy, setAuthBusy] = useState<PlatformId | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updatingYtDlp, setUpdatingYtDlp] = useState(false);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<{
    currentVersion: string;
    latestVersion: string;
    hasUpdate: boolean;
  } | null>(null);

  const handlePickDir = async () => {
    const dir = await window.lumifetch.pickDownloadDir();
    if (dir) {
      await onUpdateSettings({ downloadDir: dir });
      onToast('success', `默认下载目录已更改为：${dir}`);
    }
  };

  const handlePlatformLogin = async (platform: PlatformId) => {
    setAuthBusy(platform);
    try {
      const updated = await window.lumifetch.openPlatformLogin(platform);
      const next = await window.lumifetch.listAuthStates();
      onAuthChanged(next);
      if (updated.signedIn) {
        onToast('success', `${updated.displayName} 本地授权成功（已保存 ${updated.cookieCount} 项本地会话）`);
      } else {
        onToast('info', '登录窗口已关闭，未检测到新的登录凭证');
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      setAuthBusy(null);
    }
  };

  const handleClearAuth = async (platform: PlatformId) => {
    setAuthBusy(platform);
    try {
      await window.lumifetch.clearPlatformAuth(platform);
      const next = await window.lumifetch.listAuthStates();
      onAuthChanged(next);
      onToast('info', '已彻底清除该平台的本地授权数据');
    } finally {
      setAuthBusy(null);
    }
  };

  const handleRecheckHealth = async () => {
    setCheckingHealth(true);
    try {
      const health = await window.lumifetch.getEngineHealth();
      onEngineHealthChanged(health);
      onToast('success', '本地依赖组件检测完成');
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const res = await window.lumifetch.checkYtDlpUpdate();
      setUpdateInfo(res);
      if (res.hasUpdate) {
        onToast('info', `发现 yt-dlp 官方新版本：${res.latestVersion}（当前 ${res.currentVersion}）`);
      } else {
        onToast('success', `yt-dlp 已是最新官方版本（${res.currentVersion}）`);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleUpdateYtDlp = async () => {
    setUpdatingYtDlp(true);
    try {
      const res = await window.lumifetch.updateYtDlp();
      const health = await window.lumifetch.getEngineHealth();
      onEngineHealthChanged(health);
      setUpdateInfo({ currentVersion: res.version, latestVersion: res.version, hasUpdate: false });
      onToast('success', `yt-dlp 已更新至 ${res.version}`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      setUpdatingYtDlp(false);
    }
  };

  const handleCopyDiagLog = async () => {
    const log = await window.lumifetch.getDiagnosticLog();
    await window.lumifetch.writeClipboardText(log);
    onToast('success', '已复制脱敏后的运行诊断日志（不含用户名与凭证）');
  };

  const components = engineHealth
    ? [engineHealth.ytdlp, engineHealth.ffmpeg, engineHealth.ffprobe]
    : [];

  return (
    <div className="h-full overflow-y-auto px-8 py-6">
      <div className="max-w-4xl mx-auto space-y-6 pb-10">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight">设置与引擎维护</h1>
          <p className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
            配置下载目录、外观主题、可选本地账号授权及底层开源引擎更新。
          </p>
        </div>

        {/* Section 1: Appearance & Storage */}
        <section className="lumi-surface rounded-2xl p-5 space-y-4">
          <h2 className="text-[14px] font-semibold">外观与存储路径</h2>

          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div>
              <div className="text-[13px] font-medium">界面主题</div>
              <div className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                默认深色 Obsidian 护眼主题，支持一键切换浅色或跟随系统
              </div>
            </div>
            <div
              className="inline-flex p-1 rounded-xl"
              style={{ backgroundColor: 'var(--bg-well)', border: '1px solid var(--border-hairline)' }}
            >
              {(
                [
                  { id: 'dark', label: '深色', icon: Moon },
                  { id: 'light', label: '浅色', icon: Sun },
                  { id: 'system', label: '跟随系统', icon: Monitor },
                ] as Array<{ id: ThemeMode; label: string; icon: React.FC<{ className?: string }> }>
              ).map((t) => {
                const Icon = t.icon;
                const active = settings.theme === t.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => void onUpdateSettings({ theme: t.id })}
                    className="px-3 py-1.5 rounded-lg text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
                    style={{
                      backgroundColor: active ? 'var(--bg-nav-active)' : 'transparent',
                      color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                      boxShadow: active ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                    }}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-3 space-y-2" style={{ borderTop: '1px solid var(--border-hairline)' }}>
            <div className="text-[13px] font-medium">默认下载目录</div>
            <div className="flex items-center gap-2">
              <div className="lumi-well rounded-lg px-3 py-2 text-[12.5px] font-mono-code flex-1 truncate select-text">
                {settings.downloadDir}
              </div>
              <button
                onClick={() => void handlePickDir()}
                className="lumi-btn-secondary px-3 py-2 rounded-lg text-[12px] cursor-pointer"
              >
                更改目录
              </button>
              <button
                onClick={() => void window.lumifetch.openPath(settings.downloadDir)}
                className="lumi-btn-secondary px-3 py-2 rounded-lg text-[12px] flex items-center gap-1 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>打开</span>
              </button>
            </div>
          </div>

          <div
            className="pt-3 flex items-center justify-between"
            style={{ borderTop: '1px solid var(--border-hairline)' }}
          >
            <div>
              <div className="text-[13px] font-medium">关闭主窗口时最小化到系统托盘</div>
              <div className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                后台继续执行下载队列，可在右下角托盘右键退出软件
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.closeToTray}
              onClick={() => void onUpdateSettings({ closeToTray: !settings.closeToTray })}
              className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer"
              style={{
                backgroundColor: settings.closeToTray ? 'var(--accent)' : 'var(--bg-surface-hover)',
                border: '1px solid var(--border-strong)',
              }}
            >
              <span
                className="inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform"
                style={{
                  transform: settings.closeToTray ? 'translateX(17px)' : 'translateX(2px)',
                }}
              />
            </button>
          </div>
        </section>

        {/* Section 2: Download Preferences & Proxy */}
        <section className="lumi-surface rounded-2xl p-5 space-y-4">
          <h2 className="text-[14px] font-semibold">下载偏好与网络</h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="text-[12.5px] font-medium">默认画质封装模式</div>
              <select
                value={settings.defaultQualityMode}
                onChange={(e) =>
                  void onUpdateSettings({
                    defaultQualityMode: e.target.value as 'original' | 'compatible',
                  })
                }
                className="w-full lumi-input rounded-lg px-3 py-2 text-[12.5px] cursor-pointer"
              >
                <option value="original">原始质量（最高画质原流输出 MP4）</option>
                <option value="compatible">剪辑兼容（优先 H.264 + AAC）</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="text-[12.5px] font-medium">最大同时下载任务数</div>
              <select
                value={settings.maxConcurrent}
                onChange={(e) => void onUpdateSettings({ maxConcurrent: Number(e.target.value) })}
                className="w-full lumi-input rounded-lg px-3 py-2 text-[12.5px] cursor-pointer"
              >
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n} 个并发任务
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="text-[12.5px] font-medium">网络波动自动重试次数</div>
              <select
                value={settings.retryCount}
                onChange={(e) => void onUpdateSettings({ retryCount: Number(e.target.value) })}
                className="w-full lumi-input rounded-lg px-3 py-2 text-[12.5px] cursor-pointer"
              >
                {[0, 1, 2, 3, 5].map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? '不自动重试' : `最多重试 ${n} 次`}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="text-[12.5px] font-medium">可选本地代理（留空自动跟随系统代理）</div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={proxyInput}
                  onChange={(e) => setProxyInput(e.target.value)}
                  placeholder={
                    engineHealth?.detectedSystemProxy
                      ? `自动使用系统代理：${engineHealth.detectedSystemProxy}`
                      : '留空自动跟随系统代理，例如 http://127.0.0.1:7890'
                  }
                  className="flex-1 lumi-input rounded-lg px-3 py-1.5 text-[12.5px] font-mono-code select-text"
                />
                <button
                  onClick={async () => {
                    await onUpdateSettings({ proxyUrl: proxyInput.trim() });
                    onToast(
                      'success',
                      proxyInput.trim()
                        ? '手动代理设置已保存'
                        : engineHealth?.detectedSystemProxy
                          ? `已切换为自动跟随系统代理（${engineHealth.detectedSystemProxy}）`
                          : '已切换为自动跟随系统代理',
                    );
                  }}
                  className="lumi-btn-secondary px-3 py-1.5 rounded-lg text-[12px] cursor-pointer"
                >
                  保存
                </button>
              </div>
              {engineHealth?.detectedSystemProxy && !settings.proxyUrl && (
                <div className="text-[11px] font-mono-code" style={{ color: 'var(--success)' }}>
                  已自动检测到 Windows 系统代理：{engineHealth.detectedSystemProxy}
                </div>
              )}
            </div>
          </div>

          <div
            className="pt-3 grid grid-cols-1 md:grid-cols-3 gap-3 text-[12.5px]"
            style={{ borderTop: '1px solid var(--border-hairline)' }}
          >
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.autoDedupe}
                onChange={(e) => void onUpdateSettings({ autoDedupe: e.target.checked })}
                className="accent-amber-500"
              />
              <span>自动避免重复下载</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.downloadCover}
                onChange={(e) => void onUpdateSettings({ downloadCover: e.target.checked })}
                className="accent-amber-500"
              />
              <span>默认保存视频封面</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.downloadSubtitles}
                onChange={(e) => void onUpdateSettings({ downloadSubtitles: e.target.checked })}
                className="accent-amber-500"
              />
              <span>默认下载可用字幕</span>
            </label>
          </div>
        </section>

        {/* Section 3: Explicit Local Platform Authorization */}
        <section className="lumi-surface rounded-2xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-[14px] font-semibold flex items-center gap-2">
                <KeyRound className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                <span>平台本地账号授权（可选）</span>
              </h2>
              <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                如需解析 B 站 1080P60/4K、抖音登录态视频或小红书高清流，可在此打开独立本地窗口登录您的自有账号。
              </p>
            </div>
          </div>

          <div
            className="rounded-xl p-3 flex items-start gap-2.5 text-[12px]"
            style={{
              backgroundColor: 'var(--success-soft)',
              border: '1px solid rgba(34,197,94,0.25)',
            }}
          >
            <Shield className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--success)' }} />
            <span>
              隐私承诺：LumiFetch 拾光绝不擅自读取 Chrome / Edge 等外部浏览器 Cookie，所有登录会话仅保存在本机独立隔离分区中，不上传任何服务器，可随时一键清除。
            </span>
          </div>

          <div className="divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
            {authStates.map((st) => (
              <div
                key={st.platform}
                className="py-3 flex items-center justify-between gap-4"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2">
                    <PlatformBadge platform={st.platform} />
                    {st.signedIn ? (
                      <span className="text-[11.5px] font-medium" style={{ color: 'var(--success)' }}>
                        已本地授权（{st.cookieCount} 项凭证 · {formatDateTime(st.updatedAt || 0)}）
                      </span>
                    ) : (
                      <span className="text-[11.5px]" style={{ color: 'var(--text-tertiary)' }}>
                        未登录（访客模式）
                      </span>
                    )}
                  </div>
                  <div className="text-[11.5px]" style={{ color: 'var(--text-tertiary)' }}>
                    {st.description}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    disabled={authBusy === st.platform}
                    onClick={() => void handlePlatformLogin(st.platform)}
                    className="lumi-btn-secondary px-3 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 cursor-pointer"
                  >
                    {authBusy === st.platform ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <LogIn className="w-3.5 h-3.5" />
                    )}
                    <span>{st.signedIn ? '重新登录' : '本地登录'}</span>
                  </button>
                  {st.signedIn && (
                    <button
                      disabled={authBusy === st.platform}
                      onClick={() => void handleClearAuth(st.platform)}
                      className="p-1.5 rounded-lg lumi-btn-ghost cursor-pointer"
                      title="清除该平台本地登录态"
                    >
                      <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--danger)' }} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Section 4: Engine Maintenance & Diagnostic Logs */}
        <section className="lumi-surface rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-[14px] font-semibold">底层下载引擎与依赖维护</h2>
              <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                所有核心组件内置于本地，仅从官方 GitHub Release 可信源独立更新 yt-dlp。
              </p>
            </div>
            <span className="text-[11.5px] font-mono-code" style={{ color: 'var(--text-tertiary)' }}>
              LumiFetch v{appVersion}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {components.map((comp) => (
              <div key={comp.name} className="lumi-well rounded-xl p-3.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono-code font-semibold text-[13px]">{comp.name}</span>
                  {comp.available ? (
                    <span
                      className="inline-flex items-center gap-1 text-[11px] font-medium"
                      style={{ color: 'var(--success)' }}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {comp.source === 'user-updated'
                          ? '已更新'
                          : comp.source === 'bundled'
                            ? '内置就绪'
                            : '系统就绪'}
                      </span>
                    </span>
                  ) : (
                    <span
                      className="inline-flex items-center gap-1 text-[11px] font-medium"
                      style={{ color: 'var(--danger)' }}
                    >
                      <AlertCircle className="w-3.5 h-3.5" />
                      <span>缺失</span>
                    </span>
                  )}
                </div>
                <div className="text-[11.5px] font-mono-code truncate" style={{ color: 'var(--text-secondary)' }}>
                  版本：{comp.version}
                </div>
                <div
                  className="text-[10.5px] font-mono-code truncate select-text"
                  style={{ color: 'var(--text-tertiary)' }}
                  title={comp.path}
                >
                  {comp.path || '未检测到可执行文件'}
                </div>
              </div>
            ))}
          </div>

          {updateInfo && (
            <div className="lumi-well rounded-xl px-3.5 py-2.5 text-[12px] flex items-center justify-between">
              <span>
                当前 yt-dlp：<b>{updateInfo.currentVersion}</b> · 官方最新：<b>{updateInfo.latestVersion}</b>
              </span>
              {updateInfo.hasUpdate ? (
                <span style={{ color: 'var(--accent)' }}>有可用更新</span>
              ) : (
                <span style={{ color: 'var(--success)' }}>已是最新</span>
              )}
            </div>
          )}

          <div className="flex items-center gap-2.5 flex-wrap pt-1">
            <button
              disabled={checkingUpdate}
              onClick={() => void handleCheckUpdate()}
              className="lumi-btn-secondary px-3.5 py-2 rounded-xl text-[12.5px] flex items-center gap-1.5 cursor-pointer"
            >
              {checkingUpdate ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>检查 yt-dlp 官方更新</span>
            </button>

            <button
              disabled={updatingYtDlp}
              onClick={() => void handleUpdateYtDlp()}
              className="lumi-btn-primary px-3.5 py-2 rounded-xl text-[12.5px] flex items-center gap-1.5 cursor-pointer"
            >
              {updatingYtDlp ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <DownloadCloud className="w-3.5 h-3.5" />
              )}
              <span>{updatingYtDlp ? '正在更新 yt-dlp…' : '更新/修复 yt-dlp 引擎'}</span>
            </button>

            <button
              disabled={checkingHealth}
              onClick={() => void handleRecheckHealth()}
              className="lumi-btn-secondary px-3.5 py-2 rounded-xl text-[12.5px] flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
              <span>重新检测全部依赖</span>
            </button>

            <button
              onClick={() => void handleCopyDiagLog()}
              className="lumi-btn-secondary px-3.5 py-2 rounded-xl text-[12.5px] flex items-center gap-1.5 cursor-pointer ml-auto"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>复制脱敏诊断日志</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
