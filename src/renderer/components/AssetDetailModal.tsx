import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Star,
  FolderOpen,
  ExternalLink,
  Scissors,
  Sparkles,
  Trash2,
  Plus,
  Loader2,
  Check,
  Tag,
  Camera,
  Music,
} from 'lucide-react';
import { formatBytes, formatDuration } from '@shared/platforms';
import type { Category, MediaAsset } from '@shared/types';
import type { MusicAsset } from '@shared/music';
import { PlatformBadge } from './PlatformBadge';
import { formatDateTime, toMediaUrl, toStreamUrl } from '../utils/mediaUrl';

interface AssetDetailModalProps {
  asset: MediaAsset | null;
  categories: Category[];
  onClose: () => void;
  onUpdated: (asset: MediaAsset) => void;
  onDeleted: (id: string) => void;
  onSendToToolbox: (asset: MediaAsset) => void;
  onMusicExtracted?: (music: MusicAsset) => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

export const AssetDetailModal: React.FC<AssetDetailModalProps> = ({
  asset,
  categories,
  onClose,
  onUpdated,
  onDeleted,
  onSendToToolbox,
  onMusicExtracted,
  onToast,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [newTag, setNewTag] = useState('');
  const [exportingAi, setExportingAi] = useState(false);
  const [capturingFrame, setCapturingFrame] = useState(false);
  const [extractingMusic, setExtractingMusic] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (asset) {
      setTitle(asset.title);
      setNotes(asset.notes || '');
      setConfirmDelete(false);
      setPlaybackRate(1);
    }
  }, [asset]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, asset?.id]);

  // Studio keyboard controls: Esc close, Space play/pause, Left/Right frame-step or 5s nudge
  useEffect(() => {
    if (!asset) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const v = videoRef.current;
      if (!v) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (v.paused) void v.play();
        else v.pause();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const dir = e.key === 'ArrowRight' ? 1 : -1;
        const step = v.paused ? 1 / Math.max(24, asset.fps || 30) : 5;
        v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + dir * step));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [asset, onClose]);

  if (!asset) return null;

  const isGif =
    asset.filePath.toLowerCase().endsWith('.gif') || asset.vcodec.toLowerCase() === 'gif';

  const savePatch = async (
    patch: Partial<Pick<MediaAsset, 'title' | 'isFavorite' | 'categoryId' | 'tags' | 'notes'>>,
  ) => {
    const updated = await window.lumifetch.updateAsset(asset.id, patch);
    if (updated) onUpdated(updated);
  };

  const handleAddTag = async () => {
    const clean = newTag.trim();
    if (!clean || asset.tags.includes(clean)) {
      setNewTag('');
      return;
    }
    await savePatch({ tags: [...asset.tags, clean] });
    setNewTag('');
  };

  const handleRemoveTag = async (tag: string) => {
    await savePatch({ tags: asset.tags.filter((t) => t !== tag) });
  };

  const handleExportAi = async () => {
    setExportingAi(true);
    try {
      const res = await window.lumifetch.exportAiPackage({
        filePath: asset.filePath,
        assetId: asset.id,
        sceneThreshold: 0.3,
        includeVideo: false,
        createZip: true,
      });
      onToast('success', `AI 分析素材包已导出（${res.shotCount} 个镜头分镜）`);
      await window.lumifetch.showItemInFolder(res.zipPath || res.folderPath);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      setExportingAi(false);
    }
  };

  const handleCaptureFrame = async () => {
    const v = videoRef.current;
    const t = v ? v.currentTime : 0;
    setCapturingFrame(true);
    try {
      const res = await window.lumifetch.captureVideoFrame(asset.filePath, t);
      onToast('success', `已保存原画高清截图（${formatBytes(res.fileSize)}）`);
      await window.lumifetch.showItemInFolder(res.outputPath);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      setCapturingFrame(false);
    }
  };

  const handleExtractToMusic = async () => {
    setExtractingMusic(true);
    try {
      const created = await window.lumifetch.extractMusicFromVideo(asset.id);
      onMusicExtracted?.(created);
      onToast('success', `已提取配乐并完成 BPM 与波形分析，已加入音乐素材库`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      setExtractingMusic(false);
    }
  };

  const handleDelete = async (deleteFile: boolean) => {
    await window.lumifetch.deleteAsset(asset.id, deleteFile);
    onDeleted(asset.id);
    onToast('info', deleteFile ? '已移除素材并删除本地文件' : '已从素材库移除记录');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-6 bg-black/70 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="animate-lumi-in w-full max-w-5xl max-h-[88vh] rounded-2xl overflow-hidden flex flex-col lg:flex-row"
        style={{
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-strong)',
          boxShadow: 'var(--shadow-modal)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left: Video / GIF Player Stage */}
        <div className="flex-1 bg-black flex flex-col justify-between min-w-0">
          <div className="flex-1 flex items-center justify-center min-h-[320px] max-h-[68vh] bg-black">
            {asset.fileExists !== false ? (
              isGif ? (
                <img
                  key={asset.filePath}
                  src={toMediaUrl(asset.filePath)}
                  alt={asset.title}
                  className="max-w-full max-h-[68vh] object-contain"
                />
              ) : (
                <video
                  ref={videoRef}
                  key={asset.filePath}
                  src={toStreamUrl(asset.filePath)}
                  poster={asset.thumbPath ? toMediaUrl(asset.thumbPath) : undefined}
                  controls
                  playsInline
                  preload="metadata"
                  onError={() => onToast('error', '视频播放加载失败，请检查文件是否完整或尝试在工具箱转为剪辑兼容格式')}
                  className="w-full h-full max-h-[68vh] object-contain"
                />
              )
            ) : (
              <div className="text-center p-8 space-y-2 text-zinc-400">
                <div className="text-[14px] font-medium text-zinc-200">本地文件已移动或删除</div>
                <div className="text-[12px] font-mono-code break-all">{asset.filePath}</div>
              </div>
            )}
          </div>

          {/* Playback rate + Frame-study quick strip */}
          {asset.fileExists !== false && !isGif && (
            <div
              className="px-4 py-1.5 flex items-center justify-between gap-2 text-[11.5px]"
              style={{
                backgroundColor: 'var(--bg-well)',
                borderTop: '1px solid var(--border-hairline)',
                color: 'var(--text-tertiary)',
              }}
            >
              <div className="flex items-center gap-1">
                <span>倍速：</span>
                {[0.5, 1, 1.25, 1.5, 2].map((rate) => (
                  <button
                    key={rate}
                    onClick={() => setPlaybackRate(rate)}
                    className="px-1.5 py-0.5 rounded font-mono-code cursor-pointer transition-colors"
                    style={{
                      backgroundColor: playbackRate === rate ? 'var(--accent-soft)' : 'transparent',
                      color: playbackRate === rate ? 'var(--accent)' : 'var(--text-secondary)',
                    }}
                  >
                    {rate}x
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <span className="hidden sm:inline opacity-75">空格播放 · 暂停按 ←/→ 逐帧微调</span>
                <button
                  onClick={() => void handleCaptureFrame()}
                  disabled={capturingFrame}
                  className="lumi-btn-secondary px-2 py-0.5 rounded text-[11px] flex items-center gap-1 cursor-pointer"
                  title="以原始分辨率导出当前画面为 PNG"
                >
                  {capturingFrame ? <Loader2 className="w-3 h-3 animate-spin" /> : <Camera className="w-3 h-3" />}
                  <span>截当前帧</span>
                </button>
              </div>
            </div>
          )}

          {/* Bottom quick action strip */}
          <div
            className="px-4 py-3 flex items-center justify-between gap-2 flex-wrap"
            style={{
              backgroundColor: 'var(--bg-sidebar)',
              borderTop: '1px solid var(--border-hairline)',
            }}
          >
            <div className="flex items-center gap-2 flex-wrap">
              <button
                onClick={() => {
                  onSendToToolbox(asset);
                  onClose();
                }}
                className="lumi-btn-secondary px-3 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 cursor-pointer"
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>发送到工具箱</span>
              </button>
              {!isGif && (
                <button
                  onClick={() => void handleExtractToMusic()}
                  disabled={extractingMusic || asset.fileExists === false}
                  className="lumi-btn-secondary px-3 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 cursor-pointer"
                  title="无损提取视频音轨并自动分析 BPM、波形后收入音乐素材库"
                >
                  {extractingMusic ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Music className="w-3.5 h-3.5" />
                  )}
                  <span>{extractingMusic ? '提取分析中…' : '提取配乐入库'}</span>
                </button>
              )}
              <button
                onClick={() => void handleExportAi()}
                disabled={exportingAi || asset.fileExists === false}
                className="lumi-btn-primary px-3 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 cursor-pointer"
              >
                {exportingAi ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>{exportingAi ? '正在生成 AI 素材包…' : '导出 AI 分析素材包'}</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => void window.lumifetch.showItemInFolder(asset.filePath)}
                className="lumi-btn-secondary px-2.5 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 cursor-pointer"
                title="在资源管理器中定位文件"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>文件位置</span>
              </button>
              {asset.sourceUrl && (
                <button
                  onClick={() => void window.lumifetch.openExternalUrl(asset.sourceUrl)}
                  className="lumi-btn-secondary px-2.5 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 cursor-pointer"
                  title="打开原始视频网页"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>原网页</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Right: Inspector Panel */}
        <div
          className="w-full lg:w-[340px] shrink-0 flex flex-col overflow-y-auto"
          style={{ borderLeft: '1px solid var(--border-hairline)' }}
        >
          <div
            className="px-4 py-3 flex items-center justify-between shrink-0"
            style={{ borderBottom: '1px solid var(--border-hairline)' }}
          >
            <div className="flex items-center gap-2">
              <PlatformBadge platform={asset.platform} />
              <button
                onClick={() => void savePatch({ isFavorite: !asset.isFavorite })}
                className="p-1.5 rounded-lg lumi-btn-ghost cursor-pointer"
                title={asset.isFavorite ? '取消收藏' : '加入收藏夹'}
              >
                <Star
                  className="w-4 h-4"
                  style={{
                    color: asset.isFavorite ? 'var(--accent)' : 'var(--text-tertiary)',
                    fill: asset.isFavorite ? 'var(--accent)' : 'none',
                  }}
                />
              </button>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg lumi-btn-ghost cursor-pointer"
              aria-label="关闭"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 space-y-4 flex-1">
            {/* Title */}
            <div className="space-y-1">
              <label className="text-[11px] font-medium" style={{ color: 'var(--text-tertiary)' }}>
                素材名称
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => {
                  if (title.trim() && title !== asset.title) {
                    void savePatch({ title: title.trim() });
                  }
                }}
                className="w-full lumi-input rounded-lg px-2.5 py-1.5 text-[13px] font-medium select-text"
              />
            </div>

            {/* Technical Spec Grid */}
            <div className="lumi-well rounded-xl p-3 grid grid-cols-2 gap-y-2 gap-x-3 text-[11.5px]">
              <div>
                <div style={{ color: 'var(--text-tertiary)' }}>分辨率 / 帧率</div>
                <div className="font-medium tabular-nums">
                  {asset.width && asset.height ? `${asset.width}×${asset.height}` : asset.resolutionLabel || '—'}
                  {asset.fps ? ` · ${asset.fps}fps` : ''}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--text-tertiary)' }}>时长 / 体积</div>
                <div className="font-medium tabular-nums">
                  {formatDuration(asset.duration)} · {formatBytes(asset.fileSize)}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--text-tertiary)' }}>视频 / 音频编码</div>
                <div className="font-mono-code font-medium uppercase">
                  {asset.vcodec || '—'} / {asset.acodec || '—'}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--text-tertiary)' }}>作者 / 收录时间</div>
                <div className="truncate font-medium" title={formatDateTime(asset.createdAt)}>
                  {asset.author || '未知'}
                </div>
              </div>
            </div>

            {/* Category Selector */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-medium" style={{ color: 'var(--text-tertiary)' }}>
                自定义分类
              </label>
              <select
                value={asset.categoryId || ''}
                onChange={(e) => void savePatch({ categoryId: e.target.value || null })}
                className="w-full lumi-input rounded-lg px-2.5 py-1.5 text-[12.5px] cursor-pointer"
              >
                <option value="">未分类</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Tags */}
            <div className="space-y-2">
              <label className="text-[11px] font-medium flex items-center gap-1" style={{ color: 'var(--text-tertiary)' }}>
                <Tag className="w-3 h-3" />
                <span>标签</span>
              </label>
              <div className="flex flex-wrap gap-1.5">
                {asset.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11.5px]"
                    style={{
                      backgroundColor: 'var(--bg-well)',
                      border: '1px solid var(--border-hairline)',
                    }}
                  >
                    <span>#{tag}</span>
                    <button
                      onClick={() => void handleRemoveTag(tag)}
                      className="opacity-60 hover:opacity-100 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newTag}
                  onChange={(e) => setNewTag(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleAddTag()}
                  placeholder="输入标签后按回车…"
                  className="flex-1 lumi-input rounded-lg px-2.5 py-1 text-[12px] select-text"
                />
                <button
                  onClick={() => void handleAddTag()}
                  className="lumi-btn-secondary px-2 py-1 rounded-lg cursor-pointer"
                  title="添加标签"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Personal Notes */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-medium" style={{ color: 'var(--text-tertiary)' }}>
                  拉片笔记 / 分镜备注
                </label>
                {notes !== (asset.notes || '') && (
                  <button
                    onClick={() => void savePatch({ notes })}
                    className="text-[11px] flex items-center gap-0.5 cursor-pointer"
                    style={{ color: 'var(--accent)' }}
                  >
                    <Check className="w-3 h-3" />
                    <span>保存</span>
                  </button>
                )}
              </div>
              <textarea
                rows={4}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                onBlur={() => {
                  if (notes !== (asset.notes || '')) {
                    void savePatch({ notes });
                  }
                }}
                placeholder="记录镜头节奏、灯光构图、剪辑参考点…"
                className="w-full lumi-input rounded-lg p-2.5 text-[12px] resize-none select-text"
              />
            </div>

            {/* Delete Section */}
            <div className="pt-3" style={{ borderTop: '1px solid var(--border-hairline)' }}>
              {!confirmDelete ? (
                <button
                  onClick={() => setConfirmDelete(true)}
                  className="w-full py-1.5 rounded-lg text-[12px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors hover:bg-red-500/10"
                  style={{ color: 'var(--danger)' }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>移除该素材</span>
                </button>
              ) : (
                <div className="space-y-2">
                  <div className="text-[11.5px] text-center" style={{ color: 'var(--text-secondary)' }}>
                    请选择移除方式：
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => void handleDelete(false)}
                      className="lumi-btn-secondary py-1.5 rounded-lg text-[12px] cursor-pointer"
                    >
                      仅移出库
                    </button>
                    <button
                      onClick={() => void handleDelete(true)}
                      className="py-1.5 rounded-lg text-[12px] font-medium bg-red-600 text-white hover:bg-red-500 cursor-pointer"
                    >
                      连同文件删除
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
