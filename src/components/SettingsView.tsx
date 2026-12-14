import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Cpu,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AiTaskKey,
  AppSettings,
  ExternalAiProvider,
  ExternalAiProviderPreset,
  TtsEngineId,
} from '../types';
import { geminiService } from '../services/geminiService';
import {
  AI_TASK_LABELS,
  withTaskProviderOverride,
} from '../utils/aiProviderResolution';
import { getSmartTaskRecommendation } from '../utils/aiFallbackPlanner';
import {
  applyAccountPlanToSettings,
  getPlanTierProfile,
  pickBuiltinModelForPlan,
  PLAN_TIER_PROFILES,
  type GoogleAccountPlan,
  type GooglePlanSource,
} from '../utils/accountPlanTier';
import {
  buildBatchExternalProviders,
  filterModelsByQuery,
} from '../utils/modelDiscovery';
import {
  hasUnsavedSettingsChanges,
  mergeExternalSettingsSync,
} from '../utils/settingsDraft';
import {
  KOKORO_VOICE_OPTIONS,
  type KokoroDtype,
} from '../utils/ttsNarrationUtils';
import { AiProviderSelector } from './AiProviderSelector';

interface SettingsViewProps {
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  onSyncBuiltinModels?: (models: string[]) => void;
  onSaveSettings?: (next: AppSettings) => Promise<void> | void;
  isCloudSignedIn?: boolean;
  userEmail?: string | null;
  claimPlan?: GoogleAccountPlan | null;
  onRefreshClaims?: () => Promise<GoogleAccountPlan | null>;
  onSaveAccountPlan?: (plan: GoogleAccountPlan, source: GooglePlanSource) => Promise<void> | void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
  onLoadDemo: () => void;
  onClearAll: () => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

const PROVIDER_PRESETS: Array<{
  preset: ExternalAiProviderPreset;
  label: string;
  defaultName: string;
  baseUrl: string;
  defaultModel: string;
  requiresKey: boolean;
}> = [
  {
    preset: 'openai',
    label: 'OpenAI',
    defaultName: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
  },
  {
    preset: 'nvidia_nim',
    label: 'NVIDIA NIM',
    defaultName: 'NVIDIA NIM',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    defaultModel: 'meta/llama-3.1-70b-instruct',
    requiresKey: true,
  },
  {
    preset: 'ollama',
    label: 'Ollama (Lokal)',
    defaultName: 'Ollama Lokal',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'llama3.1',
    requiresKey: false,
  },
  {
    preset: 'openrouter',
    label: 'OpenRouter',
    defaultName: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    requiresKey: true,
  },
  {
    preset: 'groq',
    label: 'Groq',
    defaultName: 'Groq Cloud',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    requiresKey: true,
  },
  {
    preset: 'together',
    label: 'Together AI',
    defaultName: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'meta-llama/Meta-Llama-3.1-70B-Instruct-Turbo',
    requiresKey: true,
  },
  {
    preset: 'lmstudio',
    label: 'LM Studio (Lokal)',
    defaultName: 'LM Studio',
    baseUrl: 'http://localhost:1234/v1',
    defaultModel: 'local-model',
    requiresKey: false,
  },
  {
    preset: 'custom',
    label: 'Kustom OpenAI-Compatible',
    defaultName: 'API Kustom',
    baseUrl: 'https://',
    defaultModel: '',
    requiresKey: false,
  },
];

export function SettingsView({
  settings,
  onUpdateSettings,
  onSyncBuiltinModels,
  onSaveSettings,
  isCloudSignedIn = false,
  userEmail,
  claimPlan = null,
  onRefreshClaims,
  onSaveAccountPlan,
  onExportBackup,
  onImportBackup,
  onLoadDemo,
  onClearAll,
  onNotify,
}: SettingsViewProps) {
  const [draftSettings, setDraftSettings] = useState<AppSettings>(settings);
  const prevSavedRef = useRef<AppSettings>(settings);
  const latestSettingsRef = useRef<AppSettings>(settings);
  const [savingSettings, setSavingSettings] = useState(false);
  const [refreshingClaims, setRefreshingClaims] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);

  useEffect(() => {
    latestSettingsRef.current = settings;
    setDraftSettings((prevDraft) =>
      mergeExternalSettingsSync(settings, prevSavedRef.current, prevDraft)
    );
    prevSavedRef.current = settings;
  }, [settings]);

  const hasUnsavedChanges = hasUnsavedSettingsChanges(settings, draftSettings);
  const providers = draftSettings.externalProviders || [];

  const [editingId, setEditingId] = useState<string | null>(null);
  const [preset, setPreset] = useState<ExternalAiProviderPreset>('openai');
  const [name, setName] = useState('OpenAI');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [apiKey, setApiKey] = useState('');
  const [modelId, setModelId] = useState('gpt-4o-mini');
  const [showKey, setShowKey] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [modelSearch, setModelSearch] = useState('');
  const [selectedBatchModels, setSelectedBatchModels] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const [builtinStatus, setBuiltinStatus] = useState<{
    configured: boolean;
    baseUrl: string;
    defaultModel: string;
    models: string[];
  } | null>(null);
  const [builtinSearch, setBuiltinSearch] = useState('');
  const [loadingBuiltin, setLoadingBuiltin] = useState(false);
  const [testingBuiltin, setTestingBuiltin] = useState(false);

