import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AiPackageResult,
  AppSettings,
  Category,
  DownloadRequest,
  DownloadTask,
  EngineHealth,
  ExtractLinksResult,
  MediaAsset,
  MediaProbeResult,
  ParsedMediaInfo,
  PlatformAuthState,
  PlatformId,
  StoryboardResult,
  ToolboxProgressEvent,
} from '@shared/types';
import type { AudioFormatTarget, MusicAsset, ParsedMusicInfo } from '@shared/music';

export interface BootstrapPayload {
  settings: AppSettings;
  categories: Category[];
  tasks: DownloadTask[];
  assets: MediaAsset[];
  musicAssets: MusicAsset[];
  authStates: PlatformAuthState[];
  engineHealth: EngineHealth;
  mediaBaseUrl: string;
  appVersion: string;
}

const api = {
  // Window controls
  minimizeWindow: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
  toggleMaximizeWindow: (): Promise<boolean> => ipcRenderer.invoke('window:maximize'),
  closeWindow: (): Promise<void> => ipcRenderer.invoke('window:close'),
  isWindowMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:isMaximized'),
  onWindowMaximizedChange: (cb: (maximized: boolean) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, val: boolean) => cb(val);
    ipcRenderer.on('window:maximized-changed', handler);
    return () => {
      ipcRenderer.removeListener('window:maximized-changed', handler);
    };
  },

  // Bootstrap & clipboard
  getBootstrap: (): Promise<BootstrapPayload> => ipcRenderer.invoke('app:getBootstrap'),
  readClipboardText: (): Promise<string> => ipcRenderer.invoke('clipboard:readText'),
  writeClipboardText: (text: string): Promise<void> => ipcRenderer.invoke('clipboard:writeText', text),
  getPathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  onQuickPasteFromTray: (cb: (text: string) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, text: string) => cb(text);
    ipcRenderer.on('tray:quick-paste', handler);
    return () => {
      ipcRenderer.removeListener('tray:quick-paste', handler);
    };
  },

  // Link parsing
  extractLinks: (text: string): Promise<ExtractLinksResult> => ipcRenderer.invoke('links:extract', text),
  parseMediaUrl: (rawInput: string): Promise<ParsedMediaInfo> => ipcRenderer.invoke('media:parse', rawInput),

  // Downloads
  enqueueDownload: (
    req: DownloadRequest,
  ): Promise<{ task?: DownloadTask; duplicate?: boolean; message?: string; existingAsset?: MediaAsset }> =>
    ipcRenderer.invoke('download:enqueue', req),
  enqueueBatch: (
    requests: DownloadRequest[],
  ): Promise<{ added: number; duplicates: number; tasks: DownloadTask[] }> =>
    ipcRenderer.invoke('download:enqueueBatch', requests),
  pauseDownload: (id: string): Promise<void> => ipcRenderer.invoke('download:pause', id),
  resumeDownload: (id: string): Promise<void> => ipcRenderer.invoke('download:resume', id),
  cancelDownload: (id: string): Promise<void> => ipcRenderer.invoke('download:cancel', id),
  pauseAllDownloads: (): Promise<void> => ipcRenderer.invoke('download:pauseAll'),
  resumeAllDownloads: (): Promise<void> => ipcRenderer.invoke('download:resumeAll'),
  deleteDownloadTask: (id: string): Promise<void> => ipcRenderer.invoke('download:delete', id),
  clearCompletedTasks: (): Promise<void> => ipcRenderer.invoke('download:clearCompleted'),
  listDownloadTasks: (): Promise<DownloadTask[]> => ipcRenderer.invoke('download:list'),
  onTaskUpdated: (cb: (task: DownloadTask) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, task: DownloadTask) => cb(task);
    ipcRenderer.on('download:updated', handler);
    return () => {
      ipcRenderer.removeListener('download:updated', handler);
    };
  },

  // Assets & Categories
  listAssets: (): Promise<MediaAsset[]> => ipcRenderer.invoke('assets:list'),
  updateAsset: (
    id: string,
    patch: Partial<Pick<MediaAsset, 'title' | 'isFavorite' | 'categoryId' | 'tags' | 'notes'>>,
  ): Promise<MediaAsset | null> => ipcRenderer.invoke('assets:update', id, patch),
  deleteAsset: (id: string, deleteFile: boolean): Promise<boolean> =>
    ipcRenderer.invoke('assets:delete', id, deleteFile),
  importLocalFiles: (filePaths: string[]): Promise<MediaAsset[]> =>
    ipcRenderer.invoke('assets:importFiles', filePaths),
  pickLocalVideoFiles: (): Promise<string[]> => ipcRenderer.invoke('assets:pickFiles'),
  captureVideoFrame: (
    filePath: string,
    timestampSec: number,
  ): Promise<{ outputPath: string; fileSize: number }> =>
    ipcRenderer.invoke('assets:captureFrame', filePath, timestampSec),
  onAssetCreated: (cb: (asset: MediaAsset) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, asset: MediaAsset) => cb(asset);
    ipcRenderer.on('assets:created', handler);
    return () => {
      ipcRenderer.removeListener('assets:created', handler);
    };
  },

  listCategories: (): Promise<Category[]> => ipcRenderer.invoke('categories:list'),
  createCategory: (name: string, color?: string): Promise<Category> =>
    ipcRenderer.invoke('categories:create', name, color),
  deleteCategory: (id: string): Promise<void> => ipcRenderer.invoke('categories:delete', id),

  // Video Toolbox
  probeMedia: (filePath: string): Promise<MediaProbeResult> => ipcRenderer.invoke('toolbox:probe', filePath),
  convertVideo: (
    filePath: string,
    options: { targetFormat: 'mp4' | 'mov' | 'mkv' | 'webm' | 'gif'; editCompatible?: boolean; outputDir?: string },
  ): Promise<{ outputPath: string; fileSize: number }> => ipcRenderer.invoke('toolbox:convert', filePath, options),
  trimVideo: (
    filePath: string,
    options: { startSec: number; endSec: number; lossless: boolean; outputDir?: string },
  ): Promise<{ outputPath: string; fileSize: number; duration: number }> =>
    ipcRenderer.invoke('toolbox:trim', filePath, options),
  compressVideo: (
    filePath: string,
    options: { level: 'light' | 'balanced' | 'compact'; maxHeight?: number; outputDir?: string },
  ): Promise<{ outputPath: string; originalSize: number; compressedSize: number; savedPercent: number }> =>
    ipcRenderer.invoke('toolbox:compress', filePath, options),
  extractAudio: (
    filePath: string,
    options: { format: 'mp3' | 'wav' | 'flac' | 'm4a'; bitrate?: string; outputDir?: string },
  ): Promise<{ outputPath: string; fileSize: number }> =>
    ipcRenderer.invoke('toolbox:extractAudio', filePath, options),
  extractFrames: (
    filePath: string,
    options: { fps: number; imageFormat: 'jpg' | 'png'; maxFrames?: number; outputDir?: string },
  ): Promise<{ outputDir: string; framePaths: string[]; count: number }> =>
    ipcRenderer.invoke('toolbox:extractFrames', filePath, options),
  extractKeyframes: (
    filePath: string,
    options: { maxFrames: number; outputDir?: string },
  ): Promise<{ outputDir: string; framePaths: string[]; count: number }> =>
    ipcRenderer.invoke('toolbox:extractKeyframes', filePath, options),
  generateStoryboard: (
    filePath: string,
    options: { threshold?: number; maxShots?: number; columns?: number; outputDir?: string },
  ): Promise<StoryboardResult> => ipcRenderer.invoke('toolbox:storyboard', filePath, options),
  exportAiPackage: (params: {
    filePath: string;
    assetId?: string;
    sceneThreshold?: number;
    includeVideo?: boolean;
    createZip?: boolean;
    outputDir?: string;
  }): Promise<AiPackageResult> => ipcRenderer.invoke('toolbox:exportAiPackage', params),
  onToolboxProgress: (cb: (ev: ToolboxProgressEvent) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, ev: ToolboxProgressEvent) => cb(ev);
    ipcRenderer.on('toolbox:progress', handler);
    return () => {
      ipcRenderer.removeListener('toolbox:progress', handler);
    };
  },

  // Music Asset Management & Acquisition
  parseMusicUrl: (rawInput: string): Promise<ParsedMusicInfo> => ipcRenderer.invoke('music:parse', rawInput),
  downloadAuthorizedMusic: (params: {
    parsed: ParsedMusicInfo;
    targetFormat: AudioFormatTarget;
  }): Promise<MusicAsset> => ipcRenderer.invoke('music:download', params),
  listMusicAssets: (): Promise<MusicAsset[]> => ipcRenderer.invoke('music:list'),
  pickLocalAudioFiles: (): Promise<string[]> => ipcRenderer.invoke('music:pickFiles'),
  importLocalAudioFiles: (filePaths: string[]): Promise<MusicAsset[]> =>
    ipcRenderer.invoke('music:importFiles', filePaths),
  extractMusicFromVideo: (assetId: string): Promise<MusicAsset> =>
    ipcRenderer.invoke('music:extractFromVideo', assetId),
  updateMusicAsset: (id: string, patch: Partial<MusicAsset>): Promise<MusicAsset | null> =>
    ipcRenderer.invoke('music:update', id, patch),
  deleteMusicAsset: (id: string, deleteFile: boolean): Promise<boolean> =>
    ipcRenderer.invoke('music:delete', id, deleteFile),
  reanalyzeMusicAsset: (id: string): Promise<MusicAsset | null> =>
    ipcRenderer.invoke('music:reanalyze', id),
  exportMusicClip: (params: {
    filePath: string;
    targetFormat: AudioFormatTarget;
    startSec?: number;
    endSec?: number;
    fadeInSec?: number;
    fadeOutSec?: number;
    clipName?: string;
    outputDir?: string;
  }): Promise<{ outputPath: string; fileSize: number; duration: number; formatLabel: string }> =>
    ipcRenderer.invoke('music:exportClip', params),
  onMusicAssetCreated: (cb: (asset: MusicAsset) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, asset: MusicAsset) => cb(asset);
    ipcRenderer.on('music:created', handler);
    return () => {
      ipcRenderer.removeListener('music:created', handler);
    };
  },

  // Settings, Auth & Engine Maintenance
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch: Partial<AppSettings>): Promise<AppSettings> =>
    ipcRenderer.invoke('settings:update', patch),
  pickDownloadDir: (): Promise<string | null> => ipcRenderer.invoke('settings:pickDownloadDir'),

  listAuthStates: (): Promise<PlatformAuthState[]> => ipcRenderer.invoke('auth:list'),
  openPlatformLogin: (platform: PlatformId): Promise<PlatformAuthState> =>
    ipcRenderer.invoke('auth:login', platform),
  clearPlatformAuth: (platform: PlatformId): Promise<PlatformAuthState> =>
    ipcRenderer.invoke('auth:clear', platform),

  getEngineHealth: (): Promise<EngineHealth> => ipcRenderer.invoke('engine:health'),
  checkYtDlpUpdate: (): Promise<{
    currentVersion: string;
    latestVersion: string;
    hasUpdate: boolean;
    releaseUrl: string;
  }> => ipcRenderer.invoke('engine:checkUpdate'),
  updateYtDlp: (): Promise<{ version: string; path: string }> => ipcRenderer.invoke('engine:updateYtDlp'),
  getDiagnosticLog: (): Promise<string> => ipcRenderer.invoke('engine:getDiagnosticLog'),

  // OS Shell helpers
  showItemInFolder: (filePath: string): Promise<void> => ipcRenderer.invoke('shell:openInFolder', filePath),
  openExternalUrl: (url: string): Promise<void> => ipcRenderer.invoke('shell:openExternal', url),
  openPath: (targetPath: string): Promise<void> => ipcRenderer.invoke('shell:openPath', targetPath),
};

export type LumiFetchApi = typeof api;

contextBridge.exposeInMainWorld('lumifetch', api);
