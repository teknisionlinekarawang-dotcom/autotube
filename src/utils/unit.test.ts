import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTimestampSRT,
  formatTimestampVTT,
  generateSRTFromScenes,
  countWords,
  estimateSpeakingDurationSec,
} from './subtitleUtils.ts';
import { generateShotlistCsv, generatePackageMarkdown } from './exportFormatters.ts';
import {
  convertGeminiSchemaToJsonSchema,
  extractJsonFromModelText,
  maskErrorSecrets,
  normalizeOpenAiBaseUrl,
  validateStructuredJsonShape,
} from '../lib/externalAiProxy.ts';
import {
  AsyncPacedQueue,
  chunkPlanDays,
  computeRetryDelayMs,
  isTransientAiError,
  sleepMs,
} from './aiRequestQueue.ts';
import {
  getGlobalProviderLabel,
  resolveEffectiveSettings,
  resolveActiveExternalProvider,
  resolveBuiltinAgentSelection,
  resolveVideoProviderSelection,
  resolveVoiceAgentProviderSelection,
  withTaskProviderOverride,
} from './aiProviderResolution.ts';
import {
  normalizeCalendarDateString,
  sanitizeAssetForFirestore,
  sanitizeFirestoreId,
  sanitizePackageBlobUrls,
  sanitizePackageForFirestore,
} from './firestoreSanitizers.ts';
import {
  buildBatchExternalProviders,
  filterModelsByQuery,
  parseModelsPayload,
} from './modelDiscovery.ts';
import { buildEffectiveChannelForItem } from '../services/customVideoPlanner.ts';
import { CUSTOM_VIDEO_BRIEF_SCHEMA } from '../prompts/systemPrompts.ts';
import {
  hasUnsavedSettingsChanges,
  mergeExternalSettingsSync,
} from './settingsDraft.ts';
import {
  buildVideoAssemblyPlan,
  detectAudioFileExtension,
  detectVideoFileExtension,
  sanitizeMp4Filename,
  summarizeAssemblyAssets,
  wrapCanvasLines,
} from './videoAssemblyPlan.ts';
import { normalizeAudioMimeType, parseDataUrl } from './dataUrl.ts';
import { createDemoWorkspace, DEFAULT_SETTINGS } from './demoData.ts';
import {
  applyAccountPlanToSettings,
  getPlanTierProfile,
  normalizeGoogleAccountPlan,
  pickBuiltinModelForPlan,
  resolvePlanFromAuthClaims,
} from './accountPlanTier.ts';
import {
  alignScriptSegmentsToScenes,
  buildNarrationFromScenes,
  buildNarrationFromScript,
  cleanNarrationForSpeech,
  mapChannelLanguageToTtsLang,
  mapSpeedToFactor,
  mapVoiceToEdgeVoice,
  mapVoiceToKokoroId,
  resolveTtsEngineConfig,
} from './ttsNarrationUtils.ts';
import {
  buildImageFallbackModels,
  buildMusicFallbackModels,
  buildTextFallbackCandidates,
  buildTtsFallbackChain,
  getSmartTaskRecommendation,
  pickSmartImageModel,
  resolveSmartTaskExecutionPlan,
  shouldFallbackToClientKokoro,
} from './aiFallbackPlanner.ts';
import {
  concatFloat32WithSilence,
  encodeFloat32PcmToWavBytes,
  encodeFloat32PcmToWavDataUrl,
  splitSpeechSentences,
} from './wavEncoder.ts';
import {
  applySubtitleCuesToScenes,
  convertUploadedSubtitleContent,
  parseExternalScriptText,
  parseSubtitleTimestampToSec,
  stripFileExtension,
  validateMediaFile,
} from './mediaUploadUtils.ts';
import {
  buildPreviewTimeline,
  findTimelineEntryAtTime,
  formatTimelineClock,
  mapTimelinePositionToFullAudioSec,
  resolvePreviewAudioMode,
  syncScenesDurationToMeasuredAudio,
} from './previewTimelineUtils.ts';
import { Type } from '@google/genai';

test('formatTimestampSRT formats seconds and milliseconds cleanly', () => {
  assert.equal(formatTimestampSRT(0), '00:00:00,000');
  assert.equal(formatTimestampSRT(65.5), '00:01:05,500');
  assert.equal(formatTimestampVTT(3661.25), '01:01:01.250');
});

test('generateSRTFromScenes creates sequential subtitle timings', () => {
  const srt = generateSRTFromScenes([
    {
      index: 1,
      durationSec: 5,
      narration: 'Kalimat pembuka pertama.',
      description: 'Des',
      camera: 'Wide',
      lighting: 'Soft',
      mood: 'Calm',
      imagePrompt: 'img',
      videoPrompt: 'vid',
      negativePrompt: 'neg',
      aspectRatio: '16:9',
      broll: 'broll',
      transition: 'cut',
      sfx: 'whoosh',
      musicMood: 'chill',
    },
    {
      index: 2,
      durationSec: 7,
      narration: 'Kalimat kedua lanjut.',
      description: 'Des',
      camera: 'Close',
      lighting: 'Warm',
      mood: 'Bright',
      imagePrompt: 'img2',
      videoPrompt: 'vid2',
      negativePrompt: 'neg2',
      aspectRatio: '16:9',
      broll: 'broll2',
      transition: 'dissolve',
      sfx: 'none',
      musicMood: 'chill',
    },
  ]);

  assert.match(srt, /1\n00:00:00,000 --> 00:00:05,000\nKalimat pembuka pertama\./);
  assert.match(srt, /2\n00:00:05,000 --> 00:00:12,000\nKalimat kedua lanjut\./);
});

test('countWords and estimateSpeakingDurationSec compute 150 wpm baseline', () => {
  const words = Array.from({ length: 150 }, () => 'kata').join(' ');
  assert.equal(countWords(words), 150);
  assert.equal(estimateSpeakingDurationSec(150), 60);
});

test('generateShotlistCsv escapes quotes and includes headers', () => {
  const csv = generateShotlistCsv({
    id: 'p1',
    calendarItemId: 'c1',
    channelId: 'ch1',
    updatedAt: '2026-01-01',
    titles: [],
    selectedTitle: 'Judul "Uji"',
    hooks: [],
    selectedHookIndex: 0,
    script: { segments: [] },
    metadata: { description: '', tags: [], hashtags: [], chapters: [], pinnedComment: '' },
    shortCaption: '',
    thumbnails: [],
    scenes: [
      {
        index: 1,
        durationSec: 6,
        narration: 'Teks dengan "kutipan"',
        description: 'Visual kota',
        camera: 'Dolly in',
        lighting: 'Golden hour',
        mood: 'Inspiratif',
        imagePrompt: 'city prompt',
        videoPrompt: 'camera moves',
        negativePrompt: 'blur',
        aspectRatio: '16:9',
        broll: 'drone shot',
        transition: 'cut',
        sfx: 'wind',
        musicMood: 'lofi',
      },
    ],
    subtitles: { srt: '', vtt: '' },
    versions: [],
  });

  assert.match(csv, /^Scene,Durasi \(dtk\),Narasi/);
  assert.match(csv, /"Teks dengan ""kutipan"""/);
});

