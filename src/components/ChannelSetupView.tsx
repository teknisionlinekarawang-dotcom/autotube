import { useState } from 'react';
import { Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
import type { AppSettings, ChannelProfile, VideoFormat } from '../types';
import { geminiService } from '../services/geminiService';
import { withTaskProviderOverride } from '../utils/aiProviderResolution';
import { AiProviderSelector } from './AiProviderSelector';

interface ChannelSetupViewProps {
  channels: ChannelProfile[];
  activeChannelId: string;
  settings: AppSettings;
  onUpdateSettings?: (next: AppSettings) => void;
  onSaveChannel: (channel: ChannelProfile) => void;
  onDeleteChannel: (id: string) => void;
  onSelectChannel: (id: string) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

const STYLE_OPTIONS = [
  'Edukasi',
  'Storytelling',
  'Fakta Unik',
  'Misteri',
  'Motivasi',
  'Berita',
  'Tutorial',
  'Dokumenter',
  'Analisis',
];

const VOICE_OPTIONS: Array<'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr'> = [
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
  'Zephyr',
];

function emptyDraft(): ChannelProfile {
  return {
    id: `ch-${Date.now()}`,
    name: '',
    niche: '',
    subNiche: '',
    audience: '',
    language: 'Indonesia',
    styles: ['Edukasi', 'Storytelling'],
    format: 'long',
    durationSec: 360,
    tone: 'Jelas, informatif, dan menarik',
    styleBible: '',
    voicePreset: {
      voiceName: 'Kore',
      speakingStyle: 'Narator YouTube profesional yang hangat dan artikulatif',
      speed: 'normal',
    },
    createdAt: new Date().toISOString(),
  };
}

export function ChannelSetupView({
  channels,
  activeChannelId,
  settings,
  onUpdateSettings,
  onSaveChannel,
  onDeleteChannel,
  onSelectChannel,
  onNotify,
}: ChannelSetupViewProps) {
  const initial = channels.find((c) => c.id === activeChannelId) || emptyDraft();
  const [draft, setDraft] = useState<ChannelProfile>(initial);
  const [autofilling, setAutofilling] = useState(false);

  const handleLoadChannel = (ch: ChannelProfile) => {
    setDraft(ch);
    onSelectChannel(ch.id);
  };

  const handleNewChannel = () => {
    setDraft(emptyDraft());
  };

  const toggleStyle = (style: string) => {
    setDraft((prev) => {
      const exists = prev.styles.includes(style);
      const next = exists ? prev.styles.filter((s) => s !== style) : [...prev.styles, style];
      return { ...prev, styles: next.length ? next : ['Edukasi'] };
    });
  };

  const handleAutofill = async () => {
    if (!draft.niche.trim()) {
      onNotify('error', 'Niche wajib diisi', 'Ketik niche utama terlebih dahulu agar AI dapat melengkapi profil.');
      return;
    }
    setAutofilling(true);
    try {
      const res = await geminiService.autofillChannel(
        draft.name.trim(),
        draft.niche.trim(),
        draft.language,
        settings
      );
      setDraft((prev) => ({
        ...prev,
        subNiche: res.subNiche || prev.subNiche,
        audience: res.audience || prev.audience,
        styles: Array.isArray(res.styles) && res.styles.length ? res.styles : prev.styles,
        tone: res.tone || prev.tone,
        styleBible: res.styleBible || prev.styleBible,
        voicePreset: {
          ...prev.voicePreset,
          speakingStyle: res.voiceStyle || prev.voicePreset.speakingStyle,
        },
      }));
      onNotify('success', 'Profil dilengkapi AI', 'Silakan tinjau dan simpan perubahan channel.');
    } catch (err: any) {
      onNotify('error', 'Gagal mengisi otomatis', err?.message);
    } finally {
      setAutofilling(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim() || !draft.niche.trim()) {
      onNotify('error', 'Data belum lengkap', 'Nama channel dan niche tidak boleh kosong.');
      return;
    }
    onSaveChannel({
      ...draft,
      name: draft.name.trim(),
      niche: draft.niche.trim(),
    });
    onNotify('success', 'Profil channel tersimpan', `"${draft.name.trim()}" siap dipakai.`);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <div className="min-w-0 space-y-3 lg:col-span-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Daftar Channel
          </h2>
          <button
            type="button"
            onClick={handleNewChannel}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Channel Baru</span>
          </button>
        </div>

        <div className="space-y-2">
          {channels.map((ch) => {
            const isSelected = draft.id === ch.id;
            return (
              <div
                key={ch.id}
                className={`rounded-xl border p-3.5 transition-colors ${
                  isSelected
                    ? 'border-rose-500 bg-rose-50/50 dark:border-rose-500/80 dark:bg-rose-950/20'
                    : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => handleLoadChannel(ch)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                      {ch.name}
                    </p>
                    <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {ch.niche} · {ch.format === 'shorts' ? 'Shorts 9:16' : 'Panjang 16:9'}
                    </p>
                  </button>
                  {channels.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onDeleteChannel(ch.id)}
                      className="rounded-md p-1 text-slate-400 hover:bg-rose-100 hover:text-rose-600 dark:hover:bg-rose-950 dark:hover:text-rose-400"
                      aria-label={`Hapus channel ${ch.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <form
        onSubmit={handleSubmit}
        className="min-w-0 space-y-5 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-8 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 xl:flex-row xl:items-center xl:justify-between dark:border-slate-800">
          <div>
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Konfigurasi Profil & Style Bible
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Style Bible otomatis disisipkan ke semua prompt thumbnail dan storyboard adegan.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onUpdateSettings && (
              <AiProviderSelector
                settings={settings}
                taskKey="channel"
                compact
                onChange={(pid) =>
                  onUpdateSettings(withTaskProviderOverride(settings, 'channel', pid))
                }
              />
            )}
            <button
              type="button"
              onClick={handleAutofill}
              disabled={autofilling}
              className="inline-flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300 whitespace-nowrap"
            >
              {autofilling ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>Bantu Isi Otomatis dengan AI</span>
            </button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Nama Channel
            </label>
            <input
              type="text"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Niche Utama
            </label>
            <input
              type="text"
              value={draft.niche}
              onChange={(e) => setDraft({ ...draft, niche: e.target.value })}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Sub-Niche Spesifik
            </label>
            <input
              type="text"
              value={draft.subNiche}
              onChange={(e) => setDraft({ ...draft, subNiche: e.target.value })}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Bahasa Konten
            </label>
            <select
              value={draft.language}
              onChange={(e) => setDraft({ ...draft, language: e.target.value })}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="Indonesia">Indonesia</option>
              <option value="Inggris">Inggris</option>
              <option value="Melayu">Melayu</option>
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Target Audiens
          </label>
          <input
            type="text"
            value={draft.audience}
            onChange={(e) => setDraft({ ...draft, audience: e.target.value })}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Gaya Konten (Pilih Beberapa)
          </label>
          <div className="flex flex-wrap gap-2">
            {STYLE_OPTIONS.map((style) => {
              const active = draft.styles.includes(style);
              return (
                <button
                  key={style}
                  type="button"
                  onClick={() => toggleStyle(style)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {style}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Format Video
            </label>
            <select
              value={draft.format}
              onChange={(e) => {
                const fmt = e.target.value as VideoFormat;
                setDraft({
                  ...draft,
                  format: fmt,
                  durationSec: fmt === 'shorts' ? 45 : 360,
                });
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="long">Video Panjang (16:9)</option>
              <option value="shorts">Shorts (9:16)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Target Durasi (detik)
            </label>
            <input
              type="number"
              min={15}
              max={1800}
              value={draft.durationSec}
              onChange={(e) =>
                setDraft({ ...draft, durationSec: Math.max(15, Number(e.target.value) || 60) })
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Tone Narasi
            </label>
            <input
              type="text"
              value={draft.tone}
              onChange={(e) => setDraft({ ...draft, tone: e.target.value })}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Style Bible Visual (Konsistensi Gambar & Video AI)
          </label>
          <textarea
            rows={3}
            value={draft.styleBible}
            onChange={(e) => setDraft({ ...draft, styleBible: e.target.value })}
            placeholder="Deskripsikan gaya visual, palet warna hex, karakter tetap, pencahayaan, dan aturan komposisi..."
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Voice Preset TTS
            </label>
            <select
              value={draft.voicePreset.voiceName}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  voicePreset: {
                    ...draft.voicePreset,
                    voiceName: e.target.value as ChannelProfile['voicePreset']['voiceName'],
                  },
                })
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              {VOICE_OPTIONS.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Kecepatan Bicara
            </label>
            <select
              value={draft.voicePreset.speed}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  voicePreset: {
                    ...draft.voicePreset,
                    speed: e.target.value as 'lambat' | 'normal' | 'cepat',
                  },
                })
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="lambat">Lambat & Jelas</option>
              <option value="normal">Normal</option>
              <option value="cepat">Cepat & Dinamis</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Gaya Bicara Narator
            </label>
            <input
              type="text"
              value={draft.voicePreset.speakingStyle}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  voicePreset: { ...draft.voicePreset, speakingStyle: e.target.value },
                })
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            className="rounded-lg bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-rose-700"
          >
            Simpan Profil Channel
          </button>
        </div>
      </form>
    </div>
  );
}
