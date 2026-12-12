import type { AiTaskKey, AppSettings } from '../types';

export interface ActiveExternalProviderPayload {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  modelId: string;
}

export interface BuiltinAgentSelection {
  useBuiltinAgent: boolean;
  builtinModelId?: string;
}

export const AI_TASK_LABELS: Record<AiTaskKey, string> = {
  channel: 'Profil Channel Otomatis',
  calendar: 'Kalender & Riset Tren',
  titles: 'Judul CTR/SEO & Hook',
  script: 'Naskah & Narasi',
  metadata: 'Metadata & Caption',
  thumbnail: 'Konsep Thumbnail',
  storyboard: 'Storyboard & Prompt Adegan',
  video: 'Generate Video AI (Storyboard)',
  quality: 'Audit Fakta, Risiko & Repurpose',
  analytics: 'Analisis Performa',
};

export function resolveEffectiveSettings(
  settings: AppSettings,
  taskKey?: AiTaskKey,
  explicitProviderId?: string
): AppSettings {
  const overrideRaw =
    explicitProviderId && explicitProviderId !== 'default'
      ? explicitProviderId
      : taskKey
        ? settings.taskProviderOverrides?.[taskKey]
        : undefined;

  if (!overrideRaw || overrideRaw === 'default') {
    return settings;
  }

  if (overrideRaw === 'builtin_agent') {
    return {
      ...settings,
      activeTextProviderId: 'builtin_agent',
    };
  }

  if (overrideRaw.startsWith('builtin_agent:')) {
    const modelId = overrideRaw.slice('builtin_agent:'.length);
    return {
      ...settings,
      activeTextProviderId: 'builtin_agent',
      builtinAgentModel: modelId || settings.builtinAgentModel,
    };
  }

  if (overrideRaw === 'gemini') {
    return {
      ...settings,
      activeTextProviderId: 'gemini',
    };
  }

  if (overrideRaw.startsWith('gemini:')) {
    const chosenModel = overrideRaw.slice('gemini:'.length);
    const validModel =
      chosenModel === 'gemini-2.5-flash' ||
      chosenModel === 'gemini-2.5-pro' ||
      chosenModel === 'gemini-4-hydrogen' ||
      chosenModel === 'gemini-4-neon' ||
      chosenModel === 'gemini-4-carbon' ||
      chosenModel === 'gemini-3.5-flash-lite'
        ? chosenModel
        : settings.textModel;
    return {
      ...settings,
      activeTextProviderId: 'gemini',
      textModel: validModel,
    };
  }

  const matchedExternal = (settings.externalProviders || []).find(
    (p) => p.id === overrideRaw && p.enabled
  );
  if (matchedExternal) {
    return {
      ...settings,
      activeTextProviderId: matchedExternal.id,
    };
  }

  return settings;
}

export function resolveBuiltinAgentSelection(
  settings: AppSettings,
  taskKey?: AiTaskKey,
  explicitProviderId?: string
): BuiltinAgentSelection {
  const effective = resolveEffectiveSettings(settings, taskKey, explicitProviderId);
  const activeId = effective.activeTextProviderId || 'builtin_agent';
  if (activeId === 'builtin_agent') {
    return {
      useBuiltinAgent: true,
      builtinModelId: effective.builtinAgentModel?.trim() || undefined,
    };
  }
  return { useBuiltinAgent: false };
}

export function resolveActiveExternalProvider(
  settings: AppSettings
): ActiveExternalProviderPayload | undefined {
  if (
    !settings.activeTextProviderId ||
    settings.activeTextProviderId === 'gemini' ||
    settings.activeTextProviderId === 'builtin_agent'
  ) {
    return undefined;
  }
  const found = (settings.externalProviders || []).find(
    (p) => p.id === settings.activeTextProviderId && p.enabled
  );
  if (!found || !found.baseUrl || !found.modelId) {
    return undefined;
  }
  return {
    id: found.id,
    name: found.name,
    baseUrl: found.baseUrl,
    apiKey: found.apiKey || '',
    modelId: found.modelId,
  };
}

export interface ResolvedVideoProvider {
  providerType: 'gemini' | 'external';
  videoModel: string;
  externalProvider?: ActiveExternalProviderPayload;
  label: string;
}

