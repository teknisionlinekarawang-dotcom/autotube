import { useEffect, useRef, useState } from 'react';
import { CalendarPlus, Loader2, Sparkles, X } from 'lucide-react';
import type {
  AppSettings,
  CalendarItem,
  ChannelProfile,
  VideoFormat,
  VideoPackage,
} from '../types';
import { planCustomYouTubeVideo } from '../services/customVideoPlanner';
import { withTaskProviderOverride } from '../utils/aiProviderResolution';
import { AiProviderSelector } from './AiProviderSelector';

interface CustomVideoPlannerModalProps {
  open: boolean;
  channel?: ChannelProfile;
  settings: AppSettings;
  initialTopic?: string;
  autoStart?: boolean;
  onClose: () => void;
  onUpdateSettings?: (next: AppSettings) => void;
  onPlanned: (result: {
    calendarItem: CalendarItem;
    pkg?: VideoPackage;
    openStudio: boolean;
  }) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

const EXAMPLE_TOPICS = [
  'Radio Indonesia yang siarannya bisa didengarkan di Belanda',
  'Sejarah jalur kereta api paling ekstrem di pegunungan Jawa',
  'Mengapa bangunan kolonial di Indonesia punya plafon sangat tinggi',
];

export function CustomVideoPlannerModal({
  open,
  channel,
  settings,
  initialTopic = '',
  autoStart = false,
  onClose,
  onUpdateSettings,
  onPlanned,
  onNotify,
}: CustomVideoPlannerModalProps) {
  const [topic, setTopic] = useState(initialTopic);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [formatMode, setFormatMode] = useState<'channel' | VideoFormat>('channel');
  const [durationSec, setDurationSec] = useState<number>(channel?.durationSec || 480);
  const [notes, setNotes] = useState('');
  const [generateFullPackage, setGenerateFullPackage] = useState(true);
  const [openStudioAfter, setOpenStudioAfter] = useState(true);
  const [running, setRunning] = useState(false);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState(0);

  const autoStartedRef = useRef(false);

  useEffect(() => {
    if (!open) {
      autoStartedRef.current = false;
      return;
    }
    setTopic(initialTopic);
    setDate(new Date().toISOString().slice(0, 10));
    setFormatMode('channel');
    setDurationSec(channel?.durationSec || 480);
    setNotes('');
    setProgressLabel(null);
    setProgressPct(0);
  }, [open, initialTopic, channel?.durationSec]);

  const runPlanner = async (overrideTopic?: string) => {
    const cleanTopic = (overrideTopic ?? topic).trim();
    if (!channel) {
      onNotify('error', 'Channel belum dipilih', 'Buat atau pilih channel di menu Setup Channel.');
      return;
    }
    if (!cleanTopic) {
      onNotify('error', 'Topik atau judul kosong', 'Tuliskan judul atau tema video yang ingin direncanakan.');
      return;
    }

    setRunning(true);
    setProgressPct(5);
    setProgressLabel('Menyiapkan rencana produksi otomatis...');

    try {
      const result = await planCustomYouTubeVideo({
        channel,
        userTopicOrTitle: cleanTopic,
        date,
        notes,
        formatMode,
        durationSec,
        generateFullPackage,
        settings,
        onProgress: (stepLabel, pct) => {
          setProgressLabel(stepLabel);
          setProgressPct(pct);
        },
      });

      onPlanned({
        calendarItem: result.calendarItem,
        pkg: result.pkg,
        openStudio: generateFullPackage && openStudioAfter,
      });

      onNotify(
        'success',
        generateFullPackage
          ? 'Paket Rencana Video Siap!'
          : 'Ide Video Ditambahkan ke Kalender',
        result.calendarItem.workingTitle
      );
      onClose();
    } catch (err: any) {
      onNotify('error', 'Gagal merencanakan video kustom', err?.message);
    } finally {
      setRunning(false);
    }
  };

  useEffect(() => {
    if (open && autoStart && initialTopic.trim() && !running && !autoStartedRef.current) {
      autoStartedRef.current = true;
      runPlanner(initialTopic);
    }
  }, [open, autoStart, initialTopic]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="custom-planner-title"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <h2
              id="custom-planner-title"
              className="font-display text-lg font-bold text-slate-900 dark:text-white"
            >
              Rencanakan Video YouTube Kustom
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Tuliskan judul atau tema video pilihan Anda — aplikasi otomatis meriset fakta serta menyusun judul, hook, naskah, metadata SEO, thumbnail, storyboard, dan subtitle.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={running}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800"
            aria-label="Tutup modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            runPlanner();
          }}
          className="mt-5 space-y-4"
        >
          <div className="space-y-1.5">
            <label
              htmlFor="custom-video-topic"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              Judul atau Tema Video yang Diinginkan
            </label>
            <textarea
              id="custom-video-topic"
              rows={2}
              value={topic}
              disabled={running}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Misal: Radio Indonesia yang siarannya bisa didengarkan di Belanda"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-rose-500 focus:bg-white focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:bg-slate-800"
            />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              <span>Contoh cepat:</span>
              {EXAMPLE_TOPICS.map((ex, idx) => (
                <button
                  key={idx}
                  type="button"
                  disabled={running}
                  onClick={() => setTopic(ex)}
                  className="text-left text-rose-600 hover:underline disabled:opacity-50 dark:text-rose-400"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="custom-video-date"
                className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Tanggal Jadwal
              </label>
              <input
                id="custom-video-date"
                type="date"
                value={date}
                disabled={running}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div>
              <label
                htmlFor="custom-video-format"
                className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Format Video
              </label>
              <select
                id="custom-video-format"
                value={formatMode}
                disabled={running}
                onChange={(e) => {
                  const val = e.target.value as 'channel' | VideoFormat;
                  setFormatMode(val);
                  if (val === 'shorts') setDurationSec(55);
                  else if (val === 'long') setDurationSec(480);
                  else setDurationSec(channel?.durationSec || 480);
                }}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="channel">
                  Ikuti Channel ({channel?.format === 'shorts' ? 'Shorts 9:16' : 'Panjang 16:9'})
                </option>
                <option value="long">Video Panjang (16:9)</option>
                <option value="shorts">YouTube Shorts (9:16)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="custom-video-duration"
                className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Target Durasi (detik)
              </label>
              <input
                id="custom-video-duration"
                type="number"
                min={20}
                max={3600}
                value={durationSec}
                disabled={running}
                onChange={(e) => setDurationSec(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="custom-video-notes"
              className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              Sudut Pandang / Poin Tambahan (Opsional)
            </label>
            <input
              id="custom-video-notes"
              type="text"
              value={notes}
              disabled={running}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Misal: Bahas sejarah siaran gelombang pendek RRI serta cara dengar via streaming di Belanda"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/40">
            <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={generateFullPackage}
                disabled={running}
                onChange={(e) => setGenerateFullPackage(e.target.checked)}
                className="mt-0.5 rounded accent-rose-600"
              />
              <span>
                <strong>Rencanakan semua kebutuhan produksi otomatis</strong> (riset fakta, 8 judul CTR/SEO, 3 hook, naskah narasi lengkap, metadata YouTube, 3 konsep thumbnail, storyboard + prompt video AI, dan subtitle SRT/VTT).
              </span>
            </label>

            {generateFullPackage && (
              <label className="flex items-center gap-2.5 pl-6 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={openStudioAfter}
                  disabled={running}
                  onChange={(e) => setOpenStudioAfter(e.target.checked)}
                  className="rounded accent-rose-600"
                />
                <span>Langsung buka Studio Paket Video setelah selesai</span>
              </label>
            )}

            {onUpdateSettings && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
                <AiProviderSelector
                  settings={settings}
                  taskKey="calendar"
                  label="Provider Riset & Brief:"
                  compact
                  disabled={running}
                  onChange={(pid) =>
                    onUpdateSettings(withTaskProviderOverride(settings, 'calendar', pid))
                  }
                />
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Tahap naskah & storyboard mengikuti Pengaturan Pipeline
                </span>
              </div>
            )}
          </div>

          {progressLabel && (
            <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-800/50">
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-800 dark:text-slate-100">
                <span className="flex items-center gap-2">
                  {running && <Loader2 className="h-3.5 w-3.5 animate-spin text-rose-600 shrink-0" />}
                  <span>{progressLabel}</span>
                </span>
                <span className="font-mono tabular-nums">{progressPct}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                <div
                  className="h-full bg-rose-600 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={running}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={running || !topic.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
            >
              {running ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : generateFullPackage ? (
                <Sparkles className="h-3.5 w-3.5" />
              ) : (
                <CalendarPlus className="h-3.5 w-3.5" />
              )}
              <span>
                {running
                  ? 'Sedang Merencanakan...'
                  : generateFullPackage
                    ? 'Rencanakan Semua Otomatis'
                    : 'Tambah ke Kalender'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
