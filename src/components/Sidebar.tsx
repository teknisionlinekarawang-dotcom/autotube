import { useState } from 'react';
import {
  BarChart3,
  BookOpen,
  CalendarDays,
  Check,
  Clapperboard,
  Cloud,
  Film,
  FolderPlus,
  KanbanSquare,
  Loader2,
  LogIn,
  LogOut,
  Mic,
  Moon,
  RefreshCw,
  Settings,
  Sun,
  Tv,
  X,
  Zap,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { ActiveNavSection, ChannelProfile, CloudProjectSummary } from '../types';
import type { GoogleAccountPlan } from '../utils/accountPlanTier';

interface SidebarProps {
  activeNav: ActiveNavSection;
  onSelectNav: (nav: ActiveNavSection) => void;
  channels: ChannelProfile[];
  activeChannelId: string;
  onSelectChannel: (id: string) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenLiveVoice: () => void;
  user: User | null;
  authLoading: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  googleAccountPlan?: GoogleAccountPlan;
  onOpenPlanSettings?: () => void;
  cloudProjects?: CloudProjectSummary[];
  activeProjectId?: string;
  cloudSyncStatus?: 'idle' | 'syncing' | 'synced' | 'error';
  onSelectCloudProject?: (projectId: string) => void;
  onCreateCloudProject?: (name: string) => void;
  onManualCloudSync?: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{ id: ActiveNavSection; label: string; icon: typeof Zap }> = [
  { id: 'today', label: 'Hari Ini', icon: Zap },
  { id: 'calendar', label: 'Kalender', icon: CalendarDays },
  { id: 'kanban', label: 'Papan Kanban', icon: KanbanSquare },
  { id: 'package', label: 'Paket Video', icon: Clapperboard },
  { id: 'media', label: 'Produksi Media', icon: Film },
  { id: 'analytics', label: 'Analitik', icon: BarChart3 },
  { id: 'templates', label: 'Library Template', icon: BookOpen },
  { id: 'channels', label: 'Setup Channel', icon: Tv },
  { id: 'settings', label: 'Pengaturan', icon: Settings },
];

export function Sidebar({
  activeNav,
  onSelectNav,
  channels,
  activeChannelId,
  onSelectChannel,
  theme,
  onToggleTheme,
  onOpenLiveVoice,
  user,
  authLoading,
  onSignIn,
  onSignOut,
  googleAccountPlan = 'standard',
  onOpenPlanSettings,
  cloudProjects = [],
  activeProjectId = 'workspace-utama',
  cloudSyncStatus = 'idle',
  onSelectCloudProject,
  onCreateCloudProject,
  onManualCloudSync,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const activeChannel = channels.find((c) => c.id === activeChannelId);
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');

  const handleSubmitNewProject = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newProjectName.trim();
    if (!trimmed || !onCreateCloudProject) return;
    onCreateCloudProject(trimmed);
    setNewProjectName('');
    setCreatingProject(false);
  };

  const sidebarBody = (
    <div className="flex h-full flex-col justify-between bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">
      <div className="space-y-4 p-4 overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
              AutoTube Studio
            </span>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 lg:hidden"
            aria-label="Tutup menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="sidebar-channel-select"
            className="block text-xs font-medium text-slate-500 dark:text-slate-400"
          >
            Channel Aktif
          </label>
          <select
            id="sidebar-channel-select"
            value={activeChannelId}
            onChange={(e) => onSelectChannel(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-900 focus:border-rose-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            {channels.length === 0 ? (
              <option value="">Belum ada channel</option>
            ) : (
              channels.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.name}
                </option>
              ))
            )}
          </select>
          {activeChannel && (
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              {activeChannel.format === 'shorts' ? 'Shorts 9:16' : 'Video 16:9'} · {activeChannel.language}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            onOpenLiveVoice();
            onCloseMobile();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-rose-600 px-3 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-rose-700 whitespace-nowrap"
        >
          <Mic className="h-4 w-4 shrink-0" />
          <span>Asisten Suara Live</span>
        </button>

        <nav className="space-y-1 pt-1" aria-label="Navigasi utama">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectNav(item.id);
                  onCloseMobile();
                }}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="space-y-2.5 border-t border-slate-200 p-4 dark:border-slate-800">
        {authLoading ? (
          <div className="h-9 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
        ) : user ? (
          <div className="space-y-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 space-y-1.5 dark:border-slate-800 dark:bg-slate-800/60">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {user.displayName || 'Kreator'}
                  </p>
                  <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {user.email}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="rounded-md p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-white"
                  title="Keluar akun Google"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-slate-200/80 pt-1.5 dark:border-slate-700/80">
                <span
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                    googleAccountPlan === 'pro'
                      ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                      : googleAccountPlan === 'plus'
                        ? 'border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-700 dark:bg-sky-950/50 dark:text-sky-300'
                        : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                  }`}
                >
                  Paket: {googleAccountPlan === 'pro' ? 'PRO' : googleAccountPlan === 'plus' ? 'PLUS' : 'Standard'}
                </span>
                {onOpenPlanSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenPlanSettings();
                      onCloseMobile();
                    }}
                    className="text-[11px] font-medium text-rose-600 hover:underline dark:text-rose-400 whitespace-nowrap"
                  >
                    Sesuaikan
                  </button>
                )}
              </div>
            </div>

            {/* Cloud Firestore Project Switcher */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-2.5 space-y-2 dark:border-slate-800 dark:bg-slate-800/40">
              <div className="flex items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  <Cloud className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Proyek Cloud</span>
                </span>
                <div className="flex items-center gap-1">
                  {onManualCloudSync && (
                    <button
                      type="button"
                      onClick={onManualCloudSync}
                      disabled={cloudSyncStatus === 'syncing'}
                      title="Sinkronkan ke Firestore sekarang"
                      className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900 disabled:opacity-60 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-white"
                    >
                      {cloudSyncStatus === 'syncing' ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3 w-3" />
                      )}
                    </button>
                  )}
                  {onCreateCloudProject && (
                    <button
                      type="button"
                      onClick={() => setCreatingProject((v) => !v)}
                      title="Buat proyek cloud baru"
                      className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-white"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {onSelectCloudProject && (
                <select
                  aria-label="Pilih Proyek Cloud Firestore"
                  value={activeProjectId}
                  onChange={(e) => onSelectCloudProject(e.target.value)}
                  className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {cloudProjects.length === 0 ? (
                    <option value={activeProjectId}>Workspace Utama</option>
                  ) : (
                    cloudProjects.map((proj) => (
                      <option key={proj.id} value={proj.id}>
                        {proj.name} ({proj.channelCount} ch)
                      </option>
                    ))
                  )}
                </select>
              )}

              {creatingProject && (
                <form onSubmit={handleSubmitNewProject} className="flex items-center gap-1">
                  <input
                    type="text"
                    value={newProjectName}
                    onChange={(e) => setNewProjectName(e.target.value)}
                    placeholder="Nama proyek..."
                    maxLength={80}
                    className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                  <button
                    type="submit"
                    className="rounded-md bg-rose-600 p-1 text-white hover:bg-rose-700"
                    title="Simpan proyek baru"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                </form>
              )}

              <p className="text-[10px] text-slate-500 dark:text-slate-400">
                {cloudSyncStatus === 'syncing'
                  ? 'Menyimpan ke Firestore...'
                  : cloudSyncStatus === 'error'
                    ? 'Sinkronisasi tertunda (tersimpan lokal)'
                    : 'Tersinkron ke Firestore Cloud'}
              </p>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={onSignIn}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
          >
            <LogIn className="h-3.5 w-3.5 shrink-0" />
            <span>Masuk Google (Firestore Cloud)</span>
          </button>
        )}

        <button
          type="button"
          onClick={onToggleTheme}
          className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <span>{theme === 'dark' ? 'Mode Terang' : 'Mode Gelap'}</span>
          {theme === 'dark' ? (
            <Sun className="h-4 w-4 text-amber-400" />
          ) : (
            <Moon className="h-4 w-4 text-slate-500" />
          )}
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 lg:block">
        {sidebarBody}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-68 max-w-[85vw] border-r border-slate-200 dark:border-slate-800">
            {sidebarBody}
          </aside>
        </div>
      )}
    </>
  );
}
