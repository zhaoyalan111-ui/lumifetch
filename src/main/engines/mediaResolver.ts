import path from 'node:path';
import { detectPlatformFromUrl, PLATFORMS, resolutionToTier } from '@shared/platforms';
import type {
  ParsedMediaInfo,
  PlatformId,
  SubtitleTrack,
  VideoFormatOption,
} from '@shared/types';
import { resolveBinary } from '../utils/paths';
import { execBinary } from '../utils/process';
import { resolveEffectiveProxyUrl, smartFetch } from '../utils/proxy';
import { logger } from '../services/logger';
import { extractCanonicalAndId, extractLinksFromText, resolveShortUrl } from './urlParser';

export interface ResolveOptions {
  proxyUrl?: string;
  cookieFile?: string | null;
}

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';
const MOBILE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';

export function translateEngineError(raw: string, platform: PlatformId): string {
  const lower = raw.toLowerCase();
  const pName = PLATFORMS[platform]?.name || '目标平台';

  if (lower.includes('drm') || lower.includes('widevine') || lower.includes('encrypted')) {
    return `${pName} 该视频受 DRM 或加密版权保护，拾光遵守内容授权规范，不支持绕过加密保护。`;
  }
  if (lower.includes('sign in') || lower.includes('login') || lower.includes('cookies') || lower.includes('fresh cookies')) {
    return `${pName} 需要登录后才能访问该内容。请在「设置 → 平台账号授权」中完成本地登录授权后重试。`;
  }
  if (lower.includes('403') || lower.includes('forbidden')) {
    return `${pName} 拒绝了访问请求（HTTP 403），可能因链接已过期、地区限制或需要登录授权。`;
  }
  if (lower.includes('404') || lower.includes('not found') || lower.includes('unavailable') || lower.includes('deleted')) {
    return `视频不存在、已被作者删除或设为私密可见（${pName}）。`;
  }
  if (lower.includes('412') || lower.includes('precondition') || lower.includes('captcha') || lower.includes('verify')) {
    return `${pName} 触发了安全频率校验。请稍后再试，或在「设置 → 平台账号授权」中本地登录后重试。`;
  }
  if (lower.includes('timed out') || lower.includes('timeout') || lower.includes('enotfound') || lower.includes('econnreset') || lower.includes('unable to download webpage')) {
    return `无法连接到 ${pName} 服务器（网络超时或连接受限）。请检查网络连接，访问海外平台时可在设置中配置本地代理。`;
  }
  if (lower.includes('unsupported url')) {
    return '暂未识别该链接中的可下载视频地址，请确认链接指向具体的视频播放页或 MP4 直链。';
  }
  return `解析 ${pName} 视频失败：${raw.split(/\r?\n/).find((l) => l.includes('ERROR')) || raw.slice(0, 180)}`;
}

function normalizeCodecName(codec?: string | null): string {
  if (!codec || codec === 'none') return '';
  const c = codec.toLowerCase();
  if (c.startsWith('avc') || c.includes('h264')) return 'H.264';
  if (c.startsWith('hev') || c.startsWith('hvc') || c.includes('h265')) return 'HEVC';
  if (c.startsWith('av01') || c === 'av1') return 'AV1';
  if (c.startsWith('vp09') || c === 'vp9') return 'VP9';
  if (c.startsWith('mp4a') || c === 'aac') return 'AAC';
  if (c.includes('opus')) return 'Opus';
  return codec.toUpperCase();
}

function isH264Codec(codec?: string | null): boolean {
  if (!codec) return false;
  const c = codec.toLowerCase();
  return c.startsWith('avc') || c.includes('h264');
}

function buildPlatformHeaders(platform: PlatformId): Record<string, string> {
  if (platform === 'bilibili') {
    return { Referer: 'https://www.bilibili.com/', 'User-Agent': DESKTOP_UA };
  }
  if (platform === 'douyin') {
    return { Referer: 'https://www.douyin.com/', 'User-Agent': DESKTOP_UA };
  }
  if (platform === 'xiaohongshu') {
    return { Referer: 'https://www.xiaohongshu.com/', 'User-Agent': DESKTOP_UA };
  }
  if (platform === 'weibo') {
    return { Referer: 'https://weibo.com/', 'User-Agent': DESKTOP_UA };
  }
  return { 'User-Agent': DESKTOP_UA };
}

