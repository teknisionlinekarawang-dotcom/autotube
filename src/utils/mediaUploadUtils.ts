import type { Scene, ScriptSegment } from '../types';
import {
  estimateSpeakingDurationSec,
  formatTimestampSRT,
  formatTimestampVTT,
} from './subtitleUtils.ts';

export type UploadMediaKind = 'image' | 'video' | 'audio' | 'subtitle' | 'script';

export interface SubtitleCue {
  index: number;
  startSec: number;
  endSec: number;
  text: string;
}

export interface FileMetaLike {
  name: string;
  type?: string;
  size: number;
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'webm', 'flac']);
const SUBTITLE_EXTS = new Set(['srt', 'vtt', 'txt']);
const SCRIPT_EXTS = new Set(['txt', 'md', 'srt', 'vtt']);

const MAX_BYTES_BY_KIND: Record<UploadMediaKind, number> = {
  image: 20 * 1024 * 1024,
  video: 250 * 1024 * 1024,
  audio: 60 * 1024 * 1024,
  subtitle: 5 * 1024 * 1024,
  script: 5 * 1024 * 1024,
};

export function extractFileExtension(filename: string): string {
  const clean = filename.trim().toLowerCase();
  const idx = clean.lastIndexOf('.');
  if (idx < 0 || idx === clean.length - 1) return '';
  return clean.slice(idx + 1);
}

export function stripFileExtension(filename: string): string {
  const clean = filename.trim();
  const idx = clean.lastIndexOf('.');
  if (idx <= 0) return clean || 'Media Unggahan';
  return clean.slice(0, idx);
}

export function validateMediaFile(
  file: FileMetaLike,
  kind: UploadMediaKind
): { ok: true; ext: string } | { ok: false; error: string } {
  if (!file || !file.name) {
    return { ok: false, error: 'File tidak ditemukan.' };
  }
  if (file.size <= 0) {
    return { ok: false, error: `File "${file.name}" kosong (0 byte).` };
  }

  const maxBytes = MAX_BYTES_BY_KIND[kind];
  if (file.size > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    return {
      ok: false,
      error: `Ukuran file "${file.name}" melebihi batas ${maxMb} MB.`,
    };
  }

  const ext = extractFileExtension(file.name);
  const mime = (file.type || '').toLowerCase();

  if (kind === 'image') {
    if (IMAGE_EXTS.has(ext) || mime.startsWith('image/')) {
      return { ok: true, ext: ext || 'png' };
    }
    return {
      ok: false,
      error: `Format gambar tidak didukung ("${file.name}"). Gunakan PNG, JPG, WEBP, atau GIF.`,
    };
  }

  if (kind === 'video') {
    if (VIDEO_EXTS.has(ext) || mime.startsWith('video/')) {
      return { ok: true, ext: ext || 'mp4' };
    }
    return {
      ok: false,
      error: `Format video tidak didukung ("${file.name}"). Gunakan MP4, WEBM, atau MOV.`,
    };
  }

  if (kind === 'audio') {
    if (AUDIO_EXTS.has(ext) || mime.startsWith('audio/')) {
      return { ok: true, ext: ext || 'mp3' };
    }
    return {
      ok: false,
      error: `Format audio tidak didukung ("${file.name}"). Gunakan MP3, WAV, M4A, OGG, atau WEBM.`,
    };
  }

  if (kind === 'subtitle') {
    if (SUBTITLE_EXTS.has(ext) || mime.startsWith('text/')) {
      return { ok: true, ext: ext || 'srt' };
    }
    return {
      ok: false,
      error: `Format subtitle tidak didukung ("${file.name}"). Gunakan file .SRT, .VTT, atau .TXT.`,
    };
  }

  if (SCRIPT_EXTS.has(ext) || mime.startsWith('text/')) {
    return { ok: true, ext: ext || 'txt' };
  }
  return {
    ok: false,
    error: `Format file naskah tidak didukung ("${file.name}"). Gunakan .TXT, .MD, .SRT, atau .VTT.`,
  };
}

export function parseSubtitleTimestampToSec(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length < 2 || parts.length > 3) return null;

  let hours = 0;
  let minutes = 0;
  let seconds = 0;

  if (parts.length === 3) {
    hours = Number(parts[0]);
    minutes = Number(parts[1]);
    seconds = Number(parts[2]);
  } else {
    minutes = Number(parts[0]);
    seconds = Number(parts[1]);
  }

  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return null;
  }
  if (hours < 0 || minutes < 0 || seconds < 0) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

