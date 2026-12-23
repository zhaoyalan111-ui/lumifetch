/**
 * Launches the real built Electron app against an isolated seeded userData directory,
 * captures screenshots of all key views in both Dark and Light themes,
 * and checks for runtime console errors and viewport overflow.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = process.argv[2] || path.join(os.tmpdir(), 'lumifetch-visual-audit');
const seedDir = path.join(os.tmpdir(), `lumifetch-audit-userdata-${Date.now()}`);
const sampleMediaDir = path.join(seedDir, 'samples');
const thumbDir = path.join(seedDir, 'thumbnails');
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(sampleMediaDir, { recursive: true });
fs.mkdirSync(thumbDir, { recursive: true });

const ffmpeg = path.join(rootDir, 'resources', 'bin', 'ffmpeg.exe');

// Create two crisp local test MP4 videos + thumbnails for visual inspection of Library / Toolbox
const clip1 = path.join(sampleMediaDir, '城市延时摄影_4K参考.mp4');
const clip2 = path.join(sampleMediaDir, '镜头语言拆解_运镜示例.mp4');
const thumb1 = path.join(thumbDir, 'seed-1.jpg');
const thumb2 = path.join(thumbDir, 'seed-2.jpg');

execFileSync(
  ffmpeg,
  [
    '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=4',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
    clip1,
  ],
  { stdio: 'ignore' },
);
execFileSync(
  ffmpeg,
  [
    '-y',
    '-f', 'lavfi', '-i', 'smptebars=size=1280x720:rate=60:duration=3',
    '-f', 'lavfi', '-i', 'sine=frequency=523:duration=3',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
    clip2,
  ],
  { stdio: 'ignore' },
);
execFileSync(ffmpeg, ['-y', '-ss', '1', '-i', clip1, '-frames:v', '1', '-q:v', '2', thumb1], { stdio: 'ignore' });
execFileSync(ffmpeg, ['-y', '-ss', '1', '-i', clip2, '-frames:v', '1', '-q:v', '2', thumb2], { stdio: 'ignore' });

// Seed isolated SQLite DB so UI renders realistic populated views
const dbPath = path.join(seedDir, 'lumifetch.db');
const db = new DatabaseSync(dbPath);
db.exec(`
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, color TEXT NOT NULL DEFAULT '#F2A227', sort_order INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT NOT NULL DEFAULT '', platform TEXT NOT NULL DEFAULT 'other',
    source_url TEXT NOT NULL DEFAULT '', video_id TEXT NOT NULL DEFAULT '', file_path TEXT NOT NULL,
    thumb_path TEXT NOT NULL DEFAULT '', cover_path TEXT NOT NULL DEFAULT '', subtitle_paths_json TEXT NOT NULL DEFAULT '[]',
    duration REAL NOT NULL DEFAULT 0, width INTEGER NOT NULL DEFAULT 0, height INTEGER NOT NULL DEFAULT 0,
    resolution_label TEXT NOT NULL DEFAULT '', fps REAL NOT NULL DEFAULT 0, vcodec TEXT NOT NULL DEFAULT '',
    acodec TEXT NOT NULL DEFAULT '', bitrate INTEGER NOT NULL DEFAULT 0, file_size INTEGER NOT NULL DEFAULT 0,
    quality_mode TEXT NOT NULL DEFAULT 'original', is_favorite INTEGER NOT NULL DEFAULT 0,
    category_id TEXT REFERENCES categories(id) ON DELETE SET NULL, tags_json TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '', imported INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS download_tasks (
    id TEXT PRIMARY KEY, url TEXT NOT NULL, canonical_url TEXT NOT NULL DEFAULT '', platform TEXT NOT NULL DEFAULT 'other',
    video_id TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', author TEXT NOT NULL DEFAULT '',
    thumbnail_url TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'queued', phase_text TEXT NOT NULL DEFAULT '等待下载',
    progress REAL NOT NULL DEFAULT 0, speed_bps REAL NOT NULL DEFAULT 0, eta_seconds REAL,
    downloaded_bytes INTEGER NOT NULL DEFAULT 0, total_bytes INTEGER, quality_label TEXT NOT NULL DEFAULT '最高画质',
    format_id TEXT NOT NULL DEFAULT 'best', quality_mode TEXT NOT NULL DEFAULT 'original',
    download_cover INTEGER NOT NULL DEFAULT 1, download_subtitles INTEGER NOT NULL DEFAULT 1,
    output_dir TEXT NOT NULL DEFAULT '', output_path TEXT NOT NULL DEFAULT '', error_message TEXT NOT NULL DEFAULT '',
    error_detail TEXT NOT NULL DEFAULT '', retry_count INTEGER NOT NULL DEFAULT 0, max_retries INTEGER NOT NULL DEFAULT 2,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, completed_at INTEGER, asset_id TEXT
  );
  CREATE TABLE IF NOT EXISTS music_assets (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, artist TEXT NOT NULL DEFAULT '', album TEXT NOT NULL DEFAULT '',
    platform TEXT NOT NULL DEFAULT 'local', source_url TEXT NOT NULL DEFAULT '', track_id TEXT NOT NULL DEFAULT '',
    file_path TEXT NOT NULL, cover_path TEXT NOT NULL DEFAULT '', duration REAL NOT NULL DEFAULT 0,
    file_size INTEGER NOT NULL DEFAULT 0, codec TEXT NOT NULL DEFAULT '', container TEXT NOT NULL DEFAULT '',
    sample_rate INTEGER NOT NULL DEFAULT 0, bit_depth INTEGER NOT NULL DEFAULT 0, channels INTEGER NOT NULL DEFAULT 2,
    bitrate_kbps INTEGER NOT NULL DEFAULT 0, is_lossless INTEGER NOT NULL DEFAULT 0, quality_grade TEXT NOT NULL DEFAULT 'unknown',
    quality_verdict TEXT NOT NULL DEFAULT '', effective_cutoff_hz INTEGER NOT NULL DEFAULT 0, bpm INTEGER NOT NULL DEFAULT 0,
    tempo_category TEXT NOT NULL DEFAULT 'unknown', waveform_peaks_json TEXT NOT NULL DEFAULT '[]',
    highlights_json TEXT NOT NULL DEFAULT '[]', mood TEXT NOT NULL DEFAULT '', genre TEXT NOT NULL DEFAULT '',
    scene TEXT NOT NULL DEFAULT '', tags_json TEXT NOT NULL DEFAULT '[]', is_favorite INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '', imported INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  );
`);

db.prepare('INSERT INTO categories VALUES (?, ?, ?, ?)').run('cat-ref', '镜头参考', '#F2A227', 1);
db.prepare('INSERT INTO categories VALUES (?, ?, ?, ?)').run('cat-edit', '剪辑素材', '#38BDF8', 2);
db.prepare('INSERT INTO categories VALUES (?, ?, ?, ?)').run('cat-ai', 'AI 分镜分析', '#F472B6', 3);

const now = Date.now();
const s1 = fs.statSync(clip1).size;
const s2 = fs.statSync(clip2).size;

db.prepare(
  `INSERT INTO assets VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
).run(
  'seed-1',
  '【摄影拉片】现代都市夜景光影与延时节奏参考',
  '拾光影像实验室',
  'bilibili',
  'https://www.bilibili.com/video/BV1xx411c7mD',
  'BV1xx411c7mD',
  clip1,
  thumb1,
  '',
  '[]',
  4,
  1280,
  720,
  '1080P',
  30,
  'h264',
  'aac',
  2400000,
  s1,
  'compatible',
  1,
  'cat-ref',
  JSON.stringify(['B站', '夜景', '剪辑参考']),
  '黄金 3 秒开场光影对比强烈',
  0,
  now - 3600_000,
);

db.prepare(
  `INSERT INTO assets VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
).run(
  'seed-2',
  '抖音高燃快剪转场与分镜运镜示范 60FPS',
  '视觉创作笔记',
  'douyin',
  'https://www.douyin.com/video/7321234567890123456',
  '7321234567890123456',
  clip2,
  thumb2,
  '',
  '[]',
  3,
  1280,
  720,
  '720P',
  60,
  'h264',
  'aac',
  3100000,
  s2,
  'original',
  0,
  'cat-ai',
  JSON.stringify(['抖音', '转场', '60fps']),
  '',
  0,
  now - 7200_000,
);

db.prepare(
  `INSERT INTO download_tasks VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
).run(
  'task-seed-1',
  'https://www.bilibili.com/video/BV1xx411c7mD',
  'https://www.bilibili.com/video/BV1xx411c7mD',
  'bilibili',
  'BV1xx411c7mD',
  '【摄影拉片】现代都市夜景光影与延时节奏参考',
  '拾光影像实验室',
  '',
  'completed',
  '已完成',
  100,
  0,
  0,
  s1,
  s1,
  '1080P',
  'best',
  'compatible',
  1,
  1,
  sampleMediaDir,
  clip1,
  '',
  '',
  0,
  2,
  now - 3600_000,
  now - 3590_000,
  now - 3590_000,
  'seed-1',
);

// Seed two realistic music tracks for visual inspection of Music Library (FLAC lossless + MP3 320k)
const musicFlac = path.join(sampleMediaDir, '拾光序曲_124BPM.flac');
execFileSync(
  ffmpeg,
  ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12', '-c:a', 'flac', musicFlac],
  { stdio: 'ignore' },
);
const mSize = fs.statSync(musicFlac).size;
const peaks = Array.from({ length: 240 }, (_, i) => {
  const t = i / 240;
  const chorus = t > 0.32 && t < 0.72 ? 0.42 : 0.0;
  return Number(Math.min(1, Math.max(0.12, 0.25 + chorus + 0.25 * Math.abs(Math.sin(i * 0.27)))).toFixed(3));
});
db.prepare(
  `INSERT INTO music_assets VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
).run(
  'music-1', 'Midnight Horizon (Original Mix)', 'Aurora Synth', 'Nocturne Vol. 2', 'local', '', '',
  musicFlac, thumb1, 186, mSize, 'flac', 'flac', 48000, 24, 2, 1620, 1,
  'hires_lossless', '原生无损 FLAC（48 kHz / 24-bit / 1620 kbps），高频频谱延展自然（实测有效频宽约 21.6 kHz）。',
  21600, 124, 'upbeat', JSON.stringify(peaks),
  JSON.stringify([{ id: 'h1', label: '主高潮 / 副歌段', startSec: 60, endSec: 96, energyScore: 0.96, isAuto: true }]),
  '科技未来', '电子 / Synth', '产品展示', JSON.stringify(['Hi-Res', '卡点', '科技感']), 1, '', 1, now - 1800_000,
);
db.prepare(
  `INSERT INTO music_assets VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
).run(
  'music-2', '午后微风与咖啡馆 Lo-Fi', '暖光白噪音', '城市慢生活', 'local', '', '',
  musicFlac, thumb2, 142, Math.round(mSize * 0.6), 'mp3', 'mp3', 44100, 16, 2, 320, 0,
  'high_lossy', 'MP3 有损编码（320 kbps · 44.1 kHz），实测频谱截止约 19.4 kHz，保留原文件即可，请勿转无损。',
  19400, 84, 'slow', JSON.stringify(peaks.map((v) => Number((v * 0.72).toFixed(3)))),
  JSON.stringify([{ id: 'h2', label: '舒缓主旋律', startSec: 32, endSec: 62, energyScore: 0.85, isAuto: true }]),
  '治愈温暖', 'Lo-Fi / Chill', 'Vlog 叙事', JSON.stringify(['320k', '轻音乐']), 0, '', 1, now - 5400_000,
);
db.close();

// Launch real Electron executable
const electronExe = path.join(rootDir, 'node_modules', 'electron', 'dist', 'electron.exe');
const run = spawnSync(electronExe, [rootDir, `--user-data-dir=${seedDir}`], {
  env: {
    ...process.env,
    LUMIFETCH_VISUAL_AUDIT_DIR: outDir,
  },
  encoding: 'utf8',
  timeout: 45000,
});

console.log('[visual-audit] Electron exit code:', run.status);
if (run.stderr?.trim()) console.log('[visual-audit] stderr:', run.stderr.trim().slice(0, 400));

const reportFile = path.join(outDir, 'audit-report.json');
if (fs.existsSync(reportFile)) {
  console.log('[visual-audit] Report:', fs.readFileSync(reportFile, 'utf8'));
} else {
  console.error('[visual-audit] Missing audit-report.json!');
  process.exit(1);
}

const pngs = fs.readdirSync(outDir).filter((f) => f.endsWith('.png')).sort();
console.log('[visual-audit] Captured screenshots:', pngs.join(', '));
fs.rmSync(seedDir, { recursive: true, force: true });
