import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import type { ChannelProfile, VideoPackage } from '../types';
import {
  buildVideoAssemblyPlan,
  detectAudioFileExtension,
  detectVideoFileExtension,
  wrapCanvasLines,
  type TimelineSegmentPlan,
  type VideoAssemblyOptions,
  type VideoAssemblyPlan,
} from '../utils/videoAssemblyPlan';

export interface Mp4AssemblyProgress {
  percent: number;
  stage: string;
}

export interface Mp4AssemblyResult {
  blob: Blob;
  url: string;
  sizeBytes: number;
  durationSec: number;
  filename: string;
  plan: VideoAssemblyPlan;
}

let ffmpegSingleton: FFmpeg | null = null;
let ffmpegLoadingPromise: Promise<FFmpeg> | null = null;

async function getLoadedFFmpeg(
  onStatus: (msg: string) => void,
  onLog?: (msg: string) => void
): Promise<FFmpeg> {
  if (ffmpegSingleton && ffmpegSingleton.loaded) {
    return ffmpegSingleton;
  }
  if (ffmpegLoadingPromise) {
    return ffmpegLoadingPromise;
  }

  ffmpegLoadingPromise = (async () => {
    const instance = new FFmpeg();
    if (onLog) {
      instance.on('log', ({ message }) => onLog(message));
    }

    onStatus('Memuat mesin FFmpeg.wasm di browser...');

    try {
      const coreURL = await toBlobURL('/ffmpeg/ffmpeg-core.js', 'text/javascript');
      const wasmURL = await toBlobURL('/ffmpeg/ffmpeg-core.wasm', 'application/wasm');
      await instance.load({ coreURL, wasmURL });
    } catch {
      const cdnBase = 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm';
      const coreURL = await toBlobURL(`${cdnBase}/ffmpeg-core.js`, 'text/javascript');
      const wasmURL = await toBlobURL(`${cdnBase}/ffmpeg-core.wasm`, 'application/wasm');
      await instance.load({ coreURL, wasmURL });
    }

    ffmpegSingleton = instance;
    return instance;
  })();

  try {
    return await ffmpegLoadingPromise;
  } catch (err) {
    ffmpegSingleton = null;
    throw err;
  } finally {
    ffmpegLoadingPromise = null;
  }
}

function resetFFmpegSingleton() {
  try {
    ffmpegSingleton?.terminate();
  } catch {
    // ignore
  }
  ffmpegSingleton = null;
  ffmpegLoadingPromise = null;
}

async function safeDelete(ffmpeg: FFmpeg, path: string) {
  try {
    await ffmpeg.deleteFile(path);
  } catch {
    // ignore missing file
  }
}

async function measureAudioDurationSec(url?: string): Promise<number | undefined> {
  if (!url) return undefined;
  return new Promise((resolve) => {
    const audio = new Audio();
    let settled = false;
    const finish = (val?: number) => {
      if (settled) return;
      settled = true;
      audio.src = '';
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(undefined), 3000);
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : undefined;
      finish(dur);
    };
    audio.onerror = () => {
      window.clearTimeout(timer);
      finish(undefined);
    };
    audio.src = url;
  });
}

async function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  // Fetch remote URLs as blob first when possible to avoid canvas CORS tainting
  let objectUrl: string | null = null;
  let finalSrc = src;

  if (!src.startsWith('data:') && !src.startsWith('blob:')) {
    try {
      const resp = await fetch(src);
      if (resp.ok) {
        const blob = await resp.blob();
        objectUrl = URL.createObjectURL(blob);
        finalSrc = objectUrl;
      }
    } catch {
      // Fall back to direct img load
    }
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      resolve(null);
    };
    img.src = finalSrc;
  });
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  width: number,
  height: number
) {
  const iw = img.naturalWidth || img.width || width;
  const ih = img.naturalHeight || img.height || height;
  const scale = Math.max(width / iw, height / ih);
  const drawW = iw * scale;
  const drawH = ih * scale;
  const dx = (width - drawW) / 2;
  const dy = (height - drawH) / 2;
  ctx.drawImage(img, dx, dy, drawW, drawH);
}

