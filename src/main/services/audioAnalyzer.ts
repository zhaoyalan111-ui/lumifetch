import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  classifyTempo,
  computeAllowedAudioFormats,
  isLosslessAudioCodec,
  type AudioFormatTarget,
  type AudioHighlightSegment,
  type AudioQualityAudit,
  type AudioQualityGrade,
  type TempoCategory,
} from '@shared/music';
import { ensureUniqueFilePath, resolveBinary, sanitizeFilename } from '../utils/paths';
import { execBinary } from '../utils/process';

export interface AudioFileMetadata {
  title: string;
  artist: string;
  album: string;
  genre: string;
  duration: number;
  fileSize: number;
  codec: string;
  container: string;
  sampleRate: number;
  bitDepth: number;
  channels: number;
  bitrateKbps: number;
  isLossless: boolean;
  hasEmbeddedCover: boolean;
}

function inferBitDepth(sampleFmt?: string, rawBits?: number, bitsPerSample?: number): number {
  if (rawBits && rawBits > 0) return rawBits;
  if (bitsPerSample && bitsPerSample > 0) return bitsPerSample;
  const f = (sampleFmt || '').toLowerCase();
  if (f.includes('32') || f.includes('flt')) return 32;
  if (f.includes('24')) return 24;
  if (f.includes('16')) return 16;
  if (f.includes('u8')) return 8;
  return 0;
}

export async function probeAudioFile(filePath: string): Promise<AudioFileMetadata> {
  const ffprobe = resolveBinary('ffprobe');
  if (!ffprobe.available) {
    throw new Error('未检测到 ffprobe 组件，无法解析音频参数。');
  }

  const res = await execBinary(
    ffprobe.path,
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { timeoutMs: 25000 },
  );
  if (res.code !== 0 || !res.stdout.trim()) {
    throw new Error(`无法读取音频参数：${res.stderr.trim() || '文件可能损坏或格式不受支持'}`);
  }

  const data = JSON.parse(res.stdout) as {
    format?: {
      format_name?: string;
      duration?: string;
      size?: string;
      bit_rate?: string;
      tags?: Record<string, string>;
    };
    streams?: Array<Record<string, unknown>>;
  };

  const streams = data.streams || [];
  const audio = streams.find((s) => s.codec_type === 'audio');
  if (!audio) {
    throw new Error('文件中未包含有效音频轨。');
  }
  const hasEmbeddedCover = streams.some(
    (s) => s.codec_type === 'video' && (s.disposition as Record<string, number> | undefined)?.attached_pic === 1,
  );

  // Merge tags from format and audio stream (case-insensitive)
  const rawTags: Record<string, string> = {};
  for (const src of [data.format?.tags, audio.tags as Record<string, string> | undefined]) {
    if (!src) continue;
    for (const [k, v] of Object.entries(src)) {
      rawTags[k.toLowerCase()] = String(v || '').trim();
    }
  }

  const codec = String(audio.codec_name || '').toLowerCase();
  const ext = path.extname(filePath).slice(1).toLowerCase();
  const container = (data.format?.format_name || ext).split(',')[0].toLowerCase();
  const sampleRate = Number(audio.sample_rate || 0);
  const channels = Number(audio.channels || 2);
  const isLossless = isLosslessAudioCodec(codec, ext);
  const bitDepth = isLossless
    ? inferBitDepth(
        String(audio.sample_fmt || ''),
        Number(audio.bits_per_raw_sample || 0),
        Number(audio.bits_per_sample || 0),
      )
    : 0;
  const rawBitrate = Number(audio.bit_rate || data.format?.bit_rate || 0);
  const bitrateKbps = rawBitrate > 0 ? Math.round(rawBitrate / 1000) : 0;
  const statSize = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;

  return {
    title: rawTags.title || path.basename(filePath, path.extname(filePath)),
    artist: rawTags.artist || rawTags.album_artist || rawTags.composer || '未知歌手',
    album: rawTags.album || '',
    genre: rawTags.genre || '',
    duration: Number(data.format?.duration || audio.duration || 0),
    fileSize: Number(data.format?.size || statSize),
    codec,
    container,
    sampleRate,
    bitDepth,
    channels,
    bitrateKbps,
    isLossless,
    hasEmbeddedCover,
  };
}