interface RawYtDlpFormat {
  format_id?: string;
  url?: string | null;
  ext?: string;
  video_ext?: string | null;
  audio_ext?: string | null;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  vcodec?: string | null;
  acodec?: string | null;
  tbr?: number | null;
  vbr?: number | null;
  abr?: number | null;
  filesize?: number | null;
  filesize_approx?: number | null;
  format_note?: string | null;
  protocol?: string | null;
}

function buildFormatsFromYtDlp(
  rawFormats: RawYtDlpFormat[],
  duration: number,
  fallbackDims?: { width: number; height: number },
  isGifSource = false,
): VideoFormatOption[] {
  // Find best audio size estimate for DASH pairs
  const audioStreams = rawFormats.filter(
    (f) => (!f.vcodec || f.vcodec === 'none') && f.acodec && f.acodec !== 'none',
  );
  const bestAudio = audioStreams.sort((a, b) => (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0))[0];
  const bestAudioSize =
    bestAudio?.filesize ||
    bestAudio?.filesize_approx ||
    (bestAudio?.abr && duration ? Math.round((bestAudio.abr * 1000 * duration) / 8) : 0);

  const videoCandidates = rawFormats.filter(
    (f) => f.vcodec && f.vcodec !== 'none' && ((f.height || 0) > 0 || (f.width || 0) > 0),
  );

  // Group by resolution height + high fps bucket so user sees clean distinct choices (8K/4K/2K/1080P60/1080P/720P...)
  const groups = new Map<string, RawYtDlpFormat[]>();
  for (const f of videoCandidates) {
    const h = f.height || 0;
    const w = f.width || 0;
    const tier = resolutionToTier(h, w);
    const fpsBucket = f.fps && f.fps >= 48 ? `${Math.round(f.fps)}fps` : '';
    const key = `${tier}_${fpsBucket}`;
    const arr = groups.get(key) || [];
    arr.push(f);
    groups.set(key, arr);
  }

  const options: VideoFormatOption[] = [];

  for (const [, list] of groups) {
    // Pick best overall stream (original quality) and best H.264 stream (for edit-compatible mode)
    const sorted = [...list].sort((a, b) => {
      const resDiff = Math.max(b.height || 0, b.width || 0) - Math.max(a.height || 0, a.width || 0);
      if (resDiff !== 0) return resDiff;
      return (b.tbr || b.vbr || 0) - (a.tbr || a.vbr || 0);
    });
    const best = sorted[0];
    const h264Best = sorted.find((f) => isH264Codec(f.vcodec));

    const h = best.height || 0;
    const w = best.width || 0;
    const tier = resolutionToTier(h, w);
    const fps = best.fps ? Math.round(best.fps) : null;
    const hasAudio = Boolean(best.acodec && best.acodec !== 'none');
    const vcodec = normalizeCodecName(best.vcodec);
    const acodec = hasAudio ? normalizeCodecName(best.acodec) : normalizeCodecName(bestAudio?.acodec) || 'AAC';

    const videoSize =
      best.filesize ||
      best.filesize_approx ||
      ((best.tbr || best.vbr) && duration ? Math.round(((best.tbr || best.vbr || 0) * 1000 * duration) / 8) : null);
    const totalApprox = videoSize ? videoSize + (hasAudio ? 0 : bestAudioSize) : null;

    const bestId = best.format_id || 'best';
    const formatSelector = hasAudio ? bestId : `${bestId}+bestaudio/best`;

    let compatibleSelector = formatSelector;
    if (h264Best?.format_id) {
      const h264HasAudio = Boolean(h264Best.acodec && h264Best.acodec !== 'none');
      compatibleSelector = h264HasAudio
        ? h264Best.format_id
        : `${h264Best.format_id}+bestaudio[ext=m4a]/bestaudio/${h264Best.format_id}+bestaudio/best`;
    }

    const fpsTag = fps && fps >= 48 ? ` ${fps}fps` : '';
    const label = `${tier}${fpsTag}`;

    options.push({
      id: bestId,
      label,
      tier,
      height: h,
      width: w,
      fps,
      vcodec: vcodec || 'H.264',
      acodec: acodec || 'AAC',
      ext: 'mp4',
      filesizeApprox: totalApprox,
      formatSelector,
      compatibleSelector,
      isH264: Boolean(h264Best),
      bitrateKbps: best.tbr ? Math.round(best.tbr) : null,
      note: best.format_note || undefined,
    });
  }

  options.sort((a, b) => {
    const dimDiff = Math.max(b.height, b.width) - Math.max(a.height, a.width);
    if (dimDiff !== 0) return dimDiff;
    const fpsDiff = (b.fps || 0) - (a.fps || 0);
    if (fpsDiff !== 0) return fpsDiff;
    return (b.bitrateKbps || 0) - (a.bitrateKbps || 0);
  });

  if (options.length === 0) {
    const gifOrSingle = rawFormats.find(
      (f) => f.format_id && (f.url?.includes('/tweet_video/') || (f.ext && /^(mp4|webm|gif)$/i.test(f.ext) && f.video_ext !== 'none')),
    );
    const fw = gifOrSingle?.width || fallbackDims?.width || 0;
    const fh = gifOrSingle?.height || fallbackDims?.height || 0;
    if (isGifSource || gifOrSingle?.url?.includes('/tweet_video/')) {
      const sel = gifOrSingle?.format_id || 'best';
      options.push({
        id: sel,
        label: fw && fh ? `原画 GIF (${fw}×${fh})` : '原画 GIF 动图',
        tier: 'GIF',
        height: fh,
        width: fw,
        fps: gifOrSingle?.fps ? Math.round(gifOrSingle.fps) : null,
        vcodec: 'GIF / MP4',
        acodec: '无音频',
        ext: 'gif',
        filesizeApprox: gifOrSingle?.filesize || gifOrSingle?.filesize_approx || null,
        formatSelector: sel,
        compatibleSelector: sel,
        isH264: true,
        bitrateKbps: gifOrSingle?.tbr ? Math.round(gifOrSingle.tbr) : null,
        note: '检测到动图源，默认保存为 .gif',
      });
    } else {
      options.push({
        id: gifOrSingle?.format_id || 'best',
        label: fw && fh ? resolutionToTier(fh, fw) : '最高可用画质',
        tier: fw && fh ? resolutionToTier(fh, fw) : '原画',
        height: fh,
        width: fw,
        fps: null,
        vcodec: '自动',
        acodec: 'AAC',
        ext: 'mp4',
        filesizeApprox: gifOrSingle?.filesize || gifOrSingle?.filesize_approx || null,
        formatSelector: gifOrSingle?.format_id || 'bestvideo+bestaudio/best',
        compatibleSelector: gifOrSingle?.format_id || 'bestvideo[vcodec^=avc]+bestaudio[ext=m4a]/best[ext=mp4]/best',
        isH264: false,
        bitrateKbps: null,
      });
    }
  }

  return options;
}

