export type PlatformId =
  | 'bilibili'
  | 'douyin'
  | 'xiaohongshu'
  | 'youtube'
  | 'tiktok'
  | 'x'
  | 'instagram'
  | 'vimeo'
  | 'weibo'
  | 'kuaishou'
  | 'direct'
  | 'other';

export type QualityMode = 'original' | 'compatible' | 'gif';

export type ThemeMode = 'dark' | 'light' | 'system';

export type NavSection =
  | 'home'
  | 'new'
  | 'downloads'
  | 'library'
  | 'music'
  | 'favorites'
  | 'toolbox'
  | 'history'
  | 'settings';

export interface VideoFormatOption {
  id: string;
  label: string;
  tier: string; // e.g. '8K', '4K', '2K', '1080P', '720P', '480P'
  height: number;
  width: number;
  fps: number | null;
  vcodec: string;
  acodec: string;
  ext: string;
  filesizeApprox: number | null;
  formatSelector: string;
  compatibleSelector: string;
  isH264: boolean;
  bitrateKbps: number | null;
  note?: string;
}

export interface SubtitleTrack {
  lang: string;
  name: string;
  ext: string;
  isAuto: boolean;
}

export interface ParsedMediaInfo {
  originalInput: string;
  url: string;
  canonicalUrl: string;
  platform: PlatformId;
  videoId: string;
  title: string;
  author: string;
  authorUrl?: string;
  description?: string;
  duration: number;
  thumbnailUrl?: string;
  uploadDate?: string;
  formats: VideoFormatOption[];
  defaultFormatId: string;
  subtitles: SubtitleTrack[];
  engineUsed: 'bilibili' | 'douyin' | 'direct' | 'yt-dlp';
  isGifSource?: boolean;
  directVideoUrl?: string;
  headers?: Record<string, string>;
  requiresAuthHint?: string;
  warning?: string;
}

export type DownloadStatus =
  | 'queued'
  | 'parsing'
  | 'downloading'
  | 'merging'
  | 'transcoding'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface DownloadRequest {
  url: string;
  canonicalUrl?: string;
  platform?: PlatformId;
  videoId?: string;
  title?: string;
  author?: string;
  thumbnailUrl?: string;
  duration?: number;
  formatId?: string;
  formatSelector?: string;
  qualityLabel?: string;
  qualityMode: QualityMode;
  downloadCover: boolean;
  downloadSubtitles: boolean;
  subtitleLangs?: string[];
  outputDir?: string;
  customFilename?: string;
  forceRedownload?: boolean;
  parsedInfo?: ParsedMediaInfo;
}

export interface DownloadTask {
  id: string;
  url: string;
  canonicalUrl: string;
  platform: PlatformId;
  videoId: string;
  title: string;
  author: string;
  thumbnailUrl: string;
  status: DownloadStatus;
  phaseText: string;
  progress: number;
  speedBps: number;
  etaSeconds: number | null;
  downloadedBytes: number;
  totalBytes: number | null;
  qualityLabel: string;
  formatId: string;
  qualityMode: QualityMode;
  downloadCover: boolean;
  downloadSubtitles: boolean;
  outputDir: string;
  outputPath: string;
  errorMessage: string;
  errorDetail: string;
  retryCount: number;
  maxRetries: number;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  assetId: string | null;
}

export interface MediaAsset {
  id: string;
  title: string;
  author: string;
  platform: PlatformId;
  sourceUrl: string;
  videoId: string;
  filePath: string;
  thumbPath: string;
  coverPath: string;
  subtitlePaths: string[];
  duration: number;
  width: number;
  height: number;
  resolutionLabel: string;
  fps: number;
  vcodec: string;
  acodec: string;
  bitrate: number;
  fileSize: number;
  qualityMode: QualityMode;
  isFavorite: boolean;
  categoryId: string | null;
  tags: string[];
  notes: string;
  imported: boolean;
  createdAt: number;
  fileExists?: boolean;
}

export interface Category {
  id: string;
  name: string;
  color: string;
  sortOrder: number;
}

export interface AppSettings {
  downloadDir: string;
  theme: ThemeMode;
  defaultQualityMode: QualityMode;
  maxConcurrent: number;
  downloadCover: boolean;
  downloadSubtitles: boolean;
  autoDedupe: boolean;
  retryCount: number;
  closeToTray: boolean;
  proxyUrl: string;
}

export interface ComponentStatus {
  name: string;
  available: boolean;
  version: string;
  path: string;
  source: 'user-updated' | 'bundled' | 'system' | 'missing';
}

export interface EngineHealth {
  ytdlp: ComponentStatus;
  ffmpeg: ComponentStatus;
  ffprobe: ComponentStatus;
  defaultDownloadDir: string;
  userDataDir: string;
  detectedSystemProxy?: string;
}

export interface PlatformAuthState {
  platform: PlatformId;
  displayName: string;
  signedIn: boolean;
  cookieCount: number;
  updatedAt: number | null;
  loginUrl: string;
  description: string;
}

export interface MediaProbeStream {
  index: number;
  codecType: string;
  codecName: string;
  codecLongName: string;
  profile?: string;
  width?: number;
  height?: number;
  pixFmt?: string;
  colorSpace?: string;
  fps?: number;
  bitrate?: number;
  sampleRate?: number;
  channels?: number;
  channelLayout?: string;
}

export interface MediaProbeResult {
  filePath: string;
  fileName: string;
  formatName: string;
  formatLongName: string;
  duration: number;
  fileSize: number;
  bitrate: number;
  width: number;
  height: number;
  resolutionLabel: string;
  fps: number;
  vcodec: string;
  acodec: string;
  streams: MediaProbeStream[];
  tags: Record<string, string>;
}

export interface SceneShot {
  index: number;
  timestampSec: number;
  endSec: number;
  durationSec: number;
  framePath: string;
  score: number;
}

export interface StoryboardResult {
  outputDir: string;
  storyboardPath: string;
  shots: SceneShot[];
  totalShots: number;
}

export interface AiPackageResult {
  folderPath: string;
  zipPath: string | null;
  storyboardPath: string | null;
  shotCount: number;
  readmePath: string;
  manifestPath: string;
}

export interface ToolboxProgressEvent {
  jobId: string;
  tool: string;
  percent: number;
  statusText: string;
}

export interface DuplicateCheckResult {
  isDuplicate: boolean;
  existingAsset?: MediaAsset;
  existingTask?: DownloadTask;
}

export interface ExtractLinksResult {
  urls: Array<{
    url: string;
    platform: PlatformId;
    label: string;
  }>;
}
