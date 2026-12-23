import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { formatBytes, formatDuration, formatTimestampMs, PLATFORMS } from '@shared/platforms';
import type {
  AiPackageResult,
  MediaAsset,
  SceneShot,
  StoryboardResult,
} from '@shared/types';
import { ensureUniqueFilePath, resolveBinary, sanitizeFilename } from '../utils/paths';
import { execBinary } from '../utils/process';
import { probeMediaFile } from './mediaProbe';
import { logger } from './logger';

export type ProgressCallback = (percent: number, statusText: string) => void;

function requireFfmpeg(): string {
  const ff = resolveBinary('ffmpeg');
  if (!ff.available) {
    throw new Error('未检测到 FFmpeg 组件，请在「设置 → 引擎与维护」中检查依赖状态。');
  }
  return ff.path;
}

function escapeDrawtextFontPath(fontPath: string): string {
  // FFmpeg filtergraph escaping on Windows: C:/Windows/Fonts/arial.ttf -> C\:/Windows/Fonts/arial.ttf
  return fontPath.replace(/\\/g, '/').replace(/:/g, '\\:');
}

function findSystemFont(): string | null {
  const candidates = [
    'C:\\Windows\\Fonts\\segoeui.ttf',
    'C:\\Windows\\Fonts\\arial.ttf',
    'C:\\Windows\\Fonts\\msyh.ttc',
    'C:\\Windows\\Fonts\\consola.ttf',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

async function runFfmpegWithProgress(
  args: string[],
  durationSec: number,
  onProgress?: ProgressCallback,
  label = '正在处理…',
): Promise<{ stdout: string; stderr: string }> {
  const ffmpeg = requireFfmpeg();
  const fullArgs = ['-y', ...args, '-progress', 'pipe:1'];
  const res = await execBinary(ffmpeg, fullArgs, {
    timeoutMs: 10 * 60 * 1000,
    onStdoutLine: (line) => {
      if (line.startsWith('out_time_us=') && durationSec > 0 && onProgress) {
        const us = Number(line.split('=')[1]);
        if (Number.isFinite(us)) {
          const pct = Math.max(1, Math.min(99, Math.round((us / 1_000_000 / durationSec) * 100)));
          onProgress(pct, label);
        }
      }
    },
  });

  if (res.code !== 0) {
    const errLine = res.stderr
      .split(/\r?\n/)
      .filter((l) => /error|invalid|failed|unable/i.test(l))
      .slice(-3)
      .join(' | ');
    throw new Error(`FFmpeg 处理失败：${errLine || res.stderr.slice(-300)}`);
  }
  return { stdout: res.stdout, stderr: res.stderr };
}

export async function convertVideoFormat(
  inputPath: string,
  outputDir: string,
  options: { targetFormat: 'mp4' | 'mov' | 'mkv' | 'webm' | 'gif'; editCompatible?: boolean },
  onProgress?: ProgressCallback,
): Promise<{ outputPath: string; fileSize: number }> {
  const probe = await probeMediaFile(inputPath);
  const base = sanitizeFilename(path.basename(inputPath, path.extname(inputPath)));
  const outPath = ensureUniqueFilePath(outputDir, `${base}_${options.targetFormat}`, `.${options.targetFormat}`);

  onProgress?.(5, `正在转换为 ${options.targetFormat.toUpperCase()}…`);

  if (options.targetFormat === 'gif') {
    const vf = 'fps=12,scale=640:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse';
    await runFfmpegWithProgress(['-i', inputPath, '-vf', vf, outPath], probe.duration, onProgress, '正在生成高质量 GIF…');
  } else if (options.targetFormat === 'webm') {
    await runFfmpegWithProgress(
      ['-i', inputPath, '-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0', '-c:a', 'libopus', outPath],
      probe.duration,
      onProgress,
      '正在编码 WebM…',
    );
  } else if (options.editCompatible || options.targetFormat === 'mov' || options.targetFormat === 'mp4') {
    const canRemux =
      !options.editCompatible &&
      /^(h264|hevc)$/i.test(probe.vcodec) &&
      (!probe.acodec || /^(aac|mp3)$/i.test(probe.acodec));

    const args = canRemux
      ? ['-i', inputPath, '-c', 'copy', '-movflags', '+faststart', outPath]
      : [
          '-i',
          inputPath,
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-crf',
          '18',
          '-preset',
          'fast',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-movflags',
          '+faststart',
          outPath,
        ];
    await runFfmpegWithProgress(args, probe.duration, onProgress, canRemux ? '正在无损重新封装…' : '正在转码输出…');
  } else {
    await runFfmpegWithProgress(['-i', inputPath, '-c', 'copy', outPath], probe.duration, onProgress, '正在封装 MKV…');
  }

  onProgress?.(100, '格式转换完成');
  const size = fs.statSync(outPath).size;
  logger.info('toolbox', `Converted ${inputPath} -> ${outPath}`);
  return { outputPath: outPath, fileSize: size };
}

export async function trimVideoClip(
  inputPath: string,
  outputDir: string,
  options: { startSec: number; endSec: number; lossless: boolean },
  onProgress?: ProgressCallback,
): Promise<{ outputPath: string; fileSize: number; duration: number }> {
  const probe = await probeMediaFile(inputPath);
  const start = Math.max(0, options.startSec);
  const end = Math.min(probe.duration || options.endSec, options.endSec);
  if (end <= start + 0.1) {
    throw new Error('结束时间必须大于开始时间。');
  }

  const clipDur = end - start;
  const base = sanitizeFilename(path.basename(inputPath, path.extname(inputPath)));
  const ext = options.lossless ? path.extname(inputPath) || '.mp4' : '.mp4';
  const outPath = ensureUniqueFilePath(
    outputDir,
    `${base}_clip_${Math.floor(start)}s-${Math.floor(end)}s`,
    ext,
  );

  onProgress?.(10, options.lossless ? '正在无损裁剪…' : '正在帧精确截取…');

  const args = options.lossless
    ? ['-ss', start.toFixed(3), '-i', inputPath, '-t', clipDur.toFixed(3), '-c', 'copy', '-avoid_negative_ts', 'make_zero', outPath]
    : [
        '-ss',
        start.toFixed(3),
        '-i',
        inputPath,
        '-t',
        clipDur.toFixed(3),
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-crf',
        '18',
        '-preset',
        'fast',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        outPath,
      ];

  await runFfmpegWithProgress(args, clipDur, onProgress, options.lossless ? '正在无损裁剪…' : '正在截取片段…');
  onProgress?.(100, '裁剪完成');
  return { outputPath: outPath, fileSize: fs.statSync(outPath).size, duration: clipDur };
}

export async function compressVideoFile(
  inputPath: string,
  outputDir: string,
  options: { level: 'light' | 'balanced' | 'compact'; maxHeight?: number },
  onProgress?: ProgressCallback,
): Promise<{ outputPath: string; originalSize: number; compressedSize: number; savedPercent: number }> {
  const probe = await probeMediaFile(inputPath);
  const crfMap = { light: '20', balanced: '24', compact: '28' };
  const crf = crfMap[options.level] || '24';
  const base = sanitizeFilename(path.basename(inputPath, path.extname(inputPath)));
  const outPath = ensureUniqueFilePath(outputDir, `${base}_compressed`, '.mp4');

  const args = ['-i', inputPath];
  if (options.maxHeight && probe.height > options.maxHeight) {
    args.push('-vf', `scale=-2:${options.maxHeight}`);
  }
  args.push(
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-crf',
    crf,
    '-preset',
    'medium',
    '-c:a',
    'aac',
    '-b:a',
    options.level === 'compact' ? '128k' : '160k',
    '-movflags',
    '+faststart',
    outPath,
  );

  onProgress?.(5, '正在压缩视频…');
  await runFfmpegWithProgress(args, probe.duration, onProgress, '正在编码压缩…');
  onProgress?.(100, '压缩完成');

  const originalSize = fs.statSync(inputPath).size;
  const compressedSize = fs.statSync(outPath).size;
  const savedPercent = originalSize > 0 ? Math.round(((originalSize - compressedSize) / originalSize) * 100) : 0;
  return { outputPath: outPath, originalSize, compressedSize, savedPercent };
}

export async function extractAudioTrack(
  inputPath: string,
  outputDir: string,
  options: { format: 'mp3' | 'wav' | 'flac' | 'm4a'; bitrate?: string },
  onProgress?: ProgressCallback,
): Promise<{ outputPath: string; fileSize: number }> {
  const probe = await probeMediaFile(inputPath);
  if (!probe.acodec) {
    throw new Error('该视频文件不包含音轨，无法提取音频。');
  }

  const base = sanitizeFilename(path.basename(inputPath, path.extname(inputPath)));
  const outPath = ensureUniqueFilePath(outputDir, `${base}_audio`, `.${options.format}`);

  const args = ['-i', inputPath, '-vn'];
  if (options.format === 'mp3') {
    args.push('-c:a', 'libmp3lame', '-b:a', options.bitrate || '256k', outPath);
  } else if (options.format === 'wav') {
    args.push('-c:a', 'pcm_s16le', outPath);
  } else if (options.format === 'flac') {
    args.push('-c:a', 'flac', outPath);
  } else {
    if (/^(aac|mp4a)$/i.test(probe.acodec)) {
      args.push('-c:a', 'copy', outPath);
    } else {
      args.push('-c:a', 'aac', '-b:a', options.bitrate || '192k', outPath);
    }
  }

  onProgress?.(10, `正在提取 ${options.format.toUpperCase()} 音频…`);
  await runFfmpegWithProgress(args, probe.duration, onProgress, '正在提取音频…');
  onProgress?.(100, '音频提取完成');
  return { outputPath: outPath, fileSize: fs.statSync(outPath).size };
}

export async function extractFramesByFps(
  inputPath: string,
  outputDir: string,
  options: { fps: number; imageFormat: 'jpg' | 'png'; maxFrames?: number },
  onProgress?: ProgressCallback,
): Promise<{ outputDir: string; framePaths: string[]; count: number }> {
  const probe = await probeMediaFile(inputPath);
  const fps = Math.max(0.05, Math.min(30, options.fps || 1));
  const base = sanitizeFilename(path.basename(inputPath, path.extname(inputPath)));
  const targetDir = path.join(outputDir, `${base}_frames_${fps}fps_${Date.now().toString().slice(-4)}`);
  fs.mkdirSync(targetDir, { recursive: true });

  const pattern = path.join(targetDir, `frame_%04d.${options.imageFormat}`);
  const args = ['-i', inputPath, '-vf', `fps=${fps}`];
  if (options.maxFrames && options.maxFrames > 0) {
    args.push('-frames:v', String(options.maxFrames));
  }
  if (options.imageFormat === 'jpg') {
    args.push('-q:v', '2');
  }
  args.push(pattern);

  onProgress?.(10, `正在按 ${fps} FPS 抽帧…`);
  await runFfmpegWithProgress(args, probe.duration, onProgress, '正在导出序列帧…');
  onProgress?.(100, '抽帧完成');

  const files = fs
    .readdirSync(targetDir)
    .filter((f) => /\.(jpg|png)$/i.test(f))
    .sort()
    .map((f) => path.join(targetDir, f));

  return { outputDir: targetDir, framePaths: files, count: files.length };
}

export async function extractSmartKeyframes(
  inputPath: string,
  outputDir: string,
  options: { maxFrames: number },
  onProgress?: ProgressCallback,
): Promise<{ outputDir: string; framePaths: string[]; count: number }> {
  const probe = await probeMediaFile(inputPath);
  const maxFrames = Math.max(4, Math.min(60, options.maxFrames || 16));
  const base = sanitizeFilename(path.basename(inputPath, path.extname(inputPath)));
  const targetDir = path.join(outputDir, `${base}_keyframes_${Date.now().toString().slice(-4)}`);
  fs.mkdirSync(targetDir, { recursive: true });

  onProgress?.(15, '正在分析智能关键帧…');
  // Combine I-frame selection + thumbnail representative frame picker
  const totalEstFrames = Math.max(1, Math.round((probe.duration || 10) * (probe.fps || 25)));
  const batchSize = Math.max(10, Math.floor(totalEstFrames / maxFrames));
  const pattern = path.join(targetDir, 'keyframe_%03d.jpg');

  await runFfmpegWithProgress(
    [
      '-i',
      inputPath,
      '-vf',
      `thumbnail=${batchSize},scale='min(1280,iw)':-2`,
      '-fps_mode',
      'vfr',
      '-frames:v',
      String(maxFrames),
      '-q:v',
      '2',
      pattern,
    ],
    probe.duration,
    onProgress,
    '正在提取代表性关键帧…',
  );
  onProgress?.(100, '关键帧提取完成');

  const files = fs
    .readdirSync(targetDir)
    .filter((f) => f.endsWith('.jpg'))
    .sort()
    .map((f) => path.join(targetDir, f));
  return { outputDir: targetDir, framePaths: files, count: files.length };
}

export async function detectScenesAndGenerateStoryboard(
  inputPath: string,
  outputDir: string,
  options: { threshold?: number; maxShots?: number; columns?: number } = {},
  onProgress?: ProgressCallback,
): Promise<StoryboardResult> {
  const ffmpeg = requireFfmpeg();
  const probe = await probeMediaFile(inputPath);
  const threshold = Math.max(0.1, Math.min(0.75, options.threshold ?? 0.3));
  const maxShots = Math.max(4, Math.min(48, options.maxShots ?? 24));
  const columns = Math.max(2, Math.min(6, options.columns ?? 4));

  const base = sanitizeFilename(path.basename(inputPath, path.extname(inputPath)));
  const workDir = path.join(outputDir, `${base}_分镜_${Date.now().toString().slice(-4)}`);
  const shotsDir = path.join(workDir, 'shots');
  fs.mkdirSync(shotsDir, { recursive: true });

  onProgress?.(15, '正在本地识别镜头切换点…');

  const detectRes = await execBinary(
    ffmpeg,
    [
      '-i',
      inputPath,
      '-vf',
      `select='eq(n,0)+gt(scene,${threshold})',showinfo`,
      '-an',
      '-f',
      'null',
      '-',
    ],
    { timeoutMs: 5 * 60 * 1000 },
  );

  const detectedTimes: number[] = [];
  const ptsRegex = /pts_time:\s*([\d.]+)/g;
  let match: RegExpExecArray | null;
  while ((match = ptsRegex.exec(detectRes.stderr)) !== null) {
    const t = Number(match[1]);
    if (Number.isFinite(t)) {
      if (detectedTimes.length === 0 || t - detectedTimes[detectedTimes.length - 1] >= 0.45) {
        detectedTimes.push(t);
      }
    }
  }

  // Fallback for smooth single-shot clips so user always gets a usable storyboard
  const duration = probe.duration || 10;
  let timestamps = detectedTimes;
  if (timestamps.length < 3 && duration > 2) {
    const count = Math.min(maxShots, Math.max(4, Math.min(12, Math.ceil(duration / 3))));
    timestamps = Array.from({ length: count }, (_, i) => Number(((duration * i) / count).toFixed(2)));
  } else if (timestamps.length > maxShots) {
    // Uniformly subsample preserving first & last detected shots
    const step = (timestamps.length - 1) / (maxShots - 1);
    timestamps = Array.from({ length: maxShots }, (_, i) => timestamps[Math.round(i * step)]);
  }

  onProgress?.(45, `已识别 ${timestamps.length} 个镜头，正在提取分镜帧…`);

  const shots: SceneShot[] = [];
  const tiledInputs: string[] = [];
  const fontPath = findSystemFont();

  for (let i = 0; i < timestamps.length; i++) {
    const ts = timestamps[i];
    const nextTs = i < timestamps.length - 1 ? timestamps[i + 1] : duration;
    const labelIdx = String(i + 1).padStart(2, '0');
    const safeTs = formatTimestampMs(ts).replace(/:/g, '-');
    const framePath = path.join(shotsDir, `shot_${labelIdx}_${safeTs}.jpg`);
    const tilePath = path.join(shotsDir, `_tile_${labelIdx}.jpg`);

    await execBinary(
      ffmpeg,
      [
        '-y',
        '-ss',
        ts.toFixed(3),
        '-i',
        inputPath,
        '-frames:v',
        '1',
        '-vf',
        "scale='min(1280,iw)':-2",
        '-q:v',
        '2',
        framePath,
      ],
      { timeoutMs: 20000 },
    );

    if (fs.existsSync(framePath)) {
      // Create uniform 480x270 letterboxed tile with crisp timestamp badge burned in
      const stampText = `#${labelIdx}  ${formatTimestampMs(ts)}`.replace(/:/g, '\\:');
      const vfParts = [
        'scale=480:270:force_original_aspect_ratio=decrease',
        'pad=480:270:(ow-iw)/2:(oh-ih)/2:color=#111318',
      ];
      if (fontPath) {
        const escapedFont = escapeDrawtextFontPath(fontPath);
        vfParts.push(
          `drawtext=fontfile='${escapedFont}':text='${stampText}':fontsize=18:fontcolor=white:box=1:boxcolor=black@0.72:boxborderw=8:x=12:y=h-th-12`,
        );
      }

      const tileRes = await execBinary(
        ffmpeg,
        ['-y', '-i', framePath, '-vf', vfParts.join(','), '-q:v', '2', tilePath],
        { timeoutMs: 15000 },
      );

      tiledInputs.push(tileRes.code === 0 && fs.existsSync(tilePath) ? tilePath : framePath);
      shots.push({
        index: i + 1,
        timestampSec: Number(ts.toFixed(2)),
        endSec: Number(Math.max(ts, nextTs).toFixed(2)),
        durationSec: Number(Math.max(0, nextTs - ts).toFixed(2)),
        framePath,
        score: threshold,
      });
    }

    onProgress?.(45 + Math.round(((i + 1) / timestamps.length) * 40), `正在生成分镜帧 (${i + 1}/${timestamps.length})…`);
  }

  onProgress?.(90, '正在拼合带时间戳的分镜预览图…');
  const storyboardPath = path.join(workDir, 'storyboard.png');

  if (tiledInputs.length > 0) {
    const rows = Math.ceil(tiledInputs.length / columns);
    const concatListPath = path.join(shotsDir, '_tiles.txt');
    const listContent = tiledInputs
      .map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
      .join('\n');
    fs.writeFileSync(concatListPath, listContent, 'utf8');

    const tileFilter = `tile=${columns}x${rows}:padding=8:margin=12:color=#0C0D10`;
    const stitch = await execBinary(
      ffmpeg,
      [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        concatListPath,
        '-vf',
        tileFilter,
        '-frames:v',
        '1',
        storyboardPath,
      ],
      { timeoutMs: 45000 },
    );

    // Clean temp tile artifacts
    fs.rmSync(concatListPath, { force: true });
    for (const tp of tiledInputs) {
      if (path.basename(tp).startsWith('_tile_')) {
        fs.rmSync(tp, { force: true });
      }
    }

    if (stitch.code !== 0 || !fs.existsSync(storyboardPath)) {
      // Fallback: copy first frame so caller always has a valid preview path
      fs.copyFileSync(shots[0].framePath, storyboardPath);
    }
  }

  onProgress?.(100, `分镜拆解完成（共 ${shots.length} 个镜头）`);
  return {
    outputDir: workDir,
    storyboardPath,
    shots,
    totalShots: shots.length,
  };
}

export async function exportAiAnalysisPackage(
  params: {
    filePath: string;
    asset?: MediaAsset | null;
    outputBaseDir: string;
    sceneThreshold?: number;
    includeVideo?: boolean;
    createZip?: boolean;
  },
  onProgress?: ProgressCallback,
): Promise<AiPackageResult> {
  const probe = await probeMediaFile(params.filePath);
  const title = params.asset?.title || path.basename(params.filePath, path.extname(params.filePath));
  const safeName = sanitizeFilename(title, 60);
  const pkgDir = path.join(params.outputBaseDir, `${safeName}_AI分析素材包_${Date.now().toString().slice(-4)}`);
  fs.mkdirSync(pkgDir, { recursive: true });

  onProgress?.(10, '正在提取镜头与时间戳分镜…');
  const sb = await detectScenesAndGenerateStoryboard(
    params.filePath,
    pkgDir,
    { threshold: params.sceneThreshold ?? 0.3, maxShots: 24, columns: 4 },
    (pct, text) => onProgress?.(10 + Math.round(pct * 0.65), text),
  );

  // Move storyboard & shots cleanly to package root
  const finalStoryboard = path.join(pkgDir, 'storyboard.png');
  const finalShotsDir = path.join(pkgDir, 'shots');
  fs.mkdirSync(finalShotsDir, { recursive: true });
  if (fs.existsSync(sb.storyboardPath)) {
    fs.copyFileSync(sb.storyboardPath, finalStoryboard);
  }

  const normalizedShots = sb.shots.map((s) => {
    const dest = path.join(finalShotsDir, path.basename(s.framePath));
    fs.copyFileSync(s.framePath, dest);
    return {
      ...s,
      framePath: `shots/${path.basename(s.framePath)}`,
    };
  });

  // Remove intermediate temp subfolder
  if (sb.outputDir !== pkgDir && fs.existsSync(sb.outputDir)) {
    fs.rmSync(sb.outputDir, { recursive: true, force: true });
  }

  // Copy subtitles if available
  const copiedSubs: string[] = [];
  if (params.asset?.subtitlePaths?.length) {
    const subsDir = path.join(pkgDir, 'subtitles');
    fs.mkdirSync(subsDir, { recursive: true });
    for (const sp of params.asset.subtitlePaths) {
      if (fs.existsSync(sp)) {
        const dest = path.join(subsDir, path.basename(sp));
        fs.copyFileSync(sp, dest);
        copiedSubs.push(`subtitles/${path.basename(sp)}`);
      }
    }
  }

  if (params.includeVideo && fs.existsSync(params.filePath)) {
    onProgress?.(80, '正在打包原始视频文件…');
    fs.copyFileSync(params.filePath, path.join(pkgDir, path.basename(params.filePath)));
  }

  const platformName = params.asset ? PLATFORMS[params.asset.platform]?.name || params.asset.platform : '本地导入';
  const manifest = {
    generator: 'LumiFetch 拾光 Desktop',
    exportedAt: new Date().toISOString(),
    source: {
      title,
      author: params.asset?.author || '',
      platform: platformName,
      sourceUrl: params.asset?.sourceUrl || '',
      tags: params.asset?.tags || [],
      notes: params.asset?.notes || '',
    },
    technical: {
      fileName: probe.fileName,
      resolution: `${probe.width}x${probe.height} (${probe.resolutionLabel})`,
      durationSec: Number(probe.duration.toFixed(2)),
      fps: probe.fps,
      vcodec: probe.vcodec,
      acodec: probe.acodec,
      bitrateKbps: Math.round(probe.bitrate / 1000),
      fileSizeBytes: probe.fileSize,
    },
    storyboard: 'storyboard.png',
    subtitles: copiedSubs,
    shots: normalizedShots,
  };

  const manifestPath = path.join(pkgDir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  const shotRows = normalizedShots
    .map(
      (s) =>
        `| #${String(s.index).padStart(2, '0')} | ${formatTimestampMs(s.timestampSec)} | ${formatTimestampMs(s.endSec)} | ${s.durationSec.toFixed(1)}s | \`${s.framePath}\` |`,
    )
    .join('\n');

  const readmeContent = `# ${title} — AI 视频分析素材包

> 由 **LumiFetch 拾光** 本地自动生成，可直接上传 \`storyboard.png\`、\`shots/\` 关键帧和本说明给任意多模态 AI 进行分镜拆解、运镜分析与脚本学习。

## 视频基础信息

- **标题**：${title}
- **作者**：${params.asset?.author || '未知'}
- **来源平台**：${platformName}
- **原始链接**：${params.asset?.sourceUrl || '本地文件'}
- **分辨率 / 帧率**：${probe.width}×${probe.height} (${probe.resolutionLabel}) · ${probe.fps || '—'} FPS
- **时长 / 体积**：${formatDuration(probe.duration)} · ${formatBytes(probe.fileSize)}
- **编码格式**：视频 \`${probe.vcodec || '—'}\` / 音频 \`${probe.acodec || '—'}\`
${params.asset?.notes ? `- **个人备注**：${params.asset.notes}\n` : ''}
## 分镜时间轴（共 ${normalizedShots.length} 个镜头）

| 镜头 | 起始时间 | 结束时间 | 时长 | 关键帧文件 |
| :--- | :--- | :--- | :--- | :--- |
${shotRows}

## 推荐 AI 分析提示词

\`\`\`text
请结合附带的 storyboard.png 分镜预览图与上方镜头时间轴，从以下维度分析该视频：
1. 叙事结构与黄金 3 秒钩子设计
2. 景别切换节奏（平均镜头时长与情绪推进）
3. 构图、色彩风格与灯光特点
4. 剪辑转场与可复用的创作技巧
\`\`\`
`;

  const readmePath = path.join(pkgDir, 'README_AI_BRIEF.md');
  fs.writeFileSync(readmePath, readmeContent, 'utf8');

  let zipPath: string | null = null;
  if (params.createZip) {
    onProgress?.(90, '正在压缩为 ZIP 素材包…');
    const zip = new JSZip();
    const addDirToZip = (dir: string, relBase = '') => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          addDirToZip(full, rel);
        } else {
          zip.file(rel, fs.readFileSync(full));
        }
      }
    };
    addDirToZip(pkgDir);
    zipPath = `${pkgDir}.zip`;
    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    fs.writeFileSync(zipPath, buf);
  }

  onProgress?.(100, 'AI 分析素材包生成完成');
  return {
    folderPath: pkgDir,
    zipPath,
    storyboardPath: fs.existsSync(finalStoryboard) ? finalStoryboard : null,
    shotCount: normalizedShots.length,
    readmePath,
    manifestPath,
  };
}