  const loadBuiltinStatus = async (refresh = false) => {
    setLoadingBuiltin(true);
    try {
      const status = await geminiService.getBuiltinAgentStatus(refresh);
      setBuiltinStatus(status);
      if (status.models.length > 0) {
        setDraftSettings((prev) => {
          const shouldAutoPick =
            refresh &&
            prev.followGoogleAccountPlan !== false &&
            prev.googleAccountPlan &&
            !prev.builtinAgentModel;
          const matched = shouldAutoPick
            ? pickBuiltinModelForPlan(status.models, prev.googleAccountPlan || 'standard')
            : undefined;
          return {
            ...prev,
            builtinAvailableModels: status.models,
            ...(matched ? { builtinAgentModel: matched } : {}),
          };
        });
        const latest = latestSettingsRef.current;
        const prevList = latest.builtinAvailableModels || [];
        const same =
          prevList.length === status.models.length &&
          prevList.every((m, idx) => m === status.models[idx]);
        if (!same) {
          if (onSyncBuiltinModels) {
            onSyncBuiltinModels(status.models);
          } else {
            onUpdateSettings({
              ...latest,
              builtinAvailableModels: status.models,
            });
          }
        }
      }
      if (refresh) {
        onNotify(
          status.models.length > 0 ? 'success' : 'info',
          'Daftar Model AI Agent Bawaan Diperbarui',
          status.models.length > 0
            ? `${status.models.length} model tersedia dan langsung muncul di dropdown.`
            : 'Belum ada model yang dikembalikan dari server.'
        );
      }
    } catch {
      // silent fallback
    } finally {
      setLoadingBuiltin(false);
    }
  };

  useEffect(() => {
    void loadBuiltinStatus(false);
  }, []);

