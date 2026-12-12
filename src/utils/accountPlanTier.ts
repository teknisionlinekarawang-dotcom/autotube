import type { AppSettings } from '../types';

export type GoogleAccountPlan = 'standard' | 'plus' | 'pro';
export type GooglePlanSource = 'claims' | 'manual' | 'default';

export interface PlanTierProfile {
  plan: GoogleAccountPlan;
  label: string;
  shortLabel: string;
  description: string;
  recommendedTextModel: AppSettings['textModel'];
  recommendedImageModel: AppSettings['imageModel'];
  recommendedMusicModel: AppSettings['musicModel'];
  recommendedVideoResolution: '360p' | '720p' | '1080p';
  recommendedVideoDuration: string;
  recommendedImageSize: '1K' | '2K' | '4K';
}

export const PLAN_TIER_PROFILES: Record<GoogleAccountPlan, PlanTierProfile> = {
  standard: {
    plan: 'standard',
    label: 'Google Standard',
    shortLabel: 'Standard',
    description:
      'Mode standar seimbang: Gemini 4 Hydrogen, Studio Video Omni Flash 720p, dan AI Agent default.',
    recommendedTextModel: 'gemini-4-hydrogen',
    recommendedImageModel: 'gemini-3.1-flash-lite-image',
    recommendedMusicModel: 'lyria-3-clip-preview',
    recommendedVideoResolution: '720p',
    recommendedVideoDuration: '6s',
    recommendedImageSize: '1K',
  },
  plus: {
    plan: 'plus',
    label: 'Google AI Plus',
    shortLabel: 'PLUS',
    description:
      'Paket PLUS aktif: AI Agent otomatis naik ke Gemini 4 Neon, Nano Banana 3 (2K), Video Omni Flash 1080p, dan model menengah-atas pada LLM Bawaan.',
    recommendedTextModel: 'gemini-4-neon',
    recommendedImageModel: 'gemini-nano-banana-3',
    recommendedMusicModel: 'lyria-3-clip-preview',
    recommendedVideoResolution: '1080p',
    recommendedVideoDuration: '8s',
    recommendedImageSize: '2K',
  },
  pro: {
    plan: 'pro',
    label: 'Google AI Pro',
    shortLabel: 'PRO',
    description:
      'Paket PRO aktif: AI Agent otomatis naik ke Gemini 4 Carbon, Nano Banana 3 (4K), Video Omni Flash 1080p/4K hingga 15 dtk, Lyria 3 Pro, dan model flagship LLM Bawaan.',
    recommendedTextModel: 'gemini-4-carbon',
    recommendedImageModel: 'gemini-nano-banana-3',
    recommendedMusicModel: 'lyria-3-pro-preview',
    recommendedVideoResolution: '1080p',
    recommendedVideoDuration: '10s',
    recommendedImageSize: '4K',
  },
};

export function normalizeGoogleAccountPlan(value: unknown): GoogleAccountPlan | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (!v) return null;
  if (
    v === 'pro' ||
    v.includes('google_ai_pro') ||
    v.includes('google-ai-pro') ||
    v.includes('ai pro') ||
    v.includes('ultra') ||
    v.includes('advanced') ||
    v.includes('enterprise') ||
    v.includes('premium')
  ) {
    return 'pro';
  }
  if (
    v === 'plus' ||
    v.includes('google_ai_plus') ||
    v.includes('google-ai-plus') ||
    v.includes('ai plus')
  ) {
    return 'plus';
  }
  if (v === 'standard' || v === 'free' || v === 'basic' || v === 'starter') {
    return 'standard';
  }
  return null;
}

