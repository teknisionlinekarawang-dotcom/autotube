import { useState } from 'react';
import { BarChart3, Loader2, Plus, Sparkles, CalendarPlus } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AppSettings,
  CalendarItem,
  ChannelProfile,
  PerformanceEntry,
} from '../types';
import { geminiService } from '../services/geminiService';
import { withTaskProviderOverride } from '../utils/aiProviderResolution';
import { AiProviderSelector } from './AiProviderSelector';

interface AnalyticsViewProps {
  channel?: ChannelProfile;
  entries: PerformanceEntry[];
  settings: AppSettings;
  onUpdateSettings?: (next: AppSettings) => void;
  onAddEntry: (entry: PerformanceEntry) => void;
  onAddCalendarIdeas: (items: CalendarItem[]) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export function AnalyticsView({
  channel,
  entries,
  settings,
  onUpdateSettings,
  onAddEntry,
  onAddCalendarIdeas,
  onNotify,
}: AnalyticsViewProps) {
  const [videoTitle, setVideoTitle] = useState('');
  const [views, setViews] = useState(12000);
  const [ctr, setCtr] = useState(7.5);
  const [retention, setRetention] = useState(52);
  const [loadingAi, setLoadingAi] = useState(false);
  const [insights, setInsights] = useState<{
    summaryInsight: string;
    winningPatterns: string[];
    improvementActions: string[];
    recommendedPillars: string[];
    nextVideoIdeas: Array<{
      theme: string;
      workingTitle: string;
      pillar: string;
      potentialReason: string;
      potentialScore: number;
    }>;
  } | null>(null);

  const channelEntries = entries.filter((e) => !channel || e.channelId === channel.id);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!channel || !videoTitle.trim()) return;
    const entry: PerformanceEntry = {
      id: `perf-${Date.now()}`,
      videoId: `vid-${Date.now()}`,
      videoTitle: videoTitle.trim(),
      channelId: channel.id,
      views: Number(views) || 0,
      ctr: Number(ctr) || 0,
      watchTimeMin: Math.round((Number(views) || 0) * 3.5),
      retention: Number(retention) || 0,
      subscribers: Math.round((Number(views) || 0) * 0.018),
      date: new Date().toISOString().slice(0, 10),
    };
    onAddEntry(entry);
    setVideoTitle('');
    onNotify('success', 'Data performa ditambahkan');
  };

  const handleAnalyze = async () => {
    if (!channel || channelEntries.length === 0) {
      onNotify('error', 'Data performa kosong', 'Tambahkan minimal 1 riwayat performa video.');
      return;
    }
    setLoadingAi(true);
    try {
      const res = await geminiService.analyzePerformanceAndSuggest(
        channel,
        channelEntries,
        settings
      );
      setInsights(res);
      onNotify('success', 'Analisis Performa AI Selesai');
    } catch (err: any) {
      onNotify('error', 'Gagal menganalisis performa', err?.message);
    } finally {
      setLoadingAi(false);
    }
  };

  const handlePushIdeasToCalendar = () => {
    if (!channel || !insights?.nextVideoIdeas?.length) return;
    const items: CalendarItem[] = insights.nextVideoIdeas.map((idea, idx) => {
      const d = new Date();
      d.setDate(d.getDate() + idx + 1);
      return {
        id: `cal-opt-${Date.now()}-${idx}`,
        channelId: channel.id,
        date: d.toISOString().slice(0, 10),
        theme: idea.theme,
        workingTitle: idea.workingTitle,
        pillar: idea.pillar,
        potentialReason: idea.potentialReason,
        potentialScore: idea.potentialScore,
        competition: 'sedang',
        status: 'Ide',
        scheduledTime: '19:00',
      };
    });
    onAddCalendarIdeas(items);
    onNotify('success', `${items.length} ide optimasi ditambahkan ke kalender`);
  };

  const chartData = channelEntries.map((e) => ({
    name: e.videoTitle.slice(0, 22) + (e.videoTitle.length > 22 ? '...' : ''),
    Tayangan: e.views,
    CTR: e.ctr,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Analitik Performa & Optimasi AI
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Lacak CTR, retensi penonton, dan ubah data video menang menjadi rencana konten berikutnya.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onUpdateSettings && (
            <AiProviderSelector
              settings={settings}
              taskKey="analytics"
              compact
              onChange={(pid) =>
                onUpdateSettings(withTaskProviderOverride(settings, 'analytics', pid))
              }
            />
          )}
          <button
            type="button"
            onClick={handleAnalyze}
            disabled={loadingAi}
            className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
          >
            {loadingAi ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            <span>Analisis & Optimalkan Ide</span>
          </button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="mb-4 flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <BarChart3 className="h-4 w-4 text-rose-600" />
            <span>Perbandingan Tayangan Video</span>
          </h3>
          {chartData.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400">
              Belum ada metrik video yang dicatat.
            </div>
          ) : (
            <div className="h-72 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="Tayangan" fill="#e11d48" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <form
          onSubmit={handleAdd}
          className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900"
        >
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Catat Data Performa</h3>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Judul Video Terbit
            </label>
            <input
              type="text"
              value={videoTitle}
              onChange={(e) => setVideoTitle(e.target.value)}
              placeholder="Mis. Misteri Gunung Bawah Laut"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Views
              </label>
              <input
                type="number"
                value={views}
                onChange={(e) => setViews(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                CTR (%)
              </label>
              <input
                type="number"
                step="0.1"
                value={ctr}
                onChange={(e) => setCtr(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Retensi (%)
              </label>
              <input
                type="number"
                value={retention}
                onChange={(e) => setRetention(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>
          <button
            type="submit"
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Tambah Catatan</span>
          </button>
        </form>
      </div>

      {insights && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Rekomendasi Strategi Berikutnya
            </h3>
            <button
              type="button"
              onClick={handlePushIdeasToCalendar}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700"
            >
              <CalendarPlus className="h-3.5 w-3.5" />
              <span>Masukkan 3 Ide ke Kalender</span>
            </button>
          </div>
          <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200">
            {insights.summaryInsight}
          </p>
          <div className="grid divide-y divide-slate-200 border-t border-slate-200 pt-2 md:grid-cols-3 md:divide-x md:divide-y-0 dark:divide-slate-800 dark:border-slate-800">
            {insights.nextVideoIdeas.map((idea, idx) => (
              <div
                key={idx}
                className="py-3 text-xs md:px-4 md:first:pl-0 md:last:pr-0"
              >
                <p className="font-mono text-[11px] text-rose-600 dark:text-rose-400">
                  {idea.pillar} · Skor {idea.potentialScore}
                </p>
                <p className="mt-1 font-bold text-slate-900 dark:text-white">
                  {idea.workingTitle}
                </p>
                <p className="mt-1 text-slate-600 dark:text-slate-300">{idea.potentialReason}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
