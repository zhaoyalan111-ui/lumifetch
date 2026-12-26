import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ChildProcess } from 'node:child_process';
import { PLATFORMS, resolutionToTier } from '@shared/platforms';
import type {
  DownloadRequest,
  DownloadTask,
  MediaAsset,
  ParsedMediaInfo,
} from '@shared/types';
import {
  ensureUniqueFilePath,
  getThumbCacheDir,
  resolveBinary,
  sanitizeFilename,
} from '../utils/paths';
import { execBinary, killProcessTree } from '../utils/process';
import { resolveEffectiveProxyUrl, smartFetch } from '../utils/proxy';
import { resolveMediaUrl, translateEngineError } from '../engines/mediaResolver';
import type { AppDatabase } from './database';
import type { LocalAuthManager } from './authManager';
import { generateVideoThumbnail, probeMediaFile } from './mediaProbe';
import { logger } from './logger';

interface ActiveExecution {
  abortController: AbortController;
  child?: ChildProcess;
  intent: 'running' | 'pause' | 'cancel';
  workDir: string;
  baseStem: string;
  partFile?: string;
}

export class DownloadManager {
  private active = new Map<string, ActiveExecution>();
  private parsedCache = new Map<string, ParsedMediaInfo>();
  private listeners = new Set<(task: DownloadTask) => void>();
  private assetListeners = new Set<(asset: MediaAsset) => void>();

  constructor(
    private db: AppDatabase,
    private auth: LocalAuthManager,
  ) {}

