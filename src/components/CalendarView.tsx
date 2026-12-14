import { useState } from 'react';
import {
  Calendar,
  CalendarPlus,
  Clapperboard,
  ExternalLink,
  List,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Check,
  X,
} from 'lucide-react';
import {
  PRODUCTION_STATUSES,
  type AppSettings,
  type CalendarItem,
  type ChannelProfile,
  type ProductionStatus,
} from '../types';
import { geminiService } from '../services/geminiService';
import { withTaskProviderOverride } from '../utils/aiProviderResolution';
import { AiProviderSelector } from './AiProviderSelector';

interface CalendarViewProps {
  channel?: ChannelProfile;
  items: CalendarItem[];
  settings: AppSettings;
  onUpdateSettings?: (next: AppSettings) => void;
  onAddItems: (items: CalendarItem[]) => void;
  onUpdateItem: (item: CalendarItem) => void;
  onDeleteItem: (id: string) => void;
  onOpenPackage: (item: CalendarItem) => void;
  onOpenCustomPlanner?: (initialTopic?: string, autoStart?: boolean) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export function CalendarView({
  channel,
  items,
  settings,
  onUpdateSettings,
  onAddItems,
  onUpdateItem,
  onDeleteItem,
  onOpenPackage,
  onOpenCustomPlanner,
  onNotify,
}: CalendarViewProps) {
  const [viewMode, setViewMode] = useState<'calendar' | 'list'>('calendar');
  const [generatingDays, setGeneratingDays] = useState<7 | 30 | null>(null);
  const [generateProgressLabel, setGenerateProgressLabel] = useState<string>('');
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editPillar, setEditPillar] = useState('');
  const [selectedMonth, setSelectedMonth] = useState(() => new Date().toISOString().slice(0, 7));

  const channelItems = items
    .filter((i) => !channel || i.channelId === channel.id)
    .sort((a, b) => a.date.localeCompare(b.date));

  const handleGenerate = async (days: 7 | 30) => {
    if (!channel) {
      onNotify('error', 'Channel belum dipilih', 'Buat atau pilih channel di menu Setup Channel.');
      return;
    }
    setGeneratingDays(days);
    setGenerateProgressLabel(days === 30 ? 'Tahap 1/3...' : 'Menyusun...');
    try {
      const latestDate =
        channelItems.length > 0 ? channelItems[channelItems.length - 1].date : undefined;
      const startObj = latestDate ? new Date(`${latestDate}T00:00:00`) : new Date();
      if (latestDate) startObj.setDate(startObj.getDate() + 1);
      const startDate = `${startObj.getFullYear()}-${String(startObj.getMonth() + 1).padStart(
        2,
        '0'
      )}-${String(startObj.getDate()).padStart(2, '0')}`;

      const result = await geminiService.generateContentCalendar({
        channel,
        days,
        startDate,
        existingTitles: channelItems.map((c) => c.workingTitle),
        settings,
        onProgress: ({ currentBatch, totalBatches, completedDays, totalDays }) => {
          setGenerateProgressLabel(
            totalBatches > 1
              ? `Tahap ${currentBatch}/${totalBatches} (${completedDays}/${totalDays} hari)`
              : `Menyusun ${totalDays} hari...`
          );
        },
      });

      const created: CalendarItem[] = result.items.map((it, idx) => ({
        ...it,
        id: `cal-${Date.now()}-${idx}`,
        channelId: channel.id,
        status: 'Ide',
      }));

      onAddItems(created);
      onNotify(
        'success',
        `Rencana ${days} Hari Dibuat`,
        `${created.length} ide konten unik berhasil ditambahkan ke kalender.`
      );
    } catch (err: any) {
      onNotify('error', 'Gagal membuat rencana kalender', err?.message);
    } finally {
      setGeneratingDays(null);
      setGenerateProgressLabel('');
    }
  };