export async function extractEmbeddedCover(filePath: string, outJpgPath: string): Promise<string> {
  const ffmpeg = resolveBinary('ffmpeg');
  if (!ffmpeg.available) return '';
  fs.mkdirSync(path.dirname(outJpgPath), { recursive: true });
  const res = await execBinary(
    ffmpeg.path,
    ['-y', '-i', filePath, '-an', '-map', '0:v:0', '-frames:v', '1', '-q:v', '2', outJpgPath],
    { timeoutMs: 15000 },
  );
  return res.code === 0 && fs.existsSync(outJpgPath) && fs.statSync(outJpgPath).size > 500 ? outJpgPath : '';
}

function decodeMonoPcmFloat32(
  filePath: string,
  sampleRate: number,
  options: { startSec?: number; durationSec?: number } = {},
): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const ffmpeg = resolveBinary('ffmpeg');
    if (!ffmpeg.available) {
      reject(new Error('缺少 FFmpeg 组件'));
      return;
    }
    const args: string[] = ['-v', 'error'];
    if (options.startSec && options.startSec > 0) {
      args.push('-ss', options.startSec.toFixed(2));
    }
    args.push('-i', filePath);
    if (options.durationSec && options.durationSec > 0) {
      args.push('-t', options.durationSec.toFixed(2));
    }
    args.push('-vn', '-ac', '1', '-ar', String(sampleRate), '-f', 'f32le', 'pipe:1');

    const child = spawn(ffmpeg.path, args, { windowsHide: true });
    const chunks: Buffer[] = [];
    let totalLen = 0;

    child.stdout.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      totalLen += chunk.length;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0 && totalLen === 0) {
        reject(new Error(`解码音频 PCM 失败（退出码 ${code}）`));
        return;
      }
      const merged = Buffer.concat(chunks, totalLen);
      const count = Math.floor(merged.byteLength / 4);
      const out = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        out[i] = merged.readFloatLE(i * 4);
      }
      resolve(out);
    });
  });
}

/** In-place Radix-2 Cooley-Tukey FFT (N must be power of 2). */
function fftRadix2(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = (-2 * Math.PI) / size;
    for (let i = 0; i < n; i += size) {
      for (let k = 0; k < half; k++) {
        const angle = step * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const idx1 = i + k;
        const idx2 = idx1 + half;
        const tre = wr * re[idx2] - wi * im[idx2];
        const tim = wr * im[idx2] + wi * re[idx2];
        re[idx2] = re[idx1] - tre;
        im[idx2] = im[idx1] - tim;
        re[idx1] += tre;
        im[idx1] += tim;
      }
    }
  }
}

/**
 * Local scientific spectral cutoff analyzer:
 * Measures average spectrum energy up to Nyquist (22.05 kHz at 44.1 kHz) to detect
 * genuine lossless audio vs. fake lossless transcoded from low-bitrate lossy files.
 */