test('generatePackageMarkdown includes selected title and narration', () => {
  const md = generatePackageMarkdown({
    id: 'p1',
    calendarItemId: 'c1',
    channelId: 'ch1',
    updatedAt: '2026-01-01',
    titles: [],
    selectedTitle: 'Judul Ekspor',
    hooks: [],
    selectedHookIndex: 0,
    script: {
      segments: [{ id: 's1', type: 'hook', title: 'Hook', narration: 'Halo semua!' }],
    },
    metadata: {
      description: 'Deskripsi singkat',
      tags: ['tag1'],
      hashtags: ['#tag1'],
      chapters: [],
      pinnedComment: 'Komentar',
    },
    shortCaption: 'Caption pendek',
    thumbnails: [],
    scenes: [],
    subtitles: { srt: '', vtt: '' },
    versions: [],
  });

  assert.match(md, /# Judul Ekspor/);
  assert.match(md, /Halo semua!/);
});

test('normalizeOpenAiBaseUrl cleans trailing slashes and endpoint suffixes', () => {
  assert.equal(
    normalizeOpenAiBaseUrl('https://integrate.api.nvidia.com/v1/chat/completions'),
    'https://integrate.api.nvidia.com/v1'
  );
  assert.equal(
    normalizeOpenAiBaseUrl('http://localhost:11434/v1/'),
    'http://localhost:11434/v1'
  );
  assert.throws(() => normalizeOpenAiBaseUrl('localhost:11434/v1'));
});

test('convertGeminiSchemaToJsonSchema converts uppercase Gemini types recursively', () => {
  const converted = convertGeminiSchemaToJsonSchema({
    type: Type.OBJECT,
    properties: {
      items: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      score: { type: Type.NUMBER },
    },
    required: ['items'],
  });
  assert.equal(converted.type, 'object');
  assert.equal(converted.properties.items.type, 'array');
  assert.equal(converted.properties.items.items.type, 'string');
  assert.equal(converted.properties.score.type, 'number');
});

test('extractJsonFromModelText handles <think> tags and markdown code fences', () => {
  const sample = `<think>Berpikir sejenak...</think>\n\`\`\`json\n{"ok": true, "items": ["satu"]}\n\`\`\``;
  const parsed = extractJsonFromModelText(sample);
  assert.deepEqual(parsed, { ok: true, items: ['satu'] });
});

test('resolveEffectiveSettings resolves per-task external and Gemini model overrides', () => {
  const settings = {
    ...DEFAULT_SETTINGS,
    activeTextProviderId: 'gemini',
    textModel: 'gemini-2.5-flash' as const,
    externalProviders: [
      {
        id: 'ext-openai',
        name: 'OpenAI',
        preset: 'openai' as const,
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'sk-test',
        modelId: 'gpt-4o',
        enabled: true,
        createdAt: '2026-01-01',
      },
      {
        id: 'ext-disabled',
        name: 'Disabled',
        preset: 'ollama' as const,
        baseUrl: 'http://localhost:11434/v1',
        apiKey: '',
        modelId: 'llama3.1',
        enabled: false,
        createdAt: '2026-01-01',
      },
    ],
    taskProviderOverrides: {
      script: 'ext-openai',
      storyboard: 'gemini:gemini-2.5-pro',
      metadata: 'ext-disabled',
    },
  };

  const scriptResolved = resolveEffectiveSettings(settings, 'script');
  assert.equal(resolveActiveExternalProvider(scriptResolved)?.modelId, 'gpt-4o');

  const storyboardResolved = resolveEffectiveSettings(settings, 'storyboard');
  assert.equal(resolveActiveExternalProvider(storyboardResolved), undefined);
  assert.equal(storyboardResolved.textModel, 'gemini-2.5-pro');

  // Disabled provider cleanly falls back to global default
  const metadataResolved = resolveEffectiveSettings(settings, 'metadata');
  assert.equal(resolveActiveExternalProvider(metadataResolved), undefined);
  assert.equal(metadataResolved.textModel, 'gemini-2.5-flash');

  // Helper updates & clears override cleanly
  const updated = withTaskProviderOverride(settings, 'script', 'default');
  assert.equal(updated.taskProviderOverrides?.script, undefined);
});

test('resolveVideoProviderSelection isolates video default from text provider and resolves external overrides', () => {
  const settings = {
    ...DEFAULT_SETTINGS,
    activeTextProviderId: 'ext-text-only',
    videoModel: 'gemini-omni-1.2-flash' as const,
    externalProviders: [
      {
        id: 'ext-text-only',
        name: 'Ollama Teks',
        preset: 'ollama' as const,
        baseUrl: 'http://localhost:11434/v1',
        apiKey: '',
        modelId: 'llama3.1',
        enabled: true,
        createdAt: '2026-01-01',
      },
      {
        id: 'ext-video-api',
        name: 'External Video API',
        preset: 'custom' as const,
        baseUrl: 'https://video-api.example.com/v1',
        apiKey: 'vid-key',
        modelId: 'sora-2',
        enabled: true,
        createdAt: '2026-01-01',
      },
      {
        id: 'ext-video-disabled',
        name: 'Disabled Video',
        preset: 'custom' as const,
        baseUrl: 'https://disabled.example.com/v1',
        apiKey: 'x',
        modelId: 'kling-v2',
        enabled: false,
        createdAt: '2026-01-01',
      },
    ],
    taskProviderOverrides: {},
  };

  // Unset video override keeps built-in Gemini Video rather than active text provider
  const defaultVideo = resolveVideoProviderSelection(settings);
  assert.equal(defaultVideo.providerType, 'gemini');
  assert.equal(defaultVideo.videoModel, 'gemini-omni-1.2-flash');
  assert.equal(defaultVideo.externalProvider, undefined);

  // Explicit external video provider resolves cleanly
  const withExt = withTaskProviderOverride(settings, 'video', 'ext-video-api');
  const extVideo = resolveVideoProviderSelection(withExt);
  assert.equal(extVideo.providerType, 'external');
  assert.equal(extVideo.externalProvider?.modelId, 'sora-2');
  assert.equal(extVideo.externalProvider?.baseUrl, 'https://video-api.example.com/v1');

  // Disabled provider falls back safely to Gemini Video
  const withDisabled = withTaskProviderOverride(settings, 'video', 'ext-video-disabled');
  const fallbackVideo = resolveVideoProviderSelection(withDisabled);
  assert.equal(fallbackVideo.providerType, 'gemini');
  assert.equal(fallbackVideo.videoModel, 'gemini-omni-1.2-flash');
});

test('buildEffectiveChannelForItem applies per-video format/duration overrides cleanly', () => {
  const baseChannel = {
    id: 'ch-1',
    name: 'Jejak Udara',
    niche: 'Sejarah & Media',
    subNiche: 'Radio & Telekomunikasi',
    audience: 'Pendengar & diaspora Indonesia',
    language: 'Indonesia',
    styles: ['Edukasi', 'Dokumenter'],
    format: 'long' as const,
    durationSec: 480,
    tone: 'Informatif hangat',
    styleBible: 'Gaya dokumenter editorial',
    voicePreset: {
      voiceName: 'Kore' as const,
      speakingStyle: 'Jelas dan hangat',
      speed: 'normal' as const,
    },
    createdAt: '2026-01-01',
  };

  assert.equal(buildEffectiveChannelForItem(baseChannel).format, 'long');
  assert.equal(buildEffectiveChannelForItem(baseChannel).durationSec, 480);

  const shortsOverride = buildEffectiveChannelForItem(baseChannel, {
    formatOverride: 'shorts',
    durationSecOverride: 55,
  });
  assert.equal(shortsOverride.format, 'shorts');
  assert.equal(shortsOverride.durationSec, 55);

  const schemaJson = convertGeminiSchemaToJsonSchema(CUSTOM_VIDEO_BRIEF_SCHEMA);
  assert.ok(schemaJson.required.includes('researchSummary'));
  assert.equal(schemaJson.properties.workingTitle.type, 'string');
});

test('parseDataUrl handles standard and MediaRecorder codec-parameterized data URLs', () => {
  const std = parseDataUrl('data:image/png;base64,iVBORw0KGgo=');
  assert.deepEqual(std, { mimeType: 'image/png', data: 'iVBORw0KGgo=' });

  const mediaRec = parseDataUrl('data:audio/webm;codecs=opus;base64, GkXfo59ChoEBQveB');
  assert.deepEqual(mediaRec, { mimeType: 'audio/webm', data: 'GkXfo59ChoEBQveB' });

  assert.equal(parseDataUrl('invalid-data-url'), null);
  assert.equal(normalizeAudioMimeType('audio/x-wav;codecs=1'), 'audio/wav');
  assert.equal(normalizeAudioMimeType('audio/x-m4a'), 'audio/mp4');
});

test('resolveBuiltinAgentSelection and getGlobalProviderLabel handle built-in agent defaults and model overrides', () => {
  assert.equal(DEFAULT_SETTINGS.activeTextProviderId, 'builtin_agent');

  const defaultSel = resolveBuiltinAgentSelection(DEFAULT_SETTINGS);
  assert.equal(defaultSel.useBuiltinAgent, true);
  assert.equal(defaultSel.builtinModelId, undefined);
  assert.equal(getGlobalProviderLabel(DEFAULT_SETTINGS), 'AI Agent Bawaan');

  const modelOverride = withTaskProviderOverride(
    { ...DEFAULT_SETTINGS, activeTextProviderId: 'gemini' },
    'script',
    'builtin_agent:llama-3.3-70b'
  );
  const resolved = resolveBuiltinAgentSelection(modelOverride, 'script');
  assert.equal(resolved.useBuiltinAgent, true);
  assert.equal(resolved.builtinModelId, 'llama-3.3-70b');

  const geminiDirect = resolveBuiltinAgentSelection({
    ...DEFAULT_SETTINGS,
    activeTextProviderId: 'gemini',
  });
  assert.equal(geminiDirect.useBuiltinAgent, false);
});

test('maskErrorSecrets redacts bearer tokens and API key prefixes', () => {
  const sample =
    'Request failed with Authorization: Bearer abcdef1234567890 and key freellmapi-abcdef1234567890 or sk-proj-9988776655';
  const masked = maskErrorSecrets(sample);
  assert.doesNotMatch(masked, /abcdef1234567890/);
  assert.doesNotMatch(masked, /freellmapi-abcdef/);
  assert.doesNotMatch(masked, /sk-proj-9988776655/);
  assert.match(masked, /Bearer \[TERSEMBUNYI\]/);
  assert.match(masked, /\[KUNCI-TERSEMBUNYI\]/);
});

test('Firestore sanitizers normalize IDs, dates, oversized inline media, and demo workspace packages', () => {
  assert.equal(sanitizeFirestoreId('pkg/123 invalid:id'), 'pkg_123_invalid_id');
  assert.match(sanitizeFirestoreId('   ', 'cal'), /^cal_\d+$/);

  assert.equal(normalizeCalendarDateString('2026-11-30'), '2026-11-30');
  assert.match(normalizeCalendarDateString('bad'), /^\d{4}-\d{2}-\d{2}$/);

  const hugeDataUrl = `data:image/png;base64,${'A'.repeat(900_000)}`;
  const assetResult = sanitizeAssetForFirestore({
    id: 'ast-1',
    assetType: 'image',
    modelUsed: 'gemini',
    title: '  ',
    prompt: 'Prompt test',
    mimeType: 'image/png',
    dataUrl: hugeDataUrl,
    createdAt: '2026-01-01',
  });
  assert.equal(assetResult.truncatedMedia, true);
  assert.equal(assetResult.model.dataUrl, '');
  assert.equal(assetResult.model.title, 'Aset AI Studio');

  const demo = createDemoWorkspace();
  for (const pkg of demo.packages) {
    const cleanPkg = sanitizePackageForFirestore(pkg);
    assert.equal(cleanPkg.id, pkg.id);
    assert.equal(JSON.stringify(cleanPkg).includes('undefined'), false);
  }
});

test('modelDiscovery parses diverse payloads, filters multi-token queries, and batch-creates non-duplicate providers', () => {
  const openAiParsed = parseModelsPayload({
    data: [{ id: 'gpt-4o' }, { id: 'gpt-4o-mini' }, { id: 'gpt-4o' }],
  });
  assert.deepEqual(openAiParsed, ['gpt-4o', 'gpt-4o-mini']);

  const ollamaParsed = parseModelsPayload({
    models: [{ name: 'qwen2.5:14b' }, { name: 'llama3.1:8b' }],
  });
  assert.deepEqual(ollamaParsed, ['llama3.1:8b', 'qwen2.5:14b']);

  const arrayParsed = parseModelsPayload(['deepseek-v3', { model: 'claude-sonnet-4' }]);
  assert.deepEqual(arrayParsed, ['claude-sonnet-4', 'deepseek-v3']);

  const filtered = filterModelsByQuery(
    ['meta/llama-3.1-70b-instruct', 'meta/llama-3.1-8b-instruct', 'gpt-4o'],
    'llama 70b'
  );
  assert.deepEqual(filtered, ['meta/llama-3.1-70b-instruct']);

  const batch = buildBatchExternalProviders({
    existingProviders: [
      {
        id: 'ext-1',
        name: 'NVIDIA NIM',
        preset: 'nvidia_nim',
        baseUrl: 'https://integrate.api.nvidia.com/v1/',
        apiKey: 'nv-key',
        modelId: 'meta/llama-3.1-70b-instruct',
        enabled: true,
        createdAt: '2026-01-01',
      },
    ],
    baseName: 'NVIDIA NIM',
    preset: 'nvidia_nim',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiKey: 'nv-key',
    selectedModels: ['meta/llama-3.1-70b-instruct', 'qwen/qwen2.5-72b-instruct', 'deepseek-ai/deepseek-r1'],
  });

  assert.equal(batch.addedCount, 2);
  assert.equal(batch.skippedCount, 1);
  assert.equal(batch.nextProviders.length, 3);
  assert.equal(batch.nextProviders[1].name, 'NVIDIA NIM (qwen2.5-72b-instruct)');
  assert.equal(batch.nextProviders[2].modelId, 'deepseek-ai/deepseek-r1');
});

test('resolveVoiceAgentProviderSelection resolves Gemini Live, Built-in Agent models, and External providers from SettingsView', () => {
  const settings = {
    ...DEFAULT_SETTINGS,
    builtinAgentModel: 'qwen-2.5-72b',
    externalProviders: [
      {
        id: 'ext-openai-voice',
        name: 'OpenAI',
        preset: 'openai' as const,
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'sk-test',
        modelId: 'gpt-4o-mini',
        enabled: true,
        createdAt: '2026-01-01',
      },
      {
        id: 'ext-off',
        name: 'Disabled',
        preset: 'custom' as const,
        baseUrl: 'https://disabled.example.com/v1',
        apiKey: 'x',
        modelId: 'm1',
        enabled: false,
        createdAt: '2026-01-01',
      },
    ],
  };

  const defaultLive = resolveVoiceAgentProviderSelection(settings);
  assert.equal(defaultLive.mode, 'gemini_live');
  assert.equal(defaultLive.geminiLiveModel, 'gemini-3.8-live');

  const builtinSpecific = resolveVoiceAgentProviderSelection(settings, 'builtin_agent:llama-3.3-70b');
  assert.equal(builtinSpecific.mode, 'builtin_agent');
  assert.equal(builtinSpecific.builtinModelId, 'llama-3.3-70b');

  const extChoice = resolveVoiceAgentProviderSelection(settings, 'ext-openai-voice');
  assert.equal(extChoice.mode, 'external');
  assert.equal(extChoice.externalProvider?.modelId, 'gpt-4o-mini');

  const disabledFallback = resolveVoiceAgentProviderSelection(settings, 'ext-off');
  assert.equal(disabledFallback.mode, 'gemini_live');
});

test('settingsDraft tracks unsaved user preferences without false positives from server model cache', () => {
  const saved = {
    ...DEFAULT_SETTINGS,
    builtinAvailableModels: ['model-a'],
  };
  const passiveRefreshDraft = {
    ...saved,
    builtinAvailableModels: ['model-a', 'model-b'],
  };
  assert.equal(hasUnsavedSettingsChanges(saved, passiveRefreshDraft), false);

  const userEditedDraft = {
    ...saved,
    temperature: 1.1,
    builtinAgentModel: 'model-b',
  };
  assert.equal(hasUnsavedSettingsChanges(saved, userEditedDraft), true);

  // External theme & model list update while user has unsaved edits preserves user's edits
  const nextSavedFromOutside = {
    ...saved,
    theme: 'dark' as const,
    builtinAvailableModels: ['model-a', 'model-b', 'model-c'],
  };
  const merged = mergeExternalSettingsSync(nextSavedFromOutside, saved, userEditedDraft);
  assert.equal(merged.temperature, 1.1);
  assert.equal(merged.builtinAgentModel, 'model-b');
  assert.equal(merged.theme, 'dark');
  assert.deepEqual(merged.builtinAvailableModels, ['model-a', 'model-b', 'model-c']);

  // Clean draft adopts full external update (e.g. cloud project restore)
  const cleanMerged = mergeExternalSettingsSync(
    { ...saved, textModel: 'gemini-2.5-pro' },
    saved,
    saved
  );
  assert.equal(cleanMerged.textModel, 'gemini-2.5-pro');
});

test('videoAssemblyPlan builds timeline, aligns audio durations, wraps subtitles, and falls back to script segments', () => {
  assert.equal(sanitizeMp4Filename('Radio Indonesia di Belanda! #1'), 'radio-indonesia-di-belanda-1.mp4');
  assert.equal(detectAudioFileExtension('data:audio/wav;base64,AAA'), 'wav');
  assert.equal(detectAudioFileExtension('data:audio/mpeg;base64,AAA'), 'mp3');
  assert.equal(detectAudioFileExtension('https://cdn.example.com/track.m4a?v=1'), 'm4a');

  const lines = wrapCanvasLines('Ini adalah narasi panjang untuk menguji pembungkusan teks subtitle agar rapi di layar video.', 32, 3);
  assert.ok(lines.length >= 2 && lines.length <= 3);
  assert.ok(lines.every((l) => l.length <= 32));

  const demo = createDemoWorkspace();
  const basePkg = {
    ...demo.packages[0],
    audio: {
      fullAudioUrl: 'data:audio/wav;base64,AAAA',
      bgmAudioUrl: 'data:audio/mpeg;base64,BBBB',
    },
  };

  const summary = summarizeAssemblyAssets(basePkg);
  assert.equal(summary.hasFullAudio, true);
  assert.equal(summary.hasBgm, true);
  assert.equal(summary.synthesizedFromScript, false);

  const plan = buildVideoAssemblyPlan(
    basePkg,
    demo.channels[0],
    {
      aspect: 'auto',
      quality: '720p',
      audioSource: 'auto',
      fitToAudioDuration: true,
      burnSubtitles: true,
      includeBgm: true,
      bgmVolume: 0.2,
    },
    { fullAudioDurationSec: 30 }
  );

  assert.equal(plan.resolvedAudioMode, 'full');
  assert.equal(plan.includeBgm, true);
  assert.ok(Math.abs(plan.totalDurationSec - 30) < 0.2);

  // Script-only fallback when scenes are empty
  const scriptOnlyPkg = {
    ...basePkg,
    scenes: [],
    audio: undefined,
  };
  const fallbackSummary = summarizeAssemblyAssets(scriptOnlyPkg);
  assert.equal(fallbackSummary.synthesizedFromScript, true);
  assert.ok(fallbackSummary.totalSegments >= 1);

  const shortsPlan = buildVideoAssemblyPlan(scriptOnlyPkg, demo.channels[0], {
    aspect: '9:16',
    quality: '480p',
    audioSource: 'auto',
    fitToAudioDuration: false,
    burnSubtitles: true,
    includeBgm: true,
    bgmVolume: 0.2,
  });
  assert.equal(shortsPlan.width, 480);
  assert.equal(shortsPlan.height, 854);
  assert.equal(shortsPlan.resolvedAudioMode, 'none');
});

test('AsyncPacedQueue executes requests sequentially with pacing gap and propagates errors cleanly', async () => {
  const queue = new AsyncPacedQueue({ maxConcurrency: 1, minIntervalMs: 35 });
  const events: string[] = [];
  let inFlight = 0;
  let maxObservedConcurrency = 0;

  const p1 = queue.enqueue(async () => {
    inFlight += 1;
    maxObservedConcurrency = Math.max(maxObservedConcurrency, inFlight);
    events.push('start-1');
    await sleepMs(15);
    events.push('end-1');
    inFlight -= 1;
    return 'one';
  });

  const p2 = queue.enqueue(async () => {
    inFlight += 1;
    maxObservedConcurrency = Math.max(maxObservedConcurrency, inFlight);
    events.push('start-2');
    inFlight -= 1;
    throw new Error('boom-2');
  });

  const p3 = queue.enqueue(async () => {
    inFlight += 1;
    maxObservedConcurrency = Math.max(maxObservedConcurrency, inFlight);
    events.push('start-3');
    inFlight -= 1;
    return 'three';
  });

  assert.equal(await p1, 'one');
  await assert.rejects(p2, /boom-2/);
  assert.equal(await p3, 'three');
  assert.equal(maxObservedConcurrency, 1);
  assert.deepEqual(events, ['start-1', 'end-1', 'start-2', 'start-3']);
});

test('isTransientAiError, computeRetryDelayMs, and chunkPlanDays handle retries and staged calendar batches', () => {
  assert.equal(isTransientAiError(Object.assign(new Error('rate limit'), { status: 429 })), true);
  assert.equal(isTransientAiError(Object.assign(new Error('gateway timeout'), { status: 504 })), true);
  assert.equal(isTransientAiError(Object.assign(new Error('Timeout'), { name: 'TimeoutError' })), true);
  assert.equal(isTransientAiError(new Error('Model AI eksternal mengembalikan respons teks kosong.')), true);
  assert.equal(isTransientAiError(new Error('Respons model eksternal tidak berformat JSON yang valid.')), true);

  assert.equal(isTransientAiError(Object.assign(new Error('Forbidden'), { status: 403 })), false);
  assert.equal(isTransientAiError(new Error('GEMINI_API_KEY belum dikonfigurasi.')), false);

  assert.equal(computeRetryDelayMs(0, 1500), 1500);
  assert.equal(computeRetryDelayMs(1, 1500), 3000);
  assert.equal(computeRetryDelayMs(0, 1500, 7000), 7000);

  assert.deepEqual(chunkPlanDays(7, 10), [7]);
  assert.deepEqual(chunkPlanDays(30, 10), [10, 10, 10]);
  assert.deepEqual(chunkPlanDays(25, 10), [10, 10, 5]);
});

test('extractJsonFromModelText repairs unclosed <think>, trailing commas, control chars, trailing prose, and reasoning fallback', () => {
  const messy = `<think>Menyusun ide...
  Hasil akhir: { "items": [ { "title": "Halo\nDunia", }, ], }
  Semoga membantu!`;
  const parsed = extractJsonFromModelText(messy);
  assert.deepEqual(parsed, { items: [{ title: 'Halo\nDunia' }] });

  const fromReasoning = extractJsonFromModelText('', '{"titles": [{"title": "Dari reasoning"}]}');
  assert.deepEqual(fromReasoning, { titles: [{ title: 'Dari reasoning' }] });

  assert.throws(() => validateStructuredJsonShape({}, { required: ['titles'] }));
  assert.throws(() => validateStructuredJsonShape({ titles: [] }, { required: ['titles'] }));
  // Warnings array is allowed to be empty when safe
  assert.doesNotThrow(() =>
    validateStructuredJsonShape({ overallRisk: 'aman', warnings: [] }, { required: ['overallRisk', 'warnings'] })
  );
});

test('accountPlanTier detects Google PLUS/PRO claims, selects tiered Built-in LLM models, and aligns AI Agent settings', () => {
  assert.equal(normalizeGoogleAccountPlan('Google AI Pro'), 'pro');
  assert.equal(normalizeGoogleAccountPlan('google_ai_plus'), 'plus');
  assert.equal(normalizeGoogleAccountPlan('free'), 'standard');
  assert.equal(normalizeGoogleAccountPlan('unknown-tier'), null);

  assert.deepEqual(resolvePlanFromAuthClaims({ subscriptionTier: 'Google AI Pro' }), {
    plan: 'pro',
    detectedFromClaims: true,
  });
  assert.deepEqual(resolvePlanFromAuthClaims({ plan: 'plus' }), {
    plan: 'plus',
    detectedFromClaims: true,
  });
  assert.deepEqual(resolvePlanFromAuthClaims({ isPro: true }), {
    plan: 'pro',
    detectedFromClaims: true,
  });
  assert.deepEqual(resolvePlanFromAuthClaims({ roles: ['creator', 'plus'] }), {
    plan: 'plus',
    detectedFromClaims: true,
  });
  assert.deepEqual(resolvePlanFromAuthClaims({ email_verified: true }), {
    plan: null,
    detectedFromClaims: false,
  });

  const mixedModels = ['gpt-4o-mini', 'llama-3.3-70b', 'deepseek-r1', 'qwen2.5-7b-flash'];
  assert.equal(pickBuiltinModelForPlan(mixedModels, 'pro'), 'deepseek-r1');
  assert.equal(pickBuiltinModelForPlan(mixedModels, 'plus'), 'llama-3.3-70b');
  assert.equal(pickBuiltinModelForPlan(mixedModels, 'standard'), 'gpt-4o-mini');

  const plusProfile = getPlanTierProfile('plus');
  assert.equal(plusProfile.recommendedTextModel, 'gemini-4-neon');
  assert.equal(plusProfile.recommendedImageModel, 'gemini-nano-banana-3');

  const base = {
    ...DEFAULT_SETTINGS,
    builtinAvailableModels: mixedModels,
    followGoogleAccountPlan: true,
  };

  const proSettings = applyAccountPlanToSettings(base, 'pro', 'claims');
  assert.equal(proSettings.googleAccountPlan, 'pro');
  assert.equal(proSettings.googleAccountPlanSource, 'claims');
  assert.equal(proSettings.textModel, 'gemini-4-carbon');
  assert.equal(proSettings.imageModel, 'gemini-nano-banana-3');
  assert.equal(proSettings.musicModel, 'lyria-3-pro-preview');
  assert.equal(proSettings.builtinAgentModel, 'deepseek-r1');

  const plusSettings = applyAccountPlanToSettings(base, 'plus', 'manual');
  assert.equal(plusSettings.textModel, 'gemini-4-neon');
  assert.equal(plusSettings.imageModel, 'gemini-nano-banana-3');
  assert.equal(plusSettings.builtinAgentModel, 'llama-3.3-70b');

  // When followGoogleAccountPlan is false, metadata updates without overriding user's custom model picks
  const manualPinned = applyAccountPlanToSettings(
    {
      ...base,
      followGoogleAccountPlan: false,
      textModel: 'gemini-4-hydrogen',
      imageModel: 'gemini-3.1-flash-lite-image',
    },
    'pro',
    'manual'
  );
  assert.equal(manualPinned.googleAccountPlan, 'pro');
  assert.equal(manualPinned.textModel, 'gemini-4-hydrogen');
  assert.equal(manualPinned.imageModel, 'gemini-3.1-flash-lite-image');

  const g4Override = resolveEffectiveSettings(
    {
      ...DEFAULT_SETTINGS,
      taskProviderOverrides: {
        script: 'gemini:gemini-4-carbon',
        calendar: 'gemini:gemini-4-neon',
      },
    },
    'script'
  );
  assert.equal(g4Override.textModel, 'gemini-4-carbon');
  assert.equal(resolveEffectiveSettings({ ...DEFAULT_SETTINGS, taskProviderOverrides: { calendar: 'gemini:gemini-4-neon' } }, 'calendar').textModel, 'gemini-4-neon');
});

test('ttsNarrationUtils maps languages, cleans cues, fills narration from script, and aligns scenes', () => {
  assert.equal(mapChannelLanguageToTtsLang('Bahasa Indonesia', 'auto'), 'id');
  assert.equal(mapChannelLanguageToTtsLang('English US', 'auto'), 'en');
  assert.equal(mapChannelLanguageToTtsLang('Bahasa Indonesia', 'ja'), 'ja');

  assert.equal(
    cleanNarrationForSpeech('[SFX: whoosh] Halo semua!   [Musik pelan]\n\nSelamat datang.'),
    'Halo semua!\n\nSelamat datang.'
  );

  const segments = [
    { id: 'seg-1', type: 'hook' as const, title: 'Hook', narration: '[SFX: bell] Tahukah kamu fakta ini? Ini sangat penting!' },
    { id: 'seg-2', type: 'isi' as const, title: 'Isi', narration: 'Langkah pertama mulai sekarang. Langkah kedua uji hasilnya.' },
  ];

  const fullText = buildNarrationFromScript(segments);
  assert.ok(fullText.includes('Tahukah kamu fakta ini?'));
  assert.ok(!fullText.includes('[SFX: bell]'));
  assert.ok(fullText.includes('Langkah kedua uji hasilnya.'));

  const singleSeg = buildNarrationFromScript(segments, { segmentIndex: 1 });
  assert.equal(singleSeg, 'Langkah pertama mulai sekarang. Langkah kedua uji hasilnya.');

  const demo = createDemoWorkspace();
  const aligned = alignScriptSegmentsToScenes(segments, demo.packages[0].scenes);
  assert.equal(aligned.length, demo.packages[0].scenes.length);
  assert.ok(aligned.every((s) => s.narration.trim().length > 0));
  assert.ok(buildNarrationFromScenes(aligned).includes('Tahukah kamu'));

  const pyCfg = resolveTtsEngineConfig(
    { ...DEFAULT_SETTINGS, ttsEngine: 'python', pythonTtsLang: 'auto' },
    'Bahasa Indonesia'
  );
  assert.equal(pyCfg.engine, 'python');
  assert.equal(pyCfg.lang, 'id');
  assert.equal(pyCfg.modelLabel, 'python-tts (id)');

  const extCfg = resolveTtsEngineConfig(
    {
      ...DEFAULT_SETTINGS,
      ttsEngine: 'external',
      externalTtsBaseUrl: 'http://127.0.0.1:8880/v1',
      externalTtsModel: 'kokoro',
      externalTtsVoice: 'af_bella',
    },
    'English'
  );
  assert.equal(extCfg.engine, 'external');
  assert.equal(extCfg.externalModel, 'kokoro');
  assert.equal(extCfg.externalVoice, 'af_bella');

  assert.equal(
    hasUnsavedSettingsChanges(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, ttsEngine: 'python' }),
    true
  );
});

