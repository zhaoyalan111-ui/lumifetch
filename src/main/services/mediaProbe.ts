import fs from 'node:fs';
import path from 'node:path';
import { resolutionToTier } from '@shared/platforms';
import type { ComponentStatus, EngineHealth, MediaProbeResult, MediaProbeStream } from '@shared/types';
import {
  getDefaultDownloadDir,
  getUserBinDir,
  getUserDataDir,
  resolveBinary,
} from '../utils/paths';
import { execBinary } from '../utils/process';
import { getSystemProxyUrl, smartFetch } from '../utils/proxy';
import { logger } from './logger';

function parseFps(rate?: string): number {
  if (!rate || rate === '0/0') return 0;
  const [num, den] = rate.split('/').map(Number);
  if (!num || !den) return Number(rate) || 0;
  return Math.round((num / den) * 100) / 100;
}

export async function probeMediaFile(filePath: string): Promise<MediaProbeResult> {
  const ffprobe = resolveBinary('ffprobe');
  if (!ffprobe.available) {
    throw new Error('未检测到 ffprobe 组件，请在「设置 → 引擎与维护」中检查依赖。');
  }

  const res = await execBinary(
    ffprobe.path,
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { timeoutMs: 25000 },
  );

  if (res.code !== 0 || !res.stdout.trim()) {
    throw new Error(`无法读取媒体参数：${res.stderr.trim() || '文件可能损坏或格式不受支持'}`);
  }

  const parsed = JSON.parse(res.stdout) as {
    format?: {
      format_name?: string;
      format_long_name?: string;
      duration?: string;
      size?: string;
      bit_rate?: string;
      tags?: Record<string, string>;
    };
    streams?: Array<Record<string, unknown>>;
  };

  const rawStreams = parsed.streams || [];
  const streams: MediaProbeStream[] = rawStreams.map((s, idx) => ({
    index: Number(s.index ?? idx),
    codecType: String(s.codec_type || 'unknown'),
    codecName: String(s.codec_name || ''),
    codecLongName: String(s.codec_long_name || ''),
    profile: s.profile ? String(s.profile) : undefined,
    width: s.width ? Number(s.width) : undefined,
    height: s.height ? Number(s.height) : undefined,
    pixFmt: s.pix_fmt ? String(s.pix_fmt) : undefined,
    colorSpace: s.color_space ? String(s.color_space) : undefined,
    fps: parseFps(String(s.avg_frame_rate || s.r_frame_rate || '')),
    bitrate: s.bit_rate ? Number(s.bit_rate) : undefined,
    sampleRate: s.sample_rate ? Number(s.sample_rate) : undefined,
    channels: s.channels ? Number(s.channels) : undefined,
    channelLayout: s.channel_layout ? String(s.channel_layout) : undefined,
  }));

  const videoStream = streams.find((s) => s.codecType === 'video');
  const audioStream = streams.find((s) => s.codecType === 'audio');
  const width = videoStream?.width || 0;
  const height = videoStream?.height || 0;
  const statSize = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;

  const isGif = videoStream?.codecName === 'gif' || path.extname(filePath).toLowerCase() === '.gif';

  return {
    filePath,
    fileName: path.basename(filePath),
    formatName: parsed.format?.format_name || path.extname(filePath).slice(1),
    formatLongName: parsed.format?.format_long_name || '',
    duration: Number(parsed.format?.duration || 0),
    fileSize: Number(parsed.format?.size || statSize),
    bitrate: Number(parsed.format?.bit_rate || 0),
    width,
    height,
    resolutionLabel: isGif ? 'GIF' : width || height ? resolutionToTier(height, width) : '音频',
    fps: videoStream?.fps || 0,
    vcodec: videoStream?.codecName || (isGif ? 'gif' : ''),
    acodec: audioStream?.codecName || '',
    streams,
    tags: parsed.format?.tags || {},
  };
}