  const handleSaveAllSettings = async () => {
    setSavingSettings(true);
    try {
      if (onSaveSettings) {
        await onSaveSettings(draftSettings);
      } else {
        onUpdateSettings(draftSettings);
      }
      if (isCloudSignedIn && onSaveAccountPlan && draftSettings.googleAccountPlan) {
        await onSaveAccountPlan(
          draftSettings.googleAccountPlan,
          draftSettings.googleAccountPlanSource || 'manual'
        );
      }
      setLastSavedAt(
        new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
      );
      onNotify(
        'success',
        'Pengaturan Berhasil Disimpan',
        isCloudSignedIn
          ? 'Semua preferensi AI, paket akun, dan daftar provider disimpan ke perangkat dan Cloud Firestore.'
          : 'Semua preferensi AI dan daftar provider disimpan ke perangkat.'
      );
    } catch (err: any) {
      onNotify(
        'error',
        'Tersimpan Lokal, Gagal Sinkronisasi Cloud',
        err?.message || 'Preferensi disimpan di perangkat, namun gagal menyinkronkan ke Firestore.'
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSelectAccountPlan = (nextPlan: GoogleAccountPlan) => {
    const source: GooglePlanSource = claimPlan === nextPlan ? 'claims' : 'manual';
    const next = applyAccountPlanToSettings(
      { ...draftSettings, followGoogleAccountPlan: true },
      nextPlan,
      source
    );
    setDraftSettings(next);
    const tierProfile = getPlanTierProfile(nextPlan);
    onNotify(
      'info',
      `Pratinjau Paket ${tierProfile.shortLabel} Diterapkan`,
      `AI Agent disesuaikan ke ${tierProfile.recommendedTextModel}${
        next.builtinAgentModel ? ` / ${next.builtinAgentModel}` : ''
      }. Klik Simpan Pengaturan untuk menyimpan.`
    );
  };

  const handleRefreshTokenClaims = async () => {
    if (!onRefreshClaims) return;
    setRefreshingClaims(true);
    try {
      const detected = await onRefreshClaims();
      if (detected) {
        const next = applyAccountPlanToSettings(
          { ...draftSettings, followGoogleAccountPlan: true },
          detected,
          'claims'
        );
        setDraftSettings(next);
        onNotify(
          'success',
          `Paket ${getPlanTierProfile(detected).shortLabel} Terdeteksi`,
          'Status paket ditemukan pada token akun Google Anda dan AI Agent otomatis diselaraskan.'
        );
      } else {
        onNotify(
          'info',
          'Token Google Diperiksa',
          'Google OAuth standar tidak mengekspos status langganan billing secara langsung; pilih paket PLUS atau PRO di bawah agar AI Agent mengikuti akun Anda.'
        );
      }
    } catch (err: any) {
      onNotify('error', 'Gagal Memeriksa Token', err?.message);
    } finally {
      setRefreshingClaims(false);
    }
  };

  const handleResetDraftSettings = () => {
    setDraftSettings(settings);
    resetForm();
    onNotify('info', 'Perubahan Dibatalkan', 'Pengaturan dikembalikan ke versi terakhir yang disimpan.');
  };

  const handleTestBuiltinAgent = async () => {
    setTestingBuiltin(true);
    try {
      const res = await geminiService.testBuiltinAgent(
        draftSettings.builtinAgentModel || builtinStatus?.defaultModel || undefined
      );
      onNotify(
        'success',
        `AI Agent Bawaan Terhubung (${res.latencyMs} ms)`,
        `Model aktif: ${res.modelUsed} · "${res.sampleReply}"`
      );
    } catch (err: any) {
      onNotify('error', 'Uji AI Agent Bawaan Gagal', err?.message);
    } finally {
      setTestingBuiltin(false);
    }
  };

  const applyPreset = (p: ExternalAiProviderPreset) => {
    const found = PROVIDER_PRESETS.find((item) => item.preset === p);
    if (!found) return;
    setPreset(found.preset);
    if (!editingId) {
      setName(found.defaultName);
    }
    setBaseUrl(found.baseUrl);
    setModelId(found.defaultModel);
    setFetchedModels([]);
    setModelSearch('');
    setSelectedBatchModels([]);
  };

  const resetForm = () => {
    setEditingId(null);
    setPreset('openai');
    setName('OpenAI');
    setBaseUrl('https://api.openai.com/v1');
    setApiKey('');
    setModelId('gpt-4o-mini');
    setShowKey(false);
    setFetchedModels([]);
    setModelSearch('');
    setSelectedBatchModels([]);
  };

  const handleEditProvider = (prov: ExternalAiProvider) => {
    setEditingId(prov.id);
    setPreset(prov.preset);
    setName(prov.name);
    setBaseUrl(prov.baseUrl);
    setApiKey(prov.apiKey);
    setModelId(prov.modelId);
    setFetchedModels([]);
    setModelSearch('');
    setSelectedBatchModels([]);
  };

  const handleFetchModels = async (overrideUrl?: string, overrideKey?: string) => {
    const targetUrl = (overrideUrl ?? baseUrl).trim();
    const targetKey = (overrideKey ?? apiKey).trim();
    if (!targetUrl) {
      onNotify('error', 'Base URL kosong', 'Masukkan Base URL endpoint API terlebih dahulu.');
      return;
    }
    setFetchingModels(true);
    try {
      const list = await geminiService.fetchExternalModels(targetUrl, targetKey);
      setFetchedModels(list);
      setModelSearch('');
      setSelectedBatchModels([]);
      if (list.length > 0 && !modelId.trim()) {
        setModelId(list[0]);
      }
      onNotify(
        list.length > 0 ? 'success' : 'info',
        list.length > 0 ? `${list.length} model berhasil dimuat` : 'Tidak ada daftar model',
        list.length > 0
          ? 'Klik model untuk mengisi Model ID atau centang beberapa model untuk diinput sekaligus.'
          : 'Endpoint tidak mengembalikan daftar model, ketik Model ID secara manual.'
      );
    } catch (err: any) {
      onNotify('error', 'Gagal mengambil daftar model', err?.message);
    } finally {
      setFetchingModels(false);
    }
  };

  const handleFetchFromSavedProvider = (prov: ExternalAiProvider) => {
    setEditingId(null);
    setPreset(prov.preset);
    setName(prov.name);
    setBaseUrl(prov.baseUrl);
    setApiKey(prov.apiKey);
    setModelId(prov.modelId);
    void handleFetchModels(prov.baseUrl, prov.apiKey);
  };

  const handleBatchAddModels = () => {
    if (selectedBatchModels.length === 0) return;
    const { nextProviders, addedCount, skippedCount, firstAddedId } =
      buildBatchExternalProviders({
        existingProviders: providers,
        baseName: name,
        preset,
        baseUrl,
        apiKey,
        selectedModels: selectedBatchModels,
      });

    if (addedCount === 0) {
      onNotify(
        'info',
        'Semua model terpilih sudah ada di daftar',
        'Pilih model lain yang belum tersimpan.'
      );
      return;
    }

    setDraftSettings((prev) => ({
      ...prev,
      externalProviders: nextProviders,
      activeTextProviderId:
        prev.activeTextProviderId === 'builtin_agent' || !prev.activeTextProviderId
          ? prev.activeTextProviderId
          : firstAddedId || prev.activeTextProviderId,
    }));
    setSelectedBatchModels([]);
    onNotify(
      'success',
      `${addedCount} model ditambahkan ke daftar`,
      skippedCount > 0
        ? `${skippedCount} model dilewati karena sudah ada. Klik Simpan untuk menerapkan preferensi.`
        : 'Klik Simpan Pengaturan untuk menyimpan daftar model ini secara permanen.'
    );
  };

  const handleSaveProvider = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !baseUrl.trim() || !modelId.trim()) {
      onNotify(
        'error',
        'Data penyedia belum lengkap',
        'Nama penyedia, Base URL, dan Model ID wajib diisi.'
      );
      return;
    }

    const nextProvider: ExternalAiProvider = {
      id: editingId || `ext-${Date.now()}`,
      name: name.trim(),
      preset,
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim(),
      modelId: modelId.trim(),
      enabled: true,
      createdAt: new Date().toISOString(),
    };

    const nextList = editingId
      ? providers.map((p) => (p.id === editingId ? nextProvider : p))
      : [...providers, nextProvider];

    setDraftSettings((prev) => ({
      ...prev,
      externalProviders: nextList,
      activeTextProviderId: editingId ? prev.activeTextProviderId : nextProvider.id,
    }));
    onNotify(
      'success',
      editingId ? 'Penyedia AI diperbarui di daftar' : 'Penyedia AI ditambahkan ke daftar',
      `${nextProvider.name} (${nextProvider.modelId}) · Klik Simpan untuk menerapkan.`
    );
    resetForm();
  };

  const handleTestProvider = async (prov: {
    id?: string;
    name?: string;
    baseUrl: string;
    apiKey?: string;
    modelId: string;
  }) => {
    if (!prov.baseUrl.trim() || !prov.modelId.trim()) {
      onNotify('error', 'Data uji kurang', 'Isi Base URL dan Model ID sebelum menguji koneksi.');
      return;
    }
    const key = prov.id || 'draft-test';
    setTestingId(key);
    try {
      const res = await geminiService.testExternalProvider({
        name: prov.name,
        baseUrl: prov.baseUrl,
        apiKey: prov.apiKey,
        modelId: prov.modelId,
      });
      onNotify(
        'success',
        `Koneksi Berhasil (${res.latencyMs} ms)`,
        `Respons contoh dari ${prov.modelId}: "${res.sampleReply}"`
      );
    } catch (err: any) {
      onNotify('error', 'Uji Koneksi Gagal', err?.message);
    } finally {
      setTestingId(null);
    }
  };

  const handleDeleteProvider = (id: string) => {
    setDraftSettings((prev) => {
      const nextList = (prev.externalProviders || []).filter((p) => p.id !== id);
      const nextActive =
        prev.activeTextProviderId === id ? 'gemini' : prev.activeTextProviderId || 'gemini';
      return {
        ...prev,
        externalProviders: nextList,
        activeTextProviderId: nextActive,
      };
    });
    if (editingId === id) resetForm();
    onNotify('info', 'Penyedia AI dihapus dari daftar', 'Klik Simpan Pengaturan untuk menerapkan.');
  };

  const handleToggleProvider = (id: string) => {
    setDraftSettings((prev) => {
      const nextList = (prev.externalProviders || []).map((p) =>
        p.id === id ? { ...p, enabled: !p.enabled } : p
      );
      const toggled = nextList.find((p) => p.id === id);
      const nextActive =
        toggled && !toggled.enabled && prev.activeTextProviderId === id
          ? 'gemini'
          : prev.activeTextProviderId || 'gemini';
      return {
        ...prev,
        externalProviders: nextList,
        activeTextProviderId: nextActive,
      };
    });
  };

  const enabledExternal = providers.filter((p) => p.enabled);
  const builtinModels =
    builtinStatus?.models && builtinStatus.models.length > 0
      ? builtinStatus.models
      : draftSettings.builtinAvailableModels || [];
  const filteredBuiltinModels = filterModelsByQuery(builtinModels, builtinSearch);
  const filteredFetchedModels = filterModelsByQuery(fetchedModels, modelSearch);
  const normalizedFormUrl = baseUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/models$/i, '')
    .toLowerCase();
  const savedModelsForCurrentUrl = new Set(
    providers
      .filter(
        (p) =>
          p.baseUrl
            .trim()
            .replace(/\/+$/, '')
            .replace(/\/chat\/completions$/i, '')
            .replace(/\/models$/i, '')
            .toLowerCase() === normalizedFormUrl
      )
      .map((p) => p.modelId.trim())
  );

