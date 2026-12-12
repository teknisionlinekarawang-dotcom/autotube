import { Cpu } from 'lucide-react';
import type { AiTaskKey, AppSettings } from '../types';
import {
  getGlobalProviderLabel,
  resolveEffectiveSettings,
  resolveVideoProviderSelection,
} from '../utils/aiProviderResolution';
import { getSmartTaskRecommendation } from '../utils/aiFallbackPlanner';

interface AiProviderSelectorProps {
  settings: AppSettings;
  taskKey?: AiTaskKey;
  mode?: 'text' | 'video';
  value?: string;
  onChange: (providerId: string) => void;
  label?: string;
  compact?: boolean;
  disabled?: boolean;
}

export function AiProviderSelector({
  settings,
  taskKey,
  mode,
  value,
  onChange,
  label,
  compact = false,
  disabled = false,
}: AiProviderSelectorProps) {
  const effectiveMode: 'text' | 'video' = mode ?? (taskKey === 'video' ? 'video' : 'text');
  const enabledExternals = (settings.externalProviders || []).filter((p) => p.enabled);
  const storedOverride = taskKey ? settings.taskProviderOverrides?.[taskKey] : undefined;
  const rawValue = value ?? storedOverride ?? 'default';

  const isValidExternal = enabledExternals.some((p) => p.id === rawValue);
  const isValidBuiltin =
    rawValue === 'builtin_agent' || rawValue.startsWith('builtin_agent:');
  const isValidGemini =
    effectiveMode === 'video'
      ? rawValue === 'default' ||
        rawValue === 'gemini' ||
        rawValue === 'gemini:gemini-omni-1.2-flash'
      : rawValue === 'default' ||
        rawValue === 'gemini' ||
        rawValue === 'gemini:gemini-2.5-flash' ||
        rawValue === 'gemini:gemini-2.5-pro' ||
        rawValue === 'gemini:gemini-4-hydrogen' ||
        rawValue === 'gemini:gemini-4-neon' ||
        rawValue === 'gemini:gemini-4-carbon' ||
        rawValue === 'gemini:gemini-3.5-flash-lite';
  const selectValue =
    isValidExternal || isValidGemini || (effectiveMode === 'text' && isValidBuiltin)
      ? rawValue
      : 'default';

  const isOverridden = selectValue !== 'default';

  if (effectiveMode === 'video') {
    const defaultVideoModel = settings.videoModel || 'gemini-omni-1.2-flash';
    const resolvedVideo = resolveVideoProviderSelection(settings, selectValue);

    return (
      <div className={`flex items-center gap-2 ${compact ? '' : 'flex-wrap'}`}>
        {label && (
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
            {label}
          </span>
        )}
        <div className="relative inline-flex items-center">
          <Cpu className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
          <select
            aria-label={label || 'Pilih Provider Video AI'}
            value={selectValue}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
            title={`Menggunakan ${resolvedVideo.label} untuk generate video`}
            className={`rounded-lg border pl-8 pr-3 text-xs font-medium focus:border-rose-500 focus:outline-none disabled:opacity-60 ${
              compact ? 'py-1.5 max-w-[240px]' : 'py-2 max-w-[270px]'
            } ${
              isOverridden
                ? 'border-rose-300 bg-rose-50/70 text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200'
                : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            <option value="default">Default Video ({defaultVideoModel})</option>
            <optgroup label="Gemini Video Bawaan">
              <option value="gemini:gemini-omni-1.2-flash">
                Gemini Omni Flash (gemini-omni-1.2-flash)
              </option>
            </optgroup>
            {enabledExternals.length > 0 && (
              <optgroup label="API AI Eksternal Tersimpan">
                {enabledExternals.map((prov) => (
                  <option key={prov.id} value={prov.id}>
                    {prov.name} · {prov.modelId}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
      </div>
    );
  }

  const globalLabel = getGlobalProviderLabel(settings);
  const effective = resolveEffectiveSettings(settings, taskKey, selectValue);
  const activeModeId = effective.activeTextProviderId || 'builtin_agent';
  const smartEnabled = settings.autoSmartTaskRouting !== false;
  const smartRec = taskKey && smartEnabled ? getSmartTaskRecommendation(taskKey, settings) : undefined;
  const smartModelPreview =
    smartRec && (activeModeId === 'gemini' || activeModeId === 'builtin_agent')
      ? activeModeId === 'builtin_agent'
        ? smartRec.builtinModel || settings.builtinAgentModel || smartRec.geminiModel
        : smartRec.geminiModel
      : null;

  return (
    <div className={`flex items-center gap-2 ${compact ? '' : 'flex-wrap'}`}>
      {label && (
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
          {label}
        </span>
      )}
      <div className="relative inline-flex items-center">
        <Cpu className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
        <select
          aria-label={label || 'Pilih Provider AI'}
          value={selectValue}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          title={
            !isOverridden && smartRec
              ? `Cerdas Tugas (${smartRec.tierLabel}): ${smartRec.reason}`
              : activeModeId === 'builtin_agent'
                ? 'Menggunakan AI Agent Bawaan server untuk tugas ini'
                : activeModeId !== 'gemini'
                  ? 'Menggunakan provider eksternal untuk tugas ini'
                  : `Menggunakan Gemini (${effective.textModel})`
          }
          className={`rounded-lg border pl-8 pr-3 text-xs font-medium focus:border-rose-500 focus:outline-none disabled:opacity-60 ${
            compact ? 'py-1.5 max-w-[230px]' : 'py-2 max-w-[260px]'
          } ${
            isOverridden
              ? 'border-rose-300 bg-rose-50/70 text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200'
              : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
          }`}
        >
          <option value="default">
            {smartModelPreview
              ? `Otomatis Cerdas · ${smartModelPreview}`
              : `Default Global (${globalLabel})`}
          </option>
          <optgroup label="AI Agent Bawaan">
            <option value="builtin_agent">
              AI Agent Bawaan ({settings.builtinAgentModel || 'Otomatis Server'})
            </option>
            {(settings.builtinAvailableModels || []).map((modelName) => (
              <option key={`builtin_agent:${modelName}`} value={`builtin_agent:${modelName}`}>
                AI Agent · {modelName}
              </option>
            ))}
          </optgroup>
          <optgroup label="Gemini Bawaan">
            <option value="gemini:gemini-4-hydrogen">Gemini 4 Hydrogen (Standar)</option>
            <option value="gemini:gemini-4-neon">Gemini 4 Neon (PLUS)</option>
            <option value="gemini:gemini-4-carbon">Gemini 4 Carbon (PRO)</option>
            <option value="gemini:gemini-3.5-flash-lite">Gemini 3.5 Flash Lite</option>
            <option value="gemini:gemini-2.5-flash">Gemini 2.5 Flash</option>
            <option value="gemini:gemini-2.5-pro">Gemini 2.5 Pro</option>
          </optgroup>
          {enabledExternals.length > 0 && (
            <optgroup label="API AI Eksternal Tersimpan">
              {enabledExternals.map((prov) => (
                <option key={prov.id} value={prov.id}>
                  {prov.name} · {prov.modelId}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </div>
    </div>
  );
}
