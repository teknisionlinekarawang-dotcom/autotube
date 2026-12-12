import type { ExternalAiProvider, ExternalAiProviderPreset } from '../types';

export function parseModelsPayload(payload: unknown): string[] {
  const rawList: unknown[] = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as any)?.data)
      ? (payload as any).data
      : Array.isArray((payload as any)?.models)
        ? (payload as any).models
        : [];

  const extracted = rawList
    .map((entry) => {
      if (typeof entry === 'string') return entry.trim();
      if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>;
        const candidate = obj.id ?? obj.name ?? obj.model ?? obj.modelId;
        return typeof candidate === 'string' ? candidate.trim() : '';
      }
      return '';
    })
    .filter((id): id is string => Boolean(id));

  return Array.from(new Set(extracted)).sort((a, b) => a.localeCompare(b));
}

export function filterModelsByQuery(models: string[], searchQuery: string): string[] {
  const tokens = searchQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return models;
  return models.filter((model) => {
    const lower = model.toLowerCase();
    return tokens.every((tok) => lower.includes(tok));
  });
}

function normalizeUrlForCompare(raw: string): string {
  return raw
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/models$/i, '')
    .toLowerCase();
}

export function buildBatchExternalProviders(opts: {
  existingProviders: ExternalAiProvider[];
  baseName: string;
  preset: ExternalAiProviderPreset;
  baseUrl: string;
  apiKey: string;
  selectedModels: string[];
}): {
  nextProviders: ExternalAiProvider[];
  addedCount: number;
  skippedCount: number;
  firstAddedId?: string;
} {
  const cleanUrl = opts.baseUrl.trim().replace(/\/+$/, '');
  const compareUrl = normalizeUrlForCompare(cleanUrl);
  const cleanBaseName = opts.baseName.trim() || 'API AI Eksternal';
  const now = Date.now();

  const existingKeys = new Set(
    opts.existingProviders.map(
      (p) => `${normalizeUrlForCompare(p.baseUrl)}::${p.modelId.trim()}`
    )
  );

  const uniqueSelected = Array.from(
    new Set(opts.selectedModels.map((m) => m.trim()).filter(Boolean))
  );

  const created: ExternalAiProvider[] = [];
  let skippedCount = 0;

  uniqueSelected.forEach((modelId, idx) => {
    const key = `${compareUrl}::${modelId}`;
    if (existingKeys.has(key)) {
      skippedCount += 1;
      return;
    }
    existingKeys.add(key);

    const shortModel = modelId.includes('/') ? modelId.split('/').pop() || modelId : modelId;
    const providerName =
      uniqueSelected.length === 1
        ? cleanBaseName
        : `${cleanBaseName} (${shortModel})`;

    created.push({
      id: `ext-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      name: providerName,
      preset: opts.preset,
      baseUrl: cleanUrl,
      apiKey: opts.apiKey.trim(),
      modelId,
      enabled: true,
      createdAt: new Date().toISOString(),
    });
  });

  return {
    nextProviders: [...opts.existingProviders, ...created],
    addedCount: created.length,
    skippedCount,
    firstAddedId: created[0]?.id,
  };
}