async function resolveDirectMedia(
  originalInput: string,
  resolvedUrl: string,
  canonicalUrl: string,
  options: ResolveOptions = {},
): Promise<ParsedMediaInfo> {
  const ffprobe = resolveBinary('ffprobe');
  const isDirectGif = /\.gif(\?.*)?$/i.test(resolvedUrl);
  const effectiveProxy = resolveEffectiveProxyUrl(options.proxyUrl);
  let title = decodeURIComponent(path.basename(new URL(resolvedUrl).pathname) || (isDirectGif ? '直链 GIF 动图' : '直链视频')).replace(
    /\.[^.]+$/,
    '',
  );
  if (!title || title.length < 2) title = isDirectGif ? '直链 GIF 动图' : '直链视频素材';

  let width = 0;
  let height = 0;
  let duration = 0;
  let fps: number | null = null;
  let vcodec = isDirectGif ? 'GIF' : 'H.264';
  let acodec = isDirectGif ? '无音频' : 'AAC';
  let fileSize: number | null = null;
  let bitrateKbps: number | null = null;

  // Quick HEAD for content-length
  try {
    const head = await smartFetch(resolvedUrl, {
      method: 'HEAD',
      headers: { 'User-Agent': DESKTOP_UA },
    });
    const cl = head.headers.get('content-length');
    if (cl && Number(cl) > 0) fileSize = Number(cl);
  } catch {
    // Proceed to ffprobe
  }

  if (ffprobe.available) {
    try {
      const probeEnv = effectiveProxy
        ? { ...process.env, http_proxy: effectiveProxy, https_proxy: effectiveProxy }
        : undefined;
      const probe = await execBinary(
        ffprobe.path,
        [
          '-v',
          'quiet',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          '-user_agent',
          DESKTOP_UA,
          resolvedUrl,
        ],
        { timeoutMs: 20000, env: probeEnv },
      );
      if (probe.code === 0 && probe.stdout.trim()) {
        const data = JSON.parse(probe.stdout) as {
          format?: { duration?: string; size?: string; bit_rate?: string; tags?: Record<string, string> };
          streams?: Array<Record<string, unknown>>;
        };
        if (data.format?.tags?.title) title = data.format.tags.title;
        duration = Number(data.format?.duration || 0);
        if (!fileSize && data.format?.size) fileSize = Number(data.format.size);
        if (data.format?.bit_rate) bitrateKbps = Math.round(Number(data.format.bit_rate) / 1000);
        const vs = (data.streams || []).find((s) => s.codec_type === 'video');
        const as = (data.streams || []).find((s) => s.codec_type === 'audio');
        if (vs) {
          width = Number(vs.width || 0);
          height = Number(vs.height || 0);
          vcodec = normalizeCodecName(String(vs.codec_name || '')) || 'H.264';
          const rate = String(vs.avg_frame_rate || vs.r_frame_rate || '');
          const [n, d] = rate.split('/').map(Number);
          if (n && d) fps = Math.round(n / d);
        }
        if (as) {
          acodec = normalizeCodecName(String(as.codec_name || '')) || 'AAC';
        }
      }
    } catch {
      // Fall back to basic direct link metadata
    }
  }

  const tier = isDirectGif ? 'GIF' : width || height ? resolutionToTier(height, width) : '原画';
  const format: VideoFormatOption = {
    id: 'direct',
    label: isDirectGif
      ? width && height
        ? `原始 GIF (${width}×${height})`
        : '原始 GIF 动图'
      : `${tier}${fps && fps >= 48 ? ` ${fps}fps` : ''}`,
    tier,
    height,
    width,
    fps,
    vcodec,
    acodec,
    ext: isDirectGif ? 'gif' : 'mp4',
    filesizeApprox: fileSize,
    formatSelector: 'direct',
    compatibleSelector: 'direct',
    isH264: vcodec === 'H.264',
    bitrateKbps,
    note: isDirectGif ? '原始 GIF 直链（无损直存）' : '直链原始流',
  };

  return {
    originalInput,
    url: resolvedUrl,
    canonicalUrl,
    platform: 'direct',
    videoId: '',
    title,
    author: new URL(resolvedUrl).hostname,
    duration,
    thumbnailUrl: isDirectGif ? resolvedUrl : undefined,
    formats: [format],
    defaultFormatId: 'direct',
    subtitles: [],
    engineUsed: 'direct',
    isGifSource: isDirectGif,
    directVideoUrl: resolvedUrl,
    headers: { 'User-Agent': DESKTOP_UA },
  };
}