test('aiFallbackPlanner adapts models per task while respecting manual overrides', () => {
  const builtinModels = ['qwen2.5-7b-flash', 'llama-3.3-70b', 'deepseek-r1'];
  const proBuiltinSettings = {
    ...DEFAULT_SETTINGS,
    googleAccountPlan: 'pro' as const,
    activeTextProviderId: 'builtin_agent',
    builtinAvailableModels: builtinModels,
    autoSmartTaskRouting: true,
    enableAutoFallback: true,
  };

  const metadataRec = getSmartTaskRecommendation('metadata', proBuiltinSettings);
  assert.equal(metadataRec.geminiModel, 'gemini-4-hydrogen');
  assert.equal(metadataRec.builtinModel, 'qwen2.5-7b-flash');

  const scriptRec = getSmartTaskRecommendation('script', proBuiltinSettings);
  assert.equal(scriptRec.geminiModel, 'gemini-4-carbon');
  assert.equal(scriptRec.builtinModel, 'llama-3.3-70b');

  const qualityRec = getSmartTaskRecommendation('quality', proBuiltinSettings);
  assert.equal(qualityRec.geminiModel, 'gemini-4-carbon');
  assert.equal(qualityRec.builtinModel, 'deepseek-r1');

  // Smart plan adapts default tasks and populates text fallback chain
  const smartScriptPlan = resolveSmartTaskExecutionPlan(proBuiltinSettings, 'script');
  assert.equal(smartScriptPlan.smartAdapted, true);
  assert.equal(smartScriptPlan.useBuiltinAgent, true);
  assert.equal(smartScriptPlan.builtinModelId, 'llama-3.3-70b');
  assert.ok(smartScriptPlan.fallbackCandidates.length >= 4);
  assert.equal(smartScriptPlan.fallbackCandidates[0].providerType, 'builtin');
  assert.equal(smartScriptPlan.fallbackCandidates[0].modelId, 'llama-3.3-70b');

  // Explicit task override disables smart override and honors user choice
  const overriddenSettings = withTaskProviderOverride(
    proBuiltinSettings,
    'script',
    'gemini:gemini-3.5-flash-lite'
  );
  const overriddenPlan = resolveSmartTaskExecutionPlan(overriddenSettings, 'script');
  assert.equal(overriddenPlan.smartAdapted, false);
  assert.equal(overriddenPlan.useBuiltinAgent, false);
  assert.equal(overriddenPlan.geminiModel, 'gemini-3.5-flash-lite');

  // Disabling autoSmartTaskRouting preserves base global model
  const manualGlobal = resolveSmartTaskExecutionPlan(
    {
      ...DEFAULT_SETTINGS,
      activeTextProviderId: 'gemini',
      textModel: 'gemini-2.5-pro',
      autoSmartTaskRouting: false,
    },
    'metadata'
  );
  assert.equal(manualGlobal.smartAdapted, false);
  assert.equal(manualGlobal.geminiModel, 'gemini-2.5-pro');
});

