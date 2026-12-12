import type { Scene } from '../types';

export function formatTimestampSRT(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = Math.floor(safe % 60);
  const millis = Math.round((safe - Math.floor(safe)) * 1000);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(millis, 3)}`;
}

export function formatTimestampVTT(totalSeconds: number): string {
  return formatTimestampSRT(totalSeconds).replace(',', '.');
}

export function generateSRTFromScenes(
  scenes: Scene[],
  overrideLines?: string[]
): string {
  let cursor = 0;
  return scenes
    .map((scene, idx) => {
      const dur = Math.max(1, Number(scene.durationSec) || 5);
      const start = formatTimestampSRT(cursor);
      const end = formatTimestampSRT(cursor + dur);
      cursor += dur;
      const text = (overrideLines?.[idx] ?? scene.narration).trim();
      return `${idx + 1}\n${start} --> ${end}\n${text}`;
    })
    .join('\n\n');
}

export function generateVTTFromScenes(
  scenes: Scene[],
  overrideLines?: string[]
): string {
  let cursor = 0;
  const cues = scenes
    .map((scene, idx) => {
      const dur = Math.max(1, Number(scene.durationSec) || 5);
      const start = formatTimestampVTT(cursor);
      const end = formatTimestampVTT(cursor + dur);
      cursor += dur;
      const text = (overrideLines?.[idx] ?? scene.narration).trim();
      return `${start} --> ${end}\n${text}`;
    })
    .join('\n\n');
  return `WEBVTT\n\n${cues}`;
}

export function countWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).length;
}

export function estimateSpeakingDurationSec(wordCount: number): number {
  if (wordCount <= 0) return 0;
  return Math.max(1, Math.round((wordCount / 150) * 60));
}
