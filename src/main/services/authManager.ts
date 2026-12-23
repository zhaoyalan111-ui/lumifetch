import fs from 'node:fs';
import path from 'node:path';
import { BrowserWindow, session } from 'electron';
import { PLATFORMS } from '@shared/platforms';
import type { PlatformAuthState, PlatformId } from '@shared/types';
import { getCookiesDir } from '../utils/paths';
import { logger } from './logger';

interface AuthMeta {
  cookieCount: number;
  updatedAt: number;
}

export class LocalAuthManager {
  private getPartition(platform: PlatformId): string {
    return `persist:auth-${platform}`;
  }

  private getCookiePath(platform: PlatformId): string {
    return path.join(getCookiesDir(), `${platform}.cookies.txt`);
  }

  private getMetaPath(platform: PlatformId): string {
    return path.join(getCookiesDir(), `${platform}.meta.json`);
  }

  getCookieFileIfPresent(platform: PlatformId): string | null {
    const file = this.getCookiePath(platform);
    if (fs.existsSync(file) && fs.statSync(file).size > 20) {
      return file;
    }
    return null;
  }

  listAuthStates(): PlatformAuthState[] {
    const platforms = Object.values(PLATFORMS).filter((p) => p.supportsAuth && p.loginUrl);
    return platforms.map((p) => {
      const cookieFile = this.getCookieFileIfPresent(p.id);
      let meta: AuthMeta | null = null;
      try {
        const metaFile = this.getMetaPath(p.id);
        if (fs.existsSync(metaFile)) {
          meta = JSON.parse(fs.readFileSync(metaFile, 'utf8')) as AuthMeta;
        }
      } catch {
        meta = null;
      }
      return {
        platform: p.id,
        displayName: p.name,
        signedIn: Boolean(cookieFile && meta && meta.cookieCount > 0),
        cookieCount: meta?.cookieCount || 0,
        updatedAt: meta?.updatedAt || null,
        loginUrl: p.loginUrl!,
        description: p.authDescription || '',
      };
    });
  }

  async openPlatformLogin(platform: PlatformId, parentWindow: BrowserWindow | null): Promise<PlatformAuthState> {
    const meta = PLATFORMS[platform];
    if (!meta?.supportsAuth || !meta.loginUrl) {
      throw new Error(`平台 ${platform} 不需要本地账号授权`);
    }

    const partition = this.getPartition(platform);
    const ses = session.fromPartition(partition);

    const win = new BrowserWindow({
      width: 1024,
      height: 740,
      parent: parentWindow || undefined,
      modal: false,
      title: `LumiFetch 拾光 — ${meta.name} 本地账号授权（登录完成后关闭此窗口即可）`,
      backgroundColor: '#0C0D10',
      autoHideMenuBar: true,
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true,
      },
    });

    await win.loadURL(meta.loginUrl);

    await new Promise<void>((resolve) => {
      win.on('closed', () => resolve());
    });

    // Export ONLY this isolated in-app partition's cookies (never reads external system browsers)
    const allCookies = await ses.cookies.get({});
    const allowedDomains = meta.cookieDomains || [];
    const filtered = allCookies.filter((c) => {
      if (!c.domain) return false;
      const d = c.domain.toLowerCase();
      return allowedDomains.length === 0 || allowedDomains.some((ad) => d.endsWith(ad.replace(/^\./, '')));
    });

    const cookieLines = ['# Netscape HTTP Cookie File', '# Exported locally by LumiFetch isolated auth partition'];
    for (const c of filtered) {
      const domain = c.domain || '';
      const includeSub = domain.startsWith('.') ? 'TRUE' : 'FALSE';
      const cookiePath = c.path || '/';
      const secure = c.secure ? 'TRUE' : 'FALSE';
      const expiry = c.expirationDate ? Math.floor(c.expirationDate) : 0;
      cookieLines.push(`${domain}\t${includeSub}\t${cookiePath}\t${secure}\t${expiry}\t${c.name}\t${c.value}`);
    }

    if (filtered.length > 0) {
      fs.writeFileSync(this.getCookiePath(platform), `${cookieLines.join('\n')}\n`, 'utf8');
      const authMeta: AuthMeta = { cookieCount: filtered.length, updatedAt: Date.now() };
      fs.writeFileSync(this.getMetaPath(platform), JSON.stringify(authMeta), 'utf8');
      logger.info('auth', `Saved ${filtered.length} local isolated cookies for ${platform}`);
    }

    return this.listAuthStates().find((s) => s.platform === platform)!;
  }

  async clearPlatformAuth(platform: PlatformId): Promise<PlatformAuthState> {
    const partition = this.getPartition(platform);
    const ses = session.fromPartition(partition);
    await ses.clearStorageData();
    const cookiePath = this.getCookiePath(platform);
    const metaPath = this.getMetaPath(platform);
    if (fs.existsSync(cookiePath)) fs.unlinkSync(cookiePath);
    if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
    logger.info('auth', `Cleared local isolated cookies for ${platform}`);
    return this.listAuthStates().find((s) => s.platform === platform)!;
  }
}
