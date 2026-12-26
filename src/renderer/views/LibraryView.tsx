import React, { useMemo, useState } from 'react';
import {
  Search,
  LayoutGrid,
  List,
  Star,
  Upload,
  Plus,
  Film,
  Play,
  FolderOpen,
  Scissors,
  ExternalLink,
  X,
} from 'lucide-react';
import { formatBytes, formatDuration, PLATFORMS } from '@shared/platforms';
import type { Category, MediaAsset, PlatformId } from '@shared/types';
import { PlatformBadge } from '../components/PlatformBadge';
import { formatRelativeDate, toMediaUrl } from '../utils/mediaUrl';

interface LibraryViewProps {
  assets: MediaAsset[];
  categories: Category[];
  favoritesOnly?: boolean;
  onOpenAsset: (asset: MediaAsset) => void;
  onAssetUpdated: (asset: MediaAsset) => void;
  onSendToToolbox: (asset: MediaAsset) => void;
  onCategoriesChanged: () => void;
  onAssetsImported: (imported: MediaAsset[]) => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  assets,
  categories,
  favoritesOnly = false,
  onOpenAsset,
  onAssetUpdated,
  onSendToToolbox,
  onCategoriesChanged,
  onAssetsImported,
  onToast,
}) => {
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [search, setSearch] = useState('');
  const [platformFilter, setPlatformFilter] = useState<'all' | PlatformId>('all');
  const [resolutionFilter, setResolutionFilter] = useState('all');
  const [durationFilter, setDurationFilter] = useState<'all' | 'short' | 'medium' | 'long'>('all');
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | '7d' | '30d'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'largest' | 'longest' | 'title'>('newest');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');

  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [dragOver, setDragOver] = useState(false);

  const baseAssets = useMemo(
    () => (favoritesOnly ? assets.filter((a) => a.isFavorite) : assets),
    [assets, favoritesOnly],
  );

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const a of baseAssets) {
      for (const t of a.tags) set.add(t);
    }
    return Array.from(set).slice(0, 18);
  }, [baseAssets]);

  const totalSize = useMemo(
    () => baseAssets.reduce((sum, a) => sum + (a.fileSize || 0), 0),
    [baseAssets],
  );

  const filtered = useMemo(() => {
    const now = Date.now();
    const list = baseAssets.filter((a) => {
      if (platformFilter !== 'all' && a.platform !== platformFilter) return false;
      if (categoryFilter !== 'all' && a.categoryId !== categoryFilter) return false;
      if (tagFilter !== 'all' && !a.tags.includes(tagFilter)) return false;
      if (resolutionFilter !== 'all') {
        if (!a.resolutionLabel.toUpperCase().includes(resolutionFilter)) return false;
      }
      if (durationFilter === 'short' && a.duration > 60) return false;
      if (durationFilter === 'medium' && (a.duration <= 60 || a.duration > 300)) return false;
      if (durationFilter === 'long' && a.duration <= 300) return false;
      if (dateFilter === 'today' && now - a.createdAt > 24 * 3600 * 1000) return false;
      if (dateFilter === '7d' && now - a.createdAt > 7 * 24 * 3600 * 1000) return false;
      if (dateFilter === '30d' && now - a.createdAt > 30 * 24 * 3600 * 1000) return false;

      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return (
          a.title.toLowerCase().includes(q) ||
          a.author.toLowerCase().includes(q) ||
          a.notes.toLowerCase().includes(q) ||
          a.tags.some((t) => t.toLowerCase().includes(q))
        );
      }
      return true;
    });
    if (sortBy === 'largest') return [...list].sort((a, b) => (b.fileSize || 0) - (a.fileSize || 0));
    if (sortBy === 'longest') return [...list].sort((a, b) => (b.duration || 0) - (a.duration || 0));
    if (sortBy === 'title') return [...list].sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
    return list;
  }, [
    baseAssets,
    platformFilter,
    categoryFilter,
    tagFilter,
    resolutionFilter,
    durationFilter,
    dateFilter,
    search,
    sortBy,
  ]);

  const handleImportBrowse = async () => {
    const paths = await window.lumifetch.pickLocalVideoFiles();
    if (paths.length === 0) return;
    const imported = await window.lumifetch.importLocalFiles(paths);
    if (imported.length > 0) {
      onAssetsImported(imported);
      onToast('success', `已导入 ${imported.length} 个本地视频素材`);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    const paths = files
      .map((f) => window.lumifetch.getPathForFile(f))
      .filter((p) => Boolean(p));
    if (paths.length === 0) return;
    const imported = await window.lumifetch.importLocalFiles(paths);
    if (imported.length > 0) {
      onAssetsImported(imported);
      onToast('success', `已拖入导入 ${imported.length} 个本地视频`);
    } else {
      onToast('info', '未识别到可导入的视频或动图文件（支持 MP4/MOV/MKV/WebM/GIF）');
    }
  };

  const handleCreateCategory = async () => {
    const name = newCategoryName.trim();
    if (!name) return;
    try {
      const palette = ['#F2A227', '#38BDF8', '#22C55E', '#F472B6', '#FB923C', '#A78BFA'];
      const color = palette[categories.length % palette.length];
      await window.lumifetch.createCategory(name, color);
      setNewCategoryName('');
      setAddingCategory(false);
      onCategoriesChanged();
      onToast('success', `已创建分类「${name}」`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : '分类名称可能已存在');
    }
  };

  const toggleFavorite = async (e: React.MouseEvent, asset: MediaAsset) => {
    e.stopPropagation();
    const updated = await window.lumifetch.updateAsset(asset.id, { isFavorite: !asset.isFavorite });
    if (updated) onAssetUpdated(updated);
  };

  return (
    <div
      className="h-full flex flex-col relative"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={(e) => void handleDrop(e)}
    >
      {/* Drag-and-drop overlay */}
      {dragOver && (
        <div
          className="absolute inset-3 z-30 rounded-2xl flex flex-col items-center justify-center gap-2 pointer-events-none"
          style={{
            backgroundColor: 'rgba(12, 13, 16, 0.84)',
            border: '2px dashed var(--accent)',
          }}
        >
          <Upload className="w-8 h-8" style={{ color: 'var(--accent)' }} />
          <div className="text-[15px] font-semibold text-white">松开即可导入本地视频到素材库</div>
          <div className="text-[12px] text-zinc-400">支持 MP4 / MOV / MKV / WebM / GIF，自动生成缩略图与参数索引</div>
        </div>
      )}

      {/* Header & Filters */}
      <div
        className="px-8 py-5 space-y-3.5 shrink-0"
        style={{ borderBottom: '1px solid var(--border-hairline)' }}
      >
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight">
              {favoritesOnly ? '收藏夹' : '素材库'}
            </h1>
            <p className="text-[12.5px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              {favoritesOnly
                ? `已精选 ${baseAssets.length} 个收藏素材${totalSize > 0 ? ` · 共计 ${formatBytes(totalSize)}` : ''}，适合高频拉片参考与归档。`
                : `共 ${baseAssets.length} 个本地视频素材${totalSize > 0 ? ` · 共计 ${formatBytes(totalSize)}` : ''}，支持直接拖入本地视频文件管理。`}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {!favoritesOnly && (
              <button
                onClick={() => void handleImportBrowse()}
                className="lumi-btn-secondary px-3 py-1.5 rounded-lg text-[12.5px] flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>导入本地视频</span>
              </button>
            )}
            <div
              className="inline-flex p-0.5 rounded-lg"
              style={{ backgroundColor: 'var(--bg-well)', border: '1px solid var(--border-hairline)' }}
            >
              <button
                onClick={() => setViewMode('grid')}
                className="p-1.5 rounded-md cursor-pointer transition-all"
                style={{
                  backgroundColor: viewMode === 'grid' ? 'var(--bg-nav-active)' : 'transparent',
                  color: viewMode === 'grid' ? 'var(--text-primary)' : 'var(--text-secondary)',
                  boxShadow: viewMode === 'grid' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                }}
                title="网格视图"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setViewMode('list')}
                className="p-1.5 rounded-md cursor-pointer transition-all"
                style={{
                  backgroundColor: viewMode === 'list' ? 'var(--bg-nav-active)' : 'transparent',
                  color: viewMode === 'list' ? 'var(--text-primary)' : 'var(--text-secondary)',
                  boxShadow: viewMode === 'list' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                }}
                title="列表视图"
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Search + Multi-Facet Filters */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="lumi-input rounded-lg px-2.5 py-1.5 flex items-center gap-2 flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-tertiary)' }} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索标题、作者、标签或笔记…"
              className="bg-transparent border-0 outline-none text-[12.5px] flex-1 select-text"
            />
          </div>

          <select
            value={platformFilter}
            onChange={(e) => setPlatformFilter(e.target.value as 'all' | PlatformId)}
            className="lumi-input rounded-lg px-2.5 py-1.5 text-[12px] cursor-pointer"
          >
            <option value="all">全部平台</option>
            {Object.values(PLATFORMS).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            value={resolutionFilter}
            onChange={(e) => setResolutionFilter(e.target.value)}
            className="lumi-input rounded-lg px-2.5 py-1.5 text-[12px] cursor-pointer"
          >
            <option value="all">全部画质</option>
            <option value="GIF">GIF 动图</option>
            <option value="8K">8K</option>
            <option value="4K">4K</option>
            <option value="2K">2K</option>
            <option value="1080P">1080P</option>
            <option value="720P">720P</option>
          </select>

          <select
            value={durationFilter}
            onChange={(e) => setDurationFilter(e.target.value as 'all' | 'short' | 'medium' | 'long')}
            className="lumi-input rounded-lg px-2.5 py-1.5 text-[12px] cursor-pointer"
          >
            <option value="all">全部时长</option>
            <option value="short">1 分钟以内</option>
            <option value="medium">1 – 5 分钟</option>
            <option value="long">5 分钟以上</option>
          </select>

          <select
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value as 'all' | 'today' | '7d' | '30d')}
            className="lumi-input rounded-lg px-2.5 py-1.5 text-[12px] cursor-pointer"
          >
            <option value="all">全部日期</option>
            <option value="today">今天</option>
            <option value="7d">最近 7 天</option>
            <option value="30d">最近 30 天</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'newest' | 'largest' | 'longest' | 'title')}
            className="lumi-input rounded-lg px-2.5 py-1.5 text-[12px] cursor-pointer"
            title="排序方式"
          >
            <option value="newest">最新收录</option>
            <option value="largest">体积从大到小</option>
            <option value="longest">时长从长到短</option>
            <option value="title">名称排序</option>
          </select>
        </div>

        {/* Category Pills + Tags */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            onClick={() => setCategoryFilter('all')}
            className="px-2.5 py-1 rounded-lg text-[11.5px] font-medium cursor-pointer transition-colors"
            style={{
              backgroundColor: categoryFilter === 'all' ? 'var(--accent-soft)' : 'var(--bg-well)',
              color: categoryFilter === 'all' ? 'var(--accent)' : 'var(--text-secondary)',
              border: `1px solid ${categoryFilter === 'all' ? 'var(--accent)' : 'var(--border-hairline)'}`,
            }}
          >
            全部分类
          </button>
          {categories.map((cat) => {
            const active = categoryFilter === cat.id;
            return (
              <button
                key={cat.id}
                onClick={() => setCategoryFilter(active ? 'all' : cat.id)}
                className="px-2.5 py-1 rounded-lg text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                style={{
                  backgroundColor: active ? 'var(--bg-surface-hover)' : 'var(--bg-well)',
                  color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  border: `1px solid ${active ? 'var(--border-strong)' : 'var(--border-hairline)'}`,
                }}
              >
                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: cat.color }} />
                <span>{cat.name}</span>
              </button>
            );
          })}

          {!addingCategory ? (
            <button
              onClick={() => setAddingCategory(true)}
              className="px-2 py-1 rounded-lg text-[11.5px] lumi-btn-ghost inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>新建分类</span>
            </button>
          ) : (
            <div className="inline-flex items-center gap-1">
              <input
                type="text"
                autoFocus
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleCreateCategory();
                  if (e.key === 'Escape') setAddingCategory(false);
                }}
                placeholder="分类名…"
                className="lumi-input rounded-md px-2 py-0.5 text-[11.5px] w-24 select-text"
              />
              <button
                onClick={() => void handleCreateCategory()}
                className="lumi-btn-primary px-2 py-0.5 rounded-md text-[11px] cursor-pointer"
              >
                确定
              </button>
              <button
                onClick={() => setAddingCategory(false)}
                className="p-0.5 lumi-btn-ghost rounded cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {allTags.length > 0 && (
            <>
              <span className="mx-1 opacity-25">|</span>
              {allTags.slice(0, 8).map((tag) => {
                const active = tagFilter === tag;
                return (
                  <button
                    key={tag}
                    onClick={() => setTagFilter(active ? 'all' : tag)}
                    className="px-2 py-0.5 rounded-md text-[11px] cursor-pointer"
                    style={{
                      backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                      color: active ? 'var(--accent)' : 'var(--text-tertiary)',
                    }}
                  >
                    #{tag}
                  </button>
                );
              })}
            </>
          )}
        </div>
      </div>

      {/* Content Area */}
      <div className="flex-1 overflow-y-auto px-8 py-5">
        {filtered.length === 0 ? (
          <div className="h-64 flex flex-col items-center justify-center text-center space-y-2.5">
            <Film className="w-9 h-9 opacity-30" />
            <div className="text-[14px] font-medium" style={{ color: 'var(--text-secondary)' }}>
              {favoritesOnly ? '还没有收藏的视频素材' : '素材库暂无匹配的本地视频'}
            </div>
            <p className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
              {favoritesOnly
                ? '在素材库中点击视频卡片右上角的星标即可加入收藏夹'
                : '下载完成的视频会自动入库，也可以直接拖拽本地视频到此处导入'}
            </p>
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
            {filtered.map((asset) => (
              <div
                key={asset.id}
                onClick={() => onOpenAsset(asset)}
                className="group lumi-surface rounded-2xl overflow-hidden flex flex-col cursor-pointer transition-all hover:border-amber-500/40"
              >
                <div
                  className="aspect-video relative overflow-hidden flex items-center justify-center"
                  style={{ backgroundColor: 'var(--bg-well)' }}
                >
                  {asset.thumbPath ? (
                    <img
                      src={toMediaUrl(asset.thumbPath)}
                      alt={asset.title}
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  ) : (
                    <Film className="w-7 h-7" style={{ color: 'var(--text-tertiary)' }} />
                  )}

                  <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition-colors flex items-center justify-center">
                    <div className="w-10 h-10 rounded-full bg-black/70 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    </div>
                  </div>

                  {/* Top badges */}
                  <div className="absolute top-2 left-2 flex items-center gap-1">
                    {asset.resolutionLabel && (
                      <span className="px-1.5 py-0.5 rounded bg-black/75 text-white text-[10px] font-semibold">
                        {asset.resolutionLabel}
                      </span>
                    )}
                    {asset.fps >= 48 && (
                      <span className="px-1.5 py-0.5 rounded bg-black/75 text-amber-300 text-[10px] font-semibold tabular-nums">
                        {Math.round(asset.fps)}fps
                      </span>
                    )}
                    {asset.fileExists === false && (
                      <span className="px-1.5 py-0.5 rounded bg-red-600/90 text-white text-[10px] font-semibold">
                        原文件已移动
                      </span>
                    )}
                  </div>

                  {/* Star button */}
                  <button
                    onClick={(e) => void toggleFavorite(e, asset)}
                    className="absolute top-2 right-2 p-1.5 rounded-lg bg-black/55 hover:bg-black/80 transition-colors cursor-pointer"
                    title={asset.isFavorite ? '取消收藏' : '加入收藏夹'}
                  >
                    <Star
                      className="w-3.5 h-3.5"
                      style={{
                        color: asset.isFavorite ? '#F2A227' : '#ffffff',
                        fill: asset.isFavorite ? '#F2A227' : 'none',
                      }}
                    />
                  </button>

                  {/* Duration */}
                  <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/75 text-white text-[10.5px] font-medium tabular-nums">
                    {formatDuration(asset.duration)}
                  </span>
                </div>

                <div className="p-3 space-y-2 flex-1 flex flex-col justify-between">
                  <div className="space-y-1.5">
                    <div className="text-[13px] font-semibold line-clamp-2 leading-[19px] min-h-[38px]">
                      {asset.title}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11.5px]" style={{ color: 'var(--text-tertiary)' }}>
                      <span className="truncate">
                        {PLATFORMS[asset.platform]?.shortName || '视频'} · {asset.author || '未知'}
                      </span>
                      <span className="tabular-nums shrink-0">{formatBytes(asset.fileSize)}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                      {formatRelativeDate(asset.createdAt)}
                    </span>
                    <div className="flex items-center gap-0.5 opacity-70 group-hover:opacity-100">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onSendToToolbox(asset);
                        }}
                        className="p-1 rounded lumi-btn-ghost cursor-pointer"
                        title="在视频工具箱中处理"
                      >
                        <Scissors className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void window.lumifetch.showItemInFolder(asset.filePath);
                        }}
                        className="p-1 rounded lumi-btn-ghost cursor-pointer"
                        title="打开文件所在位置"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                      </button>
                      {asset.sourceUrl && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            void window.lumifetch.openExternalUrl(asset.sourceUrl);
                          }}
                          className="p-1 rounded lumi-btn-ghost cursor-pointer"
                          title="查看原视频网页"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="lumi-surface rounded-2xl overflow-hidden">
            <table className="w-full text-left border-collapse text-[12.5px]">
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-well)', color: 'var(--text-tertiary)' }}>
                  <th className="py-2.5 px-4 font-medium">素材</th>
                  <th className="py-2.5 px-3 font-medium">平台</th>
                  <th className="py-2.5 px-3 font-medium">规格 / 编码</th>
                  <th className="py-2.5 px-3 font-medium">时长</th>
                  <th className="py-2.5 px-3 font-medium">大小</th>
                  <th className="py-2.5 px-3 font-medium">收录时间</th>
                  <th className="py-2.5 px-4 font-medium text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((asset) => (
                  <tr
                    key={asset.id}
                    onClick={() => onOpenAsset(asset)}
                    className="cursor-pointer transition-colors hover:bg-white/[0.025]"
                    style={{ borderTop: '1px solid var(--border-hairline)' }}
                  >
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className="w-16 aspect-video rounded-md overflow-hidden shrink-0 flex items-center justify-center"
                          style={{ backgroundColor: 'var(--bg-well)' }}
                        >
                          {asset.thumbPath ? (
                            <img src={toMediaUrl(asset.thumbPath)} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <Film className="w-4 h-4 opacity-40" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="font-medium truncate max-w-xs">{asset.title}</div>
                          <div className="text-[11px] truncate" style={{ color: 'var(--text-tertiary)' }}>
                            {asset.author || '未知作者'}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <PlatformBadge platform={asset.platform} compact />
                    </td>
                    <td className="py-2.5 px-3 font-mono-code text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                      {asset.resolutionLabel || '—'} · {asset.vcodec?.toUpperCase() || '—'}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">{formatDuration(asset.duration)}</td>
                    <td className="py-2.5 px-3 tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      {formatBytes(asset.fileSize)}
                    </td>
                    <td className="py-2.5 px-3 text-[11.5px]" style={{ color: 'var(--text-tertiary)' }}>
                      {formatRelativeDate(asset.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={(e) => void toggleFavorite(e, asset)}
                          className="p-1.5 rounded lumi-btn-ghost cursor-pointer"
                          title="收藏"
                        >
                          <Star
                            className="w-3.5 h-3.5"
                            style={{
                              color: asset.isFavorite ? 'var(--accent)' : 'var(--text-tertiary)',
                              fill: asset.isFavorite ? 'var(--accent)' : 'none',
                            }}
                          />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onSendToToolbox(asset);
                          }}
                          className="p-1.5 rounded lumi-btn-ghost cursor-pointer"
                          title="视频工具箱"
                        >
                          <Scissors className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            void window.lumifetch.showItemInFolder(asset.filePath);
                          }}
                          className="p-1.5 rounded lumi-btn-ghost cursor-pointer"
                          title="打开位置"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
