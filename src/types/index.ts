export type VideoFormat = 'shorts' | 'long';

export type ProductionStatus =
  | 'Ide'
  | 'Naskah'
  | 'Storyboard'
  | 'Produksi'
  | 'Review'
  | 'Terjadwal'
  | 'Terbit';

export const PRODUCTION_STATUSES: ProductionStatus[] = [
  'Ide',
  'Naskah',
  'Storyboard',
  'Produksi',
  'Review',
  'Terjadwal',
  'Terbit',
];

export interface ChannelProfile {
  id: string;
  name: string;
  niche: string;
  subNiche: string;
  audience: string;
  language: string;
  styles: string[];
  format: VideoFormat;
  durationSec: number;
  tone: string;
  styleBible: string;
  voicePreset: {
    voiceName: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';
    speakingStyle: string;
    speed: 'lambat' | 'normal' | 'cepat';
  };
  createdAt: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface CalendarItem {
  id: string;
  channelId: string;
  date: string;
  theme: string;
  workingTitle: string;
  pillar: string;
  potentialReason: string;
  potentialScore: number;
  competition: 'rendah' | 'sedang' | 'tinggi';
  status: ProductionStatus;
  packageId?: string;
  scheduledTime?: string;
  approvedForSchedule?: boolean;
  formatOverride?: VideoFormat;
  durationSecOverride?: number;
  researchNotes?: string;
  sources?: GroundingSource[];
}

export interface TitleOption {
  title: string;
  ctrScore: number;
  seoScore: number;
  reason: string;
}

export interface HookOption {
  label: string;
  text: string;
  durationSec: number;
}

export interface ScriptSegment {
  id: string;
  type: 'hook' | 'isi' | 'cta';
  title: string;
  narration: string;
}

export interface VideoChapter {
  timestamp: string;
  title: string;
}

export interface VideoMetadata {
  description: string;
  tags: string[];
  hashtags: string[];
  chapters: VideoChapter[];
  pinnedComment: string;
}

export interface ThumbnailConcept {
  variant: 'A' | 'B' | 'C';
  overlayText: string;
  composition: string;
  subjectExpression: string;
  colors: string;
  imagePrompt: string;
  imageUrl?: string;
}

export interface Scene {
  index: number;
  durationSec: number;
  narration: string;
  description: string;
  camera: string;
  lighting: string;
  mood: string;
  imagePrompt: string;
  videoPrompt: string;
  negativePrompt: string;
  aspectRatio: '16:9' | '9:16';
  broll: string;
  transition: string;
  sfx: string;
  musicMood: string;
  imageUrl?: string;
  videoUrl?: string;
  audioUrl?: string;
}

export interface FactCheckClaim {
  claim: string;
  status: 'terverifikasi' | 'perlu_klarifikasi' | 'meragukan';
  note: string;
  sourceUrl?: string;
}

export interface FactCheckResult {
  checkedAt: string;
  summary: string;
  claims: FactCheckClaim[];
  sources: GroundingSource[];
}

export interface RiskWarning {
  category: 'hak_cipta' | 'merek' | 'tokoh_nyata' | 'kebijakan_sensitif' | 'klaim_berbahaya';
  severity: 'rendah' | 'sedang' | 'tinggi';
  excerpt: string;
  recommendation: string;
}

export interface RiskCheckResult {
  checkedAt: string;
  overallRisk: 'aman' | 'perlu_perhatian' | 'berisiko';
  needsSyntheticDisclosure: boolean;
  syntheticDisclosureNote: string;
  uniquenessScore: number;
  repetitiveRiskNote: string;
  humanTouchSuggestions: string[];
  warnings: RiskWarning[];
}

export interface ScriptVersion {
  id: string;
  savedAt: string;
  label: string;
  segments: ScriptSegment[];
}

export interface MusicSuggestion {
  title: string;
  mood: string;
  bpm: string;
  searchQuery: string;
  searchUrl: string;
}

export interface VideoPackage {
  id: string;
  calendarItemId: string;
  channelId: string;
  updatedAt: string;
  titles: TitleOption[];
  selectedTitle: string;
  hooks: HookOption[];
  selectedHookIndex: number;
  script: {
    segments: ScriptSegment[];
  };
  metadata: VideoMetadata;
  shortCaption: string;
  thumbnails: ThumbnailConcept[];
  scenes: Scene[];
  subtitles: {
    srt: string;
    vtt: string;
    translatedLanguage?: string;
    translatedSrt?: string;
    translatedVtt?: string;
  };
  audio?: {
    fullAudioUrl?: string;
    voiceName?: string;
    speed?: 'lambat' | 'normal' | 'cepat';
    generatedAt?: string;
    bgmAudioUrl?: string;
    bgmTitle?: string;
  };
  musicSuggestions?: MusicSuggestion[];
  factCheck?: FactCheckResult;
  riskCheck?: RiskCheckResult;
  versions: ScriptVersion[];
}

export interface PerformanceEntry {
  id: string;
  videoId: string;
  videoTitle: string;
  channelId: string;
  views: number;
  ctr: number;
  watchTimeMin: number;
  retention: number;
  subscribers: number;
  date: string;
}

export interface PromptTemplate {
  id: string;
  name: string;
  category: 'prompt' | 'gaya_naskah' | 'struktur_video';
  description: string;
  content: string;
  createdAt: string;
}

export type ExternalAiProviderPreset =
  | 'openai'
  | 'nvidia_nim'
  | 'ollama'
  | 'openrouter'
  | 'groq'
  | 'together'
  | 'lmstudio'
  | 'custom';

export interface ExternalAiProvider {
  id: string;
  name: string;
  preset: ExternalAiProviderPreset;
  baseUrl: string;
  apiKey: string;
  modelId: string;
  enabled: boolean;
  createdAt: string;
}

export type AiTaskKey =
  | 'calendar'
  | 'titles'
  | 'script'
  | 'metadata'
  | 'thumbnail'
  | 'storyboard'
  | 'video'
  | 'quality'
  | 'analytics'
  | 'channel';

export type TtsEngineId = 'gemini' | 'kokoro_js' | 'edge_tts' | 'python' | 'external';

export interface AppSettings {
  textModel:
    | 'gemini-2.5-flash'
    | 'gemini-2.5-pro'
    | 'gemini-4-hydrogen'
    | 'gemini-4-neon'
    | 'gemini-4-carbon'
    | 'gemini-3.5-flash-lite';
  imageModel:
    | 'imagen-4.0-generate-001'
    | 'gemini-3.1-flash-lite-image'
    | 'gemini-nano-banana-2.1'
    | 'gemini-nano-banana-3';
  ttsEngine?: TtsEngineId;
  ttsModel:
    | 'gemini-2.5-flash-preview-tts'
    | 'gemini-3.8-flash-lite-tts'
    | 'gemini-3.8-flash-tts';
  pythonTtsLang?: 'auto' | 'id' | 'en' | 'ms' | 'ar' | 'ja' | 'ko';
  kokoroVoice?: string;
  kokoroDtype?: 'q8' | 'q4' | 'fp32';
  externalTtsBaseUrl?: string;
  externalTtsApiKey?: string;
  externalTtsModel?: string;
  externalTtsVoice?: string;
  videoModel: 'gemini-omni-1.2-flash';
  musicModel: 'lyria-3-clip-preview' | 'lyria-3-pro-preview';
  activeTextProviderId?: string;
  builtinAgentModel?: string;
  builtinAvailableModels?: string[];
  liveVoiceProviderId?: string;
  externalProviders?: ExternalAiProvider[];
  taskProviderOverrides?: Partial<Record<AiTaskKey, string>>;
  autoSmartTaskRouting?: boolean;
  enableAutoFallback?: boolean;
  googleAccountPlan?: 'standard' | 'plus' | 'pro';
  googleAccountPlanSource?: 'claims' | 'manual' | 'default';
  followGoogleAccountPlan?: boolean;
  temperature: number;
  uiLanguage: 'id' | 'en';
  theme: 'light' | 'dark';
  autoSelectBestTitle: boolean;
}

export interface CloudProjectSummary {
  id: string;
  name: string;
  channelCount: number;
  updatedAt: string;
}

export interface GeneratedAsset {
  id: string;
  assetType: 'video' | 'image' | 'music';
  modelUsed: string;
  title: string;
  prompt: string;
  aspectRatio?: string;
  mimeType: string;
  dataUrl: string;
  lyrics?: string;
  createdAt: string;
}

export type ActiveNavSection =
  | 'today'
  | 'calendar'
  | 'kanban'
  | 'package'
  | 'media'
  | 'analytics'
  | 'templates'
  | 'channels'
  | 'settings';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  description?: string;
}