  return (
    <div className="space-y-6">
      {/* Section 1: Active Engine & Gemini Models */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Pengaturan Mesin AI & Model Produksi
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pilih apakah tugas teks (kalender, judul, naskah, metadata, storyboard, audit) menggunakan Gemini bawaan atau API AI eksternal Anda.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`text-xs font-medium whitespace-nowrap ${
                hasUnsavedChanges
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {hasUnsavedChanges
                ? 'Ada perubahan belum disimpan'
                : lastSavedAt
                  ? `Tersimpan pukul ${lastSavedAt}`
                  : 'Semua preferensi tersimpan'}
            </span>
            {hasUnsavedChanges && (
              <button
                type="button"
                onClick={handleResetDraftSettings}
                disabled={savingSettings}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Batalkan</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleSaveAllSettings()}
              disabled={savingSettings}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {savingSettings ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              <span>{savingSettings ? 'Menyimpan...' : 'Simpan Pengaturan'}</span>
            </button>
          </div>
        </div>

        {/* Google Account Plan & AI Agent Alignment */}
        <div className="space-y-3.5 border-b border-slate-200 pb-5 dark:border-slate-800">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-0.5">
              <h3 className="flex items-center gap-2 font-display text-sm font-bold text-slate-900 dark:text-white">
                <Sparkles className="h-4 w-4 text-rose-600" />
                <span>Paket Akun Google & Penyelarasan AI Agent</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {userEmail
                  ? `Akun aktif: ${userEmail}. Saat masuk dengan akun Google PLUS atau PRO, AI Agent otomatis mengikuti tingkat kapabilitas paket Anda.`
                  : 'Masuk dengan akun Google agar paket akun (Standard, PLUS, PRO) dan konfigurasi AI Agent tersinkron otomatis ke Cloud Firestore.'}
              </p>
            </div>

            {isCloudSignedIn && onRefreshClaims && (
              <button
                type="button"
                onClick={() => void handleRefreshTokenClaims()}
                disabled={refreshingClaims}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
              >
                {refreshingClaims ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>Deteksi Token Akun</span>
              </button>
            )}
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {(['standard', 'plus', 'pro'] as GoogleAccountPlan[]).map((planKey) => {
              const info = PLAN_TIER_PROFILES[planKey];
              const isSelected = (draftSettings.googleAccountPlan || 'standard') === planKey;
              const isClaimMatched = claimPlan === planKey;
              return (
                <button
                  key={planKey}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleSelectAccountPlan(planKey)}
                  className={`flex flex-col items-start gap-1.5 rounded-xl border p-3.5 text-left transition-colors ${
                    isSelected
                      ? 'border-rose-600 bg-rose-50/40 dark:border-rose-500 dark:bg-rose-950/20'
                      : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900/50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      {info.label}
                    </span>
                    <span
                      className={`text-[11px] font-bold ${
                        planKey === 'pro'
                          ? 'text-amber-700 dark:text-amber-400'
                          : planKey === 'plus'
                            ? 'text-sky-700 dark:text-sky-400'
                            : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {info.shortLabel}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                    {info.description}
                  </p>
                  {isClaimMatched && (
                    <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                      Terdeteksi otomatis dari klaim akun Google
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={draftSettings.followGoogleAccountPlan !== false}
              onChange={(e) => {
                const enabled = e.target.checked;
                setDraftSettings((prev) => {
                  const updated = { ...prev, followGoogleAccountPlan: enabled };
                  return enabled
                    ? applyAccountPlanToSettings(
                        updated,
                        prev.googleAccountPlan || 'standard',
                        prev.googleAccountPlanSource || 'manual'
                      )
                    : updated;
                });
              }}
              className="rounded accent-rose-600"
            />
            <span>
              AI Agent otomatis mengikuti paket akun Google saya saat login (PLUS / PRO)
            </span>
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Mesin AI Teks & Perencanaan Aktif
            </label>
            <select
              value={draftSettings.activeTextProviderId || 'builtin_agent'}
              onChange={(e) =>
                setDraftSettings((prev) => ({
                  ...prev,
                  activeTextProviderId: e.target.value,
                }))
              }
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="builtin_agent">
                AI Agent Bawaan ({draftSettings.builtinAgentModel || builtinStatus?.defaultModel || 'Private LLM'})
              </option>
              <option value="gemini">Gemini Bawaan ({draftSettings.textModel})</option>
              {enabledExternal.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.modelId}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Model Teks Gemini
            </label>
            <select
              value={draftSettings.textModel}
              onChange={(e) =>
                setDraftSettings((prev) => ({
                  ...prev,
                  textModel: e.target.value as AppSettings['textModel'],
                }))
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="gemini-4-hydrogen">gemini-4-hydrogen (Standar · Seimbang)</option>
              <option value="gemini-4-neon">gemini-4-neon (Paket PLUS · Penalaran Tinggi)</option>
              <option value="gemini-4-carbon">gemini-4-carbon (Paket PRO · Kapasitas Maksimal)</option>
              <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Ultra Cepat)</option>
              <option value="gemini-2.5-pro">gemini-2.5-pro (Penalaran Mendalam)</option>
              <option value="gemini-2.5-flash">gemini-2.5-flash (Cepat & Efisien)</option>
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Model Gambar Utama
            </label>
            <select
              value={draftSettings.imageModel}
              onChange={(e) =>
                setDraftSettings((prev) => ({
                  ...prev,
                  imageModel: e.target.value as AppSettings['imageModel'],
                }))
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="gemini-nano-banana-3">gemini-nano-banana-3 (PLUS/PRO · 4K)</option>
              <option value="gemini-nano-banana-2.1">gemini-nano-banana-2.1</option>
              <option value="gemini-3.1-flash-lite-image">gemini-3.1-flash-lite-image</option>
              <option value="imagen-4.0-generate-001">imagen-4.0-generate-001</option>
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Mesin Voice-Over Text-to-Speech (TTS)
            </label>
            <select
              aria-label="Mesin Voice-Over TTS"
              value={draftSettings.ttsEngine || 'gemini'}
              onChange={(e) =>
                setDraftSettings((prev) => ({
                  ...prev,
                  ttsEngine: e.target.value as TtsEngineId,
                }))
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="gemini">Gemini AI TTS (Suara Ekspresif AI)</option>
              <option value="kokoro_js">Kokoro JS (Neural TTS Lokal Browser · Tanpa AI)</option>
              <option value="edge_tts">Edge Neural TTS (Gratis Multi-Bahasa · Tanpa API Key)</option>
              <option value="python">Mesin Python TTS (Python 3 + FFmpeg · Tanpa Kuota)</option>
              <option value="external">Server TTS Eksternal (Kokoro / Piper / OpenAI TTS)</option>
            </select>
          </div>

          {(draftSettings.ttsEngine || 'gemini') === 'gemini' && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Model Gemini Voice-Over TTS
              </label>
              <select
                value={draftSettings.ttsModel}
                onChange={(e) =>
                  setDraftSettings((prev) => ({
                    ...prev,
                    ttsModel: e.target.value as AppSettings['ttsModel'],
                  }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="gemini-2.5-flash-preview-tts">gemini-2.5-flash-preview-tts</option>
                <option value="gemini-3.8-flash-lite-tts">gemini-3.8-flash-lite-tts (Narasi Panjang)</option>
                <option value="gemini-3.8-flash-tts">gemini-3.8-flash-tts (Suara & Podcast)</option>
              </select>
            </div>
          )}

          {draftSettings.ttsEngine === 'kokoro_js' && (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Suara Kokoro JS (Lokal Browser)
                </label>
                <select
                  aria-label="Suara Kokoro JS Default"
                  value={draftSettings.kokoroVoice || 'auto'}
                  onChange={(e) =>
                    setDraftSettings((prev) => ({
                      ...prev,
                      kokoroVoice: e.target.value,
                    }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {KOKORO_VOICE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Kuantisasi Model Kokoro JS
                </label>
                <select
                  aria-label="Kuantisasi Model Kokoro JS"
                  value={draftSettings.kokoroDtype || 'q8'}
                  onChange={(e) =>
                    setDraftSettings((prev) => ({
                      ...prev,
                      kokoroDtype: e.target.value as KokoroDtype,
                    }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="q8">q8 (Seimbang · ~86 MB, Rekomendasi)</option>
                  <option value="q4">q4 (Ringan & Cepat)</option>
                  <option value="fp32">fp32 (Presisi Penuh · WebGPU)</option>
                </select>
              </div>
            </>
          )}

          {draftSettings.ttsEngine === 'python' && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Bahasa Mesin Python TTS
              </label>
              <select
                value={draftSettings.pythonTtsLang || 'auto'}
                onChange={(e) =>
                  setDraftSettings((prev) => ({
                    ...prev,
                    pythonTtsLang: e.target.value as AppSettings['pythonTtsLang'],
                  }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="auto">Otomatis Ikuti Bahasa Channel</option>
                <option value="id">Bahasa Indonesia (id)</option>
                <option value="en">Bahasa Inggris (en)</option>
                <option value="ms">Bahasa Melayu (ms)</option>
                <option value="ar">Bahasa Arab (ar)</option>
                <option value="ja">Bahasa Jepang (ja)</option>
                <option value="ko">Bahasa Korea (ko)</option>
              </select>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Kreativitas / Temperature ({draftSettings.temperature.toFixed(1)})
            </label>
            <input
              type="range"
              min={0}
              max={1.4}
              step={0.1}
              value={draftSettings.temperature}
              onChange={(e) =>
                setDraftSettings((prev) => ({
                  ...prev,
                  temperature: Number(e.target.value),
                }))
              }
              className="w-full accent-rose-600 mt-2"
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-3 border-t border-slate-100 pt-3 dark:border-slate-800/80">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={draftSettings.autoSelectBestTitle}
                onChange={(e) =>
                  setDraftSettings((prev) => ({
                    ...prev,
                    autoSelectBestTitle: e.target.checked,
                  }))
                }
                className="rounded accent-rose-600"
              />
              <span>Pilih otomatis judul dengan skor CTR+SEO tertinggi</span>
            </label>
          </div>
        </div>

        {draftSettings.ttsEngine === 'external' && (
          <div className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-800/80">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Base URL Server TTS
              </label>
              <input
                type="text"
                value={draftSettings.externalTtsBaseUrl || ''}
                onChange={(e) =>
                  setDraftSettings((prev) => ({
                    ...prev,
                    externalTtsBaseUrl: e.target.value,
                  }))
                }
                placeholder="http://localhost:8880/v1"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Model TTS (Opsional)
              </label>
              <input
                type="text"
                value={draftSettings.externalTtsModel || ''}
                onChange={(e) =>
                  setDraftSettings((prev) => ({
                    ...prev,
                    externalTtsModel: e.target.value,
                  }))
                }
                placeholder="kokoro / tts-1"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Nama Suara / Voice ID
              </label>
              <input
                type="text"
                value={draftSettings.externalTtsVoice || ''}
                onChange={(e) =>
                  setDraftSettings((prev) => ({
                    ...prev,
                    externalTtsVoice: e.target.value,
                  }))
                }
                placeholder="alloy / af_bella"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                API Key Server TTS (Opsional)
              </label>
              <input
                type="password"
                value={draftSettings.externalTtsApiKey || ''}
                onChange={(e) =>
                  setDraftSettings((prev) => ({
                    ...prev,
                    externalTtsApiKey: e.target.value,
                  }))
                }
                placeholder="Kosongkan jika lokal"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>
        )}

        {/* Smart Routing & Auto-Fallback Controls */}
        <div className="border-t border-slate-200 pt-5 space-y-3 dark:border-slate-800">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Kecerdasan Tugas Otomatis & Auto-Fallback
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Aplikasi secara otomatis menyesuaikan model AI terbaik untuk tiap tahap produksi dan mengalihkan model saat terjadi gangguan atau limit.
              </p>
            </div>
            <span
              className={`text-xs font-semibold whitespace-nowrap ${
                draftSettings.enableAutoFallback !== false
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {draftSettings.enableAutoFallback !== false
                ? 'Auto-Fallback & TTS Offline Aktif'
                : 'Auto-Fallback Nonaktif'}
            </span>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <label className="flex items-start gap-2.5 text-xs">
              <input
                type="checkbox"
                aria-label="Penyesuaian Model Cerdas per Tugas"
                checked={draftSettings.autoSmartTaskRouting !== false}
                onChange={(e) =>
                  setDraftSettings((prev) => ({
                    ...prev,
                    autoSmartTaskRouting: e.target.checked,
                  }))
                }
                className="mt-0.5 rounded accent-rose-600"
              />
              <span className="space-y-0.5">
                <span className="block font-semibold text-slate-900 dark:text-white">
                  Sesuaikan model AI otomatis sesuai tugasnya (Smart Task Routing)
                </span>
                <span className="block text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  Metadata & kalender memakai model JSON cepat, naskah & storyboard memakai model storytelling, audit & analitik memakai model penalaran mendalam.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2.5 text-xs">
              <input
                type="checkbox"
                aria-label="Auto-Fallback Lintas Model dan Python TTS"
                checked={draftSettings.enableAutoFallback !== false}
                onChange={(e) =>
                  setDraftSettings((prev) => ({
                    ...prev,
                    enableAutoFallback: e.target.checked,
                  }))
                }
                className="mt-0.5 rounded accent-rose-600"
              />
              <span className="space-y-0.5">
                <span className="block font-semibold text-slate-900 dark:text-white">
                  Auto-Fallback lintas model, Python TTS & Kokoro JS Lokal
                </span>
                <span className="block text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  Jika model AI gagal atau sedang tidak dapat digunakan, tugas dialihkan ke provider cadangan; tugas TTS dialihkan ke Mesin Python TTS, Edge Neural, atau Kokoro JS langsung di browser.
                </span>
              </span>
            </label>
          </div>
        </div>

        {/* Per-Task Provider Mapping */}
        <div className="border-t border-slate-200 pt-5 space-y-3 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Pemetaan Provider per Tugas & Modul (Opsional)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tetapkan model spesifik untuk tugas tertentu (misalnya GPT-4o untuk naskah, Gemini Flash untuk storyboard). Tugas dengan pilihan "Otomatis Cerdas" menyesuaikan model terbaik secara otomatis.
              </p>
            </div>
            {Object.keys(draftSettings.taskProviderOverrides || {}).length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setDraftSettings((prev) => ({
                    ...prev,
                    taskProviderOverrides: {},
                  }))
                }
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Reset Semua ke Default
              </button>
            )}
          </div>

          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            {(Object.keys(AI_TASK_LABELS) as AiTaskKey[]).map((taskKey) => {
              const hasOverride =
                Boolean(draftSettings.taskProviderOverrides?.[taskKey]) &&
                draftSettings.taskProviderOverrides?.[taskKey] !== 'default';
              const smartRec = getSmartTaskRecommendation(taskKey, draftSettings);
              const smartModelName =
                taskKey === 'video'
                  ? 'gemini-omni-1.2-flash'
                  : (draftSettings.activeTextProviderId || 'builtin_agent') === 'builtin_agent' &&
                      smartRec.builtinModel
                    ? smartRec.builtinModel
                    : smartRec.geminiModel;

              return (
                <div
                  key={taskKey}
                  className="flex flex-col gap-1.5 border-b border-slate-100 pb-3 dark:border-slate-800/70"
                >
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {AI_TASK_LABELS[taskKey]}
                  </span>
                  <AiProviderSelector
                    settings={draftSettings}
                    taskKey={taskKey}
                    mode={taskKey === 'video' ? 'video' : 'text'}
                    compact
                    onChange={(providerId) =>
                      setDraftSettings((prev) =>
                        withTaskProviderOverride(prev, taskKey, providerId)
                      )
                    }
                  />
                  {!hasOverride && draftSettings.autoSmartTaskRouting !== false && (
                    <span className="text-[10px] leading-snug text-slate-500 dark:text-slate-400">
                      Cerdas: <span className="font-mono">{smartModelName}</span> · {smartRec.tierLabel}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Built-in Server-Side Private AI Agent Card */}
        <div className="border-t border-slate-200 pt-5 space-y-3 dark:border-slate-800">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 font-display text-sm font-bold text-slate-900 dark:text-white">
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>AI Agent Bawaan (Private LLM Server-Side)</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Endpoint:{' '}
                <code className="font-mono">
                  {builtinStatus?.baseUrl || 'https://llm.devboard.biz.id/v1'}
                </code>{' '}
                · Kunci API disimpan aman di environment server (<code className="font-mono">BUILTIN_LLM_API_KEY</code>) dan tidak pernah dikirim ke browser pengguna lain.
              </p>
            </div>
            <span
              className={`text-xs font-semibold whitespace-nowrap ${
                builtinStatus?.configured
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {builtinStatus?.configured
                ? 'Kunci Server Aktif'
                : 'Kunci Server Belum Disetel (Fallback Gemini)'}
            </span>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Model AI Agent Bawaan
              </label>
              {builtinModels.length > 0 ? (
                <select
                  value={draftSettings.builtinAgentModel || ''}
                  onChange={(e) =>
                    setDraftSettings((prev) => ({
                      ...prev,
                      builtinAgentModel: e.target.value,
                    }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="">
                    Otomatis ({builtinStatus?.defaultModel || builtinModels[0]})
                  </option>
                  {builtinModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={draftSettings.builtinAgentModel || ''}
                  onChange={(e) =>
                    setDraftSettings((prev) => ({
                      ...prev,
                      builtinAgentModel: e.target.value,
                    }))
                  }
                  placeholder={
                    builtinStatus?.defaultModel
                      ? `Otomatis (${builtinStatus.defaultModel})`
                      : 'Kosongkan untuk pilih otomatis dari server'
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void loadBuiltinStatus(true)}
                disabled={loadingBuiltin}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {loadingBuiltin ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>Fetch Model</span>
              </button>
              <button
                type="button"
                onClick={() => void handleTestBuiltinAgent()}
                disabled={testingBuiltin || !builtinStatus?.configured}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
              >
                {testingBuiltin ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                <span>Uji Koneksi</span>
              </button>
            </div>
          </div>

          {builtinModels.length > 0 && (
            <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800/80">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                  {filteredBuiltinModels.length} dari {builtinModels.length} model server · Klik untuk memilih
                </span>
                {builtinModels.length > 6 && (
                  <div className="relative w-full sm:w-56">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={builtinSearch}
                      onChange={(e) => setBuiltinSearch(e.target.value)}
                      placeholder="Filter model server..."
                      className="w-full rounded-md border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </div>
                )}
              </div>
              <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto pr-1">
                {filteredBuiltinModels.map((m) => {
                  const selected = draftSettings.builtinAgentModel === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() =>
                        setDraftSettings((prev) => ({
                          ...prev,
                          builtinAgentModel: m,
                          activeTextProviderId: 'builtin_agent',
                        }))
                      }
                      className={`rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                        selected
                          ? 'border-emerald-600 bg-emerald-50 font-semibold text-emerald-700 dark:border-emerald-500 dark:bg-emerald-950/40 dark:text-emerald-300'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:bg-slate-800'
                      }`}
                    >
                      {m}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Section 2: External AI Providers */}
      <div className="grid gap-6 lg:grid-cols-12">
        <form
          onSubmit={handleSaveProvider}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="border-b border-slate-200 pb-3 dark:border-slate-800">
            <h3 className="flex items-center gap-2 font-display text-base font-bold text-slate-900 dark:text-white">
              <Cpu className="h-4 w-4 text-rose-600" />
              <span>
                {editingId
                  ? 'Edit Penyedia API AI Eksternal'
                  : 'Tambah API AI Eksternal (OpenAI, NVIDIA NIM, Ollama Lokal)'}
              </span>
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Kompatibel dengan API format OpenAI Chat Completions (/v1/chat/completions) dari penyedia cloud maupun server model lokal.
            </p>
          </div>

          <div>
            <p className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
              Preset Cepat
            </p>
            <div className="flex flex-wrap gap-1.5">
              {PROVIDER_PRESETS.map((item) => (
                <button
                  key={item.preset}
                  type="button"
                  onClick={() => applyPreset(item.preset)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    preset === item.preset
                      ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Nama Tampilan Penyedia
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Mis. NVIDIA NIM Llama 3.1"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Base URL Endpoint
              </label>
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://integrate.api.nvidia.com/v1"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              API Key Eksternal{' '}
              <span className="font-normal text-slate-400">
                (Opsional untuk Ollama / LM Studio lokal)
              </span>
            </label>
            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={
                  preset === 'ollama' || preset === 'lmstudio'
                    ? 'Kosongkan untuk model lokal'
                    : 'sk-... atau nvapi-...'
                }
                className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-3 pr-10 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <button
                type="button"
                onClick={() => setShowKey((s) => !s)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                aria-label="Tampilkan atau sembunyikan API Key"
              >
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Model ID
              </label>
              <button
                type="button"
                onClick={() => void handleFetchModels()}
                disabled={fetchingModels}
                className="inline-flex items-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/70 whitespace-nowrap"
              >
                {fetchingModels ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                <span>Fetch Model dari Endpoint</span>
              </button>
            </div>
            <div className="space-y-2">
              {fetchedModels.length > 0 && (
                <select
                  value={fetchedModels.includes(modelId) ? modelId : ''}
                  onChange={(e) => {
                    if (e.target.value) setModelId(e.target.value);
                  }}
                  aria-label="Pilih cepat model hasil fetch"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="">
                    Pilih cepat dari {fetchedModels.length} model hasil fetch...
                  </option>
                  {fetchedModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                placeholder="Mis. gpt-4o-mini, meta/llama-3.1-70b-instruct, atau qwen2.5:14b"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            {fetchedModels.length > 0 && (
              <div className="mt-3 space-y-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                    {filteredFetchedModels.length} dari {fetchedModels.length} model
                    {selectedBatchModels.length > 0
                      ? ` · ${selectedBatchModels.length} dipilih`
                      : ''}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const addable = filteredFetchedModels.filter(
                          (m) => !savedModelsForCurrentUrl.has(m)
                        );
                        setSelectedBatchModels((prev) =>
                          Array.from(new Set([...prev, ...addable]))
                        );
                      }}
                      className="text-xs font-semibold text-slate-700 hover:text-slate-900 hover:underline dark:text-slate-200 dark:hover:text-white whitespace-nowrap"
                    >
                      Pilih Semua ({filteredFetchedModels.filter((m) => !savedModelsForCurrentUrl.has(m)).length})
                    </button>
                    {selectedBatchModels.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedBatchModels([])}
                        className="text-xs font-medium text-slate-500 hover:underline dark:text-slate-400 whitespace-nowrap"
                      >
                        Bersihkan
                      </button>
                    )}
                  </div>
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={modelSearch}
                    onChange={(e) => setModelSearch(e.target.value)}
                    placeholder={`Cari di antara ${fetchedModels.length} model...`}
                    className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>

                <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
                  {filteredFetchedModels.length === 0 ? (
                    <p className="px-3 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                      Tidak ada model yang cocok dengan pencarian "{modelSearch}".
                    </p>
                  ) : (
                    filteredFetchedModels.map((m) => {
                      const alreadySaved = savedModelsForCurrentUrl.has(m);
                      const isChecked = selectedBatchModels.includes(m);
                      const isCurrentInput = modelId === m;
                      return (
                        <div
                          key={m}
                          className={`flex items-center justify-between gap-2 px-3 py-2 text-xs ${
                            isCurrentInput
                              ? 'bg-rose-50/70 dark:bg-rose-950/30'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                          }`}
                        >
                          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                            <input
                              type="checkbox"
                              disabled={alreadySaved}
                              checked={isChecked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedBatchModels((prev) => [...prev, m]);
                                } else {
                                  setSelectedBatchModels((prev) => prev.filter((x) => x !== m));
                                }
                              }}
                              className="h-3.5 w-3.5 shrink-0 rounded accent-rose-600 disabled:opacity-40"
                            />
                            <span className="truncate font-mono text-slate-800 dark:text-slate-200">
                              {m}
                            </span>
                          </label>
                          <div className="flex shrink-0 items-center gap-2">
                            {alreadySaved && (
                              <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                                Tersimpan
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => setModelId(m)}
                              className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                                isCurrentInput
                                  ? 'border-rose-600 bg-rose-600 text-white'
                                  : 'border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                              }`}
                            >
                              {isCurrentInput ? 'Dipilih' : 'Pilih'}
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {selectedBatchModels.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Model yang dicentang akan otomatis ditambahkan ke daftar provider sebelah kanan.
                    </span>
                    <button
                      type="button"
                      onClick={handleBatchAddModels}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Input {selectedBatchModels.length} Model ke Daftar</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
            <strong>Tips Model Lokal (Ollama / LM Studio):</strong> Gunakan Base URL{' '}
            <code className="font-mono">http://localhost:11434/v1</code> dan biarkan API key kosong. Jika mengakses aplikasi dari domain cloud, jalankan Ollama dengan{' '}
            <code className="font-mono">OLLAMA_ORIGINS="*" ollama serve</code> agar browser diizinkan terhubung langsung ke komputer Anda.
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() =>
                handleTestProvider({
                  name,
                  baseUrl,
                  apiKey,
                  modelId,
                })
              }
              disabled={testingId === 'draft-test'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {testingId === 'draft-test' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span>Uji Koneksi</span>
            </button>

            <div className="flex items-center gap-2">
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Batal Edit
                </button>
              )}
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{editingId ? 'Simpan Perubahan' : 'Simpan Penyedia'}</span>
              </button>
            </div>
          </div>
        </form>

        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Daftar API Eksternal Tersimpan
            </h3>
            <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {providers.length} penyedia
            </span>
          </div>

          {providers.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Belum ada API eksternal tersimpan. Tambahkan OpenAI, NVIDIA NIM, atau Ollama lokal melalui formulir di samping.
            </div>
          ) : (
            <div className="space-y-3">
              {providers.map((prov) => {
                const isActive =
                  draftSettings.activeTextProviderId === prov.id && prov.enabled;
                return (
                  <div
                    key={prov.id}
                    className={`rounded-lg border p-3.5 space-y-2.5 ${
                      isActive
                        ? 'border-rose-500 bg-rose-50/40 dark:border-rose-500 dark:bg-rose-950/20'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {prov.name}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                          {prov.preset} · {prov.modelId}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-400 truncate">
                          {prov.baseUrl}
                        </p>
                      </div>
                      <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                        {isActive ? 'Aktif' : prov.enabled ? 'Siap' : 'Nonaktif'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {!isActive && prov.enabled && (
                        <button
                          type="button"
                          onClick={() =>
                            setDraftSettings((prev) => ({
                              ...prev,
                              activeTextProviderId: prov.id,
                            }))
                          }
                          className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
                        >
                          <Check className="h-3 w-3" />
                          <span>Jadikan Aktif</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleTestProvider(prov)}
                        disabled={testingId === prov.id}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        {testingId === prov.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Play className="h-3 w-3" />
                        )}
                        <span>Uji</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleFetchFromSavedProvider(prov)}
                        disabled={fetchingModels}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Fetch</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleProvider(prov.id)}
                        className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        {prov.enabled ? 'Nonaktifkan' : 'Aktifkan'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEditProvider(prov)}
                        className="rounded-md p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                        aria-label={`Edit ${prov.name}`}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteProvider(prov.id)}
                        className="rounded-md p-1 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
                        aria-label={`Hapus ${prov.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Save Bar for all preferences & providers */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-6 py-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="space-y-0.5">
          <p className="text-xs font-semibold text-slate-900 dark:text-white">
            {hasUnsavedChanges
              ? 'Ada perubahan preferensi yang belum disimpan'
              : 'Semua preferensi pengaturan sudah tersimpan'}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {isCloudSignedIn
              ? 'Klik Simpan untuk menyimpan ke perangkat sekaligus menyinkronkan ke Cloud Firestore.'
              : 'Klik Simpan untuk menyimpan semua model AI, kreativitas, dan daftar provider ke perangkat.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasUnsavedChanges && (
            <button
              type="button"
              onClick={handleResetDraftSettings}
              disabled={savingSettings}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Batalkan Perubahan</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleSaveAllSettings()}
            disabled={savingSettings}
            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            {savingSettings ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            <span>{savingSettings ? 'Menyimpan...' : 'Simpan Pengaturan'}</span>
          </button>
        </div>
      </div>

      {/* Section 3: Backup & Data Management */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Cadangan Data Workspace (JSON)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Ekspor seluruh channel, kalender, paket video, analitik, dan template ke file JSON lokal atau pulihkan kapan saja.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onExportBackup}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Ekspor Backup JSON</span>
          </button>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap">
            <Upload className="h-3.5 w-3.5" />
            <span>Impor Backup JSON</span>
            <input
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportBackup(file);
              }}
            />
          </label>

          <button
            type="button"
            onClick={onLoadDemo}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Muat Ulang Data Demo</span>
          </button>

          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-4 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/40 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Hapus Semua Data</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onClearAll();
                  setConfirmClear(false);
                }}
                className="rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700"
              >
                Ya, Hapus Permanen
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
              >
                Batal
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
