import type {
  AiTaskKey,
  AppSettings,
  CalendarItem,
  ChannelProfile,
  FactCheckResult,
  GroundingSource,
  HookOption,
  MusicSuggestion,
  PerformanceEntry,
  RiskCheckResult,
  Scene,
  ScriptSegment,
  ThumbnailConcept,
  TitleOption,
  TtsEngineId,
  VideoFormat,
  VideoMetadata,
} from '../types';
import {
  resolveActiveExternalProvider,
  resolveBuiltinAgentSelection,
  resolveEffectiveSettings,
  resolveVideoProviderSelection,
  resolveVoiceAgentProviderSelection,
  type ActiveExternalProviderPayload,
} from '../utils/aiProviderResolution';
import {
  pickSmartImageModel,
  resolveSmartTaskExecutionPlan,
  shouldFallbackToClientKokoro,
} from '../utils/aiFallbackPlanner';
import { resolveTtsEngineConfig } from '../utils/ttsNarrationUtils';
import {
  synthesizeWithKokoroJs,
  type KokoroSynthesisProgress,
} from './kokoroTtsService';
import { parseModelsPayload } from '../utils/modelDiscovery';
import {
  AsyncPacedQueue,
  chunkPlanDays,
  computeRetryDelayMs,
  isTransientAiError,
  sleepMs,
} from '../utils/aiRequestQueue';
import { extractJsonFromModelText } from '../lib/externalAiProxy';
import {
  ANALYTICS_OPTIMIZE_SCHEMA,
  buildSystemInstruction,
  CALENDAR_PLAN_SCHEMA,
  CHANNEL_AUTOFILL_SCHEMA,
  CUSTOM_VIDEO_BRIEF_SCHEMA,
  FACT_CHECK_SCHEMA,
  HOOKS_SCHEMA,
  METADATA_SCHEMA,
  REPURPOSE_SCHEMA,
  RISK_CHECK_SCHEMA,
  SCRIPT_SCHEMA,
  SINGLE_SCENE_SCHEMA,
  SINGLE_SEGMENT_SCHEMA,
  STORYBOARD_SCHEMA,
  SUBTITLE_TRANSLATE_SCHEMA,
  THUMBNAILS_SCHEMA,
  TITLES_SCHEMA,
} from '../prompts/systemPrompts';

export type { ActiveExternalProviderPayload };
export { resolveActiveExternalProvider, resolveEffectiveSettings };

export interface AiFallbackEvent {
  taskLabel?: string;
  fromModel: string;
  toModel: string;
}

type FallbackListener = (event: AiFallbackEvent) => void;
const fallbackListeners = new Set<FallbackListener>();

export function subscribeAiFallbackNotice(listener: FallbackListener): () => void {
  fallbackListeners.add(listener);
  return () => {
    fallbackListeners.delete(listener);
  };
}

function emitFallbackIfUsed(
  res: { fallbackUsed?: boolean; fallbackFrom?: string; modelUsed?: string; providerUsed?: string; engineUsed?: string } | undefined,
  taskLabel?: string
) {
  if (!res?.fallbackUsed) return;
  const toModel =
    res.engineUsed === 'python'
      ? 'Mesin Python TTS'
      : res.providerUsed || res.modelUsed || 'Model Cadangan';
  const fromModel = res.fallbackFrom || 'Model Utama';
  fallbackListeners.forEach((fn) => {
    try {
      fn({ taskLabel, fromModel, toModel });
    } catch {
      // ignore
    }
  });
}

// Client-side sequential queues prevent flooding the LLM or media backend when
// multi-step pipelines or rapid clicks trigger back-to-back requests.
const aiTextQueue = new AsyncPacedQueue({ maxConcurrency: 1, minIntervalMs: 1100 });
const aiMediaQueue = new AsyncPacedQueue({ maxConcurrency: 1, minIntervalMs: 900 });

function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return (
      u.hostname === 'localhost' ||
      u.hostname === '127.0.0.1' ||
      u.hostname === '0.0.0.0'
    );
  } catch {
    return false;
  }
}

function isLocalBrowserHost(): boolean {
  if (typeof window === 'undefined') return true;
  const h = window.location.hostname;
  return h === 'localhost' || h === '127.0.0.1';
}

function normalizeClientBaseUrl(rawUrl: string): string {
  return rawUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/models$/i, '');
}

function convertSchemaForPrompt(schema: any): any {
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'type' && typeof v === 'string') {
      out.type = v.toLowerCase();
    } else if (k === 'properties' && v && typeof v === 'object') {
      const next: Record<string, any> = {};
      for (const [pk, pv] of Object.entries(v)) {
        next[pk] = convertSchemaForPrompt(pv);
      }
      out.properties = next;
    } else if (k === 'items' && v && typeof v === 'object') {
      out.items = convertSchemaForPrompt(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

async function callLocalOllamaDirect<T>(opts: {
  provider: ActiveExternalProviderPayload;
  systemInstruction?: string;
  prompt: string;
  responseSchema: unknown;
  temperature?: number;
}): Promise<T> {
  const baseUrl = normalizeClientBaseUrl(opts.provider.baseUrl);
  const schema = convertSchemaForPrompt(opts.responseSchema);
  const strictSystem = [
    opts.systemInstruction || 'Kamu adalah asisten perencana konten YouTube profesional.',
    'ATURAN OUTPUT WAJIB: Kembalikan HANYA JSON valid (tanpa teks lain, tanpa blok <think>) sesuai skema JSON berikut:',
    JSON.stringify(schema),
  ].join('\n\n');

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.provider.apiKey.trim()) {
    headers.Authorization = `Bearer ${opts.provider.apiKey.trim()}`;
  }

  const sendAttempt = async (useJsonFormat: boolean): Promise<T> => {
    const payload: Record<string, any> = {
      model: opts.provider.modelId,
      messages: [
        { role: 'system', content: strictSystem },
        { role: 'user', content: opts.prompt },
      ],
      temperature: opts.temperature ?? 0.7,
      max_tokens: 8192,
    };
    if (useJsonFormat) {
      payload.response_format = { type: 'json_object' };
    }

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(240_000),
    });
    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      // ignore
    }
    if (!res.ok) {
      const err = new Error(
        parsed?.error?.message || parsed?.message || text || `HTTP ${res.status}`
      ) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    const msgObj = parsed?.choices?.[0]?.message;
    const content = typeof msgObj?.content === 'string' ? msgObj.content : '';
    const reasoning = typeof msgObj?.reasoning_content === 'string' ? msgObj.reasoning_content : '';
    if (!content.trim() && !reasoning.trim()) {
      throw new Error('Model lokal tidak mengembalikan respons teks.');
    }
    return extractJsonFromModelText(content, reasoning) as T;
  };

  try {
    return await sendAttempt(true);
  } catch (err: any) {
    if (err instanceof TypeError || String(err?.message || '').includes('Failed to fetch')) {
      throw new Error(
        `Browser tidak dapat menjangkau endpoint lokal (${baseUrl}). Jika menggunakan Ollama dari cloud preview, jalankan Ollama dengan OLLAMA_ORIGINS="*" ollama serve agar CORS diizinkan.`
      );
    }
    const lower = String(err?.message || '').toLowerCase();
    if (
      err?.status === 400 ||
      err?.status === 422 ||
      lower.includes('response_format') ||
      lower.includes('tidak berformat json') ||
      lower.includes('respons teks')
    ) {
      return await sendAttempt(false);
    }
    throw err;
  }
}

