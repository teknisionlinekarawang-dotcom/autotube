import { parseModelsPayload } from '../utils/modelDiscovery.ts';

export interface ExternalProviderConfig {
  baseUrl: string;
  apiKey?: string;
  modelId: string;
  name?: string;
}

export function normalizeOpenAiBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error('Base URL penyedia AI harus diawali http:// atau https://');
  }
  return trimmed
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/models$/i, '');
}

export function maskErrorSecrets(raw: string): string {
  return String(raw || '')
    .replace(/Bearer\s+[A-Za-z0-9._\-]{8,}/gi, 'Bearer [TERSEMBUNYI]')
    .replace(/\b(freellmapi|sk|nvapi|AIza)[-_A-Za-z0-9]{8,}\b/g, '[KUNCI-TERSEMBUNYI]');
}

function extractVideoArtifactFromResponse(payload: any): {
  videoUrl?: string;
  b64?: string;
  mimeType?: string;
  jobId?: string;
  status?: string;
} {
  const dataFirst = Array.isArray(payload?.data) ? payload.data[0] : undefined;
  const outputFirst = Array.isArray(payload?.output) ? payload.output[0] : payload?.output;
  const videoUrl =
    dataFirst?.url ||
    payload?.video_url ||
    payload?.videoUrl ||
    payload?.video?.url ||
    outputFirst?.url ||
    outputFirst?.video_url ||
    payload?.url ||
    payload?.result?.video_url ||
    payload?.result?.url;
  const b64 =
    dataFirst?.b64_json ||
    dataFirst?.b64 ||
    payload?.video_base64 ||
    payload?.video?.data ||
    payload?.b64_json;
  const mimeType =
    dataFirst?.mime_type ||
    payload?.mime_type ||
    payload?.mimeType ||
    'video/mp4';
  const jobId = payload?.id || payload?.task_id || payload?.job_id || payload?.request_id;
  const status = String(payload?.status || payload?.state || '').toLowerCase();
  return { videoUrl, b64, mimeType, jobId, status };
}

export function convertGeminiSchemaToJsonSchema(schema: any): any {
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, any> = {};
  for (const [key, val] of Object.entries(schema)) {
    if (key === 'type' && typeof val === 'string') {
      out.type = val.toLowerCase();
    } else if (key === 'properties' && val && typeof val === 'object') {
      const nextProps: Record<string, any> = {};
      for (const [pKey, pVal] of Object.entries(val)) {
        nextProps[pKey] = convertGeminiSchemaToJsonSchema(pVal);
      }
      out.properties = nextProps;
    } else if (key === 'items' && val && typeof val === 'object') {
      out.items = convertGeminiSchemaToJsonSchema(val);
    } else {
      out[key] = val;
    }
  }
  return out;
}

function findBalancedJsonSlice(text: string): string | null {
  const firstBrace = text.indexOf('{');
  const firstBracket = text.indexOf('[');
  let start = -1;
  if (firstBrace !== -1 && firstBracket !== -1) {
    start = Math.min(firstBrace, firstBracket);
  } else {
    start = Math.max(firstBrace, firstBracket);
  }
  if (start === -1) return null;

  const stack: string[] = [];
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      stack.push('}');
    } else if (ch === '[') {
      stack.push(']');
    } else if (ch === '}' || ch === ']') {
      if (stack.length > 0 && stack[stack.length - 1] === ch) {
        stack.pop();
        if (stack.length === 0) {
          return text.slice(start, i + 1);
        }
      }
    }
  }

  // Fallback to outermost span if slightly malformed
  const openCh = text[start];
  const closeCh = openCh === '{' ? '}' : ']';
  const lastClose = text.lastIndexOf(closeCh);
  if (lastClose > start) {
    return text.slice(start, lastClose + 1);
  }
  return null;
}

function repairCommonJsonIssues(jsonStr: string): string {
  // 1. Escape unescaped literal control chars (\n, \r, \t) inside string literals
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < jsonStr.length; i++) {
    const ch = jsonStr[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === '\\') {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inString = false;
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\r') {
        out += '\\r';
      } else if (ch === '\t') {
        out += '\\t';
      } else {
        out += ch;
      }
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  // 2. Remove trailing commas before } or ]
  return out.replace(/,\s*([}\]])/g, '$1');
}

