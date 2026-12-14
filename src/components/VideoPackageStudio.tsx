import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Upload,
  Volume2,
} from 'lucide-react';
import type {
  AiTaskKey,
  AppSettings,
  CalendarItem,
  ChannelProfile,
  ProductionStatus,
  TtsEngineId,
  VideoPackage,
} from '../types';
import { geminiService } from '../services/geminiService';
import { buildEffectiveChannelForItem } from '../services/customVideoPlanner';
import {
  AI_TASK_LABELS,
  getEffectiveProviderLabel,
  withTaskProviderOverride,
} from '../utils/aiProviderResolution';
import { getSmartTaskRecommendation } from '../utils/aiFallbackPlanner';
import { AiProviderSelector } from './AiProviderSelector';
import {
  countWords,
  estimateSpeakingDurationSec,
  generateSRTFromScenes,
  generateVTTFromScenes,
} from '../utils/subtitleUtils';
import {
  alignScriptSegmentsToScenes,
  buildNarrationFromScript,
  resolveTtsEngineConfig,
} from '../utils/ttsNarrationUtils';
import {
  parseExternalScriptText,
  validateMediaFile,
} from '../utils/mediaUploadUtils';
import { MediaAndSubtitleTabs } from './package/MediaAndSubtitleTabs';
import {
  Mp4VideoAssembler,
  type RenderedMp4State,
} from './package/Mp4VideoAssembler';
import { QualityAndExportTabs } from './package/QualityAndExportTabs';
import { VideoSlideshowPreview } from './VideoSlideshowPreview';

