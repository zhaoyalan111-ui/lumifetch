let mediaBaseUrl = '';

export function setMediaBaseUrl(url: string) {
  mediaBaseUrl = url || '';
}

export function toMediaUrl(filePath: string | null | undefined): string {
  if (!filePath) return '';
  return `lumi-media://local?path=${encodeURIComponent(filePath)}`;
}

/**
 * Returns a loopback HTTP/1.1 byte-range URL for <audio> and <video> playback
 * (falls back to lumi-media:// if loopback server isn't ready yet).
 */
export function toStreamUrl(filePath: string | null | undefined): string {
  if (!filePath) return '';
  if (mediaBaseUrl) {
    return `${mediaBaseUrl}&path=${encodeURIComponent(filePath)}`;
  }
  return toMediaUrl(filePath);
}

export function formatSpeed(bps: number | null | undefined): string {
  if (!bps || bps <= 0 || !Number.isFinite(bps)) return '—';
  if (bps >= 1024 * 1024) {
    return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
  }
  return `${Math.max(1, Math.round(bps / 1024))} KB/s`;
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds == null || seconds < 0 || !Number.isFinite(seconds)) return '—';
  const s = Math.round(seconds);
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `${m} 分 ${rem} 秒`;
  const h = Math.floor(m / 60);
  return `${h} 时 ${m % 60} 分`;
}

export function formatDateTime(ts: number): string {
  if (!ts) return '—';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatRelativeDate(ts: number): string {
  const diff = Date.now() - ts;
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs} 小时前`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days} 天前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
