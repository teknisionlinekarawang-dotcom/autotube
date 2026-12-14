import type { Scene, ScriptSegment } from '../types';
import { estimateSpeakingDurationSec } from './subtitleUtils.ts';

export type PreviewAudioModePreference = 'auto' | 'per_scene' | 'full' | 'none';
export type ResolvedPreviewAudioMode = 'per_scene' | 'full' | 'none';

export interface PreviewTimelineEntry {
  sceneIndex: number;
  displayIndex: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  narration: string;
  description: string;
  imageUrl?: string;
  videoUrl?: string;
  audioUrl?: string;
  audioDurationSec?: number;
}

export interface PreviewTimelineResult {
  entries: PreviewTimelineEntry[];
  totalDuration: number;
  perSceneAudioCount: number;
  synthesizedFromScript: boolean;
}

export function resolvePreviewAudioMode(
  preference: PreviewAudioModePreference,
  perSceneAudioCount: number,
  totalEntries: number,
  hasFullAudio: boolean
): ResolvedPreviewAudioMode {
  if (preference === 'none') return 'none';
  if (preference === 'per_scene') {
    return perSceneAudioCount > 0 ? 'per_scene' : hasFullAudio ? 'full' : 'none';
  }
  if (preference === 'full') {
    return hasFullAudio ? 'full' : perSceneAudioCount > 0 ? 'per_scene' : 'none';
  }
  // Auto: prefer per-scene audio when available for all/any scenes and full audio isn't exclusive,
  // or prefer per-scene whenever at least one per-scene audio exists and no full audio exists.
  if (perSceneAudioCount > 0 && (perSceneAudioCount >= totalEntries || !hasFullAudio)) {
    return 'per_scene';
  }
  if (hasFullAudio) return 'full';
  return 'none';
}

export function buildPreviewTimeline(
  scenes: Scene[],
  options?: {
    scriptSegments?: ScriptSegment[];
    sceneAudioDurationsSec?: Array<number | undefined>;
  }
): PreviewTimelineResult {
  const scriptSegments = options?.scriptSegments || [];
  const measuredDurations = options?.sceneAudioDurationsSec || [];

  let cursor = 0;
  let perSceneAudioCount = 0;

  if (scenes && scenes.length > 0) {
    const entries: PreviewTimelineEntry[] = scenes.map((scene, idx) => {
      const dur = Math.max(1.5, Number(scene.durationSec) || 5);
      const startSec = Number(cursor.toFixed(2));
      const endSec = Number((cursor + dur).toFixed(2));
      cursor = endSec;

      const fallbackScriptNarration = scriptSegments[idx]?.narration?.trim() || '';
      const narration = (scene.narration || '').trim() || fallbackScriptNarration;

      if (scene.audioUrl) perSceneAudioCount += 1;

      return {
        sceneIndex: idx,
        displayIndex: scene.index || idx + 1,
        startSec,
        endSec,
        durationSec: dur,
        narration,
        description: (scene.description || '').trim(),
        imageUrl: scene.imageUrl,
        videoUrl: scene.videoUrl,
        audioUrl: scene.audioUrl,
        audioDurationSec: measuredDurations[idx],
      };
    });

    return {
      entries,
      totalDuration: Number(cursor.toFixed(2)),
      perSceneAudioCount,
      synthesizedFromScript: false,
    };
  }

  if (scriptSegments.length > 0) {
    const entries: PreviewTimelineEntry[] = scriptSegments.map((seg, idx) => {
      const words = seg.narration.trim().split(/\s+/).filter(Boolean).length;
      const dur = Math.max(3, estimateSpeakingDurationSec(words));
      const startSec = Number(cursor.toFixed(2));
      const endSec = Number((cursor + dur).toFixed(2));
      cursor = endSec;

      return {
        sceneIndex: idx,
        displayIndex: idx + 1,
        startSec,
        endSec,
        durationSec: dur,
        narration: seg.narration.trim(),
        description: seg.title || `Bagian ${idx + 1}`,
      };
    });

    return {
      entries,
      totalDuration: Number(cursor.toFixed(2)),
      perSceneAudioCount: 0,
      synthesizedFromScript: true,
    };
  }

  return {
    entries: [],
    totalDuration: 0,
    perSceneAudioCount: 0,
    synthesizedFromScript: false,
  };
}

export function findTimelineEntryAtTime(
  entries: PreviewTimelineEntry[],
  timeSec: number
): PreviewTimelineEntry | undefined {
  if (entries.length === 0) return undefined;
  const clamped = Math.max(0, timeSec);
  const found = entries.find((e) => clamped >= e.startSec && clamped < e.endSec);
  if (found) return found;
  if (clamped >= entries[entries.length - 1].endSec) {
    return entries[entries.length - 1];
  }
  return entries[0];
}

export function mapTimelinePositionToFullAudioSec(
  timelineTimeSec: number,
  totalTimelineDurationSec: number,
  fullAudioDurationSec?: number
): number {
  const safeTime = Math.max(0, timelineTimeSec);
  if (
    !fullAudioDurationSec ||
    !Number.isFinite(fullAudioDurationSec) ||
    fullAudioDurationSec <= 0 ||
    totalTimelineDurationSec <= 0
  ) {
    return safeTime;
  }
  // If audio and timeline differ by more than 0.4s, scale proportionally so voice-over spans scenes cleanly
  if (Math.abs(fullAudioDurationSec - totalTimelineDurationSec) > 0.4) {
    const ratio = Math.min(1, Math.max(0, safeTime / totalTimelineDurationSec));
    return Number((ratio * fullAudioDurationSec).toFixed(3));
  }
  return Math.min(fullAudioDurationSec, safeTime);
}

export function syncScenesDurationToMeasuredAudio(
  scenes: Scene[],
  options: {
    sceneAudioDurationsSec?: Array<number | undefined>;
    fullAudioDurationSec?: number;
  }
): Scene[] {
  if (scenes.length === 0) return scenes;

  const perScene = options.sceneAudioDurationsSec || [];
  const hasAnyPerSceneDur = perScene.some((d) => typeof d === 'number' && d > 0.4);

  if (hasAnyPerSceneDur) {
    return scenes.map((scene, idx) => {
      const measured = perScene[idx];
      if (typeof measured === 'number' && measured > 0.4) {
        const rounded = Math.max(2, Math.ceil(measured));
        return { ...scene, durationSec: rounded };
      }
      return scene;
    });
  }

  const fullDur = options.fullAudioDurationSec;
  if (fullDur && fullDur > 1) {
    const baseTotal = scenes.reduce((sum, s) => sum + Math.max(1.5, Number(s.durationSec) || 5), 0) || 1;
    const scale = fullDur / baseTotal;
    let allocated = 0;

    return scenes.map((scene, idx) => {
      if (idx === scenes.length - 1) {
        const rem = Math.max(2, Math.round(fullDur - allocated));
        return { ...scene, durationSec: rem };
      }
      const baseDur = Math.max(1.5, Number(scene.durationSec) || 5);
      const nextDur = Math.max(2, Math.round(baseDur * scale));
      allocated += nextDur;
      return { ...scene, durationSec: nextDur };
    });
  }

  return scenes;
}

export function formatTimelineClock(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}