function stripThinkingBlocks(rawText: string): string {
  let cleaned = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();

  // Handle unclosed leading <think>... before JSON starts
  if (/<think>/i.test(cleaned)) {
    const braceIdx = cleaned.search(/[\{\[]/);
    const thinkIdx = cleaned.search(/<think>/i);
    if (thinkIdx !== -1 && (braceIdx === -1 || thinkIdx < braceIdx)) {
      cleaned = braceIdx !== -1 ? cleaned.slice(braceIdx).trim() : cleaned.replace(/<think>[\s\S]*/gi, '').trim();
    }
  }
  return cleaned;
}

export function extractJsonFromModelText(rawText: string, fallbackReasoningText?: string): any {
  const tryParseCandidate = (input: string): { ok: true; value: any } | { ok: false } => {
    let cleaned = stripThinkingBlocks(input);
    const fenceMatch = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(cleaned);
    if (fenceMatch?.[1]) {
      cleaned = fenceMatch[1].trim();
    }
    if (!cleaned) return { ok: false };

    const attempts: string[] = [cleaned];
    const balanced = findBalancedJsonSlice(cleaned);
    if (balanced && balanced !== cleaned) {
      attempts.push(balanced);
    }

    for (const cand of attempts) {
      try {
        return { ok: true, value: JSON.parse(cand) };
      } catch {
        try {
          return { ok: true, value: JSON.parse(repairCommonJsonIssues(cand)) };
        } catch {
          // continue
        }
      }
    }
    return { ok: false };
  };

  const primary = tryParseCandidate(rawText);
  if (primary.ok) return primary.value;

  if (fallbackReasoningText && fallbackReasoningText.trim()) {
    const secondary = tryParseCandidate(fallbackReasoningText);
    if (secondary.ok) return secondary.value;
  }

  throw new Error('Respons model eksternal tidak berformat JSON yang valid.');
}

function parseRetryAfterHeaderMs(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const asNum = Number(headerVal);
  if (Number.isFinite(asNum) && asNum > 0) {
    return Math.round(asNum * 1000);
  }
  const asDate = Date.parse(headerVal);
  if (Number.isFinite(asDate)) {
    const diff = asDate - Date.now();
    return diff > 0 ? diff : undefined;
  }
  return undefined;
}

function buildHeaders(apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey && apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  return headers;
}

const NON_EMPTY_ARRAY_KEYS = new Set([
  'items',
  'titles',
  'hooks',
  'segments',
  'thumbnails',
  'scenes',
  'translatedLines',
  'ideas',
  'nextVideoIdeas',
]);

export function validateStructuredJsonShape(parsed: any, schema: any): void {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Respons model eksternal tidak berformat JSON yang valid.');
  }
  if (Object.keys(parsed).length === 0) {
    throw new Error('Respons model eksternal tidak berformat JSON yang valid.');
  }
  const required: unknown = schema?.required;
  if (Array.isArray(required)) {
    for (const reqKey of required) {
      if (typeof reqKey !== 'string') continue;
      if (parsed[reqKey] === undefined || parsed[reqKey] === null) {
        throw new Error(`Respons model eksternal tidak berformat JSON yang valid (field "${reqKey}" hilang).`);
      }
      if (NON_EMPTY_ARRAY_KEYS.has(reqKey) && (!Array.isArray(parsed[reqKey]) || parsed[reqKey].length === 0)) {
        throw new Error(`Respons model eksternal tidak berformat JSON yang valid (daftar "${reqKey}" kosong).`);
      }
    }
  }
}

export async function callExternalChatCompletionJson(opts: {
  provider: ExternalProviderConfig;
  systemInstruction?: string;
  prompt: string;
  responseSchema: unknown;
  temperature?: number;
  timeoutMs?: number;
}): Promise<any> {
  const baseUrl = normalizeOpenAiBaseUrl(opts.provider.baseUrl);
  const jsonSchema = convertGeminiSchemaToJsonSchema(opts.responseSchema);
  const timeoutMs = opts.timeoutMs ?? 240_000;

  const strictSystem = [
    opts.systemInstruction || 'Kamu adalah asisten perencana konten YouTube profesional.',
    'ATURAN OUTPUT WAJIB: Kembalikan HANYA JSON valid (tanpa teks pembuka, tanpa markdown fence, tanpa blok <think>) yang mengikuti skema JSON berikut secara persis:',
    JSON.stringify(jsonSchema),
  ].join('\n\n');

  const sendRequest = async (useJsonObjectFormat: boolean, includeMaxTokens: boolean) => {
    const body: Record<string, any> = {
      model: opts.provider.modelId,
      messages: [
        { role: 'system', content: strictSystem },
        { role: 'user', content: opts.prompt },
      ],
    };
    if (includeMaxTokens) {
      body.max_tokens = 8192;
    }
    if (typeof opts.temperature === 'number') {
      body.temperature = Math.max(0, Math.min(2, opts.temperature));
    }
    if (useJsonObjectFormat) {
      body.response_format = { type: 'json_object' };
    }

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: buildHeaders(opts.provider.apiKey),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });

    const text = await res.text();
    let jsonBody: any = null;
    try {
      jsonBody = JSON.parse(text);
    } catch {
      // ignore non-json error body
    }

    if (!res.ok) {
      const errMsg = maskErrorSecrets(
        jsonBody?.error?.message ||
          jsonBody?.message ||
          text ||
          `HTTP ${res.status}`
      );
      const error = new Error(
        `Penyedia AI eksternal gagal (${res.status}): ${errMsg}`
      ) as Error & { status?: number; retryAfterMs?: number };
      error.status = res.status;
      error.retryAfterMs = parseRetryAfterHeaderMs(res.headers.get('retry-after'));
      throw error;
    }

    const messageObj = jsonBody?.choices?.[0]?.message;
    const content = typeof messageObj?.content === 'string' ? messageObj.content : '';
    const reasoning =
      typeof messageObj?.reasoning_content === 'string'
        ? messageObj.reasoning_content
        : typeof messageObj?.reasoning === 'string'
          ? messageObj.reasoning
          : '';

    if (!content.trim() && !reasoning.trim()) {
      throw new Error('Model AI eksternal mengembalikan respons teks kosong.');
    }
    const parsed = extractJsonFromModelText(content, reasoning);
    validateStructuredJsonShape(parsed, jsonSchema);
    return parsed;
  };

  try {
    return await sendRequest(true, true);
  } catch (err: any) {
    const msg = String(err?.message || '').toLowerCase();
    // If gateway rejects max_tokens parameter, retry without it first
    if (
      (err?.status === 400 || err?.status === 422) &&
      (msg.includes('max_tokens') || msg.includes('max_completion_tokens'))
    ) {
      try {
        return await sendRequest(true, false);
      } catch (innerErr: any) {
        const innerMsg = String(innerErr?.message || '').toLowerCase();
        if (
          innerErr?.status === 400 ||
          innerErr?.status === 422 ||
          innerMsg.includes('response_format') ||
          innerMsg.includes('json_object') ||
          innerMsg.includes('tidak berformat json') ||
          innerMsg.includes('respons teks kosong')
        ) {
          return await sendRequest(false, false);
        }
        throw innerErr;
      }
    }

    const shouldRetryPlain =
      err?.status === 400 ||
      err?.status === 422 ||
      msg.includes('response_format') ||
      msg.includes('json_object') ||
      msg.includes('tidak berformat json') ||
      msg.includes('respons teks kosong');
    if (shouldRetryPlain) {
      return await sendRequest(false, true);
    }
    throw err;
  }
}

