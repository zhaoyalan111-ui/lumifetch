import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Music,
  Search,
  ClipboardPaste,
  Sparkles,
  Upload,
  Play,
  Pause,
  Star,
  Download,
  ExternalLink,
  ShieldCheck,
  AlertTriangle,
  Lock,
  Loader2,
  FolderOpen,
  Scissors,
  RefreshCw,
  Plus,
  X,
  Trash2,
  Activity,
  Disc3,
  CheckCircle2,
  Volume2,
  VolumeX,
  Repeat,
} from 'lucide-react';
import { formatBytes, formatDuration, formatTimestampMs } from '@shared/platforms';
import {
  computeAllowedAudioFormats,
  detectMusicPlatformFromUrl,
  MUSIC_GENRES,
  MUSIC_MOODS,
  MUSIC_PLATFORMS,
  MUSIC_SCENES,
  TEMPO_LABELS,
  type AudioFormatTarget,
  type AudioHighlightSegment,
  type AudioQualityGrade,
  type MusicAsset,
  type ParsedMusicInfo,
  type TempoCategory,
} from '@shared/music';
import { WaveformCanvas } from '../components/WaveformCanvas';
import { toMediaUrl, toStreamUrl } from '../utils/mediaUrl';

interface MusicLibraryViewProps {
  musicAssets: MusicAsset[];
  initialLink?: string | null;
  onConsumeInitialLink?: () => void;
  onMusicAdded: (assets: MusicAsset[]) => void;
  onMusicUpdated: (asset: MusicAsset) => void;
  onMusicDeleted: (id: string) => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

function qualityBadgeMeta(grade: AudioQualityGrade, codec: string, bitrateKbps: number): {
  label: string;
  bg: string;
  color: string;
} {
  if (grade === 'hires_lossless') {
    return { label: 'Hi-Res 真无损', bg: 'var(--accent-soft)', color: 'var(--accent)' };
  }
  if (grade === 'cd_lossless') {
    return { label: 'CD 级真无损', bg: 'var(--success-soft)', color: 'var(--success)' };
  }
  if (grade === 'suspect_fake_lossless') {
    return { label: '疑似假无损', bg: 'var(--danger-soft)', color: 'var(--danger)' };
  }
  if (grade === 'high_lossy') {
    return {
      label: `${codec.toUpperCase()} ${bitrateKbps || 320}k`,
      bg: 'var(--info-soft)',
      color: 'var(--info)',
    };
  }
  return {
    label: `${codec.toUpperCase() || 'AUDIO'}${bitrateKbps ? ` ${bitrateKbps}k` : ''}`,
    bg: 'var(--bg-well)',
    color: 'var(--text-secondary)',
  };
}

export const MusicLibraryView: React.FC<MusicLibraryViewProps> = ({
  musicAssets,
  initialLink,
  onConsumeInitialLink,
  onMusicAdded,
  onMusicUpdated,
  onMusicDeleted,
  onToast,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Link parser state
  const [linkInput, setLinkInput] = useState('');
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState('');
  const [parsed, setParsed] = useState<ParsedMusicInfo | null>(null);
  const [downloadTarget, setDownloadTarget] = useState<AudioFormatTarget>('original');
  const [downloading, setDownloading] = useState(false);

  // Import & drop state
  const [importing, setImporting] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  // 6-axis library filters
  const [search, setSearch] = useState('');
  const [artistFilter, setArtistFilter] = useState('all');
  const [albumFilter, setAlbumFilter] = useState('all');
  const [moodFilter, setMoodFilter] = useState('all');
  const [genreFilter, setGenreFilter] = useState('all');
  const [tempoFilter, setTempoFilter] = useState<'all' | TempoCategory>('all');
  const [sceneFilter, setSceneFilter] = useState('all');
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'newest' | 'bpm' | 'longest' | 'largest'>('newest');

  // Selected track workbench state
  const [selectedId, setSelectedId] = useState<string | null>(() => musicAssets[0]?.id || null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loopClip, setLoopClip] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reanalyzing, setReanalyzing] = useState(false);
  const pendingSeekRef = useRef<{ sec: number; autoPlay: boolean; targetId?: string } | null>(null);

  // Clip export & marker state (initialize directly from first track's primary highlight to avoid first-frame jump)
  const initialTrack = musicAssets[0];
  const initialHl =
    initialTrack?.highlights.find((h) => h.label.includes('主高潮')) ||
    [...(initialTrack?.highlights || [])].sort((a, b) => b.energyScore - a.energyScore)[0];
  const [clipStart, setClipStart] = useState(() => (initialHl ? initialHl.startSec : 0));
  const [clipEnd, setClipEnd] = useState(() =>
    initialHl ? initialHl.endSec : Math.min(initialTrack?.duration || 15, 20),
  );
  const [fadeInSec, setFadeInSec] = useState(0.5);
  const [fadeOutSec, setFadeOutSec] = useState(1.0);
  const [exportTarget, setExportTarget] = useState<AudioFormatTarget>('original');
  const [exporting, setExporting] = useState(false);
  const [lastExportPath, setLastExportPath] = useState('');
  const [newMarkerLabel, setNewMarkerLabel] = useState('');
  const [newTag, setNewTag] = useState('');

  const selected = useMemo(
    () => musicAssets.find((m) => m.id === selectedId) || musicAssets[0] || null,
    [musicAssets, selectedId],
  );

  // Keep selectedId synced when list changes
  useEffect(() => {
    if (!selectedId && musicAssets[0]) {
      setSelectedId(musicAssets[0].id);
    }
  }, [musicAssets, selectedId]);

  // Reset clip bounds when switching active track (prefer primary chorus highlight)
  useEffect(() => {
    if (!selected) return;
    const primaryHl =
      selected.highlights.find((h) => h.label.includes('主高潮')) ||
      [...selected.highlights].sort((a, b) => b.energyScore - a.energyScore)[0];
    setClipStart(primaryHl ? primaryHl.startSec : 0);
    setClipEnd(primaryHl ? primaryHl.endSec : Math.min(selected.duration || 15, 20));
    setExportTarget('original');
    setLastExportPath('');
    setConfirmDelete(false);
    setLoopClip(false);
    setCurrentTime(0);
    setPlaying(false);
    if (pendingSeekRef.current && pendingSeekRef.current.targetId !== selected.id) {
      pendingSeekRef.current = null;
    }
  }, [selected?.id]);

  // Sync audio volume, mute & playback rate
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.volume = muted ? 0 : volume;
    el.playbackRate = playbackRate;
  }, [volume, muted, playbackRate, selected?.id]);

  // Smooth 60 FPS playhead + A-B clip loop while playing
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    const tick = () => {
      const el = audioRef.current;
      if (el) {
        const t = el.currentTime;
        if (loopClip && clipEnd > clipStart + 0.3 && t >= clipEnd) {
          el.currentTime = clipStart;
          setCurrentTime(clipStart);
        } else {
          setCurrentTime(t);
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, loopClip, clipStart, clipEnd]);

  // Spacebar play/pause shortcut when not editing text inputs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || !selected) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
      e.preventDefault();
      void togglePlay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, playing]);

  // Consume link routed from Home view
  useEffect(() => {
    if (initialLink) {
      setLinkInput(initialLink);
      onConsumeInitialLink?.();
      void handleParseLink(initialLink);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialLink]);

  const detectedPlatform = useMemo(
    () => (linkInput.trim() ? detectMusicPlatformFromUrl(linkInput) : null),
    [linkInput],
  );

  const uniqueArtists = useMemo(
    () => Array.from(new Set(musicAssets.map((m) => m.artist).filter(Boolean))).sort(),
    [musicAssets],
  );

  const uniqueAlbums = useMemo(
    () => Array.from(new Set(musicAssets.map((m) => m.album).filter(Boolean))).sort(),
    [musicAssets],
  );

  const totalMusicBytes = useMemo(
    () => musicAssets.reduce((sum, m) => sum + (m.fileSize || 0), 0),
    [musicAssets],
  );

  const filteredAssets = useMemo(() => {
    const list = musicAssets.filter((m) => {
      if (favoriteOnly && !m.isFavorite) return false;
      if (artistFilter !== 'all' && m.artist !== artistFilter) return false;
      if (albumFilter !== 'all' && m.album !== albumFilter) return false;
      if (moodFilter !== 'all' && m.mood !== moodFilter) return false;
      if (genreFilter !== 'all' && m.genre !== genreFilter) return false;
      if (tempoFilter !== 'all' && m.tempoCategory !== tempoFilter) return false;
      if (sceneFilter !== 'all' && m.scene !== sceneFilter) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return (
          m.title.toLowerCase().includes(q) ||
          m.artist.toLowerCase().includes(q) ||
          m.album.toLowerCase().includes(q) ||
          m.notes.toLowerCase().includes(q) ||
          m.tags.some((t) => t.toLowerCase().includes(q))
        );
      }
      return true;
    });
    if (sortBy === 'bpm') return [...list].sort((a, b) => (b.bpm || 0) - (a.bpm || 0));
    if (sortBy === 'longest') return [...list].sort((a, b) => (b.duration || 0) - (a.duration || 0));
    if (sortBy === 'largest') return [...list].sort((a, b) => (b.fileSize || 0) - (a.fileSize || 0));
    return list;
  }, [
    musicAssets,
    favoriteOnly,
    artistFilter,
    albumFilter,
    moodFilter,
    genreFilter,
    tempoFilter,
    sceneFilter,
    search,
    sortBy,
  ]);

  const selectedExportAllowances = useMemo(() => {
    if (!selected) return [];
    return computeAllowedAudioFormats({
      isLossless: selected.isLossless,
      bitrateKbps: selected.bitrateKbps || null,
      codec: selected.codec,
      container: selected.container,
    });
  }, [selected]);

  const handleParseLink = async (override?: string) => {
    const raw = (override ?? linkInput).trim();
    if (!raw) return;
    setParsing(true);
    setParseError('');
    setParsed(null);
    setDownloadTarget('original');
    try {
      const info = await window.lumifetch.parseMusicUrl(raw);
      setParsed(info);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : String(err));
    } finally {
      setParsing(false);
    }
  };

  const handlePasteLink = async () => {
    const text = await window.lumifetch.readClipboardText();
    if (!text.trim()) {
      onToast('info', '剪贴板为空');
      return;
    }
    setLinkInput(text.trim());
    void handleParseLink(text.trim());
  };

  const handleDownloadAuthorized = async () => {
    if (!parsed || !parsed.hasAuthorizedDownload) return;
    setDownloading(true);
    try {
      const created = await window.lumifetch.downloadAuthorizedMusic({
        parsed,
        targetFormat: downloadTarget,
      });
      onMusicAdded([created]);
      setSelectedId(created.id);
      setParsed(null);
      setLinkInput('');
      onToast('success', `已下载并完成音质与 BPM 分析：${created.title}`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      setDownloading(false);
    }
  };

  const handleImportBrowse = async () => {
    const paths = await window.lumifetch.pickLocalAudioFiles();
    if (paths.length === 0) return;
    setImporting(true);
    try {
      const imported = await window.lumifetch.importLocalAudioFiles(paths);
      if (imported.length > 0) {
        onMusicAdded(imported);
        setSelectedId(imported[0].id);
        onToast('success', `已导入 ${imported.length} 首音频并完成本地波形、音质与 BPM 检测`);
      } else {
        onToast('info', '所选音频已在音乐素材库中，已自动跳过重复导入');
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  const handleDropFiles = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const paths = Array.from(e.dataTransfer.files || [])
      .map((f) => window.lumifetch.getPathForFile(f))
      .filter(Boolean);
    if (paths.length === 0) return;
    setImporting(true);
    try {
      const imported = await window.lumifetch.importLocalAudioFiles(paths);
      if (imported.length > 0) {
        onMusicAdded(imported);
        setSelectedId(imported[0].id);
        onToast('success', `已拖入导入 ${imported.length} 首音乐素材`);
      } else {
        onToast('info', '未识别到支持的音频文件（FLAC / WAV / MP3 / M4A / AAC / OGG）');
      }
    } finally {
      setImporting(false);
    }
  };

  const safePlayAudio = async (el: HTMLAudioElement) => {
    try {
      if (el.error) {
        el.load();
      }
      if (el.ended) {
        el.currentTime = 0;
      }
      el.volume = muted ? 0 : volume;
      await el.play();
      setPlaying(true);
    } catch (err) {
      setPlaying(false);
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes('abort')) {
        onToast('error', `无法播放该音频：${msg}`);
      }
    }
  };

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused || el.ended) {
      await safePlayAudio(el);
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  const seekTo = (sec: number, autoPlay = false) => {
    const el = audioRef.current;
    if (!el) return;
    const clamped = Math.max(0, Math.min(selected?.duration || sec, sec));
    if (el.readyState < 1) {
      pendingSeekRef.current = { sec: clamped, autoPlay };
      setCurrentTime(clamped);
      el.load();
      return;
    }
    el.currentTime = clamped;
    setCurrentTime(clamped);
    if (autoPlay) {
      void safePlayAudio(el);
    }
  };

  const patchSelected = async (patch: Partial<MusicAsset>) => {
    if (!selected) return;
    const updated = await window.lumifetch.updateMusicAsset(selected.id, patch);
    if (updated) onMusicUpdated(updated);
  };

  const handleAddHighlightMarker = async () => {
    if (!selected) return;
    const start = Math.max(0, Math.min(clipStart, clipEnd));
    const end = Math.min(selected.duration || clipEnd, Math.max(clipStart, clipEnd));
    if (end - start < 0.5) {
      onToast('info', '请先设置至少 0.5 秒的区间再添加段落标记');
      return;
    }
    const label = newMarkerLabel.trim() || `高潮标记 #${selected.highlights.length + 1}`;
    const marker: AudioHighlightSegment = {
      id: `hl-${Date.now().toString(36)}`,
      label,
      startSec: Number(start.toFixed(1)),
      endSec: Number(end.toFixed(1)),
      energyScore: 1,
      isAuto: false,
    };
    const merged = [...selected.highlights, marker].sort((a, b) => a.startSec - b.startSec);
    await patchSelected({ highlights: merged });
    setNewMarkerLabel('');
    onToast('success', `已添加高潮段落标记「${label}」`);
  };

  const handleRemoveHighlight = async (id: string) => {
    if (!selected) return;
    await patchSelected({ highlights: selected.highlights.filter((h) => h.id !== id) });
  };

  const handleExportClip = async () => {
    if (!selected) return;
    setExporting(true);
    setLastExportPath('');
    try {
      const res = await window.lumifetch.exportMusicClip({
        filePath: selected.filePath,
        targetFormat: exportTarget,
        startSec: clipStart,
        endSec: clipEnd,
        fadeInSec,
        fadeOutSec,
        clipName: `${selected.artist} - ${selected.title}`,
      });
      setLastExportPath(res.outputPath);
      onToast(
        'success',
        `剪辑音频导出完成（${res.formatLabel} · ${formatDuration(res.duration)} · ${formatBytes(res.fileSize)}）`,
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  const handleReanalyze = async () => {
    if (!selected) return;
    setReanalyzing(true);
    try {
      const updated = await window.lumifetch.reanalyzeMusicAsset(selected.id);
      if (updated) {
        onMusicUpdated(updated);
        onToast('success', '已完成本地频谱音质鉴定、BPM 与高潮段落复检');
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : String(err));
    } finally {
      setReanalyzing(false);
    }
  };

  const handleDeleteSelected = async (deleteFile = false) => {
    if (!selected) return;
    const id = selected.id;
    audioRef.current?.pause();
    await window.lumifetch.deleteMusicAsset(id, deleteFile);
    onMusicDeleted(id);
    setSelectedId(null);
    setConfirmDelete(false);
    onToast('info', deleteFile ? '已移除音乐并删除本地文件' : '已从音乐素材库移出（保留原文件）');
  };

  return (
    <div
      className="h-full flex flex-col relative overflow-hidden"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={(e) => void handleDropFiles(e)}
    >
      {/* Drag-and-drop overlay */}
      {dragOver && (
        <div
          className="absolute inset-3 z-30 rounded-2xl flex flex-col items-center justify-center gap-2 pointer-events-none"
          style={{
            backgroundColor: 'rgba(12, 13, 16, 0.86)',
            border: '2px dashed var(--accent)',
          }}
        >
          <Upload className="w-8 h-8" style={{ color: 'var(--accent)' }} />
          <div className="text-[15px] font-semibold text-white">松开即可导入本地音乐到音乐素材库</div>
          <div className="text-[12px] text-zinc-400">
            支持 FLAC / WAV / MP3 / M4A / AAC / OGG，自动进行本地真假无损检测、波形生成与 BPM 识别
          </div>
        </div>
      )}

      {/* Top Header + Link Recognition Studio */}
      <div
        className="px-7 py-4 space-y-3 shrink-0"
        style={{ borderBottom: '1px solid var(--border-hairline)' }}
      >
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <div>
              <h1 className="text-[20px] font-semibold tracking-tight">高品质音乐素材库</h1>
              <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                识别网易云 / QQ音乐 / Spotify / Apple Music 歌曲与合法获取渠道，全本地真假无损检测、波形预览、BPM 与剪辑导出。
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => void handleImportBrowse()}
              disabled={importing}
              className="lumi-btn-primary px-3.5 py-1.5 rounded-lg text-[12.5px] flex items-center gap-1.5 cursor-pointer"
            >
              {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              <span>{importing ? '分析导入中…' : '导入本地音乐'}</span>
            </button>
          </div>
        </div>

        {/* Music Link Recognition Input */}
        <div className="lumi-input rounded-xl p-1.5 flex items-center gap-2">
          <Music className="w-4 h-4 ml-2 shrink-0" style={{ color: 'var(--text-tertiary)' }} />
          <input
            type="text"
            value={linkInput}
            onChange={(e) => {
              setLinkInput(e.target.value);
              setParseError('');
            }}
            onKeyDown={(e) => e.key === 'Enter' && !parsing && void handleParseLink()}
            placeholder="粘贴网易云音乐、QQ音乐、Spotify、Apple Music 歌曲分享链接，或授权 FLAC/WAV/MP3 直链…"
            className="flex-1 bg-transparent border-0 outline-none text-[13px] py-1 select-text"
          />
          {detectedPlatform && (
            <span
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium shrink-0"
              style={{
                backgroundColor: 'var(--bg-surface-hover)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--text-secondary)',
              }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: MUSIC_PLATFORMS[detectedPlatform].color }}
              />
              <span>{MUSIC_PLATFORMS[detectedPlatform].name}</span>
            </span>
          )}
          <button
            onClick={() => void handlePasteLink()}
            disabled={parsing}
            className="lumi-btn-secondary px-2.5 py-1.5 rounded-lg text-[12px] flex items-center gap-1 cursor-pointer"
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
            <span>粘贴</span>
          </button>
          <button
            onClick={() => void handleParseLink()}
            disabled={parsing || !linkInput.trim()}
            className="lumi-btn-primary px-3.5 py-1.5 rounded-lg text-[12.5px] flex items-center gap-1.5 cursor-pointer"
          >
            {parsing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            <span>{parsing ? '识别中…' : '识别歌曲'}</span>
          </button>
        </div>

        {/* Parse error */}
        {parseError && (
          <div
            className="animate-lumi-in rounded-xl p-3 flex items-center gap-2 text-[12.5px]"
            style={{ backgroundColor: 'var(--danger-soft)', border: '1px solid rgba(239,68,68,0.28)' }}
          >
            <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: 'var(--danger)' }} />
            <span>{parseError}</span>
          </div>
        )}

        {/* Parsed Song Metadata & Legal Acquisition / Authorized Download Card */}
        {parsed && (
          <div className="animate-lumi-in lumi-surface-elevated rounded-2xl p-4 space-y-3.5 relative">
            <button
              onClick={() => setParsed(null)}
              className="absolute top-3 right-3 p-1 rounded-lg lumi-btn-ghost cursor-pointer"
              title="收起识别结果"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex gap-4 items-start pr-8">
              <div
                className="w-20 h-20 rounded-xl overflow-hidden shrink-0 flex items-center justify-center"
                style={{ backgroundColor: 'var(--bg-well)', border: '1px solid var(--border-hairline)' }}
              >
                {parsed.coverUrl ? (
                  <img
                    src={parsed.coverUrl}
                    alt={parsed.title}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <Disc3 className="w-8 h-8 opacity-40" />
                )}
              </div>

              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium"
                    style={{
                      backgroundColor: 'var(--bg-well)',
                      border: '1px solid var(--border-hairline)',
                    }}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: MUSIC_PLATFORMS[parsed.platform].color }}
                    />
                    <span>{MUSIC_PLATFORMS[parsed.platform].name}</span>
                  </span>
                  {parsed.hasAuthorizedDownload ? (
                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium"
                      style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      <span>已授权可下载音源</span>
                    </span>
                  ) : (
                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium"
                      style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                    >
                      <ShieldCheck className="w-3 h-3" />
                      <span>受版权/DRM保护 · 仅展示正版渠道</span>
                    </span>
                  )}
                  {parsed.duration > 0 && (
                    <span className="text-[11.5px] tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                      时长 {formatDuration(parsed.duration)}
                    </span>
                  )}
                </div>

                <div className="text-[16px] font-semibold truncate select-text">{parsed.title}</div>
                <div className="text-[12.5px] flex items-center gap-3 flex-wrap" style={{ color: 'var(--text-secondary)' }}>
                  <span>歌手：{parsed.artist || '未知歌手'}</span>
                  {parsed.album && <span>专辑：《{parsed.album}》</span>}
                  {parsed.releaseDate && <span>发行：{parsed.releaseDate}</span>}
                </div>
              </div>
            </div>

            <div
              className="rounded-xl px-3.5 py-2.5 text-[12px] leading-relaxed"
              style={{
                backgroundColor: parsed.hasAuthorizedDownload ? 'var(--success-soft)' : 'var(--bg-well)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--text-secondary)',
              }}
            >
              {parsed.downloadNote}
            </div>

            {/* Official 30s preview audio if provided by Apple iTunes API */}
            {parsed.previewUrl && (
              <div className="flex items-center gap-3 text-[12px]">
                <span className="shrink-0 font-medium" style={{ color: 'var(--text-secondary)' }}>
                  官方 30 秒试听：
                </span>
                <audio controls src={parsed.previewUrl} className="h-8 flex-1 max-w-md" />
              </div>
            )}

            {/* Case A: Authorized download with strict anti-fake-lossless format picker */}
            {parsed.hasAuthorizedDownload && parsed.allowedFormats.length > 0 && (
              <div className="space-y-2.5">
                <div className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  选择下载格式（严格执行防假无损与防升码率校验）
                </div>
                <div className="flex flex-wrap gap-2">
                  {parsed.allowedFormats.map((opt) => {
                    const active = downloadTarget === opt.target;
                    return (
                      <button
                        key={opt.target}
                        disabled={!opt.allowed}
                        onClick={() => opt.allowed && setDownloadTarget(opt.target)}
                        title={opt.reason || opt.desc}
                        className="px-3 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                        style={{
                          backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-well)',
                          border: `1px solid ${active ? 'var(--accent)' : 'var(--border-hairline)'}`,
                          color: active ? 'var(--accent)' : 'var(--text-primary)',
                        }}
                      >
                        {!opt.allowed && <Lock className="w-3 h-3 opacity-70" />}
                        <span className="font-medium">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11.5px]" style={{ color: 'var(--text-tertiary)' }}>
                    {parsed.allowedFormats.find((f) => f.target === downloadTarget)?.desc}
                  </span>
                  <button
                    onClick={() => void handleDownloadAuthorized()}
                    disabled={downloading}
                    className="lumi-btn-primary px-4 py-1.5 rounded-xl text-[12.5px] flex items-center gap-1.5 cursor-pointer"
                  >
                    {downloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                    <span>{downloading ? '下载并分析中…' : '下载并加入音乐素材库'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Legal Channels & Purchase Links */}
            {parsed.channels.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11.5px] font-semibold" style={{ color: 'var(--text-tertiary)' }}>
                  可合法获取音源与官方正版渠道
                </div>
                <div className="flex flex-wrap gap-2">
                  {parsed.channels.map((ch) => (
                    <button
                      key={ch.name}
                      onClick={() => void window.lumifetch.openExternalUrl(ch.url)}
                      title={ch.note}
                      className="lumi-btn-secondary px-3 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>{ch.name}</span>
                      <ExternalLink className="w-3 h-3 opacity-70" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 6-Axis Music Library Filters */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="lumi-input rounded-lg px-2.5 py-1.5 flex items-center gap-2 flex-1 min-w-[180px] max-w-[240px]">
            <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-tertiary)' }} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索歌名、歌手、标签…"
              className="bg-transparent border-0 outline-none text-[12px] flex-1 select-text"
            />
          </div>

          <select
            value={artistFilter}
            onChange={(e) => setArtistFilter(e.target.value)}
            className="lumi-input rounded-lg px-2.5 py-1.5 text-[12px] cursor-pointer"
          >
            <option value="all">全部歌手</option>
            {uniqueArtists.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>

          <select
            value={albumFilter}
            onChange={(e) => setAlbumFilter(e.target.value)}
            className="lumi-input rounded-lg px-2.5 py-1.5 text-[12px] cursor-pointer"
          >
            <option value="all">全部专辑</option>
            {uniqueAlbums.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>

          <select
            value={moodFilter}
            onChange={(e) => setMoodFilter(e.target.value)}
            className="lumi-input rounded-lg px-2.5 py-1.5 text-[12px] cursor-pointer"
          >
            <option value="all">全部情绪</option>
            {MUSIC_MOODS.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>

          <select
            value={genreFilter}
            onChange={(e) => setGenreFilter(e.target.value)}
            className="lumi-input rounded-lg px-2.5 py-1.5 text-[12px] cursor-pointer"
          >
            <option value="all">全部风格</option>
            {MUSIC_GENRES.map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>

          <select
            value={tempoFilter}
            onChange={(e) => setTempoFilter(e.target.value as 'all' | TempoCategory)}
            className="lumi-input rounded-lg px-2.5 py-1.5 text-[12px] max-w-[136px] cursor-pointer"
          >
            <option value="all">全部节奏</option>
            <option value="slow">{TEMPO_LABELS.slow}</option>
            <option value="medium">{TEMPO_LABELS.medium}</option>
            <option value="upbeat">{TEMPO_LABELS.upbeat}</option>
            <option value="energetic">{TEMPO_LABELS.energetic}</option>
          </select>

          <select
            value={sceneFilter}
            onChange={(e) => setSceneFilter(e.target.value)}
            className="lumi-input rounded-lg px-2.5 py-1.5 text-[12px] cursor-pointer"
          >
            <option value="all">全部使用场景</option>
            {MUSIC_SCENES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>

          <button
            onClick={() => setFavoriteOnly((v) => !v)}
            className="px-2.5 py-1.5 rounded-lg text-[12px] flex items-center gap-1 cursor-pointer transition-colors"
            style={{
              backgroundColor: favoriteOnly ? 'var(--accent-soft)' : 'var(--bg-surface)',
              color: favoriteOnly ? 'var(--accent)' : 'var(--text-secondary)',
              border: `1px solid ${favoriteOnly ? 'var(--accent)' : 'var(--border-hairline)'}`,
            }}
          >
            <Star className="w-3.5 h-3.5" style={{ fill: favoriteOnly ? 'currentColor' : 'none' }} />
            <span>收藏</span>
          </button>
        </div>
      </div>

      {/* Main Split Workspace: Left Track List + Right Audio Workbench */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {musicAssets.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-3">
            <div
              className="w-14 h-14 rounded-2xl flex items-center justify-center"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Music className="w-7 h-7" />
            </div>
            <div className="text-[16px] font-semibold">建立您的本地高品质音乐素材库</div>
            <p className="text-[12.5px] max-w-lg leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              直接拖入本地 FLAC / WAV / MP3 / M4A 音乐文件，或在上方粘贴网易云、QQ音乐、Spotify、Apple Music 歌曲链接识别正版信息与合法音源。所有频谱真假无损检测、波形预览、BPM 与高潮段落识别均在本地离线完成。
            </p>
            <button
              onClick={() => void handleImportBrowse()}
              className="lumi-btn-primary px-5 py-2 rounded-xl text-[13px] flex items-center gap-2 cursor-pointer mt-1"
            >
              <Upload className="w-4 h-4" />
              <span>导入本地音乐素材</span>
            </button>
          </div>
        ) : (
          <>
            {/* Left Column: Track List */}
            <div
              className="w-[340px] xl:w-[380px] shrink-0 overflow-y-auto p-4 space-y-2"
              style={{ borderRight: '1px solid var(--border-hairline)' }}
            >
              <div className="px-1 pb-1 flex items-center justify-between gap-2 text-[11.5px]" style={{ color: 'var(--text-tertiary)' }}>
                <span className="tabular-nums">
                  共 {filteredAssets.length} 首{totalMusicBytes > 0 ? ` · ${formatBytes(totalMusicBytes)}` : ''}
                </span>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as 'newest' | 'bpm' | 'longest' | 'largest')}
                  className="bg-transparent border-0 outline-none text-[11.5px] cursor-pointer"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <option value="newest">最新收录</option>
                  <option value="bpm">BPM 高→低</option>
                  <option value="longest">时长最长</option>
                  <option value="largest">体积最大</option>
                </select>
              </div>

              {filteredAssets.length === 0 ? (
                <div className="py-12 text-center text-[12.5px]" style={{ color: 'var(--text-tertiary)' }}>
                  暂无符合筛选条件的音乐
                </div>
              ) : (
                filteredAssets.map((item) => {
                  const active = selected?.id === item.id;
                  const qBadge = qualityBadgeMeta(item.qualityGrade, item.codec, item.bitrateKbps);
                  return (
                    <div
                      key={item.id}
                      onClick={() => setSelectedId(item.id)}
                      className="rounded-xl p-3 flex items-center gap-3 cursor-pointer transition-all"
                      style={{
                        backgroundColor: active ? 'var(--bg-nav-active)' : 'var(--bg-surface)',
                        border: `1px solid ${active ? 'var(--accent)' : 'var(--border-hairline)'}`,
                      }}
                    >
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          if (active) {
                            void togglePlay();
                          } else {
                            setSelectedId(item.id);
                            pendingSeekRef.current = { sec: 0, autoPlay: true, targetId: item.id };
                          }
                        }}
                        className="group relative w-12 h-12 rounded-lg overflow-hidden shrink-0 flex items-center justify-center cursor-pointer"
                        style={{ backgroundColor: 'var(--bg-well)' }}
                        title={active && playing ? '暂停试听' : '立即播放'}
                      >
                        {item.coverPath ? (
                          <img src={toMediaUrl(item.coverPath)} alt="" className="w-full h-full object-cover" />
                        ) : (
                          <Disc3 className="w-5 h-5 opacity-45" />
                        )}
                        <div
                          className={`absolute inset-0 bg-black/50 flex items-center justify-center text-white transition-opacity ${
                            active && playing ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          {active && playing ? (
                            <Pause className="w-4 h-4" />
                          ) : (
                            <Play className="w-4 h-4 fill-current ml-0.5" />
                          )}
                        </div>
                      </div>

                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-semibold truncate">{item.title}</span>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              void window.lumifetch
                                .updateMusicAsset(item.id, { isFavorite: !item.isFavorite })
                                .then((u) => u && onMusicUpdated(u));
                            }}
                            className="p-0.5 cursor-pointer shrink-0"
                            title="收藏"
                          >
                            <Star
                              className="w-3.5 h-3.5"
                              style={{
                                color: item.isFavorite ? 'var(--accent)' : 'var(--text-tertiary)',
                                fill: item.isFavorite ? 'var(--accent)' : 'none',
                              }}
                            />
                          </button>
                        </div>
                        <div className="text-[11.5px] truncate" style={{ color: 'var(--text-secondary)' }}>
                          {item.artist}
                          {item.album ? ` · ${item.album}` : ''}
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className="px-1.5 py-0.5 rounded text-[10px] font-semibold"
                            style={{ backgroundColor: qBadge.bg, color: qBadge.color }}
                          >
                            {qBadge.label}
                          </span>
                          {item.bpm > 0 && (
                            <span
                              className="px-1.5 py-0.5 rounded text-[10px] font-mono-code tabular-nums"
                              style={{ backgroundColor: 'var(--bg-well)', color: 'var(--text-secondary)' }}
                            >
                              {item.bpm} BPM
                            </span>
                          )}
                          <span className="text-[10.5px] tabular-nums ml-auto" style={{ color: 'var(--text-tertiary)' }}>
                            {formatDuration(item.duration)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Right Column: Active Track Audio Studio Workbench */}
            {selected && (
              <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 min-w-0">
                <audio
                  ref={audioRef}
                  key={selected.filePath}
                  src={toStreamUrl(selected.filePath)}
                  preload="auto"
                  onLoadedMetadata={(e) => {
                    const el = e.currentTarget;
                    if (pendingSeekRef.current) {
                      const { sec, autoPlay } = pendingSeekRef.current;
                      pendingSeekRef.current = null;
                      el.currentTime = Math.max(0, Math.min(el.duration || sec, sec));
                      setCurrentTime(el.currentTime);
                      if (autoPlay) void safePlayAudio(el);
                    }
                  }}
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onEnded={() => setPlaying(false)}
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                  onError={(e) => {
                    const err = e.currentTarget.error;
                    setPlaying(false);
                    onToast(
                      'error',
                      `音频加载或解码失败（代码 ${err?.code || '未知'}），请确认本地文件存在且格式受支持`,
                    );
                  }}
                />

                {/* Track Header & Transport Controls */}
                <div className="lumi-surface rounded-2xl p-4 space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <button
                        onClick={() => void togglePlay()}
                        className="w-12 h-12 rounded-xl lumi-btn-primary flex items-center justify-center shrink-0 cursor-pointer"
                        title={playing ? '暂停试听（空格）' : '播放试听（空格）'}
                      >
                        {playing ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 ml-0.5 fill-current" />}
                      </button>
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-[16px] font-semibold truncate select-text">{selected.title}</div>
                        <div className="text-[12.5px] truncate" style={{ color: 'var(--text-secondary)' }}>
                          {selected.artist}
                          {selected.album ? ` · 《${selected.album}》` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => void handleReanalyze()}
                        disabled={reanalyzing}
                        className="lumi-btn-secondary px-2.5 py-1.5 rounded-lg text-[12px] flex items-center gap-1 cursor-pointer"
                        title="重新执行本地频谱音质检测、波形与 BPM 分析"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${reanalyzing ? 'animate-spin' : ''}`} />
                        <span>重检</span>
                      </button>
                      <button
                        onClick={() => void window.lumifetch.showItemInFolder(selected.filePath)}
                        className="lumi-btn-secondary p-1.5 rounded-lg cursor-pointer"
                        title="打开文件所在位置"
                      >
                        <FolderOpen className="w-4 h-4" />
                      </button>
                      {!confirmDelete ? (
                        <button
                          onClick={() => setConfirmDelete(true)}
                          className="lumi-btn-ghost p-1.5 rounded-lg cursor-pointer"
                          title="移除该音乐素材"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      ) : (
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => void handleDeleteSelected(false)}
                            className="lumi-btn-secondary px-2 py-1 rounded text-[11px] cursor-pointer"
                          >
                            仅移出库
                          </button>
                          <button
                            onClick={() => void handleDeleteSelected(true)}
                            className="px-2 py-1 rounded text-[11px] bg-red-600 text-white hover:bg-red-500 cursor-pointer"
                          >
                            删文件
                          </button>
                          <button
                            onClick={() => setConfirmDelete(false)}
                            className="p-1 lumi-btn-ghost rounded cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Interactive Waveform (click to seek, drag to select IN-OUT clip range) */}
                  <WaveformCanvas
                    peaks={selected.waveformPeaks}
                    duration={selected.duration}
                    currentTime={currentTime}
                    highlights={selected.highlights}
                    clipStart={clipStart}
                    clipEnd={clipEnd}
                    onSeek={(sec) => seekTo(sec)}
                    onSelectRange={(lo, hi) => {
                      setClipStart(lo);
                      setClipEnd(hi);
                    }}
                  />

                  <div className="flex items-center justify-between gap-3 flex-wrap text-[12px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    <div className="flex items-center gap-3">
                      <span className="font-mono-code">
                        {formatTimestampMs(currentTime)} / {formatTimestampMs(selected.duration)}
                      </span>
                      {/* Volume & Mute control */}
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => setMuted((m) => !m)}
                          className="p-1 rounded lumi-btn-ghost cursor-pointer"
                          title={muted ? '取消静音' : '静音'}
                        >
                          {muted || volume === 0 ? (
                            <VolumeX className="w-3.5 h-3.5" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={muted ? 0 : volume}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            setVolume(v);
                            if (v > 0 && muted) setMuted(false);
                          }}
                          className="w-16 accent-amber-500 cursor-pointer"
                          title="音量调节"
                        />
                      </div>
                      {/* Playback rate quick switch */}
                      <select
                        value={playbackRate}
                        onChange={(e) => setPlaybackRate(Number(e.target.value))}
                        className="bg-transparent border rounded px-1.5 py-0.5 text-[11px] font-mono-code cursor-pointer"
                        style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-secondary)' }}
                        title="播放倍速"
                      >
                        <option value={0.75}>0.75x</option>
                        <option value={1}>1.0x</option>
                        <option value={1.25}>1.25x</option>
                        <option value={1.5}>1.5x</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        onClick={() => {
                          const next = !loopClip;
                          setLoopClip(next);
                          if (next && clipEnd > clipStart + 0.3) {
                            seekTo(clipStart, true);
                          }
                        }}
                        className="px-2 py-0.5 rounded text-[11.5px] flex items-center gap-1 cursor-pointer transition-colors"
                        style={{
                          backgroundColor: loopClip ? 'var(--accent-soft)' : 'var(--bg-surface-elevated)',
                          color: loopClip ? 'var(--accent)' : 'var(--text-secondary)',
                          border: `1px solid ${loopClip ? 'var(--accent)' : 'var(--border-hairline)'}`,
                        }}
                        title="循环试听 IN – OUT 剪辑选区"
                      >
                        <Repeat className="w-3 h-3" />
                        <span>循环选区</span>
                      </button>
                      <button
                        onClick={() => setClipStart(Number(currentTime.toFixed(1)))}
                        className="lumi-btn-secondary px-2 py-0.5 rounded text-[11.5px] cursor-pointer"
                      >
                        设为起点 IN
                      </button>
                      <button
                        onClick={() => setClipEnd(Number(currentTime.toFixed(1)))}
                        className="lumi-btn-secondary px-2 py-0.5 rounded text-[11.5px] cursor-pointer"
                      >
                        设为终点 OUT
                      </button>
                      <button
                        onClick={() => {
                          setClipStart(0);
                          setClipEnd(Number((selected.duration || 0).toFixed(1)));
                        }}
                        className="lumi-btn-secondary px-2 py-0.5 rounded text-[11.5px] cursor-pointer"
                      >
                        全曲
                      </button>
                    </div>
                  </div>
                </div>

                {/* Quality Audit & BPM / Highlights Row */}
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  {/* Local Audio Quality Audit Card */}
                  <div className="lumi-surface rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="text-[13px] font-semibold flex items-center gap-1.5">
                        <Activity className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                        <span>本地音质与频谱鉴定</span>
                      </div>
                      {(() => {
                        const qb = qualityBadgeMeta(selected.qualityGrade, selected.codec, selected.bitrateKbps);
                        return (
                          <span
                            className="px-2 py-0.5 rounded-md text-[11px] font-semibold"
                            style={{ backgroundColor: qb.bg, color: qb.color }}
                          >
                            {qb.label}
                          </span>
                        );
                      })()}
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-[11px]">
                      <div className="lumi-well rounded-lg px-2 py-2 min-w-0">
                        <div style={{ color: 'var(--text-tertiary)' }}>编码 / 封装</div>
                        <div className="font-mono-code text-[11.5px] font-semibold uppercase whitespace-nowrap truncate">
                          {selected.codec || '—'}/{selected.container || '—'}
                        </div>
                      </div>
                      <div className="lumi-well rounded-lg px-2 py-2 min-w-0">
                        <div style={{ color: 'var(--text-tertiary)' }}>
                          {selected.isLossless ? '采样率 / 位深' : '采样率 / 声道'}
                        </div>
                        <div className="text-[11.5px] font-semibold tabular-nums whitespace-nowrap truncate">
                          {selected.sampleRate ? `${(selected.sampleRate / 1000).toFixed(1)}kHz` : '—'}
                          {selected.isLossless && selected.bitDepth
                            ? `/${selected.bitDepth}bit`
                            : `·${selected.channels === 1 ? '单声道' : '立体声'}`}
                        </div>
                      </div>
                      <div className="lumi-well rounded-lg px-2 py-2 min-w-0">
                        <div style={{ color: 'var(--text-tertiary)' }}>码率 / 有效频宽</div>
                        <div className="text-[11.5px] font-semibold tabular-nums whitespace-nowrap truncate">
                          {selected.bitrateKbps || '—'}k·
                          {selected.effectiveCutoffHz ? `${(selected.effectiveCutoffHz / 1000).toFixed(1)}kHz` : '—'}
                        </div>
                      </div>
                    </div>

                    <p className="text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                      {selected.qualityVerdict || '已完成基础参数解析，可点击右上角「重检」刷新频谱鉴定。'}
                    </p>
                  </div>

                  {/* BPM & Chorus / Highlight Markers Card */}
                  <div className="lumi-surface rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="text-[13px] font-semibold">BPM 节奏与高潮段落标记</div>
                      <span
                        className="px-2 py-0.5 rounded-md text-[11.5px] font-mono-code font-semibold tabular-nums"
                        style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                      >
                        {selected.bpm > 0 ? `${selected.bpm} BPM` : '未检出'} · {TEMPO_LABELS[selected.tempoCategory].split(' ')[0]}
                      </span>
                    </div>

                    <div className="space-y-1.5 max-h-28 overflow-y-auto">
                      {selected.highlights.length === 0 ? (
                        <div className="text-[12px] py-2" style={{ color: 'var(--text-tertiary)' }}>
                          暂无段落标记，可在波形上设置 IN / OUT 后手动标记高潮点。
                        </div>
                      ) : (
                        selected.highlights.map((hl) => (
                          <div
                            key={hl.id}
                            className="lumi-well rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 text-[12px]"
                          >
                            <button
                              onClick={() => {
                                setClipStart(hl.startSec);
                                setClipEnd(hl.endSec);
                                seekTo(hl.startSec, true);
                              }}
                              className="flex items-center gap-2 min-w-0 text-left cursor-pointer hover:opacity-80"
                            >
                              <Play className="w-3 h-3 shrink-0" style={{ color: 'var(--accent)' }} />
                              <span className="font-medium truncate">{hl.label}</span>
                              <span className="font-mono-code text-[11px] tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                                {formatTimestampMs(hl.startSec)} – {formatTimestampMs(hl.endSec)}
                              </span>
                            </button>
                            <button
                              onClick={() => void handleRemoveHighlight(hl.id)}
                              className="p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
                              title="删除标记"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={newMarkerLabel}
                        onChange={(e) => setNewMarkerLabel(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && void handleAddHighlightMarker()}
                        placeholder="标记当前 IN-OUT 区间（如：副歌卡点）…"
                        className="flex-1 lumi-input rounded-lg px-2.5 py-1 text-[12px] select-text"
                      />
                      <button
                        onClick={() => void handleAddHighlightMarker()}
                        className="lumi-btn-secondary px-2.5 py-1 rounded-lg text-[12px] flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>标记</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Editing Clip Exporter (Strictly Anti-Fake-Lossless) */}
                <div className="lumi-surface rounded-2xl p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-[13.5px] font-semibold flex items-center gap-1.5">
                      <Scissors className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                      <span>剪辑音频素材导出（保留原质 · 防假无损）</span>
                    </div>
                    <span className="text-[11.5px] tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                      导出区间：{formatTimestampMs(clipStart)} – {formatTimestampMs(clipEnd)}（时长{' '}
                      {Math.max(0, clipEnd - clipStart).toFixed(1)}s）
                    </span>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[12px]">
                    <div className="space-y-1">
                      <label style={{ color: 'var(--text-tertiary)' }}>起点 IN（秒）</label>
                      <input
                        type="number"
                        step={0.1}
                        min={0}
                        max={selected.duration}
                        value={clipStart}
                        onChange={(e) => setClipStart(Math.max(0, Number(e.target.value)))}
                        className="w-full lumi-input rounded-lg px-2.5 py-1.5 tabular-nums select-text"
                      />
                    </div>
                    <div className="space-y-1">
                      <label style={{ color: 'var(--text-tertiary)' }}>终点 OUT（秒）</label>
                      <input
                        type="number"
                        step={0.1}
                        min={0}
                        max={selected.duration}
                        value={clipEnd}
                        onChange={(e) => setClipEnd(Math.max(0, Number(e.target.value)))}
                        className="w-full lumi-input rounded-lg px-2.5 py-1.5 tabular-nums select-text"
                      />
                    </div>
                    <div className="space-y-1">
                      <label style={{ color: 'var(--text-tertiary)' }}>淡入 Fade-In</label>
                      <select
                        value={fadeInSec}
                        onChange={(e) => setFadeInSec(Number(e.target.value))}
                        className="w-full lumi-input rounded-lg px-2.5 py-1.5 cursor-pointer"
                      >
                        <option value={0}>无淡入</option>
                        <option value={0.5}>0.5 秒</option>
                        <option value={1}>1.0 秒</option>
                        <option value={2}>2.0 秒</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label style={{ color: 'var(--text-tertiary)' }}>淡出 Fade-Out</label>
                      <select
                        value={fadeOutSec}
                        onChange={(e) => setFadeOutSec(Number(e.target.value))}
                        className="w-full lumi-input rounded-lg px-2.5 py-1.5 cursor-pointer"
                      >
                        <option value={0}>无淡出</option>
                        <option value={0.5}>0.5 秒</option>
                        <option value={1}>1.0 秒</option>
                        <option value={2}>2.0 秒</option>
                        <option value={3}>3.0 秒</option>
                      </select>
                    </div>
                  </div>

                  {/* Format selector with honest anti-fake-lossless locks */}
                  <div className="flex flex-wrap gap-2">
                    {selectedExportAllowances.map((opt) => {
                      const active = exportTarget === opt.target;
                      return (
                        <button
                          key={opt.target}
                          disabled={!opt.allowed}
                          onClick={() => opt.allowed && setExportTarget(opt.target)}
                          title={opt.reason || opt.desc}
                          className="px-3 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                          style={{
                            backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-well)',
                            border: `1px solid ${active ? 'var(--accent)' : 'var(--border-hairline)'}`,
                            color: active ? 'var(--accent)' : 'var(--text-primary)',
                          }}
                        >
                          {!opt.allowed && <Lock className="w-3 h-3 opacity-70" />}
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <span className="text-[11.5px]" style={{ color: 'var(--text-tertiary)' }}>
                      {selectedExportAllowances.find((a) => a.target === exportTarget)?.desc}
                    </span>
                    <div className="flex items-center gap-2">
                      {lastExportPath && (
                        <button
                          onClick={() => void window.lumifetch.showItemInFolder(lastExportPath)}
                          className="lumi-btn-secondary px-3 py-1.5 rounded-xl text-[12px] flex items-center gap-1.5 cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          <span>打开导出文件</span>
                        </button>
                      )}
                      <button
                        disabled={exporting}
                        onClick={() => void handleExportClip()}
                        className="lumi-btn-primary px-4 py-1.5 rounded-xl text-[12.5px] flex items-center gap-1.5 cursor-pointer"
                      >
                        {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Scissors className="w-3.5 h-3.5" />}
                        <span>{exporting ? '正在导出…' : '导出剪辑音频'}</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Six-Dimension Classification & Metadata Editor */}
                <div className="lumi-surface rounded-2xl p-4 space-y-3.5">
                  <div className="text-[13px] font-semibold">音乐分类与创作标注（歌手 / 专辑 / 情绪 / 风格 / 使用场景）</div>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-[12px]">
                    <div className="space-y-1">
                      <label style={{ color: 'var(--text-tertiary)' }}>歌手</label>
                      <input
                        type="text"
                        defaultValue={selected.artist}
                        key={`artist-${selected.id}`}
                        onBlur={(e) => {
                          if (e.target.value.trim() !== selected.artist) {
                            void patchSelected({ artist: e.target.value.trim() || '未知歌手' });
                          }
                        }}
                        className="w-full lumi-input rounded-lg px-2.5 py-1.5 select-text"
                      />
                    </div>
                    <div className="space-y-1">
                      <label style={{ color: 'var(--text-tertiary)' }}>专辑</label>
                      <input
                        type="text"
                        defaultValue={selected.album}
                        key={`album-${selected.id}`}
                        onBlur={(e) => {
                          if (e.target.value.trim() !== selected.album) {
                            void patchSelected({ album: e.target.value.trim() });
                          }
                        }}
                        className="w-full lumi-input rounded-lg px-2.5 py-1.5 select-text"
                      />
                    </div>
                    <div className="space-y-1">
                      <label style={{ color: 'var(--text-tertiary)' }}>情绪</label>
                      <select
                        value={selected.mood}
                        onChange={(e) => void patchSelected({ mood: e.target.value })}
                        className="w-full lumi-input rounded-lg px-2.5 py-1.5 cursor-pointer"
                      >
                        <option value="">未分类情绪</option>
                        {MUSIC_MOODS.map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label style={{ color: 'var(--text-tertiary)' }}>音乐风格</label>
                      <select
                        value={selected.genre}
                        onChange={(e) => void patchSelected({ genre: e.target.value })}
                        className="w-full lumi-input rounded-lg px-2.5 py-1.5 cursor-pointer"
                      >
                        <option value="">未分类风格</option>
                        {MUSIC_GENRES.map((g) => (
                          <option key={g} value={g}>{g}</option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label style={{ color: 'var(--text-tertiary)' }}>使用场景</label>
                      <select
                        value={selected.scene}
                        onChange={(e) => void patchSelected({ scene: e.target.value })}
                        className="w-full lumi-input rounded-lg px-2.5 py-1.5 cursor-pointer"
                      >
                        <option value="">未指定场景</option>
                        {MUSIC_SCENES.map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label style={{ color: 'var(--text-tertiary)' }}>添加自定义标签</label>
                      <div className="flex gap-1">
                        <input
                          type="text"
                          value={newTag}
                          onChange={(e) => setNewTag(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && newTag.trim()) {
                              const t = newTag.trim();
                              if (!selected.tags.includes(t)) {
                                void patchSelected({ tags: [...selected.tags, t] });
                              }
                              setNewTag('');
                            }
                          }}
                          placeholder="回车添加…"
                          className="flex-1 lumi-input rounded-lg px-2 py-1.5 select-text"
                        />
                      </div>
                    </div>
                  </div>

                  {selected.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {selected.tags.map((t) => (
                        <span
                          key={t}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11.5px]"
                          style={{ backgroundColor: 'var(--bg-well)', border: '1px solid var(--border-hairline)' }}
                        >
                          <span>#{t}</span>
                          <button
                            onClick={() =>
                              void patchSelected({ tags: selected.tags.filter((x) => x !== t) })
                            }
                            className="opacity-60 hover:opacity-100 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
