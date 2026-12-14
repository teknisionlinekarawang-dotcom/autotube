import type {
  AppSettings,
  ChannelProfile,
  VideoPackage,
} from '../types';
import { MediaAndSubtitleTabs } from './package/MediaAndSubtitleTabs';
import { VideoSlideshowPreview } from './VideoSlideshowPreview';
import { AiStudioWorkbench } from './AiStudioWorkbench';
import {
  generateSRTFromScenes,
  generateVTTFromScenes,
} from '../utils/subtitleUtils';

interface MediaStudioPageProps {
  channel?: ChannelProfile;
  packages: VideoPackage[];
  selectedPackageId?: string;
  onSelectPackageId: (id: string) => void;
  settings: AppSettings;
  onUpdateSettings?: (next: AppSettings) => void;
  onUpdatePackage: (next: VideoPackage) => void;
  onCreateCustomVideoFromText?: (topic: string) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export function MediaStudioPage({
  channel,
  packages,
  selectedPackageId,
  onSelectPackageId,
  settings,
  onUpdateSettings,
  onUpdatePackage,
  onCreateCustomVideoFromText,
  onNotify,
}: MediaStudioPageProps) {
  const channelPkgs = packages.filter((p) => !channel || p.channelId === channel.id);
  const pkg = channelPkgs.find((p) => p.id === selectedPackageId) || channelPkgs[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Studio Produksi Media & Aset AI
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Generate video dari teks/foto, buat & edit gambar, komposisi musik Lyria, transkripsi mikrofon, voice-over TTS, serta preview slideshow.
          </p>
        </div>

        {channelPkgs.length > 0 && (
          <select
            value={pkg?.id || ''}
            onChange={(e) => onSelectPackageId(e.target.value)}
            className="w-full max-w-sm rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          >
            {channelPkgs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.selectedTitle}
              </option>
            ))}
          </select>
        )}
      </div>

      <AiStudioWorkbench
        channel={channel}
        activePackage={pkg}
        settings={settings}
        onUpdateSettings={onUpdateSettings}
        onUpdatePackage={onUpdatePackage}
        onCreateCustomVideoFromText={onCreateCustomVideoFromText}
        onNotify={onNotify}
      />

      {pkg && channel && (
        <>
          <VideoSlideshowPreview
            title={pkg.selectedTitle}
            scenes={pkg.scenes}
            scriptSegments={pkg.script.segments}
            fullAudioUrl={pkg.audio?.fullAudioUrl}
            bgmAudioUrl={pkg.audio?.bgmAudioUrl}
            bgmTitle={pkg.audio?.bgmTitle}
            onUpdateScenes={(nextScenes) =>
              onUpdatePackage({
                ...pkg,
                scenes: nextScenes,
                subtitles: {
                  ...pkg.subtitles,
                  srt: generateSRTFromScenes(nextScenes),
                  vtt: generateVTTFromScenes(nextScenes),
                },
                updatedAt: new Date().toISOString(),
              })
            }
            onNotify={onNotify}
          />
          <MediaAndSubtitleTabs
            tab="audio"
            pkg={pkg}
            channel={channel}
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onUpdatePackage={onUpdatePackage}
            onNotify={onNotify}
          />
        </>
      )}
    </div>
  );
}