export async function callExternalChatCompletionText(opts: {
  provider: ExternalProviderConfig;
  systemInstruction?: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  temperature?: number;
  timeoutMs?: number;
}): Promise<string> {
  const { provider, systemInstruction, messages, temperature = 0.7, timeoutMs = 150_000 } = opts;
  const baseUrl = normalizeOpenAiBaseUrl(provider.baseUrl);
  const endpoint = `${baseUrl}/chat/completions`;

  const chatMessages: Array<{ role: string; content: string }> = [];
  if (systemInstruction?.trim()) {
    chatMessages.push({ role: 'system', content: systemInstruction.trim() });
  }
  for (const m of messages) {
    if (m.content.trim()) {
      chatMessages.push({ role: m.role, content: m.content.trim() });
    }
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: buildHeaders(provider.apiKey),
    body: JSON.stringify({
      model: provider.modelId,
      messages: chatMessages,
      temperature: Math.min(Math.max(temperature, 0), 1.4),
      max_tokens: 2048,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const rawBody = await res.text();
  let parsedResponse: any = null;
  try {
    parsedResponse = JSON.parse(rawBody);
  } catch {
    // Non-JSON error body
  }

  if (!res.ok) {
    const errMsg = maskErrorSecrets(
      parsedResponse?.error?.message ||
        parsedResponse?.message ||
        rawBody ||
        `HTTP ${res.status}`
    );
    const error = new Error(
      `Penyedia AI eksternal (${provider.name || provider.modelId}) gagal (${res.status}): ${errMsg}`
    ) as Error & { status?: number; retryAfterMs?: number };
    error.status = res.status;
    error.retryAfterMs = parseRetryAfterHeaderMs(res.headers.get('retry-after'));
    throw error;
  }

  const messageObj = parsedResponse?.choices?.[0]?.message;
  const content = stripThinkingBlocks(
    String(messageObj?.content || messageObj?.reasoning_content || '')
  );
  if (!content) {
    throw new Error('Model AI tidak mengembalikan respons teks.');
  }
  return content;
}

export async function testExternalProviderConnection(provider: ExternalProviderConfig): Promise<{
  ok: boolean;
  latencyMs: number;
  sampleReply: string;
}> {
  const baseUrl = normalizeOpenAiBaseUrl(provider.baseUrl);
  const started = Date.now();
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: buildHeaders(provider.apiKey),
    body: JSON.stringify({
      model: provider.modelId,
      messages: [
        { role: 'user', content: 'Jawab singkat satu kata: Siap' },
      ],
      max_tokens: 32,
    }),
    signal: AbortSignal.timeout(45_000),
  });
  const latencyMs = Date.now() - started;
  const raw = await res.text();
  let parsed: any = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // ignore
  }
  if (!res.ok) {
    const detail = maskErrorSecrets(
      parsed?.error?.message || parsed?.message || raw || `HTTP ${res.status}`
    );
    throw new Error(`Koneksi gagal (${res.status}): ${detail}`);
  }
  const reply = String(parsed?.choices?.[0]?.message?.content || 'Terhubung').trim();
  return { ok: true, latencyMs, sampleReply: reply.slice(0, 80) };
}

