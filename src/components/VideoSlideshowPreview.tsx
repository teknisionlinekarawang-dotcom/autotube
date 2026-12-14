import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Music,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import type { Scene, ScriptSegment } from '../types';
import { triggerBlobDownload } from '../services/exportService';
import {
  buildPreviewTimeline,
  findTimelineEntryAtTime,
  formatTimelineClock,
  mapTimelinePositionToFullAudioSec,
  resolvePreviewAudioMode,
  syncScenesDurationToMeasuredAudio,
  type PreviewAudioModePreference,
} from '../utils/previewTimelineUtils';

interface VideoSlideshowPreviewProps {
  title: string;
  scenes: Scene[];
  scriptSegments?: ScriptSegment[];
  fullAudioUrl?: string;
  bgmAudioUrl?: string;
  bgmTitle?: string;
  onUpdateScenes?: (nextScenes: Scene[]) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

function measureAudioMetaSec(url?: string): Promise<number | undefined> {
  if (!url) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const audio = new Audio();
    let settled = false;
    const finish = (val?: number) => {
      if (settled) return;
      settled = true;
      audio.src = '';
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(undefined), 3000);
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : undefined;
      finish(dur);
    };
    audio.onerror = () => {
      window.clearTimeout(timer);
      finish(undefined);
    };
    audio.src = url;
  });
}

