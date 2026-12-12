import { Type } from '@google/genai';
import type { ChannelProfile } from '../types';

export function buildSystemInstruction(
  channel: Pick<
    ChannelProfile,
    'language' | 'tone' | 'niche' | 'audience' | 'styleBible'
  >,
  extraFocus?: string
): string {
  return [
    `Kamu adalah AutoTube Studio AI, asisten produksi YouTube profesional yang menghasilkan output dalam bahasa ${channel.language || 'Indonesia'}.`,
    `Niche channel: ${channel.niche}. Target audiens: ${channel.audience}.`,
    `Tone penyampaian wajib: ${channel.tone}.`,
    `Style Bible visual channel (wajib disisipkan ke semua prompt gambar/adegan agar konsisten): ${channel.styleBible}.`,
    extraFocus ? `Fokus tugas: ${extraFocus}` : '',
    `Hindari klaim palsu, hindari menyebut merek/tokoh nyata secara berisiko dalam prompt gambar, dan kembalikan JSON yang valid sesuai skema.`,
  ]
    .filter(Boolean)
    .join('\n');
}

export const CHANNEL_AUTOFILL_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    subNiche: { type: Type.STRING },
    audience: { type: Type.STRING },
    styles: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    tone: { type: Type.STRING },
    styleBible: { type: Type.STRING },
    voiceStyle: { type: Type.STRING },
  },
  required: ['subNiche', 'audience', 'styles', 'tone', 'styleBible', 'voiceStyle'],
};

export const CALENDAR_PLAN_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    pillars: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          theme: { type: Type.STRING },
          workingTitle: { type: Type.STRING },
          pillar: { type: Type.STRING },
          potentialReason: { type: Type.STRING },
          potentialScore: { type: Type.NUMBER },
          competition: { type: Type.STRING },
        },
        required: [
          'theme',
          'workingTitle',
          'pillar',
          'potentialReason',
          'potentialScore',
          'competition',
        ],
      },
    },
  },
  required: ['pillars', 'items'],
};

export const CUSTOM_VIDEO_BRIEF_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    theme: { type: Type.STRING },
    workingTitle: { type: Type.STRING },
    pillar: { type: Type.STRING },
    potentialReason: { type: Type.STRING },
    potentialScore: { type: Type.NUMBER },
    competition: { type: Type.STRING },
    researchSummary: { type: Type.STRING },
  },
  required: [
    'theme',
    'workingTitle',
    'pillar',
    'potentialReason',
    'potentialScore',
    'competition',
    'researchSummary',
  ],
};

export const TITLES_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    titles: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          ctrScore: { type: Type.NUMBER },
          seoScore: { type: Type.NUMBER },
          reason: { type: Type.STRING },
        },
        required: ['title', 'ctrScore', 'seoScore', 'reason'],
      },
    },
  },
  required: ['titles'],
};

export const HOOKS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    hooks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING },
          text: { type: Type.STRING },
          durationSec: { type: Type.NUMBER },
        },
        required: ['label', 'text', 'durationSec'],
      },
    },
  },
  required: ['hooks'],
};

export const SCRIPT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    segments: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          type: { type: Type.STRING },
          title: { type: Type.STRING },
          narration: { type: Type.STRING },
        },
        required: ['id', 'type', 'title', 'narration'],
      },
    },
  },
  required: ['segments'],
};

export const SINGLE_SEGMENT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    narration: { type: Type.STRING },
  },
  required: ['title', 'narration'],
};

export const METADATA_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    description: { type: Type.STRING },
    tags: { type: Type.ARRAY, items: { type: Type.STRING } },
    hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
    chapters: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          timestamp: { type: Type.STRING },
          title: { type: Type.STRING },
        },
        required: ['timestamp', 'title'],
      },
    },
    pinnedComment: { type: Type.STRING },
    shortCaption: { type: Type.STRING },
  },
  required: [
    'description',
    'tags',
    'hashtags',
    'chapters',
    'pinnedComment',
    'shortCaption',
  ],
};

export const THUMBNAILS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    thumbnails: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          variant: { type: Type.STRING },
          overlayText: { type: Type.STRING },
          composition: { type: Type.STRING },
          subjectExpression: { type: Type.STRING },
          colors: { type: Type.STRING },
          imagePrompt: { type: Type.STRING },
        },
        required: [
          'variant',
          'overlayText',
          'composition',
          'subjectExpression',
          'colors',
          'imagePrompt',
        ],
      },
    },
  },
  required: ['thumbnails'],
};