export async function analyzeAudioQuality(filePath: string, preProbed?: AudioFileMetadata): Promise<AudioQualityAudit> {
  const meta = preProbed || (await probeAudioFile(filePath));
  const analyzeRate = 44100;
  const fftSize = 2048;
  const halfBins = fftSize >> 1;

  // Sample 3 short windows across the track (20%, 50%, 75%)
  const dur = Math.max(1, meta.duration);
  const windowStarts =
    dur > 18 ? [dur * 0.2, dur * 0.5, dur * 0.75] : [Math.max(0, dur * 0.25)];
  const windowLen = Math.min(3.0, Math.max(0.8, dur * 0.4));

  const powerSum = new Float64Array(halfBins);
  let frameCount = 0;

  const hann = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);

  for (const start of windowStarts) {
    try {
      const pcm = await decodeMonoPcmFloat32(filePath, analyzeRate, {
        startSec: start,
        durationSec: windowLen,
      });
      const hop = fftSize;
      for (let off = 0; off + fftSize <= pcm.length; off += hop) {
        let energy = 0;
        for (let i = 0; i < fftSize; i++) {
          const v = pcm[off + i] * hann[i];
          re[i] = v;
          im[i] = 0;
          energy += v * v;
        }
        if (energy < 1e-6) continue; // skip silent frames
        fftRadix2(re, im);
        for (let b = 0; b < halfBins; b++) {
          powerSum[b] += re[b] * re[b] + im[b] * im[b];
        }
        frameCount++;
      }
    } catch {
      // ignore window read errors
    }
  }

  let effectiveCutoffHz = Math.min(22050, Math.floor((meta.sampleRate || 44100) / 2));
  let highFreqRatio16k = 0;
  let highFreqRatio19k = 0;
  let hasBrickwallDrop = false;

  if (frameCount > 0) {
    const hzPerBin = analyzeRate / fftSize;
    const avgDb = (loHz: number, hiHz: number) => {
      const b0 = Math.max(1, Math.floor(loHz / hzPerBin));
      const b1 = Math.min(halfBins - 1, Math.ceil(hiHz / hzPerBin));
      let sum = 0;
      let cnt = 0;
      for (let b = b0; b <= b1; b++) {
        sum += powerSum[b] / frameCount;
        cnt++;
      }
      const mean = cnt > 0 ? sum / cnt : 1e-12;
      return 10 * Math.log10(Math.max(mean, 1e-12));
    };

    const refPeakDb = Math.max(
      avgDb(120, 1000),
      avgDb(1000, 6000),
      avgDb(6000, 12000),
    );
    const band12_15 = avgDb(12000, 15200);
    const band16_18 = avgDb(16200, 18500);
    const band17_20 = avgDb(17400, 20400);
    const band19_21 = avgDb(19000, 21200);

    // Relative ratios normalized 0..1 compared to main audible signal
    highFreqRatio16k = Math.max(0, Math.min(1, (band16_18 - (refPeakDb - 60)) / 48));
    highFreqRatio19k = Math.max(0, Math.min(1, (band19_21 - (refPeakDb - 60)) / 48));

    // Walk downward in 400Hz bands from 21.6kHz to find highest sustained active frequency
    let detected = 8000;
    for (let hz = 21600; hz >= 8000; hz -= 400) {
      const bandDb = avgDb(hz - 400, hz);
      if (bandDb >= refPeakDb - 44) {
        detected = hz;
        break;
      }
    }
    effectiveCutoffHz = detected;

    // Sharp brickwall check: strong signal at 12-15.2kHz yet steep >18dB cliff drop into 17.4-20.4kHz
    if (
      band12_15 > refPeakDb - 36 &&
      band12_15 - band17_20 > 18 &&
      band17_20 < refPeakDb - 44 &&
      detected <= 17600
    ) {
      hasBrickwallDrop = true;
    }
  }

  let grade: AudioQualityGrade = 'unknown';
  let gradeLabel = '音质未知';
  let verdict = '';

  const srKhz = meta.sampleRate ? `${(meta.sampleRate / 1000).toFixed(meta.sampleRate % 1000 === 0 ? 0 : 1)} kHz` : '未知采样率';
  const depthTag = meta.bitDepth ? `${meta.bitDepth}-bit` : '';

  if (meta.isLossless) {
    if (hasBrickwallDrop) {
      grade = 'suspect_fake_lossless';
      gradeLabel = '疑似假无损';
      verdict = `容器为无损 ${meta.codec.toUpperCase()}（${srKhz} ${depthTag}），但频谱在约 ${(effectiveCutoffHz / 1000).toFixed(1)} kHz 处出现明显低通截断，疑似由低码率有损音源转码而来。`;
    } else if (meta.sampleRate > 48000 || meta.bitDepth >= 24) {
      grade = 'hires_lossless';
      gradeLabel = 'Hi-Res 真无损';
      verdict = `原生无损 ${meta.codec.toUpperCase()}（${srKhz} / ${depthTag || '高解析'} / ${meta.bitrateKbps} kbps），高频频谱延展自然（实测有效频宽约 ${(effectiveCutoffHz / 1000).toFixed(1)} kHz）。`;
    } else {
      grade = 'cd_lossless';
      gradeLabel = 'CD 级真无损';
      verdict = `原生无损 ${meta.codec.toUpperCase()}（${srKhz} / ${depthTag || '16-bit'} / ${meta.bitrateKbps} kbps），频谱完整无明显有损截断（有效频宽约 ${(effectiveCutoffHz / 1000).toFixed(1)} kHz）。`;
    }
  } else if (meta.bitrateKbps >= 256 || (meta.codec === 'opus' && meta.bitrateKbps >= 160)) {
    grade = 'high_lossy';
    gradeLabel = `高品质有损 (${meta.bitrateKbps}k)`;
    verdict = `${meta.codec.toUpperCase()} 有损编码（${meta.bitrateKbps} kbps · ${srKhz}），实测频谱截止约 ${(effectiveCutoffHz / 1000).toFixed(1)} kHz，保留原文件即可，请勿转无损。`;
  } else {
    grade = 'standard_lossy';
    gradeLabel = meta.bitrateKbps > 0 ? `标准有损 (${meta.bitrateKbps}k)` : '标准有损';
    verdict = `${meta.codec.toUpperCase()} 有损编码（${meta.bitrateKbps || '动态'} kbps · ${srKhz}），实测频谱截止约 ${(effectiveCutoffHz / 1000).toFixed(1)} kHz，建议保留原始文件，禁止升码率。`;
  }

  return {
    codec: meta.codec,
    container: meta.container,
    sampleRate: meta.sampleRate,
    bitDepth: meta.bitDepth,
    channels: meta.channels,
    bitrateKbps: meta.bitrateKbps,
    isLosslessContainer: meta.isLossless,
    effectiveCutoffHz,
    highFreqRatio16k: Number(highFreqRatio16k.toFixed(3)),
    highFreqRatio19k: Number(highFreqRatio19k.toFixed(3)),
    grade,
    gradeLabel,
    verdict,
  };
}