test('aiFallbackPlanner builds deduplicated text, TTS->Python, image, and music fallback chains', () => {
  const ext1 = {
    id: 'ext-1',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: 'sk-1',
    modelId: 'gpt-4o-mini',
  };
  const textChain = buildTextFallbackCandidates({
    primaryProviderType: 'external',
    primaryGeminiModel: 'gemini-4-neon',
    primaryExternalProvider: ext1,
    builtinAvailableModels: ['qwen2.5-7b-flash', 'llama-3.3-70b'],
    enabledExternalProviders: [ext1],
  });
  assert.equal(textChain[0].providerType, 'external');
  assert.equal(textChain[0].modelId, 'gpt-4o-mini');
  assert.ok(textChain.some((c) => c.providerType === 'builtin' && c.modelId === 'llama-3.3-70b'));
  assert.ok(textChain.some((c) => c.providerType === 'gemini' && c.modelId === 'gemini-4-hydrogen'));
  // Ensure no duplicate external entry
  assert.equal(textChain.filter((c) => c.providerType === 'external').length, 1);

  // TTS fallback chain must cascade Gemini -> External -> Python TTS
  const ttsChain = buildTtsFallbackChain({
    primaryEngine: 'gemini',
    primaryGeminiModel: 'gemini-3.8-flash-lite-tts',
    hasGeminiKey: true,
    hasExternalTts: true,
    pythonReady: true,
    enableAutoFallback: true,
  });
  assert.equal(ttsChain[0].engine, 'gemini');
  assert.equal(ttsChain[0].modelId, 'gemini-3.8-flash-lite-tts');
  assert.ok(ttsChain.some((c) => c.engine === 'gemini' && c.modelId === 'gemini-3.8-flash-tts'));
  assert.ok(ttsChain.some((c) => c.engine === 'external'));
  assert.equal(ttsChain[ttsChain.length - 1].engine, 'python');

  // When auto fallback disabled, only primary candidate is returned
  const noFallbackTts = buildTtsFallbackChain({
    primaryEngine: 'external',
    primaryGeminiModel: 'gemini-2.5-flash-preview-tts',
    hasGeminiKey: true,
    hasExternalTts: true,
    pythonReady: true,
    enableAutoFallback: false,
  });
  assert.equal(noFallbackTts.length, 1);
  assert.equal(noFallbackTts[0].engine, 'external');

  // Smart image model differentiates thumbnail vs scene & builds 4-step cascade
  assert.equal(
    pickSmartImageModel({ ...DEFAULT_SETTINGS, googleAccountPlan: 'pro' }, 'thumbnail'),
    'gemini-nano-banana-3'
  );
  assert.equal(
    pickSmartImageModel({ ...DEFAULT_SETTINGS, googleAccountPlan: 'pro' }, 'scene'),
    'gemini-3.1-flash-lite-image'
  );
  assert.deepEqual(buildImageFallbackModels('gemini-nano-banana-3'), [
    'gemini-nano-banana-3',
    'gemini-3.1-flash-lite-image',
    'gemini-nano-banana-2.1',
    'imagen-4.0-generate-001',
  ]);
  assert.deepEqual(buildMusicFallbackModels('lyria-3-pro-preview'), [
    'lyria-3-pro-preview',
    'lyria-3-clip-preview',
  ]);

  assert.equal(
    hasUnsavedSettingsChanges(DEFAULT_SETTINGS, {
      ...DEFAULT_SETTINGS,
      autoSmartTaskRouting: false,
    }),
    true
  );
  assert.equal(
    hasUnsavedSettingsChanges(DEFAULT_SETTINGS, {
      ...DEFAULT_SETTINGS,
      enableAutoFallback: false,
    }),
    true
  );
});

