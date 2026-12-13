import type {
  AppSettings,
  CalendarItem,
  ChannelProfile,
  PerformanceEntry,
  PromptTemplate,
  VideoPackage,
} from '../types';
import { DEFAULT_SETTINGS } from '../utils/demoData';
import {
  sanitizePackageBlobUrls,
  sanitizePackageForFirestore,
} from '../utils/firestoreSanitizers';

const KEYS = {
  channels: 'autotube_channels_v1',
  calendar: 'autotube_calendar_v1',
  packages: 'autotube_packages_v1',
  performance: 'autotube_performance_v1',
  templates: 'autotube_templates_v1',
  settings: 'autotube_settings_v1',
  activeChannelId: 'autotube_active_channel_v1',
  onboarded: 'autotube_onboarded_v1',
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export interface PersistedWorkspace {
  channels: ChannelProfile[];
  calendarItems: CalendarItem[];
  packages: VideoPackage[];
  performance: PerformanceEntry[];
  templates: PromptTemplate[];
  settings: AppSettings;
  activeChannelId: string;
  onboarded: boolean;
}

export const storageService = {
  loadWorkspace(): PersistedWorkspace {
    const channels = safeRead<ChannelProfile[]>(KEYS.channels, []);
    const calendarItems = safeRead<CalendarItem[]>(KEYS.calendar, []);
    const packages = safeRead<VideoPackage[]>(KEYS.packages, []).map((pkg) =>
      sanitizePackageBlobUrls(pkg)
    );
    const performance = safeRead<PerformanceEntry[]>(KEYS.performance, []);
    const templates = safeRead<PromptTemplate[]>(KEYS.templates, []);
    const settings = {
      ...DEFAULT_SETTINGS,
      ...safeRead<Partial<AppSettings>>(KEYS.settings, {}),
    };
    const activeChannelId =
      safeRead<string>(KEYS.activeChannelId, '') || channels[0]?.id || '';
    const onboarded = safeRead<boolean>(KEYS.onboarded, channels.length > 0);

    return {
      channels,
      calendarItems,
      packages,
      performance,
      templates,
      settings,
      activeChannelId,
      onboarded,
    };
  },

  saveChannels(channels: ChannelProfile[]) {
    safeWrite(KEYS.channels, channels);
  },

  saveCalendarItems(items: CalendarItem[]) {
    safeWrite(KEYS.calendar, items);
  },

  savePackages(packages: VideoPackage[]) {
    const withoutBlobs = packages.map((pkg) => sanitizePackageBlobUrls(pkg));
    if (safeWrite(KEYS.packages, withoutBlobs)) return;
    // Strip oversized inline data URLs (e.g. multi-MB WAV audio) if browser localStorage quota is full
    const compacted = withoutBlobs.map((pkg) => sanitizePackageForFirestore(pkg));
    safeWrite(KEYS.packages, compacted);
  },

  savePerformance(entries: PerformanceEntry[]) {
    safeWrite(KEYS.performance, entries);
  },

  saveTemplates(templates: PromptTemplate[]) {
    safeWrite(KEYS.templates, templates);
  },

  saveSettings(settings: AppSettings) {
    safeWrite(KEYS.settings, settings);
  },

  saveActiveChannelId(channelId: string) {
    safeWrite(KEYS.activeChannelId, channelId);
  },

  saveOnboarded(value: boolean) {
    safeWrite(KEYS.onboarded, value);
  },

  exportBackupJson(): string {
    const data = this.loadWorkspace();
    return JSON.stringify(
      {
        app: 'AutoTube Studio',
        version: 1,
        exportedAt: new Date().toISOString(),
        data,
      },
      null,
      2
    );
  },

  importBackupJson(jsonText: string): PersistedWorkspace {
    const parsed = JSON.parse(jsonText);
    const payload = parsed?.data ?? parsed;
    if (
      !payload ||
      !Array.isArray(payload.channels) ||
      !Array.isArray(payload.calendarItems) ||
      !Array.isArray(payload.packages)
    ) {
      throw new Error('Format file backup JSON tidak valid untuk AutoTube Studio.');
    }
    const workspace: PersistedWorkspace = {
      channels: payload.channels,
      calendarItems: payload.calendarItems,
      packages: payload.packages,
      performance: Array.isArray(payload.performance) ? payload.performance : [],
      templates: Array.isArray(payload.templates) ? payload.templates : [],
      settings: { ...DEFAULT_SETTINGS, ...(payload.settings || {}) },
      activeChannelId: payload.activeChannelId || payload.channels[0]?.id || '',
      onboarded: true,
    };
    this.saveChannels(workspace.channels);
    this.saveCalendarItems(workspace.calendarItems);
    this.savePackages(workspace.packages);
    this.savePerformance(workspace.performance);
    this.saveTemplates(workspace.templates);
    this.saveSettings(workspace.settings);
    this.saveActiveChannelId(workspace.activeChannelId);
    this.saveOnboarded(true);
    return workspace;
  },

  clearAll(): void {
    Object.values(KEYS).forEach((k) => {
      try {
        localStorage.removeItem(k);
      } catch {
        // ignore
      }
    });
  },
};
