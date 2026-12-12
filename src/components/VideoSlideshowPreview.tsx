import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Loader2, Pause, Play, RotateCcw } from 'lucide-react';
import type { Scene } from '../types';
import { triggerBlobDownload } from '../services/exportService';

interface VideoSlideshowPreviewProps {
  title: string;
  scenes: Scene[];
  fullAudioUrl?: string;
  bgmAudioUrl?: string;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export function VideoSlideshowPreview({
  title,
  scenes,
  fullAudioUrl,
  bgmAudioUrl,
  onNotify,
}: VideoSlideshowPreviewProps) {
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [exportingWebm, setExportingWebm] = useState(false);

  const narrationAudioRef = useRef<HTMLAudioElement | null>(null);
  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const timerRef = useRef<number | null>(null);

  const timeline = useMemo(() => {
    let acc = 0;
    return scenes.map((s) => {
      const start = acc;
      const dur = Math.max(2, s.durationSec || 5);
      acc += dur;
      return { scene: s, start, end: acc };
    });
  }, [scenes]);

  const totalDuration = timeline.length > 0 ? timeline[timeline.length - 1].end : 0;

  const activeEntry =
    timeline.find((t) => currentTime >= t.start && currentTime < t.end) || timeline[0];

  useEffect(() => {
    if (!playing) {
      if (timerRef.current) clearInterval(timerRef.current);
      narrationAudioRef.current?.pause();
      bgmAudioRef.current?.pause();
      return;
    }

    if (narrationAudioRef.current && fullAudioUrl) {
      narrationAudioRef.current.currentTime = currentTime;
      narrationAudioRef.current.play().catch(() => {});
    }
    if (bgmAudioRef.current && bgmAudioUrl) {
      bgmAudioRef.current.volume = 0.22;
      bgmAudioRef.current.currentTime = currentTime % (bgmAudioRef.current.duration || 30);
      bgmAudioRef.current.play().catch(() => {});
    }

    const startedAt = performance.now() - currentTime * 1000;
    timerRef.current = window.setInterval(() => {
      const elapsed = (performance.now() - startedAt) / 1000;
      if (elapsed >= totalDuration) {
        setCurrentTime(0);
        setPlaying(false);
      } else {
        setCurrentTime(elapsed);
      }
    }, 100);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [playing]);

  const handleReset = () => {
    setPlaying(false);
    setCurrentTime(0);
    if (narrationAudioRef.current) narrationAudioRef.current.currentTime = 0;
    if (bgmAudioRef.current) bgmAudioRef.current.currentTime = 0;
  };

  const handleExportWebm = async () => {
    if (scenes.length === 0) return;
    setExportingWebm(true);
    try {
      const canvas = document.createElement('canvas');
      const isShorts = scenes[0]?.aspectRatio === '9:16';
      canvas.width = isShorts ? 720 : 1280;
      canvas.height = isShorts ? 1280 : 720;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas tidak didukung browser.');

      const loadedImgs = await Promise.all(
        scenes.map(
          (s) =>
            new Promise<HTMLImageElement | null>((resolve) => {
              if (!s.imageUrl) return resolve(null);
              const img = new Image();
              img.crossOrigin = 'anonymous';
              img.onload = () => resolve(img);
              img.onerror = () => resolve(null);
              img.src = s.imageUrl;
            })
        )
      );

      const stream = canvas.captureStream(24);
      const recorder = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
          ? 'video/webm;codecs=vp9'
          : 'video/webm',
      });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      const stopped = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });
      recorder.start();

      // Render preview at condensed real-time pace (max 1.8s per scene for smooth quick export)
      for (let i = 0; i < scenes.length; i++) {
        const s = scenes[i];
        const img = loadedImgs[i];
        const frames = 24;
        for (let f = 0; f < frames; f++) {
          ctx.fillStyle = '#071526';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          if (img) {
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          }
          ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
          ctx.fillRect(40, canvas.height - 150, canvas.width - 80, 108);
          ctx.fillStyle = '#F8FAFC';
          ctx.font = 'bold 24px sans-serif';
          ctx.textAlign = 'center';
          const textLine = s.narration.slice(0, 88) + (s.narration.length > 88 ? '...' : '');
          ctx.fillText(textLine, canvas.width / 2, canvas.height - 92);
          await new Promise((r) => setTimeout(r, 42));
        }
      }

      recorder.stop();
      await stopped;
      const blob = new Blob(chunks, { type: 'video/webm' });
      triggerBlobDownload(blob, `${title.slice(0, 32).replace(/\s+/g, '-')}-preview.webm`);
      onNotify('success', 'Video WebM diekspor', 'File slideshow video berhasil diunduh.');
    } catch (err: any) {
      onNotify('error', 'Gagal mengekspor WebM', err?.message);
    } finally {
      setExportingWebm(false);
    }
  };

  if (scenes.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Buat storyboard adegan terlebih dahulu untuk melihat preview video.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Preview Slideshow Video + Audio + Subtitle
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Gabungan visual scene, audio narasi TTS, BGM, dan subtitle sinkron langsung di browser.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportWebm}
          disabled={exportingWebm}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          {exportingWebm ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Download className="h-3.5 w-3.5" />
          )}
          <span>Ekspor Video WebM</span>
        </button>
      </div>

      {fullAudioUrl && <audio ref={narrationAudioRef} src={fullAudioUrl} className="hidden" />}
      {bgmAudioUrl && <audio ref={bgmAudioRef} src={bgmAudioUrl} loop className="hidden" />}

      <div className="relative overflow-hidden rounded-xl bg-slate-950 aspect-video max-h-[420px] w-full flex items-center justify-center">
        {activeEntry?.scene.videoUrl ? (
          <video
            key={activeEntry.scene.videoUrl}
            src={activeEntry.scene.videoUrl}
            autoPlay
            loop
            muted
            playsInline
            className="h-full w-full object-cover"
          />
        ) : activeEntry?.scene.imageUrl ? (
          <img
            src={activeEntry.scene.imageUrl}
            alt={`Scene ${activeEntry.scene.index}`}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="p-6 text-center text-slate-300">
            <p className="font-mono text-xs text-sky-400">Scene {activeEntry?.scene.index}</p>
            <p className="mt-2 max-w-lg text-sm">{activeEntry?.scene.description}</p>
          </div>
        )}

        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent p-4 sm:p-6">
          <p className="mx-auto max-w-2xl text-center text-sm font-semibold text-white sm:text-base">
            {activeEntry?.scene.narration}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 whitespace-nowrap"
        >
          {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          <span>{playing ? 'Jeda' : 'Putar Preview'}</span>
        </button>
        <button
          type="button"
          onClick={handleReset}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Ulang</span>
        </button>
        <input
          type="range"
          min={0}
          max={Math.max(1, totalDuration)}
          step={0.1}
          value={currentTime}
          onChange={(e) => setCurrentTime(Number(e.target.value))}
          className="flex-1 accent-rose-600"
        />
        <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
          {currentTime.toFixed(1)}s / {totalDuration.toFixed(0)}s
        </span>
      </div>
    </div>
  );
}