  const handleAddManual = () => {
    if (!channel) return;
    const today = new Date().toISOString().slice(0, 10);
    const manual: CalendarItem = {
      id: `cal-${Date.now()}`,
      channelId: channel.id,
      date: today,
      theme: 'Topik Kustom',
      workingTitle: 'Judul Ide Video Baru',
      pillar: 'Umum',
      potentialReason: 'Ditambahkan secara manual oleh kreator.',
      potentialScore: 80,
      competition: 'sedang',
      status: 'Ide',
      scheduledTime: '19:00',
    };
    onAddItems([manual]);
    setEditingId(manual.id);
    setEditTitle(manual.workingTitle);
    setEditDate(manual.date);
    setEditPillar(manual.pillar);
  };

  const startEdit = (item: CalendarItem) => {
    setEditingId(item.id);
    setEditTitle(item.workingTitle);
    setEditDate(item.date);
    setEditPillar(item.pillar);
  };

  const saveEdit = (item: CalendarItem) => {
    onUpdateItem({
      ...item,
      workingTitle: editTitle.trim() || item.workingTitle,
      date: editDate || item.date,
      pillar: editPillar.trim() || item.pillar,
    });
    setEditingId(null);
  };

  // Monthly calendar grid computation
  const [yearNum, monthNum] = selectedMonth.split('-').map(Number);
  const firstDay = new Date(yearNum, monthNum - 1, 1);
  const daysInMonth = new Date(yearNum, monthNum, 0).getDate();
  const startWeekday = (firstDay.getDay() + 6) % 7; // Monday = 0
  const gridCells: Array<{ dateStr: string | null; dayNum: number | null }> = [];
  for (let i = 0; i < startWeekday; i++) gridCells.push({ dateStr: null, dayNum: null });
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${yearNum}-${String(monthNum).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    gridCells.push({ dateStr, dayNum: d });
  }

  return (
    <div className="space-y-5">
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Kalender Konten Harian
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Seret item antar tanggal untuk menjadwalkan ulang. Riset memakai Google Search & anti-duplikasi.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onUpdateSettings && (
              <AiProviderSelector
                settings={settings}
                taskKey="calendar"
                compact
                onChange={(pid) =>
                  onUpdateSettings(withTaskProviderOverride(settings, 'calendar', pid))
                }
              />
            )}

