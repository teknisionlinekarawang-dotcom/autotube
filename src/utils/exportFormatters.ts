import type { ChannelProfile, VideoPackage } from '../types';

function csvEscape(val: string | number): string {
  const str = String(val ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateShotlistCsv(pkg: VideoPackage): string {
  const headers = [
    'Scene',
    'Durasi (dtk)',
    'Narasi',
    'Deskripsi Visual',
    'Sudut Kamera',
    'Pencahayaan',
    'Mood',
    'B-Roll',
    'Transisi',
    'SFX',
    'Mood Musik',
    'Prompt Gambar',
    'Prompt Video',
    'Negative Prompt',
    'Rasio',
  ];

  const rows = pkg.scenes.map((s) =>
    [
      s.index,
      s.durationSec,
      s.narration,
      s.description,
      s.camera,
      s.lighting,
      s.mood,
      s.broll,
      s.transition,
      s.sfx,
      s.musicMood,
      s.imagePrompt,
      s.videoPrompt,
      s.negativePrompt,
      s.aspectRatio,
    ]
      .map(csvEscape)
      .join(',')
  );

  return [headers.join(','), ...rows].join('\n');
}

export function generatePackageMarkdown(
  pkg: VideoPackage,
  channel?: ChannelProfile
): string {
  const lines: string[] = [];
  lines.push(`# ${pkg.selectedTitle}`);
  if (channel) {
    lines.push(`**Channel:** ${channel.name} (${channel.format === 'shorts' ? 'Shorts 9:16' : 'Video Panjang 16:9'})`);
  }
  lines.push(`**Diperbarui:** ${new Date(pkg.updatedAt).toLocaleString('id-ID')}`);
  lines.push('');

  lines.push('## 1. Naskah & Narasi');
  pkg.script.segments.forEach((seg, idx) => {
    lines.push(`### ${idx + 1}. [${seg.type.toUpperCase()}] ${seg.title}`);
    lines.push(seg.narration);
    lines.push('');
  });

  lines.push('## 2. Metadata YouTube');
  lines.push(`**Deskripsi:**\n${pkg.metadata.description}\n`);
  lines.push(`**Tags:** ${pkg.metadata.tags.join(', ')}`);
  lines.push(`**Hashtags:** ${pkg.metadata.hashtags.join(' ')}`);
  lines.push(`**Pinned Comment:** ${pkg.metadata.pinnedComment}`);
  lines.push(`**Caption Promosi:** ${pkg.shortCaption}\n`);
  if (pkg.metadata.chapters.length > 0) {
    lines.push('**Chapters:**');
    pkg.metadata.chapters.forEach((c) => lines.push(`- ${c.timestamp} ${c.title}`));
    lines.push('');
  }

  lines.push('## 3. Konsep Thumbnail');
  pkg.thumbnails.forEach((t) => {
    lines.push(`### Varian ${t.variant} — "${t.overlayText}"`);
    lines.push(`- **Komposisi:** ${t.composition}`);
    lines.push(`- **Ekspresi/Objek:** ${t.subjectExpression}`);
    lines.push(`- **Warna:** ${t.colors}`);
    lines.push(`- **Prompt Gambar:** \`${t.imagePrompt}\``);
    lines.push('');
  });

  lines.push('## 4. Storyboard & Prompt Adegan');
  pkg.scenes.forEach((s) => {
    lines.push(`### Scene ${s.index} (${s.durationSec} detik · ${s.aspectRatio})`);
    lines.push(`- **Narasi:** ${s.narration}`);
    lines.push(`- **Visual:** ${s.description}`);
    lines.push(`- **Kamera/Cahaya/Mood:** ${s.camera} | ${s.lighting} | ${s.mood}`);
    lines.push(`- **Prompt Gambar:** \`${s.imagePrompt}\``);
    lines.push(`- **Prompt Video:** \`${s.videoPrompt}\``);
    lines.push(`- **B-Roll / Transisi / SFX:** ${s.broll} | ${s.transition} | ${s.sfx}`);
    lines.push('');
  });

  return lines.join('\n');
}
