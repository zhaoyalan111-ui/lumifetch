import React, { useEffect, useRef, useState } from 'react';
import {
  FileVideo,
  Scissors,
  RefreshCw,
  Music,
  Images,
  Sparkles,
  Info,
  FolderOpen,
  Loader2,
  CheckCircle2,
  Package,
  Upload,
} from 'lucide-react';
import { formatBytes, formatDuration, formatTimestampMs } from '@shared/platforms';
import type {
  AiPackageResult,
  MediaAsset,
  MediaProbeResult,
  StoryboardResult,
  ToolboxProgressEvent,
} from '@shared/types';
import { toMediaUrl, toStreamUrl } from '../utils/mediaUrl';

interface ToolboxViewProps {
  assets: MediaAsset[];
  initialAsset: MediaAsset | null;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

type ToolTab = 'probe' | 'trim' | 'convert' | 'audio' | 'frames' | 'storyboard';

export const ToolboxView: React.FC<ToolboxViewProps> = ({ assets, initialAsset, onToast }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<string>(initialAsset?.filePath || '');
  const [selectedAssetId, setSelectedAssetId] = useState<string | undefined>(initialAsset?.id);
  const [activeTab, setActiveTab] = useState<ToolTab>('storyboard');

  const [probe, setProbe] = useState<MediaProbeResult | null>(null);
  const [probing, setProbing] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);

