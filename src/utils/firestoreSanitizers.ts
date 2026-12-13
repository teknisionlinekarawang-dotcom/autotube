import type { GeneratedAsset, VideoPackage } from '../types';

export function sanitizeFirestoreId(raw: string | undefined, fallbackPrefix = 'doc'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  return cleaned || `${fallbackPrefix}_${Date.now()}`;
}

export function stripUndefinedDeep<T>(val: T): T {
  if (Array.isArray(val)) {
    return val.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (val && typeof val === 'object' && !(val instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return val;
}

export function clampString(val: unknown, fallback: string, maxLen: number): string {
  const s = String(val ?? '').trim();
  const effective = s || fallback;
  return effective.slice(0, maxLen);
}

export function normalizeCalendarDateString(rawDate: unknown): string {
  const s = String(rawDate ?? '').trim();
  if (s.length >= 8 && s.length <= 32) return s;
  return new Date().toISOString().slice(0, 10);
}

export function isOversizedDataUrl(val: unknown, maxLen = 120_000): boolean {
  return typeof val === 'string' && val.startsWith('data:') && val.length > maxLen;
}

export function isBlobMediaUrl(val: unknown): boolean {
  return typeof val === 'string' && val.startsWith('blob:');
}

export function isNonPersistableMediaUrl(val: unknown, maxLen = 120_000): boolean {
  if (typeof val !== 'string') return false;
  return val.startsWith('blob:') || (val.startsWith('data:') && val.length > maxLen);
}

export function sanitizePackageBlobUrls(pkg: VideoPackage): VideoPackage {
  return stripUndefinedDeep({
    ...pkg,
    thumbnails: (pkg.thumbnails || []).map((t) => ({
      ...t,
      imageUrl: isBlobMediaUrl(t.imageUrl) ? undefined : t.imageUrl,
    })),
    scenes: (pkg.scenes || []).map((s) => ({
      ...s,
      imageUrl: isBlobMediaUrl(s.imageUrl) ? undefined : s.imageUrl,
      videoUrl: isBlobMediaUrl(s.videoUrl) ? undefined : s.videoUrl,
      audioUrl: isBlobMediaUrl(s.audioUrl) ? undefined : s.audioUrl,
    })),
    audio: pkg.audio
      ? {
          ...pkg.audio,
          fullAudioUrl: isBlobMediaUrl(pkg.audio.fullAudioUrl)
            ? undefined
            : pkg.audio.fullAudioUrl,
          bgmAudioUrl: isBlobMediaUrl(pkg.audio.bgmAudioUrl)
            ? undefined
            : pkg.audio.bgmAudioUrl,
        }
      : undefined,
  });
}

export function sanitizePackageForFirestore(pkg: VideoPackage): VideoPackage {
  const cloned = stripUndefinedDeep({
    ...pkg,
    thumbnails: (pkg.thumbnails || []).map((t) => ({
      ...t,
      imageUrl: isNonPersistableMediaUrl(t.imageUrl, 90_000) ? undefined : t.imageUrl,
    })),
    scenes: (pkg.scenes || []).map((s) => ({
      ...s,
      imageUrl: isNonPersistableMediaUrl(s.imageUrl, 60_000) ? undefined : s.imageUrl,
      videoUrl: isNonPersistableMediaUrl(s.videoUrl, 60_000) ? undefined : s.videoUrl,
      audioUrl: isNonPersistableMediaUrl(s.audioUrl, 40_000) ? undefined : s.audioUrl,
    })),
    audio: pkg.audio
      ? {
          ...pkg.audio,
          fullAudioUrl: isNonPersistableMediaUrl(pkg.audio.fullAudioUrl, 60_000)
            ? undefined
            : pkg.audio.fullAudioUrl,
          bgmAudioUrl: isNonPersistableMediaUrl(pkg.audio.bgmAudioUrl, 60_000)
            ? undefined
            : pkg.audio.bgmAudioUrl,
        }
      : undefined,
  });
  return stripUndefinedDeep(cloned);
}

export function sanitizeAssetForFirestore(asset: GeneratedAsset): {
  model: GeneratedAsset;
  truncatedMedia: boolean;
} {
  const oversized = typeof asset.dataUrl === 'string' && asset.dataUrl.length > 800_000;
  const validAssetType: GeneratedAsset['assetType'] =
    asset.assetType === 'video' || asset.assetType === 'image' || asset.assetType === 'music'
      ? asset.assetType
      : 'image';

  return {
    truncatedMedia: oversized,
    model: {
      ...asset,
      assetType: validAssetType,
      title: clampString(asset.title, 'Aset AI Studio', 240),
      prompt: String(asset.prompt || '').slice(0, 4000),
      modelUsed: clampString(asset.modelUsed, 'gemini', 128),
      mimeType: clampString(asset.mimeType, 'application/octet-stream', 128),
      aspectRatio: asset.aspectRatio ? String(asset.aspectRatio).slice(0, 16) : '',
      lyrics: asset.lyrics ? String(asset.lyrics).slice(0, 12000) : '',
      dataUrl: oversized ? '' : String(asset.dataUrl || ''),
    },
  };
}
