import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
  shell,
  Tray,
} from 'electron';
import type {
  AppSettings,
  DownloadRequest,
  MediaAsset,
  PlatformId,
} from '@shared/types';
import { detectPlatformFromUrl } from '@shared/platforms';
import { AppDatabase } from './services/database';
import { LocalAuthManager } from './services/authManager';
import { DownloadManager } from './services/downloadManager';
import {
  checkYtDlpLatestVersion,
  generateVideoThumbnail,
  getEngineHealth,
  probeMediaFile,
  updateYtDlpOfficial,
} from './services/mediaProbe';
import {
  compressVideoFile,
  convertVideoFormat,
  detectScenesAndGenerateStoryboard,
  exportAiAnalysisPackage,
  extractAudioTrack,
  extractFramesByFps,
  extractSmartKeyframes,
  trimVideoClip,
} from './services/videoToolbox';
import { extractLinksFromText } from './engines/urlParser';
import { resolveMediaUrl } from './engines/mediaResolver';
import {
  analyzeAndBuildMusicAsset,
  downloadAuthorizedMusic,
  resolveMusicUrl,
} from './engines/musicResolver';
import {
  analyzeAudioQuality,
  analyzeWaveformBpmHighlights,
  exportMusicClip,
  probeAudioFile,
} from './services/audioAnalyzer';
import type { AudioFormatTarget, MusicAsset, ParsedMusicInfo } from '@shared/music';
import { ensureUniqueFilePath, getThumbCacheDir, resolveBinary, sanitizeFilename } from './utils/paths';
import { execBinary } from './utils/process';
import { resolveEffectiveProxyUrl } from './utils/proxy';
import { LocalMediaServer } from './services/mediaServer';
import { logger } from './services/logger';

// Register local media streaming protocol before app ready (supports Range requests for 4K MP4 scrubbing)
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'lumi-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let db: AppDatabase;
let authManager: LocalAuthManager;
let downloadManager: DownloadManager;
const mediaServer = new LocalMediaServer();

const MIME_MAP: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function resolveIconPath(fileName: string): string {
  const candidates = [
    app.isPackaged ? path.join(process.resourcesPath, fileName) : '',
    path.join(app.getAppPath(), 'build', fileName),
    path.resolve(process.cwd(), 'build', fileName),
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return '';
}

function registerMediaProtocol() {
  protocol.handle('lumi-media', async (request) => {
    try {
      const url = new URL(request.url);
      const rawPath = url.searchParams.get('path');
      if (!rawPath) return new Response('Missing path', { status: 400 });

      const resolvedPath = path.resolve(rawPath);
      if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
        return new Response('File not found', { status: 404 });
      }

      const ext = path.extname(resolvedPath).toLowerCase();
      const contentType = MIME_MAP[ext] || 'application/octet-stream';
      const stat = fs.statSync(resolvedPath);
      const fileSize = stat.size;
      const rangeHeader = request.headers.get('range');

      if (rangeHeader) {
        const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
        if (match && (match[1] || match[2])) {
          const start = match[1] ? Number(match[1]) : Math.max(0, fileSize - Number(match[2]));
          const end = match[1]
            ? match[2]
              ? Math.min(Number(match[2]), fileSize - 1)
              : fileSize - 1
            : fileSize - 1;
          if (start >= fileSize || end < start) {
            return new Response(null, {
              status: 416,
              headers: { 'Content-Range': `bytes */${fileSize}` },
            });
          }
          const chunkSize = end - start + 1;
          const nodeStream = fs.createReadStream(resolvedPath, { start, end });
          const webStream = Readable.toWeb(nodeStream) as ReadableStream;
          return new Response(webStream, {
            status: 206,
            headers: {
              'Content-Type': contentType,
              'Content-Length': String(chunkSize),
              'Content-Range': `bytes ${start}-${end}/${fileSize}`,
              'Accept-Ranges': 'bytes',
              'Cache-Control': 'no-cache',
            },
          });
        }
      }

      const nodeStream = fs.createReadStream(resolvedPath);
      const webStream = Readable.toWeb(nodeStream) as ReadableStream;
      return new Response(webStream, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(fileSize),
          'Accept-Ranges': 'bytes',
        },
      });
    } catch {
      return new Response('Internal media read error', { status: 500 });
    }
  });
}

