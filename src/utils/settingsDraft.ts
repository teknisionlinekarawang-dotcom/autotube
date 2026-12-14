import type { AppSettings, ExternalAiProvider } from '../types';

function normalizeExternalProviders(providers?: ExternalAiProvider[]): ExternalAiProvider[] {
  return (providers || []).map((p) => ({
    id: p.id,
    name: p.name,
    preset: p.preset,
    baseUrl: p.baseUrl,
    apiKey: p.apiKey,
    modelId: p.modelId,
    enabled: Boolean(p.enabled),
    createdAt: p.createdAt,
  }));
}

function normalizeOverrides(
  overrides?: AppSettings['taskProviderOverrides']
): Record<string, string> {
  const entries = Object.entries(overrides || {})
    .filter(([, value]) => Boolean(value && value !== 'default'))
    .sort(([a], [b]) => a.localeCompare(b));
  return Object.fromEntries(entries) as Record<string, string>;
}

/**
 * Produces a deterministic snapshot of user-editable preferences in AppSettings,
 * excluding background server-discovery cache (`builtinAvailableModels`).
 */
export function normalizeComparableSettings(settings: AppSettings) {
  return {
    textModel: settings.textModel,
    imageModel: settings.imageModel,
    ttsEngine: settings.ttsEngine || 'gemini',
    ttsModel: settings.ttsModel,
    pythonTtsLang: settings.pythonTtsLang || 'auto',
    kokoroVoice: settings.kokoroVoice || 'auto',
    kokoroDtype: settings.kokoroDtype || 'q8',
    externalTtsBaseUrl: settings.externalTtsBaseUrl || '',
    externalTtsApiKey: settings.externalTtsApiKey || '',
    externalTtsModel: settings.externalTtsModel || '',
    externalTtsVoice: settings.externalTtsVoice || '',
    videoModel: settings.videoModel,
    musicModel: settings.musicModel,
    activeTextProviderId: settings.activeTextProviderId || 'builtin_agent',
    builtinAgentModel: settings.builtinAgentModel || '',
    liveVoiceProviderId: settings.liveVoiceProviderId || 'gemini:gemini-3.8-live',
    externalProviders: normalizeExternalProviders(settings.externalProviders),
    taskProviderOverrides: normalizeOverrides(settings.taskProviderOverrides),
    autoSmartTaskRouting: settings.autoSmartTaskRouting !== false,
    enableAutoFallback: settings.enableAutoFallback !== false,
    temperature: Number(settings.temperature ?? 0.7),
    uiLanguage: settings.uiLanguage || 'id',
    theme: settings.theme || 'light',
    autoSelectBestTitle: Boolean(settings.autoSelectBestTitle),
    googleAccountPlan: settings.googleAccountPlan || 'standard',
    googleAccountPlanSource: settings.googleAccountPlanSource || 'default',
    followGoogleAccountPlan: settings.followGoogleAccountPlan !== false,
  };
}

export function hasUnsavedSettingsChanges(
  saved: AppSettings,
  draft: AppSettings
): boolean {
  return (
    JSON.stringify(normalizeComparableSettings(saved)) !==
    JSON.stringify(normalizeComparableSettings(draft))
  );
}

/**
 * Syncs external `settings` updates (e.g. cloud restore, TopBar theme toggle, or
 * passive background `builtinAvailableModels` discovery) into `SettingsView` draft
 * without clobbering unsaved user edits.
 */
export function mergeExternalSettingsSync(
  nextSaved: AppSettings,
  prevSaved: AppSettings,
  currentDraft: AppSettings
): AppSettings {
  if (!hasUnsavedSettingsChanges(prevSaved, currentDraft)) {
    return nextSaved;
  }

  const nextDraft: AppSettings = {
    ...currentDraft,
    builtinAvailableModels:
      nextSaved.builtinAvailableModels ?? currentDraft.builtinAvailableModels,
  };

  if (nextSaved.theme !== prevSaved.theme && currentDraft.theme === prevSaved.theme) {
    nextDraft.theme = nextSaved.theme;
  }

  if (
    nextSaved.liveVoiceProviderId !== prevSaved.liveVoiceProviderId &&
    currentDraft.liveVoiceProviderId === prevSaved.liveVoiceProviderId
  ) {
    nextDraft.liveVoiceProviderId = nextSaved.liveVoiceProviderId;
  }

  return nextDraft;
}
