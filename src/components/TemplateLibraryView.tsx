import { useState } from 'react';
import { Copy, Plus, Trash2 } from 'lucide-react';
import type { PromptTemplate } from '../types';

interface TemplateLibraryViewProps {
  templates: PromptTemplate[];
  onSaveTemplates: (next: PromptTemplate[]) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export function TemplateLibraryView({
  templates,
  onSaveTemplates,
  onNotify,
}: TemplateLibraryViewProps) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<PromptTemplate['category']>('prompt');
  const [description, setDescription] = useState('');
  const [content, setContent] = useState('');

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !content.trim()) {
      onNotify('error', 'Data tidak lengkap', 'Nama dan isi template wajib diisi.');
      return;
    }
    const created: PromptTemplate = {
      id: `tpl-${Date.now()}`,
      name: name.trim(),
      category,
      description: description.trim(),
      content: content.trim(),
      createdAt: new Date().toISOString(),
    };
    onSaveTemplates([created, ...templates]);
    setName('');
    setDescription('');
    setContent('');
    onNotify('success', 'Template tersimpan');
  };

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <div className="min-w-0 space-y-4 lg:col-span-7">
        <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
          Library Template Prompt & Struktur Video
        </h2>
        {templates.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            Belum ada template tersimpan.
          </div>
        ) : (
          templates.map((tpl) => (
            <div
              key={tpl.id}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-2 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                    {tpl.category.replace('_', ' ')}
                  </p>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">{tpl.name}</h3>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(tpl.content);
                      onNotify('info', 'Isi template disalin');
                    }}
                    className="rounded p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                    title="Salin"
                  >
                    <Copy className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onSaveTemplates(templates.filter((t) => t.id !== tpl.id))}
                    className="rounded p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    title="Hapus"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {tpl.description && (
                <p className="text-xs text-slate-500 dark:text-slate-400">{tpl.description}</p>
              )}
              <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-xs text-slate-700 dark:bg-slate-800/60 dark:text-slate-200">
                {tpl.content}
              </pre>
            </div>
          ))
        )}
      </div>

      <form
        onSubmit={handleAdd}
        className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 h-fit dark:border-slate-800 dark:bg-slate-900"
      >
        <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
          Tambah Template Baru
        </h3>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nama template"
          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as PromptTemplate['category'])}
          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        >
          <option value="prompt">Prompt Visual / Style Bible</option>
          <option value="gaya_naskah">Gaya Narasi</option>
          <option value="struktur_video">Struktur Babak Video</option>
        </select>
        <input
          type="text"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Deskripsi singkat kegunaan"
          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
        <textarea
          rows={5}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Isi prompt atau struktur naskah..."
          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
        <button
          type="submit"
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Simpan ke Library</span>
        </button>
      </form>
    </div>
  );
}