function drawSubtitleOverlay(
  ctx: CanvasRenderingContext2D,
  narration: string,
  width: number,
  height: number
) {
  const isPortrait = height > width;
  const fontSize = isPortrait ? Math.round(width * 0.042) : Math.round(height * 0.036);
  const maxChars = isPortrait ? 30 : 54;
  const lines = wrapCanvasLines(narration, maxChars, 3);
  if (lines.length === 0) return;

  const lineHeight = Math.round(fontSize * 1.35);
  const paddingX = Math.round(width * 0.04);
  const paddingY = Math.round(fontSize * 0.65);
  const boxH = lines.length * lineHeight + paddingY * 2;
  const marginBottom = isPortrait ? Math.round(height * 0.08) : Math.round(height * 0.055);
  const boxW = Math.min(width - Math.round(width * 0.08), Math.round(width * 0.88));
  const boxX = Math.round((width - boxW) / 2);
  const boxY = height - marginBottom - boxH;

  ctx.save();
  ctx.fillStyle = 'rgba(2, 6, 23, 0.78)';
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxW, boxH, 14);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.font = `600 ${fontSize}px "Inter", "Segoe UI", system-ui, sans-serif`;
  ctx.fillStyle = '#F8FAFC';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  lines.forEach((line, idx) => {
    const y = boxY + paddingY + lineHeight * idx + lineHeight / 2;
    ctx.fillText(line, width / 2, y, boxW - paddingX);
  });
  ctx.restore();
}

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (!blob) throw new Error('Gagal mengonversi frame canvas ke PNG.');
  return new Uint8Array(await blob.arrayBuffer());
}

