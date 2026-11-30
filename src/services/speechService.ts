interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start: () => void;
  stop: () => void;
}

export interface ActiveRecordingSession {
  stop: () => Promise<{
    audioBase64?: string;
    audioDataUrl?: string;
    mimeType: string;
    browserTranscript: string;
    durationMs: number;
  }>;
  subscribeLevel: (cb: (levels: number[]) => void) => () => void;
}

function getSpeechRecognitionConstructor(): (new () => SpeechRecognitionInstance) | null {
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Starts browser microphone recording via MediaRecorder + Web Audio live waveform
 * plus optional Web Speech Recognition in parallel.
 */
export async function startAudioCapture(bcp47: string): Promise<ActiveRecordingSession> {
  const startedAt = Date.now();
  let browserTranscript = '';
  let recognition: SpeechRecognitionInstance | null = null;

  const SpeechRec = getSpeechRecognitionConstructor();
  if (SpeechRec) {
    try {
      recognition = new SpeechRec();
      recognition.lang = bcp47;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.onresult = (event) => {
        const parts: string[] = [];
        for (let i = 0; i < event.results.length; i += 1) {
          const item = event.results[i]?.[0]?.transcript;
          if (item) parts.push(item);
        }
        browserTranscript = parts.join(' ').trim();
      };
      recognition.onerror = () => {
        // Ignore recognition errors; MediaRecorder audio remains primary
      };
      recognition.start();
    } catch {
      recognition = null;
    }
  }

  let stream: MediaStream | null = null;
  let mediaRecorder: MediaRecorder | null = null;
  const chunks: BlobPart[] = [];
  let audioCtx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let rafId = 0;

  try {
    if (navigator.mediaDevices?.getUserMedia) {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';

      mediaRecorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      mediaRecorder.start(200);

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        audioCtx = new AudioCtx();
        const source = audioCtx.createMediaStreamSource(stream);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 64;
        source.connect(analyser);
      }
    }
  } catch {
    // Graceful fallback when microphone permission is unavailable or denied
  }

  const levelListeners = new Set<(levels: number[]) => void>();

  const pumpLevels = () => {
    const bars = 16;
    if (analyser) {
      const data = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(data);
      const levels = Array.from({ length: bars }, (_, idx) => {
        const raw = data[idx % data.length] || 0;
        return Math.max(0.14, Math.min(1, raw / 180));
      });
      levelListeners.forEach((cb) => cb(levels));
    } else {
      // Smooth animated fallback levels when mic hardware isn't attached
      const t = Date.now() / 160;
      const levels = Array.from({ length: bars }, (_, idx) =>
        0.22 + 0.55 * Math.abs(Math.sin(t + idx * 0.45))
      );
      levelListeners.forEach((cb) => cb(levels));
    }
    rafId = requestAnimationFrame(pumpLevels);
  };
  rafId = requestAnimationFrame(pumpLevels);

  return {
    subscribeLevel(cb) {
      levelListeners.add(cb);
      return () => {
        levelListeners.delete(cb);
      };
    },
    async stop() {
      cancelAnimationFrame(rafId);
      levelListeners.clear();

      if (recognition) {
        try {
          recognition.stop();
        } catch {
          // ignore
        }
      }

      if (audioCtx) {
        try {
          await audioCtx.close();
        } catch {
          // ignore
        }
      }

      let audioDataUrl: string | undefined;
      let audioBase64: string | undefined;
      let mimeType = 'audio/webm';

      if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        mimeType = mediaRecorder.mimeType || mimeType;
        await new Promise<void>((resolve) => {
          if (!mediaRecorder) return resolve();
          mediaRecorder.onstop = () => resolve();
          mediaRecorder.stop();
        });
      }

      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }

      if (chunks.length > 0) {
        const blob = new Blob(chunks, { type: mimeType });
        audioDataUrl = await blobToDataUrl(blob);
        audioBase64 = audioDataUrl.split(',')[1];
      }

      return {
        audioBase64,
        audioDataUrl,
        mimeType,
        browserTranscript,
        durationMs: Date.now() - startedAt,
      };
    },
  };
}

let activeAudio: HTMLAudioElement | null = null;
let currentSpeakToken = 0;

export function stopSpeaking(): void {
  currentSpeakToken += 1;
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.src = '';
    } catch {
      // ignore
    }
    activeAudio = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

