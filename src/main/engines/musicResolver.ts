import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  computeAllowedAudioFormats,
  detectMusicPlatformFromUrl,
  isLosslessAudioCodec,
  MUSIC_PLATFORMS,
  type AudioFormatTarget,
  type MusicAsset,
  type MusicChannelLink,
  type MusicPlatformId,
  type ParsedMusicInfo,
} from '@shared/music';
import {
  ensureUniqueFilePath,
  getThumbCacheDir,
  resolveBinary,
  sanitizeFilename,
} from '../utils/paths';
import { execBinary } from '../utils/process';
import { cleanExtractedUrl } from './urlParser';
import {
  analyzeAudioQuality,
  analyzeWaveformBpmHighlights,
  exportMusicClip,
  extractEmbeddedCover,
  probeAudioFile,
} from '../services/audioAnalyzer';
import { logger } from '../services/logger';

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';

const SHORT_MUSIC_HOSTS = new Set([
  '163cn.tv',
  '163cn.link',
  'c6.y.qq.com',
  'spotify.link',
  'spoti.fi',
]);

async function resolveMusicRedirect(url: string): Promise<string> {
  try {
    const parsed = new URL(url);
    if (!SHORT_MUSIC_HOSTS.has(parsed.hostname.toLowerCase())) return url;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'User-Agent': DESKTOP_UA },
      });
      await res.body?.cancel().catch(() => undefined);
      if (res.url && res.url.startsWith('http')) return res.url;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Keep original
  }
  return url;
}

