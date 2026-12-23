import React, { useMemo, useState } from 'react';
import {
  Search,
  ExternalLink,
  Copy,
  RotateCcw,
  FolderOpen,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Clock,
} from 'lucide-react';
import { formatBytes } from '@shared/platforms';
import type { DownloadTask } from '@shared/types';
import { PlatformBadge } from '../components/PlatformBadge';
import { formatDateTime } from '../utils/mediaUrl';

interface HistoryViewProps {
  tasks: DownloadTask[];
  onRefresh: () => void;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({ tasks, onRefresh, onToast }) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'failed'>('all');

  const items = useMemo(() => {
    return tasks.filter((t) => {
      if (statusFilter === 'completed' && t.status !== 'completed') return false;
      if (statusFilter === 'failed' && t.status !== 'failed' && t.status !== 'cancelled') return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return (
          t.title.toLowerCase().includes(q) ||
          t.author.toLowerCase().includes(q) ||
          t.url.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [tasks, search, statusFilter]);

  return (
    <div className="h-full flex flex-col">
      <div
        className="px-8 py-5 flex items-center justify-between gap-4 shrink-0"
        style={{ borderBottom: '1px solid var(--border-hairline)' }}
      >
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight">历史记录</h1>
          <p className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
            所有下载记录本地持久保存，可随时回溯来源网页、复制链接或重新下载。
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="lumi-input rounded-lg px-2.5 py-1.5 flex items-center gap-2 w-60">
            <Search className="w-3.5 h-3.5" style={{ color: 'var(--text-tertiary)' }} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索标题、作者或链接…"
              className="bg-transparent border-0 outline-none text-[12.5px] flex-1 select-text"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'completed' | 'failed')}
            className="lumi-input rounded-lg px-2.5 py-1.5 text-[12.5px] cursor-pointer"
          >
            <option value="all">全部状态</option>
            <option value="completed">仅已完成</option>
            <option value="failed">失败 / 已取消</option>
          </select>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-8 py-5">
        <div className="w-full">
          {items.length === 0 ? (
            <div className="h-60 flex flex-col items-center justify-center text-center space-y-2">
              <Clock className="w-8 h-8 opacity-30" />
              <div className="text-[13.5px]" style={{ color: 'var(--text-secondary)' }}>
                暂无历史记录
              </div>
            </div>
          ) : (
            <div className="lumi-surface rounded-2xl overflow-hidden">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-well)', color: 'var(--text-tertiary)' }}>
                    <th className="py-2.5 px-4 font-medium">视频标题与来源</th>
                    <th className="py-2.5 px-3 font-medium">平台</th>
                    <th className="py-2.5 px-3 font-medium">规格</th>
                    <th className="py-2.5 px-3 font-medium">状态</th>
                    <th className="py-2.5 px-3 font-medium">时间</th>
                    <th className="py-2.5 px-4 font-medium text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr
                      key={item.id}
                      className="transition-colors hover:bg-white/[0.02]"
                      style={{ borderTop: '1px solid var(--border-hairline)' }}
                    >
                      <td className="py-3 px-4 max-w-xs">
                        <div className="font-medium truncate select-text">{item.title}</div>
                        <div
                          className="text-[11px] truncate font-mono-code"
                          style={{ color: 'var(--text-tertiary)' }}
                        >
                          {item.canonicalUrl || item.url}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <PlatformBadge platform={item.platform} compact />
                      </td>
                      <td className="py-3 px-3 tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        <div>{item.qualityLabel}</div>
                        <div className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                          {formatBytes(item.totalBytes || item.downloadedBytes)}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        {item.status === 'completed' ? (
                          <span className="inline-flex items-center gap-1 text-[12px]" style={{ color: 'var(--success)' }}>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>成功</span>
                          </span>
                        ) : item.status === 'failed' ? (
                          <span
                            className="inline-flex items-center gap-1 text-[12px]"
                            style={{ color: 'var(--danger)' }}
                            title={item.errorMessage}
                          >
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>失败</span>
                          </span>
                        ) : (
                          <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                            {item.phaseText}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-[11.5px] tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                        {formatDateTime(item.completedAt || item.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          {item.outputPath && (
                            <button
                              onClick={() => void window.lumifetch.showItemInFolder(item.outputPath)}
                              className="p-1.5 rounded-md lumi-btn-ghost cursor-pointer"
                              title="打开文件所在位置"
                            >
                              <FolderOpen className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() => void window.lumifetch.openExternalUrl(item.canonicalUrl || item.url)}
                            className="p-1.5 rounded-md lumi-btn-ghost cursor-pointer"
                            title="查看原视频网页"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={async () => {
                              await window.lumifetch.writeClipboardText(item.canonicalUrl || item.url);
                              onToast('info', '已复制原视频链接');
                            }}
                            className="p-1.5 rounded-md lumi-btn-ghost cursor-pointer"
                            title="复制链接"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={async () => {
                              await window.lumifetch.enqueueDownload({
                                url: item.canonicalUrl || item.url,
                                platform: item.platform,
                                qualityMode: item.qualityMode,
                                downloadCover: item.downloadCover,
                                downloadSubtitles: item.downloadSubtitles,
                                forceRedownload: true,
                              });
                              onToast('success', '已重新加入下载队列');
                            }}
                            className="p-1.5 rounded-md lumi-btn-ghost cursor-pointer"
                            title="重新下载"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={async () => {
                              await window.lumifetch.deleteDownloadTask(item.id);
                              onRefresh();
                            }}
                            className="p-1.5 rounded-md lumi-btn-ghost cursor-pointer"
                            title="删除记录"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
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
    </div>
  );
};
