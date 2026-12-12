export interface AsyncQueueOptions {
  maxConcurrency?: number;
  minIntervalMs?: number;
}

export function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

/**
 * Sequential / paced async queue so concurrent UI actions or multi-step pipelines
 * never flood the AI endpoint with simultaneous or zero-delay burst requests.
 */
export class AsyncPacedQueue {
  private readonly maxConcurrency: number;
  private readonly minIntervalMs: number;
  private activeCount = 0;
  private lastFinishedAt = 0;
  private readonly waiters: Array<{
    fn: () => Promise<any>;
    resolve: (val: any) => void;
    reject: (err: unknown) => void;
  }> = [];

  constructor(options: AsyncQueueOptions = {}) {
    this.maxConcurrency = Math.max(1, options.maxConcurrency ?? 1);
    this.minIntervalMs = Math.max(0, options.minIntervalMs ?? 1000);
  }

  get pendingCount(): number {
    return this.waiters.length;
  }

  get active(): number {
    return this.activeCount;
  }

  enqueue<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.waiters.push({ fn, resolve, reject });
      this.drain();
    });
  }

  private drain(): void {
    while (this.activeCount < this.maxConcurrency && this.waiters.length > 0) {
      const next = this.waiters.shift();
      if (!next) break;
      this.activeCount += 1;
      void this.runItem(next);
    }
  }

  private async runItem(item: {
    fn: () => Promise<any>;
    resolve: (val: any) => void;
    reject: (err: unknown) => void;
  }): Promise<void> {
    try {
      if (this.minIntervalMs > 0 && this.lastFinishedAt > 0) {
        const elapsed = Date.now() - this.lastFinishedAt;
        const waitMs = this.minIntervalMs - elapsed;
        if (waitMs > 0) {
          await sleepMs(waitMs);
        }
      }
      const result = await item.fn();
      item.resolve(result);
    } catch (err) {
      item.reject(err);
    } finally {
      this.lastFinishedAt = Date.now();
      this.activeCount = Math.max(0, this.activeCount - 1);
      this.drain();
    }
  }
}

export function isTransientAiError(err: unknown): boolean {
  const anyErr = err as { status?: number; name?: string; code?: string; message?: string } | null;
  const status = typeof anyErr?.status === 'number' ? anyErr.status : 0;
  const name = String(anyErr?.name || '');
  const code = String(anyErr?.code || '');
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();

  // Never retry auth / missing credentials / invalid endpoint URLs
  if (
    status === 401 ||
    status === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied') ||
    lower.includes('belum dikonfigurasi') ||
    lower.includes('wajib diisi') ||
    lower.includes('harus diawali http')
  ) {
    return false;
  }

  if (status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }

  if (name === 'TimeoutError' || name === 'AbortError' || name === 'SyntaxError') {
    return true;
  }

  if (
    code === 'ETIMEDOUT' ||
    code === 'ECONNRESET' ||
    code === 'ECONNREFUSED' ||
    code === 'EAI_AGAIN' ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'UND_ERR_BODY_TIMEOUT' ||
    code === 'UND_ERR_CONNECT_TIMEOUT'
  ) {
    return true;
  }

  return (
    /\b(408|429|500|502|503|504)\b/.test(msg) ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('overloaded') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('aborted') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset') ||
    lower.includes('econnrefused') ||
    lower.includes('socket hang up') ||
    lower.includes('fetch failed') ||
    lower.includes('failed to fetch') ||
    lower.includes('network error') ||
    lower.includes('respons ai kosong') ||
    lower.includes('respons teks kosong') ||
    lower.includes('tidak mengembalikan jawaban') ||
    lower.includes('tidak mengembalikan respons') ||
    lower.includes('tidak berformat json') ||
    lower.includes('output non-json') ||
    lower.includes('unexpected token') ||
    lower.includes('unexpected end of json') ||
    lower.includes('unterminated string')
  );
}

export function extractRetryAfterMs(err: unknown): number | undefined {
  const anyErr = err as { retryAfterMs?: number } | null;
  if (typeof anyErr?.retryAfterMs === 'number' && Number.isFinite(anyErr.retryAfterMs) && anyErr.retryAfterMs > 0) {
    return anyErr.retryAfterMs;
  }
  return undefined;
}

export function computeRetryDelayMs(
  attempt: number,
  baseMs = 1500,
  retryAfterMs?: number,
  jitterMs = 0
): number {
  const backoff = Math.min(30_000, baseMs * Math.pow(2, Math.max(0, attempt)));
  const safeRetryAfter =
    typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0
      ? Math.min(45_000, retryAfterMs)
      : 0;
  return Math.max(backoff, safeRetryAfter) + Math.max(0, jitterMs);
}

export function chunkPlanDays(totalDays: number, chunkSize = 10): number[] {
  const safeTotal = Math.max(1, Math.round(totalDays));
  const safeChunk = Math.max(1, Math.round(chunkSize));
  const chunks: number[] = [];
  let remaining = safeTotal;
  while (remaining > 0) {
    const take = Math.min(safeChunk, remaining);
    chunks.push(take);
    remaining -= take;
  }
  return chunks;
}