async function postJson<T>(
  url: string,
  body: unknown,
  options: { timeoutMs?: number; maxRetries?: number } = {}
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 300_000;
  const maxRetries = options.maxRetries ?? 2;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const error = new Error(data?.error || `Permintaan AI gagal (${res.status})`) as Error & {
          status?: number;
        };
        error.status = res.status;
        throw error;
      }
      return data as T;
    } catch (err) {
      lastError = err;
      if (!isTransientAiError(err) || attempt === maxRetries) {
        throw err;
      }
      const delay = computeRetryDelayMs(attempt, 2000);
      await sleepMs(delay);
    }
  }
  throw lastError;
}

async function generateStructuredJson<T>(opts: {
  settings: AppSettings;
  taskKey?: AiTaskKey;
  providerOverrideId?: string;
  systemInstruction?: string;
  prompt: string;
  responseSchema: unknown;
  useSearchGrounding?: boolean;
  searchQuery?: string;
  temperatureOverride?: number;
}): Promise<{ data: T; groundingSources: GroundingSource[] }> {
  return aiTextQueue.enqueue(async () => {
    const plan = resolveSmartTaskExecutionPlan(
      opts.settings,
      opts.taskKey,
      opts.providerOverrideId
    );
    const effectiveSettings = plan.effectiveSettings;
    const externalProvider = plan.activeExternalProvider;
    const enableAutoFallback = opts.settings.enableAutoFallback !== false;

    // If user configured local Ollama/LM Studio while previewing from hosted cloud domain,
    // route directly from browser to user's localhost, and fall back to cloud/server AI if local fails.
    if (
      externalProvider &&
      isLoopbackUrl(externalProvider.baseUrl) &&
      !isLocalBrowserHost()
    ) {
      try {
        const data = await callLocalOllamaDirect<T>({
          provider: externalProvider,
          systemInstruction: opts.systemInstruction,
          prompt: opts.prompt,
          responseSchema: opts.responseSchema,
          temperature: opts.temperatureOverride ?? effectiveSettings.temperature,
        });
        return { data, groundingSources: [] };
      } catch (localErr) {
        if (!enableAutoFallback) {
          throw localErr;
        }
        const serverCandidates = plan.fallbackCandidates.filter(
          (c) => !(c.providerType === 'external' && c.externalProvider?.baseUrl === externalProvider.baseUrl)
        );
        const fallbackRes = await postJson<{
          data: T;
          groundingSources: GroundingSource[];
          modelUsed?: string;
          providerUsed?: string;
        }>('/api/ai/generate-json', {
          model: effectiveSettings.textModel,
          systemInstruction: opts.systemInstruction,
          prompt: opts.prompt,
          responseSchema: opts.responseSchema,
          temperature: opts.temperatureOverride ?? effectiveSettings.temperature,
          useSearchGrounding: opts.useSearchGrounding ?? false,
          searchQuery: opts.searchQuery,
          useBuiltinAgent: true,
          builtinModelId: plan.builtinModelId,
          enableAutoFallback: true,
          fallbackCandidates: serverCandidates,
        });
        emitFallbackIfUsed(
          {
            fallbackUsed: true,
            fallbackFrom: `${externalProvider.name} (${externalProvider.modelId})`,
            modelUsed: fallbackRes.modelUsed,
            providerUsed: fallbackRes.providerUsed,
          },
          opts.taskKey
        );
        return { data: fallbackRes.data, groundingSources: fallbackRes.groundingSources };
      }
    }

    const res = await postJson<{
      data: T;
      groundingSources: GroundingSource[];
      modelUsed?: string;
      providerUsed?: string;
      fallbackUsed?: boolean;
      fallbackFrom?: string;
    }>('/api/ai/generate-json', {
      model: effectiveSettings.textModel,
      systemInstruction: opts.systemInstruction,
      prompt: opts.prompt,
      responseSchema: opts.responseSchema,
      temperature: opts.temperatureOverride ?? effectiveSettings.temperature,
      useSearchGrounding: opts.useSearchGrounding ?? false,
      searchQuery: opts.searchQuery,
      externalProvider,
      useBuiltinAgent: plan.useBuiltinAgent,
      builtinModelId: plan.builtinModelId,
      enableAutoFallback,
      fallbackCandidates: plan.fallbackCandidates,
    });
    emitFallbackIfUsed(res, opts.taskKey);
    return { data: res.data, groundingSources: res.groundingSources };
  });
}