export interface AudioStructureAnalysis {
  waveformPeaks: number[];
  bpm: number;
  tempoCategory: TempoCategory;
  highlights: AudioHighlightSegment[];
}

/**
 * Single fast FFmpeg mono decode pass -> Waveform bars (240) + Local BPM detection + Auto Chorus/Peak segments.
 */
export async function analyzeWaveformBpmHighlights(
  filePath: string,
  durationSec: number,
  barCount = 240,
): Promise<AudioStructureAnalysis> {
  const sr = 11025;
  // Cap decode at 12 minutes for huge DJ sets to stay snappy
  const pcm = await decodeMonoPcmFloat32(filePath, sr, { durationSec: Math.min(durationSec || 600, 720) });
  if (pcm.length < sr * 0.5) {
    return {
      waveformPeaks: Array.from({ length: barCount }, () => 0.15),
      bpm: 0,
      tempoCategory: 'unknown',
      highlights: [],
    };
  }

  // 1. Waveform peaks (240 normalized RMS/peak blend bars)
  const samplesPerBar = Math.max(1, Math.floor(pcm.length / barCount));
  const rawBars: number[] = [];
  let maxBar = 0.001;
  for (let i = 0; i < barCount; i++) {
    const start = i * samplesPerBar;
    const end = Math.min(pcm.length, start + samplesPerBar);
    let peak = 0;
    let sumSq = 0;
    const stride = Math.max(1, Math.floor((end - start) / 120));
    let count = 0;
    for (let j = start; j < end; j += stride) {
      const a = Math.abs(pcm[j]);
      if (a > peak) peak = a;
      sumSq += a * a;
      count++;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    const val = rms * 0.65 + peak * 0.35;
    if (val > maxBar) maxBar = val;
    rawBars.push(val);
  }
  const waveformPeaks = rawBars.map((v) => Number(Math.max(0.05, Math.min(1, v / maxBar)).toFixed(3)));

  // 2. Local BPM Detection via onset-strength envelope autocorrelation (60 - 185 BPM)
  const hop = 256; // ~43.07 frames/sec
  const frameRate = sr / hop;
  const numFrames = Math.floor(pcm.length / hop);
  const env = new Float32Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    let s = 0;
    const base = f * hop;
    for (let k = 0; k < hop; k++) {
      const x = pcm[base + k];
      s += x * x;
    }
    env[f] = Math.sqrt(s / hop);
  }

  // Half-wave rectified first difference = onset flux
  const onset = new Float32Array(numFrames);
  let meanOnset = 0;
  for (let f = 1; f < numFrames; f++) {
    const d = env[f] - env[f - 1];
    onset[f] = d > 0 ? d : 0;
    meanOnset += onset[f];
  }
  meanOnset /= Math.max(1, numFrames);
  for (let f = 0; f < numFrames; f++) {
    onset[f] = Math.max(0, onset[f] - meanOnset * 0.6);
  }

  // Analyze up to 90s from the energetic middle of the track for speed and stability
  const maxOnsetFrames = Math.min(numFrames, Math.floor(90 * frameRate));
  const onsetOffset = Math.max(0, Math.floor((numFrames - maxOnsetFrames) * 0.35));

  const minLag = Math.max(4, Math.floor((frameRate * 60) / 185));
  const maxLag = Math.min(Math.floor(maxOnsetFrames / 2), Math.ceil((frameRate * 60) / 60));

  let bestScore = -1;
  let bestLag = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    const limit = onsetOffset + maxOnsetFrames - lag;
    for (let i = onsetOffset; i < limit; i++) {
      corr += onset[i] * onset[i + lag];
    }
    const bpmCandidate = (frameRate * 60) / lag;
    // Gentle Gaussian perceptual prior around 120 BPM to favor natural beat over half/double-time
    const prior = 0.8 + 0.25 * Math.exp(-0.5 * Math.pow((bpmCandidate - 120) / 38, 2));
    const score = (corr / Math.max(1, maxOnsetFrames - lag)) * prior;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  let bpm = bestLag > 0 ? Math.round((frameRate * 60) / bestLag) : 0;
  if (bpm > 0 && bpm < 65) bpm *= 2;
  if (bpm > 188) bpm = Math.round(bpm / 2);

  // 3. Auto Chorus / High-Energy Highlight Detection (1-second RMS windows)
  const totalSec = Math.max(1, Math.floor(pcm.length / sr));
  const secEnergy: number[] = [];
  for (let s = 0; s < totalSec; s++) {
    const start = s * sr;
    const end = Math.min(pcm.length, start + sr);
    let sumSq = 0;
    for (let j = start; j < end; j += 4) {
      sumSq += pcm[j] * pcm[j];
    }
    secEnergy.push(Math.sqrt(sumSq / Math.max(1, (end - start) / 4)));
  }

  const highlights: AudioHighlightSegment[] = [];
  const segLen = totalSec >= 60 ? 20 : totalSec >= 25 ? 12 : Math.max(4, Math.floor(totalSec * 0.4));
  if (totalSec >= segLen + 2) {
    const candidates: Array<{ start: number; score: number }> = [];
    for (let start = 0; start <= totalSec - segLen; start++) {
      let sum = 0;
      for (let k = start; k < start + segLen; k++) sum += secEnergy[k];
      // Slight preference away from first/last 5% intro/outro fades
      const relPos = (start + segLen / 2) / totalSec;
      const posWeight = relPos > 0.12 && relPos < 0.88 ? 1.08 : 0.94;
      candidates.push({ start, score: (sum / segLen) * posWeight });
    }
    candidates.sort((a, b) => b.score - a.score);
    const maxScore = candidates[0]?.score || 1;

    for (const c of candidates) {
      if (highlights.length >= 2) break;
      const end = Math.min(durationSec || totalSec, c.start + segLen);
      const overlaps = highlights.some(
        (h) => !(end <= h.startSec - 4 || c.start >= h.endSec + 4),
      );
      if (overlaps) continue;
      highlights.push({
        id: `hl-${randomUUID().slice(0, 6)}`,
        label: highlights.length === 0 ? '主高潮 / 副歌段' : '次高能段落',
        startSec: c.start,
        endSec: Number(end.toFixed(1)),
        energyScore: Number(Math.min(1, c.score / maxScore).toFixed(2)),
        isAuto: true,
      });
    }
    highlights.sort((a, b) => a.startSec - b.startSec);
  }

  return {
    waveformPeaks,
    bpm,
    tempoCategory: classifyTempo(bpm),
    highlights,
  };
}