export async function generateVideoThumbnail(
  videoPath: string,
  outputJpgPath: string,
  durationSec = 0,
): Promise<string> {
  const ffmpeg = resolveBinary('ffmpeg');
  if (!ffmpeg.available) return '';
  fs.mkdirSync(path.dirname(outputJpgPath), { recursive: true });

  const seekSec = durationSec > 6 ? Math.min(durationSec * 0.18, 12) : Math.max(0, durationSec * 0.25);

  const runThumb = async (seek: number) =>
    execBinary(
      ffmpeg.path,
      [
        '-y',
        '-ss',
        seek.toFixed(2),
        '-i',
        videoPath,
        '-frames:v',
        '1',
        '-vf',
        "scale='min(640,iw)':-2:force_original_aspect_ratio=decrease",
        '-q:v',
        '3',
        outputJpgPath,
      ],
      { timeoutMs: 20000 },
    );

  let res = await runThumb(seekSec);
  if ((res.code !== 0 || !fs.existsSync(outputJpgPath)) && seekSec > 0) {
    res = await runThumb(0);
  }
  return fs.existsSync(outputJpgPath) ? outputJpgPath : '';
}

async function inspectComponent(name: 'yt-dlp' | 'ffmpeg' | 'ffprobe'): Promise<ComponentStatus> {
  const resolved = resolveBinary(name);
  if (!resolved.available) {
    return { name, available: false, version: '未安装', path: '', source: 'missing' };
  }
  try {
    const flag = name === 'yt-dlp' ? '--version' : '-version';
    const res = await execBinary(resolved.path, [flag], { timeoutMs: 8000 });
    const firstLine = (res.stdout || res.stderr).split(/\r?\n/)[0]?.trim() || '未知版本';
    const shortVer =
      name === 'yt-dlp'
        ? firstLine
        : firstLine.replace(/^(ffmpeg|ffprobe)\s+version\s+/i, '').split(' ')[0] || firstLine;
    return {
      name,
      available: res.code === 0,
      version: shortVer,
      path: resolved.path,
      source: resolved.source,
    };
  } catch {
    return {
      name,
      available: false,
      version: '执行异常',
      path: resolved.path,
      source: resolved.source,
    };
  }
}

export async function getEngineHealth(): Promise<EngineHealth> {
  const [ytdlp, ffmpeg, ffprobe] = await Promise.all([
    inspectComponent('yt-dlp'),
    inspectComponent('ffmpeg'),
    inspectComponent('ffprobe'),
  ]);
  return {
    ytdlp,
    ffmpeg,
    ffprobe,
    defaultDownloadDir: getDefaultDownloadDir(),
    userDataDir: getUserDataDir(),
    detectedSystemProxy: getSystemProxyUrl(),
  };
}

export async function checkYtDlpLatestVersion(proxyUrl?: string): Promise<{
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
}> {
  const current = await inspectComponent('yt-dlp');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await smartFetch('https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest', {
      signal: controller.signal,
      headers: {
        'User-Agent': 'LumiFetch-Desktop/1.0',
        Accept: 'application/vnd.github+json',
      },
    });
    if (!res.ok) {
      throw new Error(`检查更新失败（GitHub HTTP ${res.status}）${proxyUrl ? '' : '，如网络受限可在设置中配置代理'}`);
    }
    const data = (await res.json()) as { tag_name?: string; html_url?: string };
    const latest = (data.tag_name || '').trim();
    const hasUpdate = Boolean(latest && current.version && latest !== current.version);
    return {
      currentVersion: current.version,
      latestVersion: latest || current.version,
      hasUpdate,
      releaseUrl: data.html_url || 'https://github.com/yt-dlp/yt-dlp/releases/latest',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function updateYtDlpOfficial(): Promise<{ version: string; path: string }> {
  const url = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';
  const targetDir = getUserBinDir();
  const targetPath = path.join(targetDir, 'yt-dlp.exe');
  const tmpPath = `${targetPath}.updating`;

  logger.info('engine', `Updating yt-dlp from official release: ${url}`);
  const res = await smartFetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'LumiFetch-Desktop/1.0' },
  });
  if (!res.ok || !res.body) {
    throw new Error(`官方下载失败（HTTP ${res.status}）`);
  }

  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 5_000_000) {
    throw new Error('下载的 yt-dlp 文件大小异常，已中止更新以保证安全。');
  }
  fs.writeFileSync(tmpPath, buf);

  // Verify binary actually executes and returns version before replacing
  const check = await execBinary(tmpPath, ['--version'], { timeoutMs: 12000 });
  if (check.code !== 0 || !check.stdout.trim()) {
    fs.rmSync(tmpPath, { force: true });
    throw new Error('新版本 yt-dlp 校验未通过，已保留原版本。');
  }

  fs.renameSync(tmpPath, targetPath);
  const newVersion = check.stdout.trim();
  logger.info('engine', `Updated yt-dlp successfully -> ${newVersion}`);
  return { version: newVersion, path: targetPath };
}
