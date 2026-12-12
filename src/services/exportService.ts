import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import type { ChannelProfile, VideoPackage } from '../types';
import { generatePackageMarkdown, generateShotlistCsv } from '../utils/exportFormatters';

export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'autotube-paket'
  );
}

async function dataUrlToUint8Array(url: string): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url);
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

export const exportService = {
  async downloadProductionZip(pkg: VideoPackage, channel?: ChannelProfile) {
    const zip = new JSZip();
    const slug = slugify(pkg.selectedTitle);

    const scriptTxt = pkg.script.segments
      .map((s) => `[${s.type.toUpperCase()} - ${s.title}]\n${s.narration}`)
      .join('\n\n');
    zip.file('01-naskah-narasi.txt', scriptTxt);

    const metadataJson = JSON.stringify(
      {
        title: pkg.selectedTitle,
        description: pkg.metadata.description,
        tags: pkg.metadata.tags,
        hashtags: pkg.metadata.hashtags,
        chapters: pkg.metadata.chapters,
        pinnedComment: pkg.metadata.pinnedComment,
        shortCaption: pkg.shortCaption,
      },
      null,
      2
    );
    zip.file('02-metadata-youtube.json', metadataJson);
    zip.file('03-paket-lengkap.md', generatePackageMarkdown(pkg, channel));
    zip.file('04-shotlist-adegan.csv', generateShotlistCsv(pkg));

    const promptsTxt = [
      '=== THUMBNAIL PROMPTS ===',
      ...pkg.thumbnails.map(
        (t) => `[Varian ${t.variant} - "${t.overlayText}"]\n${t.imagePrompt}`
      ),
      '',
      '=== SCENE IMAGE & VIDEO PROMPTS ===',
      ...pkg.scenes.map(
        (s) =>
          `[Scene ${s.index} - ${s.durationSec}s (${s.aspectRatio})]\nIMAGE: ${s.imagePrompt}\nVIDEO: ${s.videoPrompt}\nNEGATIVE: ${s.negativePrompt}`
      ),
    ].join('\n\n');
    zip.file('05-prompts-visual.txt', promptsTxt);

    zip.file('06-subtitle.srt', pkg.subtitles.srt || '');
    zip.file('06-subtitle.vtt', pkg.subtitles.vtt || '');
    if (pkg.subtitles.translatedSrt) {
      zip.file(
        `06-subtitle-${slugify(pkg.subtitles.translatedLanguage || 'terjemahan')}.srt`,
        pkg.subtitles.translatedSrt
      );
    }

    const mediaFolder = zip.folder('media');
    if (mediaFolder) {
      if (pkg.audio?.fullAudioUrl) {
        const bytes = await dataUrlToUint8Array(pkg.audio.fullAudioUrl);
        if (bytes) mediaFolder.file('narasi-penuh.wav', bytes);
      }
      if (pkg.audio?.bgmAudioUrl) {
        const bytes = await dataUrlToUint8Array(pkg.audio.bgmAudioUrl);
        if (bytes) mediaFolder.file('bgm-musik.mp3', bytes);
      }
      for (const t of pkg.thumbnails) {
        if (t.imageUrl) {
          const bytes = await dataUrlToUint8Array(t.imageUrl);
          if (bytes) mediaFolder.file(`thumbnail-${t.variant}.png`, bytes);
        }
      }
      for (const s of pkg.scenes) {
        if (s.imageUrl) {
          const bytes = await dataUrlToUint8Array(s.imageUrl);
          if (bytes) mediaFolder.file(`scene-${s.index}.png`, bytes);
        }
        if (s.videoUrl) {
          const bytes = await dataUrlToUint8Array(s.videoUrl);
          if (bytes) mediaFolder.file(`scene-${s.index}.mp4`, bytes);
        }
        if (s.audioUrl) {
          const bytes = await dataUrlToUint8Array(s.audioUrl);
          if (bytes) mediaFolder.file(`scene-${s.index}.wav`, bytes);
        }
      }
    }

    const blob = await zip.generateAsync({ type: 'blob' });
    triggerBlobDownload(blob, `${slug}-paket-produksi.zip`);
  },

  downloadProductionPdf(pkg: VideoPackage, channel?: ChannelProfile) {
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const margin = 14;
    const maxW = pageWidth - margin * 2;
    let y = 18;

    const addText = (text: string, size = 10, bold = false) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(size);
      const lines = doc.splitTextToSize(text, maxW) as string[];
      for (const line of lines) {
        if (y > 280) {
          doc.addPage();
          y = 18;
        }
        doc.text(line, margin, y);
        y += size * 0.45 + 1.5;
      }
      y += 2;
    };

    addText('AUTOTUBE STUDIO — PAKET PRODUKSI VIDEO', 14, true);
    addText(pkg.selectedTitle, 12, true);
    if (channel) {
      addText(`Channel: ${channel.name} | Format: ${channel.format === 'shorts' ? 'Shorts 9:16' : 'Video Panjang 16:9'}`, 9);
    }

    addText('NASKAH NARASI', 11, true);
    pkg.script.segments.forEach((seg, idx) => {
      addText(`${idx + 1}. [${seg.type.toUpperCase()}] ${seg.title}`, 10, true);
      addText(seg.narration, 9.5);
    });

    addText('METADATA YOUTUBE', 11, true);
    addText(`Deskripsi:\n${pkg.metadata.description}`, 9.5);
    addText(`Tags: ${pkg.metadata.tags.join(', ')}`, 9);
    addText(`Hashtags: ${pkg.metadata.hashtags.join(' ')}`, 9);

    addText('STORYBOARD ADEGAN', 11, true);
    pkg.scenes.forEach((s) => {
      addText(`Scene ${s.index} (${s.durationSec} dtk | ${s.aspectRatio})`, 10, true);
      addText(`Narasi: ${s.narration}`, 9);
      addText(`Visual: ${s.description} | Kamera: ${s.camera}`, 9);
      addText(`Prompt Gambar: ${s.imagePrompt}`, 8.5);
    });

    doc.save(`${slugify(pkg.selectedTitle)}-naskah-storyboard.pdf`);
  },
};