export async function listExternalProviderModels(
  rawBaseUrl: string,
  apiKey?: string
): Promise<string[]> {
  const baseUrl = normalizeOpenAiBaseUrl(rawBaseUrl);
  const headers = buildHeaders(apiKey);

  const candidateUrls = [`${baseUrl}/models`];
  if (!/\/v\d+$/i.test(baseUrl)) {
    candidateUrls.push(`${baseUrl}/v1/models`);
  }

  let lastStatus = 0;
  let lastErrText = '';

  for (const endpoint of candidateUrls) {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(25000),
    }).catch(() => null);

    if (res?.ok) {
      const data: unknown = await res.json().catch(() => null);
      const list = parseModelsPayload(data);
      if (list.length > 0) {
        return list;
      }
    } else if (res) {
      lastStatus = res.status;
      lastErrText = maskErrorSecrets(await res.text().catch(() => ''));
    }
  }

  // Fallback for Ollama native /api/tags if user entered http://localhost:11434 or .../v1
  const rootUrl = baseUrl.replace(/\/v1$/i, '');
  const ollamaRes = await fetch(`${rootUrl}/api/tags`, {
    method: 'GET',
    signal: AbortSignal.timeout(12000),
  }).catch(() => null);

  if (ollamaRes?.ok) {
    const tags: unknown = await ollamaRes.json().catch(() => null);
    const names = parseModelsPayload(tags);
    if (names.length > 0) {
      return names;
    }
  }

  if (lastStatus >= 400) {
    throw new Error(
      `Gagal mengambil daftar model (${lastStatus}): ${lastErrText || 'Periksa URL & API key'}`
    );
  }
  return [];
}

