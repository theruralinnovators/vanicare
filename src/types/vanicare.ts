export type DoctorLanguageCode = 'en' | 'hi' | 'kn' | 'ta';

export type SymptomCategory =
  | 'Fever'
  | 'Stomach'
  | 'Pain'
  | 'Breathing'
  | 'Dizziness'
  | 'General';

export type SeverityLevel = 'routine' | 'moderate' | 'urgent';

export interface DoctorLanguageOption {
  code: DoctorLanguageCode;
  name: string;
  nativeName: string;
  bcp47: string;
  badgeColor: string;
  greetingAudio: string;
}

export interface DialectProfile {
  id: string;
  name: string;
  nativeName: string;
  parentLanguage: string;
  region: string;
  bcp47: string;
  accentColor: 'teal' | 'amber' | 'indigo' | 'rose' | 'emerald';
  voicePrompt: string;
  isCustom?: boolean;
}

export interface DialectTermMapping {
  id: string;
  dialectId: string;
  conceptKey?: string;
  localPhrase: string;
  nativeScript: string;
  medicalMeaning: string;
  category: SymptomCategory;
  severity: SeverityLevel;
  clinicalTranslations: Record<DoctorLanguageCode, string>;
  dictionaryTokens: string[];
  sampleAudioDataUrl?: string;
  contributor: string;
  upvotes: number;
  verified: boolean;
  createdAt: string;
}

export interface MatchedTerm {
  mappingId: string;
  localPhrase: string;
  nativeScript: string;
  medicalMeaning: string;
  category: SymptomCategory;
  severity: SeverityLevel;
  confidence: number;
}

export type TranscriptionSource =
  | 'wispr-flow'
  | 'gemini-audio'
  | 'web-speech'
  | 'demo-fallback';

export interface TranslationResult {
  transcript: string;
  transcriptionSource: TranscriptionSource;
  translationEngine?: 'gemini' | 'openai' | 'glossary';
  dictionaryContextUsed: string[];
  dialectId: string;
  dialectName: string;
  targetLanguage: DoctorLanguageCode;
  matchedTerms: MatchedTerm[];
  clinicalTranslation: string;
  extractedSymptoms: Array<{
    label: string;
    category: SymptomCategory;
    severity: SeverityLevel;
  }>;
  triageAlert?: string;
}

export interface DoctorReplyTemplate {
  id: string;
  iconKey: 'water' | 'medicine' | 'checkup' | 'rest';
  doctorText: Record<DoctorLanguageCode, string>;
  dialectReplies: Record<string, { text: string; speakText: string }>;
}
