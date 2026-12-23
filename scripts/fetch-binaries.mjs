/**
 * Downloads official yt-dlp.exe and yt-dlp/FFmpeg-Builds (ffmpeg.exe + ffprobe.exe)
 * into resources/bin/ so LumiFetch runs completely standalone with zero PATH setup.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const binDir = path.join(rootDir, 'resources', 'bin');
fs.mkdirSync(binDir, { recursive: true });

const YTDLP_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';
const FFMPEG_ZIP_URL =
  'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip';

async function downloadFile(url, destPath, label) {
  console.log(`[fetch-binaries] Downloading ${label} from ${url} ...`);
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'LumiFetch-Builder/1.0' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} while downloading ${url}`);
  }
  const total = Number(res.headers.get('content-length') || 0);
  const tmpPath = `${destPath}.download`;
  const writer = fs.createWriteStream(tmpPath);
  const reader = res.body.getReader();
  let received = 0;
  let lastPct = -1;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    writer.write(Buffer.from(value));
    received += value.length;
    if (total > 0) {
      const pct = Math.floor((received / total) * 100);
      if (pct >= lastPct + 10) {
        lastPct = pct;
        console.log(`[fetch-binaries] ${label}: ${pct}% (${(received / 1048576).toFixed(1)} MB)`);
      }
    }
  }
  await new Promise((resolve, reject) => {
    writer.end();
    writer.on('finish', resolve);
    writer.on('error', reject);
  });
  fs.renameSync(tmpPath, destPath);
  console.log(`[fetch-binaries] Saved ${label} -> ${destPath} (${(received / 1048576).toFixed(1)} MB)`);
}

async function ensureYtDlp() {
  const target = path.join(binDir, 'yt-dlp.exe');
  if (fs.existsSync(target) && fs.statSync(target).size > 5_000_000) {
    console.log('[fetch-binaries] yt-dlp.exe already present.');
    return;
  }
  await downloadFile(YTDLP_URL, target, 'yt-dlp.exe');
}

async function ensureFfmpeg() {
  const ffmpegTarget = path.join(binDir, 'ffmpeg.exe');
  const ffprobeTarget = path.join(binDir, 'ffprobe.exe');
  if (
    fs.existsSync(ffmpegTarget) &&
    fs.existsSync(ffprobeTarget) &&
    fs.statSync(ffmpegTarget).size > 20_000_000
  ) {
    console.log('[fetch-binaries] ffmpeg.exe and ffprobe.exe already present.');
    return;
  }

  const zipPath = path.join(binDir, 'ffmpeg-build.zip');
  const extractDir = path.join(binDir, '_ffmpeg_extract');
  if (fs.existsSync(extractDir)) {
    fs.rmSync(extractDir, { recursive: true, force: true });
  }
  await downloadFile(FFMPEG_ZIP_URL, zipPath, 'FFmpeg Win64 GPL Build');

  console.log('[fetch-binaries] Extracting ffmpeg.exe and ffprobe.exe ...');
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Expand-Archive -LiteralPath '${zipPath}' -DestinationPath '${extractDir}' -Force`,
    ],
    { stdio: 'inherit' },
  );

  // Locate bin/ffmpeg.exe and bin/ffprobe.exe inside extracted archive
  function findFile(dir, name) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const hit = findFile(full, name);
        if (hit) return hit;
      } else if (entry.name.toLowerCase() === name) {
        return full;
      }
    }
    return null;
  }

  const foundFfmpeg = findFile(extractDir, 'ffmpeg.exe');
  const foundFfprobe = findFile(extractDir, 'ffprobe.exe');
  if (!foundFfmpeg || !foundFfprobe) {
    throw new Error('Could not find ffmpeg.exe or ffprobe.exe inside downloaded archive');
  }
  fs.copyFileSync(foundFfmpeg, ffmpegTarget);
  fs.copyFileSync(foundFfprobe, ffprobeTarget);

  fs.rmSync(extractDir, { recursive: true, force: true });
  fs.rmSync(zipPath, { force: true });
  console.log('[fetch-binaries] Extracted ffmpeg.exe and ffprobe.exe cleanly.');
}

async function main() {
  await ensureYtDlp();
  await ensureFfmpeg();
  // Quick verification
  const ytVer = execFileSync(path.join(binDir, 'yt-dlp.exe'), ['--version'], {
    encoding: 'utf8',
  }).trim();
  const ffVer = execFileSync(path.join(binDir, 'ffmpeg.exe'), ['-version'], {
    encoding: 'utf8',
  })
    .split('\n')[0]
    .trim();
  const fpVer = execFileSync(path.join(binDir, 'ffprobe.exe'), ['-version'], {
    encoding: 'utf8',
  })
    .split('\n')[0]
    .trim();
  console.log(`[fetch-binaries] Verified:\n  yt-dlp:  ${ytVer}\n  ffmpeg:  ${ffVer}\n  ffprobe: ${fpVer}`);
}

main().catch((err) => {
  console.error('[fetch-binaries] Failed:', err);
  process.exit(1);
});
