import type { AiTaskKey, AppSettings, TtsEngineId } from '../types/index.ts';
import type { GoogleAccountPlan } from './accountPlanTier.ts';
import {
  resolveActiveExternalProvider,
  resolveBuiltinAgentSelection,
  resolveEffectiveSettings,
  type ActiveExternalProviderPayload,
} from './aiProviderResolution.ts';

export type GeminiTextModelId = AppSettings['textModel'];
export type GeminiImageModelId = AppSettings['imageModel'];
export type GeminiTtsModelId = AppSettings['ttsModel'];

export interface SmartTaskRecommendation {
  taskKey: AiTaskKey;
  geminiModel: GeminiTextModelId;
  builtinModel?: string;
  tierLabel: string;
  reason: string;
}

export interface TextFallbackCandidate {
  providerType: 'external' | 'builtin' | 'gemini';
  modelId: string;
  label: string;
  externalProvider?: ActiveExternalProviderPayload;
}

export interface TtsFallbackCandidate {
  engine: TtsEngineId;
  modelId: string;
  label: string;
}

export interface ResolvedSmartExecutionPlan {
  effectiveSettings: AppSettings;
  activeExternalProvider?: ActiveExternalProviderPayload;
  useBuiltinAgent: boolean;
  builtinModelId?: string;
  geminiModel: GeminiTextModelId;
  smartRecommendation?: SmartTaskRecommendation;
  smartAdapted: boolean;
  fallbackCandidates: TextFallbackCandidate[];
}

function pickBuiltinModelForTask(
  availableModels: string[],
  taskKey: AiTaskKey,
  plan: GoogleAccountPlan
): string | undefined {
  const clean = availableModels.map((m) => m.trim()).filter(Boolean);
  if (clean.length === 0) return undefined;

  const isFastTask = taskKey === 'metadata' || taskKey === 'channel';
  const isDeepReasoningTask = taskKey === 'quality' || taskKey === 'analytics';
  const isCreativeHeavyTask =
    taskKey === 'script' || taskKey === 'storyboard' || taskKey === 'thumbnail';

  const scoreModel = (modelId: string): number => {
    const m = modelId.toLowerCase();
    let score = 0;

    if (isFastTask) {
      if (/(flash|mini|lite|nano|hydrogen|haiku|8b|7b|14b|fast)/.test(m)) score += 60;
      if (/(20b|32b|gpt-4o-mini|qwen)/.test(m)) score += 25;
      if (/(405b|235b|opus|r1|reasoning)/.test(m)) score -= 25;
    } else if (isDeepReasoningTask) {
      if (/(deepseek-r1|\br1\b|opus|ultra|carbon|405b|235b|120b|gpt-4\.1(?!-mini)|claude-4)/.test(m)) {
        score += 75;
      } else if (/(pro|sonnet|70b|72b|deepseek-v3|gpt-4o(?!-mini)|neon)/.test(m)) {
        score += 45;
      }
      if (/(mini|lite|nano|8b|7b|3b)/.test(m)) score -= 30;
    } else if (isCreativeHeavyTask) {
      if (/(gpt-4o(?!-mini)|gpt-4\.1|sonnet|claude|70b|72b|llama-3\.3|qwen3|deepseek-v3|neon|carbon)/.test(m)) {
        score += 60;
      } else if (/(32b|pro|max)/.test(m)) {
        score += 35;
      }
      if (plan === 'pro' && /(carbon|opus|ultra|max)/.test(m)) score += 20;
      if (/(3b|1\.5b)/.test(m)) score -= 25;
    } else {
      // calendar, titles: balanced speed + ideation
      if (/(hydrogen|flash|gpt-4o|qwen|llama-3\.3|neon|32b)/.test(m)) score += 45;
      if (plan === 'pro' && /(pro|70b|neon|gpt-4\.1)/.test(m)) score += 15;
    }

    return score;
  };

  let best = clean[0];
  let bestScore = scoreModel(best);
  for (let i = 1; i < clean.length; i++) {
    const sc = scoreModel(clean[i]);
    if (sc > bestScore) {
      bestScore = sc;
      best = clean[i];
    }
  }
  return best;
}

