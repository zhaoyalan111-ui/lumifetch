import React from 'react';
import {
  Home,
  PlusCircle,
  Download,
  Film,
  Music,
  Star,
  Scissors,
  History,
  Settings,
  FolderOpen,
} from 'lucide-react';
import type { EngineHealth, NavSection } from '@shared/types';

interface SidebarProps {
  active: NavSection;
  onSelect: (section: NavSection) => void;
  activeDownloadCount: number;
  assetCount: number;
  musicCount: number;
  favoriteCount: number;
  downloadDir: string;
  engineHealth: EngineHealth | null;
}

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: React.FC<{ className?: string; style?: React.CSSProperties }>;
  group: 'capture' | 'manage' | 'system';
}> = [
  { id: 'home', label: '首页', icon: Home, group: 'capture' },
  { id: 'new', label: '新建下载', icon: PlusCircle, group: 'capture' },
  { id: 'downloads', label: '下载任务', icon: Download, group: 'capture' },
  { id: 'library', label: '素材库', icon: Film, group: 'manage' },
  { id: 'music', label: '音乐素材库', icon: Music, group: 'manage' },
  { id: 'favorites', label: '收藏夹', icon: Star, group: 'manage' },
  { id: 'toolbox', label: '视频工具箱', icon: Scissors, group: 'manage' },
  { id: 'history', label: '历史记录', icon: History, group: 'system' },
  { id: 'settings', label: '设置', icon: Settings, group: 'system' },
];

export const Sidebar: React.FC<SidebarProps> = ({
  active,
  onSelect,
  activeDownloadCount,
  assetCount,
  musicCount,
  favoriteCount,
  downloadDir,
  engineHealth,
}) => {
  const enginesReady = Boolean(
    engineHealth?.ytdlp.available && engineHealth?.ffmpeg.available && engineHealth?.ffprobe.available,
  );

  const renderGroup = (group: 'capture' | 'manage' | 'system', title?: string) => {
    const items = NAV_ITEMS.filter((i) => i.group === group);
    return (
      <div className="space-y-0.5">
        {title && (
          <div
            className="px-2.5 pt-3 pb-1 text-[10.5px] font-semibold uppercase tracking-wider"
            style={{ color: 'var(--text-tertiary)' }}
          >
            {title}
          </div>
        )}
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          let badge: number | null = null;
          if (item.id === 'downloads' && activeDownloadCount > 0) badge = activeDownloadCount;
          if (item.id === 'library' && assetCount > 0) badge = assetCount;
          if (item.id === 'music' && musicCount > 0) badge = musicCount;
          if (item.id === 'favorites' && favoriteCount > 0) badge = favoriteCount;

          return (
            <button
              key={item.id}
              onClick={() => onSelect(item.id)}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-all cursor-pointer relative"
              style={{
                backgroundColor: isActive ? 'var(--bg-nav-active)' : 'transparent',
                color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                border: isActive ? '1px solid var(--border-hairline)' : '1px solid transparent',
                boxShadow: isActive ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
              }}
            >
              {isActive && (
                <span
                  className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r-full"
                  style={{ backgroundColor: 'var(--accent)' }}
                />
              )}
              <Icon
                className="w-4 h-4 shrink-0"
                style={{ color: isActive ? 'var(--accent)' : 'var(--text-tertiary)' } as React.CSSProperties}
              />
              <span className="flex-1 text-left truncate">{item.label}</span>
              {badge !== null && (
                <span
                  className="px-1.5 py-0.5 rounded-md text-[10.5px] font-semibold tabular-nums"
                  style={{
                    backgroundColor:
                      item.id === 'downloads' ? 'var(--accent-soft)' : 'var(--bg-well)',
                    color: item.id === 'downloads' ? 'var(--accent)' : 'var(--text-tertiary)',
                  }}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <aside
      className="w-[216px] shrink-0 flex flex-col justify-between px-2.5 py-3 select-none"
      style={{
        backgroundColor: 'var(--bg-sidebar)',
        borderRight: '1px solid var(--border-hairline)',
      }}
    >
      <nav className="space-y-1">
        {renderGroup('capture', '采集')}
        {renderGroup('manage', '资产与处理')}
        {renderGroup('system', '记录与偏好')}
      </nav>

      {/* Bottom local engine & folder status card */}
      <div className="space-y-1.5 pt-3" style={{ borderTop: '1px solid var(--border-hairline)' }}>
        <button
          onClick={() => void window.lumifetch.openPath(downloadDir)}
          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11.5px] lumi-btn-ghost cursor-pointer"
          title={`打开默认下载目录：${downloadDir}`}
        >
          <FolderOpen className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-tertiary)' }} />
          <span className="truncate text-left">{downloadDir || 'D:\\VideoAssets'}</span>
        </button>

        <button
          onClick={() => onSelect('settings')}
          className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11.5px] lumi-btn-ghost cursor-pointer"
          title="查看本地引擎状态"
        >
          <span className="flex items-center gap-2">
            <span
              className="w-2 h-2 rounded-full"
              style={{ backgroundColor: enginesReady ? 'var(--success)' : 'var(--accent)' }}
            />
            <span>{enginesReady ? '本地引擎就绪' : '检测引擎依赖'}</span>
          </span>
          <span className="font-mono-code text-[10px]" style={{ color: 'var(--text-tertiary)' }}>
            LOCAL
          </span>
        </button>
      </div>
    </aside>
  );
};
