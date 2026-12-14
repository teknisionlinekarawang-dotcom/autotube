import { useCallback, useEffect, useRef, useState } from 'react';
import { Menu } from 'lucide-react';
import type {
  ActiveNavSection,
  AppSettings,
  CalendarItem,
  ChannelProfile,
  CloudProjectSummary,
  PerformanceEntry,
  ProductionStatus,
  PromptTemplate,
  ToastMessage,
  VideoPackage,
} from './types';
import { storageService, type PersistedWorkspace } from './services/storageService';
import {
  DEFAULT_PROJECT_ID,
  DEFAULT_PROJECT_NAME,
  workspaceSyncService,
} from './services/workspaceSyncService';
import { createDemoWorkspace, DEFAULT_SETTINGS } from './utils/demoData';
import { getGlobalProviderLabel } from './utils/aiProviderResolution';
import {
  applyAccountPlanToSettings,
  getPlanTierProfile,
  type GoogleAccountPlan,
  type GooglePlanSource,
} from './utils/accountPlanTier';
import { geminiService, subscribeAiFallbackNotice } from './services/geminiService';
import { triggerBlobDownload } from './services/exportService';
import { useAuth } from './contexts/AuthContext';
import { Sidebar } from './components/Sidebar';
import { ToastContainer } from './components/ToastContainer';
import { OnboardingWizard } from './components/OnboardingWizard';
import { TodayDashboard } from './components/TodayDashboard';
import { ChannelSetupView } from './components/ChannelSetupView';
import { CalendarView } from './components/CalendarView';
import { KanbanView } from './components/KanbanView';
import { VideoPackageStudio } from './components/VideoPackageStudio';
import { MediaStudioPage } from './components/MediaStudioPage';
import { AnalyticsView } from './components/AnalyticsView';
import { TemplateLibraryView } from './components/TemplateLibraryView';
import { SettingsView } from './components/SettingsView';
import { LiveVoiceStudio } from './components/LiveVoiceStudio';
import { CustomVideoPlannerModal } from './components/CustomVideoPlannerModal';

const PAGE_TITLES: Record<ActiveNavSection, string> = {
  today: 'Ringkasan Produksi Hari Ini',
  calendar: 'Kalender Konten Harian',
  kanban: 'Papan Kanban Produksi',
  package: 'Studio Paket Video Lengkap',
  media: 'Produksi Media & AI Studio',
  analytics: 'Analitik & Optimasi Konten',
  templates: 'Library Template Prompt',
  channels: 'Setup Profil Channel',
  settings: 'Pengaturan & API AI Eksternal',
};