function speakWithWebSpeech(options: {
  text: string;
  romanFallbackText?: string;
  bcp47: string;
  rate: number;
  token: number;
  onEnd?: () => void;
}): void {
  const { text, romanFallbackText, bcp47, rate, token, onEnd } = options;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    setTimeout(() => {
      if (token === currentSpeakToken) onEnd?.();
    }, Math.min(4500, Math.max(1500, text.length * 45)));
    return;
  }

  const synth = window.speechSynthesis;
  synth.cancel();

  const voices = synth.getVoices();
  const baseLang = bcp47.split('-')[0].toLowerCase();
  const exactVoice = voices.find((v) => v.lang.toLowerCase() === bcp47.toLowerCase());
  const baseVoice = voices.find((v) => v.lang.toLowerCase().startsWith(baseLang));
  const enVoice =
    voices.find((v) => v.lang.toLowerCase() === 'en-in') ||
    voices.find((v) => v.lang.toLowerCase().startsWith('en'));

  // If the OS lacks a native voice (common for Kannada/Tamil on Windows), speak romanized text
  const hasNativeVoice = Boolean(exactVoice || baseVoice);
  const effectiveText = !hasNativeVoice && romanFallbackText ? romanFallbackText : text;

  const utterance = new SpeechSynthesisUtterance(effectiveText);
  utterance.lang = hasNativeVoice ? bcp47 : 'en-IN';
  utterance.rate = rate;
  utterance.pitch = 1.0;
  utterance.volume = 1.0;

  if (exactVoice) utterance.voice = exactVoice;
  else if (baseVoice) utterance.voice = baseVoice;
  else if (enVoice) utterance.voice = enVoice;

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(safetyTimer);
    if (token === currentSpeakToken) onEnd?.();
  };

  const estimatedMs = Math.max(2200, Math.min(9000, (effectiveText.length * 65) / rate));
  const safetyTimer = window.setTimeout(finish, estimatedMs);

  utterance.onend = finish;
  utterance.onerror = finish;

  try {
    synth.speak(utterance);
  } catch {
    finish();
  }
}

/**
 * Speaks clinical or dialect text aloud.
 * Uses server-side /api/tts first so regional Indian languages (Kannada, Hindi, Tamil, Marathi)
 * always have clear voice output even when the user's OS lacks regional SpeechSynthesis voices,
 * and falls back seamlessly to Web Speech Synthesis when offline.
 */
export function speakText(options: {
  text: string;
  romanFallbackText?: string;
  bcp47: string;
  rate?: number;
  onStart?: () => void;
  onEnd?: () => void;
}): void {
  const { text, romanFallbackText, bcp47, rate = 1.0, onStart, onEnd } = options;
  if (!text.trim()) {
    onEnd?.();
    return;
  }

  stopSpeaking();
  const token = currentSpeakToken;
  onStart?.();

  if (typeof window === 'undefined') {
    onEnd?.();
    return;
  }

  const ttsUrl = `/api/tts?lang=${encodeURIComponent(bcp47)}&text=${encodeURIComponent(text)}`;
  const audio = new Audio(ttsUrl);
  audio.playbackRate = rate;
  activeAudio = audio;

  let settled = false;
  const fallback = () => {
    if (settled || token !== currentSpeakToken) return;
    settled = true;
    if (activeAudio === audio) activeAudio = null;
    speakWithWebSpeech({ text, romanFallbackText, bcp47, rate, token, onEnd });
  };

  audio.onended = () => {
    if (settled) return;
    settled = true;
    if (activeAudio === audio) activeAudio = null;
    if (token === currentSpeakToken) onEnd?.();
  };

  audio.onerror = fallback;

  audio.play().catch(fallback);
}

export function playAudioSampleOrSpeak(params: {
  sampleAudioDataUrl?: string;
  fallbackText: string;
  bcp47: string;
  onStart?: () => void;
  onEnd?: () => void;
}): void {
  if (params.sampleAudioDataUrl) {
    const audio = new Audio(params.sampleAudioDataUrl);
    params.onStart?.();
    audio.onended = () => params.onEnd?.();
    audio.onerror = () => {
      speakText({
        text: params.fallbackText,
        bcp47: params.bcp47,
        onStart: params.onStart,
        onEnd: params.onEnd,
      });
    };
    audio.play().catch(() => {
      speakText({
        text: params.fallbackText,
        bcp47: params.bcp47,
        onStart: params.onStart,
        onEnd: params.onEnd,
      });
    });
    return;
  }

  speakText({
    text: params.fallbackText,
    bcp47: params.bcp47,
    onStart: params.onStart,
    onEnd: params.onEnd,
  });
}
