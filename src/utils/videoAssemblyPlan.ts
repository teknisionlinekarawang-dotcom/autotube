import type { ChannelProfile, Scene, VideoPackage } from '../types';
import { estimateSpeakingDurationSec } from './subtitleUtils.ts';

export type VideoAssemblyAspect = 'auto' | '16:9' | '9:16';
export type VideoAssemblyQuality = '480p' | '720p';
export type VideoAssemblyAudioSource = 'auto' | 'full' | 'per_scene' | 'none';

export interface VideoAssemblyOptions {
  aspect: VideoAssemblyAspect;
  quality: VideoAssemblyQuality;
  audioSource: VideoAssemblyAudioSource;
  fitToAudioDuration: boolean;
  burnSubtitles: boolean;
  includeBgm: boolean;
  bgmVolume: number;
}

export interface TimelineSegmentPlan {
  index: number;
  durationSec: number;
  narration: string;
  description: string;
  imageUrl?: string;
  videoUrl?: string;
  audioUrl?: string;
}

export interface AssemblyAssetsSummary {
  totalSegments: number;
  videoClipCount: number;
  imageCount: number;
  textCardCount: number;
  perSceneAudioCount: number;
  hasFullAudio: boolean;
  hasBgm: boolean;
  hasScript: boolean;
  synthesizedFromScript: boolean;
}

export interface VideoAssemblyPlan {
  title: string;
  aspectRatio: '16:9' | '9:16';
  width: number;
  height: number;
  resolvedAudioMode: 'full' | 'per_scene' | 'none';
  segments: TimelineSegmentPlan[];
  totalDurationSec: number;
  includeBgm: boolean;
  bgmVolume: number;
  burnSubtitles: boolean;
  filename: string;
}

export function sanitizeMp4Filename(title?: string): string {
  const slug =
    (title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'autotube-video';
  return `${slug}.mp4`;
}

export function detectAudioFileExtension(
  url?: string,
  fallback: 'wav' | 'mp3' = 'wav'
): string {
  if (!url) return fallback;
  const mimeMatch = /^data:audio\/([^;,\s]+)/i.exec(url);
  if (mimeMatch) {
    const sub = mimeMatch[1].toLowerCase();
    if (sub.includes('wav')) return 'wav';
    if (sub.includes('mpeg') || sub.includes('mp3')) return 'mp3';
    if (sub.includes('ogg') || sub.includes('opus')) return 'ogg';
    if (sub.includes('webm')) return 'webm';
    if (sub.includes('mp4') || sub.includes('aac') || sub.includes('m4a')) return 'm4a';
  }
  const cleanUrl = url.split('?')[0].toLowerCase();
  if (cleanUrl.endsWith('.mp3')) return 'mp3';
  if (cleanUrl.endsWith('.wav')) return 'wav';
  if (cleanUrl.endsWith('.m4a') || cleanUrl.endsWith('.aac')) return 'm4a';
  if (cleanUrl.endsWith('.ogg')) return 'ogg';
  if (cleanUrl.endsWith('.webm')) return 'webm';
  return fallback;
}

export function detectVideoFileExtension(
  url?: string,
  fallback: 'mp4' | 'webm' = 'mp4'
): string {
  if (!url) return fallback;
  const mimeMatch = /^data:video\/([^;,\s]+)/i.exec(url);
  if (mimeMatch) {
    const sub = mimeMatch[1].toLowerCase();
    if (sub.includes('webm')) return 'webm';
    if (sub.includes('quicktime') || sub.includes('mov')) return 'mov';
    if (sub.includes('mp4')) return 'mp4';
  }
  const cleanUrl = url.split('?')[0].toLowerCase();
  if (cleanUrl.endsWith('.webm')) return 'webm';
  if (cleanUrl.endsWith('.mov')) return 'mov';
  if (cleanUrl.endsWith('.mp4') || cleanUrl.endsWith('.m4v')) return 'mp4';
  return fallback;
}

export function wrapCanvasLines(
  text: string,
  maxCharsPerLine: number,
  maxLines = 3
): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];

  const words = cleaned.split(' ');
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        current = word;
      } else {
        lines.push(word.slice(0, maxCharsPerLine));
        current = word.slice(maxCharsPerLine);
      }
      if (lines.length >= maxLines) {
        const lastIdx = maxLines - 1;
        lines[lastIdx] =
          lines[lastIdx].length > maxCharsPerLine - 3
            ? `${lines[lastIdx].slice(0, maxCharsPerLine - 3)}...`
            : `${lines[lastIdx]}...`;
        return lines.slice(0, maxLines);
      }
    }
  }

  if (current) {
    lines.push(current);
  }
  return lines.slice(0, maxLines);
}

export function extractRawTimelineSegments(pkg: VideoPackage): {
  segments: TimelineSegmentPlan[];
  synthesizedFromScript: boolean;
} {
  if (pkg.scenes && pkg.scenes.length > 0) {
    return {
      synthesizedFromScript: false,
      segments: pkg.scenes.map((s: Scene, idx: number) => ({
        index: s.index || idx + 1,
        durationSec: Math.max(2, Number(s.durationSec) || 5),
        narration: (s.narration || '').trim(),
        description: (s.description || '').trim(),
        imageUrl: s.imageUrl,
        videoUrl: s.videoUrl,
        audioUrl: s.audioUrl,
      })),
    };
  }

  const scriptSegs = pkg.script?.segments || [];
  if (scriptSegs.length > 0) {
    const thumbs = pkg.thumbnails || [];
    return {
      synthesizedFromScript: true,
      segments: scriptSegs.map((seg, idx) => {
        const wordCount = seg.narration.trim().split(/\s+/).filter(Boolean).length;
        const estSec = Math.max(3, estimateSpeakingDurationSec(wordCount));
        return {
          index: idx + 1,
          durationSec: estSec,
          narration: seg.narration.trim(),
          description: seg.title || `Bagian ${idx + 1}`,
          imageUrl: thumbs[idx % Math.max(1, thumbs.length)]?.imageUrl,
        };
      }),
    };
  }

  return {
    synthesizedFromScript: true,
    segments: [
      {
        index: 1,
        durationSec: 5,
        narration: pkg.selectedTitle || 'AutoTube Studio Video',
        description: pkg.metadata?.description?.slice(0, 140) || pkg.selectedTitle || 'Video',
        imageUrl: pkg.thumbnails?.[0]?.imageUrl,
      },
    ],
  };
}

