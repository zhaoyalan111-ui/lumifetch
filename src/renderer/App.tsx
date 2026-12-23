import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AppSettings,
  Category,
  DownloadTask,
  EngineHealth,
  MediaAsset,
  NavSection,
  PlatformAuthState,
  ThemeMode,
} from '@shared/types';
import type { MusicAsset } from '@shared/music';
import { setMediaBaseUrl } from './utils/mediaUrl';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { ToastContainer, type ToastItem } from './components/Toast';
import { AssetDetailModal } from './components/AssetDetailModal';
import { HomeView } from './views/HomeView';
import { NewDownloadView } from './views/NewDownloadView';
import { DownloadsView } from './views/DownloadsView';
import { LibraryView } from './views/LibraryView';
import { MusicLibraryView } from './views/MusicLibraryView';
import { ToolboxView } from './views/ToolboxView';
import { HistoryView } from './views/HistoryView';
import { SettingsView } from './views/SettingsView';

const DEFAULT_SETTINGS: AppSettings = {
  downloadDir: 'D:\\VideoAssets',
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

export const App: React.FC = () => {
  const [section, setSection] = useState<NavSection>('home');
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [categories, setCategories] = useState<Category[]>([]);
  const [tasks, setTasks] = useState<DownloadTask[]>([]);
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [musicAssets, setMusicAssets] = useState<MusicAsset[]>([]);
  const [pendingMusicLink, setPendingMusicLink] = useState<string | null>(null);
  const [authStates, setAuthStates] = useState<PlatformAuthState[]>([]);
  const [engineHealth, setEngineHealth] = useState<EngineHealth | null>(null);
  const [appVersion, setAppVersion] = useState('1.0.0');
  const [isMaximized, setIsMaximized] = useState(false);

  const [selectedAsset, setSelectedAsset] = useState<MediaAsset | null>(null);
  const [toolboxAsset, setToolboxAsset] = useState<MediaAsset | null>(null);
  const [quickPasteText, setQuickPasteText] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Theme resolution
  const [systemPrefersDark, setSystemPrefersDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches,
  );

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const resolvedDark = useMemo(() => {
    if (settings.theme === 'dark') return true;
    if (settings.theme === 'light') return false;
    return systemPrefersDark;
  }, [settings.theme, systemPrefersDark]);

  useEffect(() => {
    const root = document.documentElement;
    if (resolvedDark) {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.add('light');
      root.classList.remove('dark');
    }
  }, [resolvedDark]);

  // Initial bootstrap & IPC subscriptions
  useEffect(() => {
    let active = true;
    void window.lumifetch.getBootstrap().then((data) => {
      if (!active) return;
      setSettings(data.settings);
      setCategories(data.categories);
      setTasks(data.tasks);
      setAssets(data.assets);
      setMusicAssets(data.musicAssets || []);
      setAuthStates(data.authStates);
      setEngineHealth(data.engineHealth);
      setMediaBaseUrl(data.mediaBaseUrl || '');
      setAppVersion(data.appVersion);
    });
    void window.lumifetch.isWindowMaximized().then((m) => {
      if (active) setIsMaximized(m);
    });

    const unsubMax = window.lumifetch.onWindowMaximizedChange(setIsMaximized);
    const unsubTask = window.lumifetch.onTaskUpdated((updated) => {
      setTasks((prev) => {
        const idx = prev.findIndex((t) => t.id === updated.id);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = updated;
          return copy;
        }
        return [updated, ...prev];
      });
    });
    const unsubAsset = window.lumifetch.onAssetCreated((asset) => {
      setAssets((prev) => [asset, ...prev.filter((a) => a.id !== asset.id)]);
      pushToast('success', `已收录至素材库：${asset.title}`);
    });
    const unsubMusic = window.lumifetch.onMusicAssetCreated((music) => {
      setMusicAssets((prev) => [music, ...prev.filter((m) => m.id !== music.id)]);
    });
    const unsubTrayPaste = window.lumifetch.onQuickPasteFromTray((text) => {
      setSection('home');
      setQuickPasteText(text);
    });

    return () => {
      active = false;
      unsubMax();
      unsubTask();
      unsubAsset();
      unsubMusic();
      unsubTrayPaste();
    };
  }, [pushToast]);

  // Global Ctrl+1..9 Raycast-style fast section navigation
  useEffect(() => {
    const order: NavSection[] = [
      'home',
      'new',
      'downloads',
      'library',
      'music',
      'favorites',
      'toolbox',
      'history',
      'settings',
    ];
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        const idx = Number(e.key) - 1;
        if (idx >= 0 && idx < order.length) {
          e.preventDefault();
          setSection(order[idx]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleUpdateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    const next = await window.lumifetch.updateSettings(patch);
    setSettings(next);
  }, []);

  const handleToggleTheme = useCallback(() => {
    const next: ThemeMode = resolvedDark ? 'light' : 'dark';
    void handleUpdateSettings({ theme: next });
  }, [resolvedDark, handleUpdateSettings]);

  const refreshTasks = useCallback(() => {
    void window.lumifetch.listDownloadTasks().then(setTasks);
  }, []);

  const refreshCategories = useCallback(() => {
    void window.lumifetch.listCategories().then(setCategories);
  }, []);

  const handleAssetUpdated = useCallback((updated: MediaAsset) => {
    setAssets((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
    setSelectedAsset((prev) => (prev?.id === updated.id ? updated : prev));
  }, []);

  const handleAssetDeleted = useCallback((id: string) => {
    setAssets((prev) => prev.filter((a) => a.id !== id));
    setSelectedAsset((prev) => (prev?.id === id ? null : prev));
  }, []);

  const handleSendToToolbox = useCallback((asset: MediaAsset) => {
    setToolboxAsset(asset);
    setSection('toolbox');
  }, []);

  const activeDownloads = useMemo(
    () =>
      tasks.filter((t) =>
        ['queued', 'parsing', 'downloading', 'merging', 'transcoding'].includes(t.status),
      ),
    [tasks],
  );

  const totalSpeedBps = useMemo(
    () => activeDownloads.reduce((sum, t) => sum + (t.speedBps || 0), 0),
    [activeDownloads],
  );

  const favoriteCount = useMemo(() => assets.filter((a) => a.isFavorite).length, [assets]);

  return (
    <div
      className="h-screen w-screen flex flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
    >
      <TitleBar
        activeSection={section}
        theme={settings.theme}
        resolvedDark={resolvedDark}
        isMaximized={isMaximized}
        activeCount={activeDownloads.length}
        totalSpeedBps={totalSpeedBps}
        onToggleTheme={handleToggleTheme}
        onJumpDownloads={() => setSection('downloads')}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Sidebar
          active={section}
          onSelect={setSection}
          activeDownloadCount={activeDownloads.length}
          assetCount={assets.length}
          musicCount={musicAssets.length}
          favoriteCount={favoriteCount}
          downloadDir={settings.downloadDir}
          engineHealth={engineHealth}
        />

        <main className="flex-1 min-w-0 overflow-hidden relative">
          {section === 'home' && (
            <HomeView
              settings={settings}
              tasks={tasks}
              assets={assets}
              quickPasteText={quickPasteText}
              onConsumeQuickPaste={() => setQuickPasteText(null)}
              onNavigate={setSection}
              onOpenAsset={setSelectedAsset}
              onRouteMusicLink={(rawLink) => {
                setPendingMusicLink(rawLink);
                setSection('music');
              }}
              onToast={pushToast}
            />
          )}
          {section === 'new' && (
            <NewDownloadView
              settings={settings}
              onToast={pushToast}
              onJumpDownloads={() => setSection('downloads')}
              onOpenAsset={setSelectedAsset}
              onRouteMusicLink={(rawLink) => {
                setPendingMusicLink(rawLink);
                setSection('music');
              }}
            />
          )}
          {section === 'downloads' && (
            <DownloadsView
              tasks={tasks}
              onRefresh={refreshTasks}
              onToast={pushToast}
              onJumpSettings={() => setSection('settings')}
            />
          )}
          {section === 'library' && (
            <LibraryView
              assets={assets}
              categories={categories}
              onOpenAsset={setSelectedAsset}
              onAssetUpdated={handleAssetUpdated}
              onSendToToolbox={handleSendToToolbox}
              onCategoriesChanged={refreshCategories}
              onAssetsImported={(imp) =>
                setAssets((prev) => [
                  ...imp,
                  ...prev.filter((p) => !imp.some((i) => i.id === p.id)),
                ])
              }
              onToast={pushToast}
            />
          )}
          {section === 'music' && (
            <MusicLibraryView
              musicAssets={musicAssets}
              initialLink={pendingMusicLink}
              onConsumeInitialLink={() => setPendingMusicLink(null)}
              onMusicAdded={(added) =>
                setMusicAssets((prev) => [
                  ...added,
                  ...prev.filter((p) => !added.some((a) => a.id === p.id)),
                ])
              }
              onMusicUpdated={(updated) =>
                setMusicAssets((prev) => prev.map((m) => (m.id === updated.id ? updated : m)))
              }
              onMusicDeleted={(id) =>
                setMusicAssets((prev) => prev.filter((m) => m.id !== id))
              }
              onToast={pushToast}
            />
          )}
          {section === 'favorites' && (
            <LibraryView
              assets={assets}
              categories={categories}
              favoritesOnly
              onOpenAsset={setSelectedAsset}
              onAssetUpdated={handleAssetUpdated}
              onSendToToolbox={handleSendToToolbox}
              onCategoriesChanged={refreshCategories}
              onAssetsImported={() => undefined}
              onToast={pushToast}
            />
          )}
          {section === 'toolbox' && (
            <ToolboxView assets={assets} initialAsset={toolboxAsset} onToast={pushToast} />
          )}
          {section === 'history' && (
            <HistoryView tasks={tasks} onRefresh={refreshTasks} onToast={pushToast} />
          )}
          {section === 'settings' && (
            <SettingsView
              settings={settings}
              engineHealth={engineHealth}
              authStates={authStates}
              appVersion={appVersion}
              onUpdateSettings={handleUpdateSettings}
              onAuthChanged={setAuthStates}
              onEngineHealthChanged={setEngineHealth}
              onToast={pushToast}
            />
          )}
        </main>
      </div>

      <AssetDetailModal
        asset={selectedAsset}
        categories={categories}
        onClose={() => setSelectedAsset(null)}
        onUpdated={handleAssetUpdated}
        onDeleted={handleAssetDeleted}
        onSendToToolbox={handleSendToToolbox}
        onMusicExtracted={(music) => {
          setMusicAssets((prev) => [music, ...prev.filter((m) => m.id !== music.id)]);
          setSelectedAsset(null);
          setSection('music');
        }}
        onToast={pushToast}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};
