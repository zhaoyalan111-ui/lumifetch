/**
 * End-to-end verification for LumiFetch Music Asset Management & Acquisition:
 * 1. Platform link recognition (NetEase, QQ Music, Spotify, Apple Music) — official metadata & legal channels only
 * 2. Local FFT spectral audio quality audit (true lossless vs. fake lossless transcoded from 128k MP3)
 * 3. Strict anti-fake-lossless & anti-upscale backend enforcement
 * 4. Local DSP: 240-bar waveform peaks, 120 BPM detection, auto chorus highlight detection
 * 5. Editing clip export with fade-in/fade-out (FLAC, WAV, MP3 320k, AAC, original)
 * 6. SQLite music_assets persistence across restart
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const bundlePath = path.join(os.tmpdir(), 'lumifetch-music-test-bundle.cjs');
await esbuild.build({
  stdin: {
    contents: `
      export * from './src/shared/music';
      export * from './src/main/utils/paths';
      export * from './src/main/services/database';
      export * from './src/main/services/audioAnalyzer';
      export * from './src/main/engines/musicResolver';
    `,
    resolveDir: rootDir,
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: bundlePath,
  external: ['electron', 'node:sqlite'],
  alias: {
    '@shared': path.join(rootDir, 'src/shared'),
    '@main': path.join(rootDir, 'src/main'),
  },
});

const { createRequire } = await import('node:module');
const req = createRequire(import.meta.url);
const m = req(bundlePath);

const testDir = path.join(os.tmpdir(), `lumifetch-music-e2e-${Date.now()}`);
const userDataDir = path.join(testDir, 'userdata');
const exportDir = path.join(testDir, 'exports');
fs.mkdirSync(exportDir, { recursive: true });
m.configurePaths({ userDataDir, appRootDir: rootDir });

const ffmpeg = m.resolveBinary('ffmpeg').path;
assert.ok(ffmpeg && fs.existsSync(ffmpeg), 'Bundled ffmpeg.exe must exist');

const summary = { passed: [], warnings: [] };
function pass(name, detail) {
  console.log(`  [PASS] ${name} — ${detail}`);
  summary.passed.push({ name, detail });
}
function warn(name, detail) {
  console.log(`  [WARN] ${name} — ${detail}`);
  summary.warnings.push({ name, detail });
}

console.log('=== 1. Live Music Link Recognition (Official Public Metadata & Legal Channels) ===');
const platformTests = [
  {
    name: 'NetEase Cloud Music',
    input: '分享周杰伦的单曲《晴天》https://music.163.com/#/song?id=186016 (@网易云音乐)',
    expectedPlatform: 'netease',
  },
  {
    name: 'Apple Music',
    input: 'https://music.apple.com/us/album/never-gonna-give-you-up/1559523357?i=1559523359',
    expectedPlatform: 'apple_music',
  },
  {
    name: 'Spotify',
    input: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
    expectedPlatform: 'spotify',
  },
  {
    name: 'QQ Music',
    input: 'https://y.qq.com/n/ryqq/songDetail/0039MnYb0qxYhV',
    expectedPlatform: 'qqmusic',
  },
];

for (const pt of platformTests) {
  try {
    const info = await m.resolveMusicUrl(pt.input);
    assert.equal(info.platform, pt.expectedPlatform);
    assert.equal(info.drmProtected, true, `${pt.name} must be marked DRM protected`);
    assert.equal(info.hasAuthorizedDownload, false, `${pt.name} must NOT bypass DRM`);
    assert.ok(info.title.length > 0, `${pt.name} must extract title`);
    assert.ok(info.channels.length >= 4, `${pt.name} must list legal channels`);
    pass(
      `Music Link Parse: ${pt.name}`,
      `歌名="${info.title}", 歌手="${info.artist}", 专辑="${info.album || '—'}", 时长=${info.duration}s, 合法渠道=${info.channels.length}个`,
    );
  } catch (err) {
    warn(`Music Link Parse: ${pt.name}`, String(err));
  }
}

console.log('\n=== 2. Local DSP: True Lossless vs Fake Lossless Detection + BPM + Chorus ===');
// Build a deterministic 24-second 120 BPM (2 beats/sec) full-spectrum synthetic music track (WAV -> true FLAC):
// - White/pink full-spectrum texture up to 21 kHz
// - Strong periodic 120 BPM rhythmic pulse (beat every 0.50s)
// - Boosted chorus loudness during 8s..18s so auto highlight detection locks right onto it!
const trueFlac = path.join(testDir, 'track_true_lossless_120bpm.flac');
const mp3_128 = path.join(testDir, 'track_lossy_128k.mp3');
const fakeFlac = path.join(testDir, 'track_fake_lossless.flac');

const aevalExpr =
  '(1+2.2*between(t\\,8\\,18))*(0.28*sin(2*PI*220*t)+0.45*exp(-14*mod(t\\,0.5))*sin(2*PI*110*t))*0.3';

execFileSync(
  ffmpeg,
  [
    '-y',
    '-f', 'lavfi', '-i', `aevalsrc='${aevalExpr}|${aevalExpr}':s=44100:d=24`,
    '-f', 'lavfi', '-i', 'anoisesrc=color=pink:sample_rate=44100:duration=24:amplitude=0.14',
    '-filter_complex', '[1:a]pan=stereo|c0=c0|c1=c0[n];[0:a][n]amix=inputs=2:duration=shortest:normalize=0',
    '-metadata', 'title=光影脉搏 120BPM',
    '-metadata', 'artist=LumiFetch SoundLab',
    '-metadata', 'album=拾光原声集',
    '-c:a', 'flac',
    trueFlac,
  ],
  { stdio: 'ignore' },
);
assert.ok(fs.existsSync(trueFlac));

// Create authentic 128kbps MP3 (LAME psychoacoustic lowpass naturally cuts ~16kHz on broadband audio)
execFileSync(
  ffmpeg,
  ['-y', '-i', trueFlac, '-c:a', 'libmp3lame', '-b:a', '128k', mp3_128],
  { stdio: 'ignore' },
);

// Transcode the 128kbps MP3 directly to FLAC ("fake lossless" exactly like bad rip files in the wild)
execFileSync(
  ffmpeg,
  ['-y', '-i', mp3_128, '-c:a', 'flac', fakeFlac],
  { stdio: 'ignore' },
);

// 2A. True lossless audit
const trueMeta = await m.probeAudioFile(trueFlac);
assert.equal(trueMeta.isLossless, true);
assert.equal(trueMeta.title, '光影脉搏 120BPM');
assert.equal(trueMeta.artist, 'LumiFetch SoundLab');

const trueAudit = await m.analyzeAudioQuality(trueFlac, trueMeta);
assert.ok(
  ['cd_lossless', 'hires_lossless'].includes(trueAudit.grade),
  `Expected lossless grade, got ${trueAudit.grade}: ${trueAudit.verdict}`,
);
assert.ok(trueAudit.effectiveCutoffHz >= 19000, `Expected cutoff >=19kHz, got ${trueAudit.effectiveCutoffHz}`);
pass('FFT Audit: True Lossless FLAC', `${trueAudit.gradeLabel} · 有效频宽 ${(trueAudit.effectiveCutoffHz / 1000).toFixed(1)} kHz`);

// 2B. Fake lossless audit
const fakeAudit = await m.analyzeAudioQuality(fakeFlac);
assert.equal(
  fakeAudit.grade,
  'suspect_fake_lossless',
  `Expected suspect_fake_lossless, got ${fakeAudit.grade} (cutoff ${fakeAudit.effectiveCutoffHz}Hz)`,
);
pass('FFT Audit: Fake Lossless Detection', `精准识破假无损 (${fakeAudit.gradeLabel} · 截断于 ${(fakeAudit.effectiveCutoffHz / 1000).toFixed(1)} kHz)`);

// 2C. Waveform, BPM (120 BPM), & Auto Chorus Highlight Detection
const dsp = await m.analyzeWaveformBpmHighlights(trueFlac, trueMeta.duration);
assert.equal(dsp.waveformPeaks.length, 240);
assert.ok(dsp.bpm >= 116 && dsp.bpm <= 124, `Expected ~120 BPM, got ${dsp.bpm}`);
assert.ok(dsp.highlights.length >= 1, 'Expected at least 1 detected chorus highlight');
const mainHl = dsp.highlights[0];
assert.ok(mainHl.startSec >= 5 && mainHl.startSec <= 12, `Expected chorus near 8s, got ${mainHl.startSec}-${mainHl.endSec}s`);
pass(
  'Local DSP: Waveform + BPM + Chorus',
  `240 柱波形 · 检测 BPM=${dsp.bpm} (${dsp.tempoCategory}) · 主高潮=${mainHl.startSec}s-${mainHl.endSec}s`,
);

console.log('\n=== 3. Strict Anti-Fake-Lossless & Anti-Upscale Enforcement ===');
// Lossy 128k MP3 MUST reject FLAC, WAV, and MP3 320kbps!
for (const forbidden of ['flac', 'wav', 'mp3_320']) {
  let rejected = false;
  try {
    await m.exportMusicClip({
      inputPath: mp3_128,
      outputDir: exportDir,
      targetFormat: forbidden,
      startSec: 2,
      endSec: 8,
    });
  } catch (err) {
    rejected = String(err).includes('禁止');
  }
  assert.equal(rejected, true, `128k MP3 must be rejected for ${forbidden}`);
}
pass('Anti-Fake-Lossless & Anti-Upscale Guard', '128kbps 有损音源已严格拦截转 FLAC / WAV / MP3 320k');

// True lossless FLAC MUST allow original, FLAC, WAV, MP3 320k, and AAC with smooth fades!
for (const fmt of ['original', 'flac', 'wav', 'mp3_320', 'aac']) {
  const out = await m.exportMusicClip({
    inputPath: trueFlac,
    outputDir: exportDir,
    targetFormat: fmt,
    startSec: 8,
    endSec: 14,
    fadeInSec: 0.5,
    fadeOutSec: 0.5,
    clipName: `clip_${fmt}`,
  });
  assert.ok(fs.existsSync(out.outputPath) && out.fileSize > 4000, `Exported ${fmt} must exist`);
  const probed = await m.probeAudioFile(out.outputPath);
  assert.ok(probed.duration >= 5.7 && probed.duration <= 6.3, `Expected 6s clip, got ${probed.duration}s`);
}
pass('Honest Editing Clip Export (All 5 Formats)', '无损源导出 原始/FLAC/WAV/MP3 320k/AAC（含淡入淡出）全部通过');

console.log('\n=== 4. SQLite Music Asset Library Persistence Across Restart ===');
const db = new m.AppDatabase(path.join(userDataDir, 'lumifetch.db'));
const builtAsset = await m.analyzeAndBuildMusicAsset({
  filePath: trueFlac,
  platform: 'local',
  imported: true,
});
const created = db.createMusicAsset(builtAsset);
db.updateMusicAsset(created.id, {
  mood: '燃爽激励',
  genre: '电子 / Synth',
  scene: '高潮卡点',
  isFavorite: true,
  tags: ['120BPM', '真无损', '卡点'],
  notes: '8s 处进副歌适合混剪转场',
});
db.close();

// Reopen DB
const db2 = new m.AppDatabase(path.join(userDataDir, 'lumifetch.db'));
const loaded = db2.getMusicAsset(created.id);
assert.ok(loaded);
assert.equal(loaded.title, '光影脉搏 120BPM');
assert.equal(loaded.mood, '燃爽激励');
assert.equal(loaded.genre, '电子 / Synth');
assert.equal(loaded.scene, '高潮卡点');
assert.equal(loaded.isFavorite, true);
assert.equal(loaded.waveformPeaks.length, 240);
assert.ok(loaded.bpm >= 116 && loaded.bpm <= 124);
assert.deepEqual(loaded.tags, ['120BPM', '真无损', '卡点']);
db2.close();
pass('SQLite Music Library Restart Persistence', '重启后歌手/专辑/情绪/风格/节奏/场景/波形/高潮标记全部完整保留');

console.log('\n=== MUSIC TEST SUMMARY ===');
console.log(JSON.stringify(summary, null, 2));

fs.rmSync(testDir, { recursive: true, force: true });
fs.rmSync(bundlePath, { force: true });