  onTaskUpdate(cb: (task: DownloadTask) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  onAssetCreated(cb: (asset: MediaAsset) => void): () => void {
    this.assetListeners.add(cb);
    return () => this.assetListeners.delete(cb);
  }

  private emitTask(task: DownloadTask) {
    for (const cb of this.listeners) {
      try {
        cb(task);
      } catch {
        // Ignore UI listener errors
      }
    }
  }

  private emitAsset(asset: MediaAsset) {
    for (const cb of this.assetListeners) {
      try {
        cb(asset);
      } catch {
        // Ignore UI listener errors
      }
    }
  }

  private patchTask(id: string, patch: Partial<DownloadTask>): DownloadTask | null {
    const updated = this.db.updateTask(id, patch);
    if (updated) this.emitTask(updated);
    return updated;
  }

  enqueue(req: DownloadRequest): { task?: DownloadTask; duplicate?: boolean; message?: string; existingAsset?: MediaAsset } {
    const settings = this.db.getSettings();
    const canonical = req.canonicalUrl || req.parsedInfo?.canonicalUrl || req.url;
    const platform = req.platform || req.parsedInfo?.platform || 'other';
    const videoId = req.videoId || req.parsedInfo?.videoId || '';

    if (settings.autoDedupe && !req.forceRedownload) {
      const dup = this.db.checkDuplicate(canonical, platform, videoId);
      if (dup.isDuplicate) {
        return {
          duplicate: true,
          existingAsset: dup.existingAsset,
          message: dup.existingAsset
            ? `素材库中已存在该视频「${dup.existingAsset.title}」，已自动跳过重复下载。`
            : '该视频已在当前下载队列中。',
        };
      }
    }

    const id = randomUUID();
    const outputDir = req.outputDir?.trim() || settings.downloadDir;
    fs.mkdirSync(outputDir, { recursive: true });

    const now = Date.now();
    const task: DownloadTask = {
      id,
      url: req.url,
      canonicalUrl: canonical,
      platform,
      videoId,
      title: req.customFilename?.trim() || req.title || req.parsedInfo?.title || '解析中…',
      author: req.author || req.parsedInfo?.author || '',
      thumbnailUrl: req.thumbnailUrl || req.parsedInfo?.thumbnailUrl || '',
      status: 'queued',
      phaseText: '排队等待',
      progress: 0,
      speedBps: 0,
      etaSeconds: null,
      downloadedBytes: 0,
      totalBytes: null,
      qualityLabel: req.qualityLabel || '最高画质',
      formatId: req.formatSelector || req.formatId || 'best',
      qualityMode: req.qualityMode || settings.defaultQualityMode,
      downloadCover: req.downloadCover ?? settings.downloadCover,
      downloadSubtitles: req.downloadSubtitles ?? settings.downloadSubtitles,
      outputDir,
      outputPath: '',
      errorMessage: '',
      errorDetail: '',
      retryCount: 0,
      maxRetries: settings.retryCount,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      assetId: null,
    };

    if (req.parsedInfo) {
      this.parsedCache.set(id, req.parsedInfo);
    }

    this.db.insertTask(task);
    this.emitTask(task);
    logger.info('download', `Enqueued task ${id} [${platform}] ${canonical}`);
    this.pumpQueue();
    return { task };
  }

  private pumpQueue() {
    const settings = this.db.getSettings();
    const maxConcurrent = Math.max(1, Math.min(6, settings.maxConcurrent || 3));
    if (this.active.size >= maxConcurrent) return;

    const queued = this.db
      .listTasks()
      .filter((t) => t.status === 'queued')
      .sort((a, b) => a.createdAt - b.createdAt);

    for (const task of queued) {
      if (this.active.size >= maxConcurrent) break;
      if (this.active.has(task.id)) continue;
      void this.runTask(task.id);
    }
  }

  async pauseTask(id: string): Promise<void> {
    const exec = this.active.get(id);
    if (exec) {
      exec.intent = 'pause';
      exec.abortController.abort();
      if (exec.child?.pid) {
        await killProcessTree(exec.child.pid);
      }
      this.active.delete(id);
    }
    const task = this.db.getTask(id);
    if (task && !['completed', 'cancelled'].includes(task.status)) {
      this.patchTask(id, {
        status: 'paused',
        phaseText: '已暂停（保留续传缓存）',
        speedBps: 0,
        etaSeconds: null,
      });
    }
    this.pumpQueue();
  }

  async resumeTask(id: string): Promise<void> {
    const task = this.db.getTask(id);
    if (!task) return;
    if (['paused', 'failed', 'cancelled'].includes(task.status)) {
      this.patchTask(id, {
        status: 'queued',
        phaseText: '等待继续下载',
        errorMessage: '',
        errorDetail: '',
      });
      this.pumpQueue();
    }
  }

  async cancelTask(id: string): Promise<void> {
    const exec = this.active.get(id);
    if (exec) {
      exec.intent = 'cancel';
      exec.abortController.abort();
      if (exec.child?.pid) {
        await killProcessTree(exec.child.pid);
      }
      this.cleanupTempFiles(exec.workDir, exec.baseStem, exec.partFile);
      this.active.delete(id);
    }
    this.parsedCache.delete(id);
    this.patchTask(id, {
      status: 'cancelled',
      phaseText: '已取消并清理临时文件',
      speedBps: 0,
      etaSeconds: null,
    });
    this.pumpQueue();
  }

  async pauseAll(): Promise<void> {
    const tasks = this.db
      .listTasks()
      .filter((t) => ['queued', 'parsing', 'downloading', 'merging', 'transcoding'].includes(t.status));
    for (const t of tasks) {
      await this.pauseTask(t.id);
    }
  }

  async resumeAll(): Promise<void> {
    const tasks = this.db.listTasks().filter((t) => t.status === 'paused');
    for (const t of tasks) {
      await this.resumeTask(t.id);
    }
  }

  private cleanupTempFiles(dir: string, stem: string, explicitPart?: string) {
    try {
      if (explicitPart && fs.existsSync(explicitPart)) {
        fs.rmSync(explicitPart, { force: true });
      }
      if (!dir || !stem || !fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir)) {
        if (
          entry.startsWith(stem) &&
          /\.(part|ytdl|temp|tmp|frag\d+|f\d+\.(mp4|m4a|webm))$/i.test(entry)
        ) {
          fs.rmSync(path.join(dir, entry), { force: true });
        }
      }
    } catch {
      // Best-effort cleanup
    }
  }