export function resolvePlanFromAuthClaims(
  claims?: Record<string, unknown> | null
): { plan: GoogleAccountPlan | null; detectedFromClaims: boolean } {
  if (!claims || typeof claims !== 'object') {
    return { plan: null, detectedFromClaims: false };
  }

  const candidateStringKeys = [
    'plan',
    'tier',
    'subscription',
    'subscriptionTier',
    'membership',
    'package',
    'googleOnePlan',
    'googleOneTier',
    'aiPlan',
    'accountPlan',
    'entitlement',
  ];

  for (const key of candidateStringKeys) {
    const normalized = normalizeGoogleAccountPlan(claims[key]);
    if (normalized) {
      return { plan: normalized, detectedFromClaims: true };
    }
  }

  if (claims.isPro === true || claims.pro === true) {
    return { plan: 'pro', detectedFromClaims: true };
  }
  if (claims.isPlus === true || claims.plus === true) {
    return { plan: 'plus', detectedFromClaims: true };
  }

  const arrayKeys = ['roles', 'entitlements', 'plans'];
  for (const key of arrayKeys) {
    const val = claims[key];
    if (Array.isArray(val)) {
      for (const item of val) {
        const normalized = normalizeGoogleAccountPlan(item);
        if (normalized === 'pro') return { plan: 'pro', detectedFromClaims: true };
      }
      for (const item of val) {
        const normalized = normalizeGoogleAccountPlan(item);
        if (normalized === 'plus') return { plan: 'plus', detectedFromClaims: true };
      }
      for (const item of val) {
        const normalized = normalizeGoogleAccountPlan(item);
        if (normalized === 'standard') return { plan: 'standard', detectedFromClaims: true };
      }
    }
  }

  return { plan: null, detectedFromClaims: false };
}

export function getPlanTierProfile(plan?: GoogleAccountPlan | null): PlanTierProfile {
  return PLAN_TIER_PROFILES[plan || 'standard'];
}

export function pickBuiltinModelForPlan(
  availableModels: string[],
  plan: GoogleAccountPlan
): string | undefined {
  const clean = availableModels.map((m) => m.trim()).filter(Boolean);
  if (clean.length === 0) return undefined;

  const scoreModel = (modelId: string): number => {
    const m = modelId.toLowerCase();
    let score = 0;

    if (plan === 'pro') {
      if (/(opus|ultra|max|gpt-5|gpt-4\.1(?!-mini)|gemini-4-carbon|405b|235b|120b|deepseek-r1|\br1\b|claude-4)/.test(m)) {
        score += 70;
      } else if (/(pro|70b|72b|claude-3\.7|sonnet|gpt-4o(?!-mini)|gemini-2\.5-pro|deepseek-v3)/.test(m)) {
        score += 45;
      } else if (/(qwen3|qwen2\.5|llama-3\.3|32b)/.test(m)) {
        score += 20;
      }
      if (/(mini|lite|nano|flash|haiku|8b|7b|3b|1\.5b|small)/.test(m)) score -= 35;
    } else if (plan === 'plus') {
      if (/(plus|gpt-4o(?!-mini)|gpt-4\.1|sonnet|gemini-4-neon|gemini-2\.5-pro|deepseek-v3|70b|72b|llama-3\.3|qwen3|32b)/.test(m)) {
        score += 50;
      } else if (/(pro|deepseek-r1|\br1\b|max)/.test(m)) {
        score += 30;
      }
      if (/(mini|lite|nano|flash|8b|7b|3b|1\.5b)/.test(m)) score -= 18;
    } else {
      if (/(hydrogen|flash|mini|lite|gpt-4o-mini|8b|14b|haiku|fast)/.test(m)) score += 40;
      if (/(405b|235b|opus|ultra)/.test(m)) score -= 15;
    }

    return score;
  };

  let bestModel = clean[0];
  let bestScore = scoreModel(bestModel);
  for (let i = 1; i < clean.length; i++) {
    const s = scoreModel(clean[i]);
    if (s > bestScore) {
      bestScore = s;
      bestModel = clean[i];
    }
  }
  return bestModel;
}

export function applyAccountPlanToSettings(
  settings: AppSettings,
  plan: GoogleAccountPlan,
  source: GooglePlanSource = 'manual'
): AppSettings {
  const profile = getPlanTierProfile(plan);
  const follow = settings.followGoogleAccountPlan !== false;
  const availableBuiltin = settings.builtinAvailableModels || [];
  const matchedBuiltin = pickBuiltinModelForPlan(availableBuiltin, plan);

  if (!follow) {
    return {
      ...settings,
      googleAccountPlan: plan,
      googleAccountPlanSource: source,
    };
  }

  return {
    ...settings,
    googleAccountPlan: plan,
    googleAccountPlanSource: source,
    followGoogleAccountPlan: true,
    textModel: profile.recommendedTextModel,
    imageModel: profile.recommendedImageModel,
    musicModel: profile.recommendedMusicModel,
    videoModel: 'gemini-omni-1.2-flash',
    builtinAgentModel: matchedBuiltin ?? settings.builtinAgentModel ?? '',
  };
}