function cleanSubtitleTextLine(line: string): string {
  return line.replace(/<\/?[^>]+(>|$)/g, '').trim();
}

export function parseSrtOrVttCues(rawText: string): {
  cues: SubtitleCue[];
  detectedFormat: 'srt' | 'vtt' | 'txt';
} {
  const normalized = String(rawText || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();

  if (!normalized) {
    return { cues: [], detectedFormat: 'txt' };
  }

  const isVtt = /^WEBVTT\b/i.test(normalized);
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];
  let sawTimestamp = false;

  for (const rawBlock of blocks) {
    const lines = rawBlock
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length === 0) continue;

    if (
      /^WEBVTT\b/i.test(lines[0]) ||
      /^NOTE\b/i.test(lines[0]) ||
      /^STYLE\b/i.test(lines[0]) ||
      /^REGION\b/i.test(lines[0])
    ) {
      continue;
    }

    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx >= 0) {
      sawTimestamp = true;
      const timeLine = lines[timeIdx];
      const arrowIdx = timeLine.indexOf('-->');
      const startToken = timeLine.slice(0, arrowIdx).trim().split(/\s+/)[0] || '';
      const endToken = timeLine.slice(arrowIdx + 3).trim().split(/\s+/)[0] || '';

      const startSec = parseSubtitleTimestampToSec(startToken);
      const parsedEnd = parseSubtitleTimestampToSec(endToken);

      if (startSec !== null && parsedEnd !== null) {
        const endSec = Math.max(startSec + 0.5, parsedEnd);
        const textLines = lines
          .slice(timeIdx + 1)
          .map(cleanSubtitleTextLine)
          .filter(Boolean);
        const text = textLines.join(' ').trim();
        if (text) {
          cues.push({
            index: cues.length + 1,
            startSec,
            endSec,
            text,
          });
        }
      }
    }
  }

  if (sawTimestamp && cues.length > 0) {
    return {
      cues,
      detectedFormat: isVtt ? 'vtt' : 'srt',
    };
  }

  // Fallback: plain text split line-by-line into sequential timed cues
  const textLines = normalized
    .split('\n')
    .map(cleanSubtitleTextLine)
    .filter((l) => l.length > 0 && !/^\d+$/.test(l));

  let cursor = 0;
  const fallbackCues: SubtitleCue[] = textLines.map((line, idx) => {
    const wc = line.split(/\s+/).filter(Boolean).length;
    const dur = Math.max(3, estimateSpeakingDurationSec(wc));
    const startSec = cursor;
    const endSec = cursor + dur;
    cursor = endSec;
    return {
      index: idx + 1,
      startSec,
      endSec,
      text: line,
    };
  });

  return { cues: fallbackCues, detectedFormat: 'txt' };
}

export function formatSrtFromCues(cues: SubtitleCue[]): string {
  return cues
    .map(
      (cue, idx) =>
        `${idx + 1}\n${formatTimestampSRT(cue.startSec)} --> ${formatTimestampSRT(cue.endSec)}\n${cue.text.trim()}`
    )
    .join('\n\n');
}

export function formatVttFromCues(cues: SubtitleCue[]): string {
  const body = cues
    .map(
      (cue) =>
        `${formatTimestampVTT(cue.startSec)} --> ${formatTimestampVTT(cue.endSec)}\n${cue.text.trim()}`
    )
    .join('\n\n');
  return body ? `WEBVTT\n\n${body}` : 'WEBVTT\n\n';
}

export function convertUploadedSubtitleContent(rawText: string): {
  srt: string;
  vtt: string;
  cues: SubtitleCue[];
  detectedFormat: 'srt' | 'vtt' | 'txt';
} {
  const { cues, detectedFormat } = parseSrtOrVttCues(rawText);
  return {
    cues,
    detectedFormat,
    srt: formatSrtFromCues(cues),
    vtt: formatVttFromCues(cues),
  };
}