            <div className="flex items-center rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setViewMode('calendar')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                  viewMode === 'calendar'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Calendar className="h-3.5 w-3.5" />
                <span>Bulanan</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                  viewMode === 'list'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                <span>Daftar</span>
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800/80">
          <div className="flex flex-wrap items-center gap-2">
            {onOpenCustomPlanner && (
              <button
                type="button"
                onClick={() => onOpenCustomPlanner('', false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50/70 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100/70 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200 dark:hover:bg-rose-950/50 whitespace-nowrap"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Rencana Video Kustom</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleAddManual}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Tambah Manual</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={generatingDays !== null}
              onClick={() => handleGenerate(7)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap"
            >
              {generatingDays === 7 ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CalendarPlus className="h-3.5 w-3.5" />
              )}
              <span>{generatingDays === 7 && generateProgressLabel ? generateProgressLabel : 'Generate 7 Hari'}</span>
            </button>

            <button
              type="button"
              disabled={generatingDays !== null}
              onClick={() => handleGenerate(30)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
            >
              {generatingDays === 30 ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CalendarPlus className="h-3.5 w-3.5" />
              )}
              <span>{generatingDays === 30 && generateProgressLabel ? generateProgressLabel : 'Generate 30 Hari'}</span>
            </button>
          </div>
        </div>
      </div>

      {viewMode === 'calendar' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {channelItems.length} item terjadwal
            </span>
          </div>

          <div className="hidden grid-cols-7 gap-2 pb-2 text-center text-xs font-semibold text-slate-500 sm:grid dark:text-slate-400">
            <span>Sen</span>
            <span>Sel</span>
            <span>Rab</span>
            <span>Kam</span>
            <span>Jum</span>
            <span>Sab</span>
            <span>Min</span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-7">
            {gridCells.map((cell, idx) => {
              if (!cell.dateStr) {
                return (
                  <div
                    key={`empty-${idx}`}
                    className="hidden min-h-24 rounded-lg bg-slate-50/50 sm:block dark:bg-slate-950/30"
                  />
                );
              }
              const cellDate = cell.dateStr;
              const dayItems = channelItems.filter((c) => c.date === cellDate);
              return (
                <div
                  key={cellDate}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (draggedId) {
                      const target = items.find((i) => i.id === draggedId);
                      if (target && target.date !== cellDate) {
                        onUpdateItem({ ...target, date: cellDate });
                        onNotify('info', 'Jadwal diperbarui', `Dipindahkan ke ${cellDate}`);
                      }
                      setDraggedId(null);
                    }
                  }}
                  className="min-h-28 rounded-lg border border-slate-200 bg-slate-50/60 p-2 dark:border-slate-800 dark:bg-slate-950/40"
                >
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                      {cell.dayNum}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {dayItems.map((it) => (
                      <div
                        key={it.id}
                        draggable
                        onDragStart={() => setDraggedId(it.id)}
                        className="cursor-grab rounded-md border border-slate-200 bg-white p-2 text-left transition-colors hover:border-rose-300 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-rose-700"
                      >
                        <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400 truncate">
                          {it.status} · {it.potentialScore}
                        </p>
                        <button
                          type="button"
                          onClick={() => onOpenPackage(it)}
                          className="mt-0.5 line-clamp-2 text-left text-xs font-semibold text-slate-900 hover:underline dark:text-slate-100"
                        >
                          {it.workingTitle}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {channelItems.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Kalender masih kosong. Klik "Generate 7 Hari" atau "Generate 30 Hari" untuk memulai.
              </p>
            </div>
          ) : (
            channelItems.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
              >
                {editingId === item.id ? (
                  <div className="grid gap-3 sm:grid-cols-4">
                    <input
                      type="date"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm sm:col-span-2 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={editPillar}
                        onChange={(e) => setEditPillar(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={() => saveEdit(item)}
                        className="rounded-lg bg-emerald-600 p-2 text-white hover:bg-emerald-700"
                        aria-label="Simpan"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-lg border border-slate-200 p-2 text-slate-600 dark:border-slate-700 dark:text-slate-300"
                        aria-label="Batal"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                          {item.date}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{item.pillar}</span>
                        <span aria-hidden="true">·</span>
                        <span>Persaingan {item.competition}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">Skor {item.potentialScore}/100</span>
                        {item.formatOverride && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              {item.formatOverride === 'shorts' ? 'Shorts 9:16' : 'Panjang 16:9'}
                            </span>
                          </>
                        )}
                      </div>
                      <h3 className="text-base font-bold text-slate-900 dark:text-white">
                        {item.workingTitle}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        {item.potentialReason}
                      </p>
                      {item.researchNotes && (
                        <p className="line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                          <strong>Riset:</strong> {item.researchNotes}
                        </p>
                      )}
                      {item.sources && item.sources.length > 0 && (
                        <div className="flex flex-wrap items-center gap-3 pt-1">
                          {item.sources.slice(0, 3).map((src, idx) => (
                            <a
                              key={idx}
                              href={src.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                            >
                              <ExternalLink className="h-3 w-3" />
                              <span className="max-w-48 truncate">{src.title}</span>
                            </a>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <select
                        value={item.status}
                        onChange={(e) =>
                          onUpdateItem({ ...item, status: e.target.value as ProductionStatus })
                        }
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        {PRODUCTION_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => onOpenPackage(item)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 whitespace-nowrap"
                      >
                        <Clapperboard className="h-3.5 w-3.5" />
                        <span>Buka Paket</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => startEdit(item)}
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                        aria-label="Edit item"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteItem(item.id)}
                        className="rounded-lg border border-slate-200 p-1.5 text-rose-600 hover:bg-rose-50 dark:border-slate-700 dark:text-rose-400 dark:hover:bg-rose-950/40"
                        aria-label="Hapus item"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
