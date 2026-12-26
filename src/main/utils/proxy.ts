import { execFileSync } from 'node:child_process';

let cachedProxy: { value: string; expiresAt: number } | null = null;

function normalizeProxyAddress(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^[a-z0-9+.-]+:\/\//i.test(trimmed)) return trimmed;
  // Windows ProxyServer can be "http=127.0.0.1:7890;https=127.0.0.1:7890" or "127.0.0.1:7890"
  if (trimmed.includes('=')) {
    const entries = trimmed.split(';').map((s) => s.trim()).filter(Boolean);
    const pick =
      entries.find((e) => /^https=/i.test(e)) ||
      entries.find((e) => /^http=/i.test(e)) ||
      entries.find((e) => /^socks=/i.test(e)) ||
      entries[0];
    if (!pick) return '';
    const idx = pick.indexOf('=');
    const proto = pick.slice(0, idx).toLowerCase();
    const addr = pick.slice(idx + 1).trim();
    if (!addr) return '';
    if (proto.startsWith('socks')) return `socks5://${addr}`;
    return `http://${addr}`;
  }
  return `http://${trimmed}`;
}

export function getSystemProxyUrl(): string {
  const now = Date.now();
  if (cachedProxy && now < cachedProxy.expiresAt) {
    return cachedProxy.value;
  }

  let detected =
    process.env.HTTPS_PROXY ||
    process.env.HTTP_PROXY ||
    process.env.https_proxy ||
    process.env.http_proxy ||
    '';

  if (!detected && process.platform === 'win32') {
    try {
      const out = execFileSync(
        'reg',
        ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 },
      );
      const enabled = /ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(out);
      if (enabled) {
        const serverMatch = out.match(/ProxyServer\s+REG_SZ\s+([^\r\n]+)/i);
        if (serverMatch?.[1]) {
          detected = normalizeProxyAddress(serverMatch[1]);
        }
      }
    } catch {
      // Ignore registry query failures
    }
  } else if (detected) {
    detected = normalizeProxyAddress(detected);
  }

  cachedProxy = { value: detected, expiresAt: now + 15_000 };
  return detected;
}

export function resolveEffectiveProxyUrl(configuredProxy?: string | null): string {
  const manual = configuredProxy?.trim();
  if (manual) return normalizeProxyAddress(manual);
  return getSystemProxyUrl();
}

export async function smartFetch(input: string, init?: RequestInit): Promise<Response> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron');
    if (electron?.app?.isReady?.() && electron?.net?.fetch) {
      return await electron.net.fetch(input, init);
    }
  } catch {
    // Running outside Electron (CLI test harness)
  }
  return fetch(input, init);
}