export function summarizeAssemblyAssets(pkg: VideoPackage): AssemblyAssetsSummary {
  const { segments, synthesizedFromScript } = extractRawTimelineSegments(pkg);
  let videoClipCount = 0;
  let imageCount = 0;
  let textCardCount = 0;
  let perSceneAudioCount = 0;

  for (const seg of segments) {
    if (seg.videoUrl) videoClipCount += 1;
    else if (seg.imageUrl) imageCount += 1;
    else textCardCount += 1;

    if (seg.audioUrl) perSceneAudioCount += 1;
  }

  return {
    totalSegments: segments.length,
    videoClipCount,
    imageCount,
    textCardCount,
    perSceneAudioCount,
    hasFullAudio: Boolean(pkg.audio?.fullAudioUrl),
    hasBgm: Boolean(pkg.audio?.bgmAudioUrl),
    hasScript: (pkg.script?.segments?.length || 0) > 0,
    synthesizedFromScript,
  };
}

export function resolveDimensions(
  aspectRatio: '16:9' | '9:16',
  quality: VideoAssemblyQuality
): { width: number; height: number } {
  if (aspectRatio === '9:16') {
    return quality === '720p' ? { width: 720, height: 1280 } : { width: 480, height: 854 };
  }
  return quality === '720p' ? { width: 1280, height: 720 } : { width: 854, height: 480 };
}

export function buildVideoAssemblyPlan(
  pkg: VideoPackage,
  channel: ChannelProfile | undefined,
  options: VideoAssemblyOptions,
  measured?: {
    fullAudioDurationSec?: number;
    sceneAudioDurationsSec?: Array<number | undefined>;
  }
): VideoAssemblyPlan {
  const { segments: rawSegments } = extractRawTimelineSegments(pkg);
  const summary = summarizeAssemblyAssets(pkg);

  const detectedAspect: '16:9' | '9:16' =
    options.aspect !== 'auto'
      ? options.aspect
      : pkg.scenes?.[0]?.aspectRatio ||
        (channel?.format === 'shorts' ? '9:16' : '16:9');

  const { width, height } = resolveDimensions(detectedAspect, options.quality);

  let resolvedAudioMode: 'full' | 'per_scene' | 'none' = 'none';
  if (options.audioSource === 'full') {
    resolvedAudioMode = summary.hasFullAudio ? 'full' : 'none';
  } else if (options.audioSource === 'per_scene') {
    resolvedAudioMode = summary.perSceneAudioCount > 0 ? 'per_scene' : 'none';
  } else if (options.audioSource === 'auto') {
    if (
      summary.perSceneAudioCount > 0 &&
      (summary.perSceneAudioCount === rawSegments.length || !summary.hasFullAudio)
    ) {
      resolvedAudioMode = 'per_scene';
    } else if (summary.hasFullAudio) {
      resolvedAudioMode = 'full';
    }
  }

  let segments = rawSegments.map((s) => ({ ...s }));

  if (options.fitToAudioDuration) {
    if (
      resolvedAudioMode === 'full' &&
      measured?.fullAudioDurationSec &&
      measured.fullAudioDurationSec > 1
    ) {
      const targetTotal = measured.fullAudioDurationSec;
      const baseTotal = segments.reduce((sum, s) => sum + s.durationSec, 0) || 1;
      const scale = targetTotal / baseTotal;
      let acc = 0;
      segments = segments.map((s, idx) => {
        if (idx === segments.length - 1) {
          const remaining = Math.max(1.5, Number((targetTotal - acc).toFixed(2)));
          return { ...s, durationSec: remaining };
        }
        const scaled = Math.max(1.5, Number((s.durationSec * scale).toFixed(2)));
        acc += scaled;
        return { ...s, durationSec: scaled };
      });
    } else if (
      resolvedAudioMode === 'per_scene' &&
      measured?.sceneAudioDurationsSec &&
      measured.sceneAudioDurationsSec.length > 0
    ) {
      segments = segments.map((s, idx) => {
        const audDur = measured.sceneAudioDurationsSec?.[idx];
        if (audDur && audDur > 0.4) {
          return {
            ...s,
            durationSec: Math.max(2, Number(Math.max(s.durationSec, audDur + 0.15).toFixed(2))),
          };
        }
        return s;
      });
    }
  }

  const totalDurationSec = Number(
    segments.reduce((sum, s) => sum + s.durationSec, 0).toFixed(2)
  );

  return {
    title: pkg.selectedTitle || 'AutoTube Video',
    aspectRatio: detectedAspect,
    width,
    height,
    resolvedAudioMode,
    segments,
    totalDurationSec,
    includeBgm: Boolean(options.includeBgm && summary.hasBgm),
    bgmVolume: Math.min(1, Math.max(0.05, options.bgmVolume)),
    burnSubtitles: options.burnSubtitles,
    filename: sanitizeMp4Filename(pkg.selectedTitle),
  };
}
