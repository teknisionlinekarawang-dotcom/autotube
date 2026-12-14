import 'dotenv/config';
import express from 'express';
import http from 'http';
import os from 'os';
import path from 'path';
import fs from 'fs';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, LiveServerMessage, Modality } from '@google/genai';
import { EdgeTTS } from 'edge-tts-universal';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  deleteGeneratedAssetForUser,
  getWorkspaceForUser,
  listGeneratedAssetsForUser,
  saveGeneratedAssetForUser,
  saveWorkspaceForUser,
  type WorkspaceSnapshotPayload,
} from './src/db/workspaceRepo.ts';
import {
  callExternalChatCompletionJson,
  callExternalChatCompletionText,
  callExternalVideoGeneration,
  convertGeminiSchemaToJsonSchema,
  extractJsonFromModelText,
  listExternalProviderModels,
  maskErrorSecrets,
  normalizeOpenAiBaseUrl,
  testExternalProviderConnection,
  validateStructuredJsonShape,
  type ExternalProviderConfig,
} from './src/lib/externalAiProxy.ts';
import {
  computeRetryDelayMs,
  extractRetryAfterMs,
  isTransientAiError,
} from './src/utils/aiRequestQueue.ts';
import {
  buildImageFallbackModels,
  buildMusicFallbackModels,
  buildTextFallbackCandidates,
  buildTtsFallbackChain,
  type TextFallbackCandidate,
} from './src/utils/aiFallbackPlanner.ts';
import { mapVoiceToEdgeVoice } from './src/utils/ttsNarrationUtils.ts';
import { normalizeAudioMimeType, parseDataUrl } from './src/utils/dataUrl.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction =
  process.env.NODE_ENV === 'production' || Boolean(process.env.K_SERVICE);

function getAiClient(timeoutMs = 240_000) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY belum dikonfigurasi. Silakan pilih API key pada AI Studio.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: timeoutMs,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getTtsAiClient(timeoutMs = 180_000) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY belum dikonfigurasi. Silakan pilih API key pada AI Studio.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      timeout: timeoutMs,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isGemini4Model(model: string): boolean {
  return model.startsWith('gemini-4');
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hasGeminiKey(): boolean {
  const apiKey = process.env.GEMINI_API_KEY;
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

function getBuiltinAgentConfig() {
  const baseUrl = (process.env.BUILTIN_LLM_BASE_URL || 'https://llm.devboard.biz.id/v1').trim();
  const apiKey = (process.env.BUILTIN_LLM_API_KEY || '').trim();
  const defaultModel = (process.env.BUILTIN_LLM_MODEL || '').trim();
  return { baseUrl, apiKey, defaultModel };
}

let cachedBuiltinModels: { list: string[]; fetchedAt: number } | null = null;

async function getBuiltinAgentModels(forceRefresh = false): Promise<string[]> {
  const { baseUrl, apiKey, defaultModel } = getBuiltinAgentConfig();
  if (!apiKey) {
    return defaultModel ? [defaultModel] : [];
  }
  const now = Date.now();
  if (!forceRefresh && cachedBuiltinModels && now - cachedBuiltinModels.fetchedAt < 5 * 60 * 1000) {
    return cachedBuiltinModels.list;
  }
  try {
    const models = await listExternalProviderModels(baseUrl, apiKey);
    cachedBuiltinModels = { list: models, fetchedAt: now };
    return models;
  } catch {
    return cachedBuiltinModels?.list || (defaultModel ? [defaultModel] : []);
  }
}

async function resolveBuiltinAgentProvider(
  requestedModel?: string
): Promise<ExternalProviderConfig | null> {
  const { baseUrl, apiKey, defaultModel } = getBuiltinAgentConfig();
  if (!apiKey) return null;

  let chosenModel = (requestedModel || defaultModel || '').trim();
  if (!chosenModel) {
    const models = await getBuiltinAgentModels(false);
    chosenModel = models[0] || 'gpt-4o-mini';
  }

  return {
    name: 'AI Agent Bawaan',
    baseUrl,
    apiKey,
    modelId: chosenModel,
  };
}

function extractFriendlyError(err: unknown): { status: number; message: string } {
  const anyErr = err as { name?: string; status?: number } | null;
  const msg = maskErrorSecrets(err instanceof Error ? err.message : String(err));
  const lower = msg.toLowerCase();

  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403') || anyErr?.status === 403) {
    return {
      status: 403,
      message:
        'Akses model memerlukan API key berbayar yang valid. Silakan pilih atau perbarui API key berbayar di AI Studio.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429') || anyErr?.status === 429) {
    return {
      status: 429,
      message:
        'Batas kuota atau rate limit API tercapai (429). Sistem sudah memberi jeda & mencoba ulang otomatis; tunggu beberapa detik lalu coba lagi.',
    };
  }
  if (
    anyErr?.name === 'TimeoutError' ||
    anyErr?.name === 'AbortError' ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('etimedout') ||
    anyErr?.status === 504
  ) {
    return {
      status: 504,
      message:
        'Waktu tunggu balasan AI habis (timeout) meski sudah diberi waktu tambahan & dicoba ulang. Coba ulangi permintaan atau pilih model yang lebih cepat.',
    };
  }
  if (msg.includes('NOT_FOUND') || msg.includes('404') || anyErr?.status === 404) {
    return {
      status: 404,
      message: `Model AI yang dipilih tidak tersedia (${msg}). Coba ganti model di menu Pengaturan.`,
    };
  }
  if (anyErr?.status === 502 || anyErr?.status === 503 || /\b(502|503)\b/.test(msg)) {
    return {
      status: 503,
      message: `Server atau gateway AI sedang sibuk sementara (${msg}). Silakan coba lagi beberapa saat lagi.`,
    };
  }
  return { status: 500, message: msg || 'Terjadi kesalahan saat memanggil layanan AI.' };
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const isTransient = isTransientAiError(err);
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 450);
      const delay = computeRetryDelayMs(attempt, 1600, extractRetryAfterMs(err), jitter);
      const previewMsg = maskErrorSecrets(err instanceof Error ? err.message : String(err)).slice(0, 140);
      console.warn(`[AI Retry ${attempt + 1}/${maxRetries}] menunggu ${delay}ms setelah error sementara: ${previewMsg}`);
      await sleep(delay);
    }
  }
  throw lastError;
}

function extractGroundingSources(response: any): Array<{ title: string; uri: string }> {
  const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const seen = new Set<string>();
  const sources: Array<{ title: string; uri: string }> = [];
  for (const chunk of chunks) {
    const uri = chunk?.web?.uri;
    const title = chunk?.web?.title || uri;
    if (uri && !seen.has(uri)) {
      seen.add(uri);
      sources.push({ title, uri });
    }
  }
  return sources;
}