export function resolveVideoProviderSelection(
  settings: AppSettings,
  explicitProviderId?: string
): ResolvedVideoProvider {
  const overrideRaw =
    explicitProviderId && explicitProviderId !== 'default'
      ? explicitProviderId
      : settings.taskProviderOverrides?.video;

  const defaultVideoModel = settings.videoModel || 'gemini-omni-1.2-flash';

  if (!overrideRaw || overrideRaw === 'default' || overrideRaw === 'gemini') {
    return {
      providerType: 'gemini',
      videoModel: defaultVideoModel,
      label: `Gemini (${defaultVideoModel})`,
    };
  }

  if (overrideRaw.startsWith('gemini:')) {
    const chosenModel = overrideRaw.slice('gemini:'.length);
    const validVideoModel =
      chosenModel === 'gemini-omni-1.2-flash' ? chosenModel : defaultVideoModel;
    return {
      providerType: 'gemini',
      videoModel: validVideoModel,
      label: `Gemini (${validVideoModel})`,
    };
  }

  const matchedExternal = (settings.externalProviders || []).find(
    (p) => p.id === overrideRaw && p.enabled
  );
  if (matchedExternal && matchedExternal.baseUrl && matchedExternal.modelId) {
    return {
      providerType: 'external',
      videoModel: matchedExternal.modelId,
      externalProvider: {
        id: matchedExternal.id,
        name: matchedExternal.name,
        baseUrl: matchedExternal.baseUrl,
        apiKey: matchedExternal.apiKey || '',
        modelId: matchedExternal.modelId,
      },
      label: `${matchedExternal.name} (${matchedExternal.modelId})`,
    };
  }

  return {
    providerType: 'gemini',
    videoModel: defaultVideoModel,
    label: `Gemini (${defaultVideoModel})`,
  };
}

export function getGlobalProviderLabel(settings: AppSettings): string {
  const activeId = settings.activeTextProviderId || 'builtin_agent';
  if (activeId === 'builtin_agent') {
    return settings.builtinAgentModel
      ? `AI Agent Bawaan (${settings.builtinAgentModel})`
      : 'AI Agent Bawaan';
  }
  const ext = resolveActiveExternalProvider(settings);
  if (ext) return `${ext.name} (${ext.modelId})`;
  return `Gemini (${settings.textModel})`;
}

export function getEffectiveProviderLabel(
  settings: AppSettings,
  taskKey?: AiTaskKey,
  explicitProviderId?: string
): string {
  if (taskKey === 'video') {
    return resolveVideoProviderSelection(settings, explicitProviderId).label;
  }
  const effective = resolveEffectiveSettings(settings, taskKey, explicitProviderId);
  return getGlobalProviderLabel(effective);
}

export function withTaskProviderOverride(
  settings: AppSettings,
  taskKey: AiTaskKey,
  providerId: string
): AppSettings {
  const current = { ...(settings.taskProviderOverrides || {}) };
  if (!providerId || providerId === 'default') {
    delete current[taskKey];
  } else {
    current[taskKey] = providerId;
  }
  return {
    ...settings,
    taskProviderOverrides: current,
  };
}

export interface ResolvedVoiceAgentSelection {
  selectionId: string;
  mode: 'gemini_live' | 'builtin_agent' | 'external';
  label: string;
  geminiLiveModel?: string;
  builtinModelId?: string;
  externalProvider?: ActiveExternalProviderPayload;
}

export function resolveVoiceAgentProviderSelection(
  settings: AppSettings,
  explicitProviderId?: string
): ResolvedVoiceAgentSelection {
  const raw = (explicitProviderId ?? settings.liveVoiceProviderId ?? 'gemini:gemini-3.8-live').trim();

  if (raw === 'builtin_agent' || raw.startsWith('builtin_agent:')) {
    const modelPart = raw.startsWith('builtin_agent:')
      ? raw.slice('builtin_agent:'.length).trim()
      : '';
    const builtinModelId = modelPart || settings.builtinAgentModel?.trim() || undefined;
    return {
      selectionId: modelPart ? `builtin_agent:${modelPart}` : 'builtin_agent',
      mode: 'builtin_agent',
      label: builtinModelId ? `AI Agent Bawaan (${builtinModelId})` : 'AI Agent Bawaan',
      builtinModelId,
    };
  }

  if (raw && raw !== 'default' && raw !== 'gemini' && raw !== 'gemini:gemini-3.8-live') {
    const matchedExternal = (settings.externalProviders || []).find(
      (p) => p.id === raw && p.enabled && p.baseUrl && p.modelId
    );
    if (matchedExternal) {
      return {
        selectionId: matchedExternal.id,
        mode: 'external',
        label: `${matchedExternal.name} (${matchedExternal.modelId})`,
        externalProvider: {
          id: matchedExternal.id,
          name: matchedExternal.name,
          baseUrl: matchedExternal.baseUrl,
          apiKey: matchedExternal.apiKey || '',
          modelId: matchedExternal.modelId,
        },
      };
    }
  }

  return {
    selectionId: 'gemini:gemini-3.8-live',
    mode: 'gemini_live',
    label: 'Gemini 3.8 Live (Audio Real-Time)',
    geminiLiveModel: 'gemini-3.8-live',
  };
}
