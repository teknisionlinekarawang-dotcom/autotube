import { useState } from 'react';
import { ArrowRight, Cloud, Loader2, Sparkles, Tv } from 'lucide-react';
import type { User } from 'firebase/auth';
import type { AppSettings, ChannelProfile } from '../types';
import { geminiService } from '../services/geminiService';

interface OnboardingWizardProps {
  settings: AppSettings;
  user?: User | null;
  authLoading?: boolean;
  onSignInWithGoogle?: () => void;
  onCompleteWithChannel: (channel: ChannelProfile) => void;
  onLoadDemo: () => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export function OnboardingWizard({
  settings,
  user,
  authLoading,
  onSignInWithGoogle,
  onCompleteWithChannel,
  onLoadDemo,
  onNotify,
}: OnboardingWizardProps) {
  const [name, setName] = useState('');
  const [niche, setNiche] = useState('');
  const [format, setFormat] = useState<'shorts' | 'long'>('long');
  const [language, setLanguage] = useState('Indonesia');
  const [loadingAutofill, setLoadingAutofill] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !niche.trim()) {
      onNotify('error', 'Lengkapi data channel', 'Nama channel dan niche wajib diisi.');
      return;
    }

    setLoadingAutofill(true);
    try {
      let extra = {
        subNiche: niche.trim(),
        audience: 'Penonton Indonesia usia 18-35 tahun',
        styles: ['Edukasi', 'Storytelling'],
        tone: 'Jelas, menarik, dan informatif',
        styleBible:
          'Ilustrasi editorial modern dengan kontras bersih, pencahayaan sinematik, komposisi rapi 16:9.',
        voiceStyle: 'Narator YouTube profesional yang jernih dan ekspresif',
      };
      try {
        extra = await geminiService.autofillChannel(name.trim(), niche.trim(), language, settings);
      } catch {
        // Use clean baseline if AI call unavailable before key setup
      }

      const channel: ChannelProfile = {
        id: `ch-${Date.now()}`,
        name: name.trim(),
        niche: niche.trim(),
        subNiche: extra.subNiche,
        audience: extra.audience,
        language,
        styles: extra.styles?.length ? extra.styles : ['Edukasi', 'Storytelling'],
        format,
        durationSec: format === 'shorts' ? 45 : 360,
        tone: extra.tone,
        styleBible: extra.styleBible,
        voicePreset: {
          voiceName: 'Kore',
          speakingStyle: extra.voiceStyle,
          speed: 'normal',
        },
        createdAt: new Date().toISOString(),
      };
      onCompleteWithChannel(channel);
      onNotify('success', 'Channel siap digunakan', `Profil "${channel.name}" berhasil dibuat.`);
    } finally {
      setLoadingAutofill(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 dark:bg-slate-950">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 dark:border-slate-800 dark:bg-slate-900">
        <div className="space-y-2">
          <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
            Selamat Datang di AutoTube Studio
          </p>
          <h1 className="font-display text-2xl font-bold text-slate-900 sm:text-3xl dark:text-white text-balance">
            Rencanakan dan Produksi Paket Konten YouTube Harian Anda
          </h1>
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Atur profil channel pertama Anda agar AI menyusun kalender 7–30 hari, naskah, storyboard, thumbnail, dan audio narasi yang konsisten setiap hari.
          </p>
        </div>

        {onSignInWithGoogle && (
          <div className="mt-5 flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-800/50">
            <div className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-200">
              <Cloud className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>
                {user
                  ? `Terhubung sebagai ${user.displayName || user.email}. Proyek akan disinkronkan ke Firestore.`
                  : 'Sudah punya proyek tersimpan di Cloud Firestore? Masuk dengan Google untuk memulihkannya.'}
              </span>
            </div>
            {!user && (
              <button
                type="button"
                onClick={onSignInWithGoogle}
                disabled={authLoading}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
              >
                {authLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Cloud className="h-3.5 w-3.5 text-emerald-600" />
                )}
                <span>Masuk Google & Pulihkan</span>
              </button>
            )}
          </div>
        )}

        <form onSubmit={handleCreate} className="mt-6 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Nama Channel
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Mis. Jejak Sejarah Nusantara"
                className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-rose-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Niche Utama
              </label>
              <input
                type="text"
                value={niche}
                onChange={(e) => setNiche(e.target.value)}
                placeholder="Mis. Fakta Sains, Sejarah, Finansial"
                className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-rose-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Format Video Utama
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setFormat('long')}
                  className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                    format === 'long'
                      ? 'border-rose-600 bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  Video Panjang (16:9)
                </button>
                <button
                  type="button"
                  onClick={() => setFormat('shorts')}
                  className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                    format === 'shorts'
                      ? 'border-rose-600 bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  Shorts (9:16)
                </button>
              </div>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Bahasa Konten
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-rose-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="Indonesia">Bahasa Indonesia</option>
                <option value="Inggris">Bahasa Inggris</option>
                <option value="Melayu">Bahasa Melayu</option>
              </select>
            </div>
          </div>

          <div className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onLoadDemo}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Tv className="h-4 w-4 shrink-0" />
              <span>Muat Contoh Workspace Demo</span>
            </button>
            <button
              type="submit"
              disabled={loadingAutofill}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
            >
              {loadingAutofill ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Menyiapkan Profil dengan AI...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  <span>Buat Channel & Mulai</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