function ensureWavBuffer(rawBuffer: Buffer): Buffer {
  if (rawBuffer.length >= 12 && rawBuffer.subarray(0, 4).toString('ascii') === 'RIFF') {
    return rawBuffer;
  }
  const sampleRate = 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = rawBuffer.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, rawBuffer]);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, hasKey: Boolean(process.env.GEMINI_API_KEY) });
  });

  // =========================================================
  // Authenticated Cloud SQL Workspace & Media Asset Routes
  // =========================================================
  app.get('/api/workspace', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@users.autotube.local`;
      const name = (req.user as any)?.name || null;
      const data = await getWorkspaceForUser(uid, email, name);
      return res.json(data);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Gagal memuat workspace.' });
    }
  });

  app.put('/api/workspace', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@users.autotube.local`;
      const name = (req.user as any)?.name || null;
      const payload = req.body as WorkspaceSnapshotPayload;
      if (!payload || !Array.isArray(payload.channels)) {
        return res.status(400).json({ error: 'Format payload workspace tidak valid.' });
      }
      const result = await saveWorkspaceForUser(uid, email, name, payload);
      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Gagal menyimpan workspace.' });
    }
  });

  app.get('/api/assets', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@users.autotube.local`;
      const assets = await listGeneratedAssetsForUser(uid, email);
      return res.json({ assets });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Gagal memuat aset media.' });
    }
  });

  app.post('/api/assets', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@users.autotube.local`;
      const name = (req.user as any)?.name || null;
      const { id, assetType, modelUsed, title, prompt, aspectRatio, mimeType, dataUrl, lyrics } =
        req.body ?? {};
      if (!id || !assetType || !dataUrl) {
        return res.status(400).json({ error: 'Data aset media tidak lengkap.' });
      }
      const saved = await saveGeneratedAssetForUser(uid, email, name, {
        id,
        assetType,
        modelUsed: modelUsed || 'gemini',
        title: title || 'Aset AI Studio',
        prompt: prompt || '',
        aspectRatio,
        mimeType: mimeType || 'application/octet-stream',
        dataUrl,
        lyrics,
      });
      return res.json({ asset: saved });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Gagal menyimpan aset media.' });
    }
  });

  app.delete('/api/assets/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || `${uid}@users.autotube.local`;
      const assetId = String(req.params.id || '');
      const result = await deleteGeneratedAssetForUser(uid, email, assetId);
      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Gagal menghapus aset media.' });
    }
  });

  // =========================================================
  // Built-in Private AI Agent Status & Test (Never Exposes Key)
  // =========================================================
  app.get('/api/ai/builtin-agent/status', async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      const { baseUrl, apiKey, defaultModel } = getBuiltinAgentConfig();
      const models = apiKey ? await getBuiltinAgentModels(refresh) : [];
      const activeDefault = defaultModel || models[0] || '';
      return res.json({
        configured: Boolean(apiKey),
        baseUrl,
        defaultModel: activeDefault,
        models,
      });
    } catch (err: any) {
      return res.status(500).json({
        configured: Boolean(getBuiltinAgentConfig().apiKey),
        baseUrl: getBuiltinAgentConfig().baseUrl,
        defaultModel: '',
        models: [],
        error: maskErrorSecrets(err?.message || 'Gagal memeriksa status AI Agent Bawaan.'),
      });
    }
  });

  app.post('/api/ai/builtin-agent/test', async (req, res) => {
    try {
      const requestedModel = typeof req.body?.modelId === 'string' ? req.body.modelId : undefined;
      const provider = await resolveBuiltinAgentProvider(requestedModel);
      if (!provider) {
        return res.status(400).json({
          error:
            'Kunci BUILTIN_LLM_API_KEY belum disetel pada Secrets/Environment server.',
        });
      }
      const result = await testExternalProviderConnection(provider);
      return res.json({
        ...result,
        modelUsed: provider.modelId,
      });
    } catch (err: any) {
      return res.status(400).json({
        error: maskErrorSecrets(err?.message || 'Gagal menguji koneksi AI Agent Bawaan.'),
      });
    }
  });

  // =========================================================
  // External AI Provider Test & Model Discovery
  // =========================================================
  app.post('/api/ai/external/test', async (req, res) => {
    try {
      const { baseUrl, apiKey, modelId, name } = req.body ?? {};
      if (!baseUrl || !modelId) {
        return res.status(400).json({ error: 'Base URL dan Model ID wajib diisi.' });
      }
      const result = await testExternalProviderConnection({ baseUrl, apiKey, modelId, name });
      return res.json(result);
    } catch (err: any) {
      return res.status(400).json({
        error: maskErrorSecrets(err?.message || 'Gagal terhubung ke penyedia AI eksternal.'),
      });
    }
  });

  app.post('/api/ai/external/models', async (req, res) => {
    try {
      const { baseUrl, apiKey } = req.body ?? {};
      if (!baseUrl) {
        return res.status(400).json({ error: 'Base URL wajib diisi.' });
      }
      const models = await listExternalProviderModels(baseUrl, apiKey);
      return res.json({ models });
    } catch (err: any) {
      return res.status(400).json({
        error: maskErrorSecrets(err?.message || 'Gagal memuat daftar model dari endpoint eksternal.'),
      });
    }
  });

  // =========================================================
  // Structured JSON generation (Built-in Agent, External, or Gemini + Auto-Fallback)
  // =========================================================
  const buildServerTextCandidates = async (opts: {
    model: string;
    externalProvider?: ExternalProviderConfig | null;
    useBuiltinAgent?: boolean;
    builtinModelId?: string;
    enableAutoFallback?: boolean;
    clientFallbackCandidates?: TextFallbackCandidate[];
  }): Promise<TextFallbackCandidate[]> => {
    const builtinCfg = getBuiltinAgentConfig();
    const hasBuiltinConfigured = Boolean(builtinCfg.apiKey);
    const hasGeminiConfigured = hasGeminiKey();
    const builtinModels = hasBuiltinConfigured ? await getBuiltinAgentModels(false) : [];

    const primaryExtPayload =
      opts.externalProvider && opts.externalProvider.baseUrl && opts.externalProvider.modelId
        ? {
            id:
              (opts.externalProvider as { id?: string }).id ||
              `ext-primary-${opts.externalProvider.modelId}`,
            name: opts.externalProvider.name || 'External AI',
            baseUrl: opts.externalProvider.baseUrl,
            apiKey: opts.externalProvider.apiKey || '',
            modelId: opts.externalProvider.modelId,
          }
        : undefined;

    const primaryProviderType: 'external' | 'builtin' | 'gemini' =
      primaryExtPayload
        ? 'external'
        : opts.useBuiltinAgent && hasBuiltinConfigured
          ? 'builtin'
          : 'gemini';

    const mergedExternals = (opts.clientFallbackCandidates || [])
      .filter((c) => c.providerType === 'external' && c.externalProvider?.baseUrl && c.externalProvider?.modelId)
      .map((c) => c.externalProvider!);

    const baseCandidates = buildTextFallbackCandidates({
      primaryProviderType,
      primaryGeminiModel: String(opts.model || 'gemini-4-hydrogen'),
      primaryExternalProvider: primaryExtPayload,
      primaryBuiltinModel: opts.builtinModelId,
      builtinAvailableModels: builtinModels,
      enabledExternalProviders: mergedExternals,
      hasBuiltinConfigured,
      hasGeminiConfigured,
    });

    if (opts.enableAutoFallback === false) {
      return baseCandidates.slice(0, 1);
    }
    return baseCandidates;
  };

  app.post('/api/ai/generate-json', async (req, res) => {
    try {
      const {
        model = 'gemini-4-hydrogen',
        systemInstruction,
        prompt,
        responseSchema,
        temperature,
        useSearchGrounding = false,
        searchQuery,
        externalProvider,
        useBuiltinAgent = false,
        builtinModelId,
        enableAutoFallback = true,
        fallbackCandidates: clientFallbackCandidates,
      } = req.body ?? {};

      if (!prompt || !responseSchema) {
        return res.status(400).json({ error: 'Prompt dan responseSchema wajib disertakan.' });
      }

      const candidates = await buildServerTextCandidates({
        model,
        externalProvider,
        useBuiltinAgent,
        builtinModelId,
        enableAutoFallback,
        clientFallbackCandidates,
      });

      if (candidates.length === 0) {
        return res.status(400).json({
          error:
            'Tidak ada mesin AI teks yang terkonfigurasi di server. Tambahkan BUILTIN_LLM_API_KEY, GEMINI_API_KEY, atau provider eksternal.',
        });
      }

      let groundingSources: Array<{ title: string; uri: string }> = [];
      let enrichedPrompt = String(prompt);

      if (useSearchGrounding && hasGeminiKey()) {
        try {
          const searchAi = getAiClient(35_000);
          const queryText = searchQuery || prompt;
          const searchModel = candidates[0]?.providerType === 'gemini' ? candidates[0].modelId : 'gemini-4-hydrogen';
          const searchRes = await withRetry(
            () =>
              searchAi.models.generateContent({
                model: searchModel,
                contents: `Lakukan riset web singkat dan akurat untuk mendukung permintaan berikut:\n${queryText}\nRingkas temuan utama, angka/fakta terbaru, dan tren pencarian yang relevan.`,
                config: {
                  tools: [{ googleSearch: {} }],
                  abortSignal: AbortSignal.timeout(30_000),
                },
              }),
            1
          );
          groundingSources = extractGroundingSources(searchRes);
          const searchSummary = (searchRes.text || '').trim();
          if (searchSummary) {
            enrichedPrompt = `${prompt}\n\n[HASIL RISET GOOGLE SEARCH TERKINI]\n${searchSummary}\n\nGunakan data dan tren terkini di atas sebagai referensi utama.`;
          }
        } catch (searchErr) {
          console.warn(
            '[Search Grounding fallback] Melanjutkan generate tanpa riset web:',
            maskErrorSecrets(searchErr instanceof Error ? searchErr.message : String(searchErr)).slice(0, 120)
          );
        }
      }

      const jsonSchema = convertGeminiSchemaToJsonSchema(responseSchema);
      let lastError: unknown;
      let primaryLabel = candidates[0].label;

      for (let idx = 0; idx < candidates.length; idx++) {
        const cand = candidates[idx];
        const retryBudget = idx === 0 ? 2 : 1;
        try {
          if (cand.providerType === 'external' && cand.externalProvider) {
            const parsed = await withRetry(
              () =>
                callExternalChatCompletionJson({
                  provider: cand.externalProvider!,
                  systemInstruction,
                  prompt: enrichedPrompt,
                  responseSchema,
                  temperature,
                  timeoutMs: 240_000,
                }),
              retryBudget
            );
            return res.json({
              data: parsed,
              groundingSources,
              modelUsed: cand.modelId,
              providerUsed: cand.label,
              fallbackUsed: idx > 0,
              ...(idx > 0 ? { fallbackFrom: primaryLabel } : {}),
            });
          }

          if (cand.providerType === 'builtin') {
            const builtinProv = await resolveBuiltinAgentProvider(
              cand.modelId === 'auto' ? undefined : cand.modelId
            );
            if (!builtinProv) {
              throw new Error('AI Agent Bawaan belum dikonfigurasi.');
            }
            const parsed = await withRetry(
              () =>
                callExternalChatCompletionJson({
                  provider: builtinProv,
                  systemInstruction,
                  prompt: enrichedPrompt,
                  responseSchema,
                  temperature,
                  timeoutMs: 240_000,
                }),
              retryBudget
            );
            return res.json({
              data: parsed,
              groundingSources,
              modelUsed: builtinProv.modelId,
              providerUsed: `AI Agent (${builtinProv.modelId})`,
              fallbackUsed: idx > 0,
              ...(idx > 0 ? { fallbackFrom: primaryLabel } : {}),
            });
          }

          // Gemini candidate
          const ai = getAiClient(240_000);
          const config: Record<string, any> = {
            responseMimeType: 'application/json',
            responseSchema,
          };
          if (systemInstruction) {
            config.systemInstruction = systemInstruction;
          }
          if (typeof temperature === 'number' && !isGemini4Model(cand.modelId)) {
            config.temperature = Math.max(0, Math.min(2, temperature));
          }

          const parsed = await withRetry(async () => {
            const response = await ai.models.generateContent({
              model: cand.modelId,
              contents: enrichedPrompt,
              config: {
                ...config,
                abortSignal: AbortSignal.timeout(220_000),
              },
            });
            const raw = (response.text || '').trim();
            if (!raw) {
              throw new Error('Respons AI kosong.');
            }
            const extracted = extractJsonFromModelText(raw);
            validateStructuredJsonShape(extracted, jsonSchema);
            return extracted;
          }, retryBudget);

          return res.json({
            data: parsed,
            groundingSources,
            modelUsed: cand.modelId,
            providerUsed: cand.label,
            fallbackUsed: idx > 0,
            ...(idx > 0 ? { fallbackFrom: primaryLabel } : {}),
          });
        } catch (candErr) {
          lastError = candErr;
          const preview = maskErrorSecrets(
            candErr instanceof Error ? candErr.message : String(candErr)
          ).slice(0, 140);
          if (idx < candidates.length - 1) {
            console.warn(
              `[Auto-Fallback JSON] ${cand.label} gagal (${preview}) -> beralih ke ${candidates[idx + 1].label}`
            );
          }
        }
      }

      const { status, message } = extractFriendlyError(lastError);
      return res.status(status).json({ error: message });
    } catch (err) {
      const { status, message } = extractFriendlyError(err);
      return res.status(status).json({ error: message });
    }
  });

  // =========================================================
  // Fact-Check using Google Search Grounding + Structured JSON (+ Auto-Fallback)
  // =========================================================
  app.post('/api/ai/fact-check', async (req, res) => {
    try {
      const {
        model = 'gemini-4-neon',
        scriptText,
        language = 'Indonesia',
        responseSchema,
        externalProvider,
        useBuiltinAgent = false,
        builtinModelId,
        enableAutoFallback = true,
        fallbackCandidates: clientFallbackCandidates,
      } = req.body ?? {};
      if (!scriptText) {
        return res.status(400).json({ error: 'Teks naskah wajib diisi.' });
      }

      const candidates = await buildServerTextCandidates({
        model,
        externalProvider,
        useBuiltinAgent,
        builtinModelId,
        enableAutoFallback,
        clientFallbackCandidates,
      });

      if (candidates.length === 0) {
        return res.status(400).json({ error: 'Tidak ada mesin AI terkonfigurasi untuk pemeriksaan fakta.' });
      }

      let sources: Array<{ title: string; uri: string }> = [];
      let findings = '';
      if (hasGeminiKey()) {
        try {
          const searchAi = getAiClient(45_000);
          const searchResponse = await withRetry(
            () =>
              searchAi.models.generateContent({
                model: 'gemini-4-hydrogen',
                contents: `Periksa akurasi faktual klaim-klaim penting dalam naskah YouTube berikut menggunakan pencarian Google (bahasa ${language}). Identifikasi klaim yang benar, perlu klarifikasi, atau meragukan beserta sumber pastinya:\n\n${scriptText}`,
                config: {
                  tools: [{ googleSearch: {} }],
                  abortSignal: AbortSignal.timeout(40_000),
                },
              }),
            1
          );
          sources = extractGroundingSources(searchResponse);
          findings = searchResponse.text || '';
        } catch (searchErr) {
          console.warn(
            '[Fact-Check Search fallback] Melanjutkan pemeriksaan fakta tanpa Google Search:',
            maskErrorSecrets(searchErr instanceof Error ? searchErr.message : String(searchErr)).slice(0, 120)
          );
        }
      }

      const jsonSchema = convertGeminiSchemaToJsonSchema(responseSchema);
      const structuredPrompt = findings
        ? `Berdasarkan hasil pemeriksaan fakta berikut, susun laporan JSON terstruktur.\n\nNASKAH:\n${scriptText}\n\nTEMUAN PEMERIKSAAN FAKTA:\n${findings}\n\nSUMBER DITEMUKAN:\n${JSON.stringify(sources)}`
        : `Evaluasi akurasi faktual klaim-klaim penting dalam naskah YouTube berikut (bahasa ${language}) dan susun laporan JSON terstruktur.\n\nNASKAH:\n${scriptText}`;

      let lastError: unknown;
      const primaryLabel = candidates[0].label;

      for (let idx = 0; idx < candidates.length; idx++) {
        const cand = candidates[idx];
        const retryBudget = idx === 0 ? 2 : 1;
        try {
          if (cand.providerType === 'external' && cand.externalProvider) {
            const parsed = await withRetry(
              () =>
                callExternalChatCompletionJson({
                  provider: cand.externalProvider!,
                  systemInstruction: `Kamu adalah pemeriksa fakta editorial profesional (bahasa ${language}).`,
                  prompt: structuredPrompt,
                  responseSchema,
                  temperature: 0.2,
                  timeoutMs: 240_000,
                }),
              retryBudget
            );
            return res.json({
              data: parsed,
              groundingSources: sources,
              modelUsed: cand.modelId,
              providerUsed: cand.label,
              fallbackUsed: idx > 0,
              ...(idx > 0 ? { fallbackFrom: primaryLabel } : {}),
            });
          }

          if (cand.providerType === 'builtin') {
            const builtinProv = await resolveBuiltinAgentProvider(
              cand.modelId === 'auto' ? undefined : cand.modelId
            );
            if (!builtinProv) throw new Error('AI Agent Bawaan belum dikonfigurasi.');
            const parsed = await withRetry(
              () =>
                callExternalChatCompletionJson({
                  provider: builtinProv,
                  systemInstruction: `Kamu adalah pemeriksa fakta editorial profesional (bahasa ${language}).`,
                  prompt: structuredPrompt,
                  responseSchema,
                  temperature: 0.2,
                  timeoutMs: 240_000,
                }),
              retryBudget
            );
            return res.json({
              data: parsed,
              groundingSources: sources,
              modelUsed: builtinProv.modelId,
              providerUsed: `AI Agent (${builtinProv.modelId})`,
              fallbackUsed: idx > 0,
              ...(idx > 0 ? { fallbackFrom: primaryLabel } : {}),
            });
          }

          const ai = getAiClient(240_000);
          const structured = await withRetry(async () => {
            const resJson = await ai.models.generateContent({
              model: cand.modelId,
              contents: structuredPrompt,
              config: {
                responseMimeType: 'application/json',
                responseSchema,
                abortSignal: AbortSignal.timeout(180_000),
              },
            });
            const raw = (resJson.text || '').trim();
            if (!raw) throw new Error('Respons AI kosong.');
            const extracted = extractJsonFromModelText(raw);
            validateStructuredJsonShape(extracted, jsonSchema);
            return extracted;
          }, retryBudget);

          return res.json({
            data: structured,
            groundingSources: sources,
            modelUsed: cand.modelId,
            providerUsed: cand.label,
            fallbackUsed: idx > 0,
            ...(idx > 0 ? { fallbackFrom: primaryLabel } : {}),
          });
        } catch (candErr) {
          lastError = candErr;
          if (idx < candidates.length - 1) {
            console.warn(
              `[Auto-Fallback FactCheck] ${cand.label} gagal -> beralih ke ${candidates[idx + 1].label}`
            );
          }
        }
      }

      const { status, message } = extractFriendlyError(lastError);
      return res.status(status).json({ error: message });
    } catch (err) {
      const { status, message } = extractFriendlyError(err);
      return res.status(status).json({ error: message });
    }
  });

  // =========================================================
  // Image Generation & Studio (Imagen 4 / Nano Banana / Flash Lite + Auto-Fallback)
  // =========================================================
  const generateSingleImageWithModel = async (opts: {
    ai: ReturnType<typeof getAiClient>;
    model: string;
    prompt: string;
    aspectRatio: string;
    imageSize?: '1K' | '2K' | '4K';
    sourceImageDataUrl?: string;
    useSearch?: boolean;
  }): Promise<{ imageUrl: string; mimeType: string; note: string; modelUsed: string }> => {
    const { ai, model, prompt, aspectRatio, imageSize = '1K', sourceImageDataUrl, useSearch = false } = opts;

    if (model.startsWith('imagen-') && !sourceImageDataUrl) {
      const imgRes = await withRetry(
        () =>
          ai.models.generateImages({
            model,
            prompt,
            config: {
              numberOfImages: 1,
              aspectRatio,
            },
          }),
        1
      );
      const b64 = imgRes.generatedImages?.[0]?.image?.imageBytes;
      if (!b64) throw new Error('Model Imagen tidak mengembalikan gambar.');
      return {
        imageUrl: `data:image/png;base64,${b64}`,
        mimeType: 'image/png',
        note: '',
        modelUsed: model,
      };
    }

    if (model === 'gemini-nano-banana-3') {
      let inputPayload: any = prompt;
      if (sourceImageDataUrl) {
        const parsed = parseDataUrl(String(sourceImageDataUrl));
        if (!parsed) throw new Error('Format gambar sumber tidak valid.');
        inputPayload = [
          { type: 'image', data: parsed.data, mime_type: parsed.mimeType },
          { type: 'text', text: prompt },
        ];
      }

      const interaction: any = await withRetry(
        () =>
          ai.interactions.create(
            {
              model: 'gemini-nano-banana-3',
              input: inputPayload,
              response_format: {
                type: 'image',
                aspect_ratio: aspectRatio,
                image_size: imageSize,
              },
              ...(useSearch
                ? {
                    tools: [
                      {
                        type: 'google_search',
                        search_types: ['web_search', 'image_search'],
                      },
                    ],
                  }
                : {}),
            } as any,
            { timeout: 240_000 }
          ),
        1
      );

      let imageUrl = '';
      let mimeType = 'image/png';
      let note = '';

      if (interaction?.output_image?.data) {
        mimeType = interaction.output_image.mime_type || 'image/png';
        imageUrl = `data:${mimeType};base64,${interaction.output_image.data}`;
      }
      if (Array.isArray(interaction?.steps)) {
        for (const step of interaction.steps) {
          if (step?.type === 'model_output' && Array.isArray(step.content)) {
            for (const block of step.content) {
              if (block?.type === 'image' && block.data && !imageUrl) {
                mimeType = block.mime_type || 'image/png';
                imageUrl = `data:${mimeType};base64,${block.data}`;
              } else if (block?.type === 'text' && block.text) {
                note += (note ? '\n' : '') + block.text;
              }
            }
          }
        }
      }
      if (!imageUrl) {
        throw new Error(note || 'Nano Banana 3 tidak mengembalikan hasil gambar.');
      }
      return { imageUrl, mimeType, note, modelUsed: 'gemini-nano-banana-3' };
    }

    const parts: any[] = [];
    if (sourceImageDataUrl) {
      const parsed = parseDataUrl(String(sourceImageDataUrl));
      if (!parsed) throw new Error('Format gambar sumber tidak valid.');
      parts.push({ inlineData: { data: parsed.data, mimeType: parsed.mimeType } });
    }
    parts.push({ text: prompt });

    const config: Record<string, any> = {
      imageConfig: {
        aspectRatio,
        ...(model === 'gemini-nano-banana-2.1' ? { imageSize } : {}),
      },
    };
    if (useSearch && model === 'gemini-nano-banana-2.1') {
      config.tools = [
        {
          googleSearch: {
            searchTypes: { webSearch: {}, imageSearch: {} },
          },
        },
      ];
    }

    const genRes = await withRetry(
      () =>
        ai.models.generateContent({
          model,
          contents: { parts },
          config,
        }),
      1
    );

    let imageUrl = '';
    let mimeType = 'image/png';
    let note = '';
    for (const part of genRes.candidates?.[0]?.content?.parts ?? []) {
      if (part.inlineData?.data && !imageUrl) {
        mimeType = part.inlineData.mimeType || 'image/png';
        imageUrl = `data:${mimeType};base64,${part.inlineData.data}`;
      } else if (part.text) {
        note += (note ? '\n' : '') + part.text;
      }
    }
    if (!imageUrl) {
      throw new Error(note || 'Model tidak mengembalikan hasil gambar.');
    }
    return { imageUrl, mimeType, note, modelUsed: model };
  };

  app.post('/api/ai/generate-image', async (req, res) => {
    try {
      const {
        prompt,
        aspectRatio = '16:9',
        model = 'gemini-3.1-flash-lite-image',
        enableAutoFallback = true,
      } = req.body ?? {};
      if (!prompt) {
        return res.status(400).json({ error: 'Prompt gambar wajib diisi.' });
      }
      const ai = getAiClient();
      const validRatio = ['1:1', '3:4', '4:3', '9:16', '16:9'].includes(aspectRatio)
        ? aspectRatio
        : '16:9';

      const candidates = enableAutoFallback !== false
        ? buildImageFallbackModels(String(model))
        : [String(model)];

      let lastErr: unknown;
      for (let idx = 0; idx < candidates.length; idx++) {
        const candidateModel = candidates[idx];
        try {
          const out = await generateSingleImageWithModel({
            ai,
            model: candidateModel,
            prompt: String(prompt).trim(),
            aspectRatio: validRatio,
          });
          return res.json({
            imageUrl: out.imageUrl,
            modelUsed: out.modelUsed,
            fallbackUsed: idx > 0,
            ...(idx > 0 ? { fallbackFrom: String(model) } : {}),
          });
        } catch (err) {
          lastErr = err;
          if (idx < candidates.length - 1) {
            console.warn(`[Auto-Fallback Image] ${candidateModel} gagal -> beralih ke ${candidates[idx + 1]}`);
          }
        }
      }

      const { status, message } = extractFriendlyError(lastErr);
      return res.status(status).json({ error: message });
    } catch (err) {
      const { status, message } = extractFriendlyError(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/image-studio', async (req, res) => {
    try {
      const {
        prompt,
        aspectRatio = '16:9',
        imageSize = '1K',
        sourceImageDataUrl,
        useSearch = false,
        model = 'gemini-nano-banana-2.1',
        enableAutoFallback = true,
      } = req.body ?? {};

      if (!prompt || !String(prompt).trim()) {
        return res.status(400).json({ error: 'Prompt gambar wajib diisi.' });
      }

      const ai = getAiClient(240_000);
      const validRatio = ['1:1', '3:4', '4:3', '9:16', '16:9'].includes(aspectRatio)
        ? aspectRatio
        : '16:9';
      const validSize = ['1K', '2K', '4K'].includes(imageSize) ? imageSize : '1K';
      const chosenModel =
        model === 'gemini-3.1-flash-lite-image' ||
        model === 'gemini-nano-banana-3' ||
        model === 'gemini-nano-banana-2.1'
          ? model
          : 'gemini-nano-banana-2.1';

      const candidates = enableAutoFallback !== false
        ? buildImageFallbackModels(chosenModel)
        : [chosenModel];

      let lastErr: unknown;
      for (let idx = 0; idx < candidates.length; idx++) {
        const candidateModel = candidates[idx];
        try {
          const out = await generateSingleImageWithModel({
            ai,
            model: candidateModel,
            prompt: String(prompt).trim(),
            aspectRatio: validRatio,
            imageSize: validSize as '1K' | '2K' | '4K',
            sourceImageDataUrl,
            useSearch,
          });
          return res.json({
            ...out,
            fallbackUsed: idx > 0,
            ...(idx > 0 ? { fallbackFrom: chosenModel } : {}),
          });
        } catch (err) {
          lastErr = err;
          if (idx < candidates.length - 1) {
            console.warn(`[Auto-Fallback ImageStudio] ${candidateModel} gagal -> beralih ke ${candidates[idx + 1]}`);
          }
        }
      }

      const { status, message } = extractFriendlyError(lastErr);
      return res.status(status).json({ error: message });
    } catch (err) {
      const { status, message } = extractFriendlyError(err);
      return res.status(status).json({ error: message });
    }
  });

  // =========================================================
  // Video Generation & Image-to-Video (gemini-omni-1.2-flash + External Auto-Fallback)
  // =========================================================
  app.post('/api/ai/generate-video', async (req, res) => {
    try {
      const {
        prompt,
        aspectRatio = '16:9',
        duration = '6s',
        resolution = '720p',
        sourceImageDataUrl,
        model = 'gemini-omni-1.2-flash',
        externalProvider,
        enableAutoFallback = true,
      } = req.body ?? {};

      if (!prompt || !String(prompt).trim()) {
        return res.status(400).json({ error: 'Prompt video atau instruksi animasi wajib diisi.' });
      }

      const validRatio = aspectRatio === '9:16' ? '9:16' : '16:9';
      const validDuration = /^([3-9]|1[0-5])s$/.test(String(duration)) ? String(duration) : '6s';
      const normalizedResInput = String(resolution).toLowerCase();
      const validRes = (['360p', '720p', '1080p', '4k'].includes(normalizedResInput)
        ? normalizedResInput
        : '720p') as '360p' | '720p' | '1080p' | '4k';

      let videoFallbackUsed = false;
      let videoFallbackFrom: string | undefined;

      if (externalProvider && externalProvider.baseUrl && externalProvider.modelId) {
        try {
          const result = await callExternalVideoGeneration({
            provider: externalProvider,
            prompt: String(prompt).trim(),
            aspectRatio: validRatio,
            duration: validDuration,
            resolution: validRes === '4k' ? '1080p' : validRes,
            sourceImageDataUrl: sourceImageDataUrl ? String(sourceImageDataUrl) : undefined,
          });
          return res.json({
            videoUrl: result.videoUrl,
            mimeType: result.mimeType,
            modelUsed: externalProvider.modelId,
            fallbackUsed: false,
          });
        } catch (extErr) {
          if (enableAutoFallback === false || !hasGeminiKey()) {
            throw extErr;
          }
          videoFallbackUsed = true;
          videoFallbackFrom = externalProvider.modelId;
          console.warn(`[Auto-Fallback Video] ${externalProvider.modelId} gagal -> beralih ke gemini-omni-1.2-flash`);
        }
      }

      const ai = getAiClient(360_000);
      const chosenVideoModel =
        model === 'gemini-omni-1.2-flash' ? model : 'gemini-omni-1.2-flash';

      let inputPayload: any = String(prompt).trim();
      if (sourceImageDataUrl) {
        const parsed = parseDataUrl(String(sourceImageDataUrl));
        if (!parsed) {
          return res.status(400).json({ error: 'Format gambar awal tidak valid.' });
        }
        inputPayload = [
          {
            type: 'image',
            mime_type: parsed.mimeType,
            data: parsed.data,
          },
          {
            type: 'text',
            text: String(prompt).trim(),
          },
        ];
      }

      const extractVideoPart = (interactionObj: any): { data?: string; uri?: string; mime_type?: string } | null => {
        const direct = interactionObj?.output_video;
        if (direct?.data || direct?.uri) return direct;
        if (Array.isArray(interactionObj?.steps)) {
          for (const step of interactionObj.steps) {
            const vidContent = step?.content?.find((c: any) => c.type === 'video' && (c.data || c.uri));
            if (vidContent) return vidContent;
          }
        }
        return null;
      };

      const resolveVideoPayload = async (videoPart: { data?: string; uri?: string; mime_type?: string }) => {
        const mimeType = videoPart.mime_type || 'video/mp4';
        if (videoPart.data) {
          return { videoUrl: `data:${mimeType};base64,${videoPart.data}`, mimeType };
        }
        if (videoPart.uri) {
          try {
            const dlRes = await fetch(videoPart.uri, {
              headers: process.env.GEMINI_API_KEY
                ? { 'x-goog-api-key': process.env.GEMINI_API_KEY }
                : undefined,
              signal: AbortSignal.timeout(60_000),
            });
            if (dlRes.ok) {
              const buf = Buffer.from(await dlRes.arrayBuffer());
              return { videoUrl: `data:${mimeType};base64,${buf.toString('base64')}`, mimeType };
            }
          } catch {
            // fallback to returning URI directly
          }
          return { videoUrl: videoPart.uri, mimeType };
        }
        return null;
      };

      const pollInteractionUntilDone = async (initialInteraction: any) => {
        let current = initialInteraction;
        const maxPolls = 45; // up to ~4.5 minutes
        for (let i = 0; i < maxPolls; i++) {
          const found = extractVideoPart(current);
          if (found) return current;
          const st = String(current?.status || '').toLowerCase();
          if (st === 'failed' || st === 'cancelled') {
            throw new Error(current?.error?.message || 'Pembuatan video gagal pada server AI.');
          }
          if (!current?.id || (st && st !== 'in_progress' && st !== 'queued' && st !== 'requires_action')) {
            break;
          }
          await sleep(6000);
          current = await (ai.interactions as any).get(current.id);
        }
        return current;
      };

      let interaction: any;
      try {
        interaction = await ai.interactions.create(
          {
            model: chosenVideoModel,
            input: inputPayload,
            background: false,
            store: false,
            stream: false,
            response_format: {
              type: 'video',
              aspect_ratio: validRatio,
              duration: validDuration,
              resolution: validRes,
            },
          } as any,
          { timeout: 300000 }
        );
      } catch (syncErr) {
        if (!isTransientAiError(syncErr)) {
          throw syncErr;
        }
        // Fallback to background job + polling when synchronous call hits gateway timeout
        const bgInteraction: any = await ai.interactions.create(
          {
            model: chosenVideoModel,
            input: inputPayload,
            background: true,
            store: true,
            stream: false,
            response_format: {
              type: 'video',
              aspect_ratio: validRatio,
              duration: validDuration,
              resolution: validRes,
            },
          } as any,
          { timeout: 120000 }
        );
        interaction = await pollInteractionUntilDone(bgInteraction);
      }

      if (!extractVideoPart(interaction) && interaction?.id) {
        interaction = await pollInteractionUntilDone(interaction);
      }

      const finalPart = extractVideoPart(interaction);
      if (finalPart) {
        const resolved = await resolveVideoPayload(finalPart);
        if (resolved) {
          return res.json({
            videoUrl: resolved.videoUrl,
            mimeType: resolved.mimeType,
            modelUsed: chosenVideoModel,
            fallbackUsed: videoFallbackUsed,
            ...(videoFallbackFrom ? { fallbackFrom: videoFallbackFrom } : {}),
          });
        }
      }

      return res.status(500).json({
        error: 'Model video tidak mengembalikan data video. Silakan coba prompt yang lebih spesifik.',
      });
    } catch (err) {
      const { status, message } = extractFriendlyError(err);
      return res.status(status).json({ error: message });
    }
  });

  // =========================================================
  // Music Generation (lyria-3-clip-preview & lyria-3-pro-preview + Auto-Fallback)
  // =========================================================
  app.post('/api/ai/generate-music', async (req, res) => {
    try {
      const {
        prompt,
        model = 'lyria-3-clip-preview',
        referenceImageDataUrl,
        enableAutoFallback = true,
      } = req.body ?? {};

      if (!prompt || !String(prompt).trim()) {
        return res.status(400).json({ error: 'Prompt musik wajib diisi.' });
      }

      const ai = getAiClient();
      const primaryModel =
        model === 'lyria-3-pro-preview' ? 'lyria-3-pro-preview' : 'lyria-3-clip-preview';

      let contents: any = String(prompt).trim();
      if (referenceImageDataUrl) {
        const parsed = parseDataUrl(String(referenceImageDataUrl));
        if (!parsed) {
          return res.status(400).json({ error: 'Format gambar referensi musik tidak valid.' });
        }
        contents = {
          parts: [
            { text: String(prompt).trim() },
            { inlineData: { data: parsed.data, mimeType: parsed.mimeType } },
          ],
        };
      }

      const candidates = enableAutoFallback !== false
        ? buildMusicFallbackModels(primaryModel)
        : [primaryModel];

      let lastErr: unknown;
      for (let idx = 0; idx < candidates.length; idx++) {
        const candidateModel = candidates[idx];
        try {
          const response = await ai.models.generateContentStream({
            model: candidateModel,
            contents,
          });

          const audioChunks: Buffer[] = [];
          let lyrics = '';
          let mimeType = 'audio/mpeg';

          for await (const chunk of response) {
            const parts = chunk.candidates?.[0]?.content?.parts;
            if (!parts) continue;
            for (const part of parts) {
              if (part.inlineData?.data) {
                if (audioChunks.length === 0 && part.inlineData.mimeType) {
                  mimeType = part.inlineData.mimeType;
                }
                audioChunks.push(Buffer.from(part.inlineData.data, 'base64'));
              }
              if (part.text) {
                lyrics += part.text;
              }
            }
          }

          if (audioChunks.length === 0) {
            throw new Error('Model musik Lyria tidak mengembalikan data audio.');
          }

          const audioBase64 = Buffer.concat(audioChunks).toString('base64');
          return res.json({
            audioUrl: `data:${mimeType};base64,${audioBase64}`,
            mimeType,
            lyrics: lyrics.trim(),
            modelUsed: candidateModel,
            fallbackUsed: idx > 0,
            ...(idx > 0 ? { fallbackFrom: primaryModel } : {}),
          });
        } catch (err) {
          lastErr = err;
          if (idx < candidates.length - 1) {
            console.warn(`[Auto-Fallback Music] ${candidateModel} gagal -> beralih ke ${candidates[idx + 1]}`);
          }
        }
      }

      const { status, message } = extractFriendlyError(lastErr);
      return res.status(status).json({ error: message });
    } catch (err) {
      const { status, message } = extractFriendlyError(err);
      return res.status(status).json({ error: message });
    }
  });

  // =========================================================
  // Audio Transcription (gemini-3.5-transcribe)
  // =========================================================
  app.post('/api/ai/transcribe', async (req, res) => {
    try {
      const { audioDataUrl, language = 'auto', prompt } = req.body ?? {};
      if (!audioDataUrl || typeof audioDataUrl !== 'string') {
        return res.status(400).json({ error: 'Rekaman atau berkas audio wajib diisi.' });
      }

      const parsed = parseDataUrl(audioDataUrl);
      if (!parsed || !parsed.data) {
        return res.status(400).json({ error: 'Format data audio tidak valid.' });
      }

      const mimeType = normalizeAudioMimeType(parsed.mimeType);
      const ai = getAiClient();
      const langInstruction =
        language === 'id'
          ? 'Transkripsikan audio berikut secara akurat dalam Bahasa Indonesia dengan tanda baca yang rapi.'
          : language === 'en'
            ? 'Transcribe the following audio accurately in English with clean punctuation.'
            : 'Transkripsikan audio berikut secara akurat sesuai bahasa yang diucapkan (utamakan ejaan Bahasa Indonesia/Inggris yang benar) dengan tanda baca rapi.';
      const fullInstruction = prompt && String(prompt).trim()
        ? `${langInstruction}\nKonteks atau istilah tambahan: ${String(prompt).trim()}`
        : langInstruction;

      const transcriptionRes = await withRetry(
        () =>
          ai.models.generateContent({
            model: 'gemini-3.5-transcribe',
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType,
                    data: parsed.data,
                  },
                },
                {
                  text: fullInstruction,
                },
              ],
            },
          }),
        1
      );

      const transcript = (transcriptionRes.text || '').trim();
      if (!transcript) {
        return res.status(500).json({
          error: 'Model tidak menghasilkan teks transkripsi. Pastikan audio terdengar jelas.',
        });
      }

      return res.json({
        transcript,
        modelUsed: 'gemini-3.5-transcribe',
      });
    } catch (err) {
      const { status, message } = extractFriendlyError(err);
      return res.status(status).json({ error: message });
    }
  });

  // =========================================================
  // Text-to-Speech (Gemini TTS, Mesin Python TTS, External OpenAI/Kokoro/Piper TTS)
  // =========================================================
  const checkPythonTtsCapabilities = () => {
    const scriptPath = path.join(__dirname, 'scripts', 'python_tts.py');
    const scriptExists = fs.existsSync(scriptPath);
    const pyCheck = spawnSync('python3', ['--version'], { encoding: 'utf-8', timeout: 5000 });
    const ffCheck = spawnSync('ffmpeg', ['-version'], { encoding: 'utf-8', timeout: 5000 });
    return {
      pythonReady: scriptExists && pyCheck.status === 0,
      ffmpegReady: ffCheck.status === 0,
      pythonVersion: (pyCheck.stdout || pyCheck.stderr || '').trim(),
    };
  };

  const runPythonTtsSynthesis = async (opts: {
    text: string;
    lang: string;
    voiceName: string;
    speed: string;
  }): Promise<{ audioUrl: string; mimeType: string; chunks?: number }> => {
    const scriptPath = path.join(__dirname, 'scripts', 'python_tts.py');
    if (!fs.existsSync(scriptPath)) {
      throw new Error('Skrip Mesin Python TTS (scripts/python_tts.py) tidak ditemukan di server.');
    }

    const outPath = path.join(
      os.tmpdir(),
      `autotube_pytts_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.wav`
    );

    try {
      const result = await new Promise<{ chunks?: number }>((resolve, reject) => {
        const child = spawn('python3', [scriptPath], {
          stdio: ['pipe', 'pipe', 'pipe'],
        });

        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          reject(new Error('Mesin Python TTS melebihi batas waktu sintesis audio (180 detik).'));
        }, 180_000);

        child.stdout.on('data', (chunk) => {
          stdout += chunk.toString();
        });
        child.stderr.on('data', (chunk) => {
          stderr += chunk.toString();
        });
        child.on('error', (err) => {
          clearTimeout(timer);
          reject(new Error(`Gagal menjalankan Python 3: ${err.message}`));
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (code !== 0) {
            let errMsg = stderr.trim() || stdout.trim() || `Exit code ${code}`;
            try {
              const parsedErr = JSON.parse(errMsg);
              if (parsedErr?.error) errMsg = parsedErr.error;
            } catch {
              // raw message
            }
            reject(new Error(errMsg));
            return;
          }
          try {
            const parsed = JSON.parse(stdout.trim() || '{}');
            resolve(parsed);
          } catch {
            resolve({});
          }
        });

        child.stdin.write(
          JSON.stringify({
            text: opts.text,
            lang: opts.lang,
            voiceName: opts.voiceName,
            speed: opts.speed,
            outputPath: outPath,
          })
        );
        child.stdin.end();
      });

      if (!fs.existsSync(outPath)) {
        throw new Error('Mesin Python TTS tidak menghasilkan file WAV.');
      }

      const wavBuf = await fs.promises.readFile(outPath);
      if (!wavBuf || wavBuf.length < 64) {
        throw new Error('File WAV dari Mesin Python TTS kosong.');
      }

      return {
        audioUrl: `data:audio/wav;base64,${wavBuf.toString('base64')}`,
        mimeType: 'audio/wav',
        chunks: result.chunks,
      };
    } finally {
      await fs.promises.unlink(outPath).catch(() => {});
    }
  };

  const runExternalTtsSynthesis = async (opts: {
    text: string;
    baseUrl: string;
    apiKey?: string;
    model?: string;
    voice?: string;
    speed?: string;
  }): Promise<{ audioUrl: string; mimeType: string; modelUsed: string }> => {
    const cleanBase = normalizeOpenAiBaseUrl(opts.baseUrl).replace(/\/audio\/speech$/i, '');
    const chosenModel = opts.model?.trim() || 'tts-1';
    const chosenVoice = opts.voice?.trim() || 'alloy';
    const numericSpeed =
      opts.speed === 'lambat' ? 0.85 : opts.speed === 'cepat' ? 1.18 : 1.0;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (opts.apiKey?.trim()) {
      headers.Authorization = `Bearer ${opts.apiKey.trim()}`;
    }

    const resp = await fetch(`${cleanBase}/audio/speech`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: chosenModel,
        input: opts.text,
        voice: chosenVoice,
        response_format: 'wav',
        speed: numericSpeed,
      }),
      signal: AbortSignal.timeout(180_000),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(
        maskErrorSecrets(
          `Server TTS Eksternal gagal (${resp.status}): ${errText.slice(0, 240)}`
        )
      );
    }

    const rawMime = (resp.headers.get('content-type') || 'audio/wav').split(';')[0].trim();
    const arrBuf = await resp.arrayBuffer();
    const buf = Buffer.from(arrBuf);
    if (!buf || buf.length < 64) {
      throw new Error('Server TTS Eksternal mengembalikan audio kosong.');
    }

    const finalMime = rawMime.startsWith('audio/') ? rawMime : 'audio/wav';
    const finalBuf = finalMime === 'audio/wav' ? ensureWavBuffer(buf) : buf;
    return {
      audioUrl: `data:${finalMime};base64,${finalBuf.toString('base64')}`,
      mimeType: finalMime,
      modelUsed: chosenModel,
    };
  };

  const runEdgeTtsSynthesis = async (opts: {
    text: string;
    lang: string;
    voiceName: string;
    speed: string;
  }): Promise<{ audioUrl: string; mimeType: string; modelUsed: string }> => {
    const allowedLangs = ['id', 'en', 'ms', 'ar', 'ja', 'ko'] as const;
    const resolvedLang = (allowedLangs.includes(opts.lang as any) ? opts.lang : 'id') as
      | 'id'
      | 'en'
      | 'ms'
      | 'ar'
      | 'ja'
      | 'ko';
    const edgeVoice = mapVoiceToEdgeVoice(resolvedLang, opts.voiceName);
    const rate = opts.speed === 'lambat' ? '-15%' : opts.speed === 'cepat' ? '+16%' : '+0%';

    const tts = new EdgeTTS(opts.text, edgeVoice, { rate });
    const result = await Promise.race([
      tts.synthesize(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Edge Neural TTS tidak merespons (timeout 7 detik).')), 7_000)
      ),
    ]);

    const arrBuf = await result.audio.arrayBuffer();
    const buf = Buffer.from(arrBuf);
    if (!buf || buf.length < 64) {
      throw new Error('Edge Neural TTS mengembalikan audio kosong.');
    }

    return {
      audioUrl: `data:audio/mpeg;base64,${buf.toString('base64')}`,
      mimeType: 'audio/mpeg',
      modelUsed: edgeVoice,
    };
  };

  app.get('/api/ai/tts/status', (_req, res) => {
    return res.json({
      ...checkPythonTtsCapabilities(),
      edgeTtsReady: true,
      kokoroJsReady: true,
    });
  });

  app.post('/api/ai/tts', async (req, res) => {
    try {
      const {
        text,
        voiceName = 'Kore',
        style = 'Jelas, ekspresif, ritme narator YouTube profesional',
        speed = 'normal',
        model = 'gemini-3.8-flash-lite-tts',
        engine = 'gemini',
        lang = 'id',
        externalTts,
        enableAutoFallback = true,
      } = req.body ?? {};

      const cleanText = String(text || '').trim();
      if (!cleanText) {
        return res.status(400).json({ error: 'Teks narasi untuk TTS tidak boleh kosong.' });
      }

      const caps = checkPythonTtsCapabilities();
      const hasExternal = Boolean(externalTts?.baseUrl?.trim());
      const normalizedPrimaryEngine =
        engine === 'python' || engine === 'external' || engine === 'edge_tts'
          ? engine
          : 'gemini';

      const ttsChain = buildTtsFallbackChain({
        primaryEngine: normalizedPrimaryEngine,
        primaryGeminiModel: String(model || 'gemini-3.8-flash-lite-tts'),
        hasGeminiKey: hasGeminiKey(),
        hasExternalTts: hasExternal,
        pythonReady: caps.pythonReady && caps.ffmpegReady,
        edgeReady: normalizedPrimaryEngine === 'edge_tts',
        enableAutoFallback,
      });

      if (ttsChain.length === 0) {
        if (engine === 'external' && !hasExternal) {
          return res.status(400).json({
            error:
              'Base URL Server TTS Eksternal belum diisi (misal server Python Kokoro-FastAPI, Piper, atau OpenAI TTS).',
          });
        }
        return res.status(400).json({
          error: 'Tidak ada mesin TTS server aktif (Gemini / Edge / Eksternal / Python 3) yang tersedia.',
        });
      }

      const speedNote =
        speed === 'lambat'
          ? 'Bicara dengan tempo sedikit lebih lambat dan artikulasi sangat jelas.'
          : speed === 'cepat'
            ? 'Bicara dengan tempo energik dan dinamis sedikit lebih cepat.'
            : 'Bicara dengan tempo natural dan nyaman didengar.';
      const allowedVoices = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'];
      const chosenVoice = allowedVoices.includes(voiceName) ? voiceName : 'Kore';

      const primaryRequestedLabel =
        normalizedPrimaryEngine === 'edge_tts'
          ? 'Edge Neural TTS'
          : normalizedPrimaryEngine === 'python'
            ? 'Mesin Python TTS'
            : normalizedPrimaryEngine === 'external'
              ? 'Server TTS Eksternal'
              : `Gemini TTS (${model})`;

      let lastErr: unknown;
      for (let idx = 0; idx < ttsChain.length; idx++) {
        const step = ttsChain[idx];
        const fallbackUsed = idx > 0 || step.engine !== normalizedPrimaryEngine;

        try {
          if (step.engine === 'edge_tts') {
            const edgeRes = await runEdgeTtsSynthesis({
              text: cleanText,
              lang: String(lang || 'id'),
              voiceName: String(voiceName || 'Kore'),
              speed: String(speed || 'normal'),
            });
            return res.json({
              audioUrl: edgeRes.audioUrl,
              mimeType: edgeRes.mimeType,
              engineUsed: 'edge_tts',
              modelUsed: edgeRes.modelUsed,
              fallbackUsed,
              ...(fallbackUsed ? { fallbackFrom: primaryRequestedLabel } : {}),
            });
          }

          if (step.engine === 'python') {
            const pyRes = await runPythonTtsSynthesis({
              text: cleanText,
              lang: String(lang || 'id'),
              voiceName: String(voiceName || 'Kore'),
              speed: String(speed || 'normal'),
            });
            return res.json({
              audioUrl: pyRes.audioUrl,
              mimeType: pyRes.mimeType,
              engineUsed: 'python',
              modelUsed: `python-tts (${lang})`,
              chunks: pyRes.chunks,
              fallbackUsed,
              ...(fallbackUsed ? { fallbackFrom: primaryRequestedLabel } : {}),
            });
          }

          if (step.engine === 'external') {
            const extRes = await runExternalTtsSynthesis({
              text: cleanText,
              baseUrl: String(externalTts.baseUrl),
              apiKey: externalTts.apiKey ? String(externalTts.apiKey) : undefined,
              model: externalTts.model ? String(externalTts.model) : undefined,
              voice: externalTts.voice ? String(externalTts.voice) : String(voiceName || 'alloy'),
              speed: String(speed || 'normal'),
            });
            return res.json({
              audioUrl: extRes.audioUrl,
              mimeType: extRes.mimeType,
              engineUsed: 'external',
              modelUsed: extRes.modelUsed,
              fallbackUsed,
              ...(fallbackUsed ? { fallbackFrom: primaryRequestedLabel } : {}),
            });
          }

          // Gemini TTS (uses dedicated v1beta ttsAi client for speechMetadata/speechConfig compatibility)
          const ttsAi = getTtsAiClient(180_000);
          const ttsRes = await withRetry(
            () => {
              const partPayload: any = { text: cleanText };
              if (step.modelId.includes('3.8')) {
                partPayload.speechMetadata = {
                  style: `${style}. ${speedNote}`,
                };
              } else {
                partPayload.text = `[Gaya bicara: ${style}. ${speedNote}]\n${cleanText}`;
              }

              return ttsAi.models.generateContent({
                model: step.modelId,
                contents: [{ role: 'user', parts: [partPayload] }],
                config: {
                  responseModalities: ['AUDIO'],
                  speechConfig: {
                    voiceConfig: {
                      prebuiltVoiceConfig: { voiceName: chosenVoice },
                    },
                  },
                },
              });
            },
            idx === 0 ? 1 : 0
          );

          const audioPart = ttsRes.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.data);
          const base64Audio = audioPart?.inlineData?.data;
          if (!base64Audio) {
            throw new Error(`Model TTS (${step.modelId}) tidak mengembalikan data audio.`);
          }

          const rawBuf = Buffer.from(base64Audio, 'base64');
          const wavBuf = ensureWavBuffer(rawBuf);
          return res.json({
            audioUrl: `data:audio/wav;base64,${wavBuf.toString('base64')}`,
            mimeType: 'audio/wav',
            engineUsed: 'gemini',
            modelUsed: step.modelId,
            fallbackUsed,
            ...(fallbackUsed ? { fallbackFrom: primaryRequestedLabel } : {}),
          });
        } catch (stepErr) {
          lastErr = stepErr;
          const preview = maskErrorSecrets(
            stepErr instanceof Error ? stepErr.message : String(stepErr)
          ).slice(0, 120);
          if (idx < ttsChain.length - 1) {
            console.warn(
              `[Auto-Fallback TTS] ${step.label} gagal (${preview}) -> beralih ke ${ttsChain[idx + 1].label}`
            );
          }
        }
      }

      const { status, message } = extractFriendlyError(lastErr);
      return res.status(status).json({ error: message });
    } catch (err) {
      const { status, message } = extractFriendlyError(err);
      return res.status(status).json({ error: message });
    }
  });

  // =========================================================
  // Conversational Voice Producer Chat (Built-in Agent, External, or Gemini + Auto-Fallback)
  // =========================================================
  app.post('/api/ai/voice-chat', async (req, res) => {
    try {
      const {
        messages,
        channelName = 'AutoTube Studio',
        niche = 'Konten YouTube',
        externalProvider,
        useBuiltinAgent = false,
        builtinModelId,
        temperature = 0.7,
        enableAutoFallback = true,
        fallbackCandidates: clientFallbackCandidates,
      } = req.body ?? {};

      if (!Array.isArray(messages) || messages.length === 0) {
        return res.status(400).json({ error: 'Pesan percakapan tidak boleh kosong.' });
      }

      const cleanMessages = messages
        .slice(-20)
        .map((m: any) => ({
          role: m?.role === 'assistant' ? ('assistant' as const) : ('user' as const),
          content: String(m?.content || '').trim(),
        }))
        .filter((m: { role: 'user' | 'assistant'; content: string }) => Boolean(m.content));

      if (cleanMessages.length === 0) {
        return res.status(400).json({ error: 'Pesan pengguna tidak valid.' });
      }

      const systemInstruction = `Kamu adalah Produser & Konsultan Konten YouTube ahli di AutoTube Studio yang berbicara dalam Bahasa Indonesia secara natural, ramah, ringkas (maksimal 2-4 kalimat agar enak didengar via suara), dan praktis. Kamu membantu kreator channel "${String(channelName)}" (niche: ${String(niche)}) untuk brainstorming ide video, hook pembuka, struktur naskah, konsep thumbnail, dan strategi retensi penonton.`;

      const candidates = await buildServerTextCandidates({
        model: 'gemini-4-hydrogen',
        externalProvider,
        useBuiltinAgent,
        builtinModelId,
        enableAutoFallback,
        clientFallbackCandidates,
      });

      if (candidates.length === 0) {
        return res.status(400).json({
          error:
            'Tidak ada AI Agent atau Gemini key terkonfigurasi di server.',
        });
      }

      let lastErr: unknown;
      const primaryLabel = candidates[0].label;

      for (let idx = 0; idx < candidates.length; idx++) {
        const cand = candidates[idx];
        const retryBudget = idx === 0 ? 2 : 1;
        try {
          if (cand.providerType === 'external' && cand.externalProvider) {
            const reply = await withRetry(
              () =>
                callExternalChatCompletionText({
                  provider: cand.externalProvider!,
                  systemInstruction,
                  messages: cleanMessages,
                  temperature: Number(temperature) || 0.7,
                  timeoutMs: 150_000,
                }),
              retryBudget
            );
            return res.json({
              reply,
              modelUsed: cand.modelId,
              fallbackUsed: idx > 0,
              ...(idx > 0 ? { fallbackFrom: primaryLabel } : {}),
            });
          }

          if (cand.providerType === 'builtin') {
            const builtinProv = await resolveBuiltinAgentProvider(
              cand.modelId === 'auto' ? undefined : cand.modelId
            );
            if (!builtinProv) throw new Error('AI Agent Bawaan belum dikonfigurasi.');
            const reply = await withRetry(
              () =>
                callExternalChatCompletionText({
                  provider: builtinProv,
                  systemInstruction,
                  messages: cleanMessages,
                  temperature: Number(temperature) || 0.7,
                  timeoutMs: 150_000,
                }),
              retryBudget
            );
            return res.json({
              reply,
              modelUsed: builtinProv.modelId,
              fallbackUsed: idx > 0,
              ...(idx > 0 ? { fallbackFrom: primaryLabel } : {}),
            });
          }

          const ai = getAiClient(150_000);
          const response = await withRetry(
            () =>
              ai.models.generateContent({
                model: cand.modelId,
                contents: cleanMessages.map((m) => ({
                  role: m.role === 'assistant' ? 'model' : 'user',
                  parts: [{ text: m.content }],
                })),
                config: {
                  systemInstruction,
                  ...(isGemini4Model(cand.modelId) ? {} : { temperature: Number(temperature) || 0.7 }),
                  abortSignal: AbortSignal.timeout(120_000),
                },
              }),
            retryBudget
          );
          const reply = (response.text || '').trim();
          if (!reply) throw new Error('Model AI tidak mengembalikan jawaban.');
          return res.json({
            reply,
            modelUsed: cand.modelId,
            fallbackUsed: idx > 0,
            ...(idx > 0 ? { fallbackFrom: primaryLabel } : {}),
          });
        } catch (err) {
          lastErr = err;
          if (idx < candidates.length - 1) {
            console.warn(`[Auto-Fallback VoiceChat] ${cand.label} gagal -> beralih ke ${candidates[idx + 1].label}`);
          }
        }
      }

      const { status, message } = extractFriendlyError(lastErr);
      return res.status(status).json({ error: message });
    } catch (err) {
      const { status, message } = extractFriendlyError(err);
      return res.status(status).json({ error: message });
    }
  });

  const ffmpegCoreDir = path.resolve(__dirname, 'node_modules/@ffmpeg/core/dist/esm');
  if (fs.existsSync(ffmpegCoreDir)) {
    app.use('/ffmpeg', express.static(ffmpegCoreDir, { maxAge: '7d' }));
  }

  const distPath = path.resolve(__dirname, 'dist');
  const distIndexPath = path.join(distPath, 'index.html');

  if (isProduction && fs.existsSync(distIndexPath)) {
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        return res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
      }
      return res.sendFile(distIndexPath);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = http.createServer(app);
  // Allow long-running AI generation requests (up to 10 minutes) without premature Node socket closure
  server.requestTimeout = 600_000;
  server.headersTimeout = 65_000;
  server.keepAliveTimeout = 65_000;
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (reqUrl.pathname === '/api/live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', async (clientWs: WebSocket, req) => {
    let session: any = null;
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const voiceParam = url.searchParams.get('voice') || 'Zephyr';
      const liveModelParam = url.searchParams.get('model') || 'gemini-3.8-live';
      const channelName = url.searchParams.get('channelName') || 'AutoTube Studio';
      const niche = url.searchParams.get('niche') || 'Konten YouTube';
      const allowedVoices = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'];
      const chosenVoice = allowedVoices.includes(voiceParam) ? voiceParam : 'Zephyr';
      const chosenLiveModel =
        liveModelParam === 'gemini-3.8-live' ? liveModelParam : 'gemini-3.8-live';

      const ai = getAiClient();
      session = await ai.live.connect({
        model: chosenLiveModel,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: chosenVoice },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction: `Kamu adalah Produser & Konsultan Konten YouTube ahli di AutoTube Studio yang berbicara dalam Bahasa Indonesia secara natural, ramah, ringkas, dan praktis. Kamu membantu kreator channel "${channelName}" (niche: ${niche}) untuk brainstorming ide video, hook pembuka, struktur naskah, konsep thumbnail, dan strategi retensi penonton.`,
        },
        callbacks: {
          onopen: () => {
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ ready: true }));
            }
          },
          onmessage: (message: LiveServerMessage) => {
            if (clientWs.readyState !== WebSocket.OPEN) return;
            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              clientWs.send(
                JSON.stringify({ inputTranscript: content.inputTranscription.text })
              );
            }
            if (content?.outputTranscription?.text) {
              clientWs.send(
                JSON.stringify({ outputTranscript: content.outputTranscription.text })
              );
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                clientWs.send(JSON.stringify({ audio: part.inlineData.data }));
              }
            }
            if (content?.interrupted) {
              clientWs.send(JSON.stringify({ interrupted: true }));
            }
            if (content?.turnComplete) {
              clientWs.send(JSON.stringify({ turnComplete: true }));
            }
          },
          onerror: (err: any) => {
            console.error('Gemini Live API error:', err);
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(
                JSON.stringify({
                  error: 'Koneksi suara AI terputus. Periksa API key atau coba sambungkan kembali.',
                })
              );
            }
          },
          onclose: () => {
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ closed: true }));
            }
          },
        },
      });

      clientWs.on('message', (raw) => {
        if (!session) return;
        try {
          const parsed = JSON.parse(raw.toString());
          if (parsed.audio) {
            session.sendRealtimeInput({
              audio: {
                data: parsed.audio,
                mimeType: 'audio/pcm;rate=16000',
              },
            });
          } else if (parsed.text) {
            session.sendRealtimeInput({
              text: String(parsed.text),
            });
          }
        } catch (parseErr) {
          console.error('Live WS message parse error:', parseErr);
        }
      });

      clientWs.on('close', () => {
        try {
          session?.close?.();
        } catch {
          // ignore
        }
      });
    } catch (err) {
      const { message } = extractFriendlyError(err);
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ error: message }));
        clientWs.close();
      }
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`AutoTube Studio berjalan pada http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Gagal menjalankan server:', err);
  process.exit(1);
});
