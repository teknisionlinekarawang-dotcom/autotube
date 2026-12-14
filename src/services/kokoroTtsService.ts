import {
  cleanNarrationForSpeech,
  mapSpeedToFactor,
  mapVoiceToKokoroId,
  type KokoroDtype,
} from '../utils/ttsNarrationUtils';
import {
  encodeFloat32PcmToWavDataUrl,
  splitSpeechSentences,
} from '../utils/wavEncoder';

const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

export interface KokoroSynthesisProgress {
  stage: 'loading_model' | 'synthesizing' | 'encoding';
  message: string;
  progressPct?: number;
}

type KokoroInstance = Awaited<ReturnType<typeof import('kokoro-js')['KokoroTTS']['from_pretrained']>>;

const cachedInstances = new Map<string, Promise<KokoroInstance>>();

async function detectPreferredDevice(): Promise<'webgpu' | 'wasm'> {
  if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
    try {
      const adapter = await (navigator as any).gpu?.requestAdapter?.();
      if (adapter) return 'webgpu';
    } catch {
      // fall back to wasm
    }
  }
  return 'wasm';
}

async function getKokoroInstance(
  dtype: KokoroDtype,
  onProgress?: (p: KokoroSynthesisProgress) => void
): Promise<KokoroInstance> {
  const preferredDevice = await detectPreferredDevice();
  const effectiveDtype: KokoroDtype =
    preferredDevice === 'webgpu' && dtype !== 'fp32' ? 'fp32' : dtype;
  const cacheKey = `${effectiveDtype}:${preferredDevice}`;

  const existing = cachedInstances.get(cacheKey);
  if (existing) return existing;

  const loaderPromise = (async () => {
    const { KokoroTTS } = await import('kokoro-js');

    const loadWithDevice = async (device: 'webgpu' | 'wasm', modelDtype: KokoroDtype) => {
      return KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
        dtype: modelDtype,
        device,
        progress_callback: (info: any) => {
          if (!onProgress) return;
          const pct =
            typeof info?.progress === 'number'
              ? Math.max(0, Math.min(100, Math.round(info.progress)))
              : undefined;
          const statusLabel =
            info?.status === 'progress' && typeof pct === 'number'
              ? `Mengunduh model Kokoro JS (${pct}%)...`
              : 'Memuat mesin neural Kokoro JS ke memori browser...';
          onProgress({
            stage: 'loading_model',
            message: statusLabel,
            progressPct: pct,
          });
        },
      });
    };

    try {
      return await loadWithDevice(preferredDevice, effectiveDtype);
    } catch (firstErr) {
      if (preferredDevice !== 'wasm') {
        return await loadWithDevice('wasm', dtype);
      }
      throw firstErr;
    }
  })();

  cachedInstances.set(cacheKey, loaderPromise);
  try {
    return await loaderPromise;
  } catch (err) {
    cachedInstances.delete(cacheKey);
    throw err;
  }
}

export async function synthesizeWithKokoroJs(opts: {
  text: string;
  voiceName?: string;
  preferredKokoroVoice?: string;
  speed?: 'lambat' | 'normal' | 'cepat';
  dtype?: KokoroDtype;
  onProgress?: (p: KokoroSynthesisProgress) => void;
}): Promise<{
  audioUrl: string;
  voiceUsed: string;
  chunksCount: number;
  sampleRate: number;
}> {
  const cleaned = cleanNarrationForSpeech(opts.text);
  if (!cleaned) {
    throw new Error('Teks narasi untuk Kokoro JS tidak boleh kosong.');
  }

  const dtype: KokoroDtype = opts.dtype || 'q8';
  const voiceUsed = mapVoiceToKokoroId(opts.voiceName, opts.preferredKokoroVoice);
  const speedFactor = mapSpeedToFactor(opts.speed);

  opts.onProgress?.({
    stage: 'loading_model',
    message: `Menyiapkan Kokoro JS (${dtype})...`,
    progressPct: 5,
  });

  const tts = await getKokoroInstance(dtype, opts.onProgress);
  const chunks = splitSpeechSentences(cleaned, 200);
  if (chunks.length === 0) {
    throw new Error('Tidak ada kalimat valid yang dapat disintesis oleh Kokoro JS.');
  }

  const pcmChunks: Float32Array[] = [];
  let sampleRate = 24000;

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    opts.onProgress?.({
      stage: 'synthesizing',
      message: `Kokoro JS menghasilkan suara (${i + 1}/${chunks.length})...`,
      progressPct: Math.round(((i + 0.5) / chunks.length) * 100),
    });

    const rawAudio = await tts.generate(chunk, {
      voice: voiceUsed as any,
      speed: speedFactor,
    });

    if (rawAudio?.sampling_rate) {
      sampleRate = rawAudio.sampling_rate;
    }
    if (rawAudio?.audio && rawAudio.audio.length > 0) {
      pcmChunks.push(rawAudio.audio);
    }
  }

  if (pcmChunks.length === 0) {
    throw new Error('Kokoro JS tidak menghasilkan data audio.');
  }

  opts.onProgress?.({
    stage: 'encoding',
    message: 'Mengemas audio Kokoro JS ke format WAV...',
    progressPct: 98,
  });

  const audioUrl = encodeFloat32PcmToWavDataUrl(pcmChunks, sampleRate, 0.14);
  return {
    audioUrl,
    voiceUsed,
    chunksCount: pcmChunks.length,
    sampleRate,
  };
}