function extractFirstUrl(raw: string): string {
  const m = raw.match(/https?:\/\/[^\s<>"'\]】）），。；;！？!]+/i);
  return m ? cleanExtractedUrl(m[0]) : '';
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .trim();
}

function extractMetaTag(html: string, nameOrProp: string): string {
  const escaped = nameOrProp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const r1 = new RegExp(
    `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
    'i',
  );
  const r2 = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`,
    'i',
  );
  const m = html.match(r1) || html.match(r2);
  return m ? decodeHtmlEntities(m[1]) : '';
}

function buildOfficialChannels(
  platform: MusicPlatformId,
  canonicalUrl: string,
  title: string,
  artist: string,
): MusicChannelLink[] {
  const query = encodeURIComponent(`${title} ${artist && artist !== '未知歌手' ? artist : ''}`.trim());
  const channels: MusicChannelLink[] = [
    {
      name: `${MUSIC_PLATFORMS[platform].name} 官方歌曲页`,
      type: 'official_stream',
      url: canonicalUrl,
      note: '在原平台正版收听、查看版权归属或开通会员下载',
    },
  ];

  if (platform !== 'apple_music') {
    channels.push({
      name: 'Apple Music / iTunes Store 正版检索',
      type: 'official_purchase',
      url: `https://music.apple.com/cn/search?term=${query}`,
      note: '支持 iTunes 正版单曲购买或 Apple Music 无损收听',
    });
  }
  if (platform !== 'spotify') {
    channels.push({
      name: 'Spotify 官方曲库检索',
      type: 'official_stream',
      url: `https://open.spotify.com/search/${query}`,
      note: '查看流媒体发行信息与版权方',
    });
  }
  if (platform !== 'netease') {
    channels.push({
      name: '网易云音乐正版检索',
      type: 'official_stream',
      url: `https://music.163.com/#/search/m/?s=${query}&type=1`,
      note: '查看国内正版单曲与数字专辑购买渠道',
    });
  }
  if (platform !== 'qqmusic') {
    channels.push({
      name: 'QQ音乐正版检索',
      type: 'official_stream',
      url: `https://y.qq.com/n/ryqq/search?w=${query}`,
      note: '查看正版无损 / 臻品母带会员及数字单曲渠道',
    });
  }
  channels.push({
    name: 'Bandcamp 正版无损购买（FLAC / WAV）',
    type: 'official_purchase',
    url: `https://bandcamp.com/search?q=${query}`,
    note: '独立音乐人官方购买下载，直接提供无 DRM 的 FLAC / WAV 母带',
  });

  return channels;
}

function buildDrmProtectedInfo(params: {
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
  previewUrl?: string;
}): ParsedMusicInfo {
  const pName = MUSIC_PLATFORMS[params.platform].name;
  return {
    ...params,
    hasAuthorizedDownload: false,
    drmProtected: true,
    downloadNote: `${pName} 完整音源受平台版权与 DRM 加密保护。拾光遵守版权授权规范，不绕过加密保护、不接入第三方非法解析接口；已为您整理官方正版收听与无损购买渠道，购买后的本地文件可直接导入「音乐素材库」进行音质鉴定、波形分析与剪辑导出。`,
    sourceAudio: {
      engine: 'none',
      codec: '',
      container: '',
      bitrateKbps: null,
      sampleRate: null,
      isLossless: false,
      filesizeApprox: null,
    },
    allowedFormats: [],
    channels: buildOfficialChannels(params.platform, params.canonicalUrl, params.title, params.artist),
  };
}

/**
 * NetEase Cloud Music official public catalog metadata (never accesses encrypted VIP audio streams).
 */
async function resolveNeteaseMusic(originalInput: string, resolvedUrl: string): Promise<ParsedMusicInfo> {
  const idMatch =
    resolvedUrl.match(/[?&#]id=(\d+)/i) ||
    resolvedUrl.match(/\/song\/(\d+)/i);
  const trackId = idMatch?.[1] || '';
  const canonicalUrl = trackId ? `https://music.163.com/#/song?id=${trackId}` : resolvedUrl;

  let title = '';
  let artist = '';
  let album = '';
  let coverUrl = '';
  let duration = 0;

  if (trackId) {
    try {
      const apiRes = await fetch(
        `https://music.163.com/api/song/detail/?id=${trackId}&ids=[${trackId}]`,
        {
          headers: {
            'User-Agent': DESKTOP_UA,
            Referer: 'https://music.163.com/',
          },
        },
      );
      if (apiRes.ok) {
        const json = (await apiRes.json()) as {
          songs?: Array<{
            name?: string;
            duration?: number;
            artists?: Array<{ name?: string }>;
            album?: { name?: string; picUrl?: string };
          }>;
        };
        const song = json.songs?.[0];
        if (song?.name) {
          title = song.name;
          artist = (song.artists || []).map((a) => a.name).filter(Boolean).join(' / ');
          album = song.album?.name || '';
          coverUrl = song.album?.picUrl || '';
          duration = song.duration ? Math.round(song.duration / 1000) : 0;
        }
      }
    } catch (err) {
      logger.warn('music', `NetEase catalog API fallback: ${String(err)}`);
    }

    // Fallback to public HTML OpenGraph meta if needed
    if (!title) {
      try {
        const htmlRes = await fetch(`https://music.163.com/song?id=${trackId}`, {
          headers: { 'User-Agent': DESKTOP_UA },
        });
        if (htmlRes.ok) {
          const html = await htmlRes.text();
          title = extractMetaTag(html, 'og:title') || extractMetaTag(html, 'title');
          artist = extractMetaTag(html, 'og:music:artist');
          album = extractMetaTag(html, 'og:music:album');
          coverUrl = extractMetaTag(html, 'og:image');
        }
      } catch {
        // ignore
      }
    }
  }

  // Fallback parse from pasted share copy e.g. 分享xxx的单曲《歌名》
  if (!title) {
    const shareTitle = originalInput.match(/《([^》]+)》/)?.[1];
    const shareArtist = originalInput.match(/分享(.+?)的单曲/)?.[1];
    title = shareTitle || `网易云歌曲 #${trackId || '未知'}`;
    if (!artist && shareArtist) artist = shareArtist.trim();
  }

  return buildDrmProtectedInfo({
    originalInput,
    url: resolvedUrl,
    canonicalUrl,
    platform: 'netease',
    trackId,
    title: title.replace(/\s*-\s*单曲\s*-\s*网易云音乐$/, '').trim(),
    artist: artist || '未知歌手',
    album,
    coverUrl,
    duration,
  });
}

/**
 * QQ Music public page OpenGraph / initial state metadata (no DRM bypass).
 */
async function resolveQQMusic(originalInput: string, resolvedUrl: string): Promise<ParsedMusicInfo> {
  const midMatch =
    resolvedUrl.match(/songDetail\/([0-9A-Za-z]+)/i) ||
    resolvedUrl.match(/[?&]songmid=([0-9A-Za-z]+)/i) ||
    resolvedUrl.match(/[?&]songid=(\d+)/i);
  const trackId = midMatch?.[1] || '';
  const canonicalUrl =
    trackId && !/^\d+$/.test(trackId)
      ? `https://y.qq.com/n/ryqq/songDetail/${trackId}`
      : resolvedUrl;

  let title = '';
  let artist = '';
  let album = '';
  let coverUrl = '';
  let duration = 0;
  let releaseDate = '';

  try {
    const res = await fetch(canonicalUrl, {
      redirect: 'follow',
      headers: { 'User-Agent': DESKTOP_UA, 'Accept-Language': 'zh-CN,zh;q=0.9' },
    });
    if (res.ok) {
      const html = await res.text();
      const ogTitle = extractMetaTag(html, 'og:title');
      const ogImage = extractMetaTag(html, 'og:image');
      if (ogImage) coverUrl = ogImage.startsWith('//') ? `https:${ogImage}` : ogImage;

      // Try reading __INITIAL_DATA__ public catalog fields
      const initMatch = html.match(/window\.__INITIAL_DATA__\s*=\s*(\{[\s\S]*?\})\s*<\/script>/);
      if (initMatch) {
        const safeJson = initMatch[1].replace(/\bundefined\b/g, 'null');
        try {
          const parsed = JSON.parse(safeJson) as {
            detail?: {
              title?: string;
              songName?: string;
              singerName?: string;
              albumName?: string;
              interval?: number;
              ctime?: string;
              picurl?: string;
              singer?: Array<{ name?: string }>;
            };
          };
          const d = parsed.detail;
          if (d) {
            title = d.title || d.songName || title;
            artist =
              d.singerName ||
              (d.singer || []).map((s) => s.name).filter(Boolean).join(' / ') ||
              artist;
            album = d.albumName || album;
            duration = Number(d.interval || 0);
            if (d.ctime) releaseDate = d.ctime;
            if (d.picurl && !coverUrl) {
              coverUrl = d.picurl.startsWith('//') ? `https:${d.picurl}` : d.picurl;
            }
          }
        } catch {
          // fallback to OG tags
        }
      }
      if (!duration) {
        const ivMatch = html.match(/"interval"\s*:\s*(\d{2,4})/);
        if (ivMatch) duration = Number(ivMatch[1]);
      }

      if (!title && ogTitle) {
        const cleaned = ogTitle.replace(/\s*-\s*QQ音乐.*$/i, '').replace(/^-+$/, '').trim();
        if (cleaned && cleaned !== '-') {
          const dashIdx = cleaned.lastIndexOf(' - ');
          if (dashIdx > 0) {
            title = cleaned.slice(0, dashIdx).trim();
            if (!artist) artist = cleaned.slice(dashIdx + 3).trim();
          } else {
            title = cleaned;
          }
        }
      }
    }
  } catch (err) {
    logger.warn('music', `QQ Music metadata fetch warning: ${String(err)}`);
  }

  if (!title) {
    const shareTitle = originalInput.match(/《([^》]+)》/)?.[1];
    title = shareTitle || `QQ音乐歌曲 ${trackId || ''}`.trim();
  }

  return buildDrmProtectedInfo({
    originalInput,
    url: resolvedUrl,
    canonicalUrl,
    platform: 'qqmusic',
    trackId,
    title,
    artist: artist || '未知歌手',
    album,
    coverUrl,
    duration,
    releaseDate: releaseDate || undefined,
  });
}

/**
 * Spotify official oEmbed + public OpenGraph metadata (no DRM bypass).
 */
async function resolveSpotifyMusic(originalInput: string, resolvedUrl: string): Promise<ParsedMusicInfo> {
  const idMatch = resolvedUrl.match(/\/track\/([A-Za-z0-9]+)/);
  const trackId = idMatch?.[1] || '';
  const canonicalUrl = trackId ? `https://open.spotify.com/track/${trackId}` : resolvedUrl;

  let title = '';
  let artist = '';
  let album = '';
  let coverUrl = '';
  let duration = 0;

  try {
    const oembed = await fetch(
      `https://open.spotify.com/oembed?url=${encodeURIComponent(canonicalUrl)}`,
      { headers: { 'User-Agent': DESKTOP_UA } },
    );
    if (oembed.ok) {
      const data = (await oembed.json()) as { title?: string; thumbnail_url?: string };
      title = data.title || '';
      coverUrl = data.thumbnail_url || '';
    }
  } catch {
    // try page OG fallback
  }

  try {
    const page = await fetch(canonicalUrl, { headers: { 'User-Agent': DESKTOP_UA } });
    if (page.ok) {
      const html = await page.text();
      if (!title) title = extractMetaTag(html, 'og:title');
      if (!coverUrl) coverUrl = extractMetaTag(html, 'og:image');
      const desc = extractMetaTag(html, 'og:description');
      const titleTag = html.match(/<title>([^<]+)<\/title>/i)?.[1] || '';
      const byMatch = decodeHtmlEntities(titleTag).match(/by\s+([^|]+?)\s*\|\s*Spotify/i);
      if (byMatch && !artist) artist = byMatch[1].trim();
      if (desc) {
        const cleanedDesc = desc.replace(/^Listen to .+ on Spotify\.?\s*/i, '');
        const parts = cleanedDesc.split(/\s*[·•]\s*/).map((s) => s.trim()).filter(Boolean);
        const filtered = parts.filter((p) => !/^(song|track|single|\d{4})$/i.test(p));
        if (filtered.length >= 1 && !artist) artist = filtered[0];
        if (filtered.length >= 2 && !album) album = filtered[1];
      }
      const durStr = extractMetaTag(html, 'music:duration');
      if (durStr && Number(durStr) > 0) duration = Number(durStr);
    }
  } catch {
    // ignore
  }

  // Official Spotify embed widget HTML includes clean public artist & duration metadata
  if (trackId && (!artist || !duration)) {
    try {
      const embedRes = await fetch(`https://open.spotify.com/embed/track/${trackId}`, {
        headers: { 'User-Agent': DESKTOP_UA },
      });
      if (embedRes.ok) {
        const embedHtml = await embedRes.text();
        const nextMatch = embedHtml.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
        if (nextMatch) {
          const nextData = JSON.parse(nextMatch[1]) as {
            props?: {
              pageProps?: {
                state?: {
                  data?: {
                    entity?: {
                      name?: string;
                      duration?: number;
                      artists?: Array<{ name?: string }>;
                      visualIdentity?: { image?: Array<{ url?: string }> };
                    };
                  };
                };
              };
            };
          };
          const ent = nextData?.props?.pageProps?.state?.data?.entity;
          if (ent) {
            if (!title && ent.name) title = ent.name;
            if (!artist && ent.artists?.length) {
              artist = ent.artists.map((a) => a.name).filter(Boolean).join(' / ');
            }
            if (!duration && ent.duration) {
              duration = Math.round(ent.duration / 1000);
            }
            if (!coverUrl && ent.visualIdentity?.image?.[0]?.url) {
              coverUrl = ent.visualIdentity.image[0].url;
            }
          }
        }
      }
    } catch {
      // ignore embed fallback error
    }
  }

  return buildDrmProtectedInfo({
    originalInput,
    url: resolvedUrl,
    canonicalUrl,
    platform: 'spotify',
    trackId,
    title: title || `Spotify Track ${trackId}`,
    artist: artist || '未知歌手',
    album,
    coverUrl,
    duration,
  });
}

/**
 * Apple Music official public iTunes Lookup API + OpenGraph fallback (no DRM bypass).
 */
async function resolveAppleMusic(originalInput: string, resolvedUrl: string): Promise<ParsedMusicInfo> {
  const u = new URL(resolvedUrl);
  const trackId =
    u.searchParams.get('i') ||
    u.pathname.match(/\/song\/[^/]+\/(\d+)/)?.[1] ||
    u.pathname.match(/\/(\d{6,15})/)?.[1] ||
    '';
  const countryMatch = u.pathname.match(/^\/([a-z]{2})\//i)?.[1]?.toLowerCase() || 'cn';

  let title = '';
  let artist = '';
  let album = '';
  let coverUrl = '';
  let duration = 0;
  let releaseDate = '';
  let previewUrl = '';
  let canonicalUrl = resolvedUrl;

  if (trackId) {
    for (const country of [countryMatch, 'us']) {
      try {
        const res = await fetch(
          `https://itunes.apple.com/lookup?id=${trackId}&country=${country}&entity=song`,
          { headers: { 'User-Agent': DESKTOP_UA } },
        );
        if (!res.ok) continue;
        const json = (await res.json()) as {
          results?: Array<{
            wrapperType?: string;
            trackName?: string;
            collectionName?: string;
            artistName?: string;
            artworkUrl100?: string;
            trackTimeMillis?: number;
            releaseDate?: string;
            trackViewUrl?: string;
            previewUrl?: string;
          }>;
        };
        const hit =
          json.results?.find((r) => r.wrapperType === 'track' && r.trackName) || json.results?.[0];
        if (hit?.trackName || hit?.collectionName) {
          title = hit.trackName || hit.collectionName || '';
          artist = hit.artistName || '';
          album = hit.collectionName || '';
          coverUrl = (hit.artworkUrl100 || '').replace('100x100bb', '600x600bb');
          duration = hit.trackTimeMillis ? Math.round(hit.trackTimeMillis / 1000) : 0;
          releaseDate = hit.releaseDate ? hit.releaseDate.slice(0, 10) : '';
          canonicalUrl = hit.trackViewUrl || resolvedUrl;
          previewUrl = hit.previewUrl || '';
          break;
        }
      } catch {
        // try fallback country
      }
    }
  }

  if (!title) {
    try {
      const htmlRes = await fetch(resolvedUrl, { headers: { 'User-Agent': DESKTOP_UA } });
      if (htmlRes.ok) {
        const html = await htmlRes.text();
        title = extractMetaTag(html, 'og:title').replace(/\s+on Apple Music$/i, '');
        coverUrl = extractMetaTag(html, 'og:image');
      }
    } catch {
      // ignore
    }
  }

  return buildDrmProtectedInfo({
    originalInput,
    url: resolvedUrl,
    canonicalUrl,
    platform: 'apple_music',
    trackId,
    title: title || `Apple Music #${trackId || '未知'}`,
    artist: artist || '未知歌手',
    album,
    coverUrl,
    duration,
    releaseDate,
    previewUrl: previewUrl || undefined,
  });
}

/**
 * Direct authorized audio URLs (.flac / .wav / .mp3 / .m4a / .aac / .ogg / .opus).
 */
async function resolveDirectAudio(originalInput: string, resolvedUrl: string): Promise<ParsedMusicInfo> {
  const ffprobe = resolveBinary('ffprobe');
  const u = new URL(resolvedUrl);
  const ext = path.extname(u.pathname).slice(1).toLowerCase() || 'mp3';
  let title = decodeURIComponent(path.basename(u.pathname, path.extname(u.pathname)) || '直链音频素材');
  let artist = u.hostname;
  let album = '';
  let duration = 0;
  let codec = ext;
  let sampleRate: number | null = null;
  let bitrateKbps: number | null = null;
  let filesizeApprox: number | null = null;

  try {
    const head = await fetch(resolvedUrl, { method: 'HEAD', headers: { 'User-Agent': DESKTOP_UA } });
    const cl = head.headers.get('content-length');
    if (cl && Number(cl) > 0) filesizeApprox = Number(cl);
  } catch {
    // proceed to ffprobe
  }

  if (ffprobe.available) {
    try {
      const res = await execBinary(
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
        { timeoutMs: 20000 },
      );
      if (res.code === 0 && res.stdout.trim()) {
        const data = JSON.parse(res.stdout) as {
          format?: { duration?: string; size?: string; bit_rate?: string; tags?: Record<string, string> };
          streams?: Array<Record<string, unknown>>;
        };
        const audio = (data.streams || []).find((s) => s.codec_type === 'audio');
        if (data.format?.tags?.title) title = data.format.tags.title;
        if (data.format?.tags?.artist) artist = data.format.tags.artist;
        if (data.format?.tags?.album) album = data.format.tags.album;
        duration = Number(data.format?.duration || audio?.duration || 0);
        if (!filesizeApprox && data.format?.size) filesizeApprox = Number(data.format.size);
        const br = Number(audio?.bit_rate || data.format?.bit_rate || 0);
        if (br > 0) bitrateKbps = Math.round(br / 1000);
        if (audio?.codec_name) codec = String(audio.codec_name).toLowerCase();
        if (audio?.sample_rate) sampleRate = Number(audio.sample_rate);
      }
    } catch {
      // use URL defaults
    }
  }

  const isLossless = isLosslessAudioCodec(codec, ext);
  const allowedFormats = computeAllowedAudioFormats({
    isLossless,
    bitrateKbps,
    codec,
    container: ext,
  });

  return {
    originalInput,
    url: resolvedUrl,
    canonicalUrl: resolvedUrl,
    platform: 'direct_audio',
    trackId: '',
    title,
    artist,
    album,
    duration,
    hasAuthorizedDownload: true,
    drmProtected: false,
    downloadNote: isLossless
      ? `检测到授权无损音频直链（${codec.toUpperCase()}），支持原始音质直存以及 FLAC / WAV / MP3 320k / AAC 导出。`
      : `检测到授权音频直链（${codec.toUpperCase()}${bitrateKbps ? ` ${bitrateKbps}kbps` : ''}）。已开启防假无损保护，优先保留原始音质，禁止转无损或升码率。`,
    sourceAudio: {
      downloadUrl: resolvedUrl,
      engine: 'direct',
      codec,
      container: ext,
      bitrateKbps,
      sampleRate,
      isLossless,
      filesizeApprox,
      headers: { 'User-Agent': DESKTOP_UA },
    },
    allowedFormats,
    channels: [
      {
        name: '音频直链源地址',
        type: 'authorized_download',
        url: resolvedUrl,
        note: '可合法直接下载并导入本地音乐素材库',
      },
    ],
  };
}

/**
 * yt-dlp supported legal audio platforms (Bandcamp free/purchased, SoundCloud, Bilibili Audio, etc.).
 */
async function resolveAuthorizedViaYtDlp(
  originalInput: string,
  resolvedUrl: string,
  platform: MusicPlatformId,
  proxyUrl?: string,
): Promise<ParsedMusicInfo> {
  const ytdlp = resolveBinary('yt-dlp');
  if (!ytdlp.available) {
    throw new Error('缺少 yt-dlp 组件，无法解析该音频来源。');
  }

  const args = ['--dump-single-json', '--no-playlist', '--no-warnings', '--ignore-config', '--socket-timeout', '20'];
  if (proxyUrl?.trim()) args.push('--proxy', proxyUrl.trim());
  args.push(resolvedUrl);

  const res = await execBinary(ytdlp.path, args, { timeoutMs: 40000 });
  if (res.code !== 0 || !res.stdout.trim()) {
    throw new Error(`未能解析该音频链接：${res.stderr.split(/\r?\n/).find((l) => l.includes('ERROR')) || '请确认链接有效且非付费加密内容'}`);
  }

  const data = JSON.parse(res.stdout) as {
    id?: string;
    title?: string;
    track?: string;
    artist?: string;
    uploader?: string;
    album?: string;
    duration?: number;
    thumbnail?: string;
    webpage_url?: string;
    formats?: Array<{
      format_id?: string;
      ext?: string;
      acodec?: string;
      vcodec?: string;
      abr?: number;
      tbr?: number;
      asr?: number;
      filesize?: number;
      filesize_approx?: number;
    }>;
  };

  const audioFormats = (data.formats || []).filter(
    (f) => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none'),
  );
  const candidates = audioFormats.length > 0 ? audioFormats : data.formats || [];
  candidates.sort((a, b) => {
    const aL = isLosslessAudioCodec(a.acodec, a.ext) ? 1 : 0;
    const bL = isLosslessAudioCodec(b.acodec, b.ext) ? 1 : 0;
    if (aL !== bL) return bL - aL;
    return (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0);
  });

  const best = candidates[0];
  const codec = (best?.acodec || best?.ext || 'aac').toLowerCase();
  const ext = (best?.ext || 'm4a').toLowerCase();
  const isLossless = isLosslessAudioCodec(codec, ext);
  const bitrateKbps = best?.abr || best?.tbr ? Math.round(best.abr || best.tbr || 0) : null;
  const allowedFormats = computeAllowedAudioFormats({
    isLossless,
    bitrateKbps,
    codec,
    container: ext,
  });

  const canonical = data.webpage_url || resolvedUrl;
  const title = (data.track || data.title || '未命名音轨').trim();
  const artist = (data.artist || data.uploader || MUSIC_PLATFORMS[platform].name).trim();

  return {
    originalInput,
    url: canonical,
    canonicalUrl: canonical,
    platform,
    trackId: String(data.id || ''),
    title,
    artist,
    album: data.album || '',
    coverUrl: data.thumbnail,
    duration: Number(data.duration || 0),
    hasAuthorizedDownload: true,
    drmProtected: false,
    downloadNote: isLossless
      ? `识别到可合法下载的无损音源（${codec.toUpperCase()}），支持原始音质、FLAC、WAV、MP3 320k 与 AAC。`
      : `识别到可合法下载的公开音源（${codec.toUpperCase()}${bitrateKbps ? ` ${bitrateKbps}kbps` : ''}），默认保留原始音质，禁止假无损转码。`,
    sourceAudio: {
      downloadUrl: best?.format_id || 'bestaudio/best',
      engine: 'yt-dlp',
      codec,
      container: ext,
      bitrateKbps,
      sampleRate: best?.asr || null,
      isLossless,
      filesizeApprox: best?.filesize || best?.filesize_approx || null,
    },
    allowedFormats,
    channels: buildOfficialChannels(platform, canonical, title, artist),
  };
}

export async function resolveMusicUrl(rawInput: string, proxyUrl?: string): Promise<ParsedMusicInfo> {
  const firstUrl = extractFirstUrl(rawInput);
  if (!firstUrl) {
    throw new Error('未识别到有效的音乐链接，请粘贴网易云音乐、QQ音乐、Spotify、Apple Music 或授权音频直链。');
  }

  const resolvedUrl = await resolveMusicRedirect(firstUrl);
  const platform = detectMusicPlatformFromUrl(resolvedUrl) || detectMusicPlatformFromUrl(firstUrl) || 'other';

  logger.info('music', `Resolving music link [${platform}] ${resolvedUrl}`);

  if (platform === 'netease') return resolveNeteaseMusic(rawInput, resolvedUrl);
  if (platform === 'qqmusic') return resolveQQMusic(rawInput, resolvedUrl);
  if (platform === 'spotify') return resolveSpotifyMusic(rawInput, resolvedUrl);
  if (platform === 'apple_music') return resolveAppleMusic(rawInput, resolvedUrl);
  if (platform === 'direct_audio') return resolveDirectAudio(rawInput, resolvedUrl);

  return resolveAuthorizedViaYtDlp(rawInput, resolvedUrl, platform, proxyUrl);
}

/**
 * Analyzes any local audio file and returns a complete MusicAsset payload ready to store in SQLite.
 */
export async function analyzeAndBuildMusicAsset(params: {
  filePath: string;
  platform?: MusicPlatformId;
  sourceUrl?: string;
  trackId?: string;
  titleOverride?: string;
  artistOverride?: string;
  albumOverride?: string;
  coverPathOverride?: string;
  imported?: boolean;
}): Promise<Omit<MusicAsset, 'fileExists'>> {
  const id = randomUUID();
  const meta = await probeAudioFile(params.filePath);

  let coverPath = params.coverPathOverride || '';
  if (!coverPath && meta.hasEmbeddedCover) {
    const outCover = path.join(getThumbCacheDir(), `music_${id}.jpg`);
    coverPath = await extractEmbeddedCover(params.filePath, outCover);
  }

  const [quality, structure] = await Promise.all([
    analyzeAudioQuality(params.filePath, meta),
    analyzeWaveformBpmHighlights(params.filePath, meta.duration),
  ]);

  return {
    id,
    title: params.titleOverride?.trim() || meta.title,
    artist: params.artistOverride?.trim() || meta.artist,
    album: params.albumOverride?.trim() || meta.album,
    platform: params.platform || 'local',
    sourceUrl: params.sourceUrl || '',
    trackId: params.trackId || '',
    filePath: params.filePath,
    coverPath,
    duration: meta.duration,
    fileSize: meta.fileSize,
    codec: meta.codec,
    container: meta.container,
    sampleRate: meta.sampleRate,
    bitDepth: meta.bitDepth,
    channels: meta.channels,
    bitrateKbps: meta.bitrateKbps,
    isLossless: meta.isLossless,
    qualityGrade: quality.grade,
    qualityVerdict: quality.verdict,
    effectiveCutoffHz: quality.effectiveCutoffHz,
    bpm: structure.bpm,
    tempoCategory: structure.tempoCategory,
    waveformPeaks: structure.waveformPeaks,
    highlights: structure.highlights,
    mood: '',
    genre: meta.genre || '',
    scene: '',
    tags: [meta.isLossless ? '无损' : `${meta.bitrateKbps || ''}k`.replace(/^k$/, meta.codec.toUpperCase())].filter(Boolean),
    isFavorite: false,
    notes: '',
    imported: Boolean(params.imported),
    createdAt: Date.now(),
  };
}

/**
 * Downloads an authorized audio source strictly obeying anti-fake-lossless & anti-upscaling rules.
 */
export async function downloadAuthorizedMusic(params: {
  parsed: ParsedMusicInfo;
  targetFormat: AudioFormatTarget;
  outputDir: string;
  proxyUrl?: string;
}): Promise<Omit<MusicAsset, 'fileExists'>> {
  const { parsed, targetFormat, outputDir } = params;
  if (!parsed.hasAuthorizedDownload || parsed.drmProtected || parsed.sourceAudio.engine === 'none') {
    throw new Error('该链接为受版权/DRM 保护的流媒体页面，不提供绕过下载；请通过官方渠道获取正版文件后导入音乐库。');
  }

  const allowed = parsed.allowedFormats.find((a) => a.target === targetFormat);
  if (!allowed || !allowed.allowed) {
    throw new Error(allowed?.reason || '所选格式不符合防假无损 / 防升码率原则，请选择原始音质。');
  }

  const musicDir = path.join(outputDir, 'Music');
  fs.mkdirSync(musicDir, { recursive: true });
  const baseName = sanitizeFilename(
    parsed.artist && parsed.artist !== '未知歌手' ? `${parsed.artist} - ${parsed.title}` : parsed.title,
    90,
  );

  let rawDownloadedPath = '';

  if (parsed.sourceAudio.engine === 'direct' && parsed.sourceAudio.downloadUrl) {
    const ext = `.${parsed.sourceAudio.container || 'mp3'}`;
    rawDownloadedPath = ensureUniqueFilePath(musicDir, baseName, ext);
    const res = await fetch(parsed.sourceAudio.downloadUrl, {
      redirect: 'follow',
      headers: parsed.sourceAudio.headers || { 'User-Agent': DESKTOP_UA },
    });
    if (!res.ok || !res.body) {
      throw new Error(`下载音频流失败（HTTP ${res.status}）`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(rawDownloadedPath, buf);
  } else if (parsed.sourceAudio.engine === 'yt-dlp') {
    const ytdlp = resolveBinary('yt-dlp');
    const ffmpeg = resolveBinary('ffmpeg');
    if (!ytdlp.available) throw new Error('缺少 yt-dlp 组件');
    const outTpl = path.join(musicDir, `${baseName}.%(ext)s`);
    const args = [
      '-f',
      parsed.sourceAudio.downloadUrl || 'bestaudio/best',
      '--no-playlist',
      '--ignore-config',
      '--no-warnings',
      '--print',
      'after_move:LUMIAUDIO:%(filepath)s',
      '-o',
      outTpl,
    ];
    if (ffmpeg.available) args.push('--ffmpeg-location', path.dirname(ffmpeg.path));
    if (params.proxyUrl?.trim()) args.push('--proxy', params.proxyUrl.trim());
    args.push(parsed.url);

    let printedPath = '';
    const run = await execBinary(ytdlp.path, args, {
      timeoutMs: 180000,
      onStdoutLine: (line) => {
        if (line.startsWith('LUMIAUDIO:')) {
          printedPath = line.slice('LUMIAUDIO:'.length).trim();
        }
      },
    });
    if (run.code !== 0) {
      throw new Error(`音频下载失败：${run.stderr.slice(-260)}`);
    }
    rawDownloadedPath = printedPath;
  }

  if (!rawDownloadedPath || !fs.existsSync(rawDownloadedPath)) {
    throw new Error('下载完成但未找到本地音频文件。');
  }

  // Re-verify actual downloaded file against anti-fake-lossless & anti-upscale policy!
  let finalPath = rawDownloadedPath;
  if (targetFormat !== 'original') {
    const converted = await exportMusicClip({
      inputPath: rawDownloadedPath,
      outputDir: musicDir,
      targetFormat,
      clipName: baseName,
    });
    finalPath = converted.outputPath;
    if (finalPath !== rawDownloadedPath) {
      fs.rmSync(rawDownloadedPath, { force: true });
    }
  }

  // Download cover image if available
  let coverPath = '';
  if (parsed.coverUrl) {
    try {
      const cRes = await fetch(parsed.coverUrl, { headers: { 'User-Agent': DESKTOP_UA } });
      if (cRes.ok) {
        const buf = Buffer.from(await cRes.arrayBuffer());
        if (buf.length > 500) {
          coverPath = path.join(getThumbCacheDir(), `music_cover_${Date.now()}.jpg`);
          fs.writeFileSync(coverPath, buf);
        }
      }
    } catch {
      // ignore cover download error
    }
  }

  return analyzeAndBuildMusicAsset({
    filePath: finalPath,
    platform: parsed.platform,
    sourceUrl: parsed.canonicalUrl,
    trackId: parsed.trackId,
    titleOverride: parsed.title,
    artistOverride: parsed.artist,
    albumOverride: parsed.album,
    coverPathOverride: coverPath,
    imported: false,
  });
}
