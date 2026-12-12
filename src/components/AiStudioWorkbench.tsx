import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Copy,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Mic,
  Music,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  ChannelProfile,
  GeneratedAsset,
  VideoPackage,
} from '../types';
import { geminiService } from '../services/geminiService';
import { workspaceSyncService } from '../services/workspaceSyncService';
import { useAuth } from '../contexts/AuthContext';
import {
  resolveVideoProviderSelection,
  withTaskProviderOverride,
} from '../utils/aiProviderResolution';
import { getPlanTierProfile } from '../utils/accountPlanTier';
import { countWords } from '../utils/subtitleUtils';
import { AiProviderSelector } from './AiProviderSelector';

interface AiStudioWorkbenchProps {
  channel?: ChannelProfile;
  activePackage?: VideoPackage;
  settings: AppSettings;
  onUpdateSettings?: (next: AppSettings) => void;
  onUpdatePackage?: (next: VideoPackage) => void;
  onCreateCustomVideoFromText?: (topic: string) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60)
    .toString()
    .padStart(2, '0');
  const s = (sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

export function AiStudioWorkbench({
  channel,
  activePackage,
  settings,
  onUpdateSettings,
  onUpdatePackage,
  onCreateCustomVideoFromText,
  onNotify,
}: AiStudioWorkbenchProps) {
  const { user } = useAuth();
  const [studioTab, setStudioTab] = useState<'video' | 'image' | 'music' | 'transcribe'>('video');
  const [studioError, setStudioError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [assets, setAssets] = useState<GeneratedAsset[]>([]);

  const planProfile = getPlanTierProfile(settings.googleAccountPlan);

  // Video AI & Image-to-Video state (gemini-omni-1.2-flash)
  const [videoMode, setVideoMode] = useState<'text' | 'animate'>('text');
  const [videoPrompt, setVideoPrompt] = useState(
    activePackage?.scenes[0]?.videoPrompt ||
      'Cinematic smooth camera push forward into luminous coral cavern underwater, atmospheric lighting'
  );
  const [videoRatio, setVideoRatio] = useState<'16:9' | '9:16'>(
    channel?.format === 'shorts' ? '9:16' : '16:9'
  );
  const [videoDuration, setVideoDuration] = useState(planProfile.recommendedVideoDuration);
  const [videoRes, setVideoRes] = useState<'360p' | '720p' | '1080p' | '4k'>(
    planProfile.recommendedVideoResolution
  );
  const [videoSourceImage, setVideoSourceImage] = useState<string>('');
  const [targetSceneIdx, setTargetSceneIdx] = useState(0);

  // Image Studio state (Nano Banana 3 / 2.1 / Flash Lite)
  const [imgPrompt, setImgPrompt] = useState(
    activePackage?.thumbnails[0]?.imagePrompt ||
      'Modern editorial vector illustration for science YouTube thumbnail, dramatic deep ocean tones'
  );
  const [imgRatio, setImgRatio] = useState<'16:9' | '9:16' | '1:1' | '4:3' | '3:4'>('16:9');
  const [imgSize, setImgSize] = useState<'1K' | '2K' | '4K'>(planProfile.recommendedImageSize);
  const [imgModel, setImgModel] = useState<
    'gemini-nano-banana-3' | 'gemini-nano-banana-2.1' | 'gemini-3.1-flash-lite-image'
  >(
    settings.imageModel === 'gemini-nano-banana-3' ||
      settings.imageModel === 'gemini-3.1-flash-lite-image' ||
      settings.imageModel === 'gemini-nano-banana-2.1'
      ? settings.imageModel
      : 'gemini-nano-banana-2.1'
  );
  const [imgSource, setImgSource] = useState('');
  const [imgUseSearch, setImgUseSearch] = useState(false);

  // Music AI state (lyria-3-clip-preview / lyria-3-pro-preview)
  const [musicPrompt, setMusicPrompt] = useState(
    activePackage?.musicSuggestions?.[0]
      ? `${activePackage.musicSuggestions[0].mood} documentary soundtrack at ${activePackage.musicSuggestions[0].bpm}, clean instrumental`
      : 'Cinematic ambient documentary soundtrack with deep warm analog synth pads, no vocals, 82 BPM'
  );
  const [musicModel, setMusicModel] = useState<'lyria-3-clip-preview' | 'lyria-3-pro-preview'>(
    settings.musicModel || planProfile.recommendedMusicModel
  );
  const [musicRefImage, setMusicRefImage] = useState('');

  // Audio Transcription state (gemini-3.5-transcribe)
  const [transcribeAudioUrl, setTranscribeAudioUrl] = useState('');
  const [transcribeLang, setTranscribeLang] = useState<'auto' | 'id' | 'en'>('auto');
  const [transcribeHint, setTranscribeHint] = useState('');
  const [transcriptText, setTranscriptText] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    const loadAssets = async () => {
      if (!user) return;
      try {
        const list = await workspaceSyncService.fetchAssets();
        if (active) setAssets(list);
      } catch {
        // silent fallback to session assets
      }
    };
    loadAssets();
    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    const profile = getPlanTierProfile(settings.googleAccountPlan);
    setVideoDuration(profile.recommendedVideoDuration);
    setVideoRes(profile.recommendedVideoResolution);
    setImgSize(profile.recommendedImageSize);
    if (
      settings.imageModel === 'gemini-nano-banana-3' ||
      settings.imageModel === 'gemini-nano-banana-2.1' ||
      settings.imageModel === 'gemini-3.1-flash-lite-image'
    ) {
      setImgModel(settings.imageModel);
    }
    if (settings.musicModel) {
      setMusicModel(settings.musicModel);
    }
  }, [settings.googleAccountPlan, settings.imageModel, settings.musicModel]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const persistAsset = async (asset: GeneratedAsset) => {
    setAssets((prev) => [asset, ...prev]);
    if (user) {
      try {
        await workspaceSyncService.saveAsset('', asset);
        if (asset.dataUrl && asset.dataUrl.length > 800_000) {
          onNotify(
            'info',
            'Metadata Aset Tersimpan di Cloud',
            'File media berukuran besar tetap tersedia di sesi lokal; metadata dan prompt disinkronkan ke Firestore.'
          );
        }
      } catch {
        // non-blocking
      }
    }
  };

  const handleDeleteAsset = async (id: string) => {
    setAssets((prev) => prev.filter((a) => a.id !== id));
    if (user) {
      workspaceSyncService.deleteAsset('', id).catch(() => {});
    }
  };

  const readFileAsDataUrl = (file: File, setter: (v: string) => void) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setter(reader.result);
    };
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    const profile = getPlanTierProfile(settings.googleAccountPlan);
    setVideoDuration(profile.recommendedVideoDuration);
    setVideoRes(profile.recommendedVideoResolution);
    setImgSize(profile.recommendedImageSize);
    setMusicModel(settings.musicModel || profile.recommendedMusicModel);
    if (
      settings.imageModel === 'gemini-nano-banana-3' ||
      settings.imageModel === 'gemini-nano-banana-2.1' ||
      settings.imageModel === 'gemini-3.1-flash-lite-image'
    ) {
      setImgModel(settings.imageModel);
    }
  }, [settings.googleAccountPlan, settings.imageModel, settings.musicModel]);

  const handleGenerateVideo = async () => {
    setStudioError(null);
    const activeSourceImage = videoMode === 'animate' ? videoSourceImage : undefined;
    if (videoMode === 'animate' && !activeSourceImage) {
      const msg = 'Unggah foto awal terlebih dahulu pada mode Animasi Foto ke Video.';
      setStudioError(msg);
      onNotify('error', 'Foto Awal Diperlukan', msg);
      return;
    }

    setBusy(true);
    try {
      const res = await geminiService.generateVideoClip({
        prompt: videoPrompt,
        aspectRatio: videoRatio,
        duration: videoDuration,
        resolution: videoRes,
        sourceImageDataUrl: activeSourceImage,
        settings,
      });
      const asset: GeneratedAsset = {
        id: `ast-${Date.now()}`,
        assetType: 'video',
        modelUsed: res.modelUsed,
        title: activeSourceImage
          ? `Animasi Foto ke Video (${videoRatio} · ${videoDuration})`
          : `Video dari Teks (${videoRatio} · ${videoDuration})`,
        prompt: videoPrompt,
        aspectRatio: videoRatio,
        mimeType: res.mimeType,
        dataUrl: res.videoUrl,
        createdAt: new Date().toISOString(),
      };
      await persistAsset(asset);

      if (activePackage && onUpdatePackage && activePackage.scenes[targetSceneIdx]) {
        const nextScenes = activePackage.scenes.map((s, i) =>
          i === targetSceneIdx ? { ...s, videoUrl: res.videoUrl } : s
        );
        onUpdatePackage({ ...activePackage, scenes: nextScenes, updatedAt: new Date().toISOString() });
      }
      onNotify(
        'success',
        activeSourceImage ? 'Animasi Foto ke Video Selesai' : 'Video dari Teks Selesai',
        `Resolusi ${videoRes.toUpperCase()} · ${videoRatio} (${res.modelUsed})`
      );
    } catch (err: any) {
      const msg = err?.message || 'Gagal membuat video AI.';
      setStudioError(msg);
      onNotify('error', 'Pembuatan Video Gagal', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateImage = async () => {
    setStudioError(null);
    setBusy(true);
    try {
      const res = await geminiService.generateImageStudioAsset({
        prompt: imgPrompt,
        aspectRatio: imgRatio,
        imageSize: imgSize,
        sourceImageDataUrl: imgSource || undefined,
        useSearch: imgUseSearch,
        model: imgModel,
      });
      const asset: GeneratedAsset = {
        id: `ast-${Date.now()}`,
        assetType: 'image',
        modelUsed: res.modelUsed,
        title: imgSource ? `Edit Gambar Studio (${imgSize})` : `Gambar Studio (${imgSize})`,
        prompt: imgPrompt,
        aspectRatio: imgRatio,
        mimeType: res.mimeType,
        dataUrl: res.imageUrl,
        createdAt: new Date().toISOString(),
      };
      await persistAsset(asset);
      onNotify('success', imgSource ? 'Edit Gambar Selesai' : 'Gambar Studio Selesai');
    } catch (err: any) {
      const msg = err?.message || 'Gagal membuat gambar.';
      setStudioError(msg);
      onNotify('error', 'Pembuatan Gambar Gagal', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateMusic = async () => {
    setStudioError(null);
    setBusy(true);
    try {
      const res = await geminiService.generateMusicTrack({
        prompt: musicPrompt,
        model: musicModel,
        referenceImageDataUrl: musicRefImage || undefined,
      });
      const asset: GeneratedAsset = {
        id: `ast-${Date.now()}`,
        assetType: 'music',
        modelUsed: res.modelUsed,
        title: `Musik Latar AI (${res.modelUsed})`,
        prompt: musicPrompt,
        mimeType: res.mimeType,
        dataUrl: res.audioUrl,
        lyrics: res.lyrics,
        createdAt: new Date().toISOString(),
      };
      await persistAsset(asset);

      if (activePackage && onUpdatePackage) {
        onUpdatePackage({
          ...activePackage,
          audio: {
            ...activePackage.audio,
            bgmAudioUrl: res.audioUrl,
            bgmTitle: musicPrompt.slice(0, 48),
          },
          updatedAt: new Date().toISOString(),
        });
      }
      onNotify('success', 'Musik AI Selesai');
    } catch (err: any) {
      const msg = err?.message || 'Gagal membuat musik AI.';
      setStudioError(msg);
      onNotify('error', 'Pembuatan Musik Gagal', msg);
    } finally {
      setBusy(false);
    }
  };

  const stopRecordingStream = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
  };

  const handleStartMicRecording = async () => {
    setStudioError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      const msg = 'Browser ini tidak mendukung perekaman mikrofon secara langsung. Silakan unggah file audio.';
      setStudioError(msg);
      onNotify('error', 'Mikrofon Tidak Didukung', msg);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const candidateTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const supportedType = candidateTypes.find((t) => MediaRecorder.isTypeSupported(t));
      const recorder = supportedType
        ? new MediaRecorder(stream, { mimeType: supportedType })
        : new MediaRecorder(stream);

      recordedChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };
      recorder.onstop = () => {
        stopRecordingStream();
        setIsRecording(false);
        const rawType = recorder.mimeType || supportedType || 'audio/webm';
        const cleanMime = rawType.split(';')[0] || 'audio/webm';
        const blob = new Blob(recordedChunksRef.current, { type: cleanMime });
        if (blob.size === 0) {
          setStudioError('Rekaman suara kosong. Silakan coba rekam ulang.');
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setTranscribeAudioUrl(reader.result);
            onNotify('success', 'Rekaman Mikrofon Siap', 'Klik Transkripsi Audio untuk mengubah suara ke teks.');
          }
        };
        reader.readAsDataURL(blob);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordingSec(0);
      setIsRecording(true);
      timerRef.current = window.setInterval(() => {
        setRecordingSec((prev) => prev + 1);
      }, 1000);
    } catch (err: any) {
      stopRecordingStream();
      setIsRecording(false);
      const msg =
        err?.name === 'NotAllowedError'
          ? 'Izin mikrofon ditolak browser. Berikan akses mikrofon atau unggah file audio.'
          : err?.message || 'Gagal mengakses mikrofon perangkat.';
      setStudioError(msg);
      onNotify('error', 'Gagal Mengakses Mikrofon', msg);
    }
  };

  const handleStopMicRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      stopRecordingStream();
      setIsRecording(false);
    }
  };

  const handleTranscribeAudio = async () => {
    if (!transcribeAudioUrl) {
      setStudioError('Rekam suara atau unggah file audio terlebih dahulu.');
      return;
    }
    setStudioError(null);
    setBusy(true);
    try {
      const res = await geminiService.transcribeAudio({
        audioDataUrl: transcribeAudioUrl,
        language: transcribeLang,
        prompt: transcribeHint || undefined,
      });
      setTranscriptText(res.transcript);
      onNotify('success', 'Transkripsi Audio Selesai', `Model: ${res.modelUsed}`);
    } catch (err: any) {
      const msg = err?.message || 'Gagal mentranskripsi audio.';
      setStudioError(msg);
      onNotify('error', 'Transkripsi Gagal', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyTranscript = async () => {
    if (!transcriptText.trim()) return;
    try {
      await navigator.clipboard.writeText(transcriptText);
      onNotify('success', 'Teks Transkrip Disalin');
    } catch {
      onNotify('error', 'Gagal Menyalin Teks');
    }
  };

  const handleDownloadTranscriptTxt = () => {
    if (!transcriptText.trim()) return;
    const blob = new Blob([transcriptText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `transkrip-audio-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAppendTranscriptToPackage = () => {
    if (!activePackage || !onUpdatePackage || !transcriptText.trim()) return;
    const newSegment = {
      id: `seg-voice-${Date.now()}`,
      type: 'isi' as const,
      title: 'Catatan Suara / Transkrip Mikrofon',
      narration: transcriptText.trim(),
    };
    onUpdatePackage({
      ...activePackage,
      script: {
        ...activePackage.script,
        segments: [...activePackage.script.segments, newSegment],
      },
      updatedAt: new Date().toISOString(),
    });
    onNotify('success', 'Transkrip Ditambahkan ke Naskah Paket');
  };

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
          <div>
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Workbench Media AI Multimoda
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Generate video dari teks atau animasi foto, buat/edit gambar, komposisi musik Lyria, dan transkripsi mikrofon.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => {
                setStudioTab('video');
                setStudioError(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                studioTab === 'video'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Film className="h-3.5 w-3.5" />
              <span>Video & Animasi Foto</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setStudioTab('image');
                setStudioError(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                studioTab === 'image'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              <span>Buat & Edit Gambar</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setStudioTab('music');
                setStudioError(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                studioTab === 'music'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Music className="h-3.5 w-3.5" />
              <span>Musik Lyria</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setStudioTab('transcribe');
                setStudioError(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                studioTab === 'transcribe'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Mic className="h-3.5 w-3.5" />
              <span>Transkripsi Audio</span>
            </button>
          </div>
        </div>

        {studioError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{studioError}</span>
          </div>
        )}

        {studioTab === 'video' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    {videoMode === 'animate'
                      ? 'Animasikan Foto menjadi Video'
                      : 'Generate Video dari Teks'}{' '}
                    · {resolveVideoProviderSelection(settings).label}
                  </h4>
                  <span className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    {planProfile.label}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Ditenagai Gemini Omni Flash via Interactions API. Pilih mode teks atau animasi foto dengan rasio 16:9 (lanskap) atau 9:16 (potret).
                </p>
              </div>
              {onUpdateSettings && (
                <AiProviderSelector
                  settings={settings}
                  taskKey="video"
                  mode="video"
                  label="Provider Video AI:"
                  compact
                  disabled={busy}
                  onChange={(pid) =>
                    onUpdateSettings(withTaskProviderOverride(settings, 'video', pid))
                  }
                />
              )}
            </div>

            {/* Mode Switcher: Text-to-Video vs Animate Image into Video */}
            <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-800/60 sm:w-fit">
              <button
                type="button"
                onClick={() => {
                  setVideoMode('text');
                  setStudioError(null);
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                  videoMode === 'text'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 text-rose-600" />
                <span>Generate Video dari Teks</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setVideoMode('animate');
                  setStudioError(null);
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                  videoMode === 'animate'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                <ImageIcon className="h-3.5 w-3.5 text-rose-600" />
                <span>Animasi Foto ke Video</span>
              </button>
            </div>

            {activePackage && activePackage.scenes.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs text-slate-500 dark:text-slate-400">
                  Isi Prompt dari Scene:
                </label>
                <select
                  value={targetSceneIdx}
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    setTargetSceneIdx(idx);
                    const sc = activePackage.scenes[idx];
                    if (sc) {
                      setVideoPrompt(sc.videoPrompt);
                      setVideoRatio(sc.aspectRatio);
                      if (
                        sc.imageUrl &&
                        /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(sc.imageUrl)
                      ) {
                        setVideoSourceImage(sc.imageUrl);
                        setVideoMode('animate');
                      }
                    }
                  }}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {activePackage.scenes.map((sc, i) => (
                    <option key={sc.index} value={i}>
                      Scene {sc.index} — {sc.narration.slice(0, 48)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {videoMode === 'animate' && (
              <div className="space-y-2.5 rounded-lg border border-dashed border-slate-300 bg-slate-50/80 p-3.5 dark:border-slate-700 dark:bg-slate-800/40">
                {videoSourceImage ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <img
                      src={videoSourceImage}
                      alt="Foto awal untuk dianimasikan"
                      referrerPolicy="no-referrer"
                      className="h-20 w-36 rounded-md object-cover border border-slate-200 dark:border-slate-700"
                    />
                    <div className="flex-1 min-w-[200px]">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        Foto Awal Terpasang — Siap Dianimasikan
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Omni Flash akan menganimasikan foto ini sesuai instruksi gerakan kamera dan efek di bawah.
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                          <Upload className="h-3 w-3" />
                          <span>Ganti Foto</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) readFileAsDataUrl(f, setVideoSourceImage);
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => setVideoSourceImage('')}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        >
                          <X className="h-3 w-3" />
                          <span>Hapus Foto</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-2 py-3 text-center">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      Unggah Foto yang Ingin Dianimasikan (PNG, JPG, WEBP)
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Foto akan menjadi frame awal video yang digerakkan oleh Gemini Omni Flash.
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap">
                        <Upload className="h-3.5 w-3.5" />
                        <span>Pilih Foto dari Perangkat</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              setStudioError(null);
                              readFileAsDataUrl(f, setVideoSourceImage);
                            }
                          }}
                        />
                      </label>
                      {assets.some((a) => a.assetType === 'image' && a.dataUrl) && (
                        <button
                          type="button"
                          onClick={() => {
                            const latestImg = assets.find((a) => a.assetType === 'image' && a.dataUrl);
                            if (latestImg) setVideoSourceImage(latestImg.dataUrl);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                        >
                          <ImageIcon className="h-3.5 w-3.5" />
                          <span>Pakai Gambar Studio Terakhir</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            <textarea
              rows={3}
              value={videoPrompt}
              onChange={(e) => setVideoPrompt(e.target.value)}
              placeholder={
                videoMode === 'animate'
                  ? 'Contoh: Kamera melakukan zoom in perlahan, kelopak bunga berguguran tertiup angin sepoi-sepoi, pantulan cahaya lembut...'
                  : 'Deskripsikan adegan video, pergerakan kamera, pencahayaan, dan suasana secara detail...'
              }
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {/* Visual Aspect Ratio Switcher */}
              <div className="sm:col-span-2">
                <span className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Rasio Aspek Video
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={videoRatio === '16:9'}
                    onClick={() => setVideoRatio('16:9')}
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      videoRatio === '16:9'
                        ? 'border-rose-600 bg-rose-50 text-rose-700 dark:border-rose-500 dark:bg-rose-950/40 dark:text-rose-200'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    16:9 (Lanskap YouTube)
                  </button>
                  <button
                    type="button"
                    aria-pressed={videoRatio === '9:16'}
                    onClick={() => setVideoRatio('9:16')}
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      videoRatio === '9:16'
                        ? 'border-rose-600 bg-rose-50 text-rose-700 dark:border-rose-500 dark:bg-rose-950/40 dark:text-rose-200'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    9:16 (Potret / Shorts)
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Durasi Klip
                </label>
                <select
                  aria-label="Durasi Klip Video"
                  value={videoDuration}
                  onChange={(e) => setVideoDuration(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="4s">4 detik</option>
                  <option value="6s">6 detik</option>
                  <option value="8s">8 detik</option>
                  <option value="10s">10 detik (Standar Omni)</option>
                  <option value="12s">12 detik</option>
                  <option value="15s">15 detik (Maksimal)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Resolusi Render
                </label>
                <select
                  aria-label="Resolusi Video AI"
                  value={videoRes}
                  onChange={(e) =>
                    setVideoRes(e.target.value as '360p' | '720p' | '1080p' | '4k')
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="360p">360p (Cepat)</option>
                  <option value="720p">720p HD</option>
                  <option value="1080p">1080p Full HD</option>
                  <option value="4k">4K Ultra HD (PRO)</option>
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={handleGenerateVideo}
              disabled={busy || (videoMode === 'animate' && !videoSourceImage)}
              className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}
              <span>
                {videoMode === 'animate'
                  ? `Animasikan Foto ke Video (${videoRatio})`
                  : `Generate Video dari Teks (${videoRatio})`}
              </span>
            </button>
          </div>
        )}

        {studioTab === 'image' && (
          <div className="space-y-4">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {imgSource ? 'Edit Foto dengan Prompt AI' : 'Buat Gambar Baru'} ({imgModel})
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Gunakan Nano Banana 3 / 2.1 atau Flash Lite Image untuk membuat ilustrasi beresolusi 1K–4K maupun mengedit gambar.
              </p>
            </div>
            <textarea
              rows={3}
              value={imgPrompt}
              onChange={(e) => setImgPrompt(e.target.value)}
              placeholder={
                imgSource
                  ? 'Contoh: Ubah pencahayaan menjadi neon malam hari dan tambahkan efek hujan sinematik...'
                  : 'Deskripsikan gambar, objek utama, komposisi, warna, dan gaya visual...'
              }
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />

            {imgSource && (
              <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-800/60">
                <img
                  src={imgSource}
                  alt="Gambar sumber untuk diedit"
                  referrerPolicy="no-referrer"
                  className="h-16 w-28 rounded object-cover border border-slate-200 dark:border-slate-700"
                />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    Mode Edit Gambar Aktif
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Gambar ini akan dimodifikasi mengikuti instruksi teks di atas.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setImgSource('')}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 whitespace-nowrap"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Hapus Sumber</span>
                </button>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-4">
              <select
                value={imgModel}
                onChange={(e) =>
                  setImgModel(
                    e.target.value as
                      | 'gemini-nano-banana-3'
                      | 'gemini-nano-banana-2.1'
                      | 'gemini-3.1-flash-lite-image'
                  )
                }
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="gemini-nano-banana-3">Nano Banana 3 (PRO · Interactions)</option>
                <option value="gemini-nano-banana-2.1">Nano Banana 2.1 (HD)</option>
                <option value="gemini-3.1-flash-lite-image">Flash Lite Image</option>
              </select>
              <select
                value={imgRatio}
                onChange={(e) => setImgRatio(e.target.value as any)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="16:9">16:9</option>
                <option value="9:16">9:16</option>
                <option value="1:1">1:1</option>
                <option value="4:3">4:3</option>
                <option value="3:4">3:4</option>
              </select>
              <select
                value={imgSize}
                onChange={(e) => setImgSize(e.target.value as '1K' | '2K' | '4K')}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="1K">1K</option>
                <option value="2K">2K</option>
                <option value="4K">4K</option>
              </select>
              <label className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap">
                <Upload className="h-3.5 w-3.5" />
                <span>{imgSource ? 'Ganti Foto Edit' : 'Unggah Foto (Edit)'}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) readFileAsDataUrl(f, setImgSource);
                  }}
                />
              </label>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={imgUseSearch}
                onChange={(e) => setImgUseSearch(e.target.checked)}
                className="rounded accent-rose-600"
              />
              <span>Aktifkan Google Search & Image Search grounding (Nano Banana 3 / 2.1)</span>
            </label>
            <div>
              <button
                type="button"
                onClick={handleGenerateImage}
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ImageIcon className="h-4 w-4" />
                )}
                <span>{imgSource ? 'Terapkan Edit Gambar' : 'Generate Gambar Studio'}</span>
              </button>
            </div>
          </div>
        )}

        {studioTab === 'music' && (
          <div className="space-y-4">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Studio Musik AI ({musicModel})
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Pilih Lyria 3 Clip (hingga 30 detik) untuk cuplikan cepat atau Lyria 3 Pro untuk komposisi durasi penuh.
              </p>
            </div>
            <textarea
              rows={3}
              value={musicPrompt}
              onChange={(e) => setMusicPrompt(e.target.value)}
              placeholder="Deskripsikan genre, instrumen, tempo BPM, mood, atau vokal/lirik yang diinginkan..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />

            {musicRefImage && (
              <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-800/60">
                <img
                  src={musicRefImage}
                  alt="Gambar inspirasi musik"
                  referrerPolicy="no-referrer"
                  className="h-14 w-24 rounded object-cover border border-slate-200 dark:border-slate-700"
                />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    Gambar Inspirasi Musik Terpasang
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Suasana visual gambar akan memandu komposisi musik Lyria.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMusicRefImage('')}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 whitespace-nowrap"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Hapus</span>
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <select
                value={musicModel}
                onChange={(e) =>
                  setMusicModel(e.target.value as 'lyria-3-clip-preview' | 'lyria-3-pro-preview')
                }
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="lyria-3-clip-preview">Lyria 3 Clip (Klip 30 detik)</option>
                <option value="lyria-3-pro-preview">Lyria 3 Pro (Durasi penuh)</option>
              </select>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap">
                <Upload className="h-3.5 w-3.5" />
                <span>{musicRefImage ? 'Ganti Gambar Mood' : 'Gambar Mood (Opsional)'}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) readFileAsDataUrl(f, setMusicRefImage);
                  }}
                />
              </label>
              <button
                type="button"
                onClick={handleGenerateMusic}
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Music className="h-4 w-4" />
                )}
                <span>Generate Musik & Simpan ke Paket</span>
              </button>
            </div>
          </div>
        )}

        {studioTab === 'transcribe' && (
          <div className="space-y-4">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Transkripsi Audio & Rekaman Mikrofon (gemini-3.5-transcribe)
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Rekam ide, wawancara, atau voice-over langsung dari mikrofon (atau unggah file audio), lalu ubah menjadi teks siap edit.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {!isRecording ? (
                <button
                  type="button"
                  onClick={handleStartMicRecording}
                  disabled={busy}
                  className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
                >
                  <Mic className="h-4 w-4" />
                  <span>Mulai Rekam Mikrofon</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStopMicRecording}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-rose-700 dark:hover:bg-rose-600 whitespace-nowrap"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span className="tabular-nums">Hentikan Rekaman ({formatTimer(recordingSec)})</span>
                </button>
              )}

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap">
                <Upload className="h-3.5 w-3.5" />
                <span>Unggah File Audio (MP3/WAV/M4A)</span>
                <input
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setStudioError(null);
                      readFileAsDataUrl(f, setTranscribeAudioUrl);
                    }
                  }}
                />
              </label>

              <select
                value={transcribeLang}
                onChange={(e) => setTranscribeLang(e.target.value as 'auto' | 'id' | 'en')}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="auto">Bahasa: Otomatis</option>
                <option value="id">Bahasa Indonesia</option>
                <option value="en">Bahasa Inggris</option>
              </select>
            </div>

            {transcribeAudioUrl && (
              <div className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:flex-row sm:items-center dark:border-slate-700 dark:bg-slate-800/60">
                <audio controls src={transcribeAudioUrl} className="w-full sm:flex-1" />
                <button
                  type="button"
                  onClick={() => setTranscribeAudioUrl('')}
                  className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 whitespace-nowrap"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Hapus Audio</span>
                </button>
              </div>
            )}

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                type="text"
                value={transcribeHint}
                onChange={(e) => setTranscribeHint(e.target.value)}
                placeholder="Konteks atau istilah khusus opsional (mis. nama channel, istilah teknis, nama tempat)..."
                className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <button
                type="button"
                onClick={handleTranscribeAudio}
                disabled={busy || isRecording || !transcribeAudioUrl}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileText className="h-4 w-4" />
                )}
                <span>Transkripsi Audio</span>
              </button>
            </div>

            {transcriptText && (
              <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-700 dark:bg-slate-800/50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">
                    Hasil Transkripsi ({countWords(transcriptText)} kata)
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyTranscript}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                    >
                      <Copy className="h-3 w-3" />
                      <span>Salin</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadTranscriptTxt}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                    >
                      <Download className="h-3 w-3" />
                      <span>Unduh .TXT</span>
                    </button>
                    {activePackage && onUpdatePackage && (
                      <button
                        type="button"
                        onClick={handleAppendTranscriptToPackage}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                      >
                        <Plus className="h-3 w-3" />
                        <span>Tambah ke Naskah Paket</span>
                      </button>
                    )}
                    {onCreateCustomVideoFromText && (
                      <button
                        type="button"
                        onClick={() => onCreateCustomVideoFromText(transcriptText.slice(0, 300))}
                        className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-700 whitespace-nowrap"
                      >
                        <Sparkles className="h-3 w-3" />
                        <span>Jadikan Rencana Video</span>
                      </button>
                    )}
                  </div>
                </div>
                <textarea
                  rows={5}
                  value={transcriptText}
                  onChange={(e) => setTranscriptText(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
            )}
          </div>
        )}
      </div>

      {assets.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
          <h4 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Galeri Aset AI Terkini
          </h4>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {assets.map((ast) => (
              <div
                key={ast.id}
                className="space-y-2.5 rounded-lg border border-slate-200 p-3 dark:border-slate-800"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                      {ast.title}
                    </p>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {ast.modelUsed}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteAsset(ast.id)}
                    className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                    aria-label="Hapus aset"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                {ast.assetType === 'image' && (
                  <img
                    src={ast.dataUrl}
                    alt={ast.title}
                    referrerPolicy="no-referrer"
                    className="aspect-video w-full rounded-md object-cover"
                  />
                )}
                {ast.assetType === 'video' && (
                  <video
                    controls
                    src={ast.dataUrl}
                    className="aspect-video w-full rounded-md bg-black"
                  />
                )}
                {ast.assetType === 'music' && (
                  <div className="space-y-2">
                    <audio controls src={ast.dataUrl} className="w-full" />
                    {ast.lyrics && (
                      <p className="max-h-20 overflow-y-auto whitespace-pre-wrap rounded bg-slate-50 p-2 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {ast.lyrics}
                      </p>
                    )}
                  </div>
                )}

                <a
                  href={ast.dataUrl}
                  download={`${ast.id}.${
                    ast.assetType === 'video' ? 'mp4' : ast.assetType === 'music' ? 'mp3' : 'png'
                  }`}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 hover:underline dark:text-rose-400"
                >
                  <Download className="h-3 w-3" />
                  <span>Unduh Aset</span>
                </a>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