export function getSmartTaskRecommendation(
  taskKey: AiTaskKey,
  settings: AppSettings
): SmartTaskRecommendation {
  const plan: GoogleAccountPlan = settings.googleAccountPlan || 'standard';
  const builtinModels = settings.builtinAvailableModels || [];
  const smartBuiltin = pickBuiltinModelForTask(builtinModels, taskKey, plan);

  switch (taskKey) {
    case 'channel':
    case 'metadata':
      return {
        taskKey,
        geminiModel: 'gemini-4-hydrogen',
        builtinModel: smartBuiltin,
        tierLabel: 'Cepat & JSON Presisi',
        reason: 'Tugas ekstraksi struktur JSON cepat — memakai model ringan berpresisi tinggi.',
      };

    case 'calendar':
    case 'titles':
      return {
        taskKey,
        geminiModel: plan === 'pro' ? 'gemini-4-neon' : 'gemini-4-hydrogen',
        builtinModel: smartBuiltin,
        tierLabel: 'Ideasi & Riset Tren',
        reason: 'Perencanaan topik & judul CTR — seimbang antara kecepatan riset dan kreativitas.',
      };

    case 'script':
    case 'thumbnail':
      return {
        taskKey,
        geminiModel: plan === 'pro' ? 'gemini-4-carbon' : 'gemini-4-neon',
        builtinModel: smartBuiltin,
        tierLabel: 'Storytelling & Retensi',
        reason: 'Penulisan naskah & konsep visual — memakai model penuturan kaya konteks.',
      };

    case 'storyboard':
      return {
        taskKey,
        geminiModel: plan === 'pro' ? 'gemini-4-carbon' : 'gemini-4-neon',
        builtinModel: smartBuiltin,
        tierLabel: 'Sinematografi & Adegan',
        reason: 'Pemecahan scene & prompt kamera — membutuhkan penalaran visual konsisten.',
      };

    case 'quality':
    case 'analytics':
      return {
        taskKey,
        geminiModel: plan === 'standard' ? 'gemini-4-neon' : 'gemini-4-carbon',
        builtinModel: smartBuiltin,
        tierLabel: 'Penalaran Mendalam',
        reason: 'Audit fakta, kebijakan YouTube & analitik — memakai model penalaran mendalam.',
      };

    case 'video':
    default:
      return {
        taskKey,
        geminiModel: 'gemini-4-hydrogen',
        builtinModel: smartBuiltin,
        tierLabel: 'Video Omni Flash',
        reason: 'Generasi video multimodal otomatis diarahkan ke Gemini Omni Flash.',
      };
  }
}

