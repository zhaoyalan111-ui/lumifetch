import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

let customUserDataDir: string | null = null;
let customAppRootDir: string | null = null;

export function configurePaths(opts: { userDataDir?: string; appRootDir?: string }) {
  if (opts.userDataDir) customUserDataDir = opts.userDataDir;
  if (opts.appRootDir) customAppRootDir = opts.appRootDir;
}

export function getUserDataDir(): string {
  if (customUserDataDir) {
    fs.mkdirSync(customUserDataDir, { recursive: true });
    return customUserDataDir;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron');
    if (electron?.app?.getPath) {
      const dir = electron.app.getPath('userData');
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    }
  } catch {
    // Running outside Electron (CLI test harness)
  }
  const fallback = path.join(process.env.APPDATA || os.homedir(), 'LumiFetch');
  fs.mkdirSync(fallback, { recursive: true });
  return fallback;
}

export function getDefaultDownloadDir(): string {
  if (process.platform === 'win32' && fs.existsSync('D:\\')) {
    return 'D:\\VideoAssets';
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron');
    if (electron?.app?.getPath) {
      return path.join(electron.app.getPath('videos'), 'VideoAssets');
    }
  } catch {
    // Fallback outside Electron
  }
  return path.join(os.homedir(), 'Videos', 'VideoAssets');
}

export function getUserBinDir(): string {
  const dir = path.join(getUserDataDir(), 'bin');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getThumbCacheDir(): string {
  const dir = path.join(getUserDataDir(), 'thumbnails');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getCookiesDir(): string {
  const dir = path.join(getUserDataDir(), 'cookies');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getLogsDir(): string {
  const dir = path.join(getUserDataDir(), 'logs');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getBundledBinDir(): string {
  if (customAppRootDir) {
    return path.join(customAppRootDir, 'resources', 'bin');
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron');
    if (electron?.app) {
      if (electron.app.isPackaged) {
        return path.join(process.resourcesPath, 'bin');
      }
      return path.join(electron.app.getAppPath(), 'resources', 'bin');
    }
  } catch {
    // Outside Electron
  }
  return path.resolve(process.cwd(), 'resources', 'bin');
}

export interface ResolvedBinary {
  path: string;
  source: 'user-updated' | 'bundled' | 'system' | 'missing';
  available: boolean;
}

export function resolveBinary(name: 'yt-dlp' | 'ffmpeg' | 'ffprobe'): ResolvedBinary {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;

  const userCandidate = path.join(getUserBinDir(), exe);
  if (fs.existsSync(userCandidate) && fs.statSync(userCandidate).size > 100_000) {
    return { path: userCandidate, source: 'user-updated', available: true };
  }

  const bundledCandidate = path.join(getBundledBinDir(), exe);
  if (fs.existsSync(bundledCandidate) && fs.statSync(bundledCandidate).size > 100_000) {
    return { path: bundledCandidate, source: 'bundled', available: true };
  }

  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', [name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const first = out.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim();
    if (first && fs.existsSync(first)) {
      return { path: first, source: 'system', available: true };
    }
  } catch {
    // Not on system PATH
  }

  return { path: '', source: 'missing', available: false };
}

const RESERVED_WIN_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function sanitizeFilename(input: string, maxLen = 100): string {
  let clean = (input || 'video')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');

  if (!clean) clean = 'video';
  if (RESERVED_WIN_NAMES.test(clean)) clean = `${clean}_file`;
  if (clean.length > maxLen) {
    clean = clean.slice(0, maxLen).trim().replace(/[. ]+$/g, '');
  }
  return clean || 'video';
}

export function ensureUniqueFilePath(dir: string, baseName: string, ext: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const safeBase = sanitizeFilename(baseName);
  const cleanExt = ext.startsWith('.') ? ext : `.${ext}`;
  let candidate = path.join(dir, `${safeBase}${cleanExt}`);
  let idx = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${safeBase} (${idx})${cleanExt}`);
    idx++;
  }
  return candidate;
}

export function desensitizeText(text: string): string {
  const user = os.userInfo().username;
  let out = text;
  if (user && user.length >= 2) {
    const escaped = user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`([\\\\/]Users[\\\\/])${escaped}`, 'gi'), '$1<USER>');
  }
  out = out
    .replace(/(cookie|authorization|set-cookie|token|sessdata|bili_jct|sessionid)\s*[:=]\s*[^\s;&"']+/gi, '$1=<REDACTED>')
    .replace(/([?&](?:token|key|auth|sig|signature|cookie|sessdata)=)[^&\s]+/gi, '$1<REDACTED>');
  return out;
}
