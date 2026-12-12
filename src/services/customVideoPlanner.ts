import type {
  AppSettings,
  CalendarItem,
  ChannelProfile,
  VideoFormat,
  VideoPackage,
} from '../types';
import { geminiService } from './geminiService';
import { generateSRTFromScenes, generateVTTFromScenes } from '../utils/subtitleUtils';

export function buildEffectiveChannelForItem(
  channel: ChannelProfile,
  item?: Pick<CalendarItem, 'formatOverride' | 'durationSecOverride'>
): ChannelProfile {
  if (!item) return channel;
  const format = item.formatOverride || channel.format;
  const durationSec = item.durationSecOverride || channel.durationSec;
  return {
    ...channel,
    format,
    durationSec,
  };
}

export interface PlanCustomVideoInput {
  channel: ChannelProfile;
  userTopicOrTitle: string;
  date: string;
  notes?: string;
  formatMode: 'channel' | VideoFormat;
  durationSec: number;
  generateFullPackage: boolean;
  settings: AppSettings;
  onProgress?: (stepLabel: string, progress: number) => void;
}

export async function planCustomYouTubeVideo(
  input: PlanCustomVideoInput
): Promise<{ calendarItem: CalendarItem; pkg?: VideoPackage }> {
  const {
    channel,
    userTopicOrTitle,
    date,
    notes,
    formatMode,
    durationSec,
    generateFullPackage,
    settings,
    onProgress,
  } = input;

  const formatOverride: VideoFormat | undefined =
    formatMode === 'channel' ? undefined : formatMode;
  const clampedDuration = Math.max(20, Math.min(3600, Math.round(durationSec || channel.durationSec)));
  const durationSecOverride =
    clampedDuration !== channel.durationSec || formatOverride ? clampedDuration : undefined;

  const effectiveChannel = buildEffectiveChannelForItem(channel, {
    formatOverride,
    durationSecOverride,
  });

  onProgress?.('1/7 Meriset topik dengan Google Search & menyusun brief video...', 12);
  const brief = await geminiService.planCustomVideoBrief({
    channel: effectiveChannel,
    userTopicOrTitle,
    date,
    notes,
    formatOverride,
    durationSecOverride,
    settings,
  });

  const nowTs = Date.now();
  const calendarId = `cal-${nowTs}`;
  const packageId = `pkg-${calendarId}`;

  const calendarItem: CalendarItem = {
    ...brief,
    id: calendarId,
    channelId: channel.id,
    status: generateFullPackage ? 'Storyboard' : 'Ide',
    ...(generateFullPackage ? { packageId } : {}),
  };

  if (!generateFullPackage) {
    onProgress?.('Rencana topik berhasil disusun.', 100);
    return { calendarItem };
  }

  onProgress?.('2/7 Merancang 8 opsi judul CTR & SEO terbaik...', 25);
  const titles = await geminiService.generateTitleOptions(
    effectiveChannel,
    calendarItem,
    settings
  );
  const bestTitle = settings.autoSelectBestTitle
    ? [...titles].sort((a, b) => b.ctrScore + b.seoScore - (a.ctrScore + a.seoScore))[0]?.title ||
      calendarItem.workingTitle
    : titles[0]?.title || calendarItem.workingTitle;

  onProgress?.('3/7 Menyusun 3 variasi hook pembuka 5–15 detik...', 40);
  const hooks = await geminiService.generateHooks(
    effectiveChannel,
    bestTitle,
    calendarItem.theme,
    settings,
    undefined,
    calendarItem.researchNotes
  );
  const bestHookText = hooks[0]?.text || '';

  onProgress?.('4/7 Menulis naskah narasi lengkap Hook → Isi → CTA...', 56);
  const segments = await geminiService.generateScript(
    effectiveChannel,
    bestTitle,
    bestHookText,
    settings,
    undefined,
    calendarItem.researchNotes
  );
  const fullText = segments.map((s) => s.narration).join('\n\n');

  onProgress?.('5/7 Menyusun deskripsi SEO YouTube, tag, chapter & caption pendek...', 72);
  const { metadata, shortCaption } = await geminiService.generateMetadataAndCaption(
    effectiveChannel,
    bestTitle,
    fullText,
    settings
  );

  onProgress?.('6/7 Merancang 3 konsep thumbnail A/B/C sesuai Style Bible...', 85);
  const thumbnails = await geminiService.generateThumbnailConcepts(
    effectiveChannel,
    bestTitle,
    bestHookText,
    settings
  );

  onProgress?.('7/7 Memecah storyboard adegan, prompt video AI & subtitle SRT/VTT...', 94);
  const { scenes, musicSuggestions } = await geminiService.generateStoryboard(
    effectiveChannel,
    bestTitle,
    segments,
    settings
  );
  const srt = generateSRTFromScenes(scenes);
  const vtt = generateVTTFromScenes(scenes);

  const pkg: VideoPackage = {
    id: packageId,
    calendarItemId: calendarId,
    channelId: channel.id,
    updatedAt: new Date().toISOString(),
    titles,
    selectedTitle: bestTitle,
    hooks,
    selectedHookIndex: 0,
    script: { segments },
    metadata,
    shortCaption,
    thumbnails,
    scenes,
    musicSuggestions,
    subtitles: { srt, vtt },
    versions: [
      {
        id: `ver-${Date.now()}`,
        savedAt: new Date().toISOString(),
        label: 'Rencana Video Kustom Otomatis',
        segments,
      },
    ],
  };

  onProgress?.('Semua kebutuhan produksi video selesai direncanakan!', 100);

  return {
    calendarItem: {
      ...calendarItem,
      workingTitle: bestTitle,
      packageId: pkg.id,
    },
    pkg,
  };
}