export const geminiService = {
  async getBuiltinAgentStatus(refresh = false): Promise<{
    configured: boolean;
    baseUrl: string;
    defaultModel: string;
    models: string[];
  }> {
    const res = await fetch(`/api/ai/builtin-agent/status${refresh ? '?refresh=1' : ''}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || 'Gagal memeriksa status AI Agent Bawaan.');
    }
    return data;
  },

  async testBuiltinAgent(modelId?: string): Promise<{
    ok: boolean;
    latencyMs: number;
    sampleReply: string;
    modelUsed: string;
  }> {
    return postJson('/api/ai/builtin-agent/test', { modelId });
  },
  async testExternalProvider(provider: {
    name?: string;
    baseUrl: string;
    apiKey?: string;
    modelId: string;
  }): Promise<{ ok: boolean; latencyMs: number; sampleReply: string }> {
    if (isLoopbackUrl(provider.baseUrl) && !isLocalBrowserHost()) {
      const baseUrl = normalizeClientBaseUrl(provider.baseUrl);
      const started = Date.now();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (provider.apiKey?.trim()) {
        headers.Authorization = `Bearer ${provider.apiKey.trim()}`;
      }
      try {
        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: provider.modelId,
            messages: [{ role: 'user', content: 'Jawab singkat satu kata: Siap' }],
            max_tokens: 24,
          }),
        });
        const latencyMs = Date.now() - started;
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(json?.error?.message || `HTTP ${res.status}`);
        }
        const reply = String(json?.choices?.[0]?.message?.content || 'Terhubung').trim();
        return { ok: true, latencyMs, sampleReply: reply.slice(0, 80) };
      } catch (err: any) {
        if (err instanceof TypeError || String(err?.message || '').includes('Failed to fetch')) {
          throw new Error(
            'Gagal mengakses endpoint lokal dari browser. Jalankan Ollama dengan OLLAMA_ORIGINS="*" ollama serve.'
          );
        }
        throw err;
      }
    }

    return postJson<{ ok: boolean; latencyMs: number; sampleReply: string }>(
      '/api/ai/external/test',
      provider
    );
  },

  async fetchExternalModels(baseUrl: string, apiKey?: string): Promise<string[]> {
    if (isLoopbackUrl(baseUrl) && !isLocalBrowserHost()) {
      const normalized = normalizeClientBaseUrl(baseUrl);
      const headers: Record<string, string> = {};
      if (apiKey?.trim()) {
        headers.Authorization = `Bearer ${apiKey.trim()}`;
      }
      try {
        const candidates = [`${normalized}/models`];
        if (!/\/v\d+$/i.test(normalized)) {
          candidates.push(`${normalized}/v1/models`);
        }
        let lastStatus = 0;
        for (const endpoint of candidates) {
          const res = await fetch(endpoint, { headers }).catch(() => null);
          if (res?.ok) {
            const data = await res.json().catch(() => null);
            const list = parseModelsPayload(data);
            if (list.length > 0) return list;
          } else if (res) {
            lastStatus = res.status;
          }
        }
        const rootUrl = normalized.replace(/\/v1$/i, '');
        const tagsRes = await fetch(`${rootUrl}/api/tags`).catch(() => null);
        if (tagsRes?.ok) {
          const tags = await tagsRes.json().catch(() => null);
          const list = parseModelsPayload(tags);
          if (list.length > 0) return list;
        }
        if (lastStatus >= 400) {
          throw new Error(`HTTP ${lastStatus}`);
        }
        return [];
      } catch (err: any) {
        if (err instanceof TypeError || String(err?.message || '').includes('Failed to fetch')) {
          throw new Error(
            'Gagal mengambil model lokal dari browser. Aktifkan OLLAMA_ORIGINS="*" pada Ollama lokal Anda.'
          );
        }
        throw err;
      }
    }

    const res = await postJson<{ models: string[] }>('/api/ai/external/models', {
      baseUrl,
      apiKey,
    });
    return res.models || [];
  },

  async autofillChannel(
    channelName: string,
    niche: string,
    language: string,
    settings: AppSettings,
    providerOverrideId?: string
  ): Promise<{
    subNiche: string;
    audience: string;
    styles: string[];
    tone: string;
    styleBible: string;
    voiceStyle: string;
  }> {
    const { data } = await generateStructuredJson<any>({
      settings,
      taskKey: 'channel',
      providerOverrideId,
      systemInstruction: `Kamu adalah konsultan strategi YouTube profesional berbahasa ${language || 'Indonesia'}.`,
      prompt: `Lengkapi profil channel YouTube berikut dalam bahasa ${language || 'Indonesia'}:
Nama Channel: ${channelName || '(Belum diisi)'}
Niche Utama: ${niche}

Buat:
- subNiche yang spesifik dan punya audiens loyal
- audience (usia, minat, karakter penonton)
- styles (pilih 2-4 dari: Edukasi, Storytelling, Fakta Unik, Misteri, Motivasi, Berita, Tutorial, Dokumenter, Analisis)
- tone narasi yang cocok
- styleBible visual yang sangat detail (gaya ilustrasi/sinematografi, palet warna hex, karakter jika ada, aturan wajib konsisten)
- voiceStyle untuk TTS`,
      responseSchema: CHANNEL_AUTOFILL_SCHEMA,
    });
    return data;
  },

  async generateContentCalendar(opts: {
    channel: ChannelProfile;
    days: 7 | 30;
    startDate: string;
    existingTitles: string[];
    settings: AppSettings;
    providerOverrideId?: string;
    onProgress?: (info: {
      currentBatch: number;
      totalBatches: number;
      completedDays: number;
      totalDays: number;
    }) => void;
  }): Promise<{
    pillars: string[];
    items: Omit<CalendarItem, 'id' | 'channelId' | 'status'>[];
    sources: GroundingSource[];
  }> {
    const {
      channel,
      days,
      startDate,
      existingTitles,
      settings,
      providerOverrideId,
      onProgress,
    } = opts;

    const normalizeComp = (val: string): 'rendah' | 'sedang' | 'tinggi' => {
      const lower = (val || '').toLowerCase();
      if (lower.includes('rendah') || lower.includes('low')) return 'rendah';
      if (lower.includes('tinggi') || lower.includes('high')) return 'tinggi';
      return 'sedang';
    };

    // Split large plans (e.g. 30 days) into staged sequential batches (10 days per call)
    // so output JSON stays well inside token limits and the LLM is never overwhelmed.
    const dayChunks = chunkPlanDays(days, 10);
    const baseDate = new Date(`${startDate}T00:00:00`);
    const accumulatedTitles = [...existingTitles];
    const allItems: Omit<CalendarItem, 'id' | 'channelId' | 'status'>[] = [];
    const pillarSet = new Set<string>();
    const sourceMap = new Map<string, GroundingSource>();

    for (let batchIdx = 0; batchIdx < dayChunks.length; batchIdx++) {
      const batchDays = dayChunks[batchIdx];
      const offsetDays = allItems.length;
      const chunkStart = new Date(baseDate);
      chunkStart.setDate(chunkStart.getDate() + offsetDays);
      const chunkStartDate = `${chunkStart.getFullYear()}-${String(chunkStart.getMonth() + 1).padStart(2, '0')}-${String(chunkStart.getDate()).padStart(2, '0')}`;

      onProgress?.({
        currentBatch: batchIdx + 1,
        totalBatches: dayChunks.length,
        completedDays: allItems.length,
        totalDays: days,
      });

      const prevList =
        accumulatedTitles.length > 0
          ? accumulatedTitles.slice(-45).join('\n- ')
          : '(Belum ada judul sebelumnya)';

      const { data, groundingSources } = await generateStructuredJson<{
        pillars: string[];
        items: Array<{
          theme: string;
          workingTitle: string;
          pillar: string;
          potentialReason: string;
          potentialScore: number;
          competition: string;
        }>;
      }>({
        settings,
        taskKey: 'calendar',
        providerOverrideId,
        useSearchGrounding: batchIdx === 0,
        searchQuery: `tren YouTube dan topik pencarian terbaru niche ${channel.niche} ${channel.subNiche} bahasa ${channel.language}`,
        systemInstruction: buildSystemInstruction(
          channel,
          'Riset tren & perencanaan kalender konten harian anti-duplikasi.'
        ),
        prompt: `Rencanakan tepat ${batchDays} ide video YouTube harian (1 video per hari mulai ${chunkStartDate}) untuk channel "${channel.name}"${dayChunks.length > 1 ? ` (Bagian ${batchIdx + 1} dari ${dayChunks.length})` : ''}.
Niche: ${channel.niche} / ${channel.subNiche}
Format: ${channel.format === 'shorts' ? 'YouTube Shorts 9:16' : 'Video Panjang 16:9'} (durasi target ${channel.durationSec} detik)
Gaya konten: ${channel.styles.join(', ')}

ATURAN WAJIB:
1. Kelompokkan semua ide ke dalam 3-5 content pillar yang bervariasi dan berurutan seimbang agar tidak monoton.
2. JANGAN mengulang atau membuat ide mirip dengan daftar judul yang sudah pernah direncanakan berikut:
- ${prevList}
3. Untuk setiap item berikan: theme, workingTitle (bahasa ${channel.language}), pillar, potentialReason (jelaskan tren atau peluang pencariannya), potentialScore (angka 55-98), dan competition ("rendah", "sedang", atau "tinggi").
4. Kembalikan tepat ${batchDays} elemen dalam array "items".`,
        responseSchema: CALENDAR_PLAN_SCHEMA,
      });

      for (const p of data.pillars || []) {
        if (p && p.trim()) pillarSet.add(p.trim());
      }
      for (const src of groundingSources || []) {
        if (src?.uri && !sourceMap.has(src.uri)) {
          sourceMap.set(src.uri, src);
        }
      }

      const rawBatch = (data.items || []).slice(0, batchDays);
      if (rawBatch.length === 0) {
        throw new Error(
          `Model AI tidak menghasilkan daftar ide pada tahap ${batchIdx + 1}/${dayChunks.length}.`
        );
      }

      rawBatch.forEach((it, idx) => {
        const d = new Date(baseDate);
        d.setDate(d.getDate() + allItems.length);
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        const workingTitle = (it.workingTitle || it.theme || `Ide Video Hari ${offsetDays + idx + 1}`).trim();
        accumulatedTitles.push(workingTitle);
        allItems.push({
          date: `${yyyy}-${mm}-${dd}`,
          theme: it.theme || workingTitle,
          workingTitle,
          pillar: it.pillar || 'Umum',
          potentialReason: it.potentialReason || 'Potensi topik relevan dengan audiens channel.',
          potentialScore: Math.max(1, Math.min(100, Math.round(Number(it.potentialScore) || 80))),
          competition: normalizeComp(it.competition),
          scheduledTime: '19:00',
          sources: groundingSources,
        });
      });

      onProgress?.({
        currentBatch: batchIdx + 1,
        totalBatches: dayChunks.length,
        completedDays: allItems.length,
        totalDays: days,
      });
    }

    return {
      pillars: Array.from(pillarSet),
      items: allItems.slice(0, days),
      sources: Array.from(sourceMap.values()),
    };
  },

  async planCustomVideoBrief(opts: {
    channel: ChannelProfile;
    userTopicOrTitle: string;
    date: string;
    notes?: string;
    formatOverride?: VideoFormat;
    durationSecOverride?: number;
    settings: AppSettings;
    providerOverrideId?: string;
  }): Promise<Omit<CalendarItem, 'id' | 'channelId' | 'status'>> {
    const {
      channel,
      userTopicOrTitle,
      date,
      notes,
      formatOverride,
      durationSecOverride,
      settings,
      providerOverrideId,
    } = opts;
    const effectiveFormat = formatOverride || channel.format;
    const effectiveDuration = durationSecOverride || channel.durationSec;

    const { data, groundingSources } = await generateStructuredJson<{
      theme: string;
      workingTitle: string;
      pillar: string;
      potentialReason: string;
      potentialScore: number;
      competition: string;
      researchSummary: string;
    }>({
      settings,
      taskKey: 'calendar',
      providerOverrideId,
      useSearchGrounding: true,
      searchQuery: userTopicOrTitle.trim(),
      systemInstruction: buildSystemInstruction(
        channel,
        'Riset mendalam satu topik video kustom permintaan kreator menggunakan informasi faktual terkini.'
      ),
      prompt: `Pengguna ingin membuat rencana video YouTube untuk topik atau judul berikut:
"${userTopicOrTitle.trim()}"
${notes?.trim() ? `Catatan / sudut pandang tambahan pengguna: ${notes.trim()}` : ''}

Profil Channel:
- Nama Channel: ${channel.name}
- Niche: ${channel.niche} / ${channel.subNiche}
- Format target: ${effectiveFormat === 'shorts' ? 'YouTube Shorts 9:16' : 'Video Panjang 16:9'} (±${effectiveDuration} detik)
- Bahasa: ${channel.language}

Tugas Anda:
1. Susun rencana konseptual akurat & faktual berdasarkan topik pengguna di atas.
2. Kembalikan JSON dengan field:
   - theme: tema terstruktur yang merangkum topik
   - workingTitle: judul kerja menarik dan akurat sesuai topik pengguna (bahasa ${channel.language})
   - pillar: content pillar yang cocok untuk channel ini
   - potentialReason: alasan daya tarik penonton & peluang pencarian di YouTube
   - potentialScore: angka 60-98
   - competition: "rendah", "sedang", atau "tinggi"
   - researchSummary: 4-6 poin fakta penting, contoh nyata (nama stasiun/program/platform/konteks sejarah jika relevan), dan alur sudut pandang menarik agar penulisan naskah selanjutnya akurat dan kaya isi.`,
      responseSchema: CUSTOM_VIDEO_BRIEF_SCHEMA,
    });

    const lowerComp = (data.competition || '').toLowerCase();
    const competition: 'rendah' | 'sedang' | 'tinggi' =
      lowerComp.includes('rendah') || lowerComp.includes('low')
        ? 'rendah'
        : lowerComp.includes('tinggi') || lowerComp.includes('high')
          ? 'tinggi'
          : 'sedang';

    return {
      date,
      theme: data.theme || userTopicOrTitle.trim(),
      workingTitle: data.workingTitle || userTopicOrTitle.trim(),
      pillar: data.pillar || 'Topik Kustom',
      potentialReason:
        data.potentialReason || 'Rencana video kustom berdasarkan permintaan topik kreator.',
      potentialScore: Math.max(1, Math.min(100, Math.round(Number(data.potentialScore) || 85))),
      competition,
      scheduledTime: '19:00',
      formatOverride,
      durationSecOverride,
      researchNotes: data.researchSummary || notes?.trim() || '',
      sources: groundingSources,
    };
  },

  async generateTitleOptions(
    channel: ChannelProfile,
    item: CalendarItem,
    settings: AppSettings,
    providerOverrideId?: string
  ): Promise<TitleOption[]> {
    const { data } = await generateStructuredJson<{ titles: TitleOption[] }>({
      settings,
      taskKey: 'titles',
      providerOverrideId,
      systemInstruction: buildSystemInstruction(channel, 'Optimasi CTR & SEO judul YouTube.'),
      prompt: `Buat tepat 8 opsi judul YouTube terbaik dalam bahasa ${channel.language} untuk topik:
Tema: ${item.theme}
Judul Kerja: ${item.workingTitle}
Content Pillar: ${item.pillar}
Format: ${channel.format === 'shorts' ? 'Shorts' : 'Video Panjang'}
${item.researchNotes ? `Catatan Riset & Fakta Penting:\n${item.researchNotes}` : ''}

Beri skor ctrScore (0-100) dan seoScore (0-100) serta alasan singkat yang logis untuk setiap judul.`,
      responseSchema: TITLES_SCHEMA,
    });
    return (data.titles || []).slice(0, 8);
  },

  async generateHooks(
    channel: ChannelProfile,
    title: string,
    theme: string,
    settings: AppSettings,
    providerOverrideId?: string,
    researchNotes?: string
  ): Promise<HookOption[]> {
    const { data } = await generateStructuredJson<{ hooks: HookOption[] }>({
      settings,
      taskKey: 'titles',
      providerOverrideId,
      systemInstruction: buildSystemInstruction(channel, 'Penulisan hook retensi tinggi 5-15 detik pertama.'),
      prompt: `Buat tepat 3 variasi hook pembuka (durasi bicara 5-15 detik) dalam bahasa ${channel.language} untuk video berjudul "${title}" (tema: ${theme}).
${researchNotes ? `Konteks riset topik:\n${researchNotes}\n` : ''}Setiap hook harus punya sudut pancingan berbeda (misal: fakta mengejutkan, pertanyaan paradoks, skenario visual).`,
      responseSchema: HOOKS_SCHEMA,
    });
    return (data.hooks || []).slice(0, 3);
  },

  async generateScript(
    channel: ChannelProfile,
    title: string,
    hookText: string,
    settings: AppSettings,
    providerOverrideId?: string,
    researchNotes?: string
  ): Promise<ScriptSegment[]> {
    const targetWords = Math.max(70, Math.round((channel.durationSec / 60) * 150));
    const { data } = await generateStructuredJson<{ segments: ScriptSegment[] }>({
      settings,
      taskKey: 'script',
      providerOverrideId,
      systemInstruction: buildSystemInstruction(channel, 'Penulisan naskah narasi voice-over siap baca.'),
      prompt: `Tulis naskah narasi lengkap bahasa ${channel.language} untuk video berjudul:
"${title}"

Hook Pembuka pilihan: "${hookText}"
${researchNotes ? `Fakta & Poin Riset yang Wajib Dibahas:\n${researchNotes}\n` : ''}Format: ${channel.format === 'shorts' ? 'YouTube Shorts vertikal (padat, langsung ke inti)' : 'Video YouTube Panjang terstruktur'}
Target durasi: ±${channel.durationSec} detik (sekitar ±${targetWords} kata, asumsi 150 kata/menit).

Struktur segmen wajib:
- 1 segmen type "hook" (gunakan & sempurnakan hook di atas)
- ${channel.format === 'shorts' ? '2-3' : '3-5'} segmen type "isi" dengan alur cerita mengalir, informatif, dan transisi alami antar segmen
- 1 segmen type "cta" yang hangat dan mengajak diskusi/subscribe

Isi narasi HARUS berupa teks ucapan voice-over murni tanpa arahan kurung siku seperti [musik].`,
      responseSchema: SCRIPT_SCHEMA,
    });

    return (data.segments || []).map((s, idx) => ({
      id: s.id || `seg-${idx + 1}`,
      type: s.type === 'hook' || s.type === 'cta' ? s.type : 'isi',
      title: s.title,
      narration: s.narration,
    }));
  },

  async regenerateScriptSegment(
    channel: ChannelProfile,
    title: string,
    segment: ScriptSegment,
    fullContext: string,
    settings: AppSettings,
    providerOverrideId?: string
  ): Promise<{ title: string; narration: string }> {
    const { data } = await generateStructuredJson<{ title: string; narration: string }>({
      settings,
      taskKey: 'script',
      providerOverrideId,
      systemInstruction: buildSystemInstruction(channel, 'Penulisan ulang satu segmen naskah agar lebih menarik.'),
      prompt: `Tulis ulang segmen [${segment.type.toUpperCase()} - "${segment.title}"] untuk video berjudul "${title}" dalam bahasa ${channel.language}.
Konteks naskah keseluruhan:
${fullContext}

Versi lama segmen ini:
${segment.narration}

Buat versi baru yang lebih kuat retensinya dengan panjang kata seimbang dan selaras dengan segmen lain.`,
      responseSchema: SINGLE_SEGMENT_SCHEMA,
    });
    return data;
  },

  async generateMetadataAndCaption(
    channel: ChannelProfile,
    title: string,
    scriptText: string,
    settings: AppSettings,
    providerOverrideId?: string
  ): Promise<{ metadata: VideoMetadata; shortCaption: string }> {
    const { data } = await generateStructuredJson<any>({
      settings,
      taskKey: 'metadata',
      providerOverrideId,
      systemInstruction: buildSystemInstruction(channel, 'SEO YouTube, timestamp chapter, dan caption promosi pendek.'),
      prompt: `Berdasarkan judul "${title}" dan naskah berikut, buat metadata lengkap dalam bahasa ${channel.language}:
${scriptText}

Ketentuan:
- description: Deskripsi SEO YouTube dengan kata kunci utama muncul alami di 2 baris pertama, ringkas & persuasif.
- tags: 10-15 tag kata kunci relevan.
- hashtags: 3-5 hashtag diawali #.
- chapters: array timestamp (mulai "00:00") sesuai alur segmen (${channel.format === 'shorts' ? 'boleh 2-3 chapter singkat' : '4-6 chapter detail'}).
- pinnedComment: komentar tersemat pemancing diskusi penonton.
- shortCaption: caption pendek siap salin untuk Shorts/Reels/TikTok lengkap dengan 3 hashtag.`,
      responseSchema: METADATA_SCHEMA,
    });

    return {
      metadata: {
        description: data.description || '',
        tags: Array.isArray(data.tags) ? data.tags.slice(0, 15) : [],
        hashtags: Array.isArray(data.hashtags) ? data.hashtags.slice(0, 5) : [],
        chapters: Array.isArray(data.chapters) ? data.chapters : [],
        pinnedComment: data.pinnedComment || '',
      },
      shortCaption: data.shortCaption || '',
    };
  },

  async generateThumbnailConcepts(
    channel: ChannelProfile,
    title: string,
    hookText: string,
    settings: AppSettings,
    providerOverrideId?: string
  ): Promise<ThumbnailConcept[]> {
    const { data } = await generateStructuredJson<{ thumbnails: ThumbnailConcept[] }>({
      settings,
      taskKey: 'thumbnail',
      providerOverrideId,
      systemInstruction: buildSystemInstruction(channel, 'Desain konsep thumbnail CTR tinggi dengan Style Bible konsisten.'),
      prompt: `Buat tepat 3 konsep varian thumbnail (variant: "A", "B", "C") untuk video berjudul "${title}".
Hook video: "${hookText}"
Style Bible Channel yang WAJIB diterapkan pada imagePrompt: ${channel.styleBible}

Ketentuan tiap varian:
- overlayText: MAKSIMAL 4 KATA tegas & mudah dibaca di layar ponsel.
- composition: penataan objek & ruang kosong.
- subjectExpression: fokus objek/ekspresi utama yang memancing klik.
- colors: palet warna dominan & kontras.
- imagePrompt: prompt bahasa Inggris siap pakai untuk model generator gambar (JANGAN sertakan tulisan teks di dalam imagePrompt, sisipkan arahan Style Bible).`,
      responseSchema: THUMBNAILS_SCHEMA,
    });

    const variants: Array<'A' | 'B' | 'C'> = ['A', 'B', 'C'];
    return (data.thumbnails || []).slice(0, 3).map((t, i) => ({
      ...t,
      variant: variants[i] || 'A',
    }));
  },

  async generateImageAsset(
    prompt: string,
    aspectRatio: '16:9' | '9:16' | '1:1',
    settings: AppSettings,
    purpose: 'thumbnail' | 'scene' | 'studio' = 'studio'
  ): Promise<{ imageUrl: string; modelUsed: string; fallbackUsed?: boolean; fallbackFrom?: string }> {
    const chosenModel = pickSmartImageModel(settings, purpose);
    const enableAutoFallback = settings.enableAutoFallback !== false;
    return aiMediaQueue.enqueue(async () => {
      const res = await postJson<{
        imageUrl: string;
        modelUsed: string;
        fallbackUsed?: boolean;
        fallbackFrom?: string;
      }>('/api/ai/generate-image', {
        prompt,
        aspectRatio,
        model: chosenModel,
        enableAutoFallback,
      });
      emitFallbackIfUsed(res, purpose === 'thumbnail' ? 'thumbnail' : 'storyboard');
      return res;
    });
  },

  async generateStoryboard(
    channel: ChannelProfile,
    title: string,
    segments: ScriptSegment[],
    settings: AppSettings,
    providerOverrideId?: string
  ): Promise<{ scenes: Scene[]; musicSuggestions: MusicSuggestion[] }> {
    const fullNarration = segments.map((s) => `[${s.title}]\n${s.narration}`).join('\n\n');
    const ratio: '16:9' | '9:16' = channel.format === 'shorts' ? '9:16' : '16:9';
    const targetScenes = channel.format === 'shorts' ? '5-7' : '6-10';

    const { data } = await generateStructuredJson<{
      scenes: any[];
      musicSuggestions: Array<{
        title: string;
        mood: string;
        bpm: string;
        searchQuery: string;
      }>;
    }>({
      settings,
      taskKey: 'storyboard',
      providerOverrideId,
      systemInstruction: buildSystemInstruction(
        channel,
        'Pemecahan naskah ke storyboard adegan dengan prompt gambar & video AI konsisten.'
      ),
      prompt: `Pecah seluruh naskah berikut menjadi ${targetScenes} scene berurutan untuk video "${title}".
Rasio aspek wajib: ${ratio}
Target total durasi seluruh scene: ±${channel.durationSec} detik.
Style Bible wajib (harus masuk dalam setiap imagePrompt): ${channel.styleBible}

NASKAH:
${fullNarration}

Ketentuan setiap scene:
- index: nomor urut 1..N
- durationSec: durasi scene (detik) agar total mendekati durasi bicara narasinya
- narration: potongan kalimat naskah yang diucapkan di scene ini
- description, camera, lighting, mood dalam bahasa ${channel.language}
- imagePrompt (Inggris, detail, wajib menyertakan gaya dari Style Bible)
- videoPrompt (Inggris, khusus Veo/Runway/Kling: sebut gerakan kamera + gerakan objek)
- negativePrompt (Inggris, daftar hal yang dihindari)
- aspectRatio: "${ratio}"
- broll, transition, sfx, musicMood dalam bahasa ${channel.language}

Sertakan juga 3 rekomendasi musicSuggestions bebas royalti (title, mood, bpm, searchQuery).`,
      responseSchema: STORYBOARD_SCHEMA,
    });

    const scenes: Scene[] = (data.scenes || []).map((s, idx) => ({
      index: idx + 1,
      durationSec: Math.max(2, Math.round(Number(s.durationSec) || 6)),
      narration: s.narration || '',
      description: s.description || '',
      camera: s.camera || 'Medium shot',
      lighting: s.lighting || 'Cinematic',
      mood: s.mood || 'Fokus',
      imagePrompt: s.imagePrompt || '',
      videoPrompt: s.videoPrompt || '',
      negativePrompt: s.negativePrompt || 'blurry, low quality, text watermark',
      aspectRatio: ratio,
      broll: s.broll || '',
      transition: s.transition || 'Cross dissolve',
      sfx: s.sfx || 'Subtle whoosh',
      musicMood: s.musicMood || 'Ambient',
    }));

    const musicSuggestions: MusicSuggestion[] = (data.musicSuggestions || []).map((m) => ({
      title: m.title,
      mood: m.mood,
      bpm: m.bpm,
      searchQuery: m.searchQuery,
      searchUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(
        m.searchQuery || `${m.title} no copyright music`
      )}`,
    }));

    return { scenes, musicSuggestions };
  },

  async regenerateSingleScene(
    channel: ChannelProfile,
    title: string,
    scene: Scene,
    settings: AppSettings,
    providerOverrideId?: string
  ): Promise<Scene> {
    const { data } = await generateStructuredJson<any>({
      settings,
      taskKey: 'storyboard',
      providerOverrideId,
      systemInstruction: buildSystemInstruction(
        channel,
        'Regenerate ulang satu adegan storyboard dengan konsistensi Style Bible.'
      ),
      prompt: `Buat versi baru yang lebih kuat dan segar untuk Scene ${scene.index} dari video "${title}" (rasio ${scene.aspectRatio}).
Potongan narasi scene: "${scene.narration}"
Durasi sekitar ${scene.durationSec} detik.
Style Bible wajib di imagePrompt: ${channel.styleBible}`,
      responseSchema: SINGLE_SCENE_SCHEMA,
    });

    return {
      ...scene,
      durationSec: Math.max(2, Math.round(Number(data.durationSec) || scene.durationSec)),
      narration: data.narration || scene.narration,
      description: data.description || scene.description,
      camera: data.camera || scene.camera,
      lighting: data.lighting || scene.lighting,
      mood: data.mood || scene.mood,
      imagePrompt: data.imagePrompt || scene.imagePrompt,
      videoPrompt: data.videoPrompt || scene.videoPrompt,
      negativePrompt: data.negativePrompt || scene.negativePrompt,
      broll: data.broll || scene.broll,
      transition: data.transition || scene.transition,
      sfx: data.sfx || scene.sfx,
      musicMood: data.musicMood || scene.musicMood,
    };
  },

  async translateSubtitleLines(
    lines: string[],
    targetLanguage: string,
    settings: AppSettings,
    providerOverrideId?: string
  ): Promise<string[]> {
    const { data } = await generateStructuredJson<{ translatedLines: string[] }>({
      settings,
      taskKey: 'storyboard',
      providerOverrideId,
      systemInstruction: `Kamu adalah penerjemah subtitle YouTube profesional.`,
      prompt: `Terjemahkan tepat ${lines.length} baris subtitle berikut ke bahasa ${targetLanguage}. Pertahankan jumlah elemen array yang persis sama (${lines.length} elemen) dan intonasi alami:\n${JSON.stringify(lines)}`,
      responseSchema: SUBTITLE_TRANSLATE_SCHEMA,
    });
    return data.translatedLines || lines;
  },

  async factCheckScript(
    scriptText: string,
    language: string,
    settings: AppSettings,
    providerOverrideId?: string
  ): Promise<FactCheckResult> {
    return aiTextQueue.enqueue(async () => {
      const plan = resolveSmartTaskExecutionPlan(settings, 'quality', providerOverrideId);
      const effectiveSettings = plan.effectiveSettings;
      const externalProvider = plan.activeExternalProvider;
      const enableAutoFallback = settings.enableAutoFallback !== false;

      if (
        externalProvider &&
        isLoopbackUrl(externalProvider.baseUrl) &&
        !isLocalBrowserHost()
      ) {
        try {
          const parsed = await callLocalOllamaDirect<any>({
            provider: externalProvider,
            systemInstruction: `Kamu adalah pemeriksa fakta editorial profesional (bahasa ${language}).`,
            prompt: `Evaluasi keakuratan faktual klaim penting dalam naskah YouTube berikut dalam JSON terstruktur:\n\n${scriptText}`,
            responseSchema: FACT_CHECK_SCHEMA,
            temperature: 0.2,
          });
          return {
            checkedAt: new Date().toISOString(),
            summary: parsed?.summary || 'Pemeriksaan fakta selesai.',
            claims: Array.isArray(parsed?.claims) ? parsed.claims : [],
            sources: [],
          };
        } catch (localErr) {
          if (!enableAutoFallback) throw localErr;
        }
      }

      const res = await postJson<{
        data: any;
        groundingSources: GroundingSource[];
        modelUsed?: string;
        providerUsed?: string;
        fallbackUsed?: boolean;
        fallbackFrom?: string;
      }>('/api/ai/fact-check', {
        model: effectiveSettings.textModel,
        scriptText,
        language,
        responseSchema: FACT_CHECK_SCHEMA,
        externalProvider,
        useBuiltinAgent: plan.useBuiltinAgent,
        builtinModelId: plan.builtinModelId,
        enableAutoFallback,
        fallbackCandidates: plan.fallbackCandidates,
      });
      emitFallbackIfUsed(res, 'quality');
      return {
        checkedAt: new Date().toISOString(),
        summary: res.data?.summary || 'Pemeriksaan fakta selesai.',
        claims: Array.isArray(res.data?.claims) ? res.data.claims : [],
        sources: res.groundingSources || [],
      };
    });
  },

  async checkPolicyAndRisk(
    channel: ChannelProfile,
    title: string,
    scriptText: string,
    scenePrompts: string[],
    settings: AppSettings,
    providerOverrideId?: string
  ): Promise<RiskCheckResult> {
    const { data } = await generateStructuredJson<any>({
      settings,
      taskKey: 'quality',
      providerOverrideId,
      systemInstruction: buildSystemInstruction(
        channel,
        'Audit hak cipta, merek dagang, tokoh nyata, dan kepatuhan kebijakan AI YouTube.'
      ),
      prompt: `Audit risiko kebijakan YouTube untuk paket video berjudul "${title}":

NASKAH:
${scriptText}

PROMPT VISUAL SCENE:
${scenePrompts.join('\n')}

Evaluasi:
1. overallRisk: "aman" | "perlu_perhatian" | "berisiko"
2. needsSyntheticDisclosure: boolean (apakah menyentuh topik sensitif/realistis/berita yang wajib memakai label konten sintetik YouTube?)
3. syntheticDisclosureNote: penjelasan praktis bahasa Indonesia
4. uniquenessScore: angka 0-100 (keunikan naskah untuk menghindari kebijakan "repetitious/reused content" AdSense)
5. repetitiveRiskNote: catatan orisinalitas
6. humanTouchSuggestions: 3-4 saran sentuhan manusia sebelum upload
7. warnings: daftar temuan spesifik (category: hak_cipta|merek|tokoh_nyata|kebijakan_sensitif|klaim_berbahaya, severity: rendah|sedang|tinggi, excerpt, recommendation).`,
      responseSchema: RISK_CHECK_SCHEMA,
    });

    return {
      checkedAt: new Date().toISOString(),
      overallRisk: data.overallRisk || 'aman',
      needsSyntheticDisclosure: Boolean(data.needsSyntheticDisclosure),
      syntheticDisclosureNote: data.syntheticDisclosureNote || '',
      uniquenessScore: Number(data.uniquenessScore) || 85,
      repetitiveRiskNote: data.repetitiveRiskNote || '',
      humanTouchSuggestions: Array.isArray(data.humanTouchSuggestions)
        ? data.humanTouchSuggestions
        : [],
      warnings: Array.isArray(data.warnings) ? data.warnings : [],
    };
  },

  async analyzePerformanceAndSuggest(
    channel: ChannelProfile,
    entries: PerformanceEntry[],
    settings: AppSettings,
    providerOverrideId?: string
  ): Promise<{
    summaryInsight: string;
    winningPatterns: string[];
    improvementActions: string[];
    recommendedPillars: string[];
    nextVideoIdeas: Array<{
      theme: string;
      workingTitle: string;
      pillar: string;
      potentialReason: string;
      potentialScore: number;
    }>;
  }> {
    const { data } = await generateStructuredJson<any>({
      settings,
      taskKey: 'analytics',
      providerOverrideId,
      systemInstruction: buildSystemInstruction(
        channel,
        'Analisis data performa video YouTube untuk optimasi rencana konten berikutnya.'
      ),
      prompt: `Analisis data performa channel "${channel.name}" (niche: ${channel.niche}) dalam bahasa Indonesia:
${JSON.stringify(entries, null, 2)}

Berikan:
- summaryInsight: ringkasan pola performa utama (CTR, retensi, watch time)
- winningPatterns: 3-4 pola topik/judul yang terbukti unggul
- improvementActions: 3-4 langkah perbaikan terukur
- recommendedPillars: 3 content pillar prioritas
- nextVideoIdeas: tepat 3 ide video lanjutan siap masuk ke kalender.`,
      responseSchema: ANALYTICS_OPTIMIZE_SCHEMA,
    });
    return data;
  },

  async generateRepurposeIdeas(
    channel: ChannelProfile,
    title: string,
    scriptText: string,
    direction: 'long_to_shorts' | 'shorts_to_long',
    settings: AppSettings,
    providerOverrideId?: string
  ): Promise<{
    direction: string;
    ideas: Array<{
      title: string;
      timestampRange: string;
      hook: string;
      shortScript: string;
    }>;
  }> {
    const instructionText =
      direction === 'long_to_shorts'
        ? 'Ubah naskah video panjang ini menjadi 3 ide cuplikan YouTube Shorts vertikal berdurasi 35-55 detik yang berdiri sendiri dan punya hook tajam.'
        : 'Kembangkan ide/naskah Shorts singkat ini menjadi 3 konsep pengembangan Video Panjang mendalam berdurasi 6-10 menit beserta struktur babaknya.';

    const { data } = await generateStructuredJson<any>({
      settings,
      taskKey: 'quality',
      providerOverrideId,
      systemInstruction: buildSystemInstruction(channel, 'Repurposing konten lintas format YouTube.'),
      prompt: `${instructionText}

Judul Sumber: "${title}"
Naskah Sumber:
${scriptText}

Gunakan bahasa ${channel.language}.`,
      responseSchema: REPURPOSE_SCHEMA,
    });
    return data;
  },

  async getTtsEngineStatus(): Promise<{
    pythonReady: boolean;
    ffmpegReady: boolean;
    edgeTtsReady?: boolean;
    kokoroJsReady?: boolean;
    pythonVersion?: string;
  }> {
    const res = await fetch('/api/ai/tts/status');
    if (!res.ok) return { pythonReady: false, ffmpegReady: false, kokoroJsReady: true };
    return res.json();
  },

  async generateSceneAudio(
    text: string,
    voiceName: string,
    style: string,
    speed: 'lambat' | 'normal' | 'cepat',
    settings: AppSettings,
    options?: {
      engineOverride?: TtsEngineId;
      channelLanguage?: string;
      onProgress?: (progress: KokoroSynthesisProgress) => void;
    }
  ): Promise<string> {
    const resolved = resolveTtsEngineConfig(
      settings,
      options?.channelLanguage,
      options?.engineOverride
    );
    const smartTtsModel =
      settings.autoSmartTaskRouting !== false && resolved.engine === 'gemini'
        ? text.trim().length > 260
          ? 'gemini-3.8-flash-lite-tts'
          : settings.ttsModel || 'gemini-3.8-flash-lite-tts'
        : settings.ttsModel || 'gemini-3.8-flash-lite-tts';
    const enableAutoFallback = settings.enableAutoFallback !== false;

    const callServerTts = async (serverEngine: Exclude<TtsEngineId, 'kokoro_js'>) => {
      const res = await aiMediaQueue.enqueue(() =>
        postJson<{
          audioUrl: string;
          engineUsed?: string;
          modelUsed?: string;
          fallbackUsed?: boolean;
          fallbackFrom?: string;
        }>(
          '/api/ai/tts',
          {
            text,
            voiceName,
            style,
            speed,
            model: smartTtsModel,
            engine: serverEngine,
            lang: resolved.lang,
            enableAutoFallback,
            externalTts: resolved.externalBaseUrl
              ? {
                  baseUrl: resolved.externalBaseUrl,
                  apiKey: resolved.externalApiKey,
                  model: resolved.externalModel,
                  voice: resolved.externalVoice || voiceName,
                }
              : undefined,
          },
          { timeoutMs: 185_000, maxRetries: 1 }
        )
      );
      return res;
    };

    if (resolved.engine === 'kokoro_js') {
      try {
        const kokoroRes = await synthesizeWithKokoroJs({
          text,
          voiceName,
          preferredKokoroVoice: settings.kokoroVoice,
          speed,
          dtype: settings.kokoroDtype || 'q8',
          onProgress: options?.onProgress,
        });
        return kokoroRes.audioUrl;
      } catch (kokoroErr) {
        if (!enableAutoFallback) {
          throw kokoroErr;
        }
        const serverRes = await callServerTts('edge_tts');
        emitFallbackIfUsed(
          {
            fallbackUsed: true,
            fallbackFrom: resolved.label,
            modelUsed: serverRes.modelUsed || serverRes.engineUsed || 'Server TTS',
          },
          'tts'
        );
        return serverRes.audioUrl;
      }
    }

    try {
      const res = await callServerTts(resolved.engine);
      emitFallbackIfUsed(res, 'tts');
      return res.audioUrl;
    } catch (serverErr) {
      if (!shouldFallbackToClientKokoro(resolved.engine, enableAutoFallback)) {
        throw serverErr;
      }
      options?.onProgress?.({
        stage: 'loading_model',
        message: 'TTS server/AI tidak tersedia — mengalihkan ke Kokoro JS lokal di browser...',
        progressPct: 10,
      });
      const kokoroRes = await synthesizeWithKokoroJs({
        text,
        voiceName,
        preferredKokoroVoice: settings.kokoroVoice,
        speed,
        dtype: settings.kokoroDtype || 'q8',
        onProgress: options?.onProgress,
      });
      emitFallbackIfUsed(
        {
          fallbackUsed: true,
          fallbackFrom: resolved.label,
          modelUsed: `Kokoro JS (${kokoroRes.voiceUsed})`,
        },
        'tts'
      );
      return kokoroRes.audioUrl;
    }
  },

  async generateImageStudioAsset(opts: {
    prompt: string;
    aspectRatio: '1:1' | '3:4' | '4:3' | '9:16' | '16:9';
    imageSize: '1K' | '2K' | '4K';
    sourceImageDataUrl?: string;
    useSearch?: boolean;
    model?: 'gemini-nano-banana-3' | 'gemini-nano-banana-2.1' | 'gemini-3.1-flash-lite-image';
    enableAutoFallback?: boolean;
  }): Promise<{
    imageUrl: string;
    mimeType: string;
    note: string;
    modelUsed: string;
    fallbackUsed?: boolean;
    fallbackFrom?: string;
  }> {
    return aiMediaQueue.enqueue(async () => {
      const res = await postJson<{
        imageUrl: string;
        mimeType: string;
        note: string;
        modelUsed: string;
        fallbackUsed?: boolean;
        fallbackFrom?: string;
      }>(
        '/api/ai/image-studio',
        { enableAutoFallback: true, ...opts },
        { timeoutMs: 260_000, maxRetries: 1 }
      );
      emitFallbackIfUsed(res, 'image');
      return res;
    });
  },

  async generateVideoClip(opts: {
    prompt: string;
    aspectRatio: '16:9' | '9:16';
    duration: string;
    resolution: '360p' | '720p' | '1080p' | '4k';
    sourceImageDataUrl?: string;
    settings?: AppSettings;
    providerOverrideId?: string;
  }): Promise<{
    videoUrl: string;
    mimeType: string;
    modelUsed: string;
    fallbackUsed?: boolean;
    fallbackFrom?: string;
  }> {
    const resolved = opts.settings
      ? resolveVideoProviderSelection(opts.settings, opts.providerOverrideId)
      : {
          providerType: 'gemini' as const,
          videoModel: 'gemini-omni-1.2-flash',
          externalProvider: undefined,
        };
    const enableAutoFallback = opts.settings ? opts.settings.enableAutoFallback !== false : true;
    return aiMediaQueue.enqueue(async () => {
      const res = await postJson<{
        videoUrl: string;
        mimeType: string;
        modelUsed: string;
        fallbackUsed?: boolean;
        fallbackFrom?: string;
      }>(
        '/api/ai/generate-video',
        {
          prompt: opts.prompt,
          aspectRatio: opts.aspectRatio,
          duration: opts.duration,
          resolution: opts.resolution,
          sourceImageDataUrl: opts.sourceImageDataUrl,
          model: resolved.videoModel,
          externalProvider: resolved.externalProvider,
          enableAutoFallback,
        },
        { timeoutMs: 420_000, maxRetries: 1 }
      );
      emitFallbackIfUsed(res, 'video');
      return res;
    });
  },

  async generateMusicTrack(opts: {
    prompt: string;
    model: 'lyria-3-clip-preview' | 'lyria-3-pro-preview';
    referenceImageDataUrl?: string;
    enableAutoFallback?: boolean;
  }): Promise<{
    audioUrl: string;
    mimeType: string;
    lyrics: string;
    modelUsed: string;
    fallbackUsed?: boolean;
    fallbackFrom?: string;
  }> {
    return aiMediaQueue.enqueue(async () => {
      const res = await postJson<{
        audioUrl: string;
        mimeType: string;
        lyrics: string;
        modelUsed: string;
        fallbackUsed?: boolean;
        fallbackFrom?: string;
      }>(
        '/api/ai/generate-music',
        { enableAutoFallback: true, ...opts },
        { timeoutMs: 300_000, maxRetries: 1 }
      );
      emitFallbackIfUsed(res, 'music');
      return res;
    });
  },

  async transcribeAudio(opts: {
    audioDataUrl: string;
    language?: 'auto' | 'id' | 'en';
    prompt?: string;
  }): Promise<{ transcript: string; modelUsed: string }> {
    return aiMediaQueue.enqueue(() => postJson('/api/ai/transcribe', opts));
  },

  async chatVoiceProducer(opts: {
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    channelName?: string;
    niche?: string;
    settings: AppSettings;
    providerOverrideId?: string;
  }): Promise<{ reply: string; modelUsed: string; fallbackUsed?: boolean; fallbackFrom?: string }> {
    return aiTextQueue.enqueue(async () => {
      const resolved = resolveVoiceAgentProviderSelection(opts.settings, opts.providerOverrideId);
      const plan = resolveSmartTaskExecutionPlan(opts.settings, 'titles');
      const enableAutoFallback = opts.settings.enableAutoFallback !== false;
      const systemInstruction = `Kamu adalah Produser & Konsultan Konten YouTube ahli di AutoTube Studio yang berbicara dalam Bahasa Indonesia secara natural, ramah, ringkas (maksimal 2-4 kalimat), dan praktis untuk channel "${opts.channelName || 'AutoTube Studio'}" (niche: ${opts.niche || 'Konten YouTube'}).`;

      if (
        resolved.externalProvider &&
        isLoopbackUrl(resolved.externalProvider.baseUrl) &&
        !isLocalBrowserHost()
      ) {
        try {
          const endpoint = `${normalizeClientBaseUrl(resolved.externalProvider.baseUrl)}/chat/completions`;
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (resolved.externalProvider.apiKey) {
            headers.Authorization = `Bearer ${resolved.externalProvider.apiKey}`;
          }
          const res = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model: resolved.externalProvider.modelId,
              messages: [
                { role: 'system', content: systemInstruction },
                ...opts.messages,
              ],
              temperature: opts.settings.temperature ?? 0.7,
            }),
            signal: AbortSignal.timeout(150_000),
          });
          if (!res.ok) {
            throw new Error(`Endpoint lokal merespons HTTP ${res.status}`);
          }
          const data = await res.json();
          const reply = String(data?.choices?.[0]?.message?.content || '')
            .replace(/<think>[\s\S]*?<\/think>/gi, '')
            .trim();
          if (!reply) throw new Error('Model lokal tidak mengembalikan respons.');
          return { reply, modelUsed: resolved.externalProvider.modelId };
        } catch (localErr) {
          if (!enableAutoFallback) throw localErr;
        }
      }

      const res = await postJson<{
        reply: string;
        modelUsed: string;
        fallbackUsed?: boolean;
        fallbackFrom?: string;
      }>(
        '/api/ai/voice-chat',
        {
          messages: opts.messages,
          channelName: opts.channelName,
          niche: opts.niche,
          externalProvider: resolved.externalProvider,
          useBuiltinAgent: resolved.mode === 'builtin_agent',
          builtinModelId: resolved.builtinModelId,
          temperature: opts.settings.temperature ?? 0.7,
          enableAutoFallback,
          fallbackCandidates: plan.fallbackCandidates,
        },
        { timeoutMs: 180_000, maxRetries: 2 }
      );
      emitFallbackIfUsed(res, 'voiceChat');
      return res;
    });
  },
};
