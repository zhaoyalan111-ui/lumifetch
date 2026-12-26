import type { PlatformId } from './types';

export interface PlatformMeta {
  id: PlatformId;
  name: string;
  shortName: string;
  color: string;
  priority: 'primary' | 'secondary';
  loginUrl?: string;
  cookieDomains?: string[];
  authDescription?: string;
  supportsAuth: boolean;
}

export const PLATFORMS: Record<PlatformId, PlatformMeta> = {
  bilibili: {
    id: 'bilibili',
    name: '哔哩哔哩',
    shortName: 'B站',
    color: '#FB7299',
    priority: 'primary',
    loginUrl: 'https://passport.bilibili.com/login',
    cookieDomains: ['bilibili.com', '.bilibili.com'],
    authDescription: '可选本地授权：登录后可解析账号有权观看的 1080P60 / 4K / 8K 清晰度',
    supportsAuth: true,
  },
  douyin: {
    id: 'douyin',
    name: '抖音',
    shortName: '抖音',
    color: '#FE2C55',
    priority: 'primary',
    loginUrl: 'https://www.douyin.com/',
    cookieDomains: ['douyin.com', '.douyin.com', 'iesdouyin.com', '.iesdouyin.com'],
    authDescription: '可选本地授权：抖音网页版触发访问验证时，在应用内登录后可稳定解析高清原画',
    supportsAuth: true,
  },
  xiaohongshu: {
    id: 'xiaohongshu',
    name: '小红书',
    shortName: '小红书',
    color: '#FF2442',
    priority: 'secondary',
    loginUrl: 'https://www.xiaohongshu.com/',
    cookieDomains: ['xiaohongshu.com', '.xiaohongshu.com'],
    authDescription: '可选本地授权：部分笔记需登录后才可读取视频信息',
    supportsAuth: true,
  },
  youtube: {
    id: 'youtube',
    name: 'YouTube',
    shortName: 'YT',
    color: '#FF0033',
    priority: 'secondary',
    loginUrl: 'https://accounts.google.com/',
    cookieDomains: ['youtube.com', '.youtube.com', 'google.com', '.google.com'],
    authDescription: '可选本地授权：如遇年龄限制或机器人提示可在本地授权访问',
    supportsAuth: true,
  },
  tiktok: {
    id: 'tiktok',
    name: 'TikTok',
    shortName: 'TikTok',
    color: '#25F4EE',
    priority: 'secondary',
    loginUrl: 'https://www.tiktok.com/login',
    cookieDomains: ['tiktok.com', '.tiktok.com'],
    authDescription: '可选本地授权：用于访问需登录的公开内容',
    supportsAuth: true,
  },
  x: {
    id: 'x',
    name: 'X (Twitter)',
    shortName: 'X',
    color: '#9CA3AF',
    priority: 'secondary',
    loginUrl: 'https://x.com/i/flow/login',
    cookieDomains: ['x.com', '.x.com', 'twitter.com', '.twitter.com'],
    authDescription: '可选本地授权：部分推文视频需要登录状态',
    supportsAuth: true,
  },
  instagram: {
    id: 'instagram',
    name: 'Instagram',
    shortName: 'IG',
    color: '#E1306C',
    priority: 'secondary',
    loginUrl: 'https://www.instagram.com/accounts/login/',
    cookieDomains: ['instagram.com', '.instagram.com'],
    authDescription: '可选本地授权：Instagram Reels/帖子通常需要本地登录态',
    supportsAuth: true,
  },
  vimeo: {
    id: 'vimeo',
    name: 'Vimeo',
    shortName: 'Vimeo',
    color: '#1AB7EA',
    priority: 'secondary',
    supportsAuth: false,
  },
  weibo: {
    id: 'weibo',
    name: '微博',
    shortName: '微博',
    color: '#E6162D',
    priority: 'secondary',
    loginUrl: 'https://weibo.com/login.php',
    cookieDomains: ['weibo.com', '.weibo.com', 'weibo.cn', '.weibo.cn'],
    authDescription: '可选本地授权：部分微博高清视频需要登录态',
    supportsAuth: true,
  },
  kuaishou: {
    id: 'kuaishou',
    name: '快手',
    shortName: '快手',
    color: '#FF5000',
    priority: 'secondary',
    loginUrl: 'https://www.kuaishou.com/',
    cookieDomains: ['kuaishou.com', '.kuaishou.com'],
    authDescription: '可选本地授权：快手网页版有时需要本地登录会话',
    supportsAuth: true,
  },
  direct: {
    id: 'direct',
    name: '直链 (MP4/GIF)',
    shortName: '直链',
    color: '#F2A227',
    priority: 'secondary',
    supportsAuth: false,
  },
  other: {
    id: 'other',
    name: '其他来源',
    shortName: '通用',
    color: '#64748B',
    priority: 'secondary',
    supportsAuth: false,
  },
};

export function detectPlatformFromUrl(rawUrl: string): PlatformId {
  const lower = rawUrl.toLowerCase();
  if (/(bilibili\.com|b23\.tv|bili2233\.cn)/i.test(lower) || /^bv[0-9a-z]{10}$/i.test(rawUrl.trim())) {
    return 'bilibili';
  }
  if (/(douyin\.com|iesdouyin\.com|v\.douyin\.com)/i.test(lower)) {
    return 'douyin';
  }
  if (/(xiaohongshu\.com|xhslink\.com)/i.test(lower)) {
    return 'xiaohongshu';
  }
  if (/(youtube\.com|youtu\.be|music\.youtube\.com)/i.test(lower)) {
    return 'youtube';
  }
  if (/(tiktok\.com|vm\.tiktok\.com|vt\.tiktok\.com)/i.test(lower)) {
    return 'tiktok';
  }
  if (/(^https?:\/\/(www\.|mobile\.)?(x\.com|twitter\.com)|t\.co\/)/i.test(lower)) {
    return 'x';
  }
  if (/instagram\.com|instagr\.am/i.test(lower)) {
    return 'instagram';
  }
  if (/vimeo\.com/i.test(lower)) {
    return 'vimeo';
  }
  if (/(weibo\.com|weibo\.cn|t\.cn)/i.test(lower)) {
    return 'weibo';
  }
  if (/(kuaishou\.com|v\.kuaishou\.com|chenzhongtech\.com)/i.test(lower)) {
    return 'kuaishou';
  }
  if (/\.(mp4|mov|webm|mkv|m4v|m3u8|gif)(\?.*)?$/i.test(lower)) {
    return 'direct';
  }
  return 'other';
}

export function resolutionToTier(height: number, width = 0): string {
  const maxDim = Math.max(height, width);
  const shortDim = Math.min(height, width) || height;
  if (maxDim >= 7000 || shortDim >= 4000) return '8K';
  if (maxDim >= 3600 || shortDim >= 2000) return '4K';
  if (maxDim >= 2400 || shortDim >= 1350) return '2K';
  if (maxDim >= 1800 || shortDim >= 1000) return '1080P';
  if (maxDim >= 1200 || shortDim >= 700) return '720P';
  if (shortDim >= 460) return '480P';
  if (shortDim > 0) return `${shortDim}P`;
  return '原画';
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0 || !Number.isFinite(bytes)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0 || !Number.isFinite(seconds)) return '00:00';
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

export function formatTimestampMs(seconds: number): string {
  const safe = Math.max(0, seconds);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}.${tenths}` : `${pad(m)}:${pad(s)}.${tenths}`;
}
