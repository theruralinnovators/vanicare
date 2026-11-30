import type {
  DoctorLanguageCode,
  MatchedTerm,
  SeverityLevel,
  SymptomCategory,
} from '../src/types/vanicare.js';

const DEFAULT_MODEL_CHAIN = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-flash-latest',
];

function getGeminiApiKey(): string {
  return process.env.GEMINI_API_KEY?.trim() || '';
}

function getModelCandidates(): string[] {
  const configured = process.env.GEMINI_MODEL?.trim();
  if (!configured) return DEFAULT_MODEL_CHAIN;
  return Array.from(new Set([configured, ...DEFAULT_MODEL_CHAIN]));
}

async function callGeminiGenerateContent(
  parts: Array<Record<string, unknown>>,
  timeoutMs = 9000
): Promise<string | null> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;

  const models = getModelCandidates();
  for (const model of models) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent`;

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 450,
          },
        }),
        signal: controller.signal,
      });

      clearTimeout(timer);

      if (!res.ok) {
        const errBody = await res.text();
        console.warn(`[geminiService] ${model} returned ${res.status}: ${errBody.slice(0, 140)}`);
        continue;
      }

      const data = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (text) return text;
    } catch (err) {
      clearTimeout(timer);
      console.warn(`[geminiService] ${model} request failed:`, err instanceof Error ? err.message : err);
    }
  }

  return null;
}

/**
 * Transcribes regional Indian dialect audio via Gemini multimodal audio when Wispr Flow key is absent.
 */
export async function transcribeAudioWithGemini(params: {
  audioBase64: string;
  mimeType: string;
  dialectName: string;
  bcp47: string;
  dictionaryContext: string[];
}): Promise<string | null> {
  const cleanMime = (params.mimeType || 'audio/webm').split(';')[0];
  const prompt = [
    `Listen to this patient speaking in the Indian regional dialect "${params.dialectName}" (${params.bcp47}).`,
    `Use these regional dialect vocabulary hints if heard: ${params.dictionaryContext.slice(0, 40).join(', ')}.`,
    'Return ONLY the exact transcribed words spoken by the patient in plain text (romanized or native script), with no commentary or quotes.',
  ].join('\n');

  return callGeminiGenerateContent(
    [
      { text: prompt },
      {
        inlineData: {
          mimeType: cleanMime,
          data: params.audioBase64,
        },
      },
    ],
    12000
  );
}

export interface GeminiClinicalOutput {
  clinicalTranslation: string;
  extractedSymptoms?: Array<{
    label: string;
    category: SymptomCategory;
    severity: SeverityLevel;
  }>;
  triageAlert?: string;
}

const VALID_CATEGORIES = new Set<SymptomCategory>([
  'Fever',
  'Stomach',
  'Pain',
  'Breathing',
  'Dizziness',
  'General',
]);

/**
 * Translates a regional dialect transcript + matched glossary items into structured clinical
 * output (clinical phrasing, extracted symptoms, and urgent triage alert) for the doctor.
 */
export async function translateClinicalWithGemini(params: {
  transcript: string;
  dialectName: string;
  targetLanguage: DoctorLanguageCode;
  matchedTerms: MatchedTerm[];
}): Promise<GeminiClinicalOutput | null> {
  const targetNames: Record<DoctorLanguageCode, string> = {
    en: 'English',
    hi: 'Hindi (Devanagari script)',
    kn: 'Standard Kannada (Kannada script)',
    ta: 'Tamil (Tamil script)',
  };

  const glossarySummary =
    params.matchedTerms.length > 0
      ? params.matchedTerms
          .map((m) => `"${m.localPhrase}" = ${m.medicalMeaning}`)
          .join('; ')
      : 'None matched directly';

  const prompt = [
    'You are VaniCare, a clinical medical interpreter for rural India.',
    `Patient dialect: ${params.dialectName}`,
    `Patient transcript: "${params.transcript}"`,
    `Matched volunteer dialect glossary: ${glossarySummary}`,
    `Task: Translate into 1-2 concise, accurate clinical sentences for the doctor in ${targetNames[params.targetLanguage]}, extract key symptoms, and flag any urgent red-flag triage warning.`,
    'Respond ONLY with compact JSON matching:',
    '{"clinicalTranslation":"...","extractedSymptoms":[{"label":"...","category":"Fever|Stomach|Pain|Breathing|Dizziness|General","severity":"routine|moderate|urgent"}],"triageAlert":null}',
  ].join('\n');

  const raw = await callGeminiGenerateContent([{ text: prompt }], 9500);
  if (!raw) return null;

  try {
    const cleaned = raw.replace(/```json|```/gi, '').trim();
    const parsed = JSON.parse(cleaned) as {
      clinicalTranslation?: string;
      extractedSymptoms?: Array<{ label?: string; category?: string; severity?: string }>;
      triageAlert?: string | null;
    };

    if (parsed.clinicalTranslation?.trim()) {
      const symptoms = Array.isArray(parsed.extractedSymptoms)
        ? parsed.extractedSymptoms
            .filter((s) => s.label?.trim())
            .slice(0, 4)
            .map((s) => ({
              label: s.label!.trim(),
              category: VALID_CATEGORIES.has(s.category as SymptomCategory)
                ? (s.category as SymptomCategory)
                : ('General' as SymptomCategory),
              severity: (s.severity === 'urgent' || s.severity === 'moderate'
                ? s.severity
                : 'routine') as SeverityLevel,
            }))
        : undefined;

      return {
        clinicalTranslation: parsed.clinicalTranslation.trim(),
        extractedSymptoms: symptoms && symptoms.length > 0 ? symptoms : undefined,
        triageAlert: parsed.triageAlert ? String(parsed.triageAlert).trim() : undefined,
      };
    }
  } catch {
    // Plain-text fallback if model omits JSON wrapper
    const cleanText = raw.replace(/^["'*]+|["'*]+$/g, '').trim();
    if (cleanText) return { clinicalTranslation: cleanText };
  }
  return null;
}

/**
 * Transcribes a doctor's spoken reply audio via Gemini multimodal audio.
 */
export async function transcribeDoctorAudioWithGemini(params: {
  audioBase64: string;
  mimeType: string;
  doctorLanguageName: string;
  bcp47: string;
}): Promise<string | null> {
  const cleanMime = (params.mimeType || 'audio/webm').split(';')[0];
  const prompt = [
    `Listen to this doctor speaking a medical instruction in ${params.doctorLanguageName} (${params.bcp47}).`,
    'Return ONLY the exact transcribed instruction in plain text, with no commentary or quotes.',
  ].join('\n');

  return callGeminiGenerateContent(
    [
      { text: prompt },
      {
        inlineData: {
          mimeType: cleanMime,
          data: params.audioBase64,
        },
      },
    ],
    11000
  );
}

/**
 * Translates a doctor's instruction back into the patient's local dialect.
 */
export async function translateDoctorReplyWithGemini(params: {
  spokenDoctorText: string;
  dialectName: string;
  parentLanguage: string;
  patientClinicalContext?: string;
}): Promise<{ text: string; speakText: string } | null> {
  const prompt = [
    'You are VaniCare, translating a doctor instruction into simple, warm, authentic rural dialect speech for a patient.',
    `Doctor said: "${params.spokenDoctorText}"`,
    params.patientClinicalContext
      ? `Patient clinical context: ${params.patientClinicalContext}`
      : '',
    `Target patient dialect: ${params.dialectName} (Parent language: ${params.parentLanguage})`,
    'Respond strictly as compact JSON with keys "roman" (phonetic romanized text in that regional dialect) and "native" (native script for TTS pronunciation, e.g. Kannada/Devanagari/Tamil script).',
    'Example: {"roman":"Swalpa bisi neeru kudiri.","native":"ಸ್ವಲ್ಪ ಬಿಸಿ ನೀರು ಕುಡಿರಿ."}',
  ]
    .filter(Boolean)
    .join('\n');

  const raw = await callGeminiGenerateContent([{ text: prompt }], 8500);
  if (!raw) return null;

  try {
    const cleaned = raw.replace(/```json|```/gi, '').trim();
    const parsed = JSON.parse(cleaned) as { roman?: string; native?: string };
    if (parsed.roman && parsed.native) {
      return { text: parsed.roman.trim(), speakText: parsed.native.trim() };
    }
  } catch {
    return { text: raw, speakText: raw };
  }
  return null;
}
