export type MusicPlatformId =
  | 'netease'
  | 'qqmusic'
  | 'spotify'
  | 'apple_music'
  | 'soundcloud'
  | 'bandcamp'
  | 'bilibili_audio'
  | 'direct_audio'
  | 'local'
  | 'other';

export type AudioFormatTarget = 'original' | 'flac' | 'wav' | 'mp3_320' | 'aac';

export type AudioQualityGrade =
  | 'hires_lossless'
  | 'cd_lossless'
  | 'high_lossy'
  | 'standard_lossy'
  | 'suspect_fake_lossless'
  | 'unknown';

export type TempoCategory = 'slow' | 'medium' | 'upbeat' | 'energetic' | 'unknown';

export interface MusicPlatformMeta {
  id: MusicPlatformId;
  name: string;
  shortName: string;
  color: string;
  drmByDefault: boolean;
}

export const MUSIC_PLATFORMS: Record<MusicPlatformId, MusicPlatformMeta> = {
  netease: { id: 'netease', name: '网易云音乐', shortName: '网易云', color: '#E60026', drmByDefault: true },
  qqmusic: { id: 'qqmusic', name: 'QQ音乐', shortName: 'QQ音乐', color: '#31C27C', drmByDefault: true },
  spotify: { id: 'spotify', name: 'Spotify', shortName: 'Spotify', color: '#1DB954', drmByDefault: true },
  apple_music: { id: 'apple_music', name: 'Apple Music', shortName: 'Apple', color: '#FA2D48', drmByDefault: true },
  bandcamp: { id: 'bandcamp', name: 'Bandcamp', shortName: 'Bandcamp', color: '#1DA0C3', drmByDefault: false },
  soundcloud: { id: 'soundcloud', name: 'SoundCloud', shortName: 'SoundCloud', color: '#FF5500', drmByDefault: false },
  bilibili_audio: { id: 'bilibili_audio', name: 'B站音频', shortName: 'B站音频', color: '#FB7299', drmByDefault: false },
  direct_audio: { id: 'direct_audio', name: '授权音频直链', shortName: '直链', color: '#F2A227', drmByDefault: false },
  local: { id: 'local', name: '本地导入', shortName: '本地', color: '#38BDF8', drmByDefault: false },
  other: { id: 'other', name: '其他音频源', shortName: '其他', color: '#64748B', drmByDefault: false },
};

export const MUSIC_MOODS = [
  '燃爽激励',
  '治愈温暖',
  '松弛氛围',
  '深沉克制',
  '科技未来',
  '复古怀旧',
  '悬疑紧张',
  '浪漫抒情',
] as const;

export const MUSIC_GENRES = [
  '电子 / Synth',
  '电影配乐',
  'Lo-Fi / Chill',
  '流行 Pop',
  '摇滚 Rock',
  '民谣 / 原声',
  '古典 / 钢琴',
  '嘻哈 / 节奏',
] as const;

export const MUSIC_SCENES = [
  '片头开场',
  'Vlog 叙事',
  '产品展示',
  '旁白底乐',
  '高潮卡点',
  '转场过渡',
  '片尾致谢',
  '情绪渲染',
] as const;

export const TEMPO_LABELS: Record<TempoCategory, string> = {
  slow: '慢节奏 (<90 BPM)',
  medium: '中速 (90–119 BPM)',
  upbeat: '明快 (120–139 BPM)',
  energetic: '高燃 (140+ BPM)',
  unknown: '未检测',
};

export function classifyTempo(bpm: number | null | undefined): TempoCategory {
  if (!bpm || bpm <= 0) return 'unknown';
  if (bpm < 90) return 'slow';
  if (bpm < 120) return 'medium';
  if (bpm < 140) return 'upbeat';
  return 'energetic';
}

export function isLosslessAudioCodec(codec?: string | null, ext?: string | null): boolean {
  const c = (codec || '').toLowerCase();
  const e = (ext || '').toLowerCase().replace(/^\./, '');
  if (
    c.includes('flac') ||
    c.includes('alac') ||
    c.startsWith('pcm_') ||
    c === 'wav' ||
    c === 'ape' ||
    c === 'wavpack' ||
    c === 'tta' ||
    c === 'dsd'
  ) {
    return true;
  }
  return ['flac', 'wav', 'aiff', 'aif', 'alac', 'ape', 'wv'].includes(e);
}

export interface AudioFormatAllowance {
  target: AudioFormatTarget;
  label: string;
  desc: string;
  allowed: boolean;
  isLosslessOutput: boolean;
  reason?: string;
}

/**
 * Single source of truth enforcing the anti-fake-lossless & anti-upscaling rule:
 * - Always preserve original quality first.
 * - Never allow converting lossy audio to FLAC/WAV lossless.
 * - Never allow upscaling bitrate (e.g., 128kbps -> 320kbps MP3).
 */
