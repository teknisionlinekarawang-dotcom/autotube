# AutoTube Studio

Aplikasi perencana dan pembuat paket konten YouTube otomatis harian berbahasa Indonesia yang menghasilkan minimal 1 paket video siap produksi setiap hari menggunakan Google Gemini API (`@google/genai`).

## Fitur Utama

1. **Setup Channel & Style Bible Visual**: Kelola satu atau lebih profil channel (niche, sub-niche, target audiens, gaya konten, format Shorts 9:16 atau Panjang 16:9, voice preset TTS, dan Style Bible yang otomatis disisipkan ke semua prompt visual). Dilengkapi tombol *Bantu isi otomatis dengan AI*.
2. **Kalender Konten & Papan Kanban**: Generate rencana 7 atau 30 hari (1 video/hari) berbasis Google Search grounding dan deteksi duplikasi ide. Mendukung tampilan Kalender Bulanan (drag-and-drop pindah tanggal), Tampilan Daftar, serta Papan Kanban 7 tahap (*Ide → Naskah → Storyboard → Produksi → Review → Terjadwal → Terbit*).
3. **Generator Paket Video Lengkap (10 Tab)**:
   - 8 opsi judul dengan skor CTR & SEO
   - 3 variasi hook 5–15 detik pertama
   - Naskah narasi (*Hook → Isi → CTA*) dengan edit manual, regenerate per bagian, hitung kata, estimasi durasi (±150 kata/menit), serta riwayat versi
   - Metadata SEO YouTube (deskripsi, 10–15 tag, hashtag, chapter, pinned comment) + caption pendek
   - 3 konsep thumbnail A/B/C + generator gambar 16:9 & unduh PNG
   - Storyboard per scene lengkap (image prompt + Style Bible, video prompt Veo/Runway/Kling, negative prompt, B-roll, transisi, SFX, mood musik)
   - Subtitle `.SRT` & `.VTT` tersinkronisasi durasi scene + terjemahan multi-bahasa
4. **Produksi Media**: Gemini TTS audio narasi WAV, generator gambar per scene, preview video slideshow di browser + ekspor WebM (`MediaRecorder` API), serta saran musik latar bebas royalti & catatan auto-ducking.
5. **Ekspor Siap Produksi**: Ekspor paket lengkap `.ZIP` (`script.txt`, `metadata.txt`, `subtitle.srt`, `subtitle.vtt`, `shotlist.csv`, `thumbnail_prompts.txt`, aset gambar/audio, `package.json`), lembar produksi PDF ringkas, salin ke clipboard, dan salin format siap tempel YouTube Studio.
6. **Analitik, Repurposing & Cek Kualitas**: Input performa video & grafik tren (`recharts`), analisis strategi AI, repurposing Panjang ↔ Shorts, *Fact-Check* dengan Google Search grounding, audit risiko hak cipta & keunikan, pengingat label konten AI sintetis, serta Library Template & Backup JSON.

## Cara Menjalankan

1. Pastikan `GEMINI_API_KEY` tersedia di environment (panel Secrets pada AI Studio).
2. Jalankan server pengembangan:
   ```bash
   npm run dev
   ```
3. Buka aplikasi dan klik **"Muat Data Demo (Fakta Unik Dunia)"** di layar awal untuk mencoba seluruh fitur secara instan, atau ikuti wizard 3 langkah untuk membuat channel baru.
