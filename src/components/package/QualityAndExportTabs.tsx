import { useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileArchive,
  FileText,
  History,
  Loader2,
  Repeat,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { AppSettings, ChannelProfile, VideoPackage } from '../../types';
import { geminiService } from '../../services/geminiService';
import { exportService, triggerBlobDownload } from '../../services/exportService';
import { generatePackageMarkdown, generateShotlistCsv } from '../../utils/exportFormatters';
import { youtubeServiceStub } from '../../services/youtubeServiceStub';
import { withTaskProviderOverride } from '../../utils/aiProviderResolution';
import { AiProviderSelector } from '../AiProviderSelector';
import {
  Mp4VideoAssembler,
  type RenderedMp4State,
} from './Mp4VideoAssembler';

interface QualityAndExportTabsProps {
  tab: 'quality' | 'export';
  pkg: VideoPackage;
  channel: ChannelProfile;
  settings: AppSettings;
  renderedMp4?: RenderedMp4State | null;
  onRenderedMp4?: (next: RenderedMp4State | null) => void;
  onUpdateSettings?: (next: AppSettings) => void;
  onUpdatePackage: (next: VideoPackage) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export function QualityAndExportTabs({
  tab,
  pkg,
  channel,
  settings,
  renderedMp4 = null,
  onRenderedMp4,
  onUpdateSettings,
  onUpdatePackage,
  onNotify,
}: QualityAndExportTabsProps) {
  const [loadingFact, setLoadingFact] = useState(false);
  const [loadingRisk, setLoadingRisk] = useState(false);
  const [loadingRepurpose, setLoadingRepurpose] = useState(false);
  const [repurposeResult, setRepurposeResult] = useState<{
    direction: string;
    ideas: Array<{ title: string; timestampRange: string; hook: string; shortScript: string }>;
  } | null>(null);
  const [versionLabel, setVersionLabel] = useState('');
  const [zipLoading, setZipLoading] = useState(false);
  const [publishDate, setPublishDate] = useState(() => new Date().toISOString().slice(0, 10));

  const fullScript = pkg.script.segments.map((s) => `[${s.title}]\n${s.narration}`).join('\n\n');

  const handleFactCheck = async () => {
    setLoadingFact(true);
    try {
      const factCheck = await geminiService.factCheckScript(
        fullScript,
        channel.language,
        settings
      );
      onUpdatePackage({ ...pkg, factCheck, updatedAt: new Date().toISOString() });
      onNotify('success', 'Pemeriksaan fakta selesai');
    } catch (err: any) {
      onNotify('error', 'Gagal memeriksa fakta', err?.message);
    } finally {
      setLoadingFact(false);
    }
  };

  const handleRiskCheck = async () => {
    setLoadingRisk(true);
    try {
      const riskCheck = await geminiService.checkPolicyAndRisk(
        channel,
        pkg.selectedTitle,
        fullScript,
        pkg.scenes.map((s) => s.imagePrompt),
        settings
      );
      onUpdatePackage({ ...pkg, riskCheck, updatedAt: new Date().toISOString() });
      onNotify('success', 'Audit kebijakan YouTube selesai');
    } catch (err: any) {
      onNotify('error', 'Gagal memeriksa risiko kebijakan', err?.message);
    } finally {
      setLoadingRisk(false);
    }
  };

  const handleSaveVersion = () => {
    const label = versionLabel.trim() || `Snapshot ${new Date().toLocaleTimeString('id-ID')}`;
    const snap = {
      id: `ver-${Date.now()}`,
      savedAt: new Date().toISOString(),
      label,
      segments: pkg.script.segments,
    };
    onUpdatePackage({
      ...pkg,
      versions: [snap, ...(pkg.versions || [])],
      updatedAt: new Date().toISOString(),
    });
    setVersionLabel('');
    onNotify('success', 'Versi naskah disimpan', label);
  };

  const handleRestoreVersion = (verId: string) => {
    const target = pkg.versions.find((v) => v.id === verId);
    if (!target) return;
    onUpdatePackage({
      ...pkg,
      script: { segments: target.segments },
      updatedAt: new Date().toISOString(),
    });
    onNotify('info', 'Naskah dipulihkan', target.label);
  };

  const handleRepurpose = async () => {
    setLoadingRepurpose(true);
    try {
      const direction = channel.format === 'long' ? 'long_to_shorts' : 'shorts_to_long';
      const res = await geminiService.generateRepurposeIdeas(
        channel,
        pkg.selectedTitle,
        fullScript,
        direction,
        settings
      );
      setRepurposeResult(res);
      onNotify('success', 'Ide repurposing berhasil dibuat');
    } catch (err: any) {
      onNotify('error', 'Gagal membuat ide repurpose', err?.message);
    } finally {
      setLoadingRepurpose(false);
    }
  };

  if (tab === 'quality') {
    return (
      <div className="space-y-6">
        {onUpdateSettings && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Provider AI untuk Audit & Repurpose
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Digunakan untuk audit kebijakan YouTube, repurposing format, dan verifikasi klaim.
              </p>
            </div>
            <AiProviderSelector
              settings={settings}
              taskKey="quality"
              label="Provider Audit & Repurpose:"
              compact
              onChange={(pid) =>
                onUpdateSettings(withTaskProviderOverride(settings, 'quality', pid))
              }
            />
          </div>
        )}
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Pemeriksaan Fakta & Sumber
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Verifikasi klaim angka, tahun, dan pernyataan ilmiah sebelum rekaman.
                </p>
              </div>
              <button
                type="button"
                onClick={handleFactCheck}
                disabled={loadingFact}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
              >
                {loadingFact ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                <span>Cek Fakta</span>
              </button>
            </div>

            {pkg.factCheck ? (
              <div className="space-y-3">
                <p className="rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-700 dark:bg-slate-800/60 dark:text-slate-200">
                  {pkg.factCheck.summary}
                </p>
                <div className="space-y-2">
                  {pkg.factCheck.claims.map((c, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800"
                    >
                      <p className="font-semibold text-slate-900 dark:text-white">{c.claim}</p>
                      <p className="mt-1 text-slate-500 dark:text-slate-400">
                        Status: <strong className="uppercase">{c.status}</strong> · {c.note}
                      </p>
                    </div>
                  ))}
                </div>
                {pkg.factCheck.sources.length > 0 && (
                  <div className="flex flex-wrap gap-3 pt-1">
                    {pkg.factCheck.sources.slice(0, 4).map((s, i) => (
                      <a
                        key={i}
                        href={s.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-sky-600 hover:underline dark:text-sky-400"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span className="max-w-44 truncate">{s.title}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Belum dijalankan. Klik "Cek Fakta" untuk mengaudit klaim naskah Anda.
              </p>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Audit Kebijakan YouTube & AI
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Cek hak cipta, keunikan konten AdSense, dan kebutuhan label konten sintetik.
                </p>
              </div>
              <button
                type="button"
                onClick={handleRiskCheck}
                disabled={loadingRisk}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
              >
                {loadingRisk ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5" />
                )}
                <span>Audit Risiko</span>
              </button>
            </div>

            {pkg.riskCheck ? (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    Risiko Keseluruhan: {pkg.riskCheck.overallRisk.toUpperCase()}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    Skor Keunikan: {pkg.riskCheck.uniquenessScore}/100
                  </span>
                </div>
                <p className="rounded-lg bg-slate-50 p-3 text-slate-700 dark:bg-slate-800/60 dark:text-slate-200">
                  Label Sintetik YouTube:{' '}
                  <strong>
                    {pkg.riskCheck.needsSyntheticDisclosure ? 'Disarankan Aktif' : 'Tidak Wajib'}
                  </strong>{' '}
                  — {pkg.riskCheck.syntheticDisclosureNote}
                </p>
                {pkg.riskCheck.humanTouchSuggestions.length > 0 && (
                  <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                    {pkg.riskCheck.humanTouchSuggestions.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Belum diaudit. Jalankan audit kebijakan sebelum jadwal publikasi.
              </p>
            )}
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="flex items-center gap-2 font-display text-base font-bold text-slate-900 dark:text-white">
              <History className="h-4 w-4 text-slate-500" />
              <span>Riwayat Versi Naskah</span>
            </h3>
            <div className="flex gap-2">
              <input
                type="text"
                value={versionLabel}
                onChange={(e) => setVersionLabel(e.target.value)}
                placeholder="Nama snapshot (mis. Revisi Hook 2)"
                className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <button
                type="button"
                onClick={handleSaveVersion}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
              >
                Simpan Versi
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {(pkg.versions || []).map((v) => (
                <div key={v.id} className="flex items-center justify-between py-2 text-xs">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">{v.label}</p>
                    <p className="text-slate-500 dark:text-slate-400">
                      {new Date(v.savedAt).toLocaleString('id-ID')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRestoreVersion(v.id)}
                    className="font-semibold text-rose-600 hover:underline dark:text-rose-400"
                  >
                    Pulihkan
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 font-display text-base font-bold text-slate-900 dark:text-white">
                <Repeat className="h-4 w-4 text-slate-500" />
                <span>Repurpose Lintas Format</span>
              </h3>
              <button
                type="button"
                onClick={handleRepurpose}
                disabled={loadingRepurpose}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {loadingRepurpose && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {channel.format === 'long' ? 'Ubah ke 3 Ide Shorts' : 'Kembangkan ke Video Panjang'}
                </span>
              </button>
            </div>

            {repurposeResult ? (
              <div className="space-y-2.5">
                {repurposeResult.ideas.map((idea, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800"
                  >
                    <p className="font-bold text-slate-900 dark:text-white">{idea.title}</p>
                    <p className="mt-0.5 text-rose-600 dark:text-rose-400">
                      Hook: {idea.hook} ({idea.timestampRange})
                    </p>
                    <p className="mt-1 text-slate-600 dark:text-slate-300">{idea.shortScript}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Ubah naskah ini menjadi cuplikan Shorts tambahan atau perluasan seri dokumenter.
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  const checklist = [
    { label: 'Judul utama terisi', done: Boolean(pkg.selectedTitle?.trim()) },
    { label: 'Naskah narasi minimal 1 segmen', done: pkg.script.segments.length > 0 },
    { label: 'Metadata SEO & tag tersedia', done: pkg.metadata.tags.length > 0 },
    { label: 'Storyboard adegan siap', done: pkg.scenes.length > 0 },
    { label: 'Subtitle .SRT / .VTT siap', done: Boolean(pkg.subtitles.srt?.trim()) },
  ];

  return (
    <div className="space-y-6">
      {onRenderedMp4 && (
        <Mp4VideoAssembler
          pkg={pkg}
          channel={channel}
          renderedMp4={renderedMp4}
          onRenderedMp4={onRenderedMp4}
          onNotify={onNotify}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Unduh Paket Produksi Lengkap
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Ekspor seluruh naskah, metadata, prompt visual, gambar, video, audio, dan subtitle.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            disabled={zipLoading}
            onClick={async () => {
              setZipLoading(true);
              try {
                await exportService.downloadProductionZip(pkg, channel);
                onNotify('success', 'Paket ZIP diunduh');
              } catch (err: any) {
                onNotify('error', 'Gagal membuat ZIP', err?.message);
              } finally {
                setZipLoading(false);
              }
            }}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
          >
            {zipLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FileArchive className="h-4 w-4" />
            )}
            <span>Unduh ZIP Lengkap</span>
          </button>

          <button
            type="button"
            onClick={() => exportService.downloadProductionPdf(pkg, channel)}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
          >
            <FileText className="h-4 w-4" />
            <span>Unduh Naskah & Storyboard PDF</span>
          </button>

          <button
            type="button"
            onClick={() =>
              triggerBlobDownload(
                new Blob([generatePackageMarkdown(pkg, channel)], { type: 'text/markdown' }),
                'paket-video.md'
              )
            }
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="h-4 w-4" />
            <span>Ekspor Markdown (.MD)</span>
          </button>

          <button
            type="button"
            onClick={() =>
              triggerBlobDownload(
                new Blob([generateShotlistCsv(pkg)], { type: 'text/csv' }),
                'shotlist-adegan.csv'
              )
            }
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="h-4 w-4" />
            <span>Ekspor Shotlist (.CSV)</span>
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Daftar Periksa Siap Upload YouTube
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Validasi kelengkapan aset dan unduh draf konfigurasi upload YouTube Studio.
          </p>
        </div>

        <ul className="space-y-2 text-xs">
          {checklist.map((item, idx) => (
            <li key={idx} className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
              <CheckCircle2
                className={`h-4 w-4 shrink-0 ${
                  item.done ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-300 dark:text-slate-600'
                }`}
              />
              <span>{item.label}</span>
            </li>
          ))}
        </ul>

        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
          <input
            type="date"
            value={publishDate}
            onChange={(e) => setPublishDate(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
          <button
            type="button"
            onClick={() => {
              const payload = {
                adapterStatus: youtubeServiceStub.getChannelStatusLabel(),
                publishAt: `${publishDate}T19:00:00+07:00`,
                snippet: {
                  title: pkg.selectedTitle,
                  description: pkg.metadata.description,
                  tags: pkg.metadata.tags,
                },
                status: {
                  privacyStatus: 'private',
                  selfDeclaredMadeForKids: false,
                },
              };
              triggerBlobDownload(
                new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
                'youtube-upload-payload.json'
              );
              onNotify('success', 'Payload Upload YouTube Disiapkan');
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Unduh Payload Upload JSON</span>
          </button>
        </div>
      </div>
      </div>
    </div>
  );
}