test('mediaUploadUtils validates files, converts SRT/VTT subtitles, syncs cues to scenes, and parses script files', () => {
  assert.equal(stripFileExtension('epic-bgm.track.mp3'), 'epic-bgm.track');

  assert.deepEqual(
    validateMediaFile({ name: 'thumb.webp', type: 'image/webp', size: 1024 }, 'image'),
    { ok: true, ext: 'webp' }
  );
  assert.deepEqual(
    validateMediaFile({ name: 'clip.webm', type: 'video/webm', size: 2048 }, 'video'),
    { ok: true, ext: 'webm' }
  );
  assert.deepEqual(
    validateMediaFile({ name: 'bgm.mp3', type: 'audio/mpeg', size: 4096 }, 'audio'),
    { ok: true, ext: 'mp3' }
  );
  assert.deepEqual(
    validateMediaFile({ name: 'caption.vtt', type: 'text/vtt', size: 512 }, 'subtitle'),
    { ok: true, ext: 'vtt' }
  );

  const badVideo = validateMediaFile({ name: 'doc.pdf', type: 'application/pdf', size: 100 }, 'video');
  assert.equal(badVideo.ok, false);
  const emptyAudio = validateMediaFile({ name: 'empty.mp3', type: 'audio/mpeg', size: 0 }, 'audio');
  assert.equal(emptyAudio.ok, false);
  const hugeImg = validateMediaFile({ name: 'huge.png', type: 'image/png', size: 25 * 1024 * 1024 }, 'image');
  assert.equal(hugeImg.ok, false);

  assert.equal(parseSubtitleTimestampToSec('01:02:03,500'), 3723.5);
  assert.equal(parseSubtitleTimestampToSec('01:15.250'), 75.25);

  const rawVtt = `\uFEFFWEBVTT\n\nNOTE Generated by Whisper\n\n00:00.000 --> 00:04.500 align:start\n<i>Halo</i> kreator!\nSelamat datang.\n\n00:04.500 --> 00:10.000\nIni adegan kedua.`;
  const converted = convertUploadedSubtitleContent(rawVtt);
  assert.equal(converted.detectedFormat, 'vtt');
  assert.equal(converted.cues.length, 2);
  assert.equal(converted.cues[0].text, 'Halo kreator! Selamat datang.');
  assert.match(converted.srt, /1\n00:00:00,000 --> 00:00:04,500\nHalo kreator! Selamat datang\./);
  assert.match(converted.vtt, /^WEBVTT/);

  const plainConverted = convertUploadedSubtitleContent('Baris satu narasi.\nBaris dua penjelasan.');
  assert.equal(plainConverted.detectedFormat, 'txt');
  assert.equal(plainConverted.cues.length, 2);

  const demo = createDemoWorkspace();
  const syncedScenes = applySubtitleCuesToScenes(converted.cues, demo.packages[0].scenes);
  assert.equal(syncedScenes[0].narration, 'Halo kreator! Selamat datang.');
  assert.equal(syncedScenes[0].durationSec, 5);
  assert.equal(syncedScenes[1].narration, 'Ini adegan kedua.');
  assert.equal(syncedScenes[1].durationSec, 6);

  const createdFromScratch = applySubtitleCuesToScenes(converted.cues, [], '9:16');
  assert.equal(createdFromScratch.length, 2);
  assert.equal(createdFromScratch[0].aspectRatio, '9:16');

  const mdScript = `# Hook Pembuka\nPernahkah kamu bertanya?\n\n# Isi Utama\nFakta menarik ini jarang diketahui.\n\n# Penutup\nJangan lupa subscribe.`;
  const parsedMd = parseExternalScriptText(mdScript);
  assert.equal(parsedMd.segments.length, 3);
  assert.equal(parsedMd.segments[0].type, 'hook');
  assert.equal(parsedMd.segments[0].title, 'Hook Pembuka');
  assert.equal(parsedMd.segments[2].type, 'cta');

  const parsedFromSrt = parseExternalScriptText(converted.srt);
  assert.ok(parsedFromSrt.plainNarration.includes('Halo kreator!'));
  assert.ok(parsedFromSrt.segments.length >= 1);

  assert.equal(detectVideoFileExtension('data:video/webm;base64,AAA'), 'webm');
  assert.equal(detectVideoFileExtension('https://cdn.example.com/clip.mov?t=1'), 'mov');
});