/**
 * Exports a trimmed editing clip or format-converted audio file while strictly enforcing
 * the anti-fake-lossless & anti-upscaling rules.
 */
export async function exportMusicClip(params: {
  inputPath: string;
  outputDir: string;
  targetFormat: AudioFormatTarget;
  startSec?: number;
  endSec?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
  clipName?: string;
}): Promise<{ outputPath: string; fileSize: number; duration: number; formatLabel: string }> {
  const ffmpeg = resolveBinary('ffmpeg');
  if (!ffmpeg.available) {
    throw new Error('缺少 FFmpeg 组件，无法导出音频素材。');
  }

  const meta = await probeAudioFile(params.inputPath);
  const allowances = computeAllowedAudioFormats({
    isLossless: meta.isLossless,
    bitrateKbps: meta.bitrateKbps || null,
    codec: meta.codec,
    container: meta.container,
  });

  const chosen = allowances.find((a) => a.target === params.targetFormat);
  if (!chosen || !chosen.allowed) {
    throw new Error(chosen?.reason || '当前目标格式不满足防假无损/防升码率校验规则。');
  }

  const isTrim =
    params.startSec != null &&
    params.endSec != null &&
    params.endSec > params.startSec + 0.1;
  const start = isTrim ? Math.max(0, params.startSec!) : 0;
  const end = isTrim ? Math.min(meta.duration || params.endSec!, params.endSec!) : meta.duration;
  const clipDuration = Math.max(0.2, end - start);
  const fadeIn = Math.max(0, Math.min(5, params.fadeInSec || 0));
  const fadeOut = Math.max(0, Math.min(5, params.fadeOutSec || 0));
  const hasFilters = fadeIn > 0 || fadeOut > 0;

  const base = sanitizeFilename(
    params.clipName || path.basename(params.inputPath, path.extname(params.inputPath)),
    80,
  );
  const suffix = isTrim ? `_clip_${Math.floor(start)}s-${Math.floor(end)}s` : '';

  const extMap: Record<AudioFormatTarget, string> = {
    original: path.extname(params.inputPath) || '.m4a',
    flac: '.flac',
    wav: '.wav',
    mp3_320: '.mp3',
    aac: '.m4a',
  };
  const outPath = ensureUniqueFilePath(params.outputDir, `${base}${suffix}`, extMap[params.targetFormat]);

  const args: string[] = ['-y'];
  if (isTrim) {
    args.push('-ss', start.toFixed(3));
  }
  args.push('-i', params.inputPath);
  if (isTrim) {
    args.push('-t', clipDuration.toFixed(3));
  }
  args.push('-vn');

  const filters: string[] = [];
  if (fadeIn > 0) {
    filters.push(`afade=t=in:st=0:d=${fadeIn.toFixed(2)}`);
  }
  if (fadeOut > 0 && clipDuration > fadeOut + 0.1) {
    filters.push(`afade=t=out:st=${(clipDuration - fadeOut).toFixed(2)}:d=${fadeOut.toFixed(2)}`);
  }
  if (filters.length > 0) {
    args.push('-af', filters.join(','));
  }

  if (params.targetFormat === 'original' && !hasFilters) {
    args.push('-c:a', 'copy');
  } else if (params.targetFormat === 'flac' || (params.targetFormat === 'original' && meta.codec === 'flac')) {
    args.push('-c:a', 'flac');
  } else if (params.targetFormat === 'wav' || (params.targetFormat === 'original' && meta.codec.startsWith('pcm_'))) {
    args.push('-c:a', meta.bitDepth >= 24 ? 'pcm_s24le' : 'pcm_s16le');
  } else if (params.targetFormat === 'mp3_320') {
    args.push('-c:a', 'libmp3lame', '-b:a', '320k');
  } else if (params.targetFormat === 'aac') {
    const capBr = meta.isLossless ? 256 : Math.min(256, Math.max(128, meta.bitrateKbps || 192));
    args.push('-c:a', 'aac', '-b:a', `${capBr}k`);
  } else {
    // Original format with fades applied on lossy source: match original bitrate without upscaling
    const capBr = Math.max(128, Math.min(320, meta.bitrateKbps || 192));
    if (meta.codec === 'mp3') {
      args.push('-c:a', 'libmp3lame', '-b:a', `${capBr}k`);
    } else {
      args.push('-c:a', 'aac', '-b:a', `${Math.min(256, capBr)}k`);
    }
  }

  args.push(outPath);

  const res = await execBinary(ffmpeg.path, args, { timeoutMs: 180000 });
  if (res.code !== 0 || !fs.existsSync(outPath)) {
    throw new Error(`导出音频失败：${res.stderr.slice(-260)}`);
  }

  return {
    outputPath: outPath,
    fileSize: fs.statSync(outPath).size,
    duration: clipDuration,
    formatLabel: chosen.label,
  };
}
