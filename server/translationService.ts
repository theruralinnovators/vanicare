import type {
  DialectProfile,
  DialectTermMapping,
  DoctorLanguageCode,
  MatchedTerm,
  SeverityLevel,
  SymptomCategory,
  TranscriptionSource,
  TranslationResult,
} from '../src/types/vanicare.js';
import { translateClinicalWithGemini } from './geminiService.js';

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text: string): string[] {
  return normalizeText(text).split(' ').filter((w) => w.length >= 2);
}

function scoreMappingMatch(transcript: string, mapping: DialectTermMapping): number {
  const normTranscript = normalizeText(transcript);
  const normPhrase = normalizeText(mapping.localPhrase);
  const normScript = normalizeText(mapping.nativeScript || '');

  if (!normTranscript) return 0;

  // Exact or full-phrase containment match
  if (
    (normPhrase && normTranscript.includes(normPhrase)) ||
    (normScript && normTranscript.includes(normScript))
  ) {
    return 0.98;
  }

  if (normPhrase && normPhrase.includes(normTranscript) && normTranscript.length >= 5) {
    return 0.92;
  }

  const transcriptTokens = tokenize(transcript);
  if (transcriptTokens.length === 0) return 0;

  const phraseTokens = new Set([
    ...tokenize(mapping.localPhrase),
    ...tokenize(mapping.nativeScript || ''),
    ...mapping.dictionaryTokens.flatMap((t) => tokenize(t)),
  ]);

  let hits = 0;
  for (const token of transcriptTokens) {
    if (phraseTokens.has(token)) {
      hits += 1;
      continue;
    }
    // Partial stem match for regional verb inflection (e.g. "bandeti" vs "bandayti")
    for (const candidate of phraseTokens) {
      if (
        candidate.length >= 4 &&
        token.length >= 4 &&
        (candidate.startsWith(token.slice(0, 4)) || token.startsWith(candidate.slice(0, 4)))
      ) {
        hits += 0.65;
        break;
      }
    }
  }

  // Check multi-word dictionary tokens directly
  for (const dictToken of mapping.dictionaryTokens) {
    const normDict = normalizeText(dictToken);
    if (normDict && normDict.includes(' ') && normTranscript.includes(normDict)) {
      hits += 1.2;
    }
  }

  const ratio = hits / Math.max(transcriptTokens.length, 2);
  return Math.min(0.95, Number(ratio.toFixed(2)));
}