export default function App() {
  const { user, loading: authLoading, claimPlan, signInWithGoogle, logout, refreshClaims } =
    useAuth();

  const [workspace, setWorkspace] = useState<PersistedWorkspace>(() =>
    storageService.loadWorkspace()
  );
  const [activeNav, setActiveNav] = useState<ActiveNavSection>('today');
  const [selectedCalendarId, setSelectedCalendarId] = useState<string>('');
  const [selectedPackageId, setSelectedPackageId] = useState<string>('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [liveVoiceOpen, setLiveVoiceOpen] = useState(false);
  const [customPlanner, setCustomPlanner] = useState<{
    open: boolean;
    initialTopic: string;
    autoStart: boolean;
  }>({ open: false, initialTopic: '', autoStart: false });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [cloudProjects, setCloudProjects] = useState<CloudProjectSummary[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>(DEFAULT_PROJECT_ID);
  const [activeProjectName, setActiveProjectName] = useState<string>(DEFAULT_PROJECT_NAME);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>(
    'idle'
  );

  const syncTimerRef = useRef<number | null>(null);
  const skipNextRemoteSaveRef = useRef(false);
  const cloudReadyForUidRef = useRef<string | null>(null);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  const notify = useCallback(
    (type: ToastMessage['type'], title: string, description?: string) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev, { id, type, title, description }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  useEffect(() => {
    let lastShownAt = 0;
    return subscribeAiFallbackNotice((evt) => {
      const now = Date.now();
      if (now - lastShownAt < 4000) return;
      lastShownAt = now;
      notify(
        'info',
        'Auto-Fallback Model AI Aktif',
        `${evt.fromModel} dialihkan otomatis ke ${evt.toModel} agar proses tetap berjalan.`
      );
    });
  }, [notify]);

  // Apply light/dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (workspace.settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [workspace.settings.theme]);

  // Persist to localStorage + debounced Firestore sync if authenticated
  useEffect(() => {
    storageService.saveChannels(workspace.channels);
    storageService.saveCalendarItems(workspace.calendarItems);
    storageService.savePackages(workspace.packages);
    storageService.savePerformance(workspace.performance);
    storageService.saveTemplates(workspace.templates);
    storageService.saveSettings(workspace.settings);
    storageService.saveActiveChannelId(workspace.activeChannelId);
    storageService.saveOnboarded(workspace.onboarded);

    if (!user || cloudReadyForUidRef.current !== user.uid) return;
    if (skipNextRemoteSaveRef.current) {
      skipNextRemoteSaveRef.current = false;
      return;
    }

    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    setCloudSyncStatus('syncing');
    syncTimerRef.current = window.setTimeout(async () => {
      try {
        await workspaceSyncService.saveRemoteWorkspace(
          '',
          workspace,
          activeProjectId,
          activeProjectName
        );
        setCloudSyncStatus('synced');
      } catch {
        setCloudSyncStatus('error');
      }
    }, 1100);
  }, [workspace, user, activeProjectId, activeProjectName]);

  // Pull active Firestore project, Google Account plan tier, & subscribe to user's cloud project list on Google login
  useEffect(() => {
    if (!user) {
      cloudReadyForUidRef.current = null;
      setCloudProjects([]);
      setCloudSyncStatus('idle');
      return;
    }
    cloudReadyForUidRef.current = null;
    let active = true;
    let unsubscribeProjects: (() => void) | null = null;

    (async () => {
      try {
        setCloudSyncStatus('syncing');
        const [resolvedProjectId, builtinStatus] = await Promise.all([
          workspaceSyncService.ensureCurrentUserProfile(DEFAULT_PROJECT_ID, claimPlan),
          geminiService.getBuiltinAgentStatus(false).catch(() => null),
        ]);
        if (!active) return;

        const profilePlan = await workspaceSyncService.getUserAccountPlan().catch(() => ({
          accountPlan: 'standard' as GoogleAccountPlan,
          planSource: 'default' as GooglePlanSource,
        }));
        if (!active) return;

        const effectivePlan: GoogleAccountPlan =
          claimPlan ||
          (profilePlan.accountPlan !== 'standard'
            ? profilePlan.accountPlan
            : workspaceRef.current.settings.googleAccountPlan || 'standard');
        const effectiveSource: GooglePlanSource = claimPlan
          ? 'claims'
          : profilePlan.accountPlan !== 'standard'
            ? profilePlan.planSource
            : workspaceRef.current.settings.googleAccountPlanSource || 'default';

        setActiveProjectId(resolvedProjectId);
        unsubscribeProjects = workspaceSyncService.subscribeCloudProjects((projects) => {
          if (active) setCloudProjects(projects);
        });

        const res = await workspaceSyncService.fetchRemoteWorkspace('', resolvedProjectId);
        if (!active) return;

        setActiveProjectName(res.projectName || DEFAULT_PROJECT_NAME);
        if (res.hasRemoteData && res.workspace.channels.length > 0) {
          const baseSettings: AppSettings = {
            ...res.workspace.settings,
            builtinAvailableModels:
              builtinStatus?.models && builtinStatus.models.length > 0
                ? builtinStatus.models
                : res.workspace.settings.builtinAvailableModels,
          };
          const alignedSettings = applyAccountPlanToSettings(
            baseSettings,
            effectivePlan,
            effectiveSource
          );
          skipNextRemoteSaveRef.current = true;
          cloudReadyForUidRef.current = user.uid;
          setWorkspace({
            ...res.workspace,
            settings: alignedSettings,
          });
          setCloudSyncStatus('synced');
          notify(
            'info',
            'Proyek Firestore dipulihkan',
            `${res.projectName} · Paket ${getPlanTierProfile(effectivePlan).shortLabel}`
          );
        } else {
          const baseSettings: AppSettings = {
            ...workspaceRef.current.settings,
            builtinAvailableModels:
              builtinStatus?.models && builtinStatus.models.length > 0
                ? builtinStatus.models
                : workspaceRef.current.settings.builtinAvailableModels,
          };
          const alignedSettings = applyAccountPlanToSettings(
            baseSettings,
            effectivePlan,
            effectiveSource
          );
          const nextWorkspace = {
            ...workspaceRef.current,
            settings: alignedSettings,
          };

          if (workspaceRef.current.channels.length > 0) {
            await workspaceSyncService.saveRemoteWorkspace(
              '',
              nextWorkspace,
              resolvedProjectId,
              res.projectName || DEFAULT_PROJECT_NAME
            );
          }
          if (active) {
            skipNextRemoteSaveRef.current = true;
            setWorkspace(nextWorkspace);
            cloudReadyForUidRef.current = user.uid;
            setCloudSyncStatus('synced');
          }
        }
      } catch {
        if (active) setCloudSyncStatus('error');
      }
    })();

    return () => {
      active = false;
      cloudReadyForUidRef.current = null;
      if (unsubscribeProjects) unsubscribeProjects();
    };
  }, [user, claimPlan]);

  const activeChannel =
    workspace.channels.find((c) => c.id === workspace.activeChannelId) || workspace.channels[0];

  const handleLoadDemo = () => {
    const demo = createDemoWorkspace();
    setWorkspace({
      ...demo,
      onboarded: true,
    });
    setSelectedCalendarId(demo.calendarItems[0]?.id || '');
    setSelectedPackageId(demo.packages[0]?.id || '');
    setActiveNav('today');
    notify('success', 'Workspace Demo Dimuat', 'Contoh channel, kalender 7 hari, dan paket lengkap siap dieksplor.');
  };

  const handleCompleteOnboarding = (channel: ChannelProfile) => {
    setWorkspace((prev) => ({
      ...prev,
      channels: [channel, ...prev.channels],
      activeChannelId: channel.id,
      onboarded: true,
    }));
    setActiveNav('today');
  };

  const handleSaveChannel = (channel: ChannelProfile) => {
    setWorkspace((prev) => {
      const exists = prev.channels.some((c) => c.id === channel.id);
      const channels = exists
        ? prev.channels.map((c) => (c.id === channel.id ? channel : c))
        : [...prev.channels, channel];
      return { ...prev, channels, activeChannelId: channel.id, onboarded: true };
    });
  };

  const handleDeleteChannel = (id: string) => {
    setWorkspace((prev) => {
      const channels = prev.channels.filter((c) => c.id !== id);
      return {
        ...prev,
        channels,
        activeChannelId:
          prev.activeChannelId === id ? channels[0]?.id || '' : prev.activeChannelId,
      };
    });
  };

  const handleOpenPackageForItem = (item: CalendarItem) => {
    setSelectedCalendarId(item.id);
    const existingPkg = workspace.packages.find(
      (p) => p.id === item.packageId || p.calendarItemId === item.id
    );
    if (existingPkg) {
      setSelectedPackageId(existingPkg.id);
    }
    setActiveNav('package');
  };

  const handleSavePackage = (pkg: VideoPackage, nextStatus?: ProductionStatus) => {
    setWorkspace((prev) => {
      const exists = prev.packages.some((p) => p.id === pkg.id);
      const packages = exists
        ? prev.packages.map((p) => (p.id === pkg.id ? pkg : p))
        : [pkg, ...prev.packages];
      const calendarItems = prev.calendarItems.map((item) =>
        item.id === pkg.calendarItemId
          ? {
              ...item,
              packageId: pkg.id,
              workingTitle: pkg.selectedTitle || item.workingTitle,
              status: nextStatus || item.status,
            }
          : item
      );
      return { ...prev, packages, calendarItems };
    });
    setSelectedPackageId(pkg.id);
  };

  const handleQuickGenerateWeek = async () => {
    if (!activeChannel) return;
    try {
      const startDate = new Date().toISOString().slice(0, 10);
      const res = await geminiService.generateContentCalendar({
        channel: activeChannel,
        days: 7,
        startDate,
        existingTitles: workspace.calendarItems.map((i) => i.workingTitle),
        settings: workspace.settings,
      });
      const created: CalendarItem[] = res.items.map((it, idx) => ({
        ...it,
        id: `cal-${Date.now()}-${idx}`,
        channelId: activeChannel.id,
        status: 'Ide',
      }));
      setWorkspace((prev) => ({
        ...prev,
        calendarItems: [...prev.calendarItems, ...created],
      }));
      notify('success', 'Rencana 7 Hari Dibuat', `${created.length} video siap diproduksi.`);
    } catch (err: any) {
      notify('error', 'Gagal membuat rencana 7 hari', err?.message);
    }
  };

  const openCustomPlanner = (initialTopic = '', autoStart = false) => {
    setCustomPlanner({ open: true, initialTopic, autoStart });
  };

  const handleCustomPlanned = (result: {
    calendarItem: CalendarItem;
    pkg?: VideoPackage;
    openStudio: boolean;
  }) => {
    setWorkspace((prev) => ({
      ...prev,
      calendarItems: [result.calendarItem, ...prev.calendarItems],
      packages: result.pkg ? [result.pkg, ...prev.packages] : prev.packages,
    }));
    setSelectedCalendarId(result.calendarItem.id);
    if (result.pkg) {
      setSelectedPackageId(result.pkg.id);
    }
    if (result.openStudio) {
      setActiveNav('package');
    }
  };

  const handleImportBackup = async (file: File) => {
    try {
      const text = await file.text();
      const restored = storageService.importBackupJson(text);
      setWorkspace(restored);
      notify('success', 'Backup JSON Dipulihkan');
    } catch (err: any) {
      notify('error', 'Gagal mengimpor backup', err?.message);
    }
  };

  const handleClearAll = () => {
    storageService.clearAll();
    setWorkspace({
      channels: [],
      calendarItems: [],
      packages: [],
      performance: [],
      templates: [],
      settings: DEFAULT_SETTINGS,
      activeChannelId: '',
      onboarded: false,
    });
    notify('info', 'Semua data lokal dihapus');
  };

  const handleSaveAccountPlan = useCallback(
    async (plan: GoogleAccountPlan, source: GooglePlanSource) => {
      if (!user) return;
      await workspaceSyncService.updateUserAccountPlan(plan, source);
    },
    [user]
  );

  const handleSaveSettings = useCallback(
    async (nextSettings: AppSettings) => {
      const nextWorkspace: PersistedWorkspace = {
        ...workspaceRef.current,
        settings: nextSettings,
      };

      storageService.saveSettings(nextSettings);

      if (user && cloudReadyForUidRef.current === user.uid) {
        if (syncTimerRef.current) {
          clearTimeout(syncTimerRef.current);
          syncTimerRef.current = null;
        }
        skipNextRemoteSaveRef.current = true;
        setWorkspace((prev) => ({ ...prev, settings: nextSettings }));
        setCloudSyncStatus('syncing');
        try {
          await workspaceSyncService.saveRemoteWorkspace(
            '',
            nextWorkspace,
            activeProjectId,
            activeProjectName
          );
          if (nextSettings.googleAccountPlan) {
            await workspaceSyncService.updateUserAccountPlan(
              nextSettings.googleAccountPlan,
              nextSettings.googleAccountPlanSource || 'manual'
            );
          }
          setCloudSyncStatus('synced');
        } catch (err) {
          setCloudSyncStatus('error');
          throw err;
        }
        return;
      }

      setWorkspace((prev) => ({ ...prev, settings: nextSettings }));
    },
    [user, activeProjectId, activeProjectName]
  );

  const handleSelectCloudProject = async (projectId: string) => {
    if (!user || projectId === activeProjectId) return;
    try {
      setCloudSyncStatus('syncing');
      const res = await workspaceSyncService.fetchRemoteWorkspace('', projectId);
      await workspaceSyncService.setActiveProject(projectId);
      setActiveProjectId(projectId);
      setActiveProjectName(res.projectName || DEFAULT_PROJECT_NAME);
      skipNextRemoteSaveRef.current = true;
      setWorkspace(res.workspace);
      setSelectedCalendarId(res.workspace.calendarItems[0]?.id || '');
      setSelectedPackageId(res.workspace.packages[0]?.id || '');
      setCloudSyncStatus('synced');
      notify('success', 'Proyek Cloud Dimuat', res.projectName);
    } catch (err: any) {
      setCloudSyncStatus('error');
      notify('error', 'Gagal memuat proyek cloud', err?.message);
    }
  };

  const handleCreateCloudProject = async (name: string) => {
    if (!user) return;
    try {
      setCloudSyncStatus('syncing');
      const emptyWs: PersistedWorkspace = {
        channels: [],
        calendarItems: [],
        packages: [],
        performance: [],
        templates: workspace.templates,
        settings: workspace.settings,
        activeChannelId: '',
        onboarded: false,
      };
      const newId = await workspaceSyncService.createCloudProject(name, emptyWs);
      setActiveProjectId(newId);
      setActiveProjectName(name);
      skipNextRemoteSaveRef.current = true;
      setWorkspace(emptyWs);
      setCloudSyncStatus('synced');
      notify('success', 'Proyek Cloud Baru Dibuat', name);
    } catch (err: any) {
      setCloudSyncStatus('error');
      notify('error', 'Gagal membuat proyek cloud', err?.message);
    }
  };

  const handleManualCloudSync = async () => {
    if (!user) return;
    try {
      setCloudSyncStatus('syncing');
      await workspaceSyncService.saveRemoteWorkspace(
        '',
        workspace,
        activeProjectId,
        activeProjectName
      );
      setCloudSyncStatus('synced');
      notify('success', 'Proyek Tersinkron ke Firestore', activeProjectName);
    } catch (err: any) {
      setCloudSyncStatus('error');
      notify('error', 'Sinkronisasi Firestore Gagal', err?.message);
    }
  };

  if (!workspace.onboarded && workspace.channels.length === 0) {
    return (
      <>
        <OnboardingWizard
          settings={workspace.settings}
          user={user}
          authLoading={authLoading}
          onSignInWithGoogle={() => {
            void signInWithGoogle().catch((err: any) =>
              notify('error', 'Gagal Masuk Google', err?.message || 'Coba ulangi login Google.')
            );
          }}
          onCompleteWithChannel={handleCompleteOnboarding}
          onLoadDemo={handleLoadDemo}
          onNotify={notify}
        />
        <ToastContainer
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </>
    );
  }

  const selectedCalendarItem =
    workspace.calendarItems.find((i) => i.id === selectedCalendarId) ||
    workspace.calendarItems.find((i) => !activeChannel || i.channelId === activeChannel.id);

  const activePackage = selectedCalendarItem
    ? workspace.packages.find(
        (p) => p.id === selectedCalendarItem.packageId || p.calendarItemId === selectedCalendarItem.id
      )
    : undefined;

  const providerHeaderLabel = getGlobalProviderLabel(workspace.settings);

  return (
    <div className="flex min-h-screen overflow-x-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Sidebar
        activeNav={activeNav}
        onSelectNav={setActiveNav}
        channels={workspace.channels}
        activeChannelId={activeChannel?.id || ''}
        onSelectChannel={(id) => setWorkspace((prev) => ({ ...prev, activeChannelId: id }))}
        theme={workspace.settings.theme}
        onToggleTheme={() =>
          setWorkspace((prev) => ({
            ...prev,
            settings: {
              ...prev.settings,
              theme: prev.settings.theme === 'dark' ? 'light' : 'dark',
            },
          }))
        }
        onOpenLiveVoice={() => setLiveVoiceOpen(true)}
        user={user}
        authLoading={authLoading}
        onSignIn={async () => {
          try {
            await signInWithGoogle();
            notify('success', 'Berhasil masuk dengan Google');
          } catch (err: any) {
            notify('error', 'Login Google Gagal', err?.message);
          }
        }}
        onSignOut={async () => {
          await logout();
          notify('info', 'Keluar dari akun Google');
        }}
        googleAccountPlan={workspace.settings.googleAccountPlan || 'standard'}
        onOpenPlanSettings={() => setActiveNav('settings')}
        cloudProjects={cloudProjects}
        activeProjectId={activeProjectId}
        cloudSyncStatus={cloudSyncStatus}
        onSelectCloudProject={handleSelectCloudProject}
        onCreateCloudProject={handleCreateCloudProject}
        onManualCloudSync={handleManualCloudSync}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-6 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Buka menu navigasi"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="font-display truncate text-base font-bold text-slate-900 sm:text-lg dark:text-white">
              {PAGE_TITLES[activeNav]}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {!authLoading && !user && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await signInWithGoogle();
                    notify('success', 'Berhasil masuk dengan Google');
                  } catch (err: any) {
                    notify('error', 'Login Google Gagal', err?.message);
                  }
                }}
                className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                <span>Masuk Google</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveNav('settings')}
              className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white whitespace-nowrap"
            >
              <span className="max-w-[150px] truncate sm:max-w-none">{providerHeaderLabel}</span>
              {(workspace.settings.googleAccountPlan === 'plus' ||
                workspace.settings.googleAccountPlan === 'pro') && (
                <>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                    ·
                  </span>
                  <span
                    className={`font-semibold ${
                      workspace.settings.googleAccountPlan === 'pro'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-sky-600 dark:text-sky-400'
                    }`}
                  >
                    {workspace.settings.googleAccountPlan === 'pro' ? 'Pro' : 'Plus'}
                  </span>
                </>
              )}
            </button>
          </div>
        </header>

        <main className="min-w-0 flex-1 p-4 sm:p-6">
          <div className="mx-auto max-w-7xl min-w-0">
            {activeNav === 'today' && (
              <TodayDashboard
                channel={activeChannel}
                calendarItems={workspace.calendarItems}
                packages={workspace.packages}
                settings={workspace.settings}
                onNavigate={setActiveNav}
                onOpenPackageForItem={handleOpenPackageForItem}
                onQuickGenerateWeek={handleQuickGenerateWeek}
                onOpenCustomPlanner={openCustomPlanner}
              />
            )}

            {activeNav === 'calendar' && (
              <CalendarView
                channel={activeChannel}
                items={workspace.calendarItems}
                settings={workspace.settings}
                onUpdateSettings={(nextSettings: AppSettings) =>
                  setWorkspace((prev) => ({ ...prev, settings: nextSettings }))
                }
                onAddItems={(items) =>
                  setWorkspace((prev) => ({
                    ...prev,
                    calendarItems: [...prev.calendarItems, ...items],
                  }))
                }
                onUpdateItem={(updated) =>
                  setWorkspace((prev) => ({
                    ...prev,
                    calendarItems: prev.calendarItems.map((it) =>
                      it.id === updated.id ? updated : it
                    ),
                  }))
                }
                onDeleteItem={(id) =>
                  setWorkspace((prev) => ({
                    ...prev,
                    calendarItems: prev.calendarItems.filter((it) => it.id !== id),
                  }))
                }
                onOpenPackage={handleOpenPackageForItem}
                onOpenCustomPlanner={openCustomPlanner}
                onNotify={notify}
              />
            )}

            {activeNav === 'kanban' && (
              <KanbanView
                channel={activeChannel}
                items={workspace.calendarItems}
                onUpdateStatus={(itemId, status) =>
                  setWorkspace((prev) => ({
                    ...prev,
                    calendarItems: prev.calendarItems.map((it) =>
                      it.id === itemId ? { ...it, status } : it
                    ),
                  }))
                }
                onOpenPackage={handleOpenPackageForItem}
              />
            )}

            {activeNav === 'package' && (
              <VideoPackageStudio
                channel={activeChannel}
                calendarItems={workspace.calendarItems}
                selectedItem={selectedCalendarItem}
                activePackage={activePackage}
                settings={workspace.settings}
                onUpdateSettings={(nextSettings: AppSettings) =>
                  setWorkspace((prev) => ({ ...prev, settings: nextSettings }))
                }
                onSelectCalendarItem={(item) => setSelectedCalendarId(item.id)}
                onSavePackage={handleSavePackage}
                onOpenCustomPlanner={() => openCustomPlanner('', false)}
                onNotify={notify}
              />
            )}

            {activeNav === 'media' && (
              <MediaStudioPage
                channel={activeChannel}
                packages={workspace.packages}
                selectedPackageId={selectedPackageId}
                onSelectPackageId={setSelectedPackageId}
                settings={workspace.settings}
                onUpdateSettings={(nextSettings: AppSettings) =>
                  setWorkspace((prev) => ({ ...prev, settings: nextSettings }))
                }
                onUpdatePackage={(nextPkg) => handleSavePackage(nextPkg)}
                onCreateCustomVideoFromText={(topic) => openCustomPlanner(topic, false)}
                onNotify={notify}
              />
            )}

            {activeNav === 'analytics' && (
              <AnalyticsView
                channel={activeChannel}
                entries={workspace.performance}
                settings={workspace.settings}
                onUpdateSettings={(nextSettings: AppSettings) =>
                  setWorkspace((prev) => ({ ...prev, settings: nextSettings }))
                }
                onAddEntry={(entry) =>
                  setWorkspace((prev) => ({
                    ...prev,
                    performance: [entry, ...prev.performance],
                  }))
                }
                onAddCalendarIdeas={(items) =>
                  setWorkspace((prev) => ({
                    ...prev,
                    calendarItems: [...prev.calendarItems, ...items],
                  }))
                }
                onNotify={notify}
              />
            )}

            {activeNav === 'templates' && (
              <TemplateLibraryView
                templates={workspace.templates}
                onSaveTemplates={(next) =>
                  setWorkspace((prev) => ({ ...prev, templates: next }))
                }
                onNotify={notify}
              />
            )}

            {activeNav === 'channels' && (
              <ChannelSetupView
                channels={workspace.channels}
                activeChannelId={activeChannel?.id || ''}
                settings={workspace.settings}
                onUpdateSettings={(nextSettings: AppSettings) =>
                  setWorkspace((prev) => ({ ...prev, settings: nextSettings }))
                }
                onSaveChannel={handleSaveChannel}
                onDeleteChannel={handleDeleteChannel}
                onSelectChannel={(id) =>
                  setWorkspace((prev) => ({ ...prev, activeChannelId: id }))
                }
                onNotify={notify}
              />
            )}

            {activeNav === 'settings' && (
              <SettingsView
                settings={workspace.settings}
                onUpdateSettings={(nextSettings: AppSettings) =>
                  setWorkspace((prev) => ({ ...prev, settings: nextSettings }))
                }
                onSyncBuiltinModels={(models: string[]) =>
                  setWorkspace((prev) => {
                    const nextWithModels: AppSettings = {
                      ...prev.settings,
                      builtinAvailableModels: models,
                    };
                    if (
                      nextWithModels.followGoogleAccountPlan !== false &&
                      nextWithModels.googleAccountPlan &&
                      nextWithModels.googleAccountPlan !== 'standard' &&
                      !nextWithModels.builtinAgentModel
                    ) {
                      return {
                        ...prev,
                        settings: applyAccountPlanToSettings(
                          nextWithModels,
                          nextWithModels.googleAccountPlan,
                          nextWithModels.googleAccountPlanSource || 'manual'
                        ),
                      };
                    }
                    return { ...prev, settings: nextWithModels };
                  })
                }
                onSaveSettings={handleSaveSettings}
                isCloudSignedIn={Boolean(user)}
                userEmail={user?.email || null}
                claimPlan={claimPlan}
                onRefreshClaims={refreshClaims}
                onSaveAccountPlan={handleSaveAccountPlan}
                onExportBackup={() => {
                  const json = storageService.exportBackupJson();
                  triggerBlobDownload(
                    new Blob([json], { type: 'application/json' }),
                    `autotube-backup-${new Date().toISOString().slice(0, 10)}.json`
                  );
                  notify('success', 'Backup JSON Diekspor');
                }}
                onImportBackup={handleImportBackup}
                onLoadDemo={handleLoadDemo}
                onClearAll={handleClearAll}
                onNotify={notify}
              />
            )}
          </div>
        </main>
      </div>

      <LiveVoiceStudio
        open={liveVoiceOpen}
        onClose={() => setLiveVoiceOpen(false)}
        channel={activeChannel}
        settings={workspace.settings}
        onUpdateSettings={(nextSettings: AppSettings) =>
          setWorkspace((prev) => ({ ...prev, settings: nextSettings }))
        }
        onNotify={notify}
      />

      <CustomVideoPlannerModal
        open={customPlanner.open}
        channel={activeChannel}
        settings={workspace.settings}
        initialTopic={customPlanner.initialTopic}
        autoStart={customPlanner.autoStart}
        onClose={() => setCustomPlanner({ open: false, initialTopic: '', autoStart: false })}
        onUpdateSettings={(nextSettings: AppSettings) =>
          setWorkspace((prev) => ({ ...prev, settings: nextSettings }))
        }
        onPlanned={handleCustomPlanned}
        onNotify={notify}
      />

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
