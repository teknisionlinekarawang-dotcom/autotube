#!/usr/bin/env python3
"""
Python Text-to-Speech (TTS) Engine untuk AutoTube Studio.
Menggunakan Python 3 standard library + FFmpeg untuk memecah teks naskah panjang,
mengambil sintesis suara per kalimat, menggabungkan segmen audio, menerapkan profil
suara & tempo, dan menghasilkan file PCM WAV standar siap putar/unduh.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
from typing import List


VOICE_PITCH_FACTOR = {
    "Kore": 1.04,
    "Zephyr": 1.02,
    "Puck": 1.07,
    "Charon": 0.92,
    "Fenrir": 0.89,
}

SPEED_ATEMPO = {
    "lambat": 0.86,
    "normal": 1.0,
    "cepat": 1.18,
}

SUPPORTED_LANGS = {
    "id": "id",
    "en": "en",
    "ms": "ms",
    "ar": "ar",
    "ja": "ja",
    "ko": "ko",
    "es": "es",
    "fr": "fr",
    "de": "de",
}


def split_text_chunks(text: str, max_chars: int = 180) -> List[str]:
    clean = re.sub(r"\s+", " ", text or "").strip()
    if not clean:
        return []

    sentences = re.split(r"(?<=[.!?。\n])\s+", clean)
    chunks: List[str] = []

    for sent in sentences:
        sent = sent.strip()
        if not sent:
            continue
        if len(sent) <= max_chars:
            chunks.append(sent)
            continue

        # Split long sentences by comma/semicolon first, then words
        parts = re.split(r"(?<=[,;:])\s+", sent)
        current = ""
        for part in parts:
            part = part.strip()
            if not part:
                continue
            if len(part) > max_chars:
                if current:
                    chunks.append(current)
                    current = ""
                words = part.split(" ")
                buf = ""
                for w in words:
                    if not w:
                        continue
                    candidate = f"{buf} {w}".strip() if buf else w
                    if len(candidate) <= max_chars:
                        buf = candidate
                    else:
                        if buf:
                            chunks.append(buf)
                        buf = w[:max_chars]
                if buf:
                    chunks.append(buf)
            else:
                candidate = f"{current} {part}".strip() if current else part
                if len(candidate) <= max_chars:
                    current = candidate
                else:
                    if current:
                        chunks.append(current)
                    current = part
        if current:
            chunks.append(current)

    return chunks


def fetch_tts_chunk(chunk: str, lang: str, out_mp3_path: str) -> None:
    encoded = urllib.parse.quote(chunk)
    url = (
        f"https://translate.googleapis.com/translate_tts"
        f"?ie=UTF-8&client=tw-ob&tl={urllib.parse.quote(lang)}&q={encoded}"
    )
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": (
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
            ),
            "Referer": "https://translate.google.com/",
        },
    )
    last_err = None
    for _ in range(3):
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                if resp.status != 200:
                    raise RuntimeError(f"HTTP {resp.status} dari layanan suara Python TTS")
                data = resp.read()
                if not data or len(data) < 128:
                    raise RuntimeError("Data audio Python TTS terlalu pendek/kosong")
                with open(out_mp3_path, "wb") as f:
                    f.write(data)
                return
        except Exception as exc:  # noqa: BLE001
            last_err = exc
    raise RuntimeError(f"Gagal mengunduh segmen Python TTS: {last_err}")


def build_atempo_chain(tempo: float) -> str:
    # FFmpeg atempo supports [0.5, 2.0] per filter
    clamped = max(0.55, min(1.85, tempo))
    return f"atempo={clamped:.4f}"


def synthesize_wav(payload: dict) -> dict:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise RuntimeError("FFmpeg tidak ditemukan di server untuk konversi audio Python TTS.")

    text = str(payload.get("text") or "").strip()
    if not text:
        raise ValueError("Teks narasi untuk Python TTS tidak boleh kosong.")

    raw_lang = str(payload.get("lang") or "id").strip().lower()
    lang = SUPPORTED_LANGS.get(raw_lang, "id")
    voice_name = str(payload.get("voiceName") or "Kore").strip()
    speed = str(payload.get("speed") or "normal").strip().lower()
    output_path = str(payload.get("outputPath") or "").strip()
    if not output_path:
        raise ValueError("outputPath wajib diisi.")

    chunks = split_text_chunks(text, max_chars=180)
    if not chunks:
        raise ValueError("Tidak ada teks valid yang dapat dibaca.")

    pitch = VOICE_PITCH_FACTOR.get(voice_name, 1.0)
    speed_factor = SPEED_ATEMPO.get(speed, 1.0)

    with tempfile.TemporaryDirectory(prefix="autotube_pytts_") as tmpdir:
        part_files: List[str] = []
        for idx, chunk in enumerate(chunks):
            mp3_file = os.path.join(tmpdir, f"part_{idx:04d}.mp3")
            fetch_tts_chunk(chunk, lang, mp3_file)
            part_files.append(mp3_file)

        raw_merged = os.path.join(tmpdir, "merged.mp3")
        if len(part_files) == 1:
            shutil.copyfile(part_files[0], raw_merged)
        else:
            concat_txt = os.path.join(tmpdir, "concat.txt")
            with open(concat_txt, "w", encoding="utf-8") as f:
                for p in part_files:
                    escaped = p.replace("'", "'\\''")
                    f.write(f"file '{escaped}'\n")
            concat_proc = subprocess.run(
                [
                    ffmpeg_bin,
                    "-y",
                    "-f",
                    "concat",
                    "-safe",
                    "0",
                    "-i",
                    concat_txt,
                    "-c:a",
                    "libmp3lame",
                    "-b:a",
                    "128k",
                    raw_merged,
                ],
                capture_output=True,
                text=True,
                timeout=120,
            )
            if concat_proc.returncode != 0:
                raise RuntimeError(
                    f"Gagal menggabungkan audio Python TTS: {concat_proc.stderr[-300:]}"
                )

        base_rate = 24000
        filters = []
        if abs(pitch - 1.0) > 0.005:
            shifted_rate = int(round(base_rate * pitch))
            # Shift pitch slightly via asetrate, compensate tempo, resample cleanly back to 24kHz
            compensated_tempo = speed_factor / pitch
            filters.append(f"aresample={base_rate}")
            filters.append(f"asetrate={shifted_rate}")
            filters.append("aresample=24000")
            filters.append(build_atempo_chain(compensated_tempo))
        elif abs(speed_factor - 1.0) > 0.005:
            filters.append(build_atempo_chain(speed_factor))

        cmd = [ffmpeg_bin, "-y", "-i", raw_merged]
        if filters:
            cmd.extend(["-filter:a", ",".join(filters)])
        cmd.extend(
            [
                "-ar",
                "24000",
                "-ac",
                "1",
                "-sample_fmt",
                "s16",
                output_path,
            ]
        )

        wav_proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        if wav_proc.returncode != 0 or not os.path.exists(output_path):
            raise RuntimeError(
                f"FFmpeg gagal mengonversi hasil Python TTS ke WAV: {wav_proc.stderr[-300:]}"
            )

    return {
        "ok": True,
        "chunks": len(chunks),
        "lang": lang,
        "voiceName": voice_name,
        "speed": speed,
        "outputPath": output_path,
    }


def main() -> int:
    try:
        raw_input = sys.stdin.read()
        payload = json.loads(raw_input) if raw_input.strip() else {}
        result = synthesize_wav(payload)
        sys.stdout.write(json.dumps(result))
        return 0
    except Exception as exc:  # noqa: BLE001
        sys.stderr.write(json.dumps({"error": str(exc)}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