test('sanitizePackageBlobUrls and sanitizePackageForFirestore strip ephemeral blob: URLs safely', () => {
  const demo = createDemoWorkspace();
  const pkg = {
    ...demo.packages[0],
    thumbnails: demo.packages[0].thumbnails.map((t, idx) =>
      idx === 0 ? { ...t, imageUrl: 'blob:http://localhost:3000/thumb-1' } : t
    ),
    scenes: demo.packages[0].scenes.map((s, idx) =>
      idx === 0
        ? {
            ...s,
            imageUrl: 'data:image/png;base64,TINY',
            videoUrl: 'blob:http://localhost:3000/vid-1',
            audioUrl: 'blob:http://localhost:3000/aud-1',
          }
        : s
    ),
    audio: {
      fullAudioUrl: 'blob:http://localhost:3000/full-vo',
      bgmAudioUrl: 'blob:http://localhost:3000/bgm-track',
      bgmTitle: 'BGM Test',
      voiceName: 'Kore',
      speed: 'normal' as const,
      generatedAt: '2026-01-01',
    },
  };

  const localSafe = sanitizePackageBlobUrls(pkg);
  assert.equal(localSafe.thumbnails[0].imageUrl, undefined);
  assert.equal(localSafe.scenes[0].imageUrl, 'data:image/png;base64,TINY');
  assert.equal(localSafe.scenes[0].videoUrl, undefined);
  assert.equal(localSafe.scenes[0].audioUrl, undefined);
  assert.equal(localSafe.audio?.fullAudioUrl, undefined);
  assert.equal(localSafe.audio?.bgmAudioUrl, undefined);
  assert.equal(localSafe.audio?.bgmTitle, 'BGM Test');

  const firestoreSafe = sanitizePackageForFirestore(pkg);
  assert.equal(firestoreSafe.thumbnails[0].imageUrl, undefined);
  assert.equal(firestoreSafe.scenes[0].videoUrl, undefined);
  assert.equal(firestoreSafe.audio?.fullAudioUrl, undefined);
});

