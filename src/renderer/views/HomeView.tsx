import React, { useEffect, useMemo, useState } from 'react';
import {
  ClipboardPaste,
  Search,
  Download,
  Sparkles,
  Film,
  Scissors,
  AlertTriangle,
  Check,
  Loader2,
  ArrowRight,
  FolderOpen,
  Play,
  ShieldCheck,
  Subtitles,
  Image as ImageIcon,
} from 'lucide-react';
import { formatBytes, formatDuration, PLATFORMS } from '@shared/platforms';
import { detectMusicPlatformFromUrl } from '@shared/music';
import type {
  AppSettings,
  DownloadTask,
  MediaAsset,
  NavSection,
  ParsedMediaInfo,
  PlatformId,
  QualityMode,
} from '@shared/types';
import { PlatformBadge } from '../components/PlatformBadge';
import { formatSpeed, toMediaUrl } from '../utils/mediaUrl';

interface HomeViewProps {
  settings: AppSettings;
  tasks: DownloadTask[];
  assets: MediaAsset[];
  quickPasteText: string | null;
  onConsumeQuickPaste: () => void;
  onNavigate: (section: NavSection) => void;
  onOpenAsset: (asset: MediaAsset) => void;
  onRouteMusicLink: (rawLink: string) => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

const FEATURED_PLATFORMS: PlatformId[] = [
  'bilibili',
  'douyin',
  'xiaohongshu',
  'youtube',
  'tiktok',
  'x',
  'instagram',
  'vimeo',
  'weibo',
  'kuaishou',
  'direct',
];

export const HomeView: React.FC<HomeViewProps> = ({
  settings,
  tasks,
  assets,
  quickPasteText,
  onConsumeQuickPaste,
  onNavigate,
  onOpenAsset,
  onRouteMusicLink,
  onToast,
}) => {
  const [input, setInput] = useState('');
  const [detectedPlatform, setDetectedPlatform] = useState<PlatformId | null>(null);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState('');
  const [parsed, setParsed] = useState<ParsedMediaInfo | null>(null);

  const [selectedFormatId, setSelectedFormatId] = useState('');
  const [qualityMode, setQualityMode] = useState<QualityMode>(settings.defaultQualityMode);
  const [downloadCover, setDownloadCover] = useState(settings.downloadCover);
  const [downloadSubtitles, setDownloadSubtitles] = useState(settings.downloadSubtitles);
  const [submitting, setSubmitting] = useState(false);
  const [duplicateAsset, setDuplicateAsset] = useState<MediaAsset | null>(null);

  useEffect(() => {
    setQualityMode(settings.defaultQualityMode);
    setDownloadCover(settings.downloadCover);
    setDownloadSubtitles(settings.downloadSubtitles);
  }, [settings.defaultQualityMode, settings.downloadCover, settings.downloadSubtitles]);

  useEffect(() => {
    if (!input.trim()) {
      setDetectedPlatform(null);
      return;
    }
    let cancelled = false;
    void window.lumifetch.extractLinks(input).then((res) => {
      if (!cancelled) {
        setDetectedPlatform(res.urls[0]?.platform || null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [input]);

  useEffect(() => {
    if (quickPasteText) {
      setInput(quickPasteText);
      onConsumeQuickPaste();
      void handleParse(quickPasteText);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickPasteText]);

  const activeTasks = useMemo(
    () =>
      tasks.filter((t) =>
        ['queued', 'parsing', 'downloading', 'merging', 'transcoding'].includes(t.status),
      ),
    [tasks],
  );

  const recentAssets = useMemo(() => assets.slice(0, 4), [assets]);

  const handlePaste = async () => {
    const text = await window.lumifetch.readClipboardText();
    if (!text.trim()) {
      onToast('info', '剪贴板中暂无文本内容');
      return;
    }
    setInput(text.trim());
    setParseError('');
    setDuplicateAsset(null);
    const extracted = await window.lumifetch.extractLinks(text);
    if (extracted.urls.length > 0) {
      void handleParse(text.trim());
    }
  };

  const handleParse = async (overrideInput?: string) => {
    const target = (overrideInput ?? input).trim();
    if (!target) {
      onToast('info', '请先粘贴视频或音乐链接、App 分享文案');
      return;
    }
    if (detectMusicPlatformFromUrl(target)) {
      onRouteMusicLink(target);
      return;
    }
    setParsing(true);
    setParseError('');
    setParsed(null);
    setDuplicateAsset(null);
    try {
      const info = await window.lumifetch.parseMediaUrl(target);
      setParsed(info);
      setSelectedFormatId(info.defaultFormatId || info.formats[0]?.id || 'best');
      setQualityMode(info.isGifSource ? 'gif' : settings.defaultQualityMode);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : String(err));
    } finally {
      setParsing(false);
    }
  };

  const handleStartDownload = async (forceRedownload = false) => {
    if (!parsed) return;
    setSubmitting(true);
    setDuplicateAsset(null);
    try {
      const chosen =
        parsed.formats.find((f) => f.id === selectedFormatId) || parsed.formats[0];
      const res = await window.lumifetch.enqueueDownload({
        url: parsed.url,
        canonicalUrl: parsed.canonicalUrl,
        platform: parsed.platform,
        videoId: parsed.videoId,
        title: parsed.title,
        author: parsed.author,
        thumbnailUrl: parsed.thumbnailUrl,
        duration: parsed.duration,
        formatId: chosen?.id || 'best',
        formatSelector: chosen?.formatSelector || 'bestvideo+bestaudio/best',
        qualityLabel: chosen?.label || '最高画质',
        qualityMode,
        downloadCover,
        downloadSubtitles,
        forceRedownload,
        parsedInfo: parsed,
      });

      if (res.duplicate) {
        if (res.existingAsset) {
          setDuplicateAsset(res.existingAsset);
        }
        onToast('info', res.message || '该视频已存在，已跳过重复下载');
      } else {
        onToast('success', `已加入下载队列：${parsed.title}`);
        setParsed(null);
        setInput('');
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const selectedFormat = parsed?.formats.find((f) => f.id === selectedFormatId) || parsed?.formats[0];

  return (
    <div className="h-full overflow-y-auto px-8 py-7">
      <div className="max-w-5xl mx-auto space-y-7">
        {/* Hero Command Capture Surface */}
        <section className="pt-2 space-y-5">
          <div className="flex items-end justify-between gap-4">
            <div className="space-y-1.5">
              <div
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>纯本地开源引擎 · 零云端上传 · 零 Token 消耗</span>
              </div>
              <h1
                className="text-[26px] font-semibold tracking-tight leading-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                拾取光影，本地留存
              </h1>
              <p className="text-[13.5px]" style={{ color: 'var(--text-secondary)' }}>
                粘贴 B 站、抖音、小红书、YouTube、X/Twitter 视频与 GIF 动图、MP4/GIF 直链或分享文案，自动识别并保存。
              </p>
            </div>

            <button
              onClick={() => onNavigate('new')}
              className="lumi-btn-secondary px-3 py-1.5 rounded-lg text-[12.5px] font-medium flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <span>批量 / 高级下载</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Primary Raycast-style URL Input Bar */}
          <div className="lumi-input rounded-2xl p-2 flex items-center gap-2 transition-all">
            <div className="pl-2.5 flex items-center gap-2 shrink-0">
              <Search className="w-4 h-4" style={{ color: 'var(--text-tertiary)' }} />
            </div>
            <input
              type="text"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                setParseError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !parsing) {
                  void handleParse();
                }
              }}
              placeholder="粘贴视频链接、b23.tv / v.douyin.com 短链、BV 号或手机 App 分享文案…"
              className="flex-1 bg-transparent border-0 outline-none text-[14px] py-2 select-text"
              style={{ color: 'var(--text-primary)' }}
            />
            {detectedPlatform && (
              <div className="shrink-0">
                <PlatformBadge platform={detectedPlatform} />
              </div>
            )}
            <button
              onClick={() => void handlePaste()}
              disabled={parsing}
              className="lumi-btn-secondary px-3 py-2 rounded-xl text-[12.5px] font-medium flex items-center gap-1.5 shrink-0 cursor-pointer"
              title="读取剪贴板并自动解析"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              <span>粘贴</span>
            </button>
            <button
              onClick={() => void handleParse()}
              disabled={parsing || !input.trim()}
              className="lumi-btn-primary px-4 py-2 rounded-xl text-[13px] flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              {parsing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>解析中…</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>解析视频</span>
                </>
              )}
            </button>
          </div>

          {/* Parse Error Alert */}
          {parseError && (
            <div
              className="animate-lumi-in rounded-xl p-3.5 flex items-start justify-between gap-3"
              style={{
                backgroundColor: 'var(--danger-soft)',
                border: '1px solid rgba(239,68,68,0.28)',
              }}
            >
              <div className="flex items-start gap-2.5 text-[13px] select-text">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" style={{ color: 'var(--danger)' }} />
                <div className="space-y-1">
                  <div className="font-medium" style={{ color: 'var(--text-primary)' }}>
                    未能解析该视频
                  </div>
                  <div style={{ color: 'var(--text-secondary)' }}>{parseError}</div>
                </div>
              </div>
              {parseError.includes('账号授权') && (
                <button
                  onClick={() => onNavigate('settings')}
                  className="lumi-btn-secondary px-3 py-1.5 rounded-lg text-[12px] shrink-0 cursor-pointer"
                >
                  前往本地授权
                </button>
              )}
            </div>
          )}

          {/* Parsed Video Preview Card */}
          {parsed && (
            <div className="animate-lumi-in lumi-surface-elevated rounded-2xl p-5 space-y-4">
              <div className="flex gap-5">
                {/* Cover Thumbnail */}
                <div
                  className="w-56 aspect-video rounded-xl overflow-hidden shrink-0 relative flex items-center justify-center"
                  style={{ backgroundColor: 'var(--bg-well)' }}
                >
                  {parsed.thumbnailUrl ? (
                    <img
                      src={parsed.thumbnailUrl}
                      alt={parsed.title}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <Film className="w-8 h-8" style={{ color: 'var(--text-tertiary)' }} />
                  )}
                  {parsed.duration > 0 && (
                    <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/75 text-white text-[11px] font-medium tabular-nums">
                      {formatDuration(parsed.duration)}
                    </span>
                  )}
                </div>

                {/* Metadata + Quick Options */}
                <div className="flex-1 min-w-0 space-y-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <PlatformBadge platform={parsed.platform} />
                      {parsed.isGifSource && (
                        <span
                          className="px-2 py-0.5 rounded-md text-[11px] font-semibold"
                          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                        >
                          GIF 动图 · 默认存为 .gif
                        </span>
                      )}
                      <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        {parsed.author || '未知创作者'}
                      </span>
                      <span className="text-[11px] font-mono-code" style={{ color: 'var(--text-tertiary)' }}>
                        · {parsed.engineUsed}
                      </span>
                    </div>
                    <h2
                      className="text-[16px] font-semibold leading-snug line-clamp-2 select-text"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {parsed.title}
                    </h2>
                  </div>

                  {/* Quality Selector Pills */}
                  <div className="space-y-1.5">
                    <div className="text-[11.5px] font-medium" style={{ color: 'var(--text-tertiary)' }}>
                      可用画质（默认选中最高可用）
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {parsed.formats.slice(0, 8).map((fmt) => {
                        const active = fmt.id === selectedFormatId;
                        return (
                          <button
                            key={fmt.id}
                            onClick={() => setSelectedFormatId(fmt.id)}
                            className="px-2.5 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 transition-all cursor-pointer"
                            style={{
                              backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-well)',
                              border: `1px solid ${active ? 'var(--accent)' : 'var(--border-hairline)'}`,
                              color: active ? 'var(--accent)' : 'var(--text-primary)',
                            }}
                          >
                            <span className="font-semibold">{fmt.label}</span>
                            <span className="text-[11px] opacity-75">
                              {fmt.vcodec}
                              {fmt.filesizeApprox ? ` · ${formatBytes(fmt.filesizeApprox)}` : ''}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Auth hint if lower resolution due to guest mode */}
              {parsed.requiresAuthHint && (
                <div
                  className="rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 text-[12px]"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    border: '1px solid rgba(242,162,39,0.28)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <span>{parsed.requiresAuthHint}</span>
                  <button
                    onClick={() => onNavigate('settings')}
                    className="lumi-btn-secondary px-2.5 py-1 rounded-md text-[11.5px] shrink-0 cursor-pointer"
                  >
                    本地账号授权
                  </button>
                </div>
              )}

              {/* Duplicate alert */}
              {duplicateAsset && (
                <div
                  className="rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 text-[12.5px]"
                  style={{
                    backgroundColor: 'var(--info-soft)',
                    border: '1px solid rgba(56,189,248,0.28)',
                  }}
                >
                  <span>素材库中已有该视频「{duplicateAsset.title}」，可直接打开或强制重新下载。</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => onOpenAsset(duplicateAsset)}
                      className="lumi-btn-secondary px-2.5 py-1 rounded-md text-[12px] cursor-pointer"
                    >
                      查看已有素材
                    </button>
                    <button
                      onClick={() => void handleStartDownload(true)}
                      className="lumi-btn-primary px-2.5 py-1 rounded-md text-[12px] cursor-pointer"
                    >
                      仍要重新下载
                    </button>
                  </div>
                </div>
              )}

              {/* Output Mode & Download Action Bar */}
              <div
                className="pt-3.5 flex items-center justify-between gap-4 flex-wrap"
                style={{ borderTop: '1px solid var(--border-hairline)' }}
              >
                <div className="flex items-center gap-4 flex-wrap">
                  {/* Quality mode segmented switch */}
                  <div
                    className="inline-flex rounded-lg p-0.5 text-[12px]"
                    style={{
                      backgroundColor: 'var(--bg-well)',
                      border: '1px solid var(--border-hairline)',
                    }}
                  >
                    <button
                      onClick={() => setQualityMode('original')}
                      className="px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer"
                      style={{
                        backgroundColor:
                          qualityMode === 'original' ? 'var(--bg-surface-hover)' : 'transparent',
                        color:
                          qualityMode === 'original' ? 'var(--text-primary)' : 'var(--text-tertiary)',
                      }}
                      title="保持原始视频编码与最高画质，封装为 MP4"
                    >
                      原始质量
                    </button>
                    <button
                      onClick={() => setQualityMode('compatible')}
                      className="px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer"
                      style={{
                        backgroundColor:
                          qualityMode === 'compatible' ? 'var(--bg-surface-hover)' : 'transparent',
                        color:
                          qualityMode === 'compatible' ? 'var(--text-primary)' : 'var(--text-tertiary)',
                      }}
                      title="优先选择或转为 H.264 + AAC，确保 Pr / 达芬奇 / 剪映无缝导入"
                    >
                      剪辑兼容 (H.264+AAC)
                    </button>
                    <button
                      onClick={() => setQualityMode('gif')}
                      className="px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer"
                      style={{
                        backgroundColor:
                          qualityMode === 'gif' ? 'var(--accent-soft)' : 'transparent',
                        color:
                          qualityMode === 'gif' ? 'var(--accent)' : 'var(--text-tertiary)',
                      }}
                      title="直接保存为高质量 .gif 动图（适用于 X/Twitter 动图及短视频片段）"
                    >
                      保存为 GIF
                    </button>
                  </div>

                  <label className="inline-flex items-center gap-1.5 text-[12px] cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                    <input
                      type="checkbox"
                      checked={downloadCover}
                      onChange={(e) => setDownloadCover(e.target.checked)}
                      className="accent-amber-500"
                    />
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>下载封面</span>
                  </label>

                  <label className="inline-flex items-center gap-1.5 text-[12px] cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                    <input
                      type="checkbox"
                      checked={downloadSubtitles}
                      onChange={(e) => setDownloadSubtitles(e.target.checked)}
                      className="accent-amber-500"
                    />
                    <Subtitles className="w-3.5 h-3.5" />
                    <span>
                      可用字幕{parsed.subtitles.length > 0 ? ` (${parsed.subtitles.length})` : ''}
                    </span>
                  </label>
                </div>

                <div className="flex items-center gap-3">
                  {selectedFormat && (
                    <span className="text-[11.5px] tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                      {selectedFormat.width && selectedFormat.height
                        ? `${selectedFormat.width}×${selectedFormat.height}`
                        : selectedFormat.tier}
                      {selectedFormat.fps ? ` · ${selectedFormat.fps}fps` : ''}
                      {selectedFormat.filesizeApprox
                        ? ` · 约 ${formatBytes(selectedFormat.filesizeApprox)}`
                        : ''}
                    </span>
                  )}
                  <button
                    onClick={() => void handleStartDownload(false)}
                    disabled={submitting}
                    className="lumi-btn-primary px-5 py-2 rounded-xl text-[13px] flex items-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>{qualityMode === 'gif' ? '立即下载 GIF' : '立即下载 MP4'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Active Downloads Pulse Strip */}
        {activeTasks.length > 0 && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                正在进行 ({activeTasks.length})
              </h3>
              <button
                onClick={() => onNavigate('downloads')}
                className="text-[12px] flex items-center gap-1 cursor-pointer hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                <span>查看全部任务</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {activeTasks.slice(0, 4).map((t) => (
                <div key={t.id} className="lumi-surface rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                      {t.title}
                    </span>
                    <span className="text-[11.5px] font-semibold tabular-nums shrink-0" style={{ color: 'var(--accent)' }}>
                      {Math.round(t.progress)}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-well)' }}>
                    <div
                      className="h-full rounded-full transition-all duration-200"
                      style={{
                        width: `${Math.max(4, t.progress)}%`,
                        backgroundColor: 'var(--accent)',
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11.5px] tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                    <span>{t.phaseText}</span>
                    <span>{t.speedBps > 0 ? formatSpeed(t.speedBps) : t.qualityLabel}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Recent Assets Shelf or First-run Capability Strip */}
        {recentAssets.length > 0 ? (
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                最近收录素材
              </h3>
              <button
                onClick={() => onNavigate('library')}
                className="text-[12px] flex items-center gap-1 cursor-pointer hover:underline"
                style={{ color: 'var(--text-secondary)' }}
              >
                <span>进入素材库 ({assets.length})</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              {recentAssets.map((asset) => (
                <button
                  key={asset.id}
                  onClick={() => onOpenAsset(asset)}
                  className="group lumi-surface rounded-xl overflow-hidden text-left transition-all hover:border-amber-500/40 cursor-pointer"
                >
                  <div
                    className="aspect-video relative overflow-hidden flex items-center justify-center"
                    style={{ backgroundColor: 'var(--bg-well)' }}
                  >
                    {asset.thumbPath ? (
                      <img
                        src={toMediaUrl(asset.thumbPath)}
                        alt={asset.title}
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <Film className="w-6 h-6" style={{ color: 'var(--text-tertiary)' }} />
                    )}
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition-colors flex items-center justify-center">
                      <div className="w-9 h-9 rounded-full bg-black/65 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </div>
                    </div>
                    <div className="absolute top-2 left-2 flex items-center gap-1">
                      {asset.resolutionLabel && (
                        <span className="px-1.5 py-0.5 rounded bg-black/75 text-white text-[10px] font-semibold">
                          {asset.resolutionLabel}
                        </span>
                      )}
                      {asset.fps >= 48 && (
                        <span className="px-1.5 py-0.5 rounded bg-black/75 text-amber-300 text-[10px] font-semibold tabular-nums">
                          {Math.round(asset.fps)}fps
                        </span>
                      )}
                    </div>
                    <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/75 text-white text-[10.5px] tabular-nums">
                      {formatDuration(asset.duration)}
                    </span>
                  </div>
                  <div className="p-2.5 space-y-1">
                    <div
                      className="text-[12.5px] font-medium line-clamp-1"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {asset.title}
                    </div>
                    <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                      <span className="truncate">{PLATFORMS[asset.platform]?.shortName || '视频'} · {asset.author || '未知'}</span>
                      <span className="tabular-nums shrink-0">{formatBytes(asset.fileSize)}</span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        ) : (
          <section className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            <div className="lumi-surface rounded-xl p-4 space-y-2">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}>
                <Download className="w-4 h-4" />
              </div>
              <div className="text-[13.5px] font-semibold">原画与剪辑兼容双模式</div>
              <p className="text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                自动合并分离音视频流并输出 MP4；开启剪辑兼容模式可优先获取或转为 H.264 + AAC，无缝导入剪辑软件。
              </p>
            </div>
            <div className="lumi-surface rounded-xl p-4 space-y-2">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ backgroundColor: 'var(--info-soft)', color: 'var(--info)' }}>
                <Scissors className="w-4 h-4" />
              </div>
              <div className="text-[13.5px] font-semibold">本地视频处理与分镜拆解</div>
              <p className="text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                内置 FFmpeg 实现无损裁剪、压缩、音轨提取、镜头切换识别与带时间戳分镜预览图，零费用离线完成。
              </p>
            </div>
            <div className="lumi-surface rounded-xl p-4 space-y-2">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}>
                <FolderOpen className="w-4 h-4" />
              </div>
              <div className="text-[13.5px] font-semibold">一键打包 AI 分析素材</div>
              <p className="text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                将关键帧、时间戳分镜表、视频技术参数与来源信息整理为标准素材包，直接用于多模态 AI 分析学习。
              </p>
            </div>
          </section>
        )}

        {/* Supported Platforms Compact Strip */}
        <section className="lumi-surface rounded-xl px-4 py-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              支持的视频来源与智能识别
            </span>
            <span className="text-[11px] flex items-center gap-1" style={{ color: 'var(--text-tertiary)' }}>
              <Check className="w-3 h-3" style={{ color: 'var(--success)' }} />
              <span>遵守平台授权规范，不绕过 DRM 或付费墙</span>
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {FEATURED_PLATFORMS.map((p) => (
              <PlatformBadge key={p} platform={p} />
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
