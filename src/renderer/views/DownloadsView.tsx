import React, { useMemo, useState } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  X,
  FolderOpen,
  Trash2,
  Film,
  Copy,
  AlertCircle,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  ExternalLink,
} from 'lucide-react';
import { formatBytes } from '@shared/platforms';
import type { DownloadTask } from '@shared/types';
import { PlatformBadge } from '../components/PlatformBadge';
import { formatEta, formatSpeed } from '../utils/mediaUrl';

interface DownloadsViewProps {
  tasks: DownloadTask[];
  onRefresh: () => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
  onJumpSettings: () => void;
}

type FilterTab = 'all' | 'active' | 'completed' | 'paused' | 'failed';

export const DownloadsView: React.FC<DownloadsViewProps> = ({
  tasks,
  onRefresh,
  onToast,
  onJumpSettings,
}) => {
  const [filter, setFilter] = useState<FilterTab>('all');

  const counts = useMemo(() => {
    const active = tasks.filter((t) =>
      ['queued', 'parsing', 'downloading', 'merging', 'transcoding'].includes(t.status),
    ).length;
    const completed = tasks.filter((t) => t.status === 'completed').length;
    const paused = tasks.filter((t) => t.status === 'paused').length;
    const failed = tasks.filter((t) => t.status === 'failed' || t.status === 'cancelled').length;
    return { all: tasks.length, active, completed, paused, failed };
  }, [tasks]);

  const filtered = useMemo(() => {
    if (filter === 'active') {
      return tasks.filter((t) =>
        ['queued', 'parsing', 'downloading', 'merging', 'transcoding'].includes(t.status),
      );
    }
    if (filter === 'completed') return tasks.filter((t) => t.status === 'completed');
    if (filter === 'paused') return tasks.filter((t) => t.status === 'paused');
    if (filter === 'failed') return tasks.filter((t) => t.status === 'failed' || t.status === 'cancelled');
    return tasks;
  }, [tasks, filter]);

  const tabs: Array<{ id: FilterTab; label: string; count: number }> = [
    { id: 'all', label: '全部', count: counts.all },
    { id: 'active', label: '进行中', count: counts.active },
    { id: 'paused', label: '已暂停', count: counts.paused },
    { id: 'completed', label: '已完成', count: counts.completed },
    { id: 'failed', label: '失败/取消', count: counts.failed },
  ];

  return (
    <div className="h-full flex flex-col">
      {/* Header Toolbar */}
      <div
        className="px-8 py-5 flex items-center justify-between gap-4 shrink-0"
        style={{ borderBottom: '1px solid var(--border-hairline)' }}
      >
        <div className="space-y-2">
          <h1 className="text-[20px] font-semibold tracking-tight">下载任务</h1>
          <div className="flex items-center gap-1.5 flex-wrap">
            {tabs.map((t) => {
              const active = filter === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setFilter(t.id)}
                  className="px-2.5 py-1 rounded-lg text-[12px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--bg-surface-hover)' : 'transparent',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    border: `1px solid ${active ? 'var(--border-strong)' : 'transparent'}`,
                  }}
                >
                  <span>{t.label}</span>
                  <span className="text-[11px] tabular-nums opacity-70">{t.count}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={async () => {
              await window.lumifetch.pauseAllDownloads();
              onToast('info', '已暂停全部进行中的任务');
            }}
            disabled={counts.active === 0}
            className="lumi-btn-secondary px-3 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <PauseCircle className="w-3.5 h-3.5" />
            <span>全部暂停</span>
          </button>
          <button
            onClick={async () => {
              await window.lumifetch.resumeAllDownloads();
              onToast('info', '已恢复暂停的下载任务');
            }}
            disabled={counts.paused === 0}
            className="lumi-btn-secondary px-3 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <PlayCircle className="w-3.5 h-3.5" />
            <span>全部继续</span>
          </button>
          <button
            onClick={async () => {
              await window.lumifetch.clearCompletedTasks();
              onRefresh();
              onToast('info', '已清理已结束的任务记录');
            }}
            disabled={counts.completed + counts.failed === 0}
            className="lumi-btn-secondary px-3 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>清理已结束</span>
          </button>
        </div>
      </div>

      {/* Task List */}
      <div className="flex-1 overflow-y-auto px-8 py-5">
        {filtered.length === 0 ? (
          <div className="h-64 flex flex-col items-center justify-center text-center space-y-2">
            <Film className="w-9 h-9 opacity-30" />
            <div className="text-[14px] font-medium" style={{ color: 'var(--text-secondary)' }}>
              当前暂无匹配的下载任务
            </div>
            <p className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
              可在首页或「新建下载」粘贴视频链接即可开始本地下载
            </p>
          </div>
        ) : (
          <div className="w-full space-y-3">
            {filtered.map((task) => {
              const isRunning = ['queued', 'parsing', 'downloading', 'merging', 'transcoding'].includes(
                task.status,
              );
              const isPaused = task.status === 'paused';
              const isCompleted = task.status === 'completed';
              const isFailed = task.status === 'failed';

              const barColor = isCompleted
                ? 'var(--success)'
                : isFailed
                  ? 'var(--danger)'
                  : isPaused
                    ? 'var(--text-tertiary)'
                    : 'var(--accent)';

              return (
                <div key={task.id} className="lumi-surface rounded-2xl p-4 space-y-3">
                  <div className="flex items-start gap-4">
                    {/* Cover */}
                    <div
                      className="w-36 aspect-video rounded-xl overflow-hidden shrink-0 flex items-center justify-center relative"
                      style={{ backgroundColor: 'var(--bg-well)' }}
                    >
                      {task.thumbnailUrl ? (
                        <img
                          src={task.thumbnailUrl}
                          alt={task.title}
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <Film className="w-6 h-6" style={{ color: 'var(--text-tertiary)' }} />
                      )}
                      <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[10px] font-medium">
                        {task.qualityLabel}
                      </span>
                    </div>

                    {/* Details + Progress */}
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="text-[14px] font-semibold truncate select-text">
                            {task.title}
                          </div>
                          <div className="flex items-center gap-2 flex-wrap text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                            <PlatformBadge platform={task.platform} compact />
                            {task.author && <span>{task.author}</span>}
                            <span
                              className="px-1.5 py-0.5 rounded text-[10.5px]"
                              style={{
                                backgroundColor: task.qualityMode === 'gif' ? 'var(--accent-soft)' : 'var(--bg-well)',
                                color: task.qualityMode === 'gif' ? 'var(--accent)' : 'var(--text-tertiary)',
                              }}
                            >
                              {task.qualityMode === 'gif'
                                ? 'GIF 动图'
                                : task.qualityMode === 'compatible'
                                  ? '剪辑兼容 H.264'
                                  : '原始质量'}
                            </span>
                          </div>
                        </div>

                        {/* Actions */}
                        <div className="flex items-center gap-1 shrink-0">
                          {isRunning && (
                            <button
                              onClick={() => void window.lumifetch.pauseDownload(task.id)}
                              className="p-2 rounded-lg lumi-btn-secondary cursor-pointer"
                              title="暂停（保留断点续传缓存）"
                            >
                              <Pause className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {(isPaused || isFailed || task.status === 'cancelled') && (
                            <button
                              onClick={() => void window.lumifetch.resumeDownload(task.id)}
                              className="p-2 rounded-lg lumi-btn-secondary cursor-pointer"
                              title={isPaused ? '继续下载' : '重新尝试'}
                            >
                              {isPaused ? <Play className="w-3.5 h-3.5" /> : <RotateCcw className="w-3.5 h-3.5" />}
                            </button>
                          )}
                          {isRunning && (
                            <button
                              onClick={() => void window.lumifetch.cancelDownload(task.id)}
                              className="p-2 rounded-lg lumi-btn-ghost cursor-pointer"
                              title="取消下载并清理临时文件"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {isCompleted && task.outputPath && (
                            <button
                              onClick={() => void window.lumifetch.showItemInFolder(task.outputPath)}
                              className="px-2.5 py-1.5 rounded-lg lumi-btn-secondary text-[12px] flex items-center gap-1.5 cursor-pointer"
                              title="在资源管理器中定位文件"
                            >
                              <FolderOpen className="w-3.5 h-3.5" />
                              <span>打开位置</span>
                            </button>
                          )}
                          {task.canonicalUrl && (
                            <button
                              onClick={() => void window.lumifetch.openExternalUrl(task.canonicalUrl)}
                              className="p-2 rounded-lg lumi-btn-ghost cursor-pointer"
                              title="查看原始网页"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {!isRunning && (
                            <button
                              onClick={async () => {
                                await window.lumifetch.deleteDownloadTask(task.id);
                                onRefresh();
                              }}
                              className="p-2 rounded-lg lumi-btn-ghost cursor-pointer"
                              title="移除任务记录"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Progress Bar */}
                      <div className="space-y-1.5">
                        <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-well)' }}>
                          <div
                            className="h-full rounded-full transition-all duration-200"
                            style={{
                              width: `${isCompleted ? 100 : Math.max(2, task.progress)}%`,
                              backgroundColor: barColor,
                            }}
                          />
                        </div>
                        <div
                          className="flex items-center justify-between text-[11.5px] tabular-nums"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          <div className="flex items-center gap-2">
                            {isCompleted && (
                              <CheckCircle2 className="w-3.5 h-3.5" style={{ color: 'var(--success)' }} />
                            )}
                            {isFailed && (
                              <AlertCircle className="w-3.5 h-3.5" style={{ color: 'var(--danger)' }} />
                            )}
                            <span>{task.phaseText}</span>
                            {task.downloadedBytes > 0 && (
                              <span style={{ color: 'var(--text-tertiary)' }}>
                                · {formatBytes(task.downloadedBytes)}
                                {task.totalBytes ? ` / ${formatBytes(task.totalBytes)}` : ''}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3">
                            {isRunning && task.speedBps > 0 && <span>{formatSpeed(task.speedBps)}</span>}
                            {isRunning && task.etaSeconds != null && (
                              <span style={{ color: 'var(--text-tertiary)' }}>
                                剩余 {formatEta(task.etaSeconds)}
                              </span>
                            )}
                            <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                              {isCompleted ? '100%' : `${task.progress.toFixed(1)}%`}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Error Details Box */}
                      {isFailed && task.errorMessage && (
                        <div
                          className="rounded-xl px-3 py-2 flex items-center justify-between gap-3 text-[12px]"
                          style={{
                            backgroundColor: 'var(--danger-soft)',
                            border: '1px solid rgba(239,68,68,0.24)',
                          }}
                        >
                          <span className="select-text">{task.errorMessage}</span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {task.errorMessage.includes('账号授权') && (
                              <button
                                onClick={onJumpSettings}
                                className="lumi-btn-secondary px-2 py-1 rounded text-[11.5px] cursor-pointer"
                              >
                                本地授权
                              </button>
                            )}
                            <button
                              onClick={async () => {
                                await window.lumifetch.writeClipboardText(
                                  `${task.errorMessage}\n${task.errorDetail}`,
                                );
                                onToast('info', '已复制错误信息');
                              }}
                              className="lumi-btn-secondary px-2 py-1 rounded text-[11.5px] flex items-center gap-1 cursor-pointer"
                            >
                              <Copy className="w-3 h-3" />
                              <span>复制报错</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
