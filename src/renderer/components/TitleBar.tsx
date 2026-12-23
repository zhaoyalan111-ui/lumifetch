import React from 'react';
import { Minus, Square, Copy, X, Sun, Moon, ArrowDownToLine } from 'lucide-react';
import type { NavSection, ThemeMode } from '@shared/types';
import { BrandMark } from './BrandMark';
import { formatSpeed } from '../utils/mediaUrl';

const SECTION_LABELS: Record<NavSection, string> = {
  home: '首页',
  new: '新建下载',
  downloads: '下载任务',
  library: '素材库',
  music: '音乐素材库',
  favorites: '收藏夹',
  toolbox: '视频工具箱',
  history: '历史记录',
  settings: '设置',
};

interface TitleBarProps {
  activeSection: NavSection;
  theme: ThemeMode;
  resolvedDark: boolean;
  isMaximized: boolean;
  activeCount: number;
  totalSpeedBps: number;
  onToggleTheme: () => void;
  onJumpDownloads: () => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  activeSection,
  resolvedDark,
  isMaximized,
  activeCount,
  totalSpeedBps,
  onToggleTheme,
  onJumpDownloads,
}) => {
  return (
    <header
      className="drag-region h-10 shrink-0 flex items-center justify-between pl-3.5 pr-1 select-none"
      style={{
        backgroundColor: 'var(--bg-sidebar)',
        borderBottom: '1px solid var(--border-hairline)',
      }}
    >
      {/* Left: Brand & Section Breadcrumb */}
      <div className="flex items-center gap-2.5 min-w-0">
        <BrandMark size={20} />
        <div className="flex items-center gap-1.5 text-[13px]">
          <span className="font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            LumiFetch
          </span>
          <span className="text-[11.5px] font-medium" style={{ color: 'var(--text-tertiary)' }}>
            拾光
          </span>
          <span className="mx-1 opacity-30">/</span>
          <span className="text-[12.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>
            {SECTION_LABELS[activeSection]}
          </span>
        </div>
      </div>

      {/* Right: Live speed pulse, theme switch, native window controls */}
      <div className="no-drag flex items-center gap-1">
        {activeCount > 0 && (
          <button
            onClick={onJumpDownloads}
            className="mr-1.5 flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11.5px] font-medium tabular-nums cursor-pointer transition-colors"
            style={{
              backgroundColor: 'var(--accent-soft)',
              color: 'var(--accent)',
            }}
            title="查看正在进行的下载任务"
          >
            <ArrowDownToLine className="w-3 h-3 animate-bounce" />
            <span>{activeCount} 个进行中</span>
            {totalSpeedBps > 0 && <span className="opacity-85">· {formatSpeed(totalSpeedBps)}</span>}
          </button>
        )}

        <button
          onClick={onToggleTheme}
          className="h-7 w-7 rounded-md flex items-center justify-center lumi-btn-ghost cursor-pointer"
          title={resolvedDark ? '切换为浅色模式' : '切换为深色模式'}
          aria-label="切换主题"
        >
          {resolvedDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>

        <div className="w-px h-3.5 mx-1" style={{ backgroundColor: 'var(--border-hairline)' }} />

        <button
          onClick={() => void window.lumifetch.minimizeWindow()}
          className="h-8 w-10 rounded-md flex items-center justify-center lumi-btn-ghost cursor-pointer"
          title="最小化"
          aria-label="最小化"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => void window.lumifetch.toggleMaximizeWindow()}
          className="h-8 w-10 rounded-md flex items-center justify-center lumi-btn-ghost cursor-pointer"
          title={isMaximized ? '还原窗口' : '最大化'}
          aria-label="最大化"
        >
          {isMaximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
        </button>
        <button
          onClick={() => void window.lumifetch.closeWindow()}
          className="h-8 w-10 rounded-md flex items-center justify-center transition-colors cursor-pointer hover:bg-red-500/90 hover:text-white"
          style={{ color: 'var(--text-secondary)' }}
          title="关闭窗口"
          aria-label="关闭"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
};
