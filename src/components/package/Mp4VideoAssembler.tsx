import { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Film,
  Loader2,
  Square,
  Volume2,
} from 'lucide-react';
import type { ChannelProfile, VideoPackage } from '../../types';
import {
  assemblePackageToMp4,
  type Mp4AssemblyProgress,
  type Mp4AssemblyResult,
} from '../../services/ffmpegVideoService';
import { triggerBlobDownload } from '../../services/exportService';
import {
  summarizeAssemblyAssets,
  type VideoAssemblyAspect,
  type VideoAssemblyAudioSource,
  type VideoAssemblyOptions,
  type VideoAssemblyQuality,
} from '../../utils/videoAssemblyPlan';

export interface RenderedMp4State {
  packageId: string;
  url: string;
  sizeBytes: number;
  durationSec: number;
  filename: string;
}

interface Mp4VideoAssemblerProps {
  pkg: VideoPackage;
  channel: ChannelProfile;
  renderedMp4: RenderedMp4State | null;
  onRenderedMp4: (next: RenderedMp4State | null) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function Mp4VideoAssembler({
  pkg,
  channel,
  renderedMp4,
  onRenderedMp4,
  onNotify,
}: Mp4VideoAssemblerProps) {
  const [aspect, setAspect] = useState<VideoAssemblyAspect>('auto');
  const [quality, setQuality] = useState<VideoAssemblyQuality>('720p');
  const [audioSource, setAudioSource] = useState<VideoAssemblyAudioSource>('auto');
  const [fitToAudioDuration, setFitToAudioDuration] = useState(true);
  const [burnSubtitles, setBurnSubtitles] = useState(true);
  const [includeBgm, setIncludeBgm] = useState(true);
  const [bgmVolume, setBgmVolume] = useState(0.2);

  const [rendering, setRendering] = useState(false);
  const [progress, setProgress] = useState<Mp4AssemblyProgress | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const summary = useMemo(() => summarizeAssemblyAssets(pkg), [pkg]);

  const activeRendered =
    renderedMp4 && renderedMp4.packageId === pkg.id ? renderedMp4 : null;

  const canRender = summary.totalSegments > 0;

  const handleRenderMp4 = async () => {
    if (!canRender || rendering) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setRendering(true);
    setProgress({ percent: 2, stage: 'Memulai perakitan video MP4...' });

    const options: VideoAssemblyOptions = {
      aspect,
      quality,
      audioSource,
      fitToAudioDuration,
      burnSubtitles,
      includeBgm: includeBgm && summary.hasBgm,
      bgmVolume,
    };

    try {
      const result: Mp4AssemblyResult = await assemblePackageToMp4({
        pkg,
        channel,
        options,
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });

      if (activeRendered?.url) {
        URL.revokeObjectURL(activeRendered.url);
      }

      onRenderedMp4({
        packageId: pkg.id,
        url: result.url,
        sizeBytes: result.sizeBytes,
        durationSec: result.durationSec,
        filename: result.filename,
      });

      triggerBlobDownload(result.blob, result.filename);
      onNotify(
        'success',
        'Video MP4 Selesai Dirakit',
        `${result.filename} (${formatMb(result.sizeBytes)} · ${result.durationSec.toFixed(0)} dtk) mulai diunduh.`
      );
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        onNotify('info', 'Render MP4 Dibatalkan');
      } else {
        onNotify(
          'error',
          'Gagal Merakit Video MP4',
          err?.message || 'Terjadi kendala saat memproses FFmpeg.wasm di browser.'
        );
      }
    } finally {
      abortRef.current = null;
      setRendering(false);
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleDownloadExisting = async () => {
    if (!activeRendered) return;
    try {
      const res = await fetch(activeRendered.url);
      const blob = await res.blob();
      triggerBlobDownload(blob, activeRendered.filename);
    } catch {
      onNotify('error', 'File MP4 tidak tersedia', 'Silakan render ulang video MP4.');
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h3 className="flex items-center gap-2 font-display text-base font-bold text-slate-900 dark:text-white">
            <Film className="h-4 w-4 text-rose-600" />
            <span>Rakit & Unduh Video Mentah (.MP4) — FFmpeg.wasm</span>
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Menggabungkan naskah/subtitle, voice-over TTS, musik latar, serta gambar/klip video adegan langsung di browser menjadi satu file MP4 siap pakai.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {rendering ? (
            <button
              type="button"
              onClick={handleCancel}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300 whitespace-nowrap"
            >
              <Square className="h-3.5 w-3.5" />
              <span>Batalkan Render</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleRenderMp4()}
              disabled={!canRender}
              className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
            >
              <Film className="h-3.5 w-3.5" />
              <span>Gabung & Render Video MP4</span>
            </button>
          )}
        </div>
      </div>

      {/* Asset readiness summary (no pills, hairline grid) */}
      <div className="grid gap-3 border-b border-slate-100 pb-4 text-xs sm:grid-cols-3 dark:border-slate-800">
        <div>
          <p className="font-semibold text-slate-700 dark:text-slate-200">
            Aset Visual ({summary.totalSegments} Segmen)
          </p>
          <p className="mt-0.5 font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
            {summary.videoClipCount} klip video · {summary.imageCount} gambar · {summary.textCardCount} kartu teks
          </p>
          {summary.synthesizedFromScript && (
            <p className="mt-0.5 text-[11px] text-amber-600 dark:text-amber-400">
              Storyboard kosong — adegan otomatis disusun dari segmen naskah.
            </p>
          )}
        </div>

        <div>
          <p className="font-semibold text-slate-700 dark:text-slate-200">
            Voice-Over & Musik Latar
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {summary.hasFullAudio
              ? 'Narasi penuh tersedia'
              : summary.perSceneAudioCount > 0
                ? `Audio per-scene (${summary.perSceneAudioCount}/${summary.totalSegments})`
                : 'Belum ada voice-over (akan memakai audio sunyi/BGM)'}
            {' · '}
            {summary.hasBgm ? 'BGM siap' : 'Tanpa BGM'}
          </p>
        </div>

        <div>
          <p className="font-semibold text-slate-700 dark:text-slate-200">
            Naskah & Teks Layar
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {summary.hasScript
              ? `${pkg.script.segments.length} segmen naskah siap ditampilkan`
              : 'Menggunakan teks deskripsi tiap adegan'}
          </p>
        </div>
      </div>

      {/* Configuration */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Rasio Aspek Video
          </label>
          <select
            value={aspect}
            onChange={(e) => setAspect(e.target.value as VideoAssemblyAspect)}
            disabled={rendering}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          >
            <option value="auto">
              Otomatis ({pkg.scenes?.[0]?.aspectRatio || (channel.format === 'shorts' ? '9:16' : '16:9')})
            </option>
            <option value="16:9">16:9 Landscape (YouTube Reguler)</option>
            <option value="9:16">9:16 Vertikal (Shorts / Reels)</option>
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Resolusi & Kecepatan Render
          </label>
          <select
            value={quality}
            onChange={(e) => setQuality(e.target.value as VideoAssemblyQuality)}
            disabled={rendering}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          >
            <option value="720p">720p HD (Standar YouTube)</option>
            <option value="480p">480p (Render Cepat di Browser)</option>
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Sumber Audio Voice-Over
          </label>
          <select
            value={audioSource}
            onChange={(e) => setAudioSource(e.target.value as VideoAssemblyAudioSource)}
            disabled={rendering}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          >
            <option value="auto">Otomatis (Pilih Terbaik)</option>
            <option value="full" disabled={!summary.hasFullAudio}>
              Narasi Penuh (Full WAV){!summary.hasFullAudio ? ' — Belum ada' : ''}
            </option>
            <option value="per_scene" disabled={summary.perSceneAudioCount === 0}>
              Audio Per-Scene ({summary.perSceneAudioCount}){summary.perSceneAudioCount === 0 ? ' — Belum ada' : ''}
            </option>
            <option value="none">Tanpa Voice-Over (BGM / Sunyi)</option>
          </select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-700 dark:text-slate-300">
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={burnSubtitles}
            disabled={rendering}
            onChange={(e) => setBurnSubtitles(e.target.checked)}
            className="rounded accent-rose-600"
          />
          <span>Tampilkan teks naskah / subtitle di video</span>
        </label>

        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={fitToAudioDuration}
            disabled={rendering}
            onChange={(e) => setFitToAudioDuration(e.target.checked)}
            className="rounded accent-rose-600"
          />
          <span>Sinkronkan durasi adegan dengan panjang voice-over</span>
        </label>

        <label
          className={`inline-flex items-center gap-2 ${
            summary.hasBgm ? 'cursor-pointer' : 'opacity-50'
          }`}
        >
          <input
            type="checkbox"
            checked={includeBgm && summary.hasBgm}
            disabled={rendering || !summary.hasBgm}
            onChange={(e) => setIncludeBgm(e.target.checked)}
            className="rounded accent-rose-600"
          />
          <span>Sertakan musik latar (BGM)</span>
        </label>

        {includeBgm && summary.hasBgm && (
          <div className="inline-flex items-center gap-2">
            <Volume2 className="h-3.5 w-3.5 text-slate-500" />
            <span className="font-mono text-[11px] tabular-nums">
              Vol BGM {Math.round(bgmVolume * 100)}%
            </span>
            <input
              type="range"
              min={0.05}
              max={0.6}
              step={0.05}
              value={bgmVolume}
              disabled={rendering}
              onChange={(e) => setBgmVolume(Number(e.target.value))}
              className="w-24 accent-rose-600"
            />
          </div>
        )}
      </div>

      {rendering && progress && (
        <div className="space-y-1.5 border-t border-slate-100 pt-4 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200">
            <span className="inline-flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-rose-600" />
              <span>{progress.stage}</span>
            </span>
            <span className="font-mono tabular-nums">{progress.percent}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full bg-rose-600 transition-all duration-300"
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        </div>
      )}

      {activeRendered && !rendering && (
        <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="font-semibold text-slate-900 dark:text-white">
                {activeRendered.filename}
              </span>
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {formatMb(activeRendered.sizeBytes)} · {activeRendered.durationSec.toFixed(1)} dtk
              </span>
            </div>

            <button
              type="button"
              onClick={() => void handleDownloadExisting()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Unduh Video (.MP4)</span>
            </button>
          </div>

          <video
            controls
            src={activeRendered.url}
            className="max-h-[420px] w-full rounded-xl bg-slate-950"
          />
        </div>
      )}
    </div>
  );
}