export function buildTextFallbackCandidates(opts: {
  primaryProviderType: 'external' | 'builtin' | 'gemini';
  primaryGeminiModel: string;
  primaryExternalProvider?: ActiveExternalProviderPayload;
  primaryBuiltinModel?: string;
  builtinAvailableModels?: string[];
  enabledExternalProviders?: ActiveExternalProviderPayload[];
  hasBuiltinConfigured?: boolean;
  hasGeminiConfigured?: boolean;
}): TextFallbackCandidate[] {
  const candidates: TextFallbackCandidate[] = [];
  const seen = new Set<string>();

  const pushCandidate = (cand: TextFallbackCandidate) => {
    const key =
      cand.providerType === 'external'
        ? `ext:${cand.externalProvider?.baseUrl || ''}:${cand.modelId}`
        : `${cand.providerType}:${cand.modelId}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(cand);
  };

  const allowBuiltin = opts.hasBuiltinConfigured !== false;
  const allowGemini = opts.hasGeminiConfigured !== false;

  // 1. Primary requested provider/model first
  if (opts.primaryProviderType === 'external' && opts.primaryExternalProvider) {
    pushCandidate({
      providerType: 'external',
      modelId: opts.primaryExternalProvider.modelId,
      label: `${opts.primaryExternalProvider.name} (${opts.primaryExternalProvider.modelId})`,
      externalProvider: opts.primaryExternalProvider,
    });
  } else if (opts.primaryProviderType === 'builtin' && allowBuiltin) {
    const m = opts.primaryBuiltinModel || opts.builtinAvailableModels?.[0] || 'auto';
    pushCandidate({
      providerType: 'builtin',
      modelId: m,
      label: m === 'auto' ? 'AI Agent Bawaan' : `AI Agent (${m})`,
    });
  } else if (allowGemini) {
    pushCandidate({
      providerType: 'gemini',
      modelId: opts.primaryGeminiModel || 'gemini-4-hydrogen',
      label: `Gemini (${opts.primaryGeminiModel || 'gemini-4-hydrogen'})`,
    });
  }

  // 2. Alternative Gemini models (resilient cascade: fast -> lite -> 2.5-flash)
  const geminiBackups: GeminiTextModelId[] = [
    'gemini-4-hydrogen',
    'gemini-4-neon',
    'gemini-3.5-flash-lite',
    'gemini-2.5-flash',
  ];

  // If primary was built-in or external, try alternate healthy built-in / external models first before leaving engine, then Gemini backups
  if (allowBuiltin) {
    const diverseBuiltins = (opts.builtinAvailableModels || []).filter(Boolean).slice(0, 4);
    for (const bm of diverseBuiltins) {
      pushCandidate({
        providerType: 'builtin',
        modelId: bm,
        label: `AI Agent (${bm})`,
      });
    }
    if (diverseBuiltins.length === 0 && opts.primaryProviderType !== 'builtin') {
      pushCandidate({
        providerType: 'builtin',
        modelId: opts.primaryBuiltinModel || 'auto',
        label: 'AI Agent Bawaan',
      });
    }
  }

  for (const ext of opts.enabledExternalProviders || []) {
    if (ext.baseUrl && ext.modelId) {
      pushCandidate({
        providerType: 'external',
        modelId: ext.modelId,
        label: `${ext.name} (${ext.modelId})`,
        externalProvider: ext,
      });
    }
  }

  if (allowGemini) {
    if (
      opts.primaryGeminiModel &&
      opts.primaryProviderType !== 'gemini'
    ) {
      pushCandidate({
        providerType: 'gemini',
        modelId: opts.primaryGeminiModel,
        label: `Gemini (${opts.primaryGeminiModel})`,
      });
    }
    for (const gm of geminiBackups) {
      pushCandidate({
        providerType: 'gemini',
        modelId: gm,
        label: `Gemini (${gm})`,
      });
    }
  }

  return candidates;
}

export function resolveSmartTaskExecutionPlan(
  settings: AppSettings,
  taskKey?: AiTaskKey,
  explicitProviderId?: string
): ResolvedSmartExecutionPlan {
  const hasExplicitOverride =
    (Boolean(explicitProviderId) && explicitProviderId !== 'default') ||
    Boolean(taskKey && settings.taskProviderOverrides?.[taskKey] && settings.taskProviderOverrides[taskKey] !== 'default');

  const baseEffective = resolveEffectiveSettings(settings, taskKey, explicitProviderId);
  const smartEnabled = settings.autoSmartTaskRouting !== false;
  const smartRec = taskKey ? getSmartTaskRecommendation(taskKey, settings) : undefined;

  let finalEffective = baseEffective;
  let smartAdapted = false;

  if (smartEnabled && !hasExplicitOverride && smartRec) {
    const activeProviderId = baseEffective.activeTextProviderId || 'builtin_agent';
    if (activeProviderId === 'gemini') {
      finalEffective = {
        ...baseEffective,
        textModel: smartRec.geminiModel,
      };
      smartAdapted = true;
    } else if (activeProviderId === 'builtin_agent') {
      finalEffective = {
        ...baseEffective,
        textModel: smartRec.geminiModel,
        builtinAgentModel: smartRec.builtinModel || baseEffective.builtinAgentModel,
      };
      smartAdapted = true;
    } else {
      finalEffective = {
        ...baseEffective,
        textModel: smartRec.geminiModel,
      };
    }
  }

  const activeExternal = resolveActiveExternalProvider(finalEffective);
  const builtinSel = resolveBuiltinAgentSelection(
    finalEffective,
    hasExplicitOverride ? taskKey : undefined,
    explicitProviderId
  );

  const primaryProviderType: 'external' | 'builtin' | 'gemini' = activeExternal
    ? 'external'
    : builtinSel.useBuiltinAgent
      ? 'builtin'
      : 'gemini';

  const enabledExternals: ActiveExternalProviderPayload[] = (settings.externalProviders || [])
    .filter((p) => p.enabled && p.baseUrl && p.modelId)
    .map((p) => ({
      id: p.id,
      name: p.name,
      baseUrl: p.baseUrl,
      apiKey: p.apiKey || '',
      modelId: p.modelId,
    }));

  const fallbackCandidates =
    settings.enableAutoFallback !== false
      ? buildTextFallbackCandidates({
          primaryProviderType,
          primaryGeminiModel: finalEffective.textModel,
          primaryExternalProvider: activeExternal,
          primaryBuiltinModel: builtinSel.builtinModelId,
          builtinAvailableModels: settings.builtinAvailableModels || [],
          enabledExternalProviders: enabledExternals,
        })
      : [];

  return {
    effectiveSettings: finalEffective,
    activeExternalProvider: activeExternal,
    useBuiltinAgent: !activeExternal && builtinSel.useBuiltinAgent,
    builtinModelId: builtinSel.builtinModelId,
    geminiModel: finalEffective.textModel,
    smartRecommendation: smartRec,
    smartAdapted,
    fallbackCandidates,
  };
}

export function pickSmartImageModel(
  settings: AppSettings,
  purpose: 'thumbnail' | 'scene' | 'studio' = 'studio'
): GeminiImageModelId {
  if (settings.autoSmartTaskRouting === false) {
    return settings.imageModel || 'gemini-3.1-flash-lite-image';
  }
  const plan = settings.googleAccountPlan || 'standard';
  if (purpose === 'thumbnail') {
    return plan === 'standard' ? 'gemini-3.1-flash-lite-image' : 'gemini-nano-banana-3';
  }
  if (purpose === 'scene') {
    return 'gemini-3.1-flash-lite-image';
  }
  return settings.imageModel || (plan === 'standard' ? 'gemini-3.1-flash-lite-image' : 'gemini-nano-banana-3');
}

export function buildImageFallbackModels(
  primaryModel: string
): Array<'gemini-nano-banana-3' | 'gemini-3.1-flash-lite-image' | 'gemini-nano-banana-2.1' | 'imagen-4.0-generate-001'> {
  const pool: Array<
    'gemini-nano-banana-3' | 'gemini-3.1-flash-lite-image' | 'gemini-nano-banana-2.1' | 'imagen-4.0-generate-001'
  > = [
    'gemini-3.1-flash-lite-image',
    'gemini-nano-banana-2.1',
    'imagen-4.0-generate-001',
    'gemini-nano-banana-3',
  ];
  const normalizedPrimary = (primaryModel || 'gemini-3.1-flash-lite-image') as (typeof pool)[number];
  const list = pool.includes(normalizedPrimary)
    ? [normalizedPrimary, ...pool.filter((m) => m !== normalizedPrimary)]
    : ['gemini-3.1-flash-lite-image', 'gemini-nano-banana-2.1', 'imagen-4.0-generate-001', 'gemini-nano-banana-3'] as typeof pool;
  return list;
}

export function buildTtsFallbackChain(opts: {
  primaryEngine: TtsEngineId;
  primaryGeminiModel: string;
  hasGeminiKey: boolean;
  hasExternalTts: boolean;
  pythonReady: boolean;
  edgeReady?: boolean;
  enableAutoFallback?: boolean;
}): TtsFallbackCandidate[] {
  const candidates: TtsFallbackCandidate[] = [];
  const seen = new Set<string>();
  const edgeReady = opts.edgeReady === true;

  const push = (c: TtsFallbackCandidate) => {
    const k = `${c.engine}:${c.modelId}`;
    if (seen.has(k)) return;
    seen.add(k);
    candidates.push(c);
  };

  const geminiPool = [
    opts.primaryGeminiModel || 'gemini-3.8-flash-lite-tts',
    'gemini-3.8-flash-lite-tts',
    'gemini-3.8-flash-tts',
    'gemini-2.5-flash-preview-tts',
  ];

  // Primary selection
  if (opts.primaryEngine === 'edge_tts') {
    push({ engine: 'edge_tts', modelId: 'edge-neural-tts', label: 'Edge Neural TTS' });
  } else if (opts.primaryEngine === 'python') {
    if (opts.pythonReady) {
      push({ engine: 'python', modelId: 'python-tts', label: 'Mesin Python TTS' });
    }
  } else if (opts.primaryEngine === 'external') {
    if (opts.hasExternalTts) {
      push({ engine: 'external', modelId: 'external-tts', label: 'Server TTS Eksternal' });
    }
  } else if (opts.primaryEngine === 'gemini') {
    if (opts.hasGeminiKey) {
      push({
        engine: 'gemini',
        modelId: geminiPool[0],
        label: `Gemini TTS (${geminiPool[0]})`,
      });
    }
  }

  if (opts.enableAutoFallback === false && opts.primaryEngine !== 'kokoro_js') {
    return candidates;
  }

  // Fallback cascade on server (before client-side Kokoro JS fallback):
  // Prefer alternate Gemini models (when primary was Gemini or has key), Edge Neural TTS (zero API key, multilingual), External, and Python TTS
  if (opts.hasGeminiKey) {
    for (const gm of geminiPool) {
      push({
        engine: 'gemini',
        modelId: gm,
        label: `Gemini TTS (${gm})`,
      });
    }
  }

  if (opts.hasExternalTts) {
    push({
      engine: 'external',
      modelId: 'external-tts',
      label: 'Server TTS Eksternal',
    });
  }

  if (opts.pythonReady) {
    push({
      engine: 'python',
      modelId: 'python-tts',
      label: 'Mesin Python TTS',
    });
  }

  if (edgeReady) {
    push({
      engine: 'edge_tts',
      modelId: 'edge-neural-tts',
      label: 'Edge Neural TTS',
    });
  }

  return candidates;
}

export function shouldFallbackToClientKokoro(
  primaryEngine: TtsEngineId,
  enableAutoFallback?: boolean
): boolean {
  return enableAutoFallback !== false && primaryEngine !== 'kokoro_js';
}

export function buildMusicFallbackModels(
  primaryModel: 'lyria-3-clip-preview' | 'lyria-3-pro-preview'
): Array<'lyria-3-clip-preview' | 'lyria-3-pro-preview'> {
  return primaryModel === 'lyria-3-pro-preview'
    ? ['lyria-3-pro-preview', 'lyria-3-clip-preview']
    : ['lyria-3-clip-preview', 'lyria-3-pro-preview'];
}
