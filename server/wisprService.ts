import type { DialectTermMapping, TranscriptionSource } from '../src/types/vanicare.js';
import { transcribeAudioWithGemini } from './geminiService.js';

export interface WisprTranscribeInput {
  audioBase64?: string;
  mimeType?: string;
  dialectId: string;
  dialectName?: string;
  bcp47: string;
  dictionaryContext: string[];
  browserTranscript?: string;
  dialectMappings: DialectTermMapping[];
}

export interface WisprTranscribeOutput {
  transcript: string;
  source: TranscriptionSource;
  dictionaryContextUsed: string[];
  wisprPayloadPreview: {
    language: string[];
    context: {
      app: { name: string; type: string };
      dictionary_context: string[];
    };
  };
}

function mapBcp47ToLang(bcp47: string): string[] {
  const base = bcp47.split('-')[0].toLowerCase();
  return base ? [base] : ['en'];
}

export async function transcribeWithWisprFlow(
  input: WisprTranscribeInput
): Promise<WisprTranscribeOutput> {
  const dedupedContext = Array.from(
    new Set(input.dictionaryContext.map((t) => t.trim()).filter(Boolean))
  ).slice(0, 100);

  const contextPreview = {
    language: mapBcp47ToLang(input.bcp47),
    context: {
      app: {
        name: 'VaniCare Rural Health Translator',
        type: 'medical',
      },
      dictionary_context: dedupedContext,
    },
  };

  // Gemini Multimodal Audio Transcription with volunteer dictionary_context
  if (input.audioBase64 && process.env.GEMINI_API_KEY?.trim()) {
    const geminiTranscript = await transcribeAudioWithGemini({
      audioBase64: input.audioBase64,
      mimeType: input.mimeType || 'audio/webm',
      dialectName: input.dialectName || input.dialectId,
      bcp47: input.bcp47,
      dictionaryContext: dedupedContext,
    });
    if (geminiTranscript) {
      return {
        transcript: geminiTranscript,
        source: 'gemini-audio',
        dictionaryContextUsed: dedupedContext,
        wisprPayloadPreview: contextPreview,
      };
    }
  }

  // Browser Web Speech API transcript captured from client microphone
  if (input.browserTranscript && input.browserTranscript.trim()) {
    return {
      transcript: input.browserTranscript.trim(),
      source: 'web-speech',
      dictionaryContextUsed: dedupedContext,
      wisprPayloadPreview: contextPreview,
    };
  }

  // Automatic Demo Fallback Mode: pick an authentic phrase from the active dialect mappings
  const sortedMappings = [...input.dialectMappings].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
  const fallbackPhrase =
    sortedMappings[0]?.localPhrase || 'Mai bisi aageti, jwara bandayti';

  return {
    transcript: fallbackPhrase,
    source: 'demo-fallback',
    dictionaryContextUsed: dedupedContext,
    wisprPayloadPreview: contextPreview,
  };
}