test('previewTimelineUtils resolves audio modes and builds synced scene + script timelines', () => {
  assert.equal(resolvePreviewAudioMode('none', 3, 3, true), 'none');
  assert.equal(resolvePreviewAudioMode('auto', 2, 3, true), 'full');
  assert.equal(resolvePreviewAudioMode('auto', 3, 3, true), 'per_scene');
  assert.equal(resolvePreviewAudioMode('auto', 1, 3, false), 'per_scene');
  assert.equal(resolvePreviewAudioMode('per_scene', 0, 3, true), 'full');
  assert.equal(resolvePreviewAudioMode('full', 2, 3, false), 'per_scene');
  assert.equal(resolvePreviewAudioMode('auto', 0, 3, false), 'none');

  const demo = createDemoWorkspace();
  const baseScenes = demo.packages[0].scenes.slice(0, 2).map((s, idx) => ({
    ...s,
    durationSec: idx === 0 ? 10 : 12,
    narration: idx === 1 ? '   ' : s.narration,
    audioUrl: idx === 0 ? 'data:audio/wav;base64,AAA' : undefined,
  }));
  const scriptSegs = demo.packages[0].script.segments.slice(0, 2);

  const timeline = buildPreviewTimeline(baseScenes, {
    scriptSegments: scriptSegs,
    sceneAudioDurationsSec: [8.4, undefined],
  });

  assert.equal(timeline.synthesizedFromScript, false);
  assert.equal(timeline.perSceneAudioCount, 1);
  assert.equal(timeline.totalDuration, 22);
  assert.equal(timeline.entries[0].startSec, 0);
  assert.equal(timeline.entries[0].endSec, 10);
  assert.equal(timeline.entries[0].audioDurationSec, 8.4);
  assert.equal(timeline.entries[1].startSec, 10);
  assert.equal(timeline.entries[1].endSec, 22);
  assert.equal(timeline.entries[1].narration, scriptSegs[1].narration.trim());

  const synthesized = buildPreviewTimeline([], { scriptSegments: scriptSegs });
  assert.equal(synthesized.synthesizedFromScript, true);
  assert.equal(synthesized.entries.length, 2);
  assert.ok(synthesized.totalDuration >= 6);

  assert.equal(findTimelineEntryAtTime(timeline.entries, 0)?.sceneIndex, 0);
  assert.equal(findTimelineEntryAtTime(timeline.entries, 10)?.sceneIndex, 1);
  assert.equal(findTimelineEntryAtTime(timeline.entries, 999)?.sceneIndex, 1);

  assert.equal(mapTimelinePositionToFullAudioSec(11, 22, 44), 22);
  assert.equal(mapTimelinePositionToFullAudioSec(10, 22, 22.1), 10);

  const syncedPerScene = syncScenesDurationToMeasuredAudio(baseScenes, {
    sceneAudioDurationsSec: [8.2, undefined],
  });
  assert.equal(syncedPerScene[0].durationSec, 9);
  assert.equal(syncedPerScene[1].durationSec, 12);

  const syncedFull = syncScenesDurationToMeasuredAudio(baseScenes, {
    fullAudioDurationSec: 44,
  });
  assert.equal(syncedFull[0].durationSec + syncedFull[1].durationSec, 44);

  assert.equal(formatTimelineClock(65.49), '01:05.4');
});