async function renderSceneFramePng(
  segment: TimelineSegmentPlan,
  plan: VideoAssemblyPlan
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = plan.width;
  canvas.height = plan.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D tidak didukung di browser ini.');

  const grad = ctx.createLinearGradient(0, 0, plan.width, plan.height);
  grad.addColorStop(0, '#071526');
  grad.addColorStop(1, '#111c33');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, plan.width, plan.height);

  const loadedImg = segment.imageUrl ? await loadImageElement(segment.imageUrl) : null;
  if (loadedImg) {
    drawCoverImage(ctx, loadedImg, plan.width, plan.height);
  } else {
    // Editorial visual card fallback when scene image hasn't been generated yet
    const isPortrait = plan.height > plan.width;
    const padX = Math.round(plan.width * 0.1);
    ctx.fillStyle = '#E11D48';
    ctx.fillRect(padX, Math.round(plan.height * 0.24), 56, 5);

    const badgeSize = isPortrait ? 20 : 22;
    ctx.font = `700 ${badgeSize}px monospace`;
    ctx.fillStyle = '#38BDF8';
    ctx.textAlign = 'left';
    ctx.fillText(
      `ADEGAN ${segment.index} · ${plan.title.slice(0, 36)}`,
      padX,
      Math.round(plan.height * 0.31)
    );

    const descText = segment.description || segment.narration || plan.title;
    const titleSize = isPortrait ? 32 : 38;
    const descLines = wrapCanvasLines(descText, isPortrait ? 24 : 38, 4);
    ctx.font = `700 ${titleSize}px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = '#F8FAFC';
    descLines.forEach((line, idx) => {
      ctx.fillText(
        line,
        padX,
        Math.round(plan.height * 0.39) + idx * Math.round(titleSize * 1.35)
      );
    });
  }

  if (plan.burnSubtitles && segment.narration) {
    drawSubtitleOverlay(ctx, segment.narration, plan.width, plan.height);
  }

  return canvasToPngBytes(canvas);
}

async function renderSubtitleOverlayPng(
  narration: string,
  width: number,
  height: number
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D tidak didukung.');
  ctx.clearRect(0, 0, width, height);
  drawSubtitleOverlay(ctx, narration, width, height);
  return canvasToPngBytes(canvas);
}

async function runExecOrThrow(
  ffmpeg: FFmpeg,
  args: string[],
  recentLogs: string[],
  stepLabel: string
) {
  const exitCode = await ffmpeg.exec(args);
  if (exitCode !== 0) {
    const tail = recentLogs.slice(-5).join(' | ');
    throw new Error(
      `Proses FFmpeg gagal pada tahap "${stepLabel}" (kode ${exitCode}). ${tail}`
    );
  }
}

export async function assemblePackageToMp4(params: {
  pkg: VideoPackage;
  channel?: ChannelProfile;
  options: VideoAssemblyOptions;
  signal?: AbortSignal;
  onProgress?: (progress: Mp4AssemblyProgress) => void;
}): Promise<Mp4AssemblyResult> {
  const { pkg, channel, options, signal, onProgress } = params;

  const checkAborted = () => {
    if (signal?.aborted) {
      resetFFmpegSingleton();
      throw new DOMException('Proses render MP4 dibatalkan oleh pengguna.', 'AbortError');
    }
  };

  onProgress?.({ percent: 4, stage: 'Mengukur durasi audio & menyusun timeline video...' });
  checkAborted();

  const [fullAudioDurationSec, sceneAudioDurationsSec] = await Promise.all([
    pkg.audio?.fullAudioUrl ? measureAudioDurationSec(pkg.audio.fullAudioUrl) : Promise.resolve(undefined),
    Promise.all(
      (pkg.scenes || []).map((s) =>
        s.audioUrl ? measureAudioDurationSec(s.audioUrl) : Promise.resolve(undefined)
      )
    ),
  ]);

  checkAborted();

  const plan = buildVideoAssemblyPlan(pkg, channel, options, {
    fullAudioDurationSec,
    sceneAudioDurationsSec,
  });

  const recentLogs: string[] = [];
  const ffmpeg = await getLoadedFFmpeg(
    (stage) => onProgress?.({ percent: 10, stage }),
    (msg) => {
      recentLogs.push(msg);
      if (recentLogs.length > 30) recentLogs.shift();
    }
  );

  checkAborted();

  const tempFilesToClean = new Set<string>();
  const registerTemp = (name: string) => {
    tempFilesToClean.add(name);
    return name;
  };

  try {
    const segmentFiles: string[] = [];
    const totalSegs = plan.segments.length;

    for (let i = 0; i < totalSegs; i++) {
      checkAborted();
      const seg = plan.segments[i];
      const basePct = 14 + Math.round((i / totalSegs) * 58);
      onProgress?.({
        percent: basePct,
        stage: `Merender adegan ${i + 1} dari ${totalSegs} (${seg.durationSec.toFixed(1)} dtk)...`,
      });

      const outSegFile = registerTemp(`seg_${i}.mp4`);
      const durStr = seg.durationSec.toFixed(2);
      const scaleFilter = `scale=${plan.width}:${plan.height}:force_original_aspect_ratio=decrease,pad=${plan.width}:${plan.height}:(ow-iw)/2:(oh-ih)/2:color=#071526,setsar=1,fps=24`;

      let renderedFromVideoClip = false;
      if (seg.videoUrl) {
        try {
          const vidExt = detectVideoFileExtension(seg.videoUrl, 'mp4');
          const rawVidFile = registerTemp(`raw_vid_${i}.${vidExt}`);
          const vidBytes = await fetchFile(seg.videoUrl);
          if (vidBytes.byteLength > 0) {
            await ffmpeg.writeFile(rawVidFile, vidBytes);

            if (plan.burnSubtitles && seg.narration) {
              const subFile = registerTemp(`sub_${i}.png`);
              const subBytes = await renderSubtitleOverlayPng(
                seg.narration,
                plan.width,
                plan.height
              );
              await ffmpeg.writeFile(subFile, subBytes);

              await runExecOrThrow(
                ffmpeg,
                [
                  '-stream_loop',
                  '-1',
                  '-t',
                  durStr,
                  '-i',
                  rawVidFile,
                  '-i',
                  subFile,
                  '-filter_complex',
                  `[0:v]${scaleFilter},format=rgba[bg];[bg][1:v]overlay=0:0,format=yuv420p[v]`,
                  '-map',
                  '[v]',
                  '-an',
                  '-c:v',
                  'libx264',
                  '-preset',
                  'ultrafast',
                  '-crf',
                  '24',
                  '-t',
                  durStr,
                  outSegFile,
                ],
                recentLogs,
                `Klip Video Scene ${i + 1}`
              );
              await safeDelete(ffmpeg, subFile);
            } else {
              await runExecOrThrow(
                ffmpeg,
                [
                  '-stream_loop',
                  '-1',
                  '-t',
                  durStr,
                  '-i',
                  rawVidFile,
                  '-vf',
                  `${scaleFilter},format=yuv420p`,
                  '-an',
                  '-c:v',
                  'libx264',
                  '-preset',
                  'ultrafast',
                  '-crf',
                  '24',
                  '-t',
                  durStr,
                  outSegFile,
                ],
                recentLogs,
                `Klip Video Scene ${i + 1}`
              );
            }

            await safeDelete(ffmpeg, rawVidFile);
            renderedFromVideoClip = true;
          }
        } catch (clipErr) {
          if (signal?.aborted) throw clipErr;
          renderedFromVideoClip = false;
        }
      }

      if (!renderedFromVideoClip) {
        const frameFile = registerTemp(`frame_${i}.png`);
        const frameBytes = await renderSceneFramePng(seg, plan);
        await ffmpeg.writeFile(frameFile, frameBytes);

        await runExecOrThrow(
          ffmpeg,
          [
            '-loop',
            '1',
            '-t',
            durStr,
            '-i',
            frameFile,
            '-vf',
            'fps=24,format=yuv420p',
            '-c:v',
            'libx264',
            '-preset',
            'ultrafast',
            '-crf',
            '24',
            '-t',
            durStr,
            '-an',
            outSegFile,
          ],
          recentLogs,
          `Frame Visual Scene ${i + 1}`
        );

        await safeDelete(ffmpeg, frameFile);
      }

      segmentFiles.push(outSegFile);
    }

    checkAborted();
    onProgress?.({ percent: 75, stage: 'Menyatukan seluruh adegan menjadi video...' });

    const concatTxt = registerTemp('concat.txt');
    const concatContent = segmentFiles.map((f) => `file '${f}'`).join('\n');
    await ffmpeg.writeFile(concatTxt, new TextEncoder().encode(concatContent));

    const videoMerged = registerTemp('video_merged.mp4');
    await runExecOrThrow(
      ffmpeg,
      ['-f', 'concat', '-safe', '0', '-i', concatTxt, '-c', 'copy', videoMerged],
      recentLogs,
      'Penggabungan Adegan'
    );

    await safeDelete(ffmpeg, concatTxt);
    for (const sf of segmentFiles) {
      await safeDelete(ffmpeg, sf);
    }

    checkAborted();

    // Prepare Voice-Over track
    let voiceInputFile: string | null = null;
    if (plan.resolvedAudioMode === 'full' && pkg.audio?.fullAudioUrl) {
      onProgress?.({ percent: 82, stage: 'Menyiapkan trek voice-over penuh...' });
      const ext = detectAudioFileExtension(pkg.audio.fullAudioUrl, 'wav');
      voiceInputFile = registerTemp(`voice_full.${ext}`);
      await ffmpeg.writeFile(voiceInputFile, await fetchFile(pkg.audio.fullAudioUrl));
    } else if (plan.resolvedAudioMode === 'per_scene') {
      onProgress?.({ percent: 82, stage: 'Menyusun audio voice-over per adegan...' });
      const audSegFiles: string[] = [];
      for (let i = 0; i < plan.segments.length; i++) {
        checkAborted();
        const seg = plan.segments[i];
        const durStr = seg.durationSec.toFixed(2);
        const normAudFile = registerTemp(`scene_aud_${i}.wav`);

        if (seg.audioUrl) {
          const ext = detectAudioFileExtension(seg.audioUrl, 'wav');
          const rawAud = registerTemp(`raw_aud_${i}.${ext}`);
          await ffmpeg.writeFile(rawAud, await fetchFile(seg.audioUrl));
          await runExecOrThrow(
            ffmpeg,
            [
              '-i',
              rawAud,
              '-af',
              'apad',
              '-t',
              durStr,
              '-ar',
              '44100',
              '-ac',
              '2',
              '-c:a',
              'pcm_s16le',
              normAudFile,
            ],
            recentLogs,
            `Normalisasi Audio Scene ${i + 1}`
          );
          await safeDelete(ffmpeg, rawAud);
        } else {
          await runExecOrThrow(
            ffmpeg,
            [
              '-f',
              'lavfi',
              '-t',
              durStr,
              '-i',
              'anullsrc=r=44100:cl=stereo',
              '-c:a',
              'pcm_s16le',
              normAudFile,
            ],
            recentLogs,
            `Audio Sunyi Scene ${i + 1}`
          );
        }
        audSegFiles.push(normAudFile);
      }

      const audConcatTxt = registerTemp('aud_concat.txt');
      await ffmpeg.writeFile(
        audConcatTxt,
        new TextEncoder().encode(audSegFiles.map((f) => `file '${f}'`).join('\n'))
      );
      voiceInputFile = registerTemp('voice_merged.wav');
      await runExecOrThrow(
        ffmpeg,
        ['-f', 'concat', '-safe', '0', '-i', audConcatTxt, '-c', 'copy', voiceInputFile],
        recentLogs,
        'Penggabungan Audio Per-Scene'
      );
      await safeDelete(ffmpeg, audConcatTxt);
      for (const af of audSegFiles) {
        await safeDelete(ffmpeg, af);
      }
    }

    checkAborted();

    let bgmInputFile: string | null = null;
    if (plan.includeBgm && pkg.audio?.bgmAudioUrl) {
      const ext = detectAudioFileExtension(pkg.audio.bgmAudioUrl, 'mp3');
      bgmInputFile = registerTemp(`bgm_input.${ext}`);
      await ffmpeg.writeFile(bgmInputFile, await fetchFile(pkg.audio.bgmAudioUrl));
    }

    onProgress?.({
      percent: 90,
      stage: 'Menggabungkan video, voice-over, & musik menjadi MP4...',
    });

    const outputMp4 = registerTemp('output.mp4');

    if (voiceInputFile && bgmInputFile) {
      await runExecOrThrow(
        ffmpeg,
        [
          '-i',
          videoMerged,
          '-i',
          voiceInputFile,
          '-stream_loop',
          '-1',
          '-i',
          bgmInputFile,
          '-filter_complex',
          `[1:a]aformat=sample_rates=44100:channel_layouts=stereo,apad[vo];[2:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=${plan.bgmVolume.toFixed(2)}[bgm];[vo][bgm]amix=inputs=2:duration=first:dropout_transition=2[a]`,
          '-map',
          '0:v',
          '-map',
          '[a]',
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-shortest',
          '-movflags',
          '+faststart',
          outputMp4,
        ],
        recentLogs,
        'Mux Video + Voice-Over + BGM'
      );
    } else if (voiceInputFile) {
      await runExecOrThrow(
        ffmpeg,
        [
          '-i',
          videoMerged,
          '-i',
          voiceInputFile,
          '-filter_complex',
          '[1:a]aformat=sample_rates=44100:channel_layouts=stereo,apad[a]',
          '-map',
          '0:v',
          '-map',
          '[a]',
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-shortest',
          '-movflags',
          '+faststart',
          outputMp4,
        ],
        recentLogs,
        'Mux Video + Voice-Over'
      );
    } else if (bgmInputFile) {
      await runExecOrThrow(
        ffmpeg,
        [
          '-i',
          videoMerged,
          '-stream_loop',
          '-1',
          '-i',
          bgmInputFile,
          '-filter_complex',
          `[1:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=${Math.max(0.35, plan.bgmVolume).toFixed(2)}[a]`,
          '-map',
          '0:v',
          '-map',
          '[a]',
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-shortest',
          '-movflags',
          '+faststart',
          outputMp4,
        ],
        recentLogs,
        'Mux Video + BGM'
      );
    } else {
      await runExecOrThrow(
        ffmpeg,
        [
          '-i',
          videoMerged,
          '-f',
          'lavfi',
          '-i',
          'anullsrc=r=44100:cl=stereo',
          '-map',
          '0:v',
          '-map',
          '1:a',
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-shortest',
          '-movflags',
          '+faststart',
          outputMp4,
        ],
        recentLogs,
        'Finalisasi MP4'
      );
    }

    checkAborted();
    onProgress?.({ percent: 97, stage: 'Menyiapkan file MP4 untuk diunduh...' });

    const outData = await ffmpeg.readFile(outputMp4);
    const uint8 =
      outData instanceof Uint8Array
        ? new Uint8Array(outData)
        : new TextEncoder().encode(String(outData));
    const blob = new Blob([uint8], { type: 'video/mp4' });
    const url = URL.createObjectURL(blob);

    onProgress?.({ percent: 100, stage: 'Video MP4 siap diunduh!' });

    return {
      blob,
      url,
      sizeBytes: blob.size,
      durationSec: plan.totalDurationSec,
      filename: plan.filename,
      plan,
    };
  } finally {
    if (ffmpegSingleton?.loaded) {
      for (const file of tempFilesToClean) {
        await safeDelete(ffmpeg, file);
      }
    }
  }
}
