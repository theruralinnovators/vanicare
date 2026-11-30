let cachedVoiceId: string | null = null;
let cachedVoiceKey: string | null = null;

function splitTtsChunks(text: string, maxLen = 180): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const chunks: string[] = [];
  let remaining = clean;
  while (remaining.length > maxLen) {
    let sliceIdx = remaining.lastIndexOf(' ', maxLen);
    if (sliceIdx < 40) sliceIdx = maxLen;
    chunks.push(remaining.slice(0, sliceIdx).trim());
    remaining = remaining.slice(sliceIdx).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

async function resolveElevenLabsVoiceId(apiKey: string): Promise<string> {
  const configured = process.env.ELEVENLABS_VOICE_ID?.trim();
  if (configured) return configured;

  if (cachedVoiceId && cachedVoiceKey === apiKey) {
    return cachedVoiceId;
  }

  try {
    const res = await fetch('https://api.elevenlabs.io/v1/voices', {
      headers: { 'xi-api-key': apiKey },
    });
    if (res.ok) {
      const data = (await res.json()) as {
        voices?: Array<{ voice_id: string; name?: string; labels?: Record<string, string> }>;
      };
      const voices = data.voices || [];
      // Prefer an Indian-accented or multilingual voice if present, else first available
      const preferred =
        voices.find((v) =>
          JSON.stringify(v.labels || {})
            .toLowerCase()
            .includes('indian')
        ) || voices[0];
      if (preferred?.voice_id) {
        cachedVoiceId = preferred.voice_id;
        cachedVoiceKey = apiKey;
        return preferred.voice_id;
      }
    }
  } catch {
    // Fall back to default premade voice ID below
  }

  return 'EXAVITQu4vr4xnSDxMaL';
}

async function synthesizeWithElevenLabs(text: string, lang: string): Promise<Buffer | null> {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey || !apiKey.startsWith('sk_')) {
    return null;
  }

  const voiceId = await resolveElevenLabsVoiceId(apiKey);
  const modelId = process.env.ELEVENLABS_MODEL_ID?.trim() || 'eleven_multilingual_v2';

  try {
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({
          text,
          model_id: modelId,
          language_code: lang === 'hi' || lang === 'ta' || lang === 'en' ? lang : undefined,
          voice_settings: {
            stability: 0.55,
            similarity_boost: 0.75,
          },
        }),
      }
    );

    if (!res.ok) {
      const errBody = await res.text();
      console.warn(`[ttsService] ElevenLabs returned ${res.status}: ${errBody.slice(0, 160)}`);
      return null;
    }

    const arrBuf = await res.arrayBuffer();
    return Buffer.from(arrBuf);
  } catch (err) {
    console.warn('[ttsService] ElevenLabs request failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

async function synthesizeWithFallbackCloudTts(text: string, lang: string): Promise<Buffer> {
  const chunks = splitTtsChunks(text, 180).slice(0, 6);
  const buffers: Buffer[] = [];
  for (const chunk of chunks) {
    const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(
      lang
    )}&q=${encodeURIComponent(chunk)}`;
    const response = await fetch(ttsUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    if (!response.ok) {
      throw new Error(`Upstream TTS returned ${response.status}`);
    }
    const arrBuf = await response.arrayBuffer();
    buffers.push(Buffer.from(arrBuf));
  }
  return Buffer.concat(buffers);
}

export async function synthesizeSpeechAudio(params: {
  text: string;
  bcp47: string;
}): Promise<{ buffer: Buffer; provider: 'elevenlabs' | 'cloud-tts' }> {
  const lang = params.bcp47.split('-')[0].toLowerCase() || 'en';

  const elevenBuffer = await synthesizeWithElevenLabs(params.text, lang);
  if (elevenBuffer) {
    return { buffer: elevenBuffer, provider: 'elevenlabs' };
  }

  const fallbackBuffer = await synthesizeWithFallbackCloudTts(params.text, lang);
  return { buffer: fallbackBuffer, provider: 'cloud-tts' };
}
