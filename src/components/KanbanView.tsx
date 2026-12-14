import { useState } from 'react';
import { Clapperboard, Search } from 'lucide-react';
import {
  PRODUCTION_STATUSES,
  type CalendarItem,
  type ChannelProfile,
  type ProductionStatus,
} from '../types';

interface KanbanViewProps {
  channel?: ChannelProfile;
  items: CalendarItem[];
  onUpdateStatus: (itemId: string, status: ProductionStatus) => void;
  onOpenPackage: (item: CalendarItem) => void;
}

export function KanbanView({
  channel,
  items,
  onUpdateStatus,
  onOpenPackage,
}: KanbanViewProps) {
  const [query, setQuery] = useState('');
  const [draggedId, setDraggedId] = useState<string | null>(null);

  const filtered = items.filter((item) => {
    if (channel && item.channelId !== channel.id) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      item.workingTitle.toLowerCase().includes(q) ||
      item.pillar.toLowerCase().includes(q) ||
      item.theme.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Papan Kanban Alur Produksi
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Seret kartu antar kolom atau ubah status langsung untuk memantau kesiapan video harian.
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari judul atau pillar..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-rose-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:flex lg:items-stretch lg:overflow-x-auto lg:pb-2">
        {PRODUCTION_STATUSES.map((status) => {
          const colItems = filtered.filter((i) => i.status === status);
          return (
            <div
              key={status}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (draggedId) {
                  onUpdateStatus(draggedId, status);
                  setDraggedId(null);
                }
              }}
              className="flex min-h-72 flex-col rounded-xl border border-slate-200 bg-slate-50/70 p-3 lg:w-64 lg:shrink-0 dark:border-slate-800 dark:bg-slate-900/60"
            >
              <div className="mb-3 flex items-center justify-between border-b border-slate-200 pb-2 dark:border-slate-800">
                <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200">{status}</h3>
                <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                  {colItems.length}
                </span>
              </div>

              <div className="space-y-2.5">
                {colItems.map((item) => (
                  <div
                    key={item.id}
                    draggable
                    onDragStart={() => setDraggedId(item.id)}
                    className="cursor-grab rounded-lg border border-slate-200 bg-white p-3 space-y-2 dark:border-slate-700 dark:bg-slate-900"
                  >
                    <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {item.date} · {item.pillar}
                    </p>
                    <p className="text-xs font-bold leading-snug text-slate-900 dark:text-white">
                      {item.workingTitle}
                    </p>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <select
                        value={item.status}
                        onChange={(e) =>
                          onUpdateStatus(item.id, e.target.value as ProductionStatus)
                        }
                        className="rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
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
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 hover:underline dark:text-rose-400 whitespace-nowrap"
                      >
                        <Clapperboard className="h-3 w-3" />
                        <span>Buka</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