/**
 * Local Douyin mobile share page parser (no third-party APIs).
 * Extracts metadata and official play_addr streams directly from iesdouyin.com share HTML.
 */
async function resolveDouyinDirectShare(
  originalInput: string,
  resolvedUrl: string,
  canonicalUrl: string,
  videoId: string,
): Promise<ParsedMediaInfo | null> {
  if (!videoId) return null;
  const shareUrl = `https://www.iesdouyin.com/share/video/${videoId}/`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(shareUrl, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': MOBILE_SAFARI_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
    });
    if (!res.ok) return null;
    const html = await res.text();
    const routerMatch = html.match(/window\._ROUTER_DATA\s*=\s*(\{[\s\S]*?\})\s*<\/script>/);
    if (!routerMatch) return null;

    const routerData = JSON.parse(routerMatch[1]) as {
      loaderData?: Record<string, { videoInfoRes?: { item_list?: Array<Record<string, unknown>> } }>;
    };

    const loaderValues = Object.values(routerData.loaderData || {});
    const item = loaderValues.find((v) => v?.videoInfoRes?.item_list?.length)?.videoInfoRes?.item_list?.[0];
    if (!item) return null;

    const desc = String(item.desc || `抖音视频_${videoId}`).trim();
    const authorObj = (item.author || {}) as Record<string, unknown>;
    const author = String(authorObj.nickname || '抖音创作者');
    const videoObj = (item.video || {}) as Record<string, unknown>;
    const durationMs = Number(videoObj.duration || 0);
    const duration = durationMs > 1000 ? Math.round(durationMs / 1000) : durationMs;
    const coverObj = (videoObj.cover || videoObj.origin_cover || {}) as { url_list?: string[] };
    const thumbnailUrl = coverObj.url_list?.[0] || '';

    const playAddr = (videoObj.play_addr || {}) as {
      url_list?: string[];
      width?: number;
      height?: number;
      data_size?: number;
    };
    const rawPlayUrl = playAddr.url_list?.[0] || '';
    if (!rawPlayUrl) return null;

    const cleanPlayUrl = rawPlayUrl.replace('/playwm/', '/play/');
    const width = Number(videoObj.width || playAddr.width || 0);
    const height = Number(videoObj.height || playAddr.height || 0);
    const size = Number(playAddr.data_size || 0) || null;
    const tier = resolutionToTier(height, width);

    const formats: VideoFormatOption[] = [];
    const bitRates = (videoObj.bit_rate || []) as Array<{
      gear_name?: string;
      bit_rate?: number;
      FPS?: number;
      is_h265?: number;
      play_addr?: { url_list?: string[]; width?: number; height?: number; data_size?: number };
    }>;

    if (bitRates.length > 0) {
      const seenTiers = new Set<string>();
      const sorted = [...bitRates].sort((a, b) => (b.bit_rate || 0) - (a.bit_rate || 0));
      for (let i = 0; i < sorted.length; i++) {
        const br = sorted[i];
        const bUrl = br.play_addr?.url_list?.[0]?.replace('/playwm/', '/play/');
        if (!bUrl) continue;
        const bw = br.play_addr?.width || width;
        const bh = br.play_addr?.height || height;
        const bTier = resolutionToTier(bh, bw);
        const key = `${bTier}_${br.is_h265 ? 'hevc' : 'h264'}`;
        if (seenTiers.has(key)) continue;
        seenTiers.add(key);
        formats.push({
          id: bUrl,
          label: `${bTier}${br.FPS && br.FPS >= 48 ? ` ${br.FPS}fps` : ''}`,
          tier: bTier,
          height: bh,
          width: bw,
          fps: br.FPS || null,
          vcodec: br.is_h265 ? 'HEVC' : 'H.264',
          acodec: 'AAC',
          ext: 'mp4',
          filesizeApprox: br.play_addr?.data_size || null,
          formatSelector: bUrl,
          compatibleSelector: bUrl,
          isH264: !br.is_h265,
          bitrateKbps: br.bit_rate ? Math.round(br.bit_rate / 1000) : null,
          note: br.gear_name || undefined,
        });
      }
    }

    if (formats.length === 0) {
      formats.push({
        id: cleanPlayUrl,
        label: tier,
        tier,
        height,
        width,
        fps: null,
        vcodec: 'H.264',
        acodec: 'AAC',
        ext: 'mp4',
        filesizeApprox: size,
        formatSelector: cleanPlayUrl,
        compatibleSelector: cleanPlayUrl,
        isH264: true,
        bitrateKbps: null,
      });
    }

    return {
      originalInput,
      url: resolvedUrl,
      canonicalUrl,
      platform: 'douyin',
      videoId,
      title: desc,
      author,
      duration,
      thumbnailUrl,
      formats,
      defaultFormatId: formats[0].id,
      subtitles: [],
      engineUsed: 'douyin',
      directVideoUrl: formats[0].formatSelector,
      headers: {
        'User-Agent': MOBILE_SAFARI_UA,
        Referer: 'https://www.iesdouyin.com/',
      },
    };
  } catch (err) {
    logger.warn('douyin', `Direct share resolver fallback triggered: ${String(err)}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveViaYtDlp(
  originalInput: string,
  targetUrl: string,
  canonicalUrl: string,
  platform: PlatformId,
  videoId: string,
  options: ResolveOptions,
): Promise<ParsedMediaInfo> {
  const ytdlp = resolveBinary('yt-dlp');
  if (!ytdlp.available) {
    throw new Error('未找到 yt-dlp 下载引擎，请在「设置 → 引擎与维护」中检测或更新组件。');
  }

  const args = [
    '--dump-single-json',
    '--no-playlist',
    '--no-warnings',
    '--ignore-config',
    '--socket-timeout',
    '20',
  ];

  const headers = buildPlatformHeaders(platform);
  for (const [k, v] of Object.entries(headers)) {
    args.push('--add-header', `${k}:${v}`);
  }
  const effectiveProxy = resolveEffectiveProxyUrl(options.proxyUrl);
  if (effectiveProxy) {
    args.push('--proxy', effectiveProxy);
  }
  if (options.cookieFile) {
    args.push('--cookies', options.cookieFile);
  }
  const effectiveTargetUrl = platform === 'x' && canonicalUrl ? canonicalUrl : targetUrl;
  args.push(effectiveTargetUrl);

  logger.info('resolver', `yt-dlp parsing [${platform}] ${canonicalUrl}${effectiveProxy ? ` via proxy` : ''}`);
  const res = await execBinary(ytdlp.path, args, { timeoutMs: 45000 });
  if (res.code !== 0 || !res.stdout.trim()) {
    throw new Error(translateEngineError(res.stderr || res.stdout || '解析失败', platform));
  }

  const data = JSON.parse(res.stdout) as {
    id?: string;
    title?: string;
    uploader?: string;
    channel?: string;
    uploader_url?: string;
    description?: string;
    duration?: number;
    thumbnail?: string;
    thumbnails?: Array<{ id?: string; width?: number | null; height?: number | null; url?: string }>;
    upload_date?: string;
    webpage_url?: string;
    formats?: RawYtDlpFormat[];
    subtitles?: Record<string, Array<{ ext?: string; name?: string }>>;
    automatic_captions?: Record<string, Array<{ ext?: string; name?: string }>>;
  };

  const duration = Number(data.duration || 0);
  const rawFormats = data.formats || [];
  const isGifSource =
    rawFormats.some((f) => typeof f.url === 'string' && f.url.includes('/tweet_video/')) ||
    (data.thumbnails || []).some((t) => typeof t.url === 'string' && t.url.includes('/tweet_video_thumb/')) ||
    /\.gif(\?.*)?$/i.test(data.webpage_url || effectiveTargetUrl);

  const bestThumb = [...(data.thumbnails || [])]
    .filter((t) => (t.width || 0) > 0 && (t.height || 0) > 0)
    .sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))[0];
  const fallbackDims = bestThumb
    ? { width: bestThumb.width || 0, height: bestThumb.height || 0 }
    : undefined;

  const formats = buildFormatsFromYtDlp(rawFormats, duration, fallbackDims, isGifSource);

  const subtitles: SubtitleTrack[] = [];
  for (const [lang, entries] of Object.entries(data.subtitles || {})) {
    if (lang === 'live_chat') continue;
    subtitles.push({
      lang,
      name: entries[0]?.name || lang,
      ext: entries[0]?.ext || 'srt',
      isAuto: false,
    });
  }
  if (subtitles.length === 0) {
    for (const [lang, entries] of Object.entries(data.automatic_captions || {}).slice(0, 6)) {
      if (!/^(zh|en|ja)/i.test(lang)) continue;
      subtitles.push({
        lang,
        name: `${entries[0]?.name || lang} (自动)`,
        ext: entries[0]?.ext || 'vtt',
        isAuto: true,
      });
    }
  }

  let requiresAuthHint: string | undefined;
  if (platform === 'bilibili' && !options.cookieFile && (formats[0]?.height || 0) <= 480) {
    requiresAuthHint = '当前未登录 B 站，公开接口仅返回标清/480P。如需下载您账号有权观看的 1080P / 4K，可在「设置 → 账号授权」中进行本地登录。';
  }

  return {
    originalInput,
    url: data.webpage_url || targetUrl,
    canonicalUrl: canonicalUrl || data.webpage_url || targetUrl,
    platform,
    videoId: videoId || String(data.id || ''),
    title: (data.title || '未命名视频').trim(),
    author: (data.uploader || data.channel || PLATFORMS[platform].name).trim(),
    authorUrl: data.uploader_url,
    description: data.description?.slice(0, 500),
    duration,
    thumbnailUrl: data.thumbnail,
    uploadDate: data.upload_date,
    formats,
    defaultFormatId: formats[0].id,
    subtitles,
    engineUsed: platform === 'bilibili' ? 'bilibili' : 'yt-dlp',
    isGifSource,
    headers,
    requiresAuthHint,
  };
}

async function resolveKuaishouDirect(
  originalInput: string,
  resolvedUrl: string,
  canonicalUrl: string,
  videoId: string,
): Promise<ParsedMediaInfo | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(resolvedUrl, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': MOBILE_SAFARI_UA,
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
    });
    if (!res.ok) return null;
    const html = await res.text();
    const videoUrlMatch =
      html.match(/"photoUrl"\s*:\s*"(https?:\\u002F\\u002F[^"]+|https?:\/\/[^"]+)"/) ||
      html.match(/"srcNoMark"\s*:\s*"(https?:\\u002F\\u002F[^"]+|https?:\/\/[^"]+)"/);
    if (!videoUrlMatch) return null;

    const cleanUrl = videoUrlMatch[1].replace(/\\u002F/g, '/').replace(/\\\//g, '/');
    const titleMatch = html.match(/"caption"\s*:\s*"([^"]{1,160})"/);
    const authorMatch = html.match(/"userName"\s*:\s*"([^"]{1,60})"/);
    const coverMatch = html.match(/"coverUrl"\s*:\s*"(https?:\\u002F\\u002F[^"]+|https?:\/\/[^"]+)"/);

    const title = titleMatch ? titleMatch[1].replace(/\\n/g, ' ').trim() : `快手视频_${videoId || Date.now()}`;
    const author = authorMatch ? authorMatch[1] : '快手创作者';
    const thumbnailUrl = coverMatch ? coverMatch[1].replace(/\\u002F/g, '/').replace(/\\\//g, '/') : undefined;

    const fmt: VideoFormatOption = {
      id: cleanUrl,
      label: '原画 MP4',
      tier: '原画',
      height: 0,
      width: 0,
      fps: null,
      vcodec: 'H.264',
      acodec: 'AAC',
      ext: 'mp4',
      filesizeApprox: null,
      formatSelector: cleanUrl,
      compatibleSelector: cleanUrl,
      isH264: true,
      bitrateKbps: null,
    };

    return {
      originalInput,
      url: resolvedUrl,
      canonicalUrl,
      platform: 'kuaishou',
      videoId,
      title,
      author,
      duration: 0,
      thumbnailUrl,
      formats: [fmt],
      defaultFormatId: fmt.id,
      subtitles: [],
      engineUsed: 'direct',
      directVideoUrl: cleanUrl,
      headers: { 'User-Agent': MOBILE_SAFARI_UA, Referer: 'https://www.kuaishou.com/' },
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveMediaUrl(
  rawInput: string,
  options: ResolveOptions = {},
): Promise<ParsedMediaInfo> {
  const extracted = extractLinksFromText(rawInput);
  if (extracted.urls.length === 0) {
    throw new Error('未在输入内容中识别到有效的视频链接，请粘贴网页地址、短链接或手机 App 分享文案。');
  }

  const firstUrl = extracted.urls[0].url;
  const resolvedUrl = await resolveShortUrl(firstUrl);
  const platform = detectPlatformFromUrl(resolvedUrl);
  const { canonicalUrl, videoId } = extractCanonicalAndId(resolvedUrl, platform);

  if (platform === 'direct') {
    return resolveDirectMedia(rawInput, resolvedUrl, canonicalUrl, options);
  }

  if (platform === 'kuaishou') {
    const ks = await resolveKuaishouDirect(rawInput, resolvedUrl, canonicalUrl, videoId);
    if (ks) return ks;
    throw new Error(
      '快手当前页面触发了登录或验证保护，未登录状态无法读取公开视频直链。可在「设置 → 账号授权」登录快手或使用快手公开分享短链重试。',
    );
  }

  if (platform === 'douyin') {
    // Strategy 1: Local iesdouyin mobile share resolver (fast, watermark-free, no cookies needed for public videos)
    const directDouyin = await resolveDouyinDirectShare(rawInput, resolvedUrl, canonicalUrl, videoId);
    if (directDouyin) {
      logger.info('douyin', `Parsed Douyin video ${videoId} via direct local share engine`);
      return directDouyin;
    }
    // Strategy 2: yt-dlp with optional local Douyin auth cookies
    try {
      return await resolveViaYtDlp(rawInput, canonicalUrl, canonicalUrl, 'douyin', videoId, options);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(
        options.cookieFile
          ? msg
          : '抖音当前页面触发了登录校验，未登录状态无法读取视频流。请在「设置 → 平台账号授权」中点击「抖音本地登录」后重试。',
      );
    }
  }

  return resolveViaYtDlp(rawInput, resolvedUrl, canonicalUrl, platform, videoId, options);
}