export function computeAllowedAudioFormats(source: {
  isLossless: boolean;
  bitrateKbps: number | null;
  codec?: string;
  container?: string;
}): AudioFormatAllowance[] {
  const br = source.bitrateKbps || 0;
  const srcDesc = source.isLossless
    ? `无损 ${source.codec?.toUpperCase() || 'LOSSLESS'}`
    : `${source.codec?.toUpperCase() || '有损'}${br > 0 ? ` ${br}kbps` : ''}`;

  const canLossless = source.isLossless;
  const canMp3320 = source.isLossless || br >= 300;
  const canAac = source.isLossless || br === 0 || br >= 160;

  return [
    {
      target: 'original',
      label: '原始音质（推荐）',
      desc: `原流直存，零重编码（${srcDesc}）`,
      allowed: true,
      isLosslessOutput: source.isLossless,
    },
    {
      target: 'flac',
      label: 'FLAC 无损',
      desc: '无损压缩封装，保留完整母带频谱',
      allowed: canLossless,
      isLosslessOutput: true,
      reason: canLossless
        ? undefined
        : `禁止假无损：当前音源为有损格式（${srcDesc}），转为 FLAC 无法恢复丢失信息`,
    },
    {
      target: 'wav',
      label: 'WAV 无损',
      desc: '未压缩 PCM，适合后期剪辑母带',
      allowed: canLossless,
      isLosslessOutput: true,
      reason: canLossless
        ? undefined
        : `禁止假无损：当前音源为有损格式（${srcDesc}），禁止转 WAV 冒充无损音源`,
    },
    {
      target: 'mp3_320',
      label: 'MP3 320kbps',
      desc: '高兼容性 320k CBR（仅当源为无损或 ≥320k）',
      allowed: canMp3320,
      isLosslessOutput: false,
      reason: canMp3320
        ? undefined
        : `禁止升码率：当前音源仅 ${br || '未知'}kbps，升至 320kbps 不会提升音质`,
    },
    {
      target: 'aac',
      label: 'AAC (M4A)',
      desc: source.isLossless ? '256kbps 高效有损，兼容剪辑与移动端' : `按原码率上限封装（不升码率）`,
      allowed: canAac,
      isLosslessOutput: false,
      reason: canAac
        ? undefined
        : `源码率过低（${br}kbps），建议直接保留原始音质避免二次有损压缩`,
    },
  ];
}

export interface MusicChannelLink {
  name: string;
  type: 'official_stream' | 'official_purchase' | 'authorized_download' | 'search_channel';
  url: string;
  note: string;
}

export interface ParsedMusicInfo {
  originalInput: string;
  url: string;
  canonicalUrl: string;
  platform: MusicPlatformId;
  trackId: string;
  title: string;
  artist: string;
  album: string;
  coverUrl?: string;
  duration: number;
  releaseDate?: string;
  hasAuthorizedDownload: boolean;
  drmProtected: boolean;
  downloadNote: string;
  sourceAudio: {
    downloadUrl?: string;
    engine: 'direct' | 'yt-dlp' | 'none';
    codec: string;
    container: string;
    bitrateKbps: number | null;
    sampleRate: number | null;
    isLossless: boolean;
    filesizeApprox: number | null;
    headers?: Record<string, string>;
  };
  allowedFormats: AudioFormatAllowance[];
  channels: MusicChannelLink[];
  previewUrl?: string;
}

export interface AudioHighlightSegment {
  id: string;
  label: string;
  startSec: number;
  endSec: number;
  energyScore: number;
  isAuto: boolean;
}

export interface AudioQualityAudit {
  codec: string;
  container: string;
  sampleRate: number;
  bitDepth: number;
  channels: number;
  bitrateKbps: number;
  isLosslessContainer: boolean;
  effectiveCutoffHz: number;
  highFreqRatio16k: number;
  highFreqRatio19k: number;
  grade: AudioQualityGrade;
  gradeLabel: string;
  verdict: string;
}

export interface MusicAsset {
  id: string;
  title: string;
  artist: string;
  album: string;
  platform: MusicPlatformId;
  sourceUrl: string;
  trackId: string;
  filePath: string;
  coverPath: string;
  duration: number;
  fileSize: number;
  codec: string;
  container: string;
  sampleRate: number;
  bitDepth: number;
  channels: number;
  bitrateKbps: number;
  isLossless: boolean;
  qualityGrade: AudioQualityGrade;
  qualityVerdict: string;
  effectiveCutoffHz: number;
  bpm: number;
  tempoCategory: TempoCategory;
  waveformPeaks: number[];
  highlights: AudioHighlightSegment[];
  mood: string;
  genre: string;
  scene: string;
  tags: string[];
  isFavorite: boolean;
  notes: string;
  imported: boolean;
  createdAt: number;
  fileExists?: boolean;
}

export function detectMusicPlatformFromUrl(raw: string): MusicPlatformId | null {
  const lower = raw.toLowerCase();
  if (/(music\.163\.com|163cn\.tv|163cn\.link)/i.test(lower)) return 'netease';
  if (/(y\.qq\.com|i\.y\.qq\.com|c6\.y\.qq\.com|qq\.com\/.*song)/i.test(lower)) return 'qqmusic';
  if (/(open\.spotify\.com|spotify\.link|play\.spotify\.com)/i.test(lower)) return 'spotify';
  if (/(music\.apple\.com|itunes\.apple\.com)/i.test(lower)) return 'apple_music';
  if (/bandcamp\.com/i.test(lower)) return 'bandcamp';
  if (/soundcloud\.com/i.test(lower)) return 'soundcloud';
  if (/bilibili\.com\/audio\/au\d+/i.test(lower)) return 'bilibili_audio';
  if (/\.(flac|wav|mp3|m4a|aac|ogg|opus|aiff|alac)(\?.*)?$/i.test(lower)) return 'direct_audio';
  return null;
}