export const STORYBOARD_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    scenes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          index: { type: Type.NUMBER },
          durationSec: { type: Type.NUMBER },
          narration: { type: Type.STRING },
          description: { type: Type.STRING },
          camera: { type: Type.STRING },
          lighting: { type: Type.STRING },
          mood: { type: Type.STRING },
          imagePrompt: { type: Type.STRING },
          videoPrompt: { type: Type.STRING },
          negativePrompt: { type: Type.STRING },
          aspectRatio: { type: Type.STRING },
          broll: { type: Type.STRING },
          transition: { type: Type.STRING },
          sfx: { type: Type.STRING },
          musicMood: { type: Type.STRING },
        },
        required: [
          'index',
          'durationSec',
          'narration',
          'description',
          'camera',
          'lighting',
          'mood',
          'imagePrompt',
          'videoPrompt',
          'negativePrompt',
          'aspectRatio',
          'broll',
          'transition',
          'sfx',
          'musicMood',
        ],
      },
    },
    musicSuggestions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          mood: { type: Type.STRING },
          bpm: { type: Type.STRING },
          searchQuery: { type: Type.STRING },
        },
        required: ['title', 'mood', 'bpm', 'searchQuery'],
      },
    },
  },
  required: ['scenes', 'musicSuggestions'],
};

export const SINGLE_SCENE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    durationSec: { type: Type.NUMBER },
    narration: { type: Type.STRING },
    description: { type: Type.STRING },
    camera: { type: Type.STRING },
    lighting: { type: Type.STRING },
    mood: { type: Type.STRING },
    imagePrompt: { type: Type.STRING },
    videoPrompt: { type: Type.STRING },
    negativePrompt: { type: Type.STRING },
    broll: { type: Type.STRING },
    transition: { type: Type.STRING },
    sfx: { type: Type.STRING },
    musicMood: { type: Type.STRING },
  },
  required: [
    'durationSec',
    'narration',
    'description',
    'camera',
    'lighting',
    'mood',
    'imagePrompt',
    'videoPrompt',
    'negativePrompt',
    'broll',
    'transition',
    'sfx',
    'musicMood',
  ],
};

export const SUBTITLE_TRANSLATE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    translatedLines: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: ['translatedLines'],
};

export const FACT_CHECK_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING },
    claims: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          claim: { type: Type.STRING },
          status: { type: Type.STRING },
          note: { type: Type.STRING },
          sourceUrl: { type: Type.STRING },
        },
        required: ['claim', 'status', 'note'],
      },
    },
  },
  required: ['summary', 'claims'],
};

export const RISK_CHECK_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    overallRisk: { type: Type.STRING },
    needsSyntheticDisclosure: { type: Type.BOOLEAN },
    syntheticDisclosureNote: { type: Type.STRING },
    uniquenessScore: { type: Type.NUMBER },
    repetitiveRiskNote: { type: Type.STRING },
    humanTouchSuggestions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    warnings: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          category: { type: Type.STRING },
          severity: { type: Type.STRING },
          excerpt: { type: Type.STRING },
          recommendation: { type: Type.STRING },
        },
        required: ['category', 'severity', 'excerpt', 'recommendation'],
      },
    },
  },
  required: [
    'overallRisk',
    'needsSyntheticDisclosure',
    'syntheticDisclosureNote',
    'uniquenessScore',
    'repetitiveRiskNote',
    'humanTouchSuggestions',
    'warnings',
  ],
};

export const ANALYTICS_OPTIMIZE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    summaryInsight: { type: Type.STRING },
    winningPatterns: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    improvementActions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    recommendedPillars: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    nextVideoIdeas: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          theme: { type: Type.STRING },
          workingTitle: { type: Type.STRING },
          pillar: { type: Type.STRING },
          potentialReason: { type: Type.STRING },
          potentialScore: { type: Type.NUMBER },
        },
        required: [
          'theme',
          'workingTitle',
          'pillar',
          'potentialReason',
          'potentialScore',
        ],
      },
    },
  },
  required: [
    'summaryInsight',
    'winningPatterns',
    'improvementActions',
    'recommendedPillars',
    'nextVideoIdeas',
  ],
};

export const REPURPOSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    direction: { type: Type.STRING },
    ideas: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          timestampRange: { type: Type.STRING },
          hook: { type: Type.STRING },
          shortScript: { type: Type.STRING },
        },
        required: ['title', 'timestampRange', 'hook', 'shortScript'],
      },
    },
  },
  required: ['direction', 'ideas'],
};