interface VideoPackageStudioProps {
  channel?: ChannelProfile;
  calendarItems: CalendarItem[];
  selectedItem?: CalendarItem;
  activePackage?: VideoPackage;
  settings: AppSettings;
  onUpdateSettings?: (next: AppSettings) => void;
  onSelectCalendarItem: (item: CalendarItem) => void;
  onSavePackage: (pkg: VideoPackage, nextStatus?: ProductionStatus) => void;
  onOpenCustomPlanner?: () => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

type StudioTab =
  | 'judul_hook'
  | 'naskah'
  | 'metadata'
  | 'thumbnail'
  | 'storyboard'
  | 'audio'
  | 'subtitle'
  | 'preview'
  | 'quality'
  | 'export';

const TABS: Array<{ id: StudioTab; label: string }> = [
  { id: 'judul_hook', label: 'Judul & Hook' },
  { id: 'naskah', label: 'Naskah' },
  { id: 'metadata', label: 'Metadata & Caption' },
  { id: 'thumbnail', label: 'Thumbnail' },
  { id: 'storyboard', label: 'Storyboard' },
  { id: 'audio', label: 'Audio & Musik' },
  { id: 'subtitle', label: 'Subtitle' },
  { id: 'preview', label: 'Preview & Rakit MP4' },
  { id: 'quality', label: 'Fakta & Risiko' },
  { id: 'export', label: 'Ekspor' },
];

export function VideoPackageStudio({
  channel,
  calendarItems,
  selectedItem,
  activePackage,
  settings,
  onUpdateSettings,
  onSelectCalendarItem,
  onSavePackage,
  onOpenCustomPlanner,
  onNotify,
}: VideoPackageStudioProps) {
  const [activeTab, setActiveTab] = useState<StudioTab>('judul_hook');
  const [pipelineStep, setPipelineStep] = useState<string | null>(null);
  const [pipelineProgress, setPipelineProgress] = useState(0);
  const [busyStage, setBusyStage] = useState<string | null>(null);
  const [showPipelineProviders, setShowPipelineProviders] = useState(false);
  const [renderedMp4, setRenderedMp4] = useState<RenderedMp4State | null>(null);
  const renderedMp4Ref = useRef<RenderedMp4State | null>(null);
  renderedMp4Ref.current = renderedMp4;

  useEffect(() => {
    return () => {
      if (renderedMp4Ref.current?.url) {
        URL.revokeObjectURL(renderedMp4Ref.current.url);
      }
    };
  }, []);

  const PIPELINE_TASK_KEYS: AiTaskKey[] = [
    'titles',
    'script',
    'metadata',
    'thumbnail',
    'storyboard',
    'video',
    'quality',
  ];

  const handleTaskProviderChange = (taskKey: AiTaskKey, providerId: string) => {
    if (!onUpdateSettings) return;
    onUpdateSettings(withTaskProviderOverride(settings, taskKey, providerId));
  };

  const customizedStageCount = PIPELINE_TASK_KEYS.filter(
    (k) => settings.taskProviderOverrides?.[k] && settings.taskProviderOverrides[k] !== 'default'
  ).length;

  const channelItems = calendarItems.filter((c) => !channel || c.channelId === channel.id);

  if (!channel || !selectedItem) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-4 dark:border-slate-800 dark:bg-slate-900">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Pilih item di Kalender Konten atau buat rencana video kustom Anda sendiri untuk mulai memproduksi paket video.
        </p>
        {onOpenCustomPlanner && (
          <button
            type="button"
            onClick={onOpenCustomPlanner}
            className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-rose-700 whitespace-nowrap"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Rencanakan Video Kustom</span>
          </button>
        )}
      </div>
    );
  }

  const effectiveChannel = buildEffectiveChannelForItem(channel, selectedItem);

  const ensurePackageBase = (): VideoPackage => {
    if (activePackage) return activePackage;
    return {
      id: `pkg-${selectedItem.id}`,
      calendarItemId: selectedItem.id,
      channelId: channel.id,
      updatedAt: new Date().toISOString(),
      titles: [],
      selectedTitle: selectedItem.workingTitle,
      hooks: [],
      selectedHookIndex: 0,
      script: { segments: [] },
      metadata: {
        description: '',
        tags: [],
        hashtags: [],
        chapters: [],
        pinnedComment: '',
      },
      shortCaption: '',
      thumbnails: [],
      scenes: [],
      subtitles: { srt: '', vtt: '' },
      versions: [],
    };
  };

  const handleRunFullPipeline = async () => {
    const pkg = ensurePackageBase();
    try {
      setPipelineProgress(12);
      setPipelineStep('1/6 Merancang 8 opsi judul & skor CTR/SEO...');
      const titles = await geminiService.generateTitleOptions(
        effectiveChannel,
        selectedItem,
        settings
      );
      const bestTitle = settings.autoSelectBestTitle
        ? [...titles].sort((a, b) => b.ctrScore + b.seoScore - (a.ctrScore + a.seoScore))[0]
            ?.title || selectedItem.workingTitle
        : titles[0]?.title || selectedItem.workingTitle;

      setPipelineProgress(28);
      setPipelineStep('2/6 Membuat 3 variasi hook 5-15 detik...');
      const hooks = await geminiService.generateHooks(
        effectiveChannel,
        bestTitle,
        selectedItem.theme,
        settings,
        undefined,
        selectedItem.researchNotes
      );
      const bestHookText = hooks[0]?.text || '';

      setPipelineProgress(48);
      setPipelineStep('3/6 Menulis naskah narasi Hook → Isi → CTA...');
      const segments = await geminiService.generateScript(
        effectiveChannel,
        bestTitle,
        bestHookText,
        settings,
        undefined,
        selectedItem.researchNotes
      );
      const fullText = segments.map((s) => s.narration).join('\n\n');

      setPipelineProgress(65);
      setPipelineStep('4/6 Menyusun metadata SEO YouTube & caption pendek...');
      const { metadata, shortCaption } = await geminiService.generateMetadataAndCaption(
        effectiveChannel,
        bestTitle,
        fullText,
        settings
      );

      setPipelineProgress(80);
      setPipelineStep('5/6 Merancang 3 konsep thumbnail A/B/C...');
      const thumbnails = await geminiService.generateThumbnailConcepts(
        effectiveChannel,
        bestTitle,
        bestHookText,
        settings
      );

      setPipelineProgress(92);
      setPipelineStep('6/6 Memecah naskah ke storyboard & subtitle SRT/VTT...');
      const { scenes, musicSuggestions } = await geminiService.generateStoryboard(
        effectiveChannel,
        bestTitle,
        segments,
        settings
      );
      const srt = generateSRTFromScenes(scenes);
      const vtt = generateVTTFromScenes(scenes);

      const nextPkg: VideoPackage = {
        ...pkg,
        updatedAt: new Date().toISOString(),
        titles,
        selectedTitle: bestTitle,
        hooks,
        selectedHookIndex: 0,
        script: { segments },
        metadata,
        shortCaption,
        thumbnails,
        scenes,
        musicSuggestions,
        subtitles: { srt, vtt },
        versions: [
          {
            id: `ver-${Date.now()}`,
            savedAt: new Date().toISOString(),
            label: 'Paket Lengkap Awal',
            segments,
          },
          ...(pkg.versions || []),
        ],
      };

      onSavePackage(nextPkg, 'Storyboard');
      setPipelineProgress(100);
      onNotify(
        'success',
        'Paket Produksi Lengkap Siap!',
        'Judul, hook, naskah, metadata, thumbnail, storyboard, dan subtitle berhasil dibuat.'
      );
    } catch (err: any) {
      onNotify('error', 'Pipeline paket terhenti', err?.message);
    } finally {
      setTimeout(() => {
        setPipelineStep(null);
        setPipelineProgress(0);
      }, 600);
    }
  };

  const pkg = ensurePackageBase();
  const totalWords = pkg.script.segments.reduce((acc, s) => acc + countWords(s.narration), 0);
  const estDurationSec = estimateSpeakingDurationSec(totalWords);

  const regenTitles = async () => {
    setBusyStage('titles');
    try {
      const titles = await geminiService.generateTitleOptions(
        effectiveChannel,
        selectedItem,
        settings
      );
      onSavePackage({
        ...pkg,
        titles,
        selectedTitle: titles[0]?.title || pkg.selectedTitle,
        updatedAt: new Date().toISOString(),
      });
      onNotify('success', '8 Opsi Judul Diperbarui');
    } catch (err: any) {
      onNotify('error', 'Gagal membuat judul', err?.message);
    } finally {
      setBusyStage(null);
    }
  };

  const regenHooks = async () => {
    setBusyStage('hooks');
    try {
      const hooks = await geminiService.generateHooks(
        effectiveChannel,
        pkg.selectedTitle,
        selectedItem.theme,
        settings,
        undefined,
        selectedItem.researchNotes
      );
      onSavePackage({ ...pkg, hooks, selectedHookIndex: 0, updatedAt: new Date().toISOString() });
      onNotify('success', '3 Variasi Hook Diperbarui');
    } catch (err: any) {
      onNotify('error', 'Gagal membuat hook', err?.message);
    } finally {
      setBusyStage(null);
    }
  };

  const regenFullScript = async () => {
    setBusyStage('script');
    try {
      const hookText = pkg.hooks[pkg.selectedHookIndex]?.text || '';
      const segments = await geminiService.generateScript(
        effectiveChannel,
        pkg.selectedTitle,
        hookText,
        settings,
        undefined,
        selectedItem.researchNotes
      );
      onSavePackage({ ...pkg, script: { segments }, updatedAt: new Date().toISOString() }, 'Naskah');
      onNotify('success', 'Naskah Lengkap Diperbarui');
    } catch (err: any) {
      onNotify('error', 'Gagal membuat naskah', err?.message);
    } finally {
      setBusyStage(null);
    }
  };

  const regenSingleSegment = async (idx: number) => {
    const seg = pkg.script.segments[idx];
    if (!seg) return;
    setBusyStage(`seg-${idx}`);
    try {
      const fullCtx = pkg.script.segments.map((s) => `[${s.title}] ${s.narration}`).join('\n');
      const res = await geminiService.regenerateScriptSegment(
        effectiveChannel,
        pkg.selectedTitle,
        seg,
        fullCtx,
        settings
      );
      const nextSegs = pkg.script.segments.map((s, i) =>
        i === idx ? { ...s, title: res.title || s.title, narration: res.narration } : s
      );
      onSavePackage({ ...pkg, script: { segments: nextSegs }, updatedAt: new Date().toISOString() });
      onNotify('success', `Segmen "${seg.title}" diperbarui`);
    } catch (err: any) {
      onNotify('error', 'Gagal me-regenerate segmen', err?.message);
    } finally {
      setBusyStage(null);
    }
  };

  const regenMetadata = async () => {
    setBusyStage('metadata');
    try {
      const fullText = pkg.script.segments.map((s) => s.narration).join('\n\n');
      const res = await geminiService.generateMetadataAndCaption(
        effectiveChannel,
        pkg.selectedTitle,
        fullText,
        settings
      );
      onSavePackage({
        ...pkg,
        metadata: res.metadata,
        shortCaption: res.shortCaption,
        updatedAt: new Date().toISOString(),
      });
      onNotify('success', 'Metadata & Caption Diperbarui');
    } catch (err: any) {
      onNotify('error', 'Gagal membuat metadata', err?.message);
    } finally {
      setBusyStage(null);
    }
  };

  const syncScriptNarrationToScenes = () => {
    if (pkg.script.segments.length === 0 || pkg.scenes.length === 0) {
      onNotify(
        'info',
        'Butuh Naskah dan Storyboard',
        'Pastikan segmen naskah dan adegan storyboard tersedia.'
      );
      return;
    }
    const nextScenes = alignScriptSegmentsToScenes(pkg.script.segments, pkg.scenes);
    onSavePackage({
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
      'Narasi Scene Diisi dari Naskah',
      `${nextScenes.length} scene & subtitle disinkronkan dengan naskah terbaru.`
    );
  };

  const generateVoiceOverFromScript = async (engineOverride?: TtsEngineId) => {
    const narration = buildNarrationFromScript(pkg.script.segments, {
      cleanStageDirections: true,
    });
    if (!narration) {
      onNotify('error', 'Naskah masih kosong', 'Isi narasi naskah sebelum membuat audio.');
      return;
    }
    const chosenEngine = engineOverride || settings.ttsEngine || 'gemini';
    const effectiveSettings: AppSettings = { ...settings, ttsEngine: chosenEngine };
    setBusyStage('script-tts');
    try {
      const audioUrl = await geminiService.generateSceneAudio(
        narration,
        effectiveChannel.voicePreset.voiceName || 'Kore',
        effectiveChannel.voicePreset.speakingStyle,
        effectiveChannel.voicePreset.speed || 'normal',
        effectiveSettings,
        {
          engineOverride: chosenEngine,
          channelLanguage: effectiveChannel.language,
        }
      );
      onSavePackage({
        ...pkg,
        audio: {
          ...pkg.audio,
          fullAudioUrl: audioUrl,
          voiceName: effectiveChannel.voicePreset.voiceName || 'Kore',
          speed: effectiveChannel.voicePreset.speed || 'normal',
          generatedAt: new Date().toISOString(),
        },
        updatedAt: new Date().toISOString(),
      });
      const resolved = resolveTtsEngineConfig(
        effectiveSettings,
        effectiveChannel.language,
        chosenEngine
      );
      onNotify(
        'success',
        'Voice-Over Naskah Selesai',
        `Dihasilkan dengan ${resolved.label}. Audio siap diputar & masuk ke tab Audio/MP4.`
      );
    } catch (err: any) {
      onNotify('error', 'Gagal membuat voice-over naskah', err?.message);
    } finally {
      setBusyStage(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 flex-1 space-y-1">
            <label
              htmlFor="pkg-item-selector"
              className="block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Item Kalender Aktif
            </label>
            <select
              id="pkg-item-selector"
              value={selectedItem.id}
              onChange={(e) => {
                const found = channelItems.find((i) => i.id === e.target.value);
                if (found) onSelectCalendarItem(found);
              }}
              className="w-full max-w-2xl rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              {channelItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.date} — {it.workingTitle}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onOpenCustomPlanner && (
              <button
                type="button"
                onClick={onOpenCustomPlanner}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Video Kustom Baru</span>
              </button>
            )}
            {onUpdateSettings && (
              <button
                type="button"
                onClick={() => setShowPipelineProviders((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  showPipelineProviders || customizedStageCount > 0
                    ? 'border-rose-300 bg-rose-50/70 text-rose-700 hover:bg-rose-100/70 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200 dark:hover:bg-rose-950/50'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>
                  Provider AI{customizedStageCount > 0 ? ` (${customizedStageCount} kustom)` : ''}
                </span>
              </button>
            )}
            <button
              type="button"
              disabled={pipelineStep !== null}
              onClick={handleRunFullPipeline}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {pipelineStep ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              <span>Buat Paket Lengkap</span>
            </button>
          </div>
        </div>

        {onUpdateSettings && showPipelineProviders && (
          <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                  Atur Provider AI per Tahap Pipeline
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Pilih model spesifik untuk tiap tahap produksi (misalnya GPT-4o untuk naskah, Gemini Flash untuk storyboard).
                </p>
              </div>
              {customizedStageCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const nextOverrides = { ...(settings.taskProviderOverrides || {}) };
                    PIPELINE_TASK_KEYS.forEach((k) => delete nextOverrides[k]);
                    onUpdateSettings({ ...settings, taskProviderOverrides: nextOverrides });
                  }}
                  className="text-xs font-semibold text-rose-600 hover:underline dark:text-rose-400 whitespace-nowrap"
                >
                  Reset Tahap ke Default
                </button>
              )}
            </div>
            <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {PIPELINE_TASK_KEYS.map((tk) => {
                const hasOverride =
                  Boolean(settings.taskProviderOverrides?.[tk]) &&
                  settings.taskProviderOverrides?.[tk] !== 'default';
                const smartRec = getSmartTaskRecommendation(tk, settings);
                return (
                  <div key={tk} className="flex flex-col gap-1">
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                      {AI_TASK_LABELS[tk]}
                    </span>
                    <AiProviderSelector
                      settings={settings}
                      taskKey={tk}
                      mode={tk === 'video' ? 'video' : 'text'}
                      compact
                      onChange={(pid) => handleTaskProviderChange(tk, pid)}
                    />
                    <span className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                      {!hasOverride && settings.autoSmartTaskRouting !== false && tk !== 'video'
                        ? `Otomatis Cerdas: ${smartRec.tierLabel} (${
                            (settings.activeTextProviderId || 'builtin_agent') === 'builtin_agent' &&
                            smartRec.builtinModel
                              ? smartRec.builtinModel
                              : smartRec.geminiModel
                          })`
                        : `Aktif: ${getEffectiveProviderLabel(settings, tk)}`}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {pipelineStep && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200">
              <span>{pipelineStep}</span>
              <span className="font-mono tabular-nums">{pipelineProgress}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className="h-full bg-rose-600 transition-all duration-300"
                style={{ width: `${pipelineProgress}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex items-center gap-1 overflow-x-auto border-t border-slate-200 pt-3 dark:border-slate-800">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeTab === t.id
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'judul_hook' && (
        <div className="space-y-5">
          {(selectedItem.researchNotes || (selectedItem.sources && selectedItem.sources.length > 0)) && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Ringkasan Riset & Fakta Topik
                </span>
                <span>
                  Format: {effectiveChannel.format === 'shorts' ? 'Shorts 9:16' : 'Video Panjang 16:9'} · Target {effectiveChannel.durationSec} dtk
                </span>
              </div>
              {selectedItem.researchNotes && (
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {selectedItem.researchNotes}
                </p>
              )}
              {selectedItem.sources && selectedItem.sources.length > 0 && (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  {selectedItem.sources.slice(0, 4).map((src, i) => (
                    <a
                      key={i}
                      href={src.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span className="max-w-52 truncate">{src.title}</span>
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Opsi Judul CTR & SEO (8 Rekomendasi)
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                {onUpdateSettings && (
                  <AiProviderSelector
                    settings={settings}
                    taskKey="titles"
                    compact
                    onChange={(pid) => handleTaskProviderChange('titles', pid)}
                  />
                )}
                <button
                  type="button"
                  onClick={regenTitles}
                  disabled={busyStage === 'titles'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  {busyStage === 'titles' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>Regenerate</span>
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500 dark:text-slate-400">
                Judul Final (Dapat Diedit Manual)
              </label>
              <input
                type="text"
                value={pkg.selectedTitle}
                onChange={(e) =>
                  onSavePackage({
                    ...pkg,
                    selectedTitle: e.target.value,
                    updatedAt: new Date().toISOString(),
                  })
                }
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div className="space-y-2.5">
              {pkg.titles.map((t, idx) => {
                const selected = pkg.selectedTitle === t.title;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() =>
                      onSavePackage({
                        ...pkg,
                        selectedTitle: t.title,
                        updatedAt: new Date().toISOString(),
                      })
                    }
                    className={`w-full rounded-lg border p-3 text-left transition-colors ${
                      selected
                        ? 'border-rose-500 bg-rose-50/50 dark:border-rose-500 dark:bg-rose-950/30'
                        : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {t.title}
                      </p>
                      {selected && <Check className="h-4 w-4 text-rose-600 shrink-0" />}
                    </div>
                    <p className="mt-1 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                      CTR {t.ctrScore}/100 · SEO {t.seoScore}/100
                    </p>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{t.reason}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                3 Variasi Hook (5–15 Detik)
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                {onUpdateSettings && (
                  <AiProviderSelector
                    settings={settings}
                    taskKey="titles"
                    compact
                    onChange={(pid) => handleTaskProviderChange('titles', pid)}
                  />
                )}
                <button
                  type="button"
                  onClick={regenHooks}
                  disabled={busyStage === 'hooks'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  {busyStage === 'hooks' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>Regenerate</span>
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {pkg.hooks.map((h, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() =>
                    onSavePackage({
                      ...pkg,
                      selectedHookIndex: idx,
                      updatedAt: new Date().toISOString(),
                    })
                  }
                  className={`w-full rounded-lg border p-3.5 text-left transition-colors ${
                    pkg.selectedHookIndex === idx
                      ? 'border-rose-500 bg-rose-50/50 dark:border-rose-500 dark:bg-rose-950/30'
                      : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    {h.label} · {h.durationSec} dtk
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    "{h.text}"
                  </p>
                </button>
              ))}
            </div>
          </div>
          </div>
        </div>
      )}

      {activeTab === 'naskah' && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="space-y-3 border-b border-slate-200 pb-4 dark:border-slate-800">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0">
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Naskah Narasi (Hook → Isi → CTA)
                </h3>
                <p className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                  Total: {totalWords} kata · Estimasi bicara ~{estDurationSec} detik (±150 kata/menit)
                </p>
              </div>
              {onUpdateSettings && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <AiProviderSelector
                    settings={settings}
                    taskKey="script"
                    compact
                    onChange={(pid) => handleTaskProviderChange('script', pid)}
                  />
                  <select
                    aria-label="Mesin TTS Naskah"
                    value={settings.ttsEngine || 'gemini'}
                    onChange={(e) =>
                      onUpdateSettings({
                        ...settings,
                        ttsEngine: e.target.value as TtsEngineId,
                      })
                    }
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <option value="gemini">TTS: Gemini AI</option>
                    <option value="kokoro_js">TTS: Kokoro JS (Lokal Browser)</option>
                    <option value="edge_tts">TTS: Edge Neural (Gratis)</option>
                    <option value="python">TTS: Mesin Python</option>
                    <option value="external">TTS: Server Eksternal</option>
                  </select>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-2">
                {pkg.scenes.length > 0 && (
                  <button
                    type="button"
                    onClick={syncScriptNarrationToScenes}
                    disabled={busyStage !== null}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-rose-600" />
                    <span>Isi Narasi ke Scene</span>
                  </button>
                )}
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap">
                  <Upload className="h-3.5 w-3.5 text-rose-600" />
                  <span>Upload File Naskah</span>
                  <input
                    type="file"
                    accept=".txt,.md,.srt,.vtt"
                    aria-label="Upload File Naskah Eksternal"
                    className="sr-only"
                    onChange={async (e) => {
                      const file = e.target.files?.[0] || null;
                      e.target.value = '';
                      if (!file) return;
                      const check = validateMediaFile(file, 'script');
                      if (!check.ok) {
                        onNotify('error', 'Upload Naskah Gagal', check.error);
                        return;
                      }
                      try {
                        const raw = await file.text();
                        const parsed = parseExternalScriptText(raw);
                        if (parsed.segments.length === 0) {
                          onNotify('error', 'Isi Naskah Kosong', `Tidak ada teks pada "${file.name}".`);
                          return;
                        }
                        onSavePackage({
                          ...pkg,
                          script: { segments: parsed.segments },
                          updatedAt: new Date().toISOString(),
                        });
                        onNotify(
                          'success',
                          'File Naskah Diimpor',
                          `${parsed.segments.length} segmen dari "${file.name}" dimuat ke Naskah.`
                        );
                      } catch (err: any) {
                        onNotify('error', 'Gagal membaca file naskah', err?.message);
                      }
                    }}
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={regenFullScript}
                  disabled={busyStage === 'script'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  {busyStage === 'script' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>Regenerate Seluruh Naskah</span>
                </button>
                <button
                  type="button"
                  onClick={() => generateVoiceOverFromScript()}
                  disabled={busyStage !== null || pkg.script.segments.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
                >
                  {busyStage === 'script-tts' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                  <span>Generate Audio dari Naskah</span>
                </button>
              </div>
            </div>
          </div>

          {pkg.audio?.fullAudioUrl && (
            <div className="flex flex-col gap-3 rounded-lg bg-slate-50 p-3 sm:flex-row sm:items-center sm:justify-between dark:bg-slate-800/60">
              <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                  Audio Narasi Naskah:
                </span>
                <audio controls src={pkg.audio.fullAudioUrl} className="h-8 w-full sm:max-w-md" />
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <a
                  href={pkg.audio.fullAudioUrl}
                  download="narasi-naskah.wav"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Unduh WAV</span>
                </a>
                <button
                  type="button"
                  onClick={() => setActiveTab('audio')}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                >
                  <span>Buka Audio & Musik</span>
                </button>
              </div>
            </div>
          )}

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {pkg.script.segments.map((seg, idx) => (
              <div
                key={seg.id || idx}
                className="space-y-2.5 py-4 first:pt-1 last:pb-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                    {seg.type} · {seg.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => regenSingleSegment(idx)}
                    disabled={busyStage === `seg-${idx}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                  >
                    {busyStage === `seg-${idx}` ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    <span>Regenerate Bagian Ini</span>
                  </button>
                </div>
                <textarea
                  rows={4}
                  value={seg.narration}
                  onChange={(e) => {
                    const nextSegs = pkg.script.segments.map((s, i) =>
                      i === idx ? { ...s, narration: e.target.value } : s
                    );
                    onSavePackage({
                      ...pkg,
                      script: { segments: nextSegs },
                      updatedAt: new Date().toISOString(),
                    });
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm leading-relaxed text-slate-900 focus:border-rose-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'metadata' && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-4 dark:border-slate-800">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Metadata SEO YouTube & Caption Promosi Pendek
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              {onUpdateSettings && (
                <AiProviderSelector
                  settings={settings}
                  taskKey="metadata"
                  compact
                  onChange={(pid) => handleTaskProviderChange('metadata', pid)}
                />
              )}
              <button
                type="button"
                onClick={regenMetadata}
                disabled={busyStage === 'metadata'}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {busyStage === 'metadata' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>Regenerate</span>
              </button>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3">
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Deskripsi YouTube
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(pkg.metadata.description);
                      onNotify('info', 'Deskripsi disalin');
                    }}
                    className="inline-flex items-center gap-1 text-xs text-rose-600 dark:text-rose-400"
                  >
                    <Copy className="h-3 w-3" />
                    <span>Salin</span>
                  </button>
                </div>
                <textarea
                  rows={6}
                  value={pkg.metadata.description}
                  onChange={(e) =>
                    onSavePackage({
                      ...pkg,
                      metadata: { ...pkg.metadata, description: e.target.value },
                      updatedAt: new Date().toISOString(),
                    })
                  }
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Tag Kata Kunci (Pisahkan Koma)
                </label>
                <input
                  type="text"
                  value={pkg.metadata.tags.join(', ')}
                  onChange={(e) =>
                    onSavePackage({
                      ...pkg,
                      metadata: {
                        ...pkg.metadata,
                        tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean),
                      },
                      updatedAt: new Date().toISOString(),
                    })
                  }
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Caption Promosi Shorts / Reels / TikTok
                </label>
                <textarea
                  rows={3}
                  value={pkg.shortCaption}
                  onChange={(e) =>
                    onSavePackage({
                      ...pkg,
                      shortCaption: e.target.value,
                      updatedAt: new Date().toISOString(),
                    })
                  }
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Komentar Tersemat (Pinned Comment)
                </label>
                <textarea
                  rows={2}
                  value={pkg.metadata.pinnedComment}
                  onChange={(e) =>
                    onSavePackage({
                      ...pkg,
                      metadata: { ...pkg.metadata, pinnedComment: e.target.value },
                      updatedAt: new Date().toISOString(),
                    })
                  }
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Chapter / Timestamp
                </label>
                <div className="space-y-1 rounded-lg bg-slate-50 p-3 font-mono text-xs dark:bg-slate-800/50">
                  {pkg.metadata.chapters.map((c, i) => (
                    <p key={i} className="text-slate-700 dark:text-slate-200">
                      {c.timestamp} — {c.title}
                    </p>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {(activeTab === 'thumbnail' ||
        activeTab === 'storyboard' ||
        activeTab === 'audio' ||
        activeTab === 'subtitle') && (
        <MediaAndSubtitleTabs
          tab={activeTab}
          pkg={pkg}
          channel={effectiveChannel}
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onUpdatePackage={(next) => onSavePackage(next)}
          onNotify={onNotify}
        />
      )}

      {activeTab === 'preview' && (
        <div className="space-y-5">
          <VideoSlideshowPreview
            title={pkg.selectedTitle}
            scenes={pkg.scenes}
            scriptSegments={pkg.script.segments}
            fullAudioUrl={pkg.audio?.fullAudioUrl}
            bgmAudioUrl={pkg.audio?.bgmAudioUrl}
            bgmTitle={pkg.audio?.bgmTitle}
            onUpdateScenes={(nextScenes) =>
              onSavePackage({
                ...pkg,
                scenes: nextScenes,
                subtitles: {
                  ...pkg.subtitles,
                  srt: generateSRTFromScenes(nextScenes),
                  vtt: generateVTTFromScenes(nextScenes),
                },
                updatedAt: new Date().toISOString(),
              })
            }
            onNotify={onNotify}
          />
          <Mp4VideoAssembler
            pkg={pkg}
            channel={effectiveChannel}
            renderedMp4={renderedMp4}
            onRenderedMp4={setRenderedMp4}
            onNotify={onNotify}
          />
        </div>
      )}

      {(activeTab === 'quality' || activeTab === 'export') && (
        <QualityAndExportTabs
          tab={activeTab}
          pkg={pkg}
          channel={effectiveChannel}
          settings={settings}
          renderedMp4={renderedMp4}
          onRenderedMp4={setRenderedMp4}
          onUpdateSettings={onUpdateSettings}
          onUpdatePackage={(next) => onSavePackage(next)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
