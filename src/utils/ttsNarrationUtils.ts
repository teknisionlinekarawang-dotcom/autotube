import type { AppSettings, Scene, ScriptSegment, TtsEngineId } from '../types';

export type PythonTtsLang = 'auto' | 'id' | 'en' | 'ms' | 'ar' | 'ja' | 'ko';

export type KokoroDtype = 'q8' | 'q4' | 'fp32';

export interface ResolvedTtsEngine {
  engine: TtsEngineId;
  label: string;
  modelLabel: string;
  lang: Exclude<PythonTtsLang, 'auto'>;
  kokoroVoice?: string;
  kokoroDtype?: KokoroDtype;
  edgeVoice?: string;
  externalBaseUrl?: string;
  externalApiKey?: string;
  externalModel?: string;
  externalVoice?: string;
}

export const TTS_ENGINE_LABELS: Record<TtsEngineId, string> = {
  gemini: 'Gemini AI TTS',
  kokoro_js: 'Kokoro JS (Lokal Browser WASM/WebGPU)',
  edge_tts: 'Edge Neural TTS (Multi-Bahasa · Tanpa API Key)',
  python: 'Mesin Python TTS (Python 3 + FFmpeg)',
  external: 'Server TTS Eksternal (OpenAI / Kokoro / Piper)',
};

export const KOKORO_VOICE_OPTIONS = [
  { id: 'auto', label: 'Otomatis Ikuti Pilihan Suara' },
  { id: 'af_heart', label: 'af_heart (Wanita · Hangat & Jelas)' },
  { id: 'af_bella', label: 'af_bella (Wanita · Ekspresif)' },
  { id: 'af_kore', label: 'af_kore (Wanita · Tegas)' },
  { id: 'af_nicole', label: 'af_nicole (Wanita · Halus)' },
  { id: 'af_sarah', label: 'af_sarah (Wanita · Dokumenter)' },
  { id: 'am_michael', label: 'am_michael (Pria · Narator)' },
  { id: 'am_adam', label: 'am_adam (Pria · Berat)' },
  { id: 'am_fenrir', label: 'am_fenrir (Pria · Dramatis)' },
  { id: 'am_puck', label: 'am_puck (Pria · Enerjik)' },
  { id: 'bf_emma', label: 'bf_emma (Inggris UK · Wanita)' },
  { id: 'bm_george', label: 'bm_george (Inggris UK · Pria)' },
] as const;

export function mapVoiceToKokoroId(
  voiceName?: string,
  preferredKokoroVoice?: string
): string {
  const pref = String(preferredKokoroVoice || '').trim();
  if (pref && pref !== 'auto') return pref;

  const lower = String(voiceName || '').trim().toLowerCase();
  if (lower === 'kore') return 'af_kore';
  if (lower === 'puck') return 'am_puck';
  if (lower === 'charon') return 'bm_george';
  if (lower === 'fenrir') return 'am_fenrir';
  if (lower === 'zephyr') return 'af_heart';
  if (lower.startsWith('af_') || lower.startsWith('am_') || lower.startsWith('bf_') || lower.startsWith('bm_')) {
    return lower;
  }
  return 'af_heart';
}

export function mapVoiceToEdgeVoice(
  lang: Exclude<PythonTtsLang, 'auto'>,
  voiceName?: string
): string {
  const lower = String(voiceName || '').trim().toLowerCase();
  const isMale = lower === 'puck' || lower === 'charon' || lower === 'fenrir';

  switch (lang) {
    case 'en':
      return isMale ? 'en-US-GuyNeural' : 'en-US-AriaNeural';
    case 'ms':
      return isMale ? 'ms-MY-OsmanNeural' : 'ms-MY-YasminNeural';
    case 'ar':
      return isMale ? 'ar-SA-HamedNeural' : 'ar-SA-ZariyahNeural';
    case 'ja':
      return isMale ? 'ja-JP-KeitaNeural' : 'ja-JP-NanamiNeural';
    case 'ko':
      return isMale ? 'ko-KR-InJoonNeural' : 'ko-KR-SunHiNeural';
    case 'id':
    default:
      return isMale ? 'id-ID-ArdiNeural' : 'id-ID-GadisNeural';
  }
}

export function mapSpeedToFactor(speed?: string): number {
  if (speed === 'lambat') return 0.85;
  if (speed === 'cepat') return 1.16;
  return 1.0;
}

export function mapChannelLanguageToTtsLang(
  channelLanguage?: string | null,
  preferredLang: PythonTtsLang = 'auto'
): Exclude<PythonTtsLang, 'auto'> {
  if (preferredLang && preferredLang !== 'auto') {
    return preferredLang;
  }
  const lower = String(channelLanguage || '').trim().toLowerCase();
  if (!lower) return 'id';
  if (lower.includes('inggris') || lower.includes('english') || lower === 'en') return 'en';
  if (lower.includes('melayu') || lower.includes('malay') || lower === 'ms') return 'ms';
  if (lower.includes('arab') || lower === 'ar') return 'ar';
  if (lower.includes('jepang') || lower.includes('japan') || lower === 'ja') return 'ja';
  if (lower.includes('korea') || lower === 'ko') return 'ko';
  return 'id';
}