test('Kokoro JS & Edge Neural TTS helpers, WAV encoder, and multi-tier fallback rules work reliably', () => {
  assert.equal(mapVoiceToKokoroId('Kore', 'auto'), 'af_kore');
  assert.equal(mapVoiceToKokoroId('Fenrir', undefined), 'am_fenrir');
  assert.equal(mapVoiceToKokoroId('Kore', 'af_bella'), 'af_bella');

  assert.equal(mapVoiceToEdgeVoice('id', 'Kore'), 'id-ID-GadisNeural');
  assert.equal(mapVoiceToEdgeVoice('id', 'Fenrir'), 'id-ID-ArdiNeural');
  assert.equal(mapVoiceToEdgeVoice('en', 'Puck'), 'en-US-GuyNeural');
  assert.equal(mapVoiceToSpeedCheck(), 0.85);

  function mapVoiceToSpeedCheck() {
    return mapSpeedToFactor('lambat');
  }

  const kokoroCfg = resolveTtsEngineConfig(
    { ...DEFAULT_SETTINGS, ttsEngine: 'kokoro_js', kokoroDtype: 'q4', kokoroVoice: 'af_heart' },
    'Indonesia'
  );
  assert.equal(kokoroCfg.engine, 'kokoro_js');
  assert.equal(kokoroCfg.kokoroVoice, 'af_heart');
  assert.equal(kokoroCfg.kokoroDtype, 'q4');

  const edgeCfg = resolveTtsEngineConfig(
    { ...DEFAULT_SETTINGS, ttsEngine: 'edge_tts' },
    'Indonesia'
  );
  assert.equal(edgeCfg.engine, 'edge_tts');
  assert.equal(edgeCfg.edgeVoice, 'id-ID-GadisNeural');

  const chainNoGemini = buildTtsFallbackChain({
    primaryEngine: 'gemini',
    primaryGeminiModel: 'gemini-3.8-flash-lite-tts',
    hasGeminiKey: false,
    hasExternalTts: false,
    pythonReady: true,
    enableAutoFallback: true,
  });
  assert.equal(chainNoGemini[0].engine, 'python');

  const edgePrimaryChain = buildTtsFallbackChain({
    primaryEngine: 'edge_tts',
    primaryGeminiModel: 'gemini-3.8-flash-lite-tts',
    hasGeminiKey: false,
    hasExternalTts: false,
    pythonReady: true,
    enableAutoFallback: true,
  });
  assert.equal(edgePrimaryChain[0].engine, 'edge_tts');
  assert.equal(edgePrimaryChain[1].engine, 'python');

  assert.equal(shouldFallbackToClientKokoro('gemini', true), true);
  assert.equal(shouldFallbackToClientKokoro('edge_tts', true), true);
  assert.equal(shouldFallbackToClientKokoro('kokoro_js', true), false);
  assert.equal(shouldFallbackToClientKokoro('gemini', false), false);

  const chunks = splitSpeechSentences('Kalimat pertama selesai. Kalimat kedua menyusul!', 30);
  assert.equal(chunks.length, 2);

  const merged = concatFloat32WithSilence(
    [new Float32Array([0.5, -0.5]), new Float32Array([0.25])],
    24000,
    0.01
  );
  assert.equal(merged.length, 2 + 240 + 1);

  const wavBytes = encodeFloat32PcmToWavBytes(merged, 24000);
  assert.equal(String.fromCharCode(...wavBytes.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wavBytes.slice(8, 12)), 'WAVE');
  assert.equal(wavBytes.length, 44 + merged.length * 2);

  const dataUrl = encodeFloat32PcmToWavDataUrl([new Float32Array([0.1, -0.1])], 24000, 0);
  assert.ok(dataUrl.startsWith('data:audio/wav;base64,'));
});




