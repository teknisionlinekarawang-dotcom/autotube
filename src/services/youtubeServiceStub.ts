import type { CalendarItem, VideoPackage } from '../types';

export interface YouTubeUploadAdapter {
  isConnected(): boolean;
  getChannelStatusLabel(): string;
  queueScheduledDraft(item: CalendarItem, pkg: VideoPackage): {
    queuedAt: string;
    message: string;
  };
}

export const youtubeServiceStub: YouTubeUploadAdapter = {
  isConnected() {
    return false;
  },
  getChannelStatusLabel() {
    return 'Siap disambungkan ke YouTube Data API v3 (mode lokal)';
  },
  queueScheduledDraft(item, pkg) {
    return {
      queuedAt: new Date().toISOString(),
      message: `Jadwal "${pkg.selectedTitle}" untuk ${item.date} (${item.scheduledTime || '19:00'}) disiapkan.`,
    };
  },
};
