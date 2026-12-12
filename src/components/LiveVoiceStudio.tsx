import { useEffect, useRef, useState } from 'react';
import { Cpu, Loader2, Mic, MicOff, PhoneOff, Send, Volume2, VolumeX, X } from 'lucide-react';
import type { AppSettings, ChannelProfile } from '../types';
import { geminiService } from '../services/geminiService';
import { resolveVoiceAgentProviderSelection } from '../utils/aiProviderResolution';
import { DEFAULT_SETTINGS } from '../utils/demoData';

interface LiveVoiceStudioProps {
  open: boolean;
  onClose: () => void;
  channel?: ChannelProfile;
  settings?: AppSettings;
  onUpdateSettings?: (next: AppSettings) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

interface TranscriptLine {
  role: 'user' | 'ai';
  text: string;
}

export function LiveVoiceStudio({
  open,
  onClose,
  channel,
  settings = DEFAULT_SETTINGS,
  onUpdateSettings,
  onNotify,
}: LiveVoiceStudioProps) {
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [sendingText, setSendingText] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(true);
  const [voice, setVoice] = useState<string>(channel?.voicePreset?.voiceName || 'Zephyr');
  const [localProviderId, setLocalProviderId] = useState<string>(
    settings.liveVoiceProviderId || 'gemini:gemini-3.8-live'
  );
  const [transcripts, setTranscripts] = useState<TranscriptLine[]>([]);
  const [textInput, setTextInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const speechRecRef = useRef<any>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const transcriptsRef = useRef<TranscriptLine[]>([]);

  useEffect(() => {
    transcriptsRef.current = transcripts;
  }, [transcripts]);

  useEffect(() => {
    if (settings.liveVoiceProviderId) {
      setLocalProviderId(settings.liveVoiceProviderId);
    }
  }, [settings.liveVoiceProviderId]);

  const effectiveProviderId = settings.liveVoiceProviderId || localProviderId;
  const resolvedVoiceProvider = resolveVoiceAgentProviderSelection(settings, effectiveProviderId);
  const enabledExternalProviders = (settings.externalProviders || []).filter((p) => p.enabled);
  const builtinModels = settings.builtinAvailableModels || [];

  const speakIndonesianText = (text: string) => {
    if (!speakReplies || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'id-ID';
      utter.rate = 1.03;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore speech synthesis issues
    }
  };

  const stopSession = () => {
    try {
      processorRef.current?.disconnect();
    } catch {
      // ignore
    }
    processorRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    try {
      wsRef.current?.close();
    } catch {
      // ignore
    }
    wsRef.current = null;
    try {
      audioCtxRef.current?.close();
    } catch {
      // ignore
    }
    audioCtxRef.current = null;
    try {
      speechRecRef.current?.stop();
    } catch {
      // ignore
    }
    speechRecRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setConnected(false);
    setConnecting(false);
  };

  useEffect(() => {
    if (!open) {
      stopSession();
    }
    return () => stopSession();
  }, [open]);

  const handleSelectVoiceProvider = (nextProviderId: string) => {
    setErrorMsg(null);
    setLocalProviderId(nextProviderId);
    if (onUpdateSettings) {
      onUpdateSettings({
        ...settings,
        liveVoiceProviderId: nextProviderId,
      });
    }
  };

  const playPcm24k = async (base64: string) => {
    try {
      const ctx =
        audioCtxRef.current || new (window.AudioContext || (window as any).webkitAudioContext)();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') await ctx.resume();

      const bin = atob(base64);
      const len = bin.length / 2;
      const float32 = new Float32Array(len);
      for (let i = 0; i < len; i++) {
        const lo = bin.charCodeAt(i * 2);
        const hi = bin.charCodeAt(i * 2 + 1);
        let sample = (hi << 8) | lo;
        if (sample >= 0x8000) sample -= 0x10000;
        float32[i] = sample / 32768;
      }

      const buffer = ctx.createBuffer(1, len, 24000);
      buffer.copyToChannel(float32, 0);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      const startAt = Math.max(ctx.currentTime, nextPlayTimeRef.current);
      src.start(startAt);
      nextPlayTimeRef.current = startAt + buffer.duration;
    } catch {
      // ignore audio glitch
    }
  };

  const askProviderVoiceTurn = async (userText: string) => {
    const cleanText = userText.trim();
    if (!cleanText) return;
    const nextHistory: TranscriptLine[] = [
      ...transcriptsRef.current,
      { role: 'user', text: cleanText },
    ];
    setTranscripts(nextHistory);
    setSendingText(true);
    setErrorMsg(null);
    try {
      const res = await geminiService.chatVoiceProducer({
        messages: nextHistory.map((item) => ({
          role: item.role === 'ai' ? ('assistant' as const) : ('user' as const),
          content: item.text,
        })),
        channelName: channel?.name,
        niche: channel?.niche,
        settings,
        providerOverrideId: resolvedVoiceProvider.selectionId,
      });
      setTranscripts((prev) => [...prev, { role: 'ai', text: res.reply }]);
      speakIndonesianText(res.reply);
    } catch (err: any) {
      const msg = err?.message || 'Gagal memproses percakapan dengan provider AI Voice.';
      setErrorMsg(msg);
      onNotify('error', 'Respons AI Voice Gagal', msg);
    } finally {
      setSendingText(false);
    }
  };

  const startSession = async () => {
    setErrorMsg(null);

    if (resolvedVoiceProvider.mode !== 'gemini_live') {
      const SpeechRec =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (!SpeechRec) {
        setConnected(true);
        onNotify(
          'info',
          'Mode Teks & Suara Aktif',
          `Browser ini tidak mendukung pengenalan suara langsung; ketik pesan Anda di bawah untuk berdiskusi via ${resolvedVoiceProvider.label}.`
        );
        return;
      }

      try {
        const recognition = new SpeechRec();
        recognition.lang = 'id-ID';
        recognition.continuous = true;
        recognition.interimResults = false;
        recognition.onresult = (event: any) => {
          const last = event.results?.[event.results.length - 1];
          const spoken = String(last?.[0]?.transcript || '').trim();
          if (spoken) {
            void askProviderVoiceTurn(spoken);
          }
        };
        recognition.onerror = (event: any) => {
          if (event?.error === 'not-allowed') {
            setErrorMsg('Izin mikrofon ditolak. Anda tetap bisa mengetik pesan di bawah.');
          }
        };
        recognition.onend = () => {
          if (speechRecRef.current === recognition) {
            try {
              recognition.start();
            } catch {
              // ignore restart race
            }
          }
        };
        speechRecRef.current = recognition;
        recognition.start();
        setConnected(true);
      } catch (err: any) {
        setConnected(true);
        onNotify(
          'info',
          'Mode Percakapan Aktif',
          err?.message || 'Gunakan kolom teks di bawah untuk mengirim pertanyaan ke AI.'
        );
      }
      return;
    }

    setConnecting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const qs = new URLSearchParams({
        voice,
        model: resolvedVoiceProvider.geminiLiveModel || 'gemini-3.8-live',
        channelName: channel?.name || 'AutoTube Studio',
        niche: channel?.niche || 'YouTube',
      });
      const ws = new WebSocket(`${proto}//${window.location.host}/api/live?${qs.toString()}`);
      wsRef.current = ws;

      ws.onmessage = (evt) => {
        const msg = JSON.parse(evt.data);
        if (msg.ready) {
          setConnected(true);
          setConnecting(false);
        } else if (msg.audio) {
          playPcm24k(msg.audio);
        } else if (msg.inputTranscript) {
          setTranscripts((prev) => [...prev, { role: 'user', text: msg.inputTranscript }]);
        } else if (msg.outputTranscript) {
          setTranscripts((prev) => [...prev, { role: 'ai', text: msg.outputTranscript }]);
        } else if (msg.error) {
          setErrorMsg(msg.error);
          stopSession();
        }
      };

      ws.onerror = () => {
        setErrorMsg('Koneksi WebSocket Live Voice terputus.');
        stopSession();
      };

      ws.onopen = () => {
        const ctx = new AudioContext({ sampleRate: 16000 });
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const proc = ctx.createScriptProcessor(4096, 1, 1);
        processorRef.current = proc;
        proc.onaudioprocess = (e) => {
          if (ws.readyState !== WebSocket.OPEN) return;
          const input = e.inputBuffer.getChannelData(0);
          const int16 = new Int16Array(input.length);
          for (let i = 0; i < input.length; i++) {
            const clamped = Math.max(-1, Math.min(1, input[i]));
            int16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
          }
          const bytes = new Uint8Array(int16.buffer);
          let bin = '';
          for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
          ws.send(JSON.stringify({ audio: btoa(bin) }));
        };
        source.connect(proc);
        proc.connect(ctx.destination);
      };
    } catch (err: any) {
      const msg = err?.message || 'Izin mikrofon atau koneksi suara gagal.';
      setErrorMsg(msg);
      onNotify('error', 'Gagal memulai Asisten Suara', msg);
      stopSession();
    }
  };

  const sendTextFallback = (e: React.FormEvent) => {
    e.preventDefault();
    const message = textInput.trim();
    if (!message) return;

    if (resolvedVoiceProvider.mode === 'gemini_live') {
      if (wsRef.current?.readyState !== WebSocket.OPEN) return;
      wsRef.current.send(JSON.stringify({ text: message }));
      setTranscripts((prev) => [...prev, { role: 'user', text: message }]);
      setTextInput('');
      return;
    }

    setTextInput('');
    void askProviderVoiceTurn(message);
  };

  if (!open) return null;

  const canSendText =
    resolvedVoiceProvider.mode === 'gemini_live' ? connected : !sendingText;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 space-y-4 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div>
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Asisten Produser Suara Live
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Brainstorming real-time ide, hook, dan sudut naskah menggunakan provider pilihan Anda.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Asisten Produser Suara Live"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-12">
          <div className="sm:col-span-7">
            <label
              htmlFor="live-voice-provider-select"
              className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Model AI Voice (Provider Pengaturan)
            </label>
            <div className="relative flex items-center">
              <Cpu className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
              <select
                id="live-voice-provider-select"
                aria-label="Pilih Model AI Voice berdasarkan provider"
                value={resolvedVoiceProvider.selectionId}
                onChange={(e) => handleSelectVoiceProvider(e.target.value)}
                disabled={connected || connecting}
                className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs font-medium text-slate-900 focus:border-rose-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <optgroup label="Gemini Live Bawaan">
                  <option value="gemini:gemini-3.8-live">
                    Gemini 3.8 Live (Audio Real-Time)
                  </option>
                </optgroup>
                <optgroup label="AI Agent Bawaan (Settings)">
                  <option value="builtin_agent">
                    AI Agent Bawaan ({settings.builtinAgentModel || 'Otomatis Server'})
                  </option>
                  {builtinModels.map((modelName) => (
                    <option
                      key={`builtin_agent:${modelName}`}
                      value={`builtin_agent:${modelName}`}
                    >
                      AI Agent · {modelName}
                    </option>
                  ))}
                </optgroup>
                {enabledExternalProviders.length > 0 && (
                  <optgroup label="Provider Eksternal Tersimpan (Settings)">
                    {enabledExternalProviders.map((prov) => (
                      <option key={prov.id} value={prov.id}>
                        {prov.name} · {prov.modelId}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>
          </div>

          <div className="sm:col-span-5">
            <label
              htmlFor="live-voice-persona-select"
              className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Karakter Suara
            </label>
            <select
              id="live-voice-persona-select"
              value={voice}
              onChange={(e) => setVoice(e.target.value)}
              disabled={connected}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-rose-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              {['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir'].map((v) => (
                <option key={v} value={v}>
                  Suara {v}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span>Aktif: {resolvedVoiceProvider.label}</span>
            {resolvedVoiceProvider.mode !== 'gemini_live' && (
              <button
                type="button"
                onClick={() => setSpeakReplies((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {speakReplies ? (
                  <Volume2 className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5 text-slate-400" />
                )}
                <span>{speakReplies ? 'Suara Balasan Aktif' : 'Suara Balasan Bisu'}</span>
              </button>
            )}
          </div>

          {connected ? (
            <button
              type="button"
              onClick={stopSession}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap shrink-0"
            >
              <PhoneOff className="h-3.5 w-3.5" />
              <span>Akhiri Sesi</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={startSession}
              disabled={connecting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {connecting ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              <span>{connecting ? 'Menghubungkan...' : 'Mulai Bicara'}</span>
            </button>
          )}
        </div>

        {errorMsg && (
          <p className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
            {errorMsg}
          </p>
        )}

        <div className="h-56 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5 dark:border-slate-800 dark:bg-slate-950">
          {transcripts.length === 0 ? (
            <p className="pt-14 text-center text-xs text-slate-400">
              {connected
                ? 'Mikrofon aktif. Silakan mulai berbicara atau ketik pesan di bawah...'
                : resolvedVoiceProvider.mode === 'gemini_live'
                  ? 'Klik "Mulai Bicara" untuk memulai sesi konsultasi suara real-time.'
                  : 'Klik "Mulai Bicara" untuk input suara, atau langsung ketik pesan di bawah.'}
            </p>
          ) : (
            transcripts.map((t, idx) => (
              <div
                key={idx}
                className={`text-xs leading-relaxed ${
                  t.role === 'user'
                    ? 'text-right text-slate-600 dark:text-slate-300'
                    : 'text-left font-medium text-slate-900 dark:text-white'
                }`}
              >
                <span className="font-bold">{t.role === 'user' ? 'Anda: ' : 'Produser AI: '}</span>
                {t.text}
              </div>
            ))
          )}
        </div>

        <form onSubmit={sendTextFallback} className="flex gap-2">
          <input
            type="text"
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            disabled={!canSendText}
            placeholder={
              resolvedVoiceProvider.mode === 'gemini_live'
                ? 'Ketik pesan teks tambahan ke sesi suara...'
                : `Kirim pertanyaan brainstorming ke ${resolvedVoiceProvider.label}...`
            }
            className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!canSendText || !textInput.trim()}
            className="inline-flex items-center justify-center rounded-lg bg-slate-900 px-3 py-2 text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
          >
            {sendingText ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