  private async runTask(id: string) {
    const task = this.db.getTask(id);
    if (!task) return;

    const settings = this.db.getSettings();
    const abortController = new AbortController();
    const execState: ActiveExecution = {
      abortController,
      intent: 'running',
      workDir: task.outputDir || settings.downloadDir,
      baseStem: sanitizeFilename(task.title || id),
    };
    this.active.set(id, execState);

    try {
      const effectiveProxy = resolveEffectiveProxyUrl(settings.proxyUrl);
      let parsed = this.parsedCache.get(id);
      if (!parsed) {
        this.patchTask(id, { status: 'parsing', phaseText: '正在解析视频信息…' });
        const cookieFile = this.auth.getCookieFileIfPresent(task.platform);
        parsed = await resolveMediaUrl(task.url, {
          proxyUrl: effectiveProxy,
          cookieFile,
        });
        this.parsedCache.set(id, parsed);
        const autoGifMode = parsed.isGifSource && task.qualityMode === 'original' ? 'gif' : task.qualityMode;
        this.patchTask(id, {
          canonicalUrl: parsed.canonicalUrl,
          platform: parsed.platform,
          videoId: parsed.videoId,
          title: task.title && task.title !== '解析中…' && task.title !== '待解析视频' ? task.title : parsed.title,
          author: parsed.author,
          thumbnailUrl: parsed.thumbnailUrl || task.thumbnailUrl,
          qualityMode: autoGifMode,
          qualityLabel:
            task.qualityLabel && task.qualityLabel !== '最高画质'
              ? task.qualityLabel
              : parsed.formats[0]?.label || '最高画质',
        });
      }

      if (execState.intent !== 'running') return;

      const freshTask = this.db.getTask(id)!;
      const outDir = freshTask.outputDir || settings.downloadDir;
      fs.mkdirSync(outDir, { recursive: true });

      const cleanStem = sanitizeFilename(freshTask.title || parsed.title || `video_${id.slice(0, 6)}`);
      execState.workDir = outDir;
      execState.baseStem = cleanStem;

      const selectedFormat =
        parsed.formats.find((f) => f.id === freshTask.formatId || f.formatSelector === freshTask.formatId) ||
        parsed.formats[0];

      const isDirectHttp =
        parsed.engineUsed === 'direct' ||
        Boolean(parsed.directVideoUrl) ||
        (parsed.engineUsed === 'douyin' && Boolean(selectedFormat?.formatSelector?.startsWith('http')));

      let finalVideoPath = '';
      let coverPath = '';
      let subtitlePaths: string[] = [];

      if (isDirectHttp) {
        const directUrl =
          (selectedFormat?.formatSelector?.startsWith('http') ? selectedFormat.formatSelector : parsed.directVideoUrl) ||
          parsed.url;
        const isDirectGif = Boolean(parsed.isGifSource && /\.gif(\?.*)?$/i.test(directUrl));
        const targetPath = ensureUniqueFilePath(outDir, cleanStem, isDirectGif ? '.gif' : '.mp4');
        const partPath = `${targetPath}.part`;
        execState.partFile = partPath;

        this.patchTask(id, {
          status: 'downloading',
          phaseText: isDirectGif ? '正在下载 GIF 动图…' : '正在下载视频流…',
          qualityLabel: selectedFormat?.label || freshTask.qualityLabel,
        });

        await this.downloadHttpWithResume(id, directUrl, partPath, parsed.headers || {}, abortController.signal);
        if (execState.intent !== 'running') return;

        fs.renameSync(partPath, targetPath);
        finalVideoPath = targetPath;

        if (!isDirectGif && freshTask.downloadCover && parsed.thumbnailUrl) {
          coverPath = await this.downloadCoverImage(parsed.thumbnailUrl, targetPath, parsed.headers || {});
        }
      } else {
        const result = await this.downloadViaYtDlp(
          id,
          freshTask,
          parsed,
          selectedFormat?.formatSelector || 'bestvideo+bestaudio/best',
          selectedFormat?.compatibleSelector || 'bestvideo[vcodec^=avc]+bestaudio[ext=m4a]/best[ext=mp4]/best',
          outDir,
          cleanStem,
          effectiveProxy,
          execState,
        );
        if (execState.intent !== 'running') return;
        finalVideoPath = result.videoPath;
        coverPath = result.coverPath;
        subtitlePaths = result.subtitlePaths;
      }

      if (!finalVideoPath || !fs.existsSync(finalVideoPath)) {
        throw new Error('下载完成但未找到输出文件。');
      }

      // Convert video stream (e.g., Twitter tweet_video MP4 or user-selected clip) to crisp animated GIF
      let probe = await probeMediaFile(finalVideoPath).catch(() => null);
      if (freshTask.qualityMode === 'gif' && path.extname(finalVideoPath).toLowerCase() !== '.gif') {
        this.patchTask(id, {
          status: 'transcoding',
          phaseText: '正在生成高清 GIF 动图…',
          progress: 92,
          speedBps: 0,
          etaSeconds: null,
        });
        const gifPath = await this.transcodeToGif(
          finalVideoPath,
          probe?.duration || parsed.duration || 0,
          abortController.signal,
          (pct) => {
            this.patchTask(id, { progress: Math.min(99, 92 + Math.round(pct * 0.07)) });
          },
        );
        if (execState.intent !== 'running') return;
        try {
          fs.rmSync(finalVideoPath, { force: true });
        } catch {
          // ignore
        }
        finalVideoPath = gifPath;
        probe = await probeMediaFile(finalVideoPath).catch(() => probe);
      } else if (freshTask.qualityMode === 'compatible' && probe) {
        const vOk = /^(h264|avc1)$/i.test(probe.vcodec);
        const aOk = !probe.acodec || /^(aac|mp4a)$/i.test(probe.acodec);
        const extOk = path.extname(finalVideoPath).toLowerCase() === '.mp4';
        if (!vOk || !aOk || !extOk) {
          this.patchTask(id, {
            status: 'transcoding',
            phaseText: '正在转换为剪辑兼容格式（H.264 + AAC）…',
            progress: 92,
            speedBps: 0,
            etaSeconds: null,
          });
          const compatPath = await this.transcodeToEditCompatible(
            finalVideoPath,
            probe.duration,
            vOk,
            aOk,
            abortController.signal,
            (pct) => {
              this.patchTask(id, { progress: Math.min(99, 92 + Math.round(pct * 0.07)) });
            },
          );
          if (execState.intent !== 'running') return;
          if (compatPath !== finalVideoPath) {
            try {
              fs.rmSync(finalVideoPath, { force: true });
            } catch {
              // ignore
            }
            finalVideoPath = compatPath;
          }
          probe = await probeMediaFile(finalVideoPath).catch(() => probe);
        }
      }

      // Clean up any leftover temp fragments
      this.cleanupTempFiles(outDir, cleanStem);

      // Generate crisp library thumbnail
      const assetId = randomUUID();
      const thumbPath = path.join(getThumbCacheDir(), `${assetId}.jpg`);
      let generatedThumb = await generateVideoThumbnail(finalVideoPath, thumbPath, probe?.duration || parsed.duration || 0);
      if (!generatedThumb && coverPath && fs.existsSync(coverPath)) {
        fs.copyFileSync(coverPath, thumbPath);
        generatedThumb = thumbPath;
      }

      const stat = fs.statSync(finalVideoPath);
      const isGifAsset = path.extname(finalVideoPath).toLowerCase() === '.gif';
      const defaultTags = [PLATFORMS[parsed.platform].shortName];
      if (isGifAsset && !defaultTags.includes('GIF')) defaultTags.push('GIF');

      const asset = this.db.createAsset({
        id: assetId,
        title: freshTask.title || parsed.title,
        author: freshTask.author || parsed.author || PLATFORMS[parsed.platform].name,
        platform: parsed.platform,
        sourceUrl: parsed.canonicalUrl || freshTask.url,
        videoId: parsed.videoId,
        filePath: finalVideoPath,
        thumbPath: generatedThumb,
        coverPath,
        subtitlePaths,
        duration: probe?.duration || parsed.duration || 0,
        width: probe?.width || selectedFormat?.width || 0,
        height: probe?.height || selectedFormat?.height || 0,
        resolutionLabel: isGifAsset
          ? 'GIF'
          : probe?.resolutionLabel ||
            (selectedFormat?.height ? resolutionToTier(selectedFormat.height, selectedFormat.width) : freshTask.qualityLabel),
        fps: probe?.fps || selectedFormat?.fps || 0,
        vcodec: isGifAsset ? 'gif' : probe?.vcodec || selectedFormat?.vcodec || '',
        acodec: isGifAsset ? '' : probe?.acodec || selectedFormat?.acodec || '',
        bitrate: probe?.bitrate || 0,
        fileSize: stat.size,
        qualityMode: freshTask.qualityMode,
        isFavorite: false,
        categoryId: null,
        tags: defaultTags,
        notes: '',
        imported: false,
        createdAt: Date.now(),
      });

      this.patchTask(id, {
        status: 'completed',
        phaseText: '已完成',
        progress: 100,
        speedBps: 0,
        etaSeconds: 0,
        downloadedBytes: stat.size,
        totalBytes: stat.size,
        outputPath: finalVideoPath,
        completedAt: Date.now(),
        assetId: asset.id,
        errorMessage: '',
        errorDetail: '',
      });

      this.emitAsset(asset);
      this.parsedCache.delete(id);
      logger.info('download', `Completed task ${id} -> ${finalVideoPath} (${stat.size} bytes)`);
    } catch (err) {
      if (execState.intent === 'pause' || execState.intent === 'cancel') {
        return;
      }
      const rawMsg = err instanceof Error ? err.message : String(err);
      const current = this.db.getTask(id);
      const friendly = rawMsg.includes('解析') || rawMsg.includes('抖音') || rawMsg.includes('B 站')
        ? rawMsg
        : translateEngineError(rawMsg, current?.platform || 'other');

      const retryable =
        !/(drm|加密|403|404|登录|cookie|不存在|aborted)/i.test(rawMsg) &&
        (current?.retryCount || 0) < (current?.maxRetries || 0);

      if (retryable && current) {
        const nextRetry = current.retryCount + 1;
        logger.warn('download', `Task ${id} failed transiently, retrying (${nextRetry}/${current.maxRetries}): ${rawMsg}`);
        this.patchTask(id, {
          retryCount: nextRetry,
          status: 'queued',
          phaseText: `连接波动，正在第 ${nextRetry} 次自动重试…`,
          speedBps: 0,
          etaSeconds: null,
        });
        setTimeout(() => this.pumpQueue(), 2500);
      } else {
        logger.error('download', `Task ${id} failed: ${rawMsg}`);
        this.patchTask(id, {
          status: 'failed',
          phaseText: '下载失败',
          speedBps: 0,
          etaSeconds: null,
          errorMessage: friendly,
          errorDetail: rawMsg.slice(0, 1200),
        });
      }
    } finally {
      this.active.delete(id);
      this.pumpQueue();
    }
  }