  // Job progress
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ percent: number; text: string } | null>(null);
  const [lastOutputPath, setLastOutputPath] = useState<string>('');
  const [lastOutputSummary, setLastOutputSummary] = useState<string>('');

  // Trim options
  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(10);
  const [losslessTrim, setLosslessTrim] = useState(true);

  // Convert & Compress options
  const [targetFormat, setTargetFormat] = useState<'mp4' | 'mov' | 'mkv' | 'webm' | 'gif'>('mp4');
  const [editCompatible, setEditCompatible] = useState(true);
  const [compressLevel, setCompressLevel] = useState<'light' | 'balanced' | 'compact'>('balanced');
  const [compressMaxHeight, setCompressMaxHeight] = useState<number | undefined>(undefined);

  // Audio options
  const [audioFormat, setAudioFormat] = useState<'mp3' | 'wav' | 'flac' | 'm4a'>('mp3');
  const [audioBitrate, setAudioBitrate] = useState('256k');

  // Frames / Keyframes options
  const [extractFps, setExtractFps] = useState(1);
  const [frameImageFormat, setFrameImageFormat] = useState<'jpg' | 'png'>('jpg');
  const [keyframeCount, setKeyframeCount] = useState(16);

  // Storyboard / AI Package options
  const [sceneThreshold, setSceneThreshold] = useState(0.3);
  const [storyboardCols, setStoryboardCols] = useState(4);
  const [storyboardResult, setStoryboardResult] = useState<StoryboardResult | null>(null);
  const [aiPkgResult, setAiPkgResult] = useState<AiPackageResult | null>(null);
  const [includeVideoInPkg, setIncludeVideoInPkg] = useState(false);

  useEffect(() => {
    if (initialAsset?.filePath) {
      setSelectedFile(initialAsset.filePath);
      setSelectedAssetId(initialAsset.id);
    }
  }, [initialAsset]);

  useEffect(() => {
    const unsub = window.lumifetch.onToolboxProgress((ev: ToolboxProgressEvent) => {
      setProgress({ percent: ev.percent, text: ev.statusText });
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!selectedFile) {
      setProbe(null);
      return;
    }
    let cancelled = false;
    setProbing(true);
    setStoryboardResult(null);
    setAiPkgResult(null);
    setLastOutputPath('');
    setLastOutputSummary('');
    void window.lumifetch
      .probeMedia(selectedFile)
      .then((res) => {
        if (!cancelled) {
          setProbe(res);
          setStartSec(0);
          setEndSec(Math.max(1, Number(res.duration.toFixed(1))));
        }
      })
      .catch((err) => {
        if (!cancelled) onToast('error', err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setProbing(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFile]);

  const handleBrowseFile = async () => {
    const picked = await window.lumifetch.pickLocalVideoFiles();
    if (picked[0]) {
      setSelectedFile(picked[0]);
      setSelectedAssetId(undefined);
    }
  };

  const runJob = async <T,>(fn: () => Promise<T>, onSuccess: (res: T) => void) => {
    if (!selectedFile) {
      onToast('info', '请先选择要处理的视频文件');
      return;
    }
    setBusy(true);
    setProgress({ percent: 5, text: '正在启动本地 FFmpeg 处理…' });
    setLastOutputPath('');
    setLastOutputSummary('');
    try {
      const res = await fn();
      onSuccess(res);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setTimeout(() => setProgress(null), 1200);
    }
  };

  const tabs: Array<{ id: ToolTab; label: string; icon: React.FC<{ className?: string }> }> = [
    { id: 'storyboard', label: '镜头分镜与 AI 包', icon: Sparkles },
    { id: 'trim', label: '裁剪与截取', icon: Scissors },
    { id: 'convert', label: '格式转换与压缩', icon: RefreshCw },
    { id: 'audio', label: '音频提取', icon: Music },
    { id: 'frames', label: '抽帧与关键帧', icon: Images },
    { id: 'probe', label: '详细媒体参数', icon: Info },
  ];

  return (
    <div className="h-full flex flex-col">
      {/* Top Source Selection Bar */}
      <div
        className="px-8 py-4 flex items-center justify-between gap-4 shrink-0 flex-wrap"
        style={{ borderBottom: '1px solid var(--border-hairline)' }}
      >
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight">本地视频工具箱</h1>
          <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
            全部基于内置 FFmpeg / FFprobe 本地运行，支持无损裁剪、格式压缩、镜头切换识别与 AI 分析包导出。
          </p>
        </div>

        <div className="flex items-center gap-2">
          {assets.length > 0 && (
            <select
              value={selectedFile}
              onChange={(e) => {
                const fp = e.target.value;
                setSelectedFile(fp);
                const hit = assets.find((a) => a.filePath === fp);
                setSelectedAssetId(hit?.id);
              }}
              className="lumi-input rounded-lg px-3 py-1.5 text-[12.5px] max-w-[260px] cursor-pointer"
            >
              <option value="">从素材库选择视频…</option>
              {assets.map((a) => (
                <option key={a.id} value={a.filePath}>
                  {a.title} ({a.resolutionLabel || '视频'})
                </option>
              ))}
            </select>
          )}
          <button
            onClick={() => void handleBrowseFile()}
            className="lumi-btn-secondary px-3 py-1.5 rounded-lg text-[12.5px] flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>选择本地文件</span>
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="flex-1 overflow-y-auto px-8 py-5">
        {!selectedFile ? (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) {
                const p = window.lumifetch.getPathForFile(f);
                if (p) setSelectedFile(p);
              }
            }}
            className="h-[420px] max-w-3xl mx-auto rounded-2xl flex flex-col items-center justify-center text-center p-8 space-y-3 border-2 border-dashed transition-colors"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <FileVideo className="w-6 h-6" />
            </div>
            <div className="text-[15px] font-semibold">拖入本地视频，或从上方素材库选取</div>
            <p className="text-[12.5px] max-w-md" style={{ color: 'var(--text-secondary)' }}>
              支持无损裁剪、任意时间段截取、压制体积、音频提取、自定义 FPS 抽帧、镜头切换识别与带时间戳分镜预览图。
            </p>
            <button
              onClick={() => void handleBrowseFile()}
              className="lumi-btn-primary px-4 py-2 rounded-xl text-[13px] cursor-pointer mt-1"
            >
              浏览本地视频文件
            </button>
          </div>
        ) : (
          <div className="max-w-6xl mx-auto space-y-5">
            {/* Compact Preview + Quick Stats Strip */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 bg-black rounded-2xl overflow-hidden flex flex-col border border-white/10">
                <video
                  ref={videoRef}
                  key={selectedFile}
                  src={toStreamUrl(selectedFile)}
                  controls
                  preload="metadata"
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onError={() => onToast('error', '视频预览加载失败，可使用下方工具箱检测或转码')}
                  className="w-full aspect-video object-contain bg-black"
                />
                <div
                  className="px-3 py-2 flex items-center justify-between text-[11.5px] tabular-nums"
                  style={{ backgroundColor: 'var(--bg-sidebar)', color: 'var(--text-secondary)' }}
                >
                  <span>当前位置：{formatTimestampMs(currentTime)}</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => setStartSec(Number(currentTime.toFixed(1)))}
                      className="lumi-btn-secondary px-2 py-0.5 rounded text-[11px] cursor-pointer"
                    >
                      设为起点 IN
                    </button>
                    <button
                      onClick={() => setEndSec(Number(currentTime.toFixed(1)))}
                      className="lumi-btn-secondary px-2 py-0.5 rounded text-[11px] cursor-pointer"
                    >
                      设为终点 OUT
                    </button>
                  </div>
                </div>
              </div>

              {/* File Overview & Tool Selector */}
              <div className="lg:col-span-7 lumi-surface rounded-2xl p-4 flex flex-col justify-between space-y-4">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[14.5px] font-semibold truncate select-text">
                        {probe?.fileName || selectedFile.split(/[/\\]/).pop()}
                      </div>
                      <div className="text-[11px] font-mono-code truncate" style={{ color: 'var(--text-tertiary)' }}>
                        {selectedFile}
                      </div>
                    </div>
                    {probing && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                  </div>

                  {probe && (
                    <div className="grid grid-cols-4 gap-2 pt-1">
                      <div className="lumi-well rounded-lg px-2.5 py-2">
                        <div className="text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>分辨率</div>
                        <div className="text-[12.5px] font-semibold tabular-nums">
                          {probe.width}×{probe.height}
                        </div>
                      </div>
                      <div className="lumi-well rounded-lg px-2.5 py-2">
                        <div className="text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>帧率 / 时长</div>
                        <div className="text-[12.5px] font-semibold tabular-nums">
                          {probe.fps || '—'}fps · {formatDuration(probe.duration)}
                        </div>
                      </div>
                      <div className="lumi-well rounded-lg px-2.5 py-2">
                        <div className="text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>视频 / 音频</div>
                        <div className="text-[12.5px] font-semibold font-mono-code uppercase">
                          {probe.vcodec || '—'} / {probe.acodec || '无'}
                        </div>
                      </div>
                      <div className="lumi-well rounded-lg px-2.5 py-2">
                        <div className="text-[10.5px]" style={{ color: 'var(--text-tertiary)' }}>码率 / 体积</div>
                        <div className="text-[12.5px] font-semibold tabular-nums">
                          {probe.bitrate ? `${(probe.bitrate / 1_000_000).toFixed(1)}M` : '—'} · {formatBytes(probe.fileSize)}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Tool Selector Pills */}
                <div className="flex flex-wrap gap-1.5">
                  {tabs.map((t) => {
                    const Icon = t.icon;
                    const active = activeTab === t.id;
                    return (
                      <button
                        key={t.id}
                        onClick={() => setActiveTab(t.id)}
                        className="px-3 py-1.5 rounded-lg text-[12px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
                        style={{
                          backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-well)',
                          color: active ? 'var(--accent)' : 'var(--text-secondary)',
                          border: `1px solid ${active ? 'var(--accent)' : 'var(--border-hairline)'}`,
                        }}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Live Progress Bar */}
            {progress && (
              <div className="lumi-surface rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between text-[12.5px]">
                  <span className="flex items-center gap-2 font-medium">
                    <Loader2 className="w-4 h-4 animate-spin" style={{ color: 'var(--accent)' }} />
                    <span>{progress.text}</span>
                  </span>
                  <span className="tabular-nums font-semibold" style={{ color: 'var(--accent)' }}>
                    {progress.percent}%
                  </span>
                </div>
                <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-well)' }}>
                  <div
                    className="h-full rounded-full transition-all duration-200"
                    style={{ width: `${progress.percent}%`, backgroundColor: 'var(--accent)' }}
                  />
                </div>
              </div>
            )}

            {/* Output Result Banner */}
            {lastOutputPath && (
              <div
                className="animate-lumi-in rounded-xl p-3.5 flex items-center justify-between gap-3"
                style={{
                  backgroundColor: 'var(--success-soft)',
                  border: '1px solid rgba(34,197,94,0.28)',
                }}
              >
                <div className="flex items-center gap-2.5 min-w-0 text-[12.5px]">
                  <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--success)' }} />
                  <div className="min-w-0">
                    <div className="font-semibold">{lastOutputSummary}</div>
                    <div className="text-[11px] font-mono-code truncate" style={{ color: 'var(--text-secondary)' }}>
                      {lastOutputPath}
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => void window.lumifetch.showItemInFolder(lastOutputPath)}
                  className="lumi-btn-secondary px-3 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>打开位置</span>
                </button>
              </div>
            )}

            {/* Active Tool Panel */}
            <div className="lumi-surface rounded-2xl p-5">
              {activeTab === 'storyboard' && (
                <div className="space-y-5">
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div className="space-y-1">
                      <h2 className="text-[15px] font-semibold">自动镜头切换识别 · 带时间戳分镜预览图 · AI 分析素材包</h2>
                      <p className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                        使用本地场景变化检测算法自动定位每个镜头的切点，生成高清分镜总览图并一键打包给多模态 AI 进行拆解分析。
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="lumi-well rounded-xl p-3.5 space-y-2">
                      <div className="flex items-center justify-between text-[12px]">
                        <span style={{ color: 'var(--text-secondary)' }}>镜头切换灵敏度</span>
                        <span className="font-mono-code font-semibold">{sceneThreshold.toFixed(2)}</span>
                      </div>
                      <input
                        type="range"
                        min={0.15}
                        max={0.6}
                        step={0.05}
                        value={sceneThreshold}
                        onChange={(e) => setSceneThreshold(Number(e.target.value))}
                        className="w-full accent-amber-500"
                      />
                      <div className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                        数值越低越敏感（识别镜头更多），默认 0.30 适合常规视频。
                      </div>
                    </div>

                    <div className="lumi-well rounded-xl p-3.5 space-y-2">
                      <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>分镜总览图列数</div>
                      <div className="flex gap-2">
                        {[3, 4, 5].map((c) => (
                          <button
                            key={c}
                            onClick={() => setStoryboardCols(c)}
                            className="flex-1 py-1.5 rounded-lg text-[12px] font-medium cursor-pointer"
                            style={{
                              backgroundColor: storyboardCols === c ? 'var(--accent-soft)' : 'var(--bg-surface)',
                              color: storyboardCols === c ? 'var(--accent)' : 'var(--text-secondary)',
                              border: `1px solid ${storyboardCols === c ? 'var(--accent)' : 'var(--border-hairline)'}`,
                            }}
                          >
                            {c} 列
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="lumi-well rounded-xl p-3.5 flex flex-col justify-between space-y-2">
                      <label className="inline-flex items-center gap-2 text-[12px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeVideoInPkg}
                          onChange={(e) => setIncludeVideoInPkg(e.target.checked)}
                          className="accent-amber-500"
                        />
                        <span>AI 素材包中包含原视频副本</span>
                      </label>
                      <div className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                        默认包含 storyboard.png、镜头帧、manifest.json 与 AI 分析说明。
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 flex-wrap">
                    <button
                      disabled={busy}
                      onClick={() =>
                        void runJob(
                          () =>
                            window.lumifetch.generateStoryboard(selectedFile, {
                              threshold: sceneThreshold,
                              maxShots: 24,
                              columns: storyboardCols,
                            }),
                          (res) => {
                            setStoryboardResult(res);
                            setLastOutputPath(res.storyboardPath);
                            setLastOutputSummary(`已识别 ${res.totalShots} 个镜头并生成带时间戳分镜预览图`);
                            onToast('success', `分镜生成完成，共 ${res.totalShots} 个镜头`);
                          },
                        )
                      }
                      className="lumi-btn-primary px-4 py-2 rounded-xl text-[13px] flex items-center gap-2 cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>生成镜头分镜预览图</span>
                    </button>

                    <button
                      disabled={busy}
                      onClick={() =>
                        void runJob(
                          () =>
                            window.lumifetch.exportAiPackage({
                              filePath: selectedFile,
                              assetId: selectedAssetId,
                              sceneThreshold,
                              includeVideo: includeVideoInPkg,
                              createZip: true,
                            }),
                          (res) => {
                            setAiPkgResult(res);
                            setLastOutputPath(res.zipPath || res.folderPath);
                            setLastOutputSummary(`AI 分析素材包已导出（${res.shotCount} 个镜头 + ZIP 压缩包）`);
                            onToast('success', 'AI 分析素材包已生成');
                          },
                        )
                      }
                      className="lumi-btn-secondary px-4 py-2 rounded-xl text-[13px] flex items-center gap-2 cursor-pointer"
                    >
                      <Package className="w-4 h-4" />
                      <span>一键导出 AI 分析素材包 (.zip)</span>
                    </button>
                  </div>

                  {/* Storyboard Preview Image + Shot Timeline */}
                  {(storyboardResult || aiPkgResult?.storyboardPath) && (
                    <div className="space-y-4 pt-3" style={{ borderTop: '1px solid var(--border-hairline)' }}>
                      <div className="flex items-center justify-between">
                        <span className="text-[13px] font-semibold">带时间戳分镜总览图</span>
                        <button
                          onClick={() =>
                            void window.lumifetch.openPath(
                              storyboardResult?.storyboardPath || aiPkgResult?.storyboardPath || '',
                            )
                          }
                          className="lumi-btn-secondary px-2.5 py-1 rounded-lg text-[12px] cursor-pointer"
                        >
                          查看原尺寸大图
                        </button>
                      </div>
                      <img
                        src={toMediaUrl(storyboardResult?.storyboardPath || aiPkgResult?.storyboardPath || '')}
                        alt="带时间戳分镜预览图"
                        className="w-full rounded-xl border border-white/10"
                      />

                      {storyboardResult && storyboardResult.shots.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-[12.5px] font-semibold">
                            镜头时间轴明细（点击跳转预览）
                          </div>
                          <div className="grid grid-cols-3 md:grid-cols-6 gap-2.5">
                            {storyboardResult.shots.map((shot) => (
                              <button
                                key={shot.index}
                                onClick={() => {
                                  if (videoRef.current) {
                                    videoRef.current.currentTime = shot.timestampSec;
                                    void videoRef.current.play();
                                  }
                                }}
                                className="lumi-well rounded-lg overflow-hidden text-left hover:border-amber-500/50 transition-colors cursor-pointer"
                              >
                                <img
                                  src={toMediaUrl(shot.framePath)}
                                  alt={`镜头 ${shot.index}`}
                                  className="w-full aspect-video object-cover"
                                />
                                <div className="px-2 py-1 flex items-center justify-between text-[10.5px] tabular-nums">
                                  <span className="font-semibold">#{String(shot.index).padStart(2, '0')}</span>
                                  <span style={{ color: 'var(--text-tertiary)' }}>
                                    {formatTimestampMs(shot.timestampSec)}
                                  </span>
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'trim' && (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <h2 className="text-[15px] font-semibold">视频无损裁剪与自定义时间段截取</h2>
                    <p className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                      在左侧预览播放器拖动进度条点击「设为起点 / 终点」，或直接输入精确秒数。
                    </p>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="space-y-1">
                      <label className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        起始时间（秒） · {formatTimestampMs(startSec)}
                      </label>
                      <input
                        type="number"
                        step={0.1}
                        min={0}
                        max={probe?.duration || 99999}
                        value={startSec}
                        onChange={(e) => setStartSec(Math.max(0, Number(e.target.value)))}
                        className="w-full lumi-input rounded-lg px-3 py-2 text-[13px] tabular-nums select-text"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        结束时间（秒） · {formatTimestampMs(endSec)}
                      </label>
                      <input
                        type="number"
                        step={0.1}
                        min={0}
                        max={probe?.duration || 99999}
                        value={endSec}
                        onChange={(e) => setEndSec(Math.max(0, Number(e.target.value)))}
                        className="w-full lumi-input rounded-lg px-3 py-2 text-[13px] tabular-nums select-text"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        截取模式
                      </label>
                      <div className="flex gap-2">
                        <button
                          onClick={() => setLosslessTrim(true)}
                          className="flex-1 py-2 rounded-lg text-[12px] font-medium cursor-pointer"
                          style={{
                            backgroundColor: losslessTrim ? 'var(--accent-soft)' : 'var(--bg-well)',
                            color: losslessTrim ? 'var(--accent)' : 'var(--text-secondary)',
                            border: `1px solid ${losslessTrim ? 'var(--accent)' : 'var(--border-hairline)'}`,
                          }}
                        >
                          无损极速裁剪
                        </button>
                        <button
                          onClick={() => setLosslessTrim(false)}
                          className="flex-1 py-2 rounded-lg text-[12px] font-medium cursor-pointer"
                          style={{
                            backgroundColor: !losslessTrim ? 'var(--accent-soft)' : 'var(--bg-well)',
                            color: !losslessTrim ? 'var(--accent)' : 'var(--text-secondary)',
                            border: `1px solid ${!losslessTrim ? 'var(--accent)' : 'var(--border-hairline)'}`,
                          }}
                        >
                          帧精确重编码
                        </button>
                      </div>
                    </div>
                  </div>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void runJob(
                        () =>
                          window.lumifetch.trimVideo(selectedFile, {
                            startSec,
                            endSec,
                            lossless: losslessTrim,
                          }),
                        (res) => {
                          setLastOutputPath(res.outputPath);
                          setLastOutputSummary(
                            `截取成功（时长 ${formatDuration(res.duration)} · ${formatBytes(res.fileSize)}）`,
                          );
                          onToast('success', '视频片段截取完成');
                        },
                      )
                    }
                    className="lumi-btn-primary px-5 py-2 rounded-xl text-[13px] cursor-pointer"
                  >
                    开始裁剪输出
                  </button>
                </div>
              )}

              {activeTab === 'convert' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {/* Format Convert */}
                  <div className="space-y-4">
                    <div>
                      <h3 className="text-[14.5px] font-semibold">视频格式转换</h3>
                      <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        转换封装或输出高兼容剪辑格式及高质量 GIF。
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {(['mp4', 'mov', 'mkv', 'webm', 'gif'] as const).map((fmt) => (
                        <button
                          key={fmt}
                          onClick={() => setTargetFormat(fmt)}
                          className="px-3 py-1.5 rounded-lg text-[12px] font-mono-code uppercase cursor-pointer"
                          style={{
                            backgroundColor: targetFormat === fmt ? 'var(--accent-soft)' : 'var(--bg-well)',
                            color: targetFormat === fmt ? 'var(--accent)' : 'var(--text-secondary)',
                            border: `1px solid ${targetFormat === fmt ? 'var(--accent)' : 'var(--border-hairline)'}`,
                          }}
                        >
                          {fmt}
                        </button>
                      ))}
                    </div>
                    <label className="inline-flex items-center gap-2 text-[12px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editCompatible}
                        onChange={(e) => setEditCompatible(e.target.checked)}
                        className="accent-amber-500"
                      />
                      <span>强制转换为剪辑兼容编码（H.264 yuv420p + AAC）</span>
                    </label>
                    <div>
                      <button
                        disabled={busy}
                        onClick={() =>
                          void runJob(
                            () =>
                              window.lumifetch.convertVideo(selectedFile, {
                                targetFormat,
                                editCompatible,
                              }),
                            (res) => {
                              setLastOutputPath(res.outputPath);
                              setLastOutputSummary(`格式转换完成（${formatBytes(res.fileSize)}）`);
                              onToast('success', `已输出 ${targetFormat.toUpperCase()} 文件`);
                            },
                          )
                        }
                        className="lumi-btn-primary px-4 py-2 rounded-xl text-[13px] cursor-pointer"
                      >
                        开始转换
                      </button>
                    </div>
                  </div>

                  {/* Video Compress */}
                  <div
                    className="space-y-4 md:pl-6"
                    style={{ borderLeft: '1px solid var(--border-hairline)' }}
                  >
                    <div>
                      <h3 className="text-[14.5px] font-semibold">视频压缩</h3>
                      <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        使用 H.264 恒定画质模式智能瘦身，适合分享或归档。
                      </p>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'light', title: '画质优先', desc: 'CRF 20' },
                          { id: 'balanced', title: '均衡推荐', desc: 'CRF 24' },
                          { id: 'compact', title: '体积优先', desc: 'CRF 28' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          onClick={() => setCompressLevel(opt.id)}
                          className="p-2.5 rounded-xl text-left cursor-pointer"
                          style={{
                            backgroundColor: compressLevel === opt.id ? 'var(--accent-soft)' : 'var(--bg-well)',
                            border: `1px solid ${compressLevel === opt.id ? 'var(--accent)' : 'var(--border-hairline)'}`,
                          }}
                        >
                          <div className="text-[12.5px] font-semibold">{opt.title}</div>
                          <div className="text-[11px] font-mono-code" style={{ color: 'var(--text-tertiary)' }}>
                            {opt.desc}
                          </div>
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-2 text-[12px]">
                      <span style={{ color: 'var(--text-secondary)' }}>分辨率限制：</span>
                      <select
                        value={compressMaxHeight ?? ''}
                        onChange={(e) =>
                          setCompressMaxHeight(e.target.value ? Number(e.target.value) : undefined)
                        }
                        className="lumi-input rounded-lg px-2.5 py-1 text-[12px] cursor-pointer"
                      >
                        <option value="">保持原分辨率</option>
                        <option value="1080">限制最高 1080P</option>
                        <option value="720">限制最高 720P</option>
                      </select>
                    </div>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void runJob(
                          () =>
                            window.lumifetch.compressVideo(selectedFile, {
                              level: compressLevel,
                              maxHeight: compressMaxHeight,
                            }),
                          (res) => {
                            setLastOutputPath(res.outputPath);
                            setLastOutputSummary(
                              `压缩完成：${formatBytes(res.originalSize)} → ${formatBytes(res.compressedSize)}（节省 ${res.savedPercent}%）`,
                            );
                            onToast('success', `压缩完成，体积减少 ${res.savedPercent}%`);
                          },
                        )
                      }
                      className="lumi-btn-secondary px-4 py-2 rounded-xl text-[13px] cursor-pointer"
                    >
                      开始压缩
                    </button>
                  </div>
                </div>
              )}

              {activeTab === 'audio' && (
                <div className="space-y-4">
                  <div>
                    <h2 className="text-[15px] font-semibold">音频提取</h2>
                    <p className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                      从视频中提取纯音轨，支持剪辑无损 WAV、高品质 MP3、FLAC 或 M4A 无损直出。
                    </p>
                  </div>
                  <div className="flex items-center gap-3 flex-wrap">
                    {(['mp3', 'wav', 'flac', 'm4a'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        onClick={() => setAudioFormat(fmt)}
                        className="px-3.5 py-1.5 rounded-lg text-[12.5px] font-mono-code uppercase cursor-pointer"
                        style={{
                          backgroundColor: audioFormat === fmt ? 'var(--accent-soft)' : 'var(--bg-well)',
                          color: audioFormat === fmt ? 'var(--accent)' : 'var(--text-secondary)',
                          border: `1px solid ${audioFormat === fmt ? 'var(--accent)' : 'var(--border-hairline)'}`,
                        }}
                      >
                        {fmt}
                      </button>
                    ))}
                    {(audioFormat === 'mp3' || audioFormat === 'm4a') && (
                      <select
                        value={audioBitrate}
                        onChange={(e) => setAudioBitrate(e.target.value)}
                        className="lumi-input rounded-lg px-2.5 py-1.5 text-[12px] cursor-pointer"
                      >
                        <option value="320k">320 kbps 极高</option>
                        <option value="256k">256 kbps 推荐</option>
                        <option value="192k">192 kbps 标准</option>
                      </select>
                    )}
                  </div>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void runJob(
                        () =>
                          window.lumifetch.extractAudio(selectedFile, {
                            format: audioFormat,
                            bitrate: audioBitrate,
                          }),
                        (res) => {
                          setLastOutputPath(res.outputPath);
                          setLastOutputSummary(`音轨提取完成（${formatBytes(res.fileSize)}）`);
                          onToast('success', '音频提取完成');
                        },
                      )
                    }
                    className="lumi-btn-primary px-5 py-2 rounded-xl text-[13px] cursor-pointer"
                  >
                    提取音频文件
                  </button>
                </div>
              )}

              {activeTab === 'frames' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-4">
                    <div>
                      <h3 className="text-[14.5px] font-semibold">自定义帧率抽帧</h3>
                      <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        按固定 FPS 导出连续序列帧，适合动作拆解与逐帧学习。
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <label className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        抽帧频率 (FPS)
                      </label>
                      <input
                        type="number"
                        step={0.5}
                        min={0.1}
                        max={24}
                        value={extractFps}
                        onChange={(e) => setExtractFps(Number(e.target.value) || 1)}
                        className="lumi-input rounded-lg px-2.5 py-1.5 w-24 text-[13px] tabular-nums select-text"
                      />
                      <select
                        value={frameImageFormat}
                        onChange={(e) => setFrameImageFormat(e.target.value as 'jpg' | 'png')}
                        className="lumi-input rounded-lg px-2.5 py-1.5 text-[12px] cursor-pointer"
                      >
                        <option value="jpg">JPG (体积小)</option>
                        <option value="png">PNG (无损)</option>
                      </select>
                    </div>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void runJob(
                          () =>
                            window.lumifetch.extractFrames(selectedFile, {
                              fps: extractFps,
                              imageFormat: frameImageFormat,
                              maxFrames: 240,
                            }),
                          (res) => {
                            setLastOutputPath(res.outputDir);
                            setLastOutputSummary(`抽帧完成，共导出 ${res.count} 张图片`);
                            onToast('success', `已导出 ${res.count} 张序列帧`);
                          },
                        )
                      }
                      className="lumi-btn-primary px-4 py-2 rounded-xl text-[13px] cursor-pointer"
                    >
                      开始按帧率抽帧
                    </button>
                  </div>

                  <div
                    className="space-y-4 md:pl-6"
                    style={{ borderLeft: '1px solid var(--border-hairline)' }}
                  >
                    <div>
                      <h3 className="text-[14.5px] font-semibold">智能关键帧提取</h3>
                      <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        自动跳过黑屏与过渡模糊帧，提取最具代表性的清晰画面。
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-[12px]">
                        <span style={{ color: 'var(--text-secondary)' }}>目标关键帧数量</span>
                        <span className="font-semibold tabular-nums">{keyframeCount} 张</span>
                      </div>
                      <input
                        type="range"
                        min={6}
                        max={40}
                        step={2}
                        value={keyframeCount}
                        onChange={(e) => setKeyframeCount(Number(e.target.value))}
                        className="w-full accent-amber-500"
                      />
                    </div>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void runJob(
                          () =>
                            window.lumifetch.extractKeyframes(selectedFile, {
                              maxFrames: keyframeCount,
                            }),
                          (res) => {
                            setLastOutputPath(res.outputDir);
                            setLastOutputSummary(`已智能提取 ${res.count} 张代表性关键帧`);
                            onToast('success', `智能提取 ${res.count} 张关键帧`);
                          },
                        )
                      }
                      className="lumi-btn-secondary px-4 py-2 rounded-xl text-[13px] cursor-pointer"
                    >
                      智能提取关键帧
                    </button>
                  </div>
                </div>
              )}

              {activeTab === 'probe' && probe && (
                <div className="space-y-4">
                  <h2 className="text-[15px] font-semibold">详细媒体流技术参数 (FFprobe)</h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[12.5px]">
                    {probe.streams.map((s) => (
                      <div key={s.index} className="lumi-well rounded-xl p-3.5 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold uppercase">
                            Stream #{s.index} · {s.codecType}
                          </span>
                          <span className="font-mono-code text-[11.5px]" style={{ color: 'var(--accent)' }}>
                            {s.codecName} {s.profile ? `(${s.profile})` : ''}
                          </span>
                        </div>
                        <div className="text-[11.5px] space-y-0.5 select-text" style={{ color: 'var(--text-secondary)' }}>
                          <div>完整编码：{s.codecLongName || '—'}</div>
                          {s.width && s.height && (
                            <div>
                              分辨率：{s.width}×{s.height} · 像素格式：{s.pixFmt || '—'} · 色彩空间：{s.colorSpace || '标准'}
                            </div>
                          )}
                          {s.fps ? <div>帧率：{s.fps} fps</div> : null}
                          {s.sampleRate ? (
                            <div>
                              采样率：{s.sampleRate} Hz · 声道：{s.channels} ({s.channelLayout || '—'})
                            </div>
                          ) : null}
                          {s.bitrate ? <div>流码率：{Math.round(s.bitrate / 1000)} kbps</div> : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
