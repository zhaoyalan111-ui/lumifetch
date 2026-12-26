import React, { useEffect, useState } from 'react';
import {
  ClipboardPaste,
  Download,
  FolderOpen,
  Layers,
  Link2,
  Loader2,
  Sparkles,
  Trash2,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { formatBytes, formatDuration } from '@shared/platforms';
import { detectMusicPlatformFromUrl } from '@shared/music';
import type {
  AppSettings,
  DownloadRequest,
  MediaAsset,
  ParsedMediaInfo,
  PlatformId,
  QualityMode,
} from '@shared/types';
import { PlatformBadge } from '../components/PlatformBadge';

interface NewDownloadViewProps {
  settings: AppSettings;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
  onJumpDownloads: () => void;
  onOpenAsset: (asset: MediaAsset) => void;
  onRouteMusicLink?: (rawLink: string) => void;
}

export const NewDownloadView: React.FC<NewDownloadViewProps> = ({
  settings,
  onToast,
  onJumpDownloads,
  onOpenAsset,
  onRouteMusicLink,
}) => {
  const [tab, setTab] = useState<'single' | 'batch'>('single');

  // Single mode state
  const [singleInput, setSingleInput] = useState('');
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState('');
  const [parsed, setParsed] = useState<ParsedMediaInfo | null>(null);
  const [formatId, setFormatId] = useState('');
  const [customFilename, setCustomFilename] = useState('');
  const [outputDir, setOutputDir] = useState(settings.downloadDir);
  const [qualityMode, setQualityMode] = useState<QualityMode>(settings.defaultQualityMode);
  const [downloadCover, setDownloadCover] = useState(settings.downloadCover);
  const [downloadSubtitles, setDownloadSubtitles] = useState(settings.downloadSubtitles);
  const [dupAsset, setDupAsset] = useState<MediaAsset | null>(null);

  // Batch mode state
  const [batchText, setBatchText] = useState('');
  const [batchItems, setBatchItems] = useState<Array<{ url: string; platform: PlatformId; label: string }>>([]);
  const [batchSubmitting, setBatchSubmitting] = useState(false);

  useEffect(() => {
    setOutputDir(settings.downloadDir);
  }, [settings.downloadDir]);

  useEffect(() => {
    if (!batchText.trim()) {
      setBatchItems([]);
      return;
    }
    let cancelled = false;
    void window.lumifetch.extractLinks(batchText).then((res) => {
      if (!cancelled) setBatchItems(res.urls);
    });
    return () => {
      cancelled = true;
    };
  }, [batchText]);

  const handlePickDir = async () => {
    const picked = await window.lumifetch.pickDownloadDir();
    if (picked) setOutputDir(picked);
  };

  const handleSingleParse = async () => {
    const raw = singleInput.trim();
    if (!raw) return;
    if (detectMusicPlatformFromUrl(raw) && onRouteMusicLink) {
      onRouteMusicLink(raw);
      return;
    }
    setParsing(true);
    setError('');
    setParsed(null);
    setDupAsset(null);
    try {
      const info = await window.lumifetch.parseMediaUrl(singleInput.trim());
      setParsed(info);
      setFormatId(info.defaultFormatId || info.formats[0]?.id || 'best');
      setCustomFilename(info.title);
      setQualityMode(info.isGifSource ? 'gif' : settings.defaultQualityMode);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setParsing(false);
    }
  };

  const handleSingleEnqueue = async (force = false) => {
    if (!parsed) return;
    const chosen = parsed.formats.find((f) => f.id === formatId) || parsed.formats[0];
    const res = await window.lumifetch.enqueueDownload({
      url: parsed.url,
      canonicalUrl: parsed.canonicalUrl,
      platform: parsed.platform,
      videoId: parsed.videoId,
      title: customFilename.trim() || parsed.title,
      customFilename: customFilename.trim() || parsed.title,
      author: parsed.author,
      thumbnailUrl: parsed.thumbnailUrl,
      duration: parsed.duration,
      formatId: chosen?.id,
      formatSelector: chosen?.formatSelector,
      qualityLabel: chosen?.label || '最高画质',
      qualityMode,
      downloadCover,
      downloadSubtitles,
      outputDir,
      forceRedownload: force,
      parsedInfo: parsed,
    });

    if (res.duplicate) {
      if (res.existingAsset) setDupAsset(res.existingAsset);
      onToast('info', res.message || '该链接已存在');
      return;
    }
    onToast('success', `已添加到下载队列：${customFilename.trim() || parsed.title}`);
    onJumpDownloads();
  };

  const handleBatchEnqueue = async () => {
    if (batchItems.length === 0) return;
    setBatchSubmitting(true);
    try {
      const requests: DownloadRequest[] = batchItems.map((item) => ({
        url: item.url,
        platform: item.platform,
        qualityMode,
        downloadCover,
        downloadSubtitles,
        outputDir,
      }));
      const res = await window.lumifetch.enqueueBatch(requests);
      onToast(
        'success',
        `已加入 ${res.added} 个批量任务${res.duplicates > 0 ? `（跳过 ${res.duplicates} 个重复链接）` : ''}`,
      );
      setBatchText('');
      setBatchItems([]);
      onJumpDownloads();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      setBatchSubmitting(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-5">
        {/* Header & Segmented Switch */}
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight">新建下载</h1>
            <p className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
              精细选择画质、编码、字幕与输出目录，或一次性批量导入多条分享文案。
            </p>
          </div>
          <div
            className="inline-flex p-1 rounded-xl"
            style={{ backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-hairline)' }}
          >
            <button
              onClick={() => setTab('single')}
              className="px-3.5 py-1.5 rounded-lg text-[12.5px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
              style={{
                backgroundColor: tab === 'single' ? 'var(--bg-nav-active)' : 'transparent',
                color: tab === 'single' ? 'var(--text-primary)' : 'var(--text-secondary)',
                boxShadow: tab === 'single' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
              }}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>单链接解析</span>
            </button>
            <button
              onClick={() => setTab('batch')}
              className="px-3.5 py-1.5 rounded-lg text-[12.5px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
              style={{
                backgroundColor: tab === 'batch' ? 'var(--bg-nav-active)' : 'transparent',
                color: tab === 'batch' ? 'var(--text-primary)' : 'var(--text-secondary)',
                boxShadow: tab === 'batch' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
              }}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>批量下载</span>
            </button>
          </div>
        </div>

        {/* Common Output Settings Bar */}
        <div className="lumi-surface rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="text-[12px] font-medium shrink-0" style={{ color: 'var(--text-secondary)' }}>
              保存至
            </span>
            <div
              className="lumi-well px-3 py-1.5 rounded-lg text-[12px] font-mono-code truncate flex-1 select-text"
              style={{ color: 'var(--text-primary)' }}
            >
              {outputDir}
            </div>
            <button
              onClick={() => void handlePickDir()}
              className="lumi-btn-secondary px-2.5 py-1.5 rounded-lg text-[12px] flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>更改</span>
            </button>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <div
              className="inline-flex rounded-lg p-0.5 text-[12px]"
              style={{ backgroundColor: 'var(--bg-well)', border: '1px solid var(--border-hairline)' }}
            >
              <button
                onClick={() => setQualityMode('original')}
                className="px-2.5 py-1 rounded-md font-medium cursor-pointer"
                style={{
                  backgroundColor: qualityMode === 'original' ? 'var(--bg-nav-active)' : 'transparent',
                  color: qualityMode === 'original' ? 'var(--text-primary)' : 'var(--text-secondary)',
                }}
              >
                原始质量
              </button>
              <button
                onClick={() => setQualityMode('compatible')}
                className="px-2.5 py-1 rounded-md font-medium cursor-pointer"
                style={{
                  backgroundColor: qualityMode === 'compatible' ? 'var(--bg-nav-active)' : 'transparent',
                  color: qualityMode === 'compatible' ? 'var(--text-primary)' : 'var(--text-secondary)',
                }}
              >
                剪辑兼容 (H.264+AAC)
              </button>
              <button
                onClick={() => setQualityMode('gif')}
                className="px-2.5 py-1 rounded-md font-medium cursor-pointer"
                style={{
                  backgroundColor: qualityMode === 'gif' ? 'var(--accent-soft)' : 'transparent',
                  color: qualityMode === 'gif' ? 'var(--accent)' : 'var(--text-secondary)',
                }}
                title="保存为高质量 .gif 动图（X/Twitter 动图默认开启）"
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
              <span>封面</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-[12px] cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
              <input
                type="checkbox"
                checked={downloadSubtitles}
                onChange={(e) => setDownloadSubtitles(e.target.checked)}
                className="accent-amber-500"
              />
              <span>字幕</span>
            </label>
          </div>
        </div>

        {tab === 'single' ? (
          <div className="space-y-4">
            <div className="lumi-input rounded-xl p-2 flex items-center gap-2">
              <input
                type="text"
                value={singleInput}
                onChange={(e) => setSingleInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void handleSingleParse()}
                placeholder="输入单条视频链接、短链或 App 分享文案…"
                className="flex-1 bg-transparent border-0 outline-none px-2.5 py-1.5 text-[13.5px] select-text"
              />
              <button
                onClick={async () => {
                  const text = await window.lumifetch.readClipboardText();
                  if (text.trim()) setSingleInput(text.trim());
                }}
                className="lumi-btn-secondary px-3 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 cursor-pointer"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                <span>粘贴</span>
              </button>
              <button
                onClick={() => void handleSingleParse()}
                disabled={parsing || !singleInput.trim()}
                className="lumi-btn-primary px-4 py-1.5 rounded-lg text-[12.5px] flex items-center gap-1.5 cursor-pointer"
              >
                {parsing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                <span>{parsing ? '解析中…' : '解析画质'}</span>
              </button>
            </div>

            {error && (
              <div
                className="rounded-xl p-3.5 flex items-start gap-2.5 text-[13px]"
                style={{ backgroundColor: 'var(--danger-soft)', border: '1px solid rgba(239,68,68,0.28)' }}
              >
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" style={{ color: 'var(--danger)' }} />
                <span>{error}</span>
              </div>
            )}

            {!parsed && !parsing && !error && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 pt-1">
                <div className="lumi-surface rounded-xl p-4 space-y-1.5">
                  <div className="text-[12.5px] font-semibold">支持多种链接格式</div>
                  <p className="text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    直接粘贴网页链接、b23.tv / v.douyin.com 短链、裸 BV 号或整段手机 App 分享文案，无需手工删改文字。
                  </p>
                </div>
                <div className="lumi-surface rounded-xl p-4 space-y-1.5">
                  <div className="text-[12.5px] font-semibold">全画质流参数对照</div>
                  <p className="text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    解析后将列出全部可用清晰度（8K / 4K / 2K / 1080P60 / 720P）、帧率、视频编码（H.264 / HEVC / AV1）与预计大小。
                  </p>
                </div>
                <div className="lumi-surface rounded-xl p-4 space-y-1.5">
                  <div className="text-[12.5px] font-semibold">剪辑兼容自动护航</div>
                  <p className="text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    开启「剪辑兼容」时优先选用原生 H.264 + AAC 流，无需转码直接导入 Pr / 达芬奇 / 剪映；无原生流时自动高质量转换。
                  </p>
                </div>
              </div>
            )}

            {parsed && (
              <div className="animate-lumi-in lumi-surface rounded-2xl p-5 space-y-4">
                <div className="flex gap-4 items-start">
                  {parsed.thumbnailUrl && (
                    <img
                      src={parsed.thumbnailUrl}
                      alt={parsed.title}
                      className="w-44 aspect-video rounded-xl object-cover shrink-0"
                      referrerPolicy="no-referrer"
                    />
                  )}
                  <div className="flex-1 min-w-0 space-y-2.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <PlatformBadge platform={parsed.platform} />
                      {parsed.isGifSource && (
                        <span
                          className="px-2 py-0.5 rounded-md text-[11px] font-semibold"
                          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                        >
                          GIF 动图
                        </span>
                      )}
                      <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        作者：{parsed.author}
                      </span>
                      <span className="text-[12px] tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                        时长：{formatDuration(parsed.duration)}
                      </span>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11.5px]" style={{ color: 'var(--text-tertiary)' }}>
                        保存文件名
                      </label>
                      <input
                        type="text"
                        value={customFilename}
                        onChange={(e) => setCustomFilename(e.target.value)}
                        className="w-full lumi-input rounded-lg px-3 py-1.5 text-[13px] select-text"
                      />
                    </div>
                  </div>
                </div>

                {/* Complete Format Table */}
                <div className="space-y-2">
                  <div className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    全部可用画质流 ({parsed.formats.length})
                  </div>
                  <div className="rounded-xl overflow-hidden" style={{ border: '1px solid var(--border-hairline)' }}>
                    <table className="w-full text-left border-collapse text-[12.5px]">
                      <thead>
                        <tr style={{ backgroundColor: 'var(--bg-well)', color: 'var(--text-tertiary)' }}>
                          <th className="py-2 px-3 font-medium">画质</th>
                          <th className="py-2 px-3 font-medium">分辨率</th>
                          <th className="py-2 px-3 font-medium">帧率</th>
                          <th className="py-2 px-3 font-medium">视频 / 音频编码</th>
                          <th className="py-2 px-3 font-medium">预计大小</th>
                          <th className="py-2 px-3 font-medium text-right">选择</th>
                        </tr>
                      </thead>
                      <tbody>
                        {parsed.formats.map((fmt) => {
                          const selected = fmt.id === formatId;
                          return (
                            <tr
                              key={fmt.id}
                              onClick={() => setFormatId(fmt.id)}
                              className="cursor-pointer transition-colors"
                              style={{
                                borderTop: '1px solid var(--border-hairline)',
                                backgroundColor: selected ? 'var(--accent-soft)' : 'transparent',
                              }}
                            >
                              <td className="py-2.5 px-3 font-semibold">{fmt.label}</td>
                              <td className="py-2.5 px-3 tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                                {fmt.width && fmt.height ? `${fmt.width}×${fmt.height}` : '—'}
                              </td>
                              <td className="py-2.5 px-3 tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                                {fmt.fps ? `${fmt.fps} fps` : '—'}
                              </td>
                              <td className="py-2.5 px-3 font-mono-code text-[11.5px]">
                                <span>{fmt.vcodec} / {fmt.acodec}</span>
                                {fmt.isH264 && (
                                  <span
                                    className="ml-2 px-1.5 py-0.5 rounded text-[10px]"
                                    style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
                                  >
                                    原生 H.264
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                                {formatBytes(fmt.filesizeApprox)}
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                {selected && (
                                  <CheckCircle2 className="w-4 h-4 inline" style={{ color: 'var(--accent)' }} />
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {dupAsset && (
                  <div
                    className="rounded-xl p-3 flex items-center justify-between text-[12.5px]"
                    style={{ backgroundColor: 'var(--info-soft)' }}
                  >
                    <span>已下载过此视频：{dupAsset.title}</span>
                    <div className="flex gap-2">
                      <button
                        onClick={() => onOpenAsset(dupAsset)}
                        className="lumi-btn-secondary px-2.5 py-1 rounded-md text-[12px] cursor-pointer"
                      >
                        打开已有素材
                      </button>
                      <button
                        onClick={() => void handleSingleEnqueue(true)}
                        className="lumi-btn-primary px-2.5 py-1 rounded-md text-[12px] cursor-pointer"
                      >
                        强制重新下载
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    onClick={() => void handleSingleEnqueue(false)}
                    className="lumi-btn-primary px-5 py-2 rounded-xl text-[13px] flex items-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>{qualityMode === 'gif' ? '加入 GIF 下载队列' : '加入下载队列'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="lumi-surface rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  每行一条链接，或直接粘贴多段手机 App 分享文案，系统会自动提取去重：
                </span>
                <button
                  onClick={async () => {
                    const text = await window.lumifetch.readClipboardText();
                    if (text.trim()) {
                      setBatchText((prev) => (prev ? `${prev}\n${text.trim()}` : text.trim()));
                    }
                  }}
                  className="lumi-btn-secondary px-2.5 py-1 rounded-lg text-[12px] flex items-center gap-1.5 cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>追加剪贴板</span>
                </button>
              </div>
              <textarea
                rows={6}
                value={batchText}
                onChange={(e) => setBatchText(e.target.value)}
                placeholder={`例如：\nhttps://www.bilibili.com/video/BV1...\n5.82 复制打开抖音 https://v.douyin.com/...\nhttps://example.com/sample.mp4`}
                className="w-full lumi-input rounded-xl p-3 text-[13px] font-mono-code resize-y select-text"
              />
            </div>

            {batchItems.length > 0 && (
              <div className="lumi-surface rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold">
                    已自动识别 {batchItems.length} 条有效视频链接
                  </span>
                  <button
                    onClick={() => void handleBatchEnqueue()}
                    disabled={batchSubmitting}
                    className="lumi-btn-primary px-4 py-1.5 rounded-xl text-[12.5px] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>全部加入下载队列（默认最高画质）</span>
                  </button>
                </div>

                <div className="divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
                  {batchItems.map((item, idx) => (
                    <div
                      key={item.url}
                      className="py-2 flex items-center justify-between gap-3 text-[12.5px]"
                      style={{ borderColor: 'var(--border-hairline)' }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-[11px] tabular-nums w-5" style={{ color: 'var(--text-tertiary)' }}>
                          {idx + 1}.
                        </span>
                        <PlatformBadge platform={item.platform} compact />
                        <span className="truncate font-mono-code text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                          {item.url}
                        </span>
                      </div>
                      <button
                        onClick={() =>
                          setBatchItems((prev) => prev.filter((x) => x.url !== item.url))
                        }
                        className="p-1 rounded lumi-btn-ghost cursor-pointer"
                        title="移除"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
