import { useEffect, useRef, useState } from 'react';
import {
  Copy,
  Download,
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  Languages,
  Loader2,
  Music,
  RefreshCw,
  Sparkles,
  Square,
  Volume2,
} from 'lucide-react';
import type { AppSettings, ChannelProfile, TtsEngineId, VideoPackage } from '../../types';
import { geminiService } from '../../services/geminiService';
import { triggerBlobDownload } from '../../services/exportService';
import {
  countWords,
  estimateSpeakingDurationSec,
  generateSRTFromScenes,
  generateVTTFromScenes,
} from '../../utils/subtitleUtils';
import {
  resolveVideoProviderSelection,
  withTaskProviderOverride,
} from '../../utils/aiProviderResolution';
import { getPlanTierProfile } from '../../utils/accountPlanTier';
import {
  alignScriptSegmentsToScenes,
  buildNarrationFromScenes,
  buildNarrationFromScript,
  resolveTtsEngineConfig,
  type PythonTtsLang,
} from '../../utils/ttsNarrationUtils';
import { AiProviderSelector } from '../AiProviderSelector';

interface MediaAndSubtitleTabsProps {
  tab: 'thumbnail' | 'storyboard' | 'audio' | 'subtitle';
  pkg: VideoPackage;
  channel: ChannelProfile;
  settings: AppSettings;
  onUpdateSettings?: (next: AppSettings) => void;
  onUpdatePackage: (next: VideoPackage) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export function MediaAndSubtitleTabs({
  tab,
  pkg,
  channel,
  settings,
  onUpdateSettings,
  onUpdatePackage,
  onNotify,
}: MediaAndSubtitleTabsProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [translateLang, setTranslateLang] = useState('Inggris');
  const [voiceName, setVoiceName] = useState<string>(channel.voicePreset.voiceName || 'Kore');
  const [voiceSpeed, setVoiceSpeed] = useState<'lambat' | 'normal' | 'cepat'>(
    channel.voicePreset.speed || 'normal'
  );
  const [videoDurationMode, setVideoDurationMode] = useState<'scene' | '4s' | '6s' | '8s' | '10s'>(
    'scene'
  );
  const [videoResolution, setVideoResolution] = useState<'360p' | '720p' | '1080p' | '4k'>(
    () => getPlanTierProfile(settings.googleAccountPlan).recommendedVideoResolution
  );
  const [useSceneImageAsFrame, setUseSceneImageAsFrame] = useState(true);
  const [batchVideoProgress, setBatchVideoProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const batchCancelRef = useRef(false);

  const [ttsEngine, setTtsEngine] = useState<TtsEngineId>(settings.ttsEngine || 'gemini');
  const [pythonTtsLang, setPythonTtsLang] = useState<PythonTtsLang>(
    settings.pythonTtsLang || 'auto'
  );
  const [selectedScriptSeg, setSelectedScriptSeg] = useState<string>('all');
  const [narrationText, setNarrationText] = useState<string>(() => {
    const fromScript = buildNarrationFromScript(pkg.script.segments);
    return fromScript || buildNarrationFromScenes(pkg.scenes);
  });
  const [batchAudioProgress, setBatchAudioProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const batchAudioCancelRef = useRef(false);

  useEffect(() => {
    if (settings.ttsEngine) setTtsEngine(settings.ttsEngine);
    if (settings.pythonTtsLang) setPythonTtsLang(settings.pythonTtsLang);
  }, [settings.ttsEngine, settings.pythonTtsLang]);

  useEffect(() => {
    const fromScript = buildNarrationFromScript(pkg.script.segments);
    setNarrationText(fromScript || buildNarrationFromScenes(pkg.scenes));
    setSelectedScriptSeg('all');
  }, [pkg.id]);

  const handleTaskProviderChange = (providerId: string) => {
    if (!onUpdateSettings) return;
    onUpdateSettings(withTaskProviderOverride(settings, 'storyboard', providerId));
  };

  const handleVideoProviderChange = (providerId: string) => {
    if (!onUpdateSettings) return;
    onUpdateSettings(withTaskProviderOverride(settings, 'video', providerId));
  };

  const getRasterImageDataUrl = (imageUrl?: string): string | undefined => {
    if (!imageUrl) return undefined;
    return /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(imageUrl) ? imageUrl : undefined;
  };

  const getTargetDurationForScene = (durationSec?: number): string => {
    if (videoDurationMode !== 'scene') return videoDurationMode;
    const clamped = Math.min(15, Math.max(3, Math.round(durationSec || 6)));
    return `${clamped}s`;
  };

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text);
    onNotify('info', `${label} disalin ke clipboard`);
  };

  const handleGenerateThumbnailImg = async (idx: number) => {
    const thumb = pkg.thumbnails[idx];
    if (!thumb) return;
    setBusyKey(`thumb-${idx}`);
    try {
      const res = await geminiService.generateImageAsset(
        thumb.imagePrompt,
        '16:9',
        settings,
        'thumbnail'
      );
      const next = pkg.thumbnails.map((t, i) => (i === idx ? { ...t, imageUrl: res.imageUrl } : t));
      onUpdatePackage({ ...pkg, thumbnails: next, updatedAt: new Date().toISOString() });
      onNotify('success', `Gambar Thumbnail ${thumb.variant} selesai`);
    } catch (err: any) {
      onNotify('error', 'Gagal membuat gambar thumbnail', err?.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleGenerateSceneImg = async (idx: number) => {
    const scene = pkg.scenes[idx];
    if (!scene) return;
    setBusyKey(`scene-img-${idx}`);
    try {
      const res = await geminiService.generateImageAsset(
        scene.imagePrompt,
        scene.aspectRatio,
        settings,
        'scene'
      );
      const next = pkg.scenes.map((s, i) => (i === idx ? { ...s, imageUrl: res.imageUrl } : s));
      onUpdatePackage({ ...pkg, scenes: next, updatedAt: new Date().toISOString() });
      onNotify('success', `Gambar Scene ${scene.index} selesai`);
    } catch (err: any) {
      onNotify('error', 'Gagal membuat gambar adegan', err?.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleRegenerateScene = async (idx: number) => {
    const scene = pkg.scenes[idx];
    if (!scene) return;
    setBusyKey(`scene-regen-${idx}`);
    try {
      const updatedScene = await geminiService.regenerateSingleScene(
        channel,
        pkg.selectedTitle,
        scene,
        settings
      );
      const nextScenes = pkg.scenes.map((s, i) => (i === idx ? updatedScene : s));
      onUpdatePackage({
        ...pkg,
        scenes: nextScenes,
        subtitles: {
          ...pkg.subtitles,
          srt: generateSRTFromScenes(nextScenes),
          vtt: generateVTTFromScenes(nextScenes),
        },
        updatedAt: new Date().toISOString(),
      });
      onNotify('success', `Scene ${scene.index} diperbarui`);
    } catch (err: any) {
      onNotify('error', 'Gagal me-regenerate scene', err?.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleGenerateSceneVideo = async (idx: number) => {
    const scene = pkg.scenes[idx];
    if (!scene) return;
    const prompt = scene.videoPrompt?.trim();
    if (!prompt) {
      onNotify('error', 'Prompt video kosong', `Isi prompt video untuk Scene ${scene.index} terlebih dahulu.`);
      return;
    }

    setBusyKey(`scene-vid-${idx}`);
    try {
      const sourceImageDataUrl = useSceneImageAsFrame
        ? getRasterImageDataUrl(scene.imageUrl)
        : undefined;
      const res = await geminiService.generateVideoClip({
        prompt,
        aspectRatio: scene.aspectRatio,
        duration: getTargetDurationForScene(scene.durationSec),
        resolution: videoResolution,
        sourceImageDataUrl,
        settings,
      });
      const next = pkg.scenes.map((s, i) => (i === idx ? { ...s, videoUrl: res.videoUrl } : s));
      onUpdatePackage({ ...pkg, scenes: next, updatedAt: new Date().toISOString() });
      onNotify('success', `Video Scene ${scene.index} selesai`, `Dihasilkan dengan ${res.modelUsed}`);
    } catch (err: any) {
      onNotify('error', `Gagal membuat video Scene ${scene.index}`, err?.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleBatchGenerateVideos = async () => {
    const pendingIndices = pkg.scenes
      .map((s, idx) => (!s.videoUrl && s.videoPrompt?.trim() ? idx : -1))
      .filter((idx) => idx >= 0);

    if (pendingIndices.length === 0) {
      onNotify(
        'info',
        'Semua scene sudah memiliki video',
        'Gunakan tombol "Regenerate Video" di kartu scene jika ingin membuat ulang adegan tertentu.'
      );
      return;
    }

    batchCancelRef.current = false;
    setBatchVideoProgress({ current: 0, total: pendingIndices.length });

    let workingScenes = [...pkg.scenes];
    let completedCount = 0;

    try {
      for (let step = 0; step < pendingIndices.length; step++) {
        if (batchCancelRef.current) {
          onNotify(
            'info',
            'Generasi batch dihentikan',
            `${completedCount} dari ${pendingIndices.length} scene berhasil disimpan.`
          );
          break;
        }
        const sceneIdx = pendingIndices[step];
        const scene = workingScenes[sceneIdx];
        if (!scene) continue;

        setBatchVideoProgress({ current: step + 1, total: pendingIndices.length });
        setBusyKey(`scene-vid-${sceneIdx}`);

        const sourceImageDataUrl = useSceneImageAsFrame
          ? getRasterImageDataUrl(scene.imageUrl)
          : undefined;
        const res = await geminiService.generateVideoClip({
          prompt: scene.videoPrompt.trim(),
          aspectRatio: scene.aspectRatio,
          duration: getTargetDurationForScene(scene.durationSec),
          resolution: videoResolution,
          sourceImageDataUrl,
          settings,
        });

        workingScenes = workingScenes.map((s, i) =>
          i === sceneIdx ? { ...s, videoUrl: res.videoUrl } : s
        );
        completedCount += 1;
        onUpdatePackage({
          ...pkg,
          scenes: workingScenes,
          updatedAt: new Date().toISOString(),
        });

        // Extra gentle cooldown between heavy video renders
        if (step < pendingIndices.length - 1 && !batchCancelRef.current) {
          await new Promise((r) => setTimeout(r, 1200));
        }
      }

      if (!batchCancelRef.current && completedCount > 0) {
        onNotify(
          'success',
          'Batch Video Storyboard Selesai',
          `${completedCount} klip video scene berhasil dibuat dan disimpan ke paket.`
        );
      }
    } catch (err: any) {
      onNotify(
        'error',
        `Batch terhenti pada klip ke-${completedCount + 1}`,
        `${err?.message || 'Terjadi kesalahan saat membuat video.'} (${completedCount} klip sebelumnya sudah tersimpan; klik lagi untuk melanjutkan sisanya.)`
      );
    } finally {
      setBusyKey(null);
      setBatchVideoProgress(null);
      batchCancelRef.current = false;
    }
  };

  const handleTtsEngineChange = (nextEngine: TtsEngineId) => {
    setTtsEngine(nextEngine);
    if (onUpdateSettings) {
      onUpdateSettings({
        ...settings,
        ttsEngine: nextEngine,
      });
    }
  };

  const handlePythonLangChange = (nextLang: PythonTtsLang) => {
    setPythonTtsLang(nextLang);
    if (onUpdateSettings) {
      onUpdateSettings({
        ...settings,
        pythonTtsLang: nextLang,
      });
    }
  };

  const effectiveTtsSettings: AppSettings = {
    ...settings,
    ttsEngine,
    pythonTtsLang,
  };

  const handleFillNarrationFromScript = (segValue: string = selectedScriptSeg) => {
    const segIdx = segValue === 'all' ? undefined : Number(segValue);
    const built = buildNarrationFromScript(pkg.script.segments, {
      segmentIndex: Number.isFinite(segIdx) ? segIdx : undefined,
      cleanStageDirections: true,
    });
    if (!built) {
      onNotify(
        'info',
        'Naskah Belum Tersedia',
        'Buat atau isi segmen naskah terlebih dahulu di tab Naskah.'
      );
      return;
    }
    setNarrationText(built);
    const wc = countWords(built);
    onNotify(
      'success',
      'Narasi Diisi dari Naskah',
      `${wc} kata (~${estimateSpeakingDurationSec(wc)} dtk) siap disintesis.`
    );
  };

  const handleFillNarrationFromScenes = () => {
    const built = buildNarrationFromScenes(pkg.scenes);
    if (!built) {
      onNotify('info', 'Narasi Storyboard Kosong');
      return;
    }
    setNarrationText(built);
    onNotify('info', 'Narasi Diisi dari Storyboard', `${pkg.scenes.length} adegan dimuat.`);
  };

  const handleSyncScriptToScenes = () => {
    if (pkg.script.segments.length === 0 || pkg.scenes.length === 0) {
      onNotify(
        'info',
        'Naskah atau Scene Kosong',
        'Pastikan paket sudah memiliki Naskah dan Scene Storyboard.'
      );
      return;
    }
    const nextScenes = alignScriptSegmentsToScenes(pkg.script.segments, pkg.scenes);
    onUpdatePackage({
      ...pkg,
      scenes: nextScenes,
      subtitles: {
        ...pkg.subtitles,
        srt: generateSRTFromScenes(nextScenes),
        vtt: generateVTTFromScenes(nextScenes),
      },
      updatedAt: new Date().toISOString(),
    });
    onNotify(
      'success',
      'Narasi Scene & Subtitle Disinkronkan dari Naskah',
      `${nextScenes.length} scene kini mengikuti isi Naskah terbaru.`
    );
  };

  const handleGenerateSceneTts = async (idx: number) => {
    const scene = pkg.scenes[idx];
    if (!scene) return;
    setBusyKey(`tts-scene-${idx}`);
    try {
      const audioUrl = await geminiService.generateSceneAudio(
        scene.narration,
        voiceName,
        channel.voicePreset.speakingStyle,
        voiceSpeed,
        effectiveTtsSettings,
        {
          engineOverride: ttsEngine,
          channelLanguage: channel.language,
        }
      );
      const next = pkg.scenes.map((s, i) => (i === idx ? { ...s, audioUrl } : s));
      onUpdatePackage({ ...pkg, scenes: next, updatedAt: new Date().toISOString() });
      const resolved = resolveTtsEngineConfig(effectiveTtsSettings, channel.language, ttsEngine);
      onNotify('success', `Audio Scene ${scene.index} siap diputar`, `Mesin: ${resolved.label}`);
    } catch (err: any) {
      onNotify('error', 'Gagal membuat audio TTS', err?.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleBatchGenerateSceneTts = async () => {
    const pendingIndices = pkg.scenes
      .map((s, idx) => (!s.audioUrl && Boolean(s.narration?.trim()) ? idx : -1))
      .filter((idx) => idx >= 0);

    const targetIndices =
      pendingIndices.length > 0
        ? pendingIndices
        : pkg.scenes
            .map((s, idx) => (Boolean(s.narration?.trim()) ? idx : -1))
            .filter((idx) => idx >= 0);

    if (targetIndices.length === 0) {
      onNotify('info', 'Narasi scene kosong');
      return;
    }

    batchAudioCancelRef.current = false;
    setBatchAudioProgress({ current: 0, total: targetIndices.length });
    let workingScenes = [...pkg.scenes];
    let completed = 0;

    try {
      for (let step = 0; step < targetIndices.length; step++) {
        if (batchAudioCancelRef.current) {
          onNotify(
            'info',
            'Batch Audio Dihentikan',
            `${completed} dari ${targetIndices.length} scene selesai.`
          );
          break;
        }
        const idx = targetIndices[step];
        const sc = workingScenes[idx];
        if (!sc) continue;

        setBatchAudioProgress({ current: step + 1, total: targetIndices.length });
        setBusyKey(`tts-scene-${idx}`);
        const audioUrl = await geminiService.generateSceneAudio(
          sc.narration,
          voiceName,
          channel.voicePreset.speakingStyle,
          voiceSpeed,
          effectiveTtsSettings,
          {
            engineOverride: ttsEngine,
            channelLanguage: channel.language,
          }
        );
        workingScenes = workingScenes.map((item, i) =>
          i === idx ? { ...item, audioUrl } : item
        );
        completed += 1;
        onUpdatePackage({
          ...pkg,
          scenes: workingScenes,
          updatedAt: new Date().toISOString(),
        });
      }

      if (!batchAudioCancelRef.current && completed > 0) {
        const resolved = resolveTtsEngineConfig(effectiveTtsSettings, channel.language, ttsEngine);
        onNotify(
          'success',
          'Semua Audio Scene Selesai',
          `${completed} audio adegan dibuat dengan ${resolved.label}.`
        );
      }
    } catch (err: any) {
      onNotify(
        'error',
        `Batch audio berhenti pada scene ke-${completed + 1}`,
        err?.message || 'Gagal menghasilkan audio scene.'
      );
    } finally {
      setBusyKey(null);
      setBatchAudioProgress(null);
      batchAudioCancelRef.current = false;
    }
  };

  const handleGenerateFullTts = async () => {
    const textToSpeak =
      narrationText.trim() ||
      buildNarrationFromScript(pkg.script.segments) ||
      buildNarrationFromScenes(pkg.scenes);
    if (!textToSpeak) {
      onNotify(
        'error',
        'Teks Narasi Kosong',
        'Klik "Isi dari Naskah" atau tulis narasi terlebih dahulu.'
      );
      return;
    }
    setBusyKey('tts-full');
    try {
      const audioUrl = await geminiService.generateSceneAudio(
        textToSpeak,
        voiceName,
        channel.voicePreset.speakingStyle,
        voiceSpeed,
        effectiveTtsSettings,
        {
          engineOverride: ttsEngine,
          channelLanguage: channel.language,
        }
      );
      onUpdatePackage({
        ...pkg,
        audio: {
          ...pkg.audio,
          fullAudioUrl: audioUrl,
          voiceName,
          speed: voiceSpeed,
          generatedAt: new Date().toISOString(),
        },
        updatedAt: new Date().toISOString(),
      });
      const resolved = resolveTtsEngineConfig(effectiveTtsSettings, channel.language, ttsEngine);
      onNotify(
        'success',
        'Audio Narasi Penuh Selesai',
        `Dihasilkan oleh ${resolved.label}. File WAV siap diputar atau diunduh.`
      );
    } catch (err: any) {
      onNotify('error', 'Gagal membuat narasi penuh', err?.message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleTranslateSubtitles = async () => {
    if (pkg.scenes.length === 0) return;
    setBusyKey('translate-sub');
    try {
      const lines = pkg.scenes.map((s) => s.narration);
      const translatedLines = await geminiService.translateSubtitleLines(
        lines,
        translateLang,
        settings
      );
      const translatedSrt = generateSRTFromScenes(pkg.scenes, translatedLines);
      const translatedVtt = generateVTTFromScenes(pkg.scenes, translatedLines);
      onUpdatePackage({
        ...pkg,
        subtitles: {
          ...pkg.subtitles,
          translatedLanguage: translateLang,
          translatedSrt,
          translatedVtt,
        },
        updatedAt: new Date().toISOString(),
      });
      onNotify('success', `Subtitle diterjemahkan ke ${translateLang}`);
    } catch (err: any) {
      onNotify('error', 'Gagal menerjemahkan subtitle', err?.message);
    } finally {
      setBusyKey(null);
    }
  };

  if (tab === 'thumbnail') {
    return (
      <div className="grid gap-4 lg:grid-cols-3">
        {pkg.thumbnails.map((thumb, idx) => (
          <div
            key={thumb.variant}
            className="flex flex-col justify-between space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  Varian {thumb.variant}
                </span>
                <span className="font-mono text-xs text-rose-600 dark:text-rose-400">
                  "{thumb.overlayText}"
                </span>
              </div>

              {thumb.imageUrl ? (
                <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
                  <img
                    src={thumb.imageUrl}
                    alt={`Thumbnail ${thumb.variant}`}
                    referrerPolicy="no-referrer"
                    className="aspect-video w-full object-cover"
                  />
                </div>
              ) : (
                <div className="flex aspect-video items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-950/50 dark:text-slate-400">
                  Belum ada gambar
                </div>
              )}

              <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                <p>
                  <strong className="text-slate-800 dark:text-slate-200">Komposisi:</strong>{' '}
                  {thumb.composition}
                </p>
                <p>
                  <strong className="text-slate-800 dark:text-slate-200">Fokus:</strong>{' '}
                  {thumb.subjectExpression}
                </p>
                <p>
                  <strong className="text-slate-800 dark:text-slate-200">Warna:</strong>{' '}
                  {thumb.colors}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => handleGenerateThumbnailImg(idx)}
                disabled={busyKey === `thumb-${idx}`}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
              >
                {busyKey === `thumb-${idx}` ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ImageIcon className="h-3.5 w-3.5" />
                )}
                <span>Generate Gambar</span>
              </button>
              <button
                type="button"
                onClick={() => copyText(thumb.imagePrompt, `Prompt Thumbnail ${thumb.variant}`)}
                className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                title="Salin prompt gambar"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
              {thumb.imageUrl && (
                <a
                  href={thumb.imageUrl}
                  download={`thumbnail-${thumb.variant}.png`}
                  className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  title="Unduh PNG"
                >
                  <Download className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (tab === 'storyboard') {
    const activeVideoProvider = resolveVideoProviderSelection(settings);
    const missingVideoCount = pkg.scenes.filter(
      (s) => !s.videoUrl && Boolean(s.videoPrompt?.trim())
    ).length;

    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 space-y-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Storyboard, Prompt Adegan & Generator Video ({pkg.scenes.length} Scene)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Edit prompt video tiap adegan lalu generate klip langsung menggunakan {activeVideoProvider.label}.
              </p>
            </div>
            {onUpdateSettings && (
              <div className="flex flex-wrap items-center gap-3">
                <AiProviderSelector
                  settings={settings}
                  taskKey="storyboard"
                  label="Provider Naskah Scene:"
                  compact
                  disabled={batchVideoProgress !== null}
                  onChange={handleTaskProviderChange}
                />
                <AiProviderSelector
                  settings={settings}
                  taskKey="video"
                  mode="video"
                  label="Provider Video AI:"
                  compact
                  disabled={batchVideoProgress !== null}
                  onChange={handleVideoProviderChange}
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                <span className="font-medium">Durasi:</span>
                <select
                  aria-label="Durasi Video Scene"
                  value={videoDurationMode}
                  disabled={batchVideoProgress !== null}
                  onChange={(e) =>
                    setVideoDurationMode(
                      e.target.value as 'scene' | '4s' | '6s' | '8s' | '10s'
                    )
                  }
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="scene">Ikuti Durasi Scene (3-15 dtk)</option>
                  <option value="4s">4 detik</option>
                  <option value="6s">6 detik</option>
                  <option value="8s">8 detik</option>
                  <option value="10s">10 detik</option>
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                <span className="font-medium">Resolusi:</span>
                <select
                  aria-label="Resolusi Video Scene"
                  value={videoResolution}
                  disabled={batchVideoProgress !== null}
                  onChange={(e) =>
                    setVideoResolution(e.target.value as '360p' | '720p' | '1080p' | '4k')
                  }
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="360p">360p</option>
                  <option value="720p">720p HD</option>
                  <option value="1080p">1080p Full HD</option>
                  <option value="4k">4K Ultra HD (PRO)</option>
                </select>
              </label>

              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={useSceneImageAsFrame}
                  disabled={batchVideoProgress !== null}
                  onChange={(e) => setUseSceneImageAsFrame(e.target.checked)}
                  className="rounded accent-rose-600"
                />
                <span>Animasikan gambar scene jika tersedia</span>
              </label>
            </div>

            <div className="flex items-center gap-2">
              {batchVideoProgress ? (
                <>
                  <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                    Membuat {batchVideoProgress.current}/{batchVideoProgress.total}...
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      batchCancelRef.current = true;
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200 whitespace-nowrap"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    <span>Hentikan Batch</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handleBatchGenerateVideos}
                  disabled={busyKey !== null || pkg.scenes.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
                >
                  <Film className="h-3.5 w-3.5" />
                  <span>
                    {missingVideoCount > 0
                      ? `Generate Semua Video (${missingVideoCount} scene)`
                      : 'Semua Scene Sudah Punya Video'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>

        {pkg.scenes.map((scene, idx) => (
          <div
            key={scene.index}
            className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-mono font-bold text-slate-900 dark:text-white">
                  Scene {scene.index}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {scene.durationSec} detik ({scene.aspectRatio})
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-slate-500 dark:text-slate-400">{scene.camera}</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleGenerateSceneVideo(idx)}
                  disabled={busyKey !== null || batchVideoProgress !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
                >
                  {busyKey === `scene-vid-${idx}` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Film className="h-3.5 w-3.5" />
                  )}
                  <span>{scene.videoUrl ? 'Regenerate Video' : 'Generate Video'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleGenerateSceneImg(idx)}
                  disabled={busyKey !== null || batchVideoProgress !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                >
                  {busyKey === `scene-img-${idx}` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ImageIcon className="h-3.5 w-3.5" />
                  )}
                  <span>Generate Gambar</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleRegenerateScene(idx)}
                  disabled={busyKey !== null || batchVideoProgress !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  {busyKey === `scene-regen-${idx}` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>Regenerate Scene</span>
                </button>
              </div>
            </div>

            <div className="mt-4 grid gap-4 lg:grid-cols-12">
              <div className="space-y-3 lg:col-span-7">
                <div>
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Potongan Narasi
                  </p>
                  <p className="mt-1 text-sm font-medium text-slate-900 dark:text-white">
                    "{scene.narration}"
                  </p>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  <strong>Visual:</strong> {scene.description} · <strong>Cahaya:</strong>{' '}
                  {scene.lighting} · <strong>Mood:</strong> {scene.mood}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  <strong>B-Roll:</strong> {scene.broll} · <strong>Transisi:</strong>{' '}
                  {scene.transition} · <strong>SFX:</strong> {scene.sfx}
                </p>

                <div className="space-y-2.5 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                        Prompt Gambar (Termasuk Style Bible)
                      </p>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                        {scene.imagePrompt}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(scene.imagePrompt, 'Prompt gambar')}
                      className="rounded p-1.5 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700 shrink-0"
                      title="Salin prompt gambar"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="space-y-1.5 border-t border-slate-200 pt-2.5 dark:border-slate-700">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={`scene-vid-prompt-${scene.index}`}
                        className="text-[11px] font-bold text-slate-700 dark:text-slate-200"
                      >
                        Prompt Video AI (Dapat Diedit Sebelum Generate)
                      </label>
                      <button
                        type="button"
                        onClick={() => copyText(scene.videoPrompt, 'Prompt video')}
                        className="rounded p-1 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700 shrink-0"
                        title="Salin prompt video"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <textarea
                      id={`scene-vid-prompt-${scene.index}`}
                      rows={3}
                      value={scene.videoPrompt}
                      onChange={(e) => {
                        const nextScenes = pkg.scenes.map((s, i) =>
                          i === idx ? { ...s, videoPrompt: e.target.value } : s
                        );
                        onUpdatePackage({
                          ...pkg,
                          scenes: nextScenes,
                          updatedAt: new Date().toISOString(),
                        });
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs leading-relaxed text-slate-800 focus:border-rose-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    />
                    {scene.negativePrompt && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        <strong>Negative Prompt:</strong> {scene.negativePrompt}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-3 lg:col-span-5">
                {scene.imageUrl ? (
                  <img
                    src={scene.imageUrl}
                    alt={`Scene ${scene.index}`}
                    referrerPolicy="no-referrer"
                    className="w-full rounded-lg border border-slate-200 object-cover aspect-video dark:border-slate-700"
                  />
                ) : (
                  <div className="flex aspect-video items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-950/40 dark:text-slate-400">
                    Klik "Generate Gambar" untuk pratinjau visual diam
                  </div>
                )}

                {scene.videoUrl ? (
                  <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-800/50">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        Klip Video AI (Scene {scene.index})
                      </span>
                      <a
                        href={scene.videoUrl}
                        download={`scene-${scene.index}.mp4`}
                        className="inline-flex items-center gap-1 font-semibold text-rose-600 hover:underline dark:text-rose-400"
                      >
                        <Download className="h-3 w-3" />
                        <span>Unduh MP4</span>
                      </a>
                    </div>
                    <video
                      controls
                      src={scene.videoUrl}
                      className="w-full rounded-md aspect-video bg-black"
                    />
                  </div>
                ) : (
                  <div className="flex aspect-video flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-950/40 dark:text-slate-400">
                    <Film className="h-5 w-5 text-slate-400" />
                    <span>
                      {busyKey === `scene-vid-${idx}`
                        ? `Sedang membuat video Scene ${scene.index}...`
                        : 'Klik "Generate Video" untuk membuat klip AI dari prompt di samping.'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (tab === 'audio') {
    const resolvedTts = resolveTtsEngineConfig(effectiveTtsSettings, channel.language, ttsEngine);
    const draftWords = countWords(narrationText);
    const draftSec = estimateSpeakingDurationSec(draftWords);

    return (
      <div className="space-y-5">
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Generator Voice-Over TTS & Musik Latar
                </h3>
                <span className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  {resolvedTts.label}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pilih mesin Gemini TTS, Mesin Python TTS (Python 3 + FFmpeg), atau server TTS eksternal lalu isi narasi langsung dari Naskah yang dibuat.
                {settings.enableAutoFallback !== false &&
                  ' Auto-Fallback aktif: otomatis beralih ke Mesin Python TTS jika mesin lain gagal.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleGenerateFullTts}
              disabled={busyKey === 'tts-full' || batchAudioProgress !== null}
              className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
            >
              {busyKey === 'tts-full' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
              <span>Generate Audio Narasi Penuh</span>
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Mesin TTS
              </label>
              <select
                aria-label="Mesin TTS Audio"
                value={ttsEngine}
                onChange={(e) => handleTtsEngineChange(e.target.value as TtsEngineId)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="gemini">Gemini AI TTS</option>
                <option value="python">Mesin Python TTS (Python 3 + FFmpeg)</option>
                <option value="external">Server TTS Eksternal (Kokoro / Piper / OpenAI)</option>
              </select>
            </div>

            {ttsEngine === 'python' && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Bahasa Python TTS
                </label>
                <select
                  aria-label="Bahasa Python TTS"
                  value={pythonTtsLang}
                  onChange={(e) => handlePythonLangChange(e.target.value as PythonTtsLang)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="auto">Otomatis ({resolvedTts.lang})</option>
                  <option value="id">Indonesia (id)</option>
                  <option value="en">Inggris (en)</option>
                  <option value="ms">Melayu (ms)</option>
                  <option value="ar">Arab (ar)</option>
                  <option value="ja">Jepang (ja)</option>
                  <option value="ko">Korea (ko)</option>
                </select>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Pilihan Suara
              </label>
              <select
                value={voiceName}
                onChange={(e) => setVoiceName(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                {['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'].map((v) => (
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
                value={voiceSpeed}
                onChange={(e) => setVoiceSpeed(e.target.value as 'lambat' | 'normal' | 'cepat')}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="lambat">Lambat</option>
                <option value="normal">Normal</option>
                <option value="cepat">Cepat</option>
              </select>
            </div>
          </div>

          {/* Narration Auto-Fill from Created Script */}
          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40">
            <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <FileText className="h-4 w-4 text-rose-600" />
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  Teks Narasi (Otomatis dari Naskah yang Dibuat)
                </span>
                <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  {draftWords} kata · ~{draftSec} dtk
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {pkg.script.segments.length > 0 && (
                  <select
                    aria-label="Pilih Bagian Naskah"
                    value={selectedScriptSeg}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedScriptSeg(val);
                      handleFillNarrationFromScript(val);
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <option value="all">Semua Segmen Naskah ({pkg.script.segments.length})</option>
                    {pkg.script.segments.map((seg, i) => (
                      <option key={seg.id || i} value={String(i)}>
                        {i + 1}. {seg.title}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  onClick={() => handleFillNarrationFromScript()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5 text-rose-600" />
                  <span>Isi dari Naskah</span>
                </button>

                <button
                  type="button"
                  onClick={handleFillNarrationFromScenes}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Isi dari Storyboard</span>
                </button>

                {pkg.scenes.length > 0 && pkg.script.segments.length > 0 && (
                  <button
                    type="button"
                    onClick={handleSyncScriptToScenes}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                  >
                    <span>Sinkronkan Naskah → Scene</span>
                  </button>
                )}
              </div>
            </div>

            <textarea
              aria-label="Teks Narasi Voice-Over"
              rows={4}
              value={narrationText}
              onChange={(e) => setNarrationText(e.target.value)}
              placeholder="Teks narasi otomatis terisi dari segmen Naskah Anda. Anda juga dapat mengeditnya sebelum generate audio..."
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs leading-relaxed text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          {pkg.audio?.fullAudioUrl && (
            <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-700 dark:bg-slate-800/60">
              <audio controls src={pkg.audio.fullAudioUrl} className="w-full sm:max-w-md" />
              <a
                href={pkg.audio.fullAudioUrl}
                download="narasi-penuh.wav"
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Unduh WAV Penuh</span>
              </a>
            </div>
          )}

          {pkg.audio?.bgmAudioUrl && (
            <div className="flex flex-col gap-3 rounded-lg border border-amber-200 bg-amber-50/50 p-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-amber-800/60 dark:bg-amber-950/20">
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  Musik Latar AI: {pkg.audio.bgmTitle || 'Soundtrack Paket'}
                </p>
                <audio controls src={pkg.audio.bgmAudioUrl} className="mt-2 w-full sm:w-96" />
              </div>
              <a
                href={pkg.audio.bgmAudioUrl}
                download="bgm-lyria.mp3"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Unduh Musik</span>
              </a>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">
              Audio Per Scene ({pkg.scenes.length} Scene)
            </h4>
            <div className="flex flex-wrap items-center gap-2">
              {batchAudioProgress ? (
                <>
                  <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                    Membuat {batchAudioProgress.current}/{batchAudioProgress.total}...
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      batchAudioCancelRef.current = true;
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200 whitespace-nowrap"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    <span>Hentikan Batch</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handleBatchGenerateSceneTts}
                  disabled={busyKey !== null || pkg.scenes.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>Generate Semua Audio Scene</span>
                </button>
              )}
            </div>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {pkg.scenes.map((s, idx) => (
              <div
                key={s.index}
                className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Scene {s.index} ({s.durationSec} dtk)
                  </p>
                  <p className="text-xs text-slate-800 dark:text-slate-200">{s.narration}</p>
                  {s.audioUrl && <audio controls src={s.audioUrl} className="mt-2 h-8 w-full max-w-sm" />}
                </div>
                <button
                  type="button"
                  onClick={() => handleGenerateSceneTts(idx)}
                  disabled={busyKey !== null || batchAudioProgress !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  {busyKey === `tts-scene-${idx}` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                  <span>Generate Audio</span>
                </button>
              </div>
            ))}
          </div>
        </div>

        {pkg.musicSuggestions && pkg.musicSuggestions.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
            <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Music className="h-4 w-4 text-rose-600" />
              <span>Rekomendasi Musik Bebas Royalti</span>
            </h4>
            <div className="grid gap-3 sm:grid-cols-3">
              {pkg.musicSuggestions.map((m, i) => (
                <div
                  key={i}
                  className="rounded-lg border border-slate-200 p-3 dark:border-slate-800"
                >
                  <p className="text-xs font-bold text-slate-900 dark:text-white">{m.title}</p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {m.mood} · {m.bpm}
                  </p>
                  <a
                    href={m.searchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-sky-600 hover:underline dark:text-sky-400"
                  >
                    <span>Cari Referensi Audio</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Subtitle Otomatis (.SRT & .VTT)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Timing sinkron otomatis mengikuti durasi setiap scene di storyboard.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onUpdateSettings && (
            <AiProviderSelector
              settings={settings}
              taskKey="storyboard"
              compact
              onChange={handleTaskProviderChange}
            />
          )}
          <select
            value={translateLang}
            onChange={(e) => setTranslateLang(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          >
            <option value="Inggris">Inggris</option>
            <option value="Jepang">Jepang</option>
            <option value="Korea">Korea</option>
            <option value="Arab">Arab</option>
            <option value="Spanyol">Spanyol</option>
          </select>
          <button
            type="button"
            onClick={handleTranslateSubtitles}
            disabled={busyKey === 'translate-sub'}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
          >
            {busyKey === 'translate-sub' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Languages className="h-3.5 w-3.5" />
            )}
            <span>Terjemahkan</span>
          </button>
          <button
            type="button"
            onClick={() =>
              triggerBlobDownload(new Blob([pkg.subtitles.srt], { type: 'text/plain' }), 'subtitle.srt')
            }
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            <span>.SRT</span>
          </button>
          <button
            type="button"
            onClick={() =>
              triggerBlobDownload(new Blob([pkg.subtitles.vtt], { type: 'text/vtt' }), 'subtitle.vtt')
            }
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            <span>.VTT</span>
          </button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <p className="mb-1.5 text-xs font-bold text-slate-700 dark:text-slate-300">
            Preview SRT ({channel.language})
          </p>
          <pre className="max-h-80 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
            {pkg.subtitles.srt || 'Belum ada subtitle.'}
          </pre>
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
              Terjemahan ({pkg.subtitles.translatedLanguage || 'Belum diterjemahkan'})
            </p>
            {pkg.subtitles.translatedSrt && (
              <button
                type="button"
                onClick={() =>
                  triggerBlobDownload(
                    new Blob([pkg.subtitles.translatedSrt || ''], { type: 'text/plain' }),
                    `subtitle-${pkg.subtitles.translatedLanguage || 'terjemahan'}.srt`
                  )
                }
                className="text-xs font-semibold text-rose-600 hover:underline dark:text-rose-400"
              >
                Unduh .SRT Terjemahan
              </button>
            )}
          </div>
          <pre className="max-h-80 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
            {pkg.subtitles.translatedSrt || 'Klik "Terjemahkan" untuk menghasilkan versi multi-bahasa.'}
          </pre>
        </div>
      </div>
    </div>
  );
}