  private async downloadHttpWithResume(
    taskId: string,
    url: string,
    partPath: string,
    headers: Record<string, string>,
    signal: AbortSignal,
  ): Promise<void> {
    let existingSize = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
    const reqHeaders: Record<string, string> = { ...headers };
    if (existingSize > 0) {
      reqHeaders.Range = `bytes=${existingSize}-`;
    }

    const res = await smartFetch(url, {
      redirect: 'follow',
      signal,
      headers: reqHeaders,
    });

    if (res.status === 416 && existingSize > 0) {
      // Already fully downloaded
      return;
    }
    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} 下载视频流失败`);
    }

    const supportsResume = res.status === 206;
    if (!supportsResume && existingSize > 0) {
      existingSize = 0;
    }

    const contentLength = Number(res.headers.get('content-length') || 0);
    const totalBytes = contentLength > 0 ? existingSize + contentLength : null;
    const writer = fs.createWriteStream(partPath, { flags: supportsResume ? 'a' : 'w' });

    const reader = res.body.getReader();
    let downloaded = existingSize;
    let lastTickTime = Date.now();
    let lastTickBytes = downloaded;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const buf = Buffer.from(value);
        if (!writer.write(buf)) {
          await new Promise<void>((resolve) => writer.once('drain', resolve));
        }
        downloaded += buf.length;

        const now = Date.now();
        if (now - lastTickTime >= 250) {
          const dt = (now - lastTickTime) / 1000;
          const speed = dt > 0 ? (downloaded - lastTickBytes) / dt : 0;
          const pct = totalBytes ? Math.min(99, Math.round((downloaded / totalBytes) * 1000) / 10) : 0;
          const eta = totalBytes && speed > 0 ? Math.max(0, Math.round((totalBytes - downloaded) / speed)) : null;

          this.patchTask(taskId, {
            progress: pct,
            speedBps: speed,
            etaSeconds: eta,
            downloadedBytes: downloaded,
            totalBytes,
          });
          lastTickTime = now;
          lastTickBytes = downloaded;
        }
      }
    } finally {
      await new Promise<void>((resolve, reject) => {
        writer.end();
        writer.on('finish', resolve);
        writer.on('error', reject);
      });
    }
  }

  private async downloadCoverImage(
    thumbUrl: string,
    videoPath: string,
    headers: Record<string, string>,
  ): Promise<string> {
    try {
      const res = await smartFetch(thumbUrl, { headers, redirect: 'follow' });
      if (!res.ok) return '';
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 500) return '';
      const coverPath = videoPath.replace(/\.[^.]+$/, '.cover.jpg');
      fs.writeFileSync(coverPath, buf);
      return coverPath;
    } catch {
      return '';
    }
  }

  private async downloadViaYtDlp(
    taskId: string,
    task: DownloadTask,
    parsed: ParsedMediaInfo,
    originalSelector: string,
    compatibleSelector: string,
    outDir: string,
    cleanStem: string,
    proxyUrl: string,
    execState: ActiveExecution,
  ): Promise<{ videoPath: string; coverPath: string; subtitlePaths: string[] }> {
    const ytdlp = resolveBinary('yt-dlp');
    const ffmpeg = resolveBinary('ffmpeg');
    if (!ytdlp.available) throw new Error('缺少 yt-dlp 下载组件');

    const selector = task.qualityMode === 'compatible' ? compatibleSelector : originalSelector;
    const outputTemplate = path.join(outDir, `${cleanStem}.%(ext)s`);
    const args: string[] = [
      '-f',
      selector,
      '--merge-output-format',
      'mp4',
      '--continue',
      '--part',
      '--no-playlist',
      '--ignore-config',
      '--newline',
      '--no-warnings',
      '--progress-template',
      'download:LUMI|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress._percent_str)s',
      '--print',
      'after_move:LUMIFILE:%(filepath)s',
      '-o',
      outputTemplate,
    ];

    if (ffmpeg.available) {
      args.push('--ffmpeg-location', path.dirname(ffmpeg.path));
    }
    if (parsed.headers) {
      for (const [k, v] of Object.entries(parsed.headers)) {
        args.push('--add-header', `${k}:${v}`);
      }
    }
    if (proxyUrl?.trim()) {
      args.push('--proxy', proxyUrl.trim());
    }
    const cookieFile = this.auth.getCookieFileIfPresent(parsed.platform);
    if (cookieFile) {
      args.push('--cookies', cookieFile);
    }
    if (task.downloadCover) {
      args.push('--write-thumbnail', '--convert-thumbnails', 'jpg');
    }
    if (task.downloadSubtitles && parsed.subtitles.length > 0) {
      args.push('--write-subs', '--sub-langs', 'zh.*,en.*,ai-zh', '--convert-subs', 'srt');
    }

    args.push(parsed.platform === 'x' && parsed.canonicalUrl ? parsed.canonicalUrl : parsed.url);

    this.patchTask(taskId, {
      status: 'downloading',
      phaseText: '正在下载视频流…',
    });

    let reportedPath = '';
    let lastEmit = 0;

    const res = await execBinary(ytdlp.path, args, {
      signal: execState.abortController.signal,
      onSpawn: (child) => {
        execState.child = child;
      },
      onStdoutLine: (line) => {
        if (line.startsWith('LUMIFILE:')) {
          reportedPath = line.slice('LUMIFILE:'.length).trim();
          return;
        }
        if (line.startsWith('LUMI|')) {
          const now = Date.now();
          if (now - lastEmit < 220) return;
          lastEmit = now;
          const parts = line.split('|');
          const downloaded = Number(parts[1]) || 0;
          const total = Number(parts[2]) || Number(parts[3]) || null;
          const speed = Number(parts[4]) || 0;
          const eta = Number(parts[5]);
          const pctStr = (parts[6] || '').replace('%', '').trim();
          const pct = Number.isFinite(Number(pctStr))
            ? Math.min(99, Number(pctStr))
            : total
              ? Math.min(99, Math.round((downloaded / total) * 1000) / 10)
              : 0;

          this.patchTask(taskId, {
            status: 'downloading',
            phaseText: '正在下载音视频流…',
            progress: pct,
            speedBps: speed,
            etaSeconds: Number.isFinite(eta) ? eta : null,
            downloadedBytes: downloaded,
            totalBytes: total,
          });
          return;
        }
        if (line.includes('[Merger]') || line.includes('Merging formats')) {
          this.patchTask(taskId, {
            status: 'merging',
            phaseText: '正在无损合并音视频流…',
            progress: 94,
            speedBps: 0,
            etaSeconds: null,
          });
        }
      },
      onStderrLine: (line) => {
        if (line.includes('[Merger]') || line.includes('Merging formats')) {
          this.patchTask(taskId, {
            status: 'merging',
            phaseText: '正在无损合并音视频流…',
            progress: 94,
            speedBps: 0,
            etaSeconds: null,
          });
        }
      },
    });

    if (res.code !== 0) {
      throw new Error(res.stderr || res.stdout || `yt-dlp 退出码 ${res.code}`);
    }

    // Locate final video, cover, and subtitle files
    let videoPath = reportedPath && fs.existsSync(reportedPath) ? reportedPath : '';
    if (!videoPath) {
      const mp4Candidate = path.join(outDir, `${cleanStem}.mp4`);
      if (fs.existsSync(mp4Candidate)) {
        videoPath = mp4Candidate;
      } else {
        const hit = fs
          .readdirSync(outDir)
          .find((f) => f.startsWith(cleanStem) && /\.(mp4|mkv|webm|mov)$/i.test(f));
        if (hit) videoPath = path.join(outDir, hit);
      }
    }

    const relatedFiles = fs.readdirSync(outDir).filter((f) => f.startsWith(cleanStem));
    const coverFile = relatedFiles.find((f) => /\.(jpg|jpeg|png|webp)$/i.test(f));
    const subtitleFiles = relatedFiles
      .filter((f) => /\.(srt|vtt|ass)$/i.test(f))
      .map((f) => path.join(outDir, f));

    return {
      videoPath,
      coverPath: coverFile ? path.join(outDir, coverFile) : '',
      subtitlePaths: subtitleFiles,
    };
  }

  private async transcodeToEditCompatible(
    inputPath: string,
    durationSec: number,
    videoIsH264: boolean,
    audioIsAac: boolean,
    signal: AbortSignal,
    onProgress: (pct: number) => void,
  ): Promise<string> {
    const ffmpeg = resolveBinary('ffmpeg');
    if (!ffmpeg.available) return inputPath;

    const dir = path.dirname(inputPath);
    const base = path.basename(inputPath, path.extname(inputPath));
    const outPath = path.join(dir, `${base}_compat.mp4`);

    const args = ['-y', '-i', inputPath];
    if (videoIsH264) {
      args.push('-c:v', 'copy');
    } else {
      args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'fast');
    }
    if (audioIsAac) {
      args.push('-c:a', 'copy');
    } else {
      args.push('-c:a', 'aac', '-b:a', '192k');
    }
    args.push('-movflags', '+faststart', '-progress', 'pipe:1', outPath);

    const res = await execBinary(ffmpeg.path, args, {
      signal,
      onStdoutLine: (line) => {
        if (line.startsWith('out_time_us=') && durationSec > 0) {
          const us = Number(line.split('=')[1]);
          if (Number.isFinite(us)) {
            onProgress(Math.min(100, Math.round((us / 1_000_000 / durationSec) * 100)));
          }
        }
      },
    });

    if (res.code === 0 && fs.existsSync(outPath)) {
      const target = path.join(dir, `${base}.mp4`);
      if (inputPath.toLowerCase() === target.toLowerCase()) {
        fs.rmSync(inputPath, { force: true });
      }
      fs.renameSync(outPath, target);
      return target;
    }
    fs.rmSync(outPath, { force: true });
    return inputPath;
  }

  private async transcodeToGif(
    inputPath: string,
    durationSec: number,
    signal: AbortSignal,
    onProgress: (pct: number) => void,
  ): Promise<string> {
    const ffmpeg = resolveBinary('ffmpeg');
    if (!ffmpeg.available) {
      throw new Error('缺少 FFmpeg 组件，无法将视频转为 GIF 动图。');
    }

    const dir = path.dirname(inputPath);
    const base = path.basename(inputPath, path.extname(inputPath));
    const outPath = ensureUniqueFilePath(dir, base, '.gif');

    // High-quality 2-pass palettegen/paletteuse filter; cap longest edge to keep vertical & longer GIFs crisp yet compact
    const isLong = durationSec > 10;
    const fps = isLong ? 12 : 15;
    const maxEdge = isLong ? 540 : 640;
    const vf = `fps=${fps},scale=${maxEdge}:${maxEdge}:force_original_aspect_ratio=decrease:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=256:stats_mode=diff[p];[s1][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle`;

    const args = ['-y', '-i', inputPath, '-vf', vf, '-loop', '0', '-progress', 'pipe:1', outPath];

    const res = await execBinary(ffmpeg.path, args, {
      signal,
      timeoutMs: 5 * 60 * 1000,
      onStdoutLine: (line) => {
        if (line.startsWith('out_time_us=') && durationSec > 0) {
          const us = Number(line.split('=')[1]);
          if (Number.isFinite(us)) {
            onProgress(Math.min(100, Math.round((us / 1_000_000 / durationSec) * 100)));
          }
        }
      },
    });

    if (res.code !== 0 || !fs.existsSync(outPath)) {
      fs.rmSync(outPath, { force: true });
      throw new Error(`GIF 动图生成失败：${res.stderr.slice(-220) || 'FFmpeg 转换异常'}`);
    }

    return outPath;
  }
}