const GENERIC_SYMPTOM_FALLBACK: Array<{
  keywords: string[];
  category: SymptomCategory;
  severity: SeverityLevel;
  meanings: Record<DoctorLanguageCode, string>;
}> = [
  {
    keywords: ['fever', 'jwara', 'bukhar', 'taap', 'bisi', 'hot', 'heat', 'ಜ್ವರ', 'बुखार', 'ताप'],
    category: 'Fever',
    severity: 'moderate',
    meanings: {
      en: 'Patient reports fever and elevated body temperature.',
      hi: 'मरीज़ को बुखार और शरीर में गर्मी महसूस हो रही है।',
      kn: 'ರೋಗಿಗೆ ಜ್ವರ ಮತ್ತು ಮೈ ಬಿಸಿಯಾಗಿದೆ.',
      ta: 'நோயாளிக்கு காய்ச்சல் மற்றும் உடல் சூடு உள்ளது.',
    },
  },
  {
    keywords: ['stomach', 'hotte', 'banje', 'pet', 'potat', 'acid', 'uri', 'burning', 'ಹೊಟ್ಟೆ', 'ಬಂಜೆ', 'पेट'],
    category: 'Stomach',
    severity: 'routine',
    meanings: {
      en: 'Patient reports stomach discomfort and burning sensation.',
      hi: 'मरीज़ को पेट में जलन और दर्द की समस्या है।',
      kn: 'ರೋಗಿಗೆ ಹೊಟ್ಟೆಯಲ್ಲಿ ಉರಿ ಮತ್ತು ನೋವು ಇದೆ.',
      ta: 'நோயாளிக்கு வயிற்று எரிச்சல் மற்றும் வலி உள்ளது.',
    },
  },
  {
    keywords: ['breath', 'usiru', 'usiraata', 'saans', 'shwas', 'chest', 'edi', 'chhati', 'ಎದೆ', 'ಉಸಿರು'],
    category: 'Breathing',
    severity: 'urgent',
    meanings: {
      en: 'URGENT: Patient reports chest tightness or difficulty breathing.',
      hi: 'तत्काल ध्यान दें: मरीज़ को सीने में जकड़न या सांस लेने में दिक्कत है।',
      kn: 'ತುರ್ತು: ರೋಗಿಗೆ ಎದೆಯಲ್ಲಿ ಬಿಗಿತ ಅಥವಾ ಉಸಿರಾಟದ ತೊಂದರೆ ಇದೆ.',
      ta: 'அவசரம்: நோயாளிக்கு நெஞ்சு இறுக்கம் அல்லது மூச்சுத் திணறல் உள்ளது.',
    },
  },
  {
    keywords: ['dizzy', 'tale', 'chakkar', 'matha', 'doka', 'tiruguthundu', 'sutti', 'ತಲೆ', 'चक्कर'],
    category: 'Dizziness',
    severity: 'moderate',
    meanings: {
      en: 'Patient reports dizziness and spinning sensation.',
      hi: 'मरीज़ को चक्कर आने की शिकायत है।',
      kn: 'ರೋಗಿಗೆ ತಲೆ ಸುತ್ತುವಿಕೆ ಅನುಭವವಾಗುತ್ತಿದೆ.',
      ta: 'நோயாளிக்கு தலை சுற்றல் உள்ளது.',
    },
  },
];

async function tryOptionalLlmClinicalSummary(
  transcript: string,
  dialectName: string,
  targetLanguage: DoctorLanguageCode,
  matchedTerms: MatchedTerm[]
): Promise<string | null> {
  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  if (!openAiKey) return null;

  const targetNames: Record<DoctorLanguageCode, string> = {
    en: 'English',
    hi: 'Hindi',
    kn: 'Standard Kannada',
    ta: 'Tamil',
  };

  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openAiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0.2,
        messages: [
          {
            role: 'system',
            content:
              'You are a clinical medical interpreter for rural India. Produce 1-2 concise, accurate clinical sentences for a doctor.',
          },
          {
            role: 'user',
            content: `Dialect: ${dialectName}\nPatient transcript: "${transcript}"\nMatched glossary terms: ${JSON.stringify(
              matchedTerms.map((m) => ({ local: m.localPhrase, medical: m.medicalMeaning }))
            )}\nTranslate into clear clinical ${targetNames[targetLanguage]}:`,
          },
        ],
      }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return json.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}

