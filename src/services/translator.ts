import { DOCTOR_REPLY_TEMPLATES } from '../data/seedDialects';
import type {
  DialectProfile,
  DialectTermMapping,
  DoctorLanguageCode,
  MatchedTerm,
  TranscriptionSource,
  TranslationResult,
} from '../types/vanicare';
import { buildDictionaryContext } from './dialectStore';

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function clientSideDialectTranslate(params: {
  transcript: string;
  transcriptionSource: TranscriptionSource;
  dictionaryContextUsed: string[];
  dialect: DialectProfile;
  targetLanguage: DoctorLanguageCode;
  mappings: DialectTermMapping[];
}): TranslationResult {
  const { transcript, transcriptionSource, dictionaryContextUsed, dialect, targetLanguage, mappings } =
    params;
  const normTranscript = normalizeText(transcript);
  const dialectMappings = mappings.filter((m) => m.dialectId === dialect.id);

  const scored = dialectMappings
    .map((mapping) => {
      const normPhrase = normalizeText(mapping.localPhrase);
      const normScript = normalizeText(mapping.nativeScript || '');
      if (
        (normPhrase && normTranscript.includes(normPhrase)) ||
        (normScript && normTranscript.includes(normScript))
      ) {
        return { mapping, confidence: 0.98 };
      }
      const words = normTranscript.split(' ').filter((w) => w.length >= 2);
      const targetTokens = new Set([
        ...normPhrase.split(' '),
        ...mapping.dictionaryTokens.flatMap((t) => normalizeText(t).split(' ')),
      ]);
      const hits = words.filter((w) => targetTokens.has(w)).length;
      const confidence = words.length ? Math.min(0.92, hits / Math.max(words.length, 2)) : 0;
      return { mapping, confidence };
    })
    .filter((item, _idx, arr) => {
      const topScore = Math.max(...arr.map((x) => x.confidence));
      return item.confidence >= 0.35 && (item.confidence === topScore || item.confidence >= 0.6);
    })
    .sort((a, b) => b.confidence - a.confidence);

  const matchedTerms: MatchedTerm[] = scored.slice(0, 3).map(({ mapping, confidence }) => ({
    mappingId: mapping.id,
    localPhrase: mapping.localPhrase,
    nativeScript: mapping.nativeScript,
    medicalMeaning: mapping.medicalMeaning,
    category: mapping.category,
    severity: mapping.severity,
    confidence,
  }));

  const primary = scored[0]?.mapping;
  const clinicalTranslation = primary
    ? primary.clinicalTranslations[targetLanguage] || primary.medicalMeaning
    : `Patient (${dialect.name}) reports: "${transcript}". Please evaluate symptoms.`;

  const extractedSymptoms = primary
    ? scored.slice(0, 3).map((s) => ({
        label: s.mapping.medicalMeaning,
        category: s.mapping.category,
        severity: s.mapping.severity,
      }))
    : [
        {
          label: 'General clinical evaluation needed',
          category: 'General' as const,
          severity: 'routine' as const,
        },
      ];

  const hasUrgent = extractedSymptoms.some((s) => s.severity === 'urgent');

  return {
    transcript,
    transcriptionSource,
    dictionaryContextUsed,
    dialectId: dialect.id,
    dialectName: dialect.name,
    targetLanguage,
    matchedTerms,
    clinicalTranslation,
    extractedSymptoms,
    triageAlert: hasUrgent
      ? 'Priority Triage: Cardiopulmonary / Breathing symptom detected — assess vitals immediately.'
      : undefined,
  };
}

export async function transcribeAudioWithContext(params: {
  audioBase64?: string;
  mimeType?: string;
  dialectId: string;
  browserTranscript?: string;
  mappings: DialectTermMapping[];
}): Promise<{
  transcript: string;
  source: TranscriptionSource;
  dictionaryContextUsed: string[];
}> {
  const dictionaryContext = buildDictionaryContext(params.dialectId, params.mappings);

  try {
    const res = await fetch('/api/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audioBase64: params.audioBase64,
        mimeType: params.mimeType,
        dialectId: params.dialectId,
        browserTranscript: params.browserTranscript,
        customDictionaryContext: dictionaryContext,
        customMappings: params.mappings.filter((m) => m.dialectId === params.dialectId),
      }),
    });

    if (res.ok) {
      return (await res.json()) as {
        transcript: string;
        source: TranscriptionSource;
        dictionaryContextUsed: string[];
      };
    }
  } catch {
    // Offline fallback below
  }

  const dialectMappings = params.mappings.filter((m) => m.dialectId === params.dialectId);
  if (params.browserTranscript?.trim()) {
    return {
      transcript: params.browserTranscript.trim(),
      source: 'web-speech',
      dictionaryContextUsed: dictionaryContext,
    };
  }
  return {
    transcript: dialectMappings[0]?.localPhrase || 'Mai bisi aageti, jwara bandayti',
    source: 'demo-fallback',
    dictionaryContextUsed: dictionaryContext,
  };
}

