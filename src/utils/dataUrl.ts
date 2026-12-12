export interface ParsedDataUrl {
  mimeType: string;
  data: string;
}

/**
 * Parses a base64 data URL, including MIME types with extra parameters such as
 * `data:audio/webm;codecs=opus;base64,...` produced by browser MediaRecorder.
 */
export function parseDataUrl(dataUrl: string): ParsedDataUrl | null {
  if (!dataUrl) return null;
  const trimmed = dataUrl.trim();
  const match = /^data:([^;,]+)(?:;[^,]+)*;base64,(.+)$/is.exec(trimmed);
  if (!match) return null;
  return {
    mimeType: match[1].trim().toLowerCase(),
    data: match[2].replace(/\s+/g, ''),
  };
}

export function normalizeAudioMimeType(mimeType: string): string {
  const clean = mimeType.split(';')[0].trim().toLowerCase();
  if (clean === 'audio/wave' || clean === 'audio/x-wav') return 'audio/wav';
  if (clean === 'audio/x-m4a' || clean === 'audio/m4a') return 'audio/mp4';
  if (clean === 'audio/mp3') return 'audio/mpeg';
  if (clean === 'video/webm') return 'audio/webm';
  return clean || 'audio/webm';
}
