import { useState } from 'react';
import {
  ArrowRight,
  CalendarPlus,
  Clapperboard,
  Cpu,
  FileText,
  Film,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type {
  ActiveNavSection,
  AppSettings,
  CalendarItem,
  ChannelProfile,
  VideoPackage,
} from '../types';
import { getGlobalProviderLabel } from '../utils/aiProviderResolution';
import { getPlanTierProfile } from '../utils/accountPlanTier';

interface TodayDashboardProps {
  channel?: ChannelProfile;
  calendarItems: CalendarItem[];
  packages: VideoPackage[];
  settings: AppSettings;
  onNavigate: (nav: ActiveNavSection) => void;
  onOpenPackageForItem: (item: CalendarItem) => void;
  onQuickGenerateWeek: () => void;
  onOpenCustomPlanner: (initialTopic?: string, autoStart?: boolean) => void;
}

export function TodayDashboard({
  channel,
  calendarItems,
  packages,
  settings,
  onNavigate,
  onOpenPackageForItem,
  onQuickGenerateWeek,
  onOpenCustomPlanner,
}: TodayDashboardProps) {
  const [customTopic, setCustomTopic] = useState('');
  const todayStr = new Date().toISOString().slice(0, 10);
  const channelItems = calendarItems
    .filter((it) => !channel || it.channelId === channel.id)
    .sort((a, b) => a.date.localeCompare(b.date));

  const todayItem =
    channelItems.find((it) => it.date === todayStr) ||
    channelItems.find((it) => it.date >= todayStr) ||
    channelItems[0];

  const todayPackage = todayItem
    ? packages.find((p) => p.id === todayItem.packageId || p.calendarItemId === todayItem.id)
    : undefined;

  const readyPackagesCount = packages.filter((p) => !channel || p.channelId === channel.id).length;
  const scheduledCount = channelItems.filter(
    (i) => i.status === 'Terjadwal' || i.status === 'Terbit'
  ).length;
  const externalActive =
    settings.activeTextProviderId && settings.activeTextProviderId !== 'gemini'
      ? settings.externalProviders?.find((p) => p.id === settings.activeTextProviderId && p.enabled)
      : undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>Target Harian: 1 Video Siap Produksi</span>
              <span aria-hidden="true">·</span>
              <span>
                Mesin Teks:{' '}
                {externalActive
                  ? `${externalActive.name} (${externalActive.modelId})`
                  : settings.activeTextProviderId === 'builtin_agent'
                  ? getGlobalProviderLabel(settings)
                  : `Gemini (${settings.textModel})`}{' '}
                · Paket {getPlanTierProfile(settings.googleAccountPlan).shortLabel}
              </span>
            </div>
            <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white text-balance">
              {todayItem ? todayItem.workingTitle : 'Belum Ada Rencana Video Hari Ini'}
            </h2>
            {todayItem && (
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Pillar: {todayItem.pillar} · Status: {todayItem.status} · Skor Potensi{' '}
                <span className="font-mono font-semibold tabular-nums">
                  {todayItem.potentialScore}/100
                </span>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {todayItem ? (
              <button
                type="button"
                onClick={() => onOpenPackageForItem(todayItem)}
                className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 whitespace-nowrap"
              >
                <Clapperboard className="h-4 w-4 shrink-0" />
                <span>{todayPackage ? 'Buka Paket Produksi' : 'Buat Paket Lengkap'}</span>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onQuickGenerateWeek}
                className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 whitespace-nowrap"
              >
                <CalendarPlus className="h-4 w-4 shrink-0" />
                <span>Generate Rencana 7 Hari</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('media')}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Film className="h-4 w-4 shrink-0" />
              <span>Produksi Media</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 border-t border-slate-200 pt-5 sm:grid-cols-4 dark:border-slate-800">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Jadwal di Kalender</p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
              {channelItems.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Paket Video Tersedia</p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
              {readyPackagesCount}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Terjadwal / Terbit</p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
              {scheduledCount}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Target Durasi</p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
              {channel ? `${channel.durationSec} dtk` : '-'}
            </p>
          </div>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = customTopic.trim();
          onOpenCustomPlanner(trimmed, Boolean(trimmed));
          if (trimmed) setCustomTopic('');
        }}
        className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Buat Rencana Video Kustom Anda Sendiri
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Ketik judul atau tema apa pun — AI otomatis meriset fakta serta menyusun judul, hook, naskah, metadata, thumbnail, storyboard, dan subtitle.
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <input
            type="text"
            value={customTopic}
            onChange={(e) => setCustomTopic(e.target.value)}
            placeholder="Misal: Radio Indonesia yang siarannya bisa didengarkan di Belanda"
            className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:bg-slate-800"
          />
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenCustomPlanner(customTopic.trim(), false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Atur Jadwal & Format</span>
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Rencanakan Semua Otomatis</span>
            </button>
          </div>
        </div>
      </form>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-4 dark:border-slate-800">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Antrean Produksi Terdekat
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-xs font-semibold text-rose-600 hover:underline dark:text-rose-400 whitespace-nowrap shrink-0"
            >
              Lihat Kalender Lengkap
            </button>
          </div>
          {channelItems.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Belum ada item kalender untuk channel ini.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {channelItems.slice(0, 5).map((item) => {
                const hasPkg = packages.some(
                  (p) => p.id === item.packageId || p.calendarItemId === item.id
                );
                return (
                  <div
                    key={item.id}
                    className="flex min-w-0 flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono tabular-nums">{item.date}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{item.pillar}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {item.status}
                        </span>
                      </div>
                      <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {item.workingTitle}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenPackageForItem(item)}
                      className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>{hasPkg ? 'Kelola Paket' : 'Buat Paket'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Akses Cepat Studio
            </h3>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="flex w-full items-center justify-between gap-3 py-3.5 text-left transition-colors hover:text-rose-600 dark:hover:text-rose-400"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  Kalender Riset Tren 7/30 Hari
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Anti-duplikasi & grounding Google Search
                </p>
              </div>
              <Sparkles className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('kanban')}
              className="flex w-full items-center justify-between gap-3 py-3.5 text-left transition-colors hover:text-rose-600 dark:hover:text-rose-400"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  Papan Kanban Produksi
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Pantau progres dari Ide sampai Terbit
                </p>
              </div>
              <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="flex w-full items-center justify-between gap-3 py-3.5 text-left transition-colors hover:text-rose-600 dark:hover:text-rose-400"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  Model & API AI Eksternal
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Gemini, OpenAI, NVIDIA NIM, atau Ollama
                </p>
              </div>
              <Cpu className="h-4 w-4 shrink-0 text-slate-400" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