export async function runPatientToDoctorTranslation(params: {
  transcript: string;
  transcriptionSource: TranscriptionSource;
  dictionaryContextUsed: string[];
  dialect: DialectProfile;
  targetLanguage: DoctorLanguageCode;
  mappings: DialectTermMapping[];
}): Promise<TranslationResult> {
  try {
    const res = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transcript: params.transcript,
        transcriptionSource: params.transcriptionSource,
        dictionaryContextUsed: params.dictionaryContextUsed,
        dialectId: params.dialect.id,
        targetLanguage: params.targetLanguage,
        customMappings: params.mappings,
        customDialect: params.dialect,
      }),
    });
    if (res.ok) {
      return (await res.json()) as TranslationResult;
    }
  } catch {
    // Offline fallback below
  }

  return clientSideDialectTranslate(params);
}

export function translateDoctorReplyToDialect(params: {
  templateId?: string;
  spokenDoctorText?: string;
  dialect: DialectProfile;
}): { text: string; speakText: string; bcp47: string } {
  const { templateId, spokenDoctorText, dialect } = params;

  if (templateId) {
    const tpl = DOCTOR_REPLY_TEMPLATES.find((t) => t.id === templateId);
    if (tpl) {
      const local = tpl.dialectReplies[dialect.id];
      if (local) {
        return { text: local.text, speakText: local.speakText, bcp47: dialect.bcp47 };
      }
      // Fallback for newly added custom dialects using parent language cues
      if (dialect.parentLanguage.toLowerCase().includes('kannada')) {
        return { ...tpl.dialectReplies['kn-dharwad'], bcp47: 'kn-IN' };
      }
      if (dialect.parentLanguage.toLowerCase().includes('marathi')) {
        return { ...tpl.dialectReplies['mr-vidarbha'], bcp47: 'mr-IN' };
      }
      return { ...tpl.dialectReplies['bho-rural'], bcp47: dialect.bcp47 };
    }
  }

  const raw = (spokenDoctorText || '').trim();
  const lower = raw.toLowerCase();

  // Match common doctor instructions spoken via microphone
  if (lower.includes('water') || lower.includes('ors') || lower.includes('rest')) {
    return translateDoctorReplyToDialect({ templateId: 'reply-ors-water', dialect });
  }
  if (lower.includes('tablet') || lower.includes('medicine') || lower.includes('food') || lower.includes('pill')) {
    return translateDoctorReplyToDialect({ templateId: 'reply-tablet-after-food', dialect });
  }
  if (lower.includes('check') || lower.includes('pressure') || lower.includes('bp') || lower.includes('sit')) {
    return translateDoctorReplyToDialect({ templateId: 'reply-checkup-now', dialect });
  }

  return {
    text: raw || 'Please follow the doctor instructions and take medicine on time.',
    speakText: raw || 'Please follow the doctor instructions and take medicine on time.',
    bcp47: dialect.bcp47,
  };
}

export async function translateDoctorReplyViaApi(params: {
  spokenDoctorText?: string;
  audioBase64?: string;
  mimeType?: string;
  doctorLanguageName?: string;
  doctorBcp47?: string;
  templateId?: string;
  patientClinicalContext?: string;
  dialect: DialectProfile;
}): Promise<{
  text: string;
  speakText: string;
  doctorPhrase: string;
  bcp47: string;
  engine: 'gemini' | 'fallback';
}> {
  try {
    const res = await fetch('/api/doctor-reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        spokenDoctorText: params.spokenDoctorText,
        audioBase64: params.audioBase64,
        mimeType: params.mimeType,
        doctorLanguageName: params.doctorLanguageName,
        doctorBcp47: params.doctorBcp47,
        patientClinicalContext: params.patientClinicalContext,
        dialectId: params.dialect.id,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        text?: string;
        speakText?: string;
        doctorPhrase?: string;
        bcp47?: string;
        engine?: string;
      };
      if (data.engine === 'gemini' && data.text && data.speakText) {
        return {
          text: data.text,
          speakText: data.speakText,
          doctorPhrase: data.doctorPhrase || params.spokenDoctorText || '',
          bcp47: data.bcp47 || params.dialect.bcp47,
          engine: 'gemini',
        };
      }
    }
  } catch {
    // Offline fallback below
  }

  const fb = translateDoctorReplyToDialect({
    templateId: params.templateId,
    spokenDoctorText: params.spokenDoctorText,
    dialect: params.dialect,
  });
  return {
    ...fb,
    doctorPhrase: params.spokenDoctorText || '',
    engine: 'fallback',
  };
}