function createMainWindow() {
  const settings = db.getSettings();
  const iconPath = resolveIconPath('icon.png');

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1080,
    minHeight: 700,
    frame: false,
    show: false,
    title: 'LumiFetch 拾光',
    icon: iconPath || undefined,
    backgroundColor: settings.theme === 'light' ? '#F7F7F8' : '#0C0D10',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximized-changed', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximized-changed', false);
  });

  mainWindow.on('close', (e) => {
    if (isQuitting) return;
    try {
      const currentSettings = db?.getSettings();
      if (currentSettings?.closeToTray) {
        e.preventDefault();
        mainWindow?.hide();
      }
    } catch {
      // Allow close if database is already closed
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  // Dev-only automated visual audit capture (disabled in packaged EXE)
  const auditDir = !app.isPackaged ? process.env.LUMIFETCH_VISUAL_AUDIT_DIR : '';
  if (auditDir && mainWindow) {
    const consoleErrors: string[] = [];
    mainWindow.webContents.on('console-message', (_e, level, msg) => {
      if (level >= 2) consoleErrors.push(msg);
    });
    mainWindow.webContents.once('did-finish-load', async () => {
      const win = mainWindow!;
      fs.mkdirSync(auditDir, { recursive: true });
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      await wait(900);

      const clickNav = async (label: string) => {
        await win.webContents.executeJavaScript(`
          (() => {
            const btns = Array.from(document.querySelectorAll('aside nav button'));
            const hit = btns.find(b => b.textContent && b.textContent.includes(${JSON.stringify(label)}));
            if (hit) hit.click();
          })();
        `);
        await wait(450);
      };

      const snap = async (name: string) => {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(auditDir, `${name}.png`), img.toPNG());
      };

      await snap('01_home_dark');
      await clickNav('新建下载');
      await snap('02_new_download_dark');
      await clickNav('下载任务');
      await snap('03_downloads_dark');
      await clickNav('素材库');
      await snap('04_library_dark');
      await clickNav('音乐素材库');
      await snap('10_music_dark');
      await clickNav('视频工具箱');
      await snap('05_toolbox_dark');
      await clickNav('历史记录');
      await snap('06_history_dark');
      await clickNav('设置');
      await snap('07_settings_dark');

      // Switch to Light Mode and capture Home + Library + Music
      await win.webContents.executeJavaScript(`
        (() => {
          const btn = document.querySelector('header button[aria-label="切换主题"]');
          if (btn) btn.click();
        })();
      `);
      await wait(450);
      await clickNav('首页');
      await snap('08_home_light');
      await clickNav('素材库');
      await snap('09_library_light');
      await clickNav('音乐素材库');
      await snap('11_music_light');

      // Check layout overflow metrics across viewport
      const layoutReport = await win.webContents.executeJavaScript(`
        ({
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          docScrollWidth: document.documentElement.scrollWidth,
          docClientWidth: document.documentElement.clientWidth,
        })
      `);

      fs.writeFileSync(
        path.join(auditDir, 'audit-report.json'),
        JSON.stringify({ consoleErrors, layoutReport }, null, 2),
        'utf8',
      );
      isQuitting = true;
      app.quit();
    });
  }
}

function createSystemTray() {
  const iconPath = resolveIconPath('icon.ico') || resolveIconPath('icon.png');
  const icon = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.setToolTip('LumiFetch 拾光 — 多平台视频素材下载与管理');

  const menu = Menu.buildFromTemplate([
    {
      label: '打开 LumiFetch 拾光',
      click: () => {
        mainWindow?.show();
        mainWindow?.focus();
      },
    },
    {
      label: '粘贴并解析剪贴板链接',
      click: () => {
        const text = clipboard.readText().trim();
        mainWindow?.show();
        mainWindow?.focus();
        if (text) {
          mainWindow?.webContents.send('tray:quick-paste', text);
        }
      },
    },
    { type: 'separator' },
    {
      label: '暂停全部下载',
      click: () => void downloadManager.pauseAll(),
    },
    {
      label: '继续全部下载',
      click: () => void downloadManager.resumeAll(),
    },
    { type: 'separator' },
    {
      label: '退出拾光',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(menu);
  tray.on('double-click', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });
}

function registerIpcHandlers() {
  // Window controls
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:isMaximized', () => Boolean(mainWindow?.isMaximized()));

  // App bootstrap
  ipcMain.handle('app:getBootstrap', async () => {
    const [engineHealth] = await Promise.all([getEngineHealth()]);
    return {
      settings: db.getSettings(),
      categories: db.listCategories(),
      tasks: db.listTasks(),
      assets: db.listAssets(),
      musicAssets: db.listMusicAssets(),
      authStates: authManager.listAuthStates(),
      engineHealth,
      mediaBaseUrl: mediaServer.getBaseUrl(),
      appVersion: app.getVersion(),
    };
  });

  ipcMain.handle('clipboard:readText', () => clipboard.readText());
  ipcMain.handle('clipboard:writeText', (_e, text: string) => clipboard.writeText(text || ''));

  // Link extraction & parsing
  ipcMain.handle('links:extract', (_e, text: string) => extractLinksFromText(text));
  ipcMain.handle('media:parse', async (_e, rawInput: string) => {
    const settings = db.getSettings();
    const extracted = extractLinksFromText(rawInput);
    const guessPlatform = extracted.urls[0]?.platform || detectPlatformFromUrl(rawInput);
    const cookieFile = authManager.getCookieFileIfPresent(guessPlatform);
    return resolveMediaUrl(rawInput, {
      proxyUrl: resolveEffectiveProxyUrl(settings.proxyUrl),
      cookieFile,
    });
  });

  // Download tasks
  ipcMain.handle('download:enqueue', (_e, req: DownloadRequest) => downloadManager.enqueue(req));
  ipcMain.handle('download:enqueueBatch', (_e, requests: DownloadRequest[]) => {
    let added = 0;
    let duplicates = 0;
    const tasks = [];
    for (const req of requests) {
      const res = downloadManager.enqueue(req);
      if (res.duplicate) {
        duplicates++;
      } else if (res.task) {
        added++;
        tasks.push(res.task);
      }
    }
    return { added, duplicates, tasks };
  });
  ipcMain.handle('download:pause', (_e, id: string) => downloadManager.pauseTask(id));
  ipcMain.handle('download:resume', (_e, id: string) => downloadManager.resumeTask(id));
  ipcMain.handle('download:cancel', (_e, id: string) => downloadManager.cancelTask(id));
  ipcMain.handle('download:pauseAll', () => downloadManager.pauseAll());
  ipcMain.handle('download:resumeAll', () => downloadManager.resumeAll());
  ipcMain.handle('download:delete', async (_e, id: string) => {
    await downloadManager.cancelTask(id);
    db.deleteTask(id);
  });
  ipcMain.handle('download:clearCompleted', () => db.clearCompletedTasks());
  ipcMain.handle('download:list', () => db.listTasks());

  // Assets & local import
  ipcMain.handle('assets:list', () => db.listAssets());
  ipcMain.handle('assets:update', (_e, id: string, patch: Partial<MediaAsset>) => db.updateAsset(id, patch));
  ipcMain.handle('assets:delete', (_e, id: string, deleteFile: boolean) => db.deleteAsset(id, deleteFile));

  ipcMain.handle('assets:pickFiles', async () => {
    if (!mainWindow) return [];
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '导入本地视频素材',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '视频与动图', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'flv', 'ts', 'gif'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle('assets:importFiles', async (_e, filePaths: string[]) => {
    const existingPaths = new Set(
      db.listAssets().map((a) => path.resolve(a.filePath).toLowerCase()),
    );
    const imported: MediaAsset[] = [];
    for (const fp of filePaths) {
      if (!fp || !fs.existsSync(fp) || !fs.statSync(fp).isFile()) continue;
      if (!/\.(mp4|mov|mkv|webm|avi|m4v|flv|ts|gif)$/i.test(fp)) continue;
      const norm = path.resolve(fp).toLowerCase();
      if (existingPaths.has(norm)) continue;
      existingPaths.add(norm);

      const probe = await probeMediaFile(fp).catch(() => null);
      const id = randomUUID();
      const thumbPath = path.join(getThumbCacheDir(), `${id}.jpg`);
      const generatedThumb = await generateVideoThumbnail(fp, thumbPath, probe?.duration || 0);
      const stat = fs.statSync(fp);

      const asset = db.createAsset({
        id,
        title: path.basename(fp, path.extname(fp)),
        author: '本地导入',
        platform: 'direct',
        sourceUrl: '',
        videoId: '',
        filePath: fp,
        thumbPath: generatedThumb,
        coverPath: '',
        subtitlePaths: [],
        duration: probe?.duration || 0,
        width: probe?.width || 0,
        height: probe?.height || 0,
        resolutionLabel: probe?.resolutionLabel || '本地',
        fps: probe?.fps || 0,
        vcodec: probe?.vcodec || '',
        acodec: probe?.acodec || '',
        bitrate: probe?.bitrate || 0,
        fileSize: stat.size,
        qualityMode: 'original',
        isFavorite: false,
        categoryId: null,
        tags: ['本地导入'],
        notes: '',
        imported: true,
        createdAt: Date.now(),
      });
      imported.push(asset);
      mainWindow?.webContents.send('assets:created', asset);
    }
    return imported;
  });

  ipcMain.handle('assets:captureFrame', async (_e, filePath: string, timestampSec: number) => {
    if (!filePath || !fs.existsSync(filePath)) {
      throw new Error('找不到本地视频文件，无法截取画面。');
    }
    const ffmpeg = resolveBinary('ffmpeg');
    if (!ffmpeg.available) {
      throw new Error('缺少 FFmpeg 组件，无法截取高清画面。');
    }
    const outDir = path.join(path.dirname(filePath), 'Snapshots');
    fs.mkdirSync(outDir, { recursive: true });
    const base = sanitizeFilename(path.basename(filePath, path.extname(filePath)), 70);
    const secSafe = Math.max(0, Number(timestampSec) || 0);
    const tsTag = `${Math.floor(secSafe / 60)}m${Math.floor(secSafe % 60)}s_${Math.floor((secSafe % 1) * 10)}`;
    const outPath = ensureUniqueFilePath(outDir, `${base}_${tsTag}`, '.png');
    const res = await execBinary(
      ffmpeg.path,
      ['-y', '-ss', secSafe.toFixed(3), '-i', filePath, '-frames:v', '1', outPath],
      { timeoutMs: 20000 },
    );
    if (res.code !== 0 || !fs.existsSync(outPath)) {
      throw new Error('截取高清帧失败，请检查视频时间位置。');
    }
    return { outputPath: outPath, fileSize: fs.statSync(outPath).size };
  });

  // Categories
  ipcMain.handle('categories:list', () => db.listCategories());
  ipcMain.handle('categories:create', (_e, name: string, color?: string) => db.createCategory(name, color));
  ipcMain.handle('categories:delete', (_e, id: string) => db.deleteCategory(id));

  // Local Video Toolbox
  const sendProgress = (jobId: string, tool: string) => (percent: number, statusText: string) => {
    mainWindow?.webContents.send('toolbox:progress', { jobId, tool, percent, statusText });
  };

  ipcMain.handle('toolbox:probe', (_e, filePath: string) => probeMediaFile(filePath));

  ipcMain.handle(
    'toolbox:convert',
    (_e, filePath: string, opts: { targetFormat: 'mp4' | 'mov' | 'mkv' | 'webm' | 'gif'; editCompatible?: boolean; outputDir?: string }) => {
      const outDir = opts.outputDir || path.dirname(filePath);
      return convertVideoFormat(filePath, outDir, opts, sendProgress(randomUUID(), 'convert'));
    },
  );

  ipcMain.handle(
    'toolbox:trim',
    (_e, filePath: string, opts: { startSec: number; endSec: number; lossless: boolean; outputDir?: string }) => {
      const outDir = opts.outputDir || path.dirname(filePath);
      return trimVideoClip(filePath, outDir, opts, sendProgress(randomUUID(), 'trim'));
    },
  );

  ipcMain.handle(
    'toolbox:compress',
    (_e, filePath: string, opts: { level: 'light' | 'balanced' | 'compact'; maxHeight?: number; outputDir?: string }) => {
      const outDir = opts.outputDir || path.dirname(filePath);
      return compressVideoFile(filePath, outDir, opts, sendProgress(randomUUID(), 'compress'));
    },
  );

  ipcMain.handle(
    'toolbox:extractAudio',
    (_e, filePath: string, opts: { format: 'mp3' | 'wav' | 'flac' | 'm4a'; bitrate?: string; outputDir?: string }) => {
      const outDir = opts.outputDir || path.dirname(filePath);
      return extractAudioTrack(filePath, outDir, opts, sendProgress(randomUUID(), 'audio'));
    },
  );

  ipcMain.handle(
    'toolbox:extractFrames',
    (_e, filePath: string, opts: { fps: number; imageFormat: 'jpg' | 'png'; maxFrames?: number; outputDir?: string }) => {
      const outDir = opts.outputDir || path.dirname(filePath);
      return extractFramesByFps(filePath, outDir, opts, sendProgress(randomUUID(), 'frames'));
    },
  );

  ipcMain.handle(
    'toolbox:extractKeyframes',
    (_e, filePath: string, opts: { maxFrames: number; outputDir?: string }) => {
      const outDir = opts.outputDir || path.dirname(filePath);
      return extractSmartKeyframes(filePath, outDir, opts, sendProgress(randomUUID(), 'keyframes'));
    },
  );

  ipcMain.handle(
    'toolbox:storyboard',
    (_e, filePath: string, opts: { threshold?: number; maxShots?: number; columns?: number; outputDir?: string }) => {
      const outDir = opts.outputDir || path.dirname(filePath);
      return detectScenesAndGenerateStoryboard(filePath, outDir, opts, sendProgress(randomUUID(), 'storyboard'));
    },
  );

  ipcMain.handle(
    'toolbox:exportAiPackage',
    (
      _e,
      params: {
        filePath: string;
        assetId?: string;
        sceneThreshold?: number;
        includeVideo?: boolean;
        createZip?: boolean;
        outputDir?: string;
      },
    ) => {
      const asset = params.assetId ? db.getAsset(params.assetId) : null;
      const outDir = params.outputDir || path.dirname(params.filePath);
      return exportAiAnalysisPackage(
        {
          filePath: params.filePath,
          asset,
          outputBaseDir: outDir,
          sceneThreshold: params.sceneThreshold,
          includeVideo: params.includeVideo,
          createZip: params.createZip,
        },
        sendProgress(randomUUID(), 'ai-package'),
      );
    },
  );

  // Settings
  ipcMain.handle('music:parse', (_e, rawInput: string) => {
    const settings = db.getSettings();
    return resolveMusicUrl(rawInput, resolveEffectiveProxyUrl(settings.proxyUrl));
  });

  ipcMain.handle(
    'music:download',
    async (_e, params: { parsed: ParsedMusicInfo; targetFormat: AudioFormatTarget }) => {
      const settings = db.getSettings();
      const built = await downloadAuthorizedMusic({
        parsed: params.parsed,
        targetFormat: params.targetFormat,
        outputDir: settings.downloadDir,
        proxyUrl: resolveEffectiveProxyUrl(settings.proxyUrl),
      });
      const created = db.createMusicAsset(built);
      mainWindow?.webContents.send('music:created', created);
      return created;
    },
  );

  ipcMain.handle('music:list', () => db.listMusicAssets());

  ipcMain.handle('music:pickFiles', async () => {
    if (!mainWindow) return [];
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '导入本地高品质音乐素材',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '音频文件', extensions: ['flac', 'wav', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'aiff', 'aif'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle('music:importFiles', async (_e, filePaths: string[]) => {
    const existingPaths = new Set(
      db.listMusicAssets().map((m) => path.resolve(m.filePath).toLowerCase()),
    );
    const imported: MusicAsset[] = [];
    for (const fp of filePaths) {
      if (!fp || !fs.existsSync(fp) || !fs.statSync(fp).isFile()) continue;
      if (!/\.(flac|wav|mp3|m4a|aac|ogg|opus|aiff|aif)$/i.test(fp)) continue;
      const norm = path.resolve(fp).toLowerCase();
      if (existingPaths.has(norm)) continue;
      existingPaths.add(norm);
      try {
        const built = await analyzeAndBuildMusicAsset({
          filePath: fp,
          platform: 'local',
          imported: true,
        });
        const saved = db.createMusicAsset(built);
        imported.push(saved);
        mainWindow?.webContents.send('music:created', saved);
      } catch (err) {
        logger.warn('music', `Skipped invalid audio file ${fp}: ${String(err)}`);
      }
    }
    return imported;
  });

  ipcMain.handle('music:extractFromVideo', async (_e, assetId: string) => {
    const asset = db.getAsset(assetId);
    if (!asset || !asset.filePath || !fs.existsSync(asset.filePath)) {
      throw new Error('视频文件不存在，无法提取音轨。');
    }
    const settings = db.getSettings();
    const outDir = path.join(settings.downloadDir, 'Music');
    fs.mkdirSync(outDir, { recursive: true });
    // Extract original audio stream cleanly as M4A (copies AAC losslessly without upscaling)
    const extracted = await extractAudioTrack(asset.filePath, outDir, {
      format: 'm4a',
      bitrate: '192k',
    });
    let coverPath = '';
    if (asset.thumbPath && fs.existsSync(asset.thumbPath)) {
      coverPath = path.join(getThumbCacheDir(), `music_v_${Date.now()}.jpg`);
      fs.copyFileSync(asset.thumbPath, coverPath);
    }
    const built = await analyzeAndBuildMusicAsset({
      filePath: extracted.outputPath,
      platform: asset.platform === 'bilibili' ? 'bilibili_audio' : 'local',
      sourceUrl: asset.sourceUrl,
      trackId: asset.videoId,
      titleOverride: asset.title,
      artistOverride: asset.author || '视频提取配乐',
      albumOverride: '从视频素材库提取',
      coverPathOverride: coverPath,
      imported: false,
    });
    const saved = db.createMusicAsset(built);
    mainWindow?.webContents.send('music:created', saved);
    return saved;
  });

  ipcMain.handle('music:update', (_e, id: string, patch: Partial<MusicAsset>) =>
    db.updateMusicAsset(id, patch),
  );

  ipcMain.handle('music:delete', (_e, id: string, deleteFile: boolean) =>
    db.deleteMusicAsset(id, deleteFile),
  );

  ipcMain.handle('music:reanalyze', async (_e, id: string) => {
    const existing = db.getMusicAsset(id);
    if (!existing || !fs.existsSync(existing.filePath)) {
      throw new Error('找不到本地音频文件，无法重新检测。');
    }
    const meta = await probeAudioFile(existing.filePath);
    const [quality, structure] = await Promise.all([
      analyzeAudioQuality(existing.filePath, meta),
      analyzeWaveformBpmHighlights(existing.filePath, meta.duration),
    ]);
    // Preserve user custom markers, refresh auto-detected markers
    const customMarkers = existing.highlights.filter((h) => !h.isAuto);
    const mergedHighlights = [...structure.highlights, ...customMarkers].sort(
      (a, b) => a.startSec - b.startSec,
    );
    return db.updateMusicAsset(id, {
      qualityGrade: quality.grade,
      qualityVerdict: quality.verdict,
      effectiveCutoffHz: quality.effectiveCutoffHz,
      bpm: structure.bpm,
      tempoCategory: structure.tempoCategory,
      waveformPeaks: structure.waveformPeaks,
      highlights: mergedHighlights,
    });
  });

  ipcMain.handle(
    'music:exportClip',
    async (
      _e,
      params: {
        filePath: string;
        targetFormat: AudioFormatTarget;
        startSec?: number;
        endSec?: number;
        fadeInSec?: number;
        fadeOutSec?: number;
        clipName?: string;
        outputDir?: string;
      },
    ) => {
      const settings = db.getSettings();
      const outDir = params.outputDir || path.join(settings.downloadDir, 'MusicClips');
      fs.mkdirSync(outDir, { recursive: true });
      return exportMusicClip({
        inputPath: params.filePath,
        outputDir: outDir,
        targetFormat: params.targetFormat,
        startSec: params.startSec,
        endSec: params.endSec,
        fadeInSec: params.fadeInSec,
        fadeOutSec: params.fadeOutSec,
        clipName: params.clipName,
      });
    },
  );

  ipcMain.handle('settings:get', () => db.getSettings());
  ipcMain.handle('settings:update', (_e, patch: Partial<AppSettings>) => db.updateSettings(patch));
  ipcMain.handle('settings:pickDownloadDir', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择默认视频下载目录',
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : res.filePaths[0];
  });

  // Local isolated platform auth
  ipcMain.handle('auth:list', () => authManager.listAuthStates());
  ipcMain.handle('auth:login', (_e, platform: PlatformId) =>
    authManager.openPlatformLogin(platform, mainWindow),
  );
  ipcMain.handle('auth:clear', (_e, platform: PlatformId) => authManager.clearPlatformAuth(platform));

  // Engine maintenance
  ipcMain.handle('engine:health', () => getEngineHealth());
  ipcMain.handle('engine:checkUpdate', () => {
    const settings = db.getSettings();
    return checkYtDlpLatestVersion(resolveEffectiveProxyUrl(settings.proxyUrl));
  });
  ipcMain.handle('engine:updateYtDlp', () => updateYtDlpOfficial());
  ipcMain.handle('engine:getDiagnosticLog', async () => {
    const health = await getEngineHealth();
    const header = [
      `LumiFetch 拾光 v${app.getVersion()} (${process.platform} ${process.arch})`,
      `yt-dlp: ${health.ytdlp.version} (${health.ytdlp.source})`,
      `ffmpeg: ${health.ffmpeg.version} (${health.ffmpeg.source})`,
      `ffprobe: ${health.ffprobe.version} (${health.ffprobe.source})`,
      '--- 最近脱敏运行日志 ---',
    ].join('\n');
    return `${header}\n${logger.getDesensitizedLog(120)}`;
  });

  // Shell helpers
  ipcMain.handle('shell:openInFolder', (_e, filePath: string) => {
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
    }
  });
  ipcMain.handle('shell:openExternal', (_e, url: string) => {
    if (url && /^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
  });
  ipcMain.handle('shell:openPath', (_e, targetPath: string) => {
    if (targetPath && fs.existsSync(targetPath)) {
      void shell.openPath(targetPath);
    }
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    logger.info('app', 'Starting LumiFetch 拾光');
    registerMediaProtocol();
    await mediaServer.start().catch((err) => {
      logger.error('media-server', `Failed to start loopback media server: ${String(err)}`);
    });
    db = new AppDatabase();
    // Ensure default download directory exists
    try {
      fs.mkdirSync(db.getSettings().downloadDir, { recursive: true });
    } catch {
      // Ignore if drive unavailable
    }
    authManager = new LocalAuthManager();
    downloadManager = new DownloadManager(db, authManager);

    downloadManager.onTaskUpdate((task) => {
      mainWindow?.webContents.send('download:updated', task);
    });
    downloadManager.onAssetCreated((asset) => {
      mainWindow?.webContents.send('assets:created', asset);
    });

    registerIpcHandlers();
    createMainWindow();
    createSystemTray();
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('will-quit', () => {
    isQuitting = true;
    mediaServer.stop();
    try {
      db?.close();
    } catch {
      // ignore
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
