export function splitSpeechSentences(text: string, maxChars = 220): string[] {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const sentences = clean.split(/(?<=[.!?。\n])\s+/);
  const chunks: string[] = [];

  for (const rawSent of sentences) {
    const sent = rawSent.trim();
    if (!sent) continue;
    if (sent.length <= maxChars) {
      chunks.push(sent);
      continue;
    }

    const clauses = sent.split(/(?<=[,;:])\s+/);
    let current = '';
    for (const rawClause of clauses) {
      const clause = rawClause.trim();
      if (!clause) continue;
      if (clause.length > maxChars) {
        if (current) {
          chunks.push(current);
          current = '';
        }
        const words = clause.split(' ');
        let buf = '';
        for (const w of words) {
          if (!w) continue;
          const candidate = buf ? `${buf} ${w}` : w;
          if (candidate.length <= maxChars) {
            buf = candidate;
          } else {
            if (buf) chunks.push(buf);
            buf = w.slice(0, maxChars);
          }
        }
        if (buf) chunks.push(buf);
      } else {
        const candidate = current ? `${current} ${clause}` : clause;
        if (candidate.length <= maxChars) {
          current = candidate;
        } else {
          if (current) chunks.push(current);
          current = clause;
        }
      }
    }
    if (current) chunks.push(current);
  }

  return chunks;
}

export function concatFloat32WithSilence(
  chunks: Float32Array[],
  sampleRate = 24000,
  silenceSec = 0.12
): Float32Array {
  const valid = chunks.filter((c) => c && c.length > 0);
  if (valid.length === 0) return new Float32Array(0);
  if (valid.length === 1) return valid[0];

  const pauseSamples = Math.max(0, Math.round(sampleRate * silenceSec));
  const totalLen =
    valid.reduce((acc, c) => acc + c.length, 0) + pauseSamples * (valid.length - 1);
  const out = new Float32Array(totalLen);

  let offset = 0;
  for (let i = 0; i < valid.length; i++) {
    out.set(valid[i], offset);
    offset += valid[i].length;
    if (i < valid.length - 1) {
      offset += pauseSamples;
    }
  }
  return out;
}

export function encodeFloat32PcmToWavBytes(
  samples: Float32Array,
  sampleRate = 24000
): Uint8Array {
  const safeRate = Math.max(8000, Math.round(sampleRate || 24000));
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, safeRate, true);
  view.setUint32(28, safeRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i] || 0));
    view.setInt16(44 + i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }

  return new Uint8Array(buffer);
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function encodeFloat32PcmToWavDataUrl(
  chunks: Float32Array[],
  sampleRate = 24000,
  silenceSec = 0.12
): string {
  const merged = concatFloat32WithSilence(chunks, sampleRate, silenceSec);
  const wavBytes = encodeFloat32PcmToWavBytes(merged, sampleRate);
  return `data:audio/wav;base64,${uint8ArrayToBase64(wavBytes)}`;
}