export async function translateDialectTranscript(params: {
  transcript: string;
  transcriptionSource: TranscriptionSource;
  dictionaryContextUsed: string[];
  dialect: DialectProfile;
  targetLanguage: DoctorLanguageCode;
  mappings: DialectTermMapping[];
}): Promise<TranslationResult> {
  const { transcript, transcriptionSource, dictionaryContextUsed, dialect, targetLanguage, mappings } =
    params;

  const dialectMappings = mappings.filter((m) => m.dialectId === dialect.id);

  const scored = dialectMappings
    .map((mapping) => ({
      mapping,
      confidence: scoreMappingMatch(transcript, mapping),
    }))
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

  let clinicalTranslation = '';
  const extractedSymptoms: TranslationResult['extractedSymptoms'] = [];

  if (scored.length > 0) {
    const primary = scored[0].mapping;
    const secondary = scored.slice(1, 3).map((s) => s.mapping);

    const primarySentence =
      primary.clinicalTranslations[targetLanguage] ||
      primary.clinicalTranslations.en ||
      primary.medicalMeaning;

    const extraSentences = secondary
      .filter((s) => s.id !== primary.id)
      .map((s) => s.clinicalTranslations[targetLanguage] || s.medicalMeaning);

    clinicalTranslation = [primarySentence, ...extraSentences].join(' ');

    for (const { mapping } of scored.slice(0, 3)) {
      extractedSymptoms.push({
        label: mapping.medicalMeaning,
        category: mapping.category,
        severity: mapping.severity,
      });
    }
  } else {
    // Keyword fallback across common rural symptoms
    const norm = normalizeText(transcript);
    const keywordMatch = GENERIC_SYMPTOM_FALLBACK.find((fb) =>
      fb.keywords.some((kw) => norm.includes(kw))
    );

    if (keywordMatch) {
      clinicalTranslation = keywordMatch.meanings[targetLanguage];
      extractedSymptoms.push({
        label: keywordMatch.meanings.en,
        category: keywordMatch.category,
        severity: keywordMatch.severity,
      });
    } else {
      const genericMsg: Record<DoctorLanguageCode, string> = {
        en: `Patient (${dialect.name}) reports: "${transcript}". Please evaluate symptoms and confirm discomfort location.`,
        hi: `मरीज़ (${dialect.name}) कह रहे हैं: "${transcript}"। कृपया लक्षणों की जांच करें।`,
        kn: `ರೋಗಿ (${dialect.name}) ಹೇಳುತ್ತಿದ್ದಾರೆ: "${transcript}". ದಯವಿಟ್ಟು ಲಕ್ಷಣಗಳನ್ನು ಪರಿಶೀಲಿಸಿ.`,
        ta: `நோயாளி (${dialect.name}) கூறுவது: "${transcript}". தயவுசெய்து அறிகுறிகளை பரிசோதிக்கவும்.`,
      };
      clinicalTranslation = genericMsg[targetLanguage];
      extractedSymptoms.push({
        label: 'Unmapped regional symptom — verify with patient',
        category: 'General',
        severity: 'routine',
      });
    }
  }

  let translationEngine: TranslationResult['translationEngine'] = 'glossary';
  let finalSymptoms = extractedSymptoms;
  let aiTriageAlert: string | undefined;

  // Priority 1: Gemini AI clinical translation + symptom extraction + triage when GEMINI_API_KEY is configured
  const geminiOut = await translateClinicalWithGemini({
    transcript,
    dialectName: dialect.name,
    targetLanguage,
    matchedTerms,
  });
  if (geminiOut) {
    clinicalTranslation = geminiOut.clinicalTranslation;
    translationEngine = 'gemini';
    if (geminiOut.extractedSymptoms && geminiOut.extractedSymptoms.length > 0) {
      finalSymptoms = geminiOut.extractedSymptoms;
    }
    if (geminiOut.triageAlert) {
      aiTriageAlert = geminiOut.triageAlert;
    }
  } else {
    // Priority 2: OpenAI clinical refinement when OPENAI_API_KEY is configured
    const llmText = await tryOptionalLlmClinicalSummary(
      transcript,
      dialect.name,
      targetLanguage,
      matchedTerms
    );
    if (llmText) {
      clinicalTranslation = llmText;
      translationEngine = 'openai';
    }
  }

  const hasUrgent = finalSymptoms.some((s) => s.severity === 'urgent');
  const triageAlert =
    aiTriageAlert ||
    (hasUrgent
      ? 'Priority Triage: Cardiopulmonary / Breathing symptom detected — assess vitals immediately.'
      : undefined);

  return {
    transcript,
    transcriptionSource,
    translationEngine,
    dictionaryContextUsed,
    dialectId: dialect.id,
    dialectName: dialect.name,
    targetLanguage,
    matchedTerms,
    clinicalTranslation,
    extractedSymptoms: finalSymptoms,
    triageAlert,
  };
}