export function VideoSlideshowPreview({
  title,
  scenes,
  scriptSegments,
  fullAudioUrl,
  bgmAudioUrl,
  bgmTitle,
  onUpdateScenes,
  onNotify,
}: VideoSlideshowPreviewProps) {
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [exportingWebm, setExportingWebm] = useState(false);
  const [audioPref, setAudioPref] = useState<PreviewAudioModePreference>('auto');
  const [muted, setMuted] = useState(false);
  const [voiceVolume, setVoiceVolume] = useState(1);
  const [bgmVolume, setBgmVolume] = useState(0.22);
  const [selectedSceneIdx, setSelectedSceneIdx] = useState(0);

  const [fullAudioDurationSec, setFullAudioDurationSec] = useState<number | undefined>(undefined);
  const [sceneAudioDurationsSec, setSceneAudioDurationsSec] = useState<Array<number | undefined>>([]);

  const fullAudioRef = useRef<HTMLAudioElement | null>(null);
  const sceneAudioRef = useRef<HTMLAudioElement | null>(null);
  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const loadedSceneAudioSrcRef = useRef<string>('');
  const currentTimeRef = useRef(0);
  currentTimeRef.current = currentTime;

  // Measure full & per-scene audio durations whenever URLs change
  useEffect(() => {
    let cancelled = false;
    if (!fullAudioUrl) {
      setFullAudioDurationSec(undefined);
      return;
    }
    void measureAudioMetaSec(fullAudioUrl).then((dur) => {
      if (!cancelled) setFullAudioDurationSec(dur);
    });
    return () => {
      cancelled = true;
    };
  }, [fullAudioUrl]);

  const sceneAudioKey = scenes.map((s) => s.audioUrl || '').join('|');
  useEffect(() => {
    let cancelled = false;
    if (scenes.length === 0) {
      setSceneAudioDurationsSec([]);
      return;
    }
    void Promise.all(scenes.map((s) => measureAudioMetaSec(s.audioUrl))).then((durs) => {
      if (!cancelled) setSceneAudioDurationsSec(durs);
    });
    return () => {
      cancelled = true;
    };
  }, [sceneAudioKey, scenes.length]);

  const timelineData = useMemo(
    () =>
      buildPreviewTimeline(scenes, {
        scriptSegments,
        sceneAudioDurationsSec,
      }),
    [scenes, scriptSegments, sceneAudioDurationsSec]
  );

  const { entries, totalDuration, perSceneAudioCount, synthesizedFromScript } = timelineData;

  const resolvedAudioMode = resolvePreviewAudioMode(
    audioPref,
    perSceneAudioCount,
    entries.length,
    Boolean(fullAudioUrl)
  );

  const activeEntry = useMemo(
    () => findTimelineEntryAtTime(entries, currentTime),
    [entries, currentTime]
  );

  // Clamp currentTime & selectedSceneIdx when entries change
  useEffect(() => {
    if (entries.length === 0) {
      setCurrentTime(0);
      setSelectedSceneIdx(0);
      return;
    }
    if (currentTimeRef.current > totalDuration) {
      setCurrentTime(0);
    }
    if (selectedSceneIdx >= entries.length) {
      setSelectedSceneIdx(0);
    }
  }, [entries.length, totalDuration]);

  // Apply mute & volume attributes reliably
  useEffect(() => {
    if (fullAudioRef.current) {
      fullAudioRef.current.muted = muted;
      fullAudioRef.current.volume = voiceVolume;
    }
    if (sceneAudioRef.current) {
      sceneAudioRef.current.muted = muted;
      sceneAudioRef.current.volume = voiceVolume;
    }
    if (bgmAudioRef.current) {
      bgmAudioRef.current.muted = muted;
      bgmAudioRef.current.volume = bgmVolume;
    }
  }, [muted, voiceVolume, bgmVolume, fullAudioUrl, bgmAudioUrl]);

  const syncAudioElements = (
    targetTime: number,
    shouldPlay: boolean,
    forceSeek: boolean
  ) => {
    const entry = findTimelineEntryAtTime(entries, targetTime);

    // 1. Voice-Over Track (Full vs Per-Scene vs None)
    if (resolvedAudioMode === 'full' && fullAudioRef.current && fullAudioUrl) {
      if (sceneAudioRef.current && !sceneAudioRef.current.paused) {
        sceneAudioRef.current.pause();
      }
      const audioTarget = mapTimelinePositionToFullAudioSec(
        targetTime,
        totalDuration,
        fullAudioDurationSec
      );
      if (forceSeek || Math.abs(fullAudioRef.current.currentTime - audioTarget) > 0.45) {
        try {
          fullAudioRef.current.currentTime = audioTarget;
        } catch {
          // ignore unbuffered seek error
        }
      }
      if (shouldPlay) {
        if (fullAudioRef.current.paused) {
          fullAudioRef.current.play().catch(() => {});
        }
      } else if (!fullAudioRef.current.paused) {
        fullAudioRef.current.pause();
      }
    } else if (resolvedAudioMode === 'per_scene' && sceneAudioRef.current) {
      if (fullAudioRef.current && !fullAudioRef.current.paused) {
        fullAudioRef.current.pause();
      }

      if (entry?.audioUrl) {
        const audioEl = sceneAudioRef.current;
        const srcChanged = loadedSceneAudioSrcRef.current !== entry.audioUrl;
        if (srcChanged) {
          loadedSceneAudioSrcRef.current = entry.audioUrl;
          audioEl.src = entry.audioUrl;
          audioEl.load();
        }

        const offset = Math.max(0, targetTime - entry.startSec);
        const clipLen = entry.audioDurationSec;
        const pastClipEnd = typeof clipLen === 'number' && clipLen > 0.2 && offset >= clipLen;

        if (pastClipEnd) {
          if (!audioEl.paused) audioEl.pause();
        } else {
          if (srcChanged || forceSeek || Math.abs(audioEl.currentTime - offset) > 0.45) {
            try {
              audioEl.currentTime = offset;
            } catch {
              // ignore unbuffered seek error
            }
          }
          if (shouldPlay) {
            if (audioEl.paused) {
              audioEl.play().catch(() => {});
            }
          } else if (!audioEl.paused) {
            audioEl.pause();
          }
        }
      } else {
        if (!sceneAudioRef.current.paused) {
          sceneAudioRef.current.pause();
        }
      }
    } else {
      if (fullAudioRef.current && !fullAudioRef.current.paused) fullAudioRef.current.pause();
      if (sceneAudioRef.current && !sceneAudioRef.current.paused) sceneAudioRef.current.pause();
    }

    // 2. BGM Track
    if (bgmAudioRef.current && bgmAudioUrl) {
      const bgmEl = bgmAudioRef.current;
      const bgmDur = Number.isFinite(bgmEl.duration) && bgmEl.duration > 0 ? bgmEl.duration : 30;
      const modTime = targetTime % bgmDur;
      if (forceSeek || Math.abs(bgmEl.currentTime - modTime) > 0.6) {
        try {
          bgmEl.currentTime = modTime;
        } catch {
          // ignore
        }
      }
      if (shouldPlay && !muted && bgmVolume > 0) {
        if (bgmEl.paused) bgmEl.play().catch(() => {});
      } else if (!bgmEl.paused) {
        bgmEl.pause();
      }
    }
  };

  // Playback loop (uses incremental delta so seeking while playing never jumps back)
  const prevSceneIdxRef = useRef<number>(-1);
  useEffect(() => {
    if (!playing) {
      syncAudioElements(currentTimeRef.current, false, false);
      return;
    }

    syncAudioElements(currentTimeRef.current, true, true);
    let lastTick = performance.now();

    const interval = window.setInterval(() => {
      const now = performance.now();
      const delta = (now - lastTick) / 1000;
      lastTick = now;

      const nextTime = currentTimeRef.current + delta;
      if (nextTime >= totalDuration) {
        currentTimeRef.current = 0;
        setCurrentTime(0);
        setPlaying(false);
        prevSceneIdxRef.current = -1;
        syncAudioElements(0, false, true);
      } else {
        currentTimeRef.current = nextTime;
        setCurrentTime(nextTime);
        const curEntry = findTimelineEntryAtTime(entries, nextTime);
        const curIdx = curEntry ? curEntry.sceneIndex : -1;
        const switchedScene = curIdx !== prevSceneIdxRef.current;
        prevSceneIdxRef.current = curIdx;
        if (curIdx >= 0 && switchedScene) {
          setSelectedSceneIdx(curIdx);
        }
        syncAudioElements(nextTime, true, switchedScene);
      }
    }, 80);

    return () => {
      window.clearInterval(interval);
    };
  }, [playing, totalDuration, resolvedAudioMode, fullAudioUrl, bgmAudioUrl, entries]);

  // Pause audio on unmount
  useEffect(() => {
    return () => {
      fullAudioRef.current?.pause();
      sceneAudioRef.current?.pause();
      bgmAudioRef.current?.pause();
    };
  }, []);

  const handleSeek = (nextTime: number, selectScene = true) => {
    const clamped = Math.min(totalDuration, Math.max(0, nextTime));
    currentTimeRef.current = clamped;
    setCurrentTime(clamped);
    const entry = findTimelineEntryAtTime(entries, clamped);
    if (entry && selectScene) {
      setSelectedSceneIdx(entry.sceneIndex);
    }
    syncAudioElements(clamped, playing, true);
  };

  const handleTogglePlay = () => {
    if (totalDuration <= 0) return;
    setPlaying((prev) => !prev);
  };

  const handleReset = () => {
    setPlaying(false);
    currentTimeRef.current = 0;
    setCurrentTime(0);
    setSelectedSceneIdx(0);
    prevSceneIdxRef.current = -1;
    syncAudioElements(0, false, true);
  };

  const handleSyncAllDurationsToAudio = () => {
    if (!onUpdateScenes || scenes.length === 0) return;
    const synced = syncScenesDurationToMeasuredAudio(scenes, {
      sceneAudioDurationsSec,
      fullAudioDurationSec,
    });
    onUpdateScenes(synced);
    onNotify(
      'success',
      'Durasi Scene Disinkronkan ke Audio',
      'Panjang tiap adegan di timeline dan subtitle telah disesuaikan dengan durasi voice-over.'
    );
  };

  const handleUpdateSceneField = (
    sceneIndex: number,
    patch: Partial<Pick<Scene, 'narration' | 'durationSec'>>
  ) => {
    if (!onUpdateScenes || !scenes[sceneIndex]) return;
    const next = scenes.map((s, idx) => (idx === sceneIndex ? { ...s, ...patch } : s));
    onUpdateScenes(next);
  };

  const handleExportWebm = async () => {
    if (entries.length === 0) return;
    setExportingWebm(true);
    try {
      const canvas = document.createElement('canvas');
      const isShorts = scenes[0]?.aspectRatio === '9:16';
      canvas.width = isShorts ? 720 : 1280;
      canvas.height = isShorts ? 1280 : 720;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas tidak didukung browser.');

      const loadedImgs = await Promise.all(
        entries.map(
          (entry) =>
            new Promise<HTMLImageElement | null>((resolve) => {
              if (!entry.imageUrl) return resolve(null);
              const img = new Image();
              img.crossOrigin = 'anonymous';
              img.onload = () => resolve(img);
              img.onerror = () => resolve(null);
              img.src = entry.imageUrl;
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

      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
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
          const textLine =
            entry.narration.slice(0, 88) + (entry.narration.length > 88 ? '...' : '');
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

  if (entries.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Buat naskah atau storyboard adegan terlebih dahulu untuk memutar preview video, audio, dan timeline track.
        </p>
      </div>
    );
  }

  const selectedEntry = entries[selectedSceneIdx] || activeEntry || entries[0];
  const selectedRawScene = scenes[selectedEntry.sceneIndex];
  const hasAnyVoiceOver = Boolean(fullAudioUrl) || perSceneAudioCount > 0;
  const hasMeasuredAudioForSync =
    (fullAudioDurationSec && fullAudioDurationSec > 1) ||
    sceneAudioDurationsSec.some((d) => typeof d === 'number' && d > 0.4);

  const trackCanvasMinWidthPx = Math.max(680, Math.round(totalDuration * 26));
  const playheadPercent = totalDuration > 0 ? Math.min(100, Math.max(0, (currentTime / totalDuration) * 100)) : 0;

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      {/* Header & Audio Controls */}
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 xl:flex-row xl:items-center xl:justify-between dark:border-slate-800">
        <div className="min-w-0">
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Preview Video, Audio & Timeline Track
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Visual scene, audio narasi (per-scene atau penuh), BGM, dan teks narasi tersinkron langsung di timeline.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            aria-label="Sumber Audio Preview"
            value={audioPref}
            onChange={(e) => {
              const nextPref = e.target.value as PreviewAudioModePreference;
              setAudioPref(nextPref);
            }}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          >
            <option value="auto">
              Audio Otomatis ({resolvedAudioMode === 'per_scene' ? `Per-Scene ${perSceneAudioCount}/${entries.length}` : resolvedAudioMode === 'full' ? 'Narasi Penuh' : 'Belum Ada'})
            </option>
            <option value="per_scene" disabled={perSceneAudioCount === 0}>
              Audio Per-Scene ({perSceneAudioCount}/{entries.length})
            </option>
            <option value="full" disabled={!fullAudioUrl}>
              Voice-Over Penuh{!fullAudioUrl ? ' (Belum ada)' : ''}
            </option>
            <option value="none">Tanpa Voice-Over</option>
          </select>

          {onUpdateScenes && scenes.length > 0 && hasMeasuredAudioForSync && (
            <button
              type="button"
              onClick={handleSyncAllDurationsToAudio}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <Wand2 className="h-3.5 w-3.5 text-rose-600" />
              <span>Sinkronkan Durasi ke Audio</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportWebm}
            disabled={exportingWebm}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            {exportingWebm ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>Ekspor WebM</span>
          </button>
        </div>
      </div>

      {/* Synchronized Hidden Audio Elements */}
      {fullAudioUrl && <audio ref={fullAudioRef} src={fullAudioUrl} preload="auto" className="hidden" />}
      <audio
        ref={sceneAudioRef}
        preload="auto"
        className="hidden"
        onCanPlay={() => {
          if (playing && resolvedAudioMode === 'per_scene' && sceneAudioRef.current?.paused) {
            sceneAudioRef.current.play().catch(() => {});
          }
        }}
      />
      {bgmAudioUrl && <audio ref={bgmAudioRef} src={bgmAudioUrl} loop preload="auto" className="hidden" />}

      {/* Video Stage + Active Narration Subtitle Overlay */}
      <div className="relative overflow-hidden rounded-xl bg-slate-950 aspect-video max-h-[420px] w-full flex items-center justify-center">
        {activeEntry?.videoUrl ? (
          <video
            key={activeEntry.videoUrl}
            src={activeEntry.videoUrl}
            autoPlay
            loop
            muted
            playsInline
            className="h-full w-full object-cover"
          />
        ) : activeEntry?.imageUrl ? (
          <img
            src={activeEntry.imageUrl}
            alt={`Scene ${activeEntry.displayIndex}`}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="p-6 text-center text-slate-300">
            <p className="font-mono text-xs text-sky-400">
              Scene {activeEntry?.displayIndex} · {activeEntry?.durationSec} dtk
            </p>
            <p className="mt-2 max-w-lg text-sm">
              {activeEntry?.description || 'Belum ada visual gambar/video untuk adegan ini'}
            </p>
          </div>
        )}

        <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-2 rounded-md bg-black/70 px-2.5 py-1 font-mono text-[11px] text-white">
          <span>
            Scene {activeEntry?.displayIndex}/{entries.length}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {formatTimelineClock(currentTime)} / {formatTimelineClock(totalDuration)}
          </span>
        </div>

        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent p-4 sm:p-5">
          <p
            data-testid="preview-active-narration"
            className="mx-auto max-w-2xl text-center text-sm font-semibold leading-relaxed text-white sm:text-base drop-shadow"
          >
            {activeEntry?.narration || '(Belum ada teks narasi untuk adegan ini)'}
          </p>
        </div>
      </div>

      {/* Transport Bar + Volume Controls */}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handleTogglePlay}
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
          aria-label="Timeline Scrubbing Slider"
          min={0}
          max={Math.max(1, totalDuration)}
          step={0.1}
          value={currentTime}
          onChange={(e) => handleSeek(Number(e.target.value), true)}
          className="flex-1 min-w-[140px] accent-rose-600"
        />

        <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
          {formatTimelineClock(currentTime)} / {formatTimelineClock(totalDuration)}
        </span>

        <button
          type="button"
          onClick={() => setMuted((m) => !m)}
          title={muted ? 'Aktifkan suara' : 'Bisukan audio'}
          className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          {muted ? <VolumeX className="h-3.5 w-3.5 text-rose-600" /> : <Volume2 className="h-3.5 w-3.5" />}
        </button>

        <label className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
          <span>VO</span>
          <input
            type="range"
            aria-label="Volume Voice-Over"
            min={0}
            max={1}
            step={0.05}
            value={voiceVolume}
            onChange={(e) => setVoiceVolume(Number(e.target.value))}
            className="w-16 accent-rose-600"
          />
        </label>

        {bgmAudioUrl && (
          <label className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
            <span>BGM</span>
            <input
              type="range"
              aria-label="Volume Musik Latar"
              min={0}
              max={0.8}
              step={0.05}
              value={bgmVolume}
              onChange={(e) => setBgmVolume(Number(e.target.value))}
              className="w-16 accent-amber-500"
            />
          </label>
        )}
      </div>

      {/* Live Active Scene Narration & Audio Status Bar */}
      <div className="grid gap-4 border-t border-slate-100 pt-4 lg:grid-cols-12 dark:border-slate-800">
        <div className="space-y-1 lg:col-span-7">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono font-bold text-rose-600 dark:text-rose-400">
              Narasi Aktif · Scene {activeEntry?.displayIndex}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              {formatTimelineClock(activeEntry?.startSec || 0)} – {formatTimelineClock(activeEntry?.endSec || 0)}
            </span>
            {synthesizedFromScript && (
              <span className="text-[11px] text-amber-600 dark:text-amber-400">
                (Timeline otomatis dari Naskah)
              </span>
            )}
          </div>
          <p className="text-xs leading-relaxed text-slate-800 dark:text-slate-200">
            {activeEntry?.narration || 'Narasi scene ini masih kosong.'}
          </p>
        </div>

        <div className="flex flex-col justify-center gap-1.5 lg:col-span-5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              Audio Voice-Over ({resolvedAudioMode === 'per_scene' ? 'Per-Scene' : resolvedAudioMode === 'full' ? 'Penuh' : 'Kosong'})
            </span>
            {hasAnyVoiceOver ? (
              resolvedAudioMode === 'per_scene' && !activeEntry?.audioUrl ? (
                <span className="font-mono text-amber-600 dark:text-amber-400">
                  Scene {activeEntry?.displayIndex} belum ada audio
                </span>
              ) : (
                <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {resolvedAudioMode === 'per_scene'
                    ? `Scene ${activeEntry?.displayIndex} siap${activeEntry?.audioDurationSec ? ` (${activeEntry.audioDurationSec.toFixed(1)}s)` : ''}`
                    : `Narasi Penuh siap${fullAudioDurationSec ? ` (${fullAudioDurationSec.toFixed(1)}s)` : ''}`}
                </span>
              )
            ) : (
              <span className="text-slate-500 dark:text-slate-400">
                Buat atau unggah di tab Audio & Musik
              </span>
            )}
          </div>

          {resolvedAudioMode === 'full' && fullAudioUrl ? (
            <audio controls src={fullAudioUrl} className="h-8 w-full" />
          ) : activeEntry?.audioUrl ? (
            <audio key={activeEntry.audioUrl} controls src={activeEntry.audioUrl} className="h-8 w-full" />
          ) : fullAudioUrl ? (
            <audio controls src={fullAudioUrl} className="h-8 w-full" />
          ) : null}
        </div>
      </div>

      {/* Multi-Track Interactive Timeline (Video / Visual, Audio VO, Narasi, BGM) */}
      <div className="space-y-2.5 border-t border-slate-100 pt-4 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
            Timeline Multi-Track ({entries.length} Scene · Total {totalDuration.toFixed(1)} dtk)
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Klik scene atau track narasi di bawah untuk lompat ke posisi tersebut & mengatur teks/durasi.
          </span>
        </div>

        <div className="overflow-x-auto pb-1">
          <div
            className="relative space-y-2"
            style={{ minWidth: `${trackCanvasMinWidthPx}px` }}
          >
            {/* Clickable Time Ruler */}
            <div
              role="slider"
              tabIndex={0}
              aria-label="Penggaris Timeline"
              aria-valuemin={0}
              aria-valuemax={Math.max(1, Math.round(totalDuration))}
              aria-valuenow={Math.round(currentTime)}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                handleSeek(ratio * totalDuration, true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') handleSeek(currentTime + 1, true);
                if (e.key === 'ArrowLeft') handleSeek(currentTime - 1, true);
              }}
              className="relative ml-24 h-6 cursor-pointer rounded border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
            >
              {entries.map((entry) => {
                const leftPct = totalDuration > 0 ? (entry.startSec / totalDuration) * 100 : 0;
                return (
                  <div
                    key={`ruler-${entry.sceneIndex}`}
                    style={{ left: `${leftPct}%` }}
                    className="absolute top-0 bottom-0 border-l border-slate-200 pl-1 font-mono text-[10px] leading-6 text-slate-500 dark:border-slate-800 dark:text-slate-400"
                  >
                    {formatTimelineClock(entry.startSec)}
                  </div>
                );
              })}
              <div
                style={{ left: `${playheadPercent}%` }}
                className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-rose-600"
              />
            </div>

            {/* Track 1: Video / Visual Clips */}
            <div className="flex items-stretch gap-2">
              <div className="flex w-22 shrink-0 items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-300">
                <Film className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                <span>Video / Visual</span>
              </div>
              <div className="relative flex flex-1 overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                {entries.map((entry) => {
                  const widthPct = totalDuration > 0 ? (entry.durationSec / totalDuration) * 100 : 100 / entries.length;
                  const isActive = activeEntry?.sceneIndex === entry.sceneIndex;
                  const isSelected = selectedEntry.sceneIndex === entry.sceneIndex;
                  return (
                    <button
                      key={`vtrack-${entry.sceneIndex}`}
                      type="button"
                      onClick={() => handleSeek(entry.startSec, true)}
                      style={{ width: `${widthPct}%` }}
                      className={`group relative flex min-w-[76px] flex-col justify-between border-r border-slate-200 p-1.5 text-left transition-colors last:border-r-0 dark:border-slate-800 ${
                        isActive
                          ? 'bg-rose-50 ring-2 ring-inset ring-rose-500 dark:bg-rose-950/40'
                          : isSelected
                            ? 'bg-slate-100 dark:bg-slate-800'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 text-[10px]">
                        <span className="font-mono font-bold text-slate-900 dark:text-white truncate">
                          Sc {entry.displayIndex}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {entry.durationSec}s
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-1 text-[10px] text-slate-600 dark:text-slate-300 truncate">
                        {entry.videoUrl ? (
                          <>
                            <Film className="h-3 w-3 text-rose-600 shrink-0" />
                            <span className="truncate">Klip Video</span>
                          </>
                        ) : entry.imageUrl ? (
                          <>
                            <ImageIcon className="h-3 w-3 text-sky-600 shrink-0" />
                            <span className="truncate">Gambar</span>
                          </>
                        ) : (
                          <span className="truncate text-slate-400">Kartu Teks</span>
                        )}
                      </div>
                    </button>
                  );
                })}
                <div
                  style={{ left: `${playheadPercent}%` }}
                  className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-rose-600/80"
                />
              </div>
            </div>

            {/* Track 2: Audio Voice-Over */}
            <div className="flex items-stretch gap-2">
              <div className="flex w-22 shrink-0 items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-300">
                <Volume2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                <span>Audio VO</span>
              </div>
              <div className="relative flex flex-1 overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                {resolvedAudioMode === 'full' && fullAudioUrl ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                      handleSeek(ratio * totalDuration, true);
                    }}
                    className="relative flex w-full items-center justify-between bg-emerald-50 px-3 py-2 text-left text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100/80 dark:bg-emerald-950/40 dark:text-emerald-200"
                  >
                    <span className="truncate">
                      Track Voice-Over Penuh · {fullAudioDurationSec ? `${fullAudioDurationSec.toFixed(1)} dtk` : 'Siap diputar'}
                    </span>
                    <span className="font-mono text-[10px] opacity-80 shrink-0">
                      Klik di mana saja untuk lompat
                    </span>
                  </button>
                ) : (
                  entries.map((entry) => {
                    const widthPct = totalDuration > 0 ? (entry.durationSec / totalDuration) * 100 : 100 / entries.length;
                    const hasClip = Boolean(entry.audioUrl);
                    return (
                      <button
                        key={`atrack-${entry.sceneIndex}`}
                        type="button"
                        onClick={() => handleSeek(entry.startSec, true)}
                        style={{ width: `${widthPct}%` }}
                        className={`flex min-w-[76px] items-center justify-between gap-1 border-r border-slate-200 px-2 py-2 text-left text-[10px] last:border-r-0 dark:border-slate-800 ${
                          hasClip
                            ? 'bg-emerald-50/90 font-semibold text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/35 dark:text-emerald-200'
                            : 'bg-slate-50 text-slate-400 hover:bg-slate-100 dark:bg-slate-900/50 dark:text-slate-500'
                        }`}
                      >
                        <span className="truncate">
                          {hasClip
                            ? `VO Sc ${entry.displayIndex}${entry.audioDurationSec ? ` (${entry.audioDurationSec.toFixed(1)}s)` : ''}`
                            : 'Tanpa audio'}
                        </span>
                      </button>
                    );
                  })
                )}
                <div
                  style={{ left: `${playheadPercent}%` }}
                  className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-rose-600/80"
                />
              </div>
            </div>

            {/* Track 3: Narasi / Subtitle */}
            <div className="flex items-stretch gap-2">
              <div className="flex w-22 shrink-0 items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-300">
                <FileText className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                <span>Narasi</span>
              </div>
              <div className="relative flex flex-1 overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                {entries.map((entry) => {
                  const widthPct = totalDuration > 0 ? (entry.durationSec / totalDuration) * 100 : 100 / entries.length;
                  const isSelected = selectedEntry.sceneIndex === entry.sceneIndex;
                  return (
                    <button
                      key={`ntrack-${entry.sceneIndex}`}
                      type="button"
                      onClick={() => handleSeek(entry.startSec, true)}
                      style={{ width: `${widthPct}%` }}
                      title={entry.narration}
                      className={`min-w-[76px] border-r border-slate-200 px-2 py-2 text-left text-[10px] leading-snug last:border-r-0 dark:border-slate-800 ${
                        isSelected
                          ? 'bg-sky-50 font-medium text-sky-900 ring-1 ring-inset ring-sky-400 dark:bg-sky-950/40 dark:text-sky-100'
                          : 'text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <p className="line-clamp-2">
                        {entry.narration || '(Narasi kosong)'}
                      </p>
                    </button>
                  );
                })}
                <div
                  style={{ left: `${playheadPercent}%` }}
                  className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-rose-600/80"
                />
              </div>
            </div>

            {/* Track 4 (Optional): Musik Latar BGM */}
            {bgmAudioUrl && (
              <div className="flex items-stretch gap-2">
                <div className="flex w-22 shrink-0 items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-300">
                  <Music className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                  <span>BGM</span>
                </div>
                <div className="relative flex flex-1 overflow-hidden rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-[11px] font-medium text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200">
                  <span className="truncate">
                    Musik Latar Loop: {bgmTitle || 'Soundtrack Paket'}
                  </span>
                  <div
                    style={{ left: `${playheadPercent}%` }}
                    className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-rose-600/80"
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Inline Scene Narration & Timing Adjuster */}
      {onUpdateScenes && selectedRawScene && (
        <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-900 dark:text-white">
                Atur Narasi & Durasi — Scene {selectedEntry.displayIndex}
              </span>
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                ({formatTimelineClock(selectedEntry.startSec)} – {formatTimelineClock(selectedEntry.endSec)})
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={selectedEntry.sceneIndex <= 0}
                onClick={() => {
                  const prev = entries[selectedEntry.sceneIndex - 1];
                  if (prev) handleSeek(prev.startSec, true);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>Sebelumnya</span>
              </button>
              <button
                type="button"
                disabled={selectedEntry.sceneIndex >= entries.length - 1}
                onClick={() => {
                  const next = entries[selectedEntry.sceneIndex + 1];
                  if (next) handleSeek(next.startSec, true);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <span>Berikutnya</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="grid gap-3 lg:grid-cols-12">
            <div className="lg:col-span-8">
              <label
                htmlFor="timeline-scene-narration"
                className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
              >
                Teks Narasi / Subtitle Scene {selectedEntry.displayIndex}
              </label>
              <textarea
                id="timeline-scene-narration"
                aria-label="Edit Narasi Scene di Timeline"
                rows={2}
                value={selectedRawScene.narration}
                onChange={(e) =>
                  handleUpdateSceneField(selectedEntry.sceneIndex, {
                    narration: e.target.value,
                  })
                }
                placeholder="Tulis atau sesuaikan teks narasi yang tampil di preview & subtitle..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-900 focus:border-rose-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div className="space-y-2 lg:col-span-4">
              <label
                htmlFor="timeline-scene-duration"
                className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
              >
                Durasi Scene (detik)
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    handleUpdateSceneField(selectedEntry.sceneIndex, {
                      durationSec: Math.max(2, (selectedRawScene.durationSec || 5) - 1),
                    })
                  }
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  -1s
                </button>
                <input
                  id="timeline-scene-duration"
                  aria-label="Durasi Scene Timeline"
                  type="number"
                  min={2}
                  max={120}
                  value={selectedRawScene.durationSec}
                  onChange={(e) =>
                    handleUpdateSceneField(selectedEntry.sceneIndex, {
                      durationSec: Math.max(2, Math.min(120, Number(e.target.value) || 5)),
                    })
                  }
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-center font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() =>
                    handleUpdateSceneField(selectedEntry.sceneIndex, {
                      durationSec: Math.min(120, (selectedRawScene.durationSec || 5) + 1),
                    })
                  }
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  +1s
                </button>
              </div>

              {selectedEntry.audioDurationSec && (
                <button
                  type="button"
                  onClick={() =>
                    handleUpdateSceneField(selectedEntry.sceneIndex, {
                      durationSec: Math.max(2, Math.ceil(selectedEntry.audioDurationSec || 5)),
                    })
                  }
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-300"
                >
                  <Clock className="h-3 w-3" />
                  <span>Samakan ke Audio ({Math.ceil(selectedEntry.audioDurationSec)}s)</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