export function cleanNarrationForSpeech(rawText: string): string {
  return String(rawText || '')
    .replace(/\r\n/g, '\n')
    // Strip stage cues written inside square brackets like [SFX: ...] or [Musik masuk]
    .replace(/\[[^\]]{1,80}\]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildNarrationFromScript(
  segments: ScriptSegment[],
  options?: {
    segmentIndex?: number;
    cleanStageDirections?: boolean;
  }
): string {
  if (!Array.isArray(segments) || segments.length === 0) return '';
  const targetSegments =
    typeof options?.segmentIndex === 'number' &&
    options.segmentIndex >= 0 &&
    options.segmentIndex < segments.length
      ? [segments[options.segmentIndex]]
      : segments;

  const cleanMode = options?.cleanStageDirections !== false;
  return targetSegments
    .map((seg) => (cleanMode ? cleanNarrationForSpeech(seg.narration) : String(seg.narration || '').trim()))
    .filter(Boolean)
    .join('\n\n');
}

export function buildNarrationFromScenes(scenes: Scene[]): string {
  if (!Array.isArray(scenes) || scenes.length === 0) return '';
  return scenes
    .map((sc) => cleanNarrationForSpeech(sc.narration))
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Mengisi / menyelaraskan narasi tiap scene storyboard berdasarkan Naskah (script.segments)
 * yang sudah dibuat agar audio per scene & subtitle sinkron dengan versi terbaru naskah.
 */
export function alignScriptSegmentsToScenes(
  segments: ScriptSegment[],
  scenes: Scene[]
): Scene[] {
  if (!Array.isArray(scenes) || scenes.length === 0) return [];
  const fullNarration = buildNarrationFromScript(segments, { cleanStageDirections: true });
  if (!fullNarration) return scenes;

  // Split by sentences first so each scene gets coherent spoken lines
  const sentences = fullNarration
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length === 0) return scenes;

  const sceneCount = scenes.length;

  // If fewer sentences than scenes, split across words proportionally
  if (sentences.length < sceneCount) {
    const words = fullNarration.split(/\s+/).filter(Boolean);
    const totalWords = words.length;
    if (totalWords === 0) return scenes;

    let cursor = 0;
    return scenes.map((sc, idx) => {
      const remainingScenes = sceneCount - idx;
      const remainingWords = totalWords - cursor;
      const take =
        idx === sceneCount - 1
          ? remainingWords
          : Math.max(1, Math.round(remainingWords / remainingScenes));
      const slice = words.slice(cursor, cursor + take).join(' ').trim();
      cursor += take;
      return slice ? { ...sc, narration: slice } : sc;
    });
  }

  // Distribute sentences across scenes by scene duration weight (or evenly)
  const totalWeight = scenes.reduce((acc, s) => acc + Math.max(1, s.durationSec || 6), 0);
  let sentCursor = 0;

  return scenes.map((sc, idx) => {
    if (idx === sceneCount - 1) {
      const rest = sentences.slice(sentCursor).join(' ').trim();
      return rest ? { ...sc, narration: rest } : sc;
    }

    const remainingScenes = sceneCount - idx - 1;
    const maxAllowedCursor = sentences.length - remainingScenes;
    const weightRatio = Math.max(1, sc.durationSec || 6) / Math.max(1, totalWeight);
    const idealCount = Math.max(1, Math.round(sentences.length * weightRatio));
    const endIdx = Math.min(maxAllowedCursor, Math.max(sentCursor + 1, sentCursor + idealCount));

    const chunk = sentences.slice(sentCursor, endIdx).join(' ').trim();
    sentCursor = endIdx;
    return chunk ? { ...sc, narration: chunk } : sc;
  });
}

export function resolveTtsEngineConfig(
  settings: AppSettings,
  channelLanguage?: string | null,
  overrideEngine?: TtsEngineId
): ResolvedTtsEngine {
  const requestedEngine: TtsEngineId = overrideEngine || settings.ttsEngine || 'gemini';
  const lang = mapChannelLanguageToTtsLang(channelLanguage, settings.pythonTtsLang || 'auto');

  if (requestedEngine === 'kokoro_js') {
    const dtype: KokoroDtype = settings.kokoroDtype || 'q8';
    const kokoroVoice = mapVoiceToKokoroId('Kore', settings.kokoroVoice);
    return {
      engine: 'kokoro_js',
      label: TTS_ENGINE_LABELS.kokoro_js,
      modelLabel: `Kokoro-82M (${dtype} · ${kokoroVoice})`,
      lang,
      kokoroVoice,
      kokoroDtype: dtype,
    };
  }

  if (requestedEngine === 'edge_tts') {
    const edgeVoice = mapVoiceToEdgeVoice(lang, 'Kore');
    return {
      engine: 'edge_tts',
      label: TTS_ENGINE_LABELS.edge_tts,
      modelLabel: `Edge Neural (${edgeVoice})`,
      lang,
      edgeVoice,
    };
  }

  if (requestedEngine === 'python') {
    return {
      engine: 'python',
      label: TTS_ENGINE_LABELS.python,
      modelLabel: `python-tts (${lang})`,
      lang,
    };
  }

  if (requestedEngine === 'external') {
    const model = settings.externalTtsModel?.trim() || 'tts-1';
    return {
      engine: 'external',
      label: TTS_ENGINE_LABELS.external,
      modelLabel: model,
      lang,
      externalBaseUrl: settings.externalTtsBaseUrl?.trim() || '',
      externalApiKey: settings.externalTtsApiKey?.trim() || '',
      externalModel: model,
      externalVoice: settings.externalTtsVoice?.trim() || '',
    };
  }

  return {
    engine: 'gemini',
    label: TTS_ENGINE_LABELS.gemini,
    modelLabel: settings.ttsModel || 'gemini-2.5-flash-preview-tts',
    lang,
  };
}
