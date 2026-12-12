import type {
  AppSettings,
  CalendarItem,
  ChannelProfile,
  PerformanceEntry,
  PromptTemplate,
  VideoPackage,
} from '../types';
import { generateSRTFromScenes, generateVTTFromScenes } from './subtitleUtils';

export const DEFAULT_SETTINGS: AppSettings = {
  textModel: 'gemini-4-hydrogen',
  imageModel: 'imagen-4.0-generate-001',
  ttsEngine: 'gemini',
  ttsModel: 'gemini-2.5-flash-preview-tts',
  pythonTtsLang: 'auto',
  videoModel: 'gemini-omni-1.2-flash',
  musicModel: 'lyria-3-clip-preview',
  activeTextProviderId: 'builtin_agent',
  builtinAgentModel: '',
  externalProviders: [],
  taskProviderOverrides: {},
  autoSmartTaskRouting: true,
  enableAutoFallback: true,
  googleAccountPlan: 'standard',
  googleAccountPlanSource: 'default',
  followGoogleAccountPlan: true,
  temperature: 0.7,
  uiLanguage: 'id',
  theme: 'light',
  autoSelectBestTitle: true,
};

function offsetDate(daysFromToday: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function createDemoWorkspace(): {
  channels: ChannelProfile[];
  calendarItems: CalendarItem[];
  packages: VideoPackage[];
  performance: PerformanceEntry[];
  templates: PromptTemplate[];
  settings: AppSettings;
  activeChannelId: string;
} {
  const channelId = 'ch-fakta-sains-id';
  const channel: ChannelProfile = {
    id: channelId,
    name: 'Jejak Semesta ID',
    niche: 'Sains Populer & Misteri Alam',
    subNiche: 'Fenomena Laut Dalam, Antariksa & Sejarah Bumi',
    audience: 'Penonton Indonesia usia 18-35 tahun yang gemar dokumenter visual ringan & fakta mengejutkan',
    language: 'Indonesia',
    styles: ['Edukasi', 'Storytelling', 'Fakta Unik', 'Misteri'],
    format: 'long',
    durationSec: 360,
    tone: 'Dramatis, jelas, dan memancing rasa penasaran',
    styleBible:
      'Ilustrasi editorial flat-vektor modern beresolusi tinggi dengan palet biru laut dalam (#071526), aksen emas amber (#F59E0B), dan cahaya cyan lembut (#38BDF8), kontras dramatis, pencahayaan sinematik rim-light, tanpa teks berantakan.',
    voicePreset: {
      voiceName: 'Kore',
      speakingStyle: 'Narator dokumenter modern yang tegas, hangat, dan penuh penekanan dramatis',
      speed: 'normal',
    },
    createdAt: new Date().toISOString(),
  };

  const pkgId = 'pkg-palung-mariana';
  const item1Id = 'cal-hari-ini';

  const calendarItems: CalendarItem[] = [
    {
      id: item1Id,
      channelId,
      date: offsetDate(0),
      theme: 'Tekanan Ekstrem Dasar Samudra',
      workingTitle: 'Apa yang Terjadi Jika Manusia Menyelam ke Dasar Palung Mariana?',
      pillar: 'Ekspedisi Laut Dalam',
      potentialReason: 'Minat pencarian tinggi untuk topik kedalaman laut dan ketahanan tubuh manusia.',
      potentialScore: 92,
      competition: 'sedang',
      status: 'Produksi',
      packageId: pkgId,
      scheduledTime: '19:00',
      approvedForSchedule: true,
      sources: [
        {
          title: 'NOAA Ocean Exploration — Mariana Trench Facts',
          uri: 'https://oceanexplorer.noaa.gov/',
        },
      ],
    },
    {
      id: 'cal-besok',
      channelId,
      date: offsetDate(1),
      theme: 'Lubang Hitam & Relativitas Waktu',
      workingTitle: 'Mengapa 1 Jam di Dekat Lubang Hitam Bisa Setara 7 Tahun di Bumi?',
      pillar: 'Fisika Kosmos',
      potentialReason: 'Topik dilatasi waktu selalu viral saat dikaitkan dengan film sains populer.',
      potentialScore: 89,
      competition: 'sedang',
      status: 'Naskah',
      scheduledTime: '19:00',
    },
    {
      id: 'cal-lusa',
      channelId,
      date: offsetDate(2),
      theme: 'Sejarah Ekstrem Bumi Purba',
      workingTitle: 'Hujan Tanpa Henti Selama 2 Juta Tahun yang Mengubah Wajah Bumi',
      pillar: 'Sejarah Geologi',
      potentialReason: 'Carnian Pluvial Episode punya daya tarik cerita tinggi dengan persaingan konten lokal rendah.',
      potentialScore: 87,
      competition: 'rendah',
      status: 'Ide',
      scheduledTime: '19:00',
    },
    {
      id: 'cal-h3',
      channelId,
      date: offsetDate(3),
      theme: 'Makhluk Bioluminesens Zona Tengah Malam',
      workingTitle: 'Cara Hewan Laut Dalam Menciptakan Cahaya Sendiri di Kegelapan Abadi',
      pillar: 'Ekspedisi Laut Dalam',
      potentialReason: 'Visual bioluminesens sangat cocok untuk retensi 30 detik pertama.',
      potentialScore: 85,
      competition: 'rendah',
      status: 'Ide',
      scheduledTime: '19:00',
    },
    {
      id: 'cal-h4',
      channelId,
      date: offsetDate(4),
      theme: 'Misi Antariksa Voyager 1',
      workingTitle: 'Pesan Terakhir Voyager 1 dari Jarak 24 Miliar Kilometer di Luar Tata Surya',
      pillar: 'Eksplorasi Antariksa',
      potentialReason: 'Banyak pembaruan berita NASA soal perbaikan sinyal jarak jauh Voyager.',
      potentialScore: 90,
      competition: 'sedang',
      status: 'Storyboard',
      scheduledTime: '19:00',
    },
    {
      id: 'cal-h5',
      channelId,
      date: offsetDate(5),
      theme: 'Arsitektur Alami Gunung Berapi Bawah Laut',
      workingTitle: 'Bagaimana Gunung Api Bawah Laut Melahirkan Pulau Baru dalam Hitungan Minggu?',
      pillar: 'Sejarah Geologi',
      potentialReason: 'Fenomena pulau vulkanik baru kerap masuk trending berita sains.',
      potentialScore: 84,
      competition: 'rendah',
      status: 'Terjadwal',
      scheduledTime: '19:00',
    },
    {
      id: 'cal-h6',
      channelId,
      date: offsetDate(6),
      theme: 'Paradoks Fermi & Sinyal Luar Angkasa',
      workingTitle: 'Jika Alam Semesta Seluas Ini, Di Mana Semua Peradaban Lain Berada?',
      pillar: 'Fisika Kosmos',
      potentialReason: 'Topik klasik evergreen dengan tingkat diskusi komentar tertinggi.',
      potentialScore: 91,
      competition: 'tinggi',
      status: 'Ide',
      scheduledTime: '19:00',
    },
  ];

  const scenes = [
    {
      index: 1,
      durationSec: 12,
      narration:
        'Bayangkan kamu menumpuk 50 pesawat jet tepat di atas kepalamu. Itulah tekanan yang menanti di kedalaman 10.900 meter di Palung Mariana.',
      description:
        'Kapal selam kuning kecil menyorotkan lampu sorot biru menembus kegelapan pekat zona abisal laut dalam.',
      camera: 'Wide tracking shot mengikuti kapal selam turun perlahan',
      lighting: 'Cahaya sorot cyan tajam di tengah latar biru gelap (#071526)',
      mood: 'Misterius, kolosal, menegangkan',
      imagePrompt: `${channel.styleBible} Kapal selam riset kuning amber turun ke jurang laut biru gelap dengan sorotan lampu cyan menerangi dinding karang.`,
      videoPrompt:
        'Slow downward dolly push following deep-sea submersible with volumetric cyan headlight beam and drifting marine snow particles.',
      negativePrompt: 'blurry, low contrast, watermark, cluttered text, cartoon faces',
      aspectRatio: '16:9' as const,
      broll: 'Partikel salju laut melayang pelan melewati jendela kapal selam',
      transition: 'Cross dissolve lambat dengan suara dentuman bas',
      sfx: 'Low underwater sonar ping & deep pressure rumble',
      musicMood: 'Ambient dokumenter gelap dengan synth bas dalam',
      imageUrl: '/src/assets/images/demo_scene_submersible.svg',
    },
    {
      index: 2,
      durationSec: 14,
      narration:
        'Namun anehnya, bahkan di dekat ventilasi hidrotermal bersuhu 380 derajat Celcius tanpa sinar matahari sedikit pun, kehidupan tetap menemukan cara untuk bertahan.',
      description:
        'Cerobong mineral vulkanik dasar laut memancarkan asap panas keemasan di antara batuan gelap dan aliran arus dingin.',
      camera: 'Medium push-in perlahan ke arah mulut ventilasi hidrotermal',
      lighting: 'Rim light oranye hangat dari panas geotermal berpadu biru dingin samudra',
      mood: 'Takjub, kontras panas-dingin, sinematik',
      imagePrompt: `${channel.styleBible} Cerobong ventilasi hidrotermal dasar samudra menyemburkan mineral bercahaya oranye amber di tengah kegelapan laut biru tua.`,
      videoPrompt:
        'Gentle upward camera tilt along hydrothermal chimney vents with rising shimmering mineral plumes and glowing orange particles.',
      negativePrompt: 'blurry, distorted, text overlay, oversaturated neon pink',
      aspectRatio: '16:9' as const,
      broll: 'Gelembung gas panas naik menembus kolom air dingin',
      transition: 'Cut ritmis sinkron dengan narasi berikutnya',
      sfx: 'Muted boiling bubbles & deep ocean current',
      musicMood: 'Atmospheric wonder dengan pad string lembut',
      imageUrl: '/src/assets/images/demo_scene_hydrothermal.svg',
    },
  ];

  const srt = generateSRTFromScenes(scenes);
  const vtt = generateVTTFromScenes(scenes);

  const demoPkg: VideoPackage = {
    id: pkgId,
    calendarItemId: item1Id,
    channelId,
    updatedAt: new Date().toISOString(),
    selectedTitle: 'Rahasia Mengerikan di Dasar Palung Mariana 10.900 Meter',
    titles: [
      {
        title: 'Rahasia Mengerikan di Dasar Palung Mariana 10.900 Meter',
        ctrScore: 93,
        seoScore: 91,
        reason: 'Angka spesifik kedalaman memicu rasa ingin tahu dan kata kunci Palung Mariana kuat di pencarian.',
      },
      {
        title: 'Mengapa Tekanan Palung Mariana Bisa Menghancurkan Baja dalam Sekejap?',
        ctrScore: 89,
        seoScore: 87,
        reason: 'Pertanyaan fisika visual yang mudah dibayangkan penonton umum.',
      },
      {
        title: 'Ekspedisi ke Titik Terdalam Bumi: Apa yang Ditemukan Ilmuwan?',
        ctrScore: 86,
        seoScore: 88,
        reason: 'Sudut pandang penemuan ilmiah yang cocok untuk penonton dokumenter.',
      },
    ],
    selectedHookIndex: 0,
    hooks: [
      {
        label: 'Hook Analogi Tekanan Ekstrem',
        text: 'Bayangkan menumpuk 50 pesawat jumbo di atas bahumu dalam gelap total—itulah yang menunggu di dasar Palung Mariana.',
        durationSec: 10,
      },
      {
        label: 'Hook Fakta Kontradiktif',
        text: 'Kita lebih mengenal permukaan Mars dibandingkan jurang sedalam 11 kilometer yang berada tepat di planet kita sendiri.',
        durationSec: 9,
      },
      {
        label: 'Hook Misteri Suara Dasar Laut',
        text: 'Pada kedalaman di mana cahaya matahari tak pernah sampai, hidrofon ilmuwan justru menangkap kehidupan yang seharusnya mustahil ada.',
        durationSec: 12,
      },
    ],
    script: {
      segments: [
        {
          id: 'seg-hook',
          type: 'hook',
          title: 'Pembuka — Tekanan 1.086 Atmosfer',
          narration:
            'Bayangkan kamu menumpuk 50 pesawat jet tepat di atas kepalamu. Itulah tekanan yang menanti di kedalaman 10.900 meter di Palung Mariana, titik terdalam yang pernah diukur di kerak Bumi.',
        },
        {
          id: 'seg-isi-1',
          type: 'isi',
          title: 'Bagian 1 — Mengapa Manusia Tak Bisa Bertahan Tanpa Kapsul Titanium',
          narration:
            'Di permukaan laut, tubuh kita menahan 1 atmosfer tekanan udara dengan mudah. Namun setiap turun 10 meter ke dalam air, tekanan bertambah 1 atmosfer penuh. Pada dasar Challenger Deep, tekanannya melonjak lebih dari 1.086 kali lipat, cukup untuk meremukkan lambung kapal selam biasa dalam sepersekian detik.',
        },
        {
          id: 'seg-isi-2',
          type: 'isi',
          title: 'Bagian 2 — Kehidupan Ajaib di Dekat Ventilasi Hidrotermal',
          narration:
            'Namun anehnya, bahkan di dekat ventilasi hidrotermal bersuhu 380 derajat Celcius tanpa sinar matahari sedikit pun, kehidupan tetap menemukan cara untuk bertahan. Mikroba kemosintesis mengubah belerang menjadi energi, menopang siput berlapis besi hingga ikan siput terdalam di dunia.',
        },
        {
          id: 'seg-cta',
          type: 'cta',
          title: 'Penutup — Pertanyaan Untuk Penonton',
          narration:
            'Jika besok kamu mendapat kesempatan melihat dasar laut lewat kamera robotik secara langsung, misteri samudra mana yang paling ingin kamu pecahkan duluan? Tulis pendapatmu di kolom komentar dan ikuti seri Ekspedisi Laut Dalam berikutnya.',
        },
      ],
    },
    metadata: {
      description:
        'Pelajari bagaimana tekanan ekstrem 10.900 meter di dasar Palung Mariana bekerja dan makhluk apa yang mampu hidup di zona hadal tanpa cahaya matahari.\n\nDi video Jejak Semesta ID hari ini, kita membedah fisika tekanan samudra, teknologi kapal selam titanium Challenger Deep, serta ekosistem ventilasi hidrotermal.\n\n#PalungMariana #FaktaSains #LautDalam',
      tags: [
        'palung mariana',
        'titik terdalam bumi',
        'challenger deep',
        'fakta laut dalam',
        'dokumenter sains indonesia',
        'tekanan air laut',
        'ventilasi hidrotermal',
        'misteri samudra',
      ],
      hashtags: ['#PalungMariana', '#SainsPopuler', '#LautDalam', '#JejakSemesta'],
      chapters: [
        { timestamp: '00:00', title: 'Tekanan 50 Pesawat Jet di Dasar Laut' },
        { timestamp: '00:45', title: 'Mengapa Kapal Selam Biasa Bisa Remuk' },
        { timestamp: '02:15', title: 'Ekosistem Ventilasi Hidrotermal 380°C' },
        { timestamp: '04:30', title: 'Penemuan Terbaru Ekspedisi Zona Hadal' },
      ],
      pinnedComment:
        'Menurut kamu, lebih menantang menjelajahi dasar samudra Bumi atau mendarat di bulan Europa milik Jupiter? Diskusi di bawah ya!',
    },
    shortCaption:
      '10.900 meter di bawah permukaan laut—tekanannya setara 50 pesawat jet di atas satu tubuh manusia! Ini yang sebenarnya ada di dasar Palung Mariana.',
    thumbnails: [
      {
        variant: 'A',
        overlayText: '10.900 METER!',
        composition: 'Kapal selam kuning di sepertiga kanan menyorot jurang gelap, teks tebal kuning-putih di sisi kiri.',
        subjectExpression: 'Siluet kapal selam kecil menghadapi jurang raksasa',
        colors: 'Biru laut gelap #071526, kuning amber #F59E0B, sorot cyan #38BDF8',
        imagePrompt: `${channel.styleBible} Thumbnail dramatis 16:9 memperlihatkan kapal selam riset kuning kecil dengan sorotan lampu cyan menembus palung laut gelap raksasa.`,
        imageUrl: '/src/assets/images/demo_thumb_deep_ocean.svg',
      },
      {
        variant: 'B',
        overlayText: '1.086x TEKANAN',
        composition: 'Close-up jendela kapal selam dengan grafik indikator kedalaman di samping.',
        subjectExpression: 'Kontras cahaya dingin dan ketegangan eksplorasi',
        colors: 'Navy pekat, cyan neon lembut, putih bersih',
        imagePrompt: `${channel.styleBible} Tampilan sinematik dekat kapal selam laut dalam di kedalaman ekstrem tanpa teks.`,
      },
      {
        variant: 'C',
        overlayText: 'HIDUP DI 380°C?',
        composition: 'Cerobong hidrotermal bercahaya oranye membelah latar samudra gelap.',
        subjectExpression: 'Keajaiban alam ekstrem di dasar laut',
        colors: 'Hitam samudra, oranye bara, biru es',
        imagePrompt: `${channel.styleBible} Cerobong hidrotermal dasar laut memancarkan cahaya hangat di tengah kegelapan biru tua.`,
      },
    ],
    scenes,
    subtitles: {
      srt,
      vtt,
    },
    musicSuggestions: [
      {
        title: 'Abyssal Horizon (Ambient Documentary)',
        mood: 'Misterius & Atmosferik',
        bpm: '74 BPM',
        searchQuery: 'deep ocean ambient documentary no copyright music',
        searchUrl:
          'https://www.youtube.com/results?search_query=deep+ocean+ambient+documentary+no+copyright+music',
      },
      {
        title: 'Submerged Pulse (Minimal Synth)',
        mood: 'Fokus & Penasaran',
        bpm: '90 BPM',
        searchQuery: 'scientific discovery minimal synth background music royalty free',
        searchUrl:
          'https://www.youtube.com/results?search_query=scientific+discovery+minimal+synth+background+music+royalty+free',
      },
    ],
    versions: [
      {
        id: 'ver-initial',
        savedAt: new Date().toISOString(),
        label: 'Draf Awal Ekspedisi Mariana',
        segments: [
          {
            id: 'seg-hook',
            type: 'hook',
            title: 'Pembuka — Tekanan 1.086 Atmosfer',
            narration:
              'Bayangkan kamu menumpuk 50 pesawat jet tepat di atas kepalamu. Itulah tekanan yang menanti di kedalaman 10.900 meter di Palung Mariana.',
          },
        ],
      },
    ],
  };

  const performance: PerformanceEntry[] = [
    {
      id: 'perf-1',
      videoId: 'vid-aurora',
      videoTitle: 'Mengapa Langit Kutub Bisa Bercahaya Hijau dan Ungu?',
      channelId,
      views: 48200,
      ctr: 8.4,
      watchTimeMin: 192000,
      retention: 54,
      subscribers: 920,
      date: offsetDate(-14),
    },
    {
      id: 'perf-2',
      videoId: 'vid-saturnus',
      videoTitle: 'Apa Jadinya Jika Cincin Saturnus Mengelilingi Bumi?',
      channelId,
      views: 83400,
      ctr: 9.7,
      watchTimeMin: 345000,
      retention: 61,
      subscribers: 1640,
      date: offsetDate(-7),
    },
    {
      id: 'perf-3',
      videoId: 'vid-petir',
      videoTitle: 'Rahasia Petir Vulkanik Saat Gunung Berapi Meletus',
      channelId,
      views: 61900,
      ctr: 8.9,
      watchTimeMin: 248000,
      retention: 57,
      subscribers: 1180,
      date: offsetDate(-3),
    },
  ];

  const templates: PromptTemplate[] = [
    {
      id: 'tpl-dokumenter',
      name: 'Struktur Dokumenter Retensi Tinggi',
      category: 'struktur_video',
      description: 'Pola 4 babak untuk video sains/sejarah berdurasi 6-8 menit dengan loop rasa penasaran setiap 90 detik.',
      content:
        '1. Hook Visual Kontras (0:00-0:15)\n2. Skala Masalah / Pertanyaan Besar (0:15-1:00)\n3. Mekanisme Ilmiah Sederhana + Analogi (1:00-3:30)\n4. Plot Twist Penemuan Terbaru (3:30-5:30)\n5. CTA Diskusi Komentar (5:30-6:00)',
      createdAt: new Date().toISOString(),
    },
    {
      id: 'tpl-style-vektor',
      name: 'Style Bible Editorial Flat Vektor',
      category: 'prompt',
      description: 'Arahan visual konsisten untuk thumbnail & adegan video edukasi modern.',
      content:
        'Modern editorial flat vector illustration, deep ocean navy palette with warm amber highlights, crisp silhouette separation, subtle rim light, no messy text, 16:9 composition.',
      createdAt: new Date().toISOString(),
    },
  ];

  return {
    channels: [channel],
    calendarItems,
    packages: [demoPkg],
    performance,
    templates,
    settings: DEFAULT_SETTINGS,
    activeChannelId: channelId,
  };
}