export async function callExternalVideoGeneration(opts: {
  provider: ExternalProviderConfig;
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  duration: string;
  resolution: '360p' | '720p' | '1080p';
  sourceImageDataUrl?: string;
}): Promise<{ videoUrl: string; mimeType: string }> {
  const baseUrl = normalizeOpenAiBaseUrl(opts.provider.baseUrl);
  const headers = buildHeaders(opts.provider.apiKey);
  const seconds = Math.max(3, Math.min(15, parseInt(opts.duration, 10) || 6));
  const size = opts.aspectRatio === '9:16' ? '720x1280' : '1280x720';

  const body: Record<string, any> = {
    model: opts.provider.modelId,
    prompt: opts.prompt,
    aspect_ratio: opts.aspectRatio,
    duration: seconds,
    seconds,
    resolution: opts.resolution,
    size,
  };
  if (opts.sourceImageDataUrl) {
    body.image_url = opts.sourceImageDataUrl;
    body.image = opts.sourceImageDataUrl;
  }

  const candidateEndpoints = /\/videos?(\/generations)?$/i.test(baseUrl)
    ? [baseUrl]
    : [`${baseUrl}/videos/generations`, `${baseUrl}/videos`, `${baseUrl}/video/generations`];

  let activeEndpoint = candidateEndpoints[0];
  let responseJson: any = null;
  let lastStatus = 0;
  let lastErrorText = '';

  for (const endpoint of candidateEndpoints) {
    activeEndpoint = endpoint;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(240_000),
    });
    const raw = await res.text();
    let parsed: any = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // ignore non-json
    }
    if (res.ok) {
      responseJson = parsed;
      break;
    }
    lastStatus = res.status;
    lastErrorText = maskErrorSecrets(
      parsed?.error?.message || parsed?.message || parsed?.detail || raw || `HTTP ${res.status}`
    );
    if (res.status !== 404 && res.status !== 405) {
      const error = new Error(
        `Penyedia Video AI eksternal (${opts.provider.name || opts.provider.modelId}) gagal (${res.status}): ${lastErrorText}`
      ) as Error & { status?: number };
      error.status = res.status;
      throw error;
    }
  }

  if (!responseJson) {
    throw new Error(
      `Endpoint penyedia (${opts.provider.name || opts.provider.modelId}) tidak mendukung API generasi video (${lastStatus || 404}): ${lastErrorText || 'Coba gunakan Gemini Omni Flash atau endpoint Video AI yang kompatibel.'}`
    );
  }

  let extracted = extractVideoArtifactFromResponse(responseJson);

  // Poll async jobs if provider returned a queued/processing job id without video url yet
  if (
    !extracted.videoUrl &&
    !extracted.b64 &&
    extracted.jobId &&
    ['queued', 'pending', 'processing', 'in_progress', 'running', 'submitted'].includes(
      extracted.status || ''
    )
  ) {
    const jobId = extracted.jobId;
    const statusBase = activeEndpoint.replace(/\/generations$/i, '');
    for (let attempt = 0; attempt < 36; attempt++) {
      await new Promise((r) => setTimeout(r, 5000));
      const pollRes = await fetch(`${statusBase}/${encodeURIComponent(jobId)}`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(25000),
      });
      if (!pollRes.ok) continue;
      const pollJson = await pollRes.json().catch(() => null);
      if (!pollJson) continue;
      extracted = extractVideoArtifactFromResponse(pollJson);
      if (extracted.status === 'failed' || extracted.status === 'error') {
        throw new Error(
          pollJson?.error?.message || 'Tugas pembuatan video pada penyedia eksternal gagal.'
        );
      }
      if (extracted.videoUrl || extracted.b64) break;
    }
  }

  if (extracted.b64) {
    const mimeType = extracted.mimeType || 'video/mp4';
    return {
      videoUrl: `data:${mimeType};base64,${extracted.b64}`,
      mimeType,
    };
  }

  if (extracted.videoUrl) {
    if (extracted.videoUrl.startsWith('data:')) {
      return {
        videoUrl: extracted.videoUrl,
        mimeType: extracted.mimeType || 'video/mp4',
      };
    }
    try {
      const dl = await fetch(extracted.videoUrl, {
        headers: opts.provider.apiKey ? { Authorization: `Bearer ${opts.provider.apiKey}` } : undefined,
        signal: AbortSignal.timeout(60000),
      });
      if (dl.ok) {
        const mimeType = dl.headers.get('content-type') || extracted.mimeType || 'video/mp4';
        const buf = Buffer.from(await dl.arrayBuffer());
        return {
          videoUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
          mimeType,
        };
      }
    } catch {
      // Fallback to direct URL if server fetch fails
    }
    return {
      videoUrl: extracted.videoUrl,
      mimeType: extracted.mimeType || 'video/mp4',
    };
  }

  throw new Error(
    `Penyedia (${opts.provider.name || opts.provider.modelId}) tidak mengembalikan video yang dapat diputar.`
  );
}
