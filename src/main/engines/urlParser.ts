import { detectPlatformFromUrl, PLATFORMS } from '@shared/platforms';
import type { ExtractLinksResult, PlatformId } from '@shared/types';
import { smartFetch } from '../utils/proxy';

const URL_REGEX = /https?:\/\/[^\s<>"'\]】）），。；;！？!]+/gi;
const BARE_BV_REGEX = /\b(BV1[0-9A-Za-z]{9})\b/g;

export function cleanExtractedUrl(raw: string): string {
  let url = raw.trim();
  // Strip trailing Chinese/ASCII punctuation that often sticks to mobile share text
  url = url.replace(/[.,;:!?)\]】）》」』'"，。；：！？]+$/g, '');
  return url;
}

export function extractLinksFromText(input: string): ExtractLinksResult {
  const seen = new Set<string>();
  const results: ExtractLinksResult['urls'] = [];

  if (!input || !input.trim()) return { urls: [] };

  const matches = input.match(URL_REGEX) || [];
  for (const m of matches) {
    const clean = cleanExtractedUrl(m);
    if (!clean || seen.has(clean)) continue;
    try {
      const parsed = new URL(clean);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      seen.add(clean);
      const platform = detectPlatformFromUrl(clean);
      results.push({
        url: clean,
        platform,
        label: PLATFORMS[platform].name,
      });
    } catch {
      // Skip malformed URLs
    }
  }

  // Also support pasting bare Bilibili BV IDs (e.g. "BV1xx411c7mD")
  if (results.length === 0) {
    const bvMatches = input.match(BARE_BV_REGEX) || [];
    for (const bv of bvMatches) {
      const full = `https://www.bilibili.com/video/${bv}`;
      if (seen.has(full)) continue;
      seen.add(full);
      results.push({
        url: full,
        platform: 'bilibili',
        label: PLATFORMS.bilibili.name,
      });
    }
  }

  return { urls: results };
}

const SHORT_LINK_HOSTS = new Set([
  'b23.tv',
  'bili2233.cn',
  'v.douyin.com',
  'xhslink.com',
  'v.kuaishou.com',
  't.co',
  't.cn',
  'vm.tiktok.com',
  'vt.tiktok.com',
  'youtu.be',
]);

export async function resolveShortUrl(rawUrl: string): Promise<string> {
  try {
    const parsed = new URL(rawUrl);
    if (!SHORT_LINK_HOSTS.has(parsed.hostname.toLowerCase())) {
      return rawUrl;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await smartFetch(rawUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        },
      });
      await res.body?.cancel().catch(() => undefined);
      if (res.url && res.url.startsWith('http')) {
        return res.url;
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Keep original URL if redirect resolution fails
  }
  return rawUrl;
}

export function extractCanonicalAndId(
  resolvedUrl: string,
  platform: PlatformId,
): { canonicalUrl: string; videoId: string } {
  try {
    const u = new URL(resolvedUrl);

    if (platform === 'bilibili') {
      const bvMatch = u.pathname.match(/\/video\/(BV[0-9A-Za-z]+|av\d+)/i);
      const epMatch = u.pathname.match(/\/bangumi\/play\/((?:ep|ss)\d+)/i);
      const p = u.searchParams.get('p');
      if (bvMatch) {
        const id = p && p !== '1' ? `${bvMatch[1]}_p${p}` : bvMatch[1];
        const canonical = p && p !== '1'
          ? `https://www.bilibili.com/video/${bvMatch[1]}?p=${p}`
          : `https://www.bilibili.com/video/${bvMatch[1]}`;
        return { canonicalUrl: canonical, videoId: id };
      }
      if (epMatch) {
        return {
          canonicalUrl: `https://www.bilibili.com/bangumi/play/${epMatch[1]}`,
          videoId: epMatch[1],
        };
      }
    }

    if (platform === 'douyin') {
      const modalId = u.searchParams.get('modal_id');
      const pathId =
        u.pathname.match(/\/(?:video|note|slides)\/(\d{10,25})/)?.[1] ||
        u.pathname.match(/\/share\/video\/(\d{10,25})/)?.[1];
      const id = modalId || pathId || '';
      if (id) {
        return {
          canonicalUrl: `https://www.douyin.com/video/${id}`,
          videoId: id,
        };
      }
    }

    if (platform === 'youtube') {
      const v = u.searchParams.get('v') || u.pathname.match(/\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{6,20})/)?.[1];
      if (v) {
        return { canonicalUrl: `https://www.youtube.com/watch?v=${v}`, videoId: v };
      }
    }

    if (platform === 'xiaohongshu') {
      const noteId = u.pathname.match(/\/(?:explore|discovery\/item|notes)\/([a-f0-9]{16,32})/i)?.[1];
      if (noteId) {
        // Preserve xsec_token when present because XHS requires it for access
        return { canonicalUrl: resolvedUrl, videoId: noteId };
      }
    }

    if (platform === 'x') {
      // Strip /video/1, /photo/1 and tracking params so yt-dlp parses animated_gif tweets cleanly
      const statusMatch = u.pathname.match(/^\/([^/]+)\/status\/(\d{6,25})/i);
      if (statusMatch) {
        return {
          canonicalUrl: `https://x.com/${statusMatch[1]}/status/${statusMatch[2]}`,
          videoId: statusMatch[2],
        };
      }
    }

    if (platform === 'vimeo') {
      const vid = u.pathname.match(/\/(\d{6,15})/)?.[1];
      if (vid) {
        return { canonicalUrl: `https://vimeo.com/${vid}`, videoId: vid };
      }
    }

    // Strip common tracking query params for generic URLs
    const trackingKeys = [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'spm_id_from',
      'vd_source',
      'from_spmid',
      'share_source',
      'share_medium',
      'share_plat',
      'share_session_id',
      'timestamp',
    ];
    for (const k of trackingKeys) {
      u.searchParams.delete(k);
    }
    return { canonicalUrl: u.toString(), videoId: '' };
  } catch {
    return { canonicalUrl: resolvedUrl, videoId: '' };
  }
}