export function applySubtitleCuesToScenes(
  cues: SubtitleCue[],
  existingScenes: Scene[],
  defaultAspect: '16:9' | '9:16' = '16:9'
): Scene[] {
  if (cues.length === 0) return existingScenes;

  const result: Scene[] = [];
  const maxLen = Math.max(cues.length, existingScenes.length);

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    const existing = existingScenes[i];
    const dur = Math.max(2, Math.round(cue.endSec - cue.startSec));

    if (existing) {
      result.push({
        ...existing,
        index: i + 1,
        narration: cue.text,
        durationSec: dur,
      });
    } else {
      result.push({
        index: i + 1,
        durationSec: dur,
        narration: cue.text,
        description: cue.text.slice(0, 140),
        camera: 'Medium shot',
        lighting: 'Cinematic natural lighting',
        mood: 'Informatif & Dinamis',
        broll: 'Visual pendukung sesuai narasi',
        transition: 'Cut halus',
        sfx: 'Whoosh ringan',
        musicMood: 'Cinematic ambient',
        imagePrompt: `Editorial YouTube visual illustrating: ${cue.text.slice(0, 120)}`,
        videoPrompt: `Smooth cinematic camera motion showing: ${cue.text.slice(0, 120)}`,
        negativePrompt: 'text, watermark, blurry, distorted',
        aspectRatio: existingScenes[0]?.aspectRatio || defaultAspect,
      });
    }
  }

  // Keep any leftover existing scenes only if user had extra visual-only scenes
  if (existingScenes.length > cues.length && maxLen === existingScenes.length) {
    for (let i = cues.length; i < existingScenes.length; i++) {
      result.push({
        ...existingScenes[i],
        index: result.length + 1,
      });
    }
  }

  return result;
}

export function parseExternalScriptText(rawText: string): {
  plainNarration: string;
  segments: ScriptSegment[];
} {
  const normalized = String(rawText || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();

  if (!normalized) {
    return { plainNarration: '', segments: [] };
  }

  // If file looks like SRT/VTT, extract clean cues first
  if (normalized.includes('-->')) {
    const { cues } = parseSrtOrVttCues(normalized);
    if (cues.length > 0) {
      const plainNarration = cues.map((c) => c.text).join(' ').replace(/\s+/g, ' ').trim();
      const chunksCount = Math.min(4, Math.max(1, Math.ceil(cues.length / 4)));
      const perChunk = Math.ceil(cues.length / chunksCount);
      const segments: ScriptSegment[] = [];
      for (let i = 0; i < cues.length; i += perChunk) {
        const slice = cues.slice(i, i + perChunk);
        const idx = segments.length;
        const isFirst = idx === 0;
        const isLast = i + perChunk >= cues.length && cues.length > 1;
        segments.push({
          id: `imp-${idx + 1}`,
          type: isFirst ? 'hook' : isLast ? 'cta' : 'isi',
          title: isFirst ? 'Hook Pembuka' : isLast ? 'Penutup & CTA' : `Bagian ${idx}`,
          narration: slice.map((c) => c.text).join(' '),
        });
      }
      return { plainNarration, segments };
    }
  }

  const blocks = normalized
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  const segments: ScriptSegment[] = blocks.map((block, idx) => {
    const lines = block.split('\n').map((l) => l.trim());
    const headingMatch = /^#{1,4}\s+(.+)$/.exec(lines[0] || '');
    let title = headingMatch ? headingMatch[1].trim() : '';
    let bodyText = headingMatch ? lines.slice(1).join(' ').trim() : lines.join(' ').trim();
    if (!bodyText && title) {
      bodyText = title;
      title = '';
    }

    const isFirst = idx === 0;
    const isLast = idx === blocks.length - 1 && blocks.length > 1;
    return {
      id: `imp-${idx + 1}`,
      type: isFirst ? 'hook' : isLast ? 'cta' : 'isi',
      title: title || (isFirst ? 'Hook Pembuka' : isLast ? 'Penutup & CTA' : `Bagian ${idx}`),
      narration: bodyText,
    };
  });

  const nonEmptySegments = segments.filter((s) => s.narration.trim().length > 0);
  const plainNarration = nonEmptySegments.map((s) => s.narration).join('\n\n');

  return {
    plainNarration,
    segments: nonEmptySegments,
  };
}

/**
 * Browser helper: converts small images/audio (<= 200 KB) to data URLs so they
 * survive reloads in localStorage, while larger images/audio/videos use object URLs
 * so memory stays low and localStorage/Firestore limits are never exceeded.
 */
export async function readUploadedFileAsMediaUrl(
  file: File,
  kind: 'image' | 'video' | 'audio'
): Promise<string> {
  const INLINE_MAX_BYTES = 200 * 1024;
  if (kind !== 'video' && file.size <= INLINE_MAX_BYTES) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error(`Gagal membaca file "${file.name}".`));
      reader.readAsDataURL(file);
    });
  }
  return URL.createObjectURL(file);
}
