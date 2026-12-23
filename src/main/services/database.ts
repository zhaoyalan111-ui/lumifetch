import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type {
  AppSettings,
  Category,
  DownloadStatus,
  DownloadTask,
  DuplicateCheckResult,
  MediaAsset,
  PlatformId,
  QualityMode,
} from '@shared/types';
import type {
  AudioHighlightSegment,
  AudioQualityGrade,
  MusicAsset,
  MusicPlatformId,
  TempoCategory,
} from '@shared/music';
import { getDefaultDownloadDir, getUserDataDir } from '../utils/paths';

const DEFAULT_CATEGORIES: Array<{ id: string; name: string; color: string; sortOrder: number }> = [
  { id: 'cat-ref', name: '镜头参考', color: '#F2A227', sortOrder: 1 },
  { id: 'cat-edit', name: '剪辑素材', color: '#38BDF8', sortOrder: 2 },
  { id: 'cat-study', name: '学习资料', color: '#22C55E', sortOrder: 3 },
  { id: 'cat-ai', name: 'AI 分镜分析', color: '#F472B6', sortOrder: 4 },
];

export class AppDatabase {
  private db: DatabaseSync;
  public readonly dbPath: string;

  constructor(customPath?: string) {
    this.dbPath = customPath || path.join(getUserDataDir(), 'lumifetch.db');
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        color TEXT NOT NULL DEFAULT '#F2A227',
        sort_order INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        author TEXT NOT NULL DEFAULT '',
        platform TEXT NOT NULL DEFAULT 'other',
        source_url TEXT NOT NULL DEFAULT '',
        video_id TEXT NOT NULL DEFAULT '',
        file_path TEXT NOT NULL,
        thumb_path TEXT NOT NULL DEFAULT '',
        cover_path TEXT NOT NULL DEFAULT '',
        subtitle_paths_json TEXT NOT NULL DEFAULT '[]',
        duration REAL NOT NULL DEFAULT 0,
        width INTEGER NOT NULL DEFAULT 0,
        height INTEGER NOT NULL DEFAULT 0,
        resolution_label TEXT NOT NULL DEFAULT '',
        fps REAL NOT NULL DEFAULT 0,
        vcodec TEXT NOT NULL DEFAULT '',
        acodec TEXT NOT NULL DEFAULT '',
        bitrate INTEGER NOT NULL DEFAULT 0,
        file_size INTEGER NOT NULL DEFAULT 0,
        quality_mode TEXT NOT NULL DEFAULT 'original',
        is_favorite INTEGER NOT NULL DEFAULT 0,
        category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        notes TEXT NOT NULL DEFAULT '',
        imported INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_assets_platform ON assets(platform);
      CREATE INDEX IF NOT EXISTS idx_assets_source_url ON assets(source_url);
      CREATE INDEX IF NOT EXISTS idx_assets_video_id ON assets(platform, video_id);
      CREATE INDEX IF NOT EXISTS idx_assets_created ON assets(created_at DESC);

      CREATE TABLE IF NOT EXISTS download_tasks (
        id TEXT PRIMARY KEY,
        url TEXT NOT NULL,
        canonical_url TEXT NOT NULL DEFAULT '',
        platform TEXT NOT NULL DEFAULT 'other',
        video_id TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        author TEXT NOT NULL DEFAULT '',
        thumbnail_url TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'queued',
        phase_text TEXT NOT NULL DEFAULT '等待下载',
        progress REAL NOT NULL DEFAULT 0,
        speed_bps REAL NOT NULL DEFAULT 0,
        eta_seconds REAL,
        downloaded_bytes INTEGER NOT NULL DEFAULT 0,
        total_bytes INTEGER,
        quality_label TEXT NOT NULL DEFAULT '最高画质',
        format_id TEXT NOT NULL DEFAULT 'best',
        quality_mode TEXT NOT NULL DEFAULT 'original',
        download_cover INTEGER NOT NULL DEFAULT 1,
        download_subtitles INTEGER NOT NULL DEFAULT 1,
        output_dir TEXT NOT NULL DEFAULT '',
        output_path TEXT NOT NULL DEFAULT '',
        error_message TEXT NOT NULL DEFAULT '',
        error_detail TEXT NOT NULL DEFAULT '',
        retry_count INTEGER NOT NULL DEFAULT 0,
        max_retries INTEGER NOT NULL DEFAULT 2,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        completed_at INTEGER,
        asset_id TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_status ON download_tasks(status);
      CREATE INDEX IF NOT EXISTS idx_tasks_created ON download_tasks(created_at DESC);

      CREATE TABLE IF NOT EXISTS music_assets (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        artist TEXT NOT NULL DEFAULT '',
        album TEXT NOT NULL DEFAULT '',
        platform TEXT NOT NULL DEFAULT 'local',
        source_url TEXT NOT NULL DEFAULT '',
        track_id TEXT NOT NULL DEFAULT '',
        file_path TEXT NOT NULL,
        cover_path TEXT NOT NULL DEFAULT '',
        duration REAL NOT NULL DEFAULT 0,
        file_size INTEGER NOT NULL DEFAULT 0,
        codec TEXT NOT NULL DEFAULT '',
        container TEXT NOT NULL DEFAULT '',
        sample_rate INTEGER NOT NULL DEFAULT 0,
        bit_depth INTEGER NOT NULL DEFAULT 0,
        channels INTEGER NOT NULL DEFAULT 2,
        bitrate_kbps INTEGER NOT NULL DEFAULT 0,
        is_lossless INTEGER NOT NULL DEFAULT 0,
        quality_grade TEXT NOT NULL DEFAULT 'unknown',
        quality_verdict TEXT NOT NULL DEFAULT '',
        effective_cutoff_hz INTEGER NOT NULL DEFAULT 0,
        bpm INTEGER NOT NULL DEFAULT 0,
        tempo_category TEXT NOT NULL DEFAULT 'unknown',
        waveform_peaks_json TEXT NOT NULL DEFAULT '[]',
        highlights_json TEXT NOT NULL DEFAULT '[]',
        mood TEXT NOT NULL DEFAULT '',
        genre TEXT NOT NULL DEFAULT '',
        scene TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        is_favorite INTEGER NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        imported INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_music_artist ON music_assets(artist);
      CREATE INDEX IF NOT EXISTS idx_music_created ON music_assets(created_at DESC);
    `);

    const countRow = this.db.prepare('SELECT COUNT(*) as c FROM categories').get() as { c: number };
    if (countRow.c === 0) {
      const insert = this.db.prepare(
        'INSERT OR IGNORE INTO categories (id, name, color, sort_order) VALUES (?, ?, ?, ?)',
      );
      for (const cat of DEFAULT_CATEGORIES) {
        insert.run(cat.id, cat.name, cat.color, cat.sortOrder);
      }
    }

    // Recover interrupted active downloads on fresh startup -> paused
    this.db
      .prepare(
        `UPDATE download_tasks
         SET status = 'paused', phase_text = '上次退出已暂停，可继续下载', speed_bps = 0, eta_seconds = NULL
         WHERE status IN ('downloading', 'parsing', 'merging', 'transcoding', 'queued')`,
      )
      .run();
  }

  getDefaultSettings(): AppSettings {
    return {
      downloadDir: getDefaultDownloadDir(),
      theme: 'dark',
      defaultQualityMode: 'original',
      maxConcurrent: 3,
      downloadCover: true,
      downloadSubtitles: true,
      autoDedupe: true,
      retryCount: 2,
      closeToTray: true,
      proxyUrl: '',
    };
  }

  getSettings(): AppSettings {
    const defaults = this.getDefaultSettings();
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as Array<{
      key: string;
      value: string;
    }>;
    const merged: Record<string, unknown> = { ...defaults };
    for (const row of rows) {
      try {
        merged[row.key] = JSON.parse(row.value);
      } catch {
        merged[row.key] = row.value;
      }
    }
    return merged as unknown as AppSettings;
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const stmt = this.db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    );
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) {
        stmt.run(k, JSON.stringify(v));
      }
    }
    return this.getSettings();
  }

  // Categories
  listCategories(): Category[] {
    const rows = this.db
      .prepare('SELECT id, name, color, sort_order FROM categories ORDER BY sort_order ASC, name ASC')
      .all() as Array<{ id: string; name: string; color: string; sort_order: number }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      sortOrder: r.sort_order,
    }));
  }

  createCategory(name: string, color = '#F2A227'): Category {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('分类名称不能为空');
    const id = `cat-${randomUUID().slice(0, 8)}`;
    const maxOrder = this.db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM categories').get() as {
      m: number;
    };
    this.db
      .prepare('INSERT INTO categories (id, name, color, sort_order) VALUES (?, ?, ?, ?)')
      .run(id, trimmed, color, maxOrder.m + 1);
    return { id, name: trimmed, color, sortOrder: maxOrder.m + 1 };
  }

  deleteCategory(id: string): void {
    this.db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  }

  // Assets
  private rowToAsset(row: Record<string, unknown>): MediaAsset {
    const filePath = String(row.file_path || '');
    return {
      id: String(row.id),
      title: String(row.title || '未命名视频'),
      author: String(row.author || ''),
      platform: (row.platform as PlatformId) || 'other',
      sourceUrl: String(row.source_url || ''),
      videoId: String(row.video_id || ''),
      filePath,
      thumbPath: String(row.thumb_path || ''),
      coverPath: String(row.cover_path || ''),
      subtitlePaths: safeJsonParse<string[]>(row.subtitle_paths_json, []),
      duration: Number(row.duration || 0),
      width: Number(row.width || 0),
      height: Number(row.height || 0),
      resolutionLabel: String(row.resolution_label || ''),
      fps: Number(row.fps || 0),
      vcodec: String(row.vcodec || ''),
      acodec: String(row.acodec || ''),
      bitrate: Number(row.bitrate || 0),
      fileSize: Number(row.file_size || 0),
      qualityMode: (row.quality_mode as QualityMode) || 'original',
      isFavorite: Boolean(row.is_favorite),
      categoryId: row.category_id ? String(row.category_id) : null,
      tags: safeJsonParse<string[]>(row.tags_json, []),
      notes: String(row.notes || ''),
      imported: Boolean(row.imported),
      createdAt: Number(row.created_at || Date.now()),
      fileExists: filePath ? fs.existsSync(filePath) : false,
    };
  }

  createAsset(asset: Omit<MediaAsset, 'id' | 'fileExists'> & { id?: string }): MediaAsset {
    const id = asset.id || randomUUID();
    this.db
      .prepare(
        `INSERT INTO assets (
          id, title, author, platform, source_url, video_id, file_path, thumb_path, cover_path,
          subtitle_paths_json, duration, width, height, resolution_label, fps, vcodec, acodec,
          bitrate, file_size, quality_mode, is_favorite, category_id, tags_json, notes, imported, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        asset.title,
        asset.author,
        asset.platform,
        asset.sourceUrl,
        asset.videoId,
        asset.filePath,
        asset.thumbPath,
        asset.coverPath,
        JSON.stringify(asset.subtitlePaths || []),
        asset.duration,
        asset.width,
        asset.height,
        asset.resolutionLabel,
        asset.fps,
        asset.vcodec,
        asset.acodec,
        asset.bitrate,
        asset.fileSize,
        asset.qualityMode,
        asset.isFavorite ? 1 : 0,
        asset.categoryId,
        JSON.stringify(asset.tags || []),
        asset.notes || '',
        asset.imported ? 1 : 0,
        asset.createdAt || Date.now(),
      );
    return this.getAsset(id)!;
  }

  getAsset(id: string): MediaAsset | null {
    const row = this.db.prepare('SELECT * FROM assets WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToAsset(row) : null;
  }

  listAssets(filters?: {
    search?: string;
    platform?: string;
    favoriteOnly?: boolean;
    categoryId?: string;
    resolution?: string;
    tag?: string;
  }): MediaAsset[] {
    const rows = this.db.prepare('SELECT * FROM assets ORDER BY created_at DESC').all() as Array<
      Record<string, unknown>
    >;
    let items = rows.map((r) => this.rowToAsset(r));
    if (filters?.favoriteOnly) {
      items = items.filter((a) => a.isFavorite);
    }
    if (filters?.platform && filters.platform !== 'all') {
      items = items.filter((a) => a.platform === filters.platform);
    }
    if (filters?.categoryId && filters.categoryId !== 'all') {
      items = items.filter((a) => a.categoryId === filters.categoryId);
    }
    if (filters?.resolution && filters.resolution !== 'all') {
      items = items.filter((a) => a.resolutionLabel.toUpperCase().includes(filters.resolution!.toUpperCase()));
    }
    if (filters?.tag && filters.tag !== 'all') {
      items = items.filter((a) => a.tags.includes(filters.tag!));
    }
    if (filters?.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      items = items.filter(
        (a) =>
          a.title.toLowerCase().includes(q) ||
          a.author.toLowerCase().includes(q) ||
          a.sourceUrl.toLowerCase().includes(q) ||
          a.notes.toLowerCase().includes(q) ||
          a.tags.some((t) => t.toLowerCase().includes(q)),
      );
    }
    return items;
  }

  updateAsset(
    id: string,
    patch: Partial<Pick<MediaAsset, 'title' | 'isFavorite' | 'categoryId' | 'tags' | 'notes'>>,
  ): MediaAsset | null {
    const existing = this.getAsset(id);
    if (!existing) return null;
    const nextTitle = patch.title !== undefined ? patch.title : existing.title;
    const nextFav = patch.isFavorite !== undefined ? patch.isFavorite : existing.isFavorite;
    const nextCat = patch.categoryId !== undefined ? patch.categoryId : existing.categoryId;
    const nextTags = patch.tags !== undefined ? patch.tags : existing.tags;
    const nextNotes = patch.notes !== undefined ? patch.notes : existing.notes;
    this.db
      .prepare(
        `UPDATE assets
         SET title = ?, is_favorite = ?, category_id = ?, tags_json = ?, notes = ?
         WHERE id = ?`,
      )
      .run(nextTitle, nextFav ? 1 : 0, nextCat, JSON.stringify(nextTags), nextNotes, id);
    return this.getAsset(id);
  }

  deleteAsset(id: string, deleteFile = false): boolean {
    const existing = this.getAsset(id);
    if (!existing) return false;
    this.db.prepare('DELETE FROM assets WHERE id = ?').run(id);
    if (deleteFile && existing.filePath && fs.existsSync(existing.filePath)) {
      try {
        fs.unlinkSync(existing.filePath);
      } catch {
        // Ignore if file locked
      }
    }
    return true;
  }

  checkDuplicate(canonicalUrl: string, platform?: PlatformId, videoId?: string): DuplicateCheckResult {
    if (platform && videoId) {
      const assetRow = this.db
        .prepare('SELECT * FROM assets WHERE platform = ? AND video_id = ? ORDER BY created_at DESC LIMIT 1')
        .get(platform, videoId) as Record<string, unknown> | undefined;
      if (assetRow) {
        const asset = this.rowToAsset(assetRow);
        if (asset.fileExists) {
          return { isDuplicate: true, existingAsset: asset };
        }
      }
    }
    if (canonicalUrl) {
      const assetRow = this.db
        .prepare('SELECT * FROM assets WHERE source_url = ? ORDER BY created_at DESC LIMIT 1')
        .get(canonicalUrl) as Record<string, unknown> | undefined;
      if (assetRow) {
        const asset = this.rowToAsset(assetRow);
        if (asset.fileExists) {
          return { isDuplicate: true, existingAsset: asset };
        }
      }
      const activeTask = this.db
        .prepare(
          `SELECT * FROM download_tasks
           WHERE (canonical_url = ? OR url = ?)
           AND status IN ('queued', 'parsing', 'downloading', 'merging', 'transcoding')
           LIMIT 1`,
        )
        .get(canonicalUrl, canonicalUrl) as Record<string, unknown> | undefined;
      if (activeTask) {
        return { isDuplicate: true, existingTask: this.rowToTask(activeTask) };
      }
    }
    return { isDuplicate: false };
  }

  // Download tasks
  private rowToTask(row: Record<string, unknown>): DownloadTask {
    return {
      id: String(row.id),
      url: String(row.url || ''),
      canonicalUrl: String(row.canonical_url || ''),
      platform: (row.platform as PlatformId) || 'other',
      videoId: String(row.video_id || ''),
      title: String(row.title || '待解析视频'),
      author: String(row.author || ''),
      thumbnailUrl: String(row.thumbnail_url || ''),
      status: (row.status as DownloadStatus) || 'queued',
      phaseText: String(row.phase_text || ''),
      progress: Number(row.progress || 0),
      speedBps: Number(row.speed_bps || 0),
      etaSeconds: row.eta_seconds != null ? Number(row.eta_seconds) : null,
      downloadedBytes: Number(row.downloaded_bytes || 0),
      totalBytes: row.total_bytes != null ? Number(row.total_bytes) : null,
      qualityLabel: String(row.quality_label || '最高画质'),
      formatId: String(row.format_id || 'best'),
      qualityMode: (row.quality_mode as QualityMode) || 'original',
      downloadCover: Boolean(row.download_cover),
      downloadSubtitles: Boolean(row.download_subtitles),
      outputDir: String(row.output_dir || ''),
      outputPath: String(row.output_path || ''),
      errorMessage: String(row.error_message || ''),
      errorDetail: String(row.error_detail || ''),
      retryCount: Number(row.retry_count || 0),
      maxRetries: Number(row.max_retries || 2),
      createdAt: Number(row.created_at || Date.now()),
      updatedAt: Number(row.updated_at || Date.now()),
      completedAt: row.completed_at != null ? Number(row.completed_at) : null,
      assetId: row.asset_id ? String(row.asset_id) : null,
    };
  }

  insertTask(task: DownloadTask): DownloadTask {
    this.db
      .prepare(
        `INSERT INTO download_tasks (
          id, url, canonical_url, platform, video_id, title, author, thumbnail_url, status,
          phase_text, progress, speed_bps, eta_seconds, downloaded_bytes, total_bytes,
          quality_label, format_id, quality_mode, download_cover, download_subtitles,
          output_dir, output_path, error_message, error_detail, retry_count, max_retries,
          created_at, updated_at, completed_at, asset_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        task.id,
        task.url,
        task.canonicalUrl,
        task.platform,
        task.videoId,
        task.title,
        task.author,
        task.thumbnailUrl,
        task.status,
        task.phaseText,
        task.progress,
        task.speedBps,
        task.etaSeconds,
        task.downloadedBytes,
        task.totalBytes,
        task.qualityLabel,
        task.formatId,
        task.qualityMode,
        task.downloadCover ? 1 : 0,
        task.downloadSubtitles ? 1 : 0,
        task.outputDir,
        task.outputPath,
        task.errorMessage,
        task.errorDetail,
        task.retryCount,
        task.maxRetries,
        task.createdAt,
        task.updatedAt,
        task.completedAt,
        task.assetId,
      );
    return task;
  }

  updateTask(id: string, patch: Partial<DownloadTask>): DownloadTask | null {
    const current = this.getTask(id);
    if (!current) return null;
    const next: DownloadTask = { ...current, ...patch, updatedAt: Date.now() };
    this.db
      .prepare(
        `UPDATE download_tasks SET
          canonical_url = ?, platform = ?, video_id = ?, title = ?, author = ?, thumbnail_url = ?,
          status = ?, phase_text = ?, progress = ?, speed_bps = ?, eta_seconds = ?,
          downloaded_bytes = ?, total_bytes = ?, quality_label = ?, format_id = ?,
          quality_mode = ?, output_dir = ?, output_path = ?, error_message = ?,
          error_detail = ?, retry_count = ?, updated_at = ?, completed_at = ?, asset_id = ?
        WHERE id = ?`,
      )
      .run(
        next.canonicalUrl,
        next.platform,
        next.videoId,
        next.title,
        next.author,
        next.thumbnailUrl,
        next.status,
        next.phaseText,
        next.progress,
        next.speedBps,
        next.etaSeconds,
        next.downloadedBytes,
        next.totalBytes,
        next.qualityLabel,
        next.formatId,
        next.qualityMode,
        next.outputDir,
        next.outputPath,
        next.errorMessage,
        next.errorDetail,
        next.retryCount,
        next.updatedAt,
        next.completedAt,
        next.assetId,
        id,
      );
    return next;
  }

  getTask(id: string): DownloadTask | null {
    const row = this.db.prepare('SELECT * FROM download_tasks WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToTask(row) : null;
  }

  listTasks(): DownloadTask[] {
    const rows = this.db
      .prepare('SELECT * FROM download_tasks ORDER BY created_at DESC LIMIT 300')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToTask(r));
  }

  deleteTask(id: string): void {
    this.db.prepare('DELETE FROM download_tasks WHERE id = ?').run(id);
  }

  clearCompletedTasks(): void {
    this.db
      .prepare("DELETE FROM download_tasks WHERE status IN ('completed', 'cancelled', 'failed')")
      .run();
  }

  // Music Assets
  private rowToMusicAsset(row: Record<string, unknown>): MusicAsset {
    const filePath = String(row.file_path || '');
    return {
      id: String(row.id),
      title: String(row.title || '未命名音频'),
      artist: String(row.artist || '未知歌手'),
      album: String(row.album || ''),
      platform: (row.platform as MusicPlatformId) || 'local',
      sourceUrl: String(row.source_url || ''),
      trackId: String(row.track_id || ''),
      filePath,
      coverPath: String(row.cover_path || ''),
      duration: Number(row.duration || 0),
      fileSize: Number(row.file_size || 0),
      codec: String(row.codec || ''),
      container: String(row.container || ''),
      sampleRate: Number(row.sample_rate || 0),
      bitDepth: Number(row.bit_depth || 0),
      channels: Number(row.channels || 2),
      bitrateKbps: Number(row.bitrate_kbps || 0),
      isLossless: Boolean(row.is_lossless),
      qualityGrade: (row.quality_grade as AudioQualityGrade) || 'unknown',
      qualityVerdict: String(row.quality_verdict || ''),
      effectiveCutoffHz: Number(row.effective_cutoff_hz || 0),
      bpm: Number(row.bpm || 0),
      tempoCategory: (row.tempo_category as TempoCategory) || 'unknown',
      waveformPeaks: safeJsonParse<number[]>(row.waveform_peaks_json, []),
      highlights: safeJsonParse<AudioHighlightSegment[]>(row.highlights_json, []),
      mood: String(row.mood || ''),
      genre: String(row.genre || ''),
      scene: String(row.scene || ''),
      tags: safeJsonParse<string[]>(row.tags_json, []),
      isFavorite: Boolean(row.is_favorite),
      notes: String(row.notes || ''),
      imported: Boolean(row.imported),
      createdAt: Number(row.created_at || Date.now()),
      fileExists: filePath ? fs.existsSync(filePath) : false,
    };
  }

  createMusicAsset(asset: Omit<MusicAsset, 'id' | 'fileExists'> & { id?: string }): MusicAsset {
    const id = asset.id || randomUUID();
    this.db
      .prepare(
        `INSERT INTO music_assets (
          id, title, artist, album, platform, source_url, track_id, file_path, cover_path,
          duration, file_size, codec, container, sample_rate, bit_depth, channels, bitrate_kbps,
          is_lossless, quality_grade, quality_verdict, effective_cutoff_hz, bpm, tempo_category,
          waveform_peaks_json, highlights_json, mood, genre, scene, tags_json, is_favorite,
          notes, imported, created_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        asset.title,
        asset.artist,
        asset.album,
        asset.platform,
        asset.sourceUrl,
        asset.trackId,
        asset.filePath,
        asset.coverPath,
        asset.duration,
        asset.fileSize,
        asset.codec,
        asset.container,
        asset.sampleRate,
        asset.bitDepth,
        asset.channels,
        asset.bitrateKbps,
        asset.isLossless ? 1 : 0,
        asset.qualityGrade,
        asset.qualityVerdict,
        asset.effectiveCutoffHz,
        asset.bpm,
        asset.tempoCategory,
        JSON.stringify(asset.waveformPeaks || []),
        JSON.stringify(asset.highlights || []),
        asset.mood || '',
        asset.genre || '',
        asset.scene || '',
        JSON.stringify(asset.tags || []),
        asset.isFavorite ? 1 : 0,
        asset.notes || '',
        asset.imported ? 1 : 0,
        asset.createdAt || Date.now(),
      );
    return this.getMusicAsset(id)!;
  }

  getMusicAsset(id: string): MusicAsset | null {
    const row = this.db.prepare('SELECT * FROM music_assets WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToMusicAsset(row) : null;
  }

  listMusicAssets(): MusicAsset[] {
    const rows = this.db
      .prepare('SELECT * FROM music_assets ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToMusicAsset(r));
  }

  updateMusicAsset(
    id: string,
    patch: Partial<
      Pick<
        MusicAsset,
        | 'title'
        | 'artist'
        | 'album'
        | 'mood'
        | 'genre'
        | 'scene'
        | 'tags'
        | 'isFavorite'
        | 'notes'
        | 'bpm'
        | 'tempoCategory'
        | 'highlights'
        | 'waveformPeaks'
        | 'qualityGrade'
        | 'qualityVerdict'
        | 'effectiveCutoffHz'
      >
    >,
  ): MusicAsset | null {
    const cur = this.getMusicAsset(id);
    if (!cur) return null;
    const next = { ...cur, ...patch };
    this.db
      .prepare(
        `UPDATE music_assets SET
          title = ?, artist = ?, album = ?, mood = ?, genre = ?, scene = ?, tags_json = ?,
          is_favorite = ?, notes = ?, bpm = ?, tempo_category = ?, highlights_json = ?,
          waveform_peaks_json = ?, quality_grade = ?, quality_verdict = ?, effective_cutoff_hz = ?
        WHERE id = ?`,
      )
      .run(
        next.title,
        next.artist,
        next.album,
        next.mood,
        next.genre,
        next.scene,
        JSON.stringify(next.tags || []),
        next.isFavorite ? 1 : 0,
        next.notes,
        next.bpm,
        next.tempoCategory,
        JSON.stringify(next.highlights || []),
        JSON.stringify(next.waveformPeaks || []),
        next.qualityGrade,
        next.qualityVerdict,
        next.effectiveCutoffHz,
        id,
      );
    return this.getMusicAsset(id);
  }

  deleteMusicAsset(id: string, deleteFile = false): boolean {
    const existing = this.getMusicAsset(id);
    if (!existing) return false;
    this.db.prepare('DELETE FROM music_assets WHERE id = ?').run(id);
    if (deleteFile && existing.filePath && fs.existsSync(existing.filePath)) {
      try {
        fs.unlinkSync(existing.filePath);
      } catch {
        // ignore locked file
      }
    }
    return true;
  }

  close(): void {
    this.db.close();
  }
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
