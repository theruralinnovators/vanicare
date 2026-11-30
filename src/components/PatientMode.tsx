import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Droplets,
  Ear,
  Flame,
  HeartPulse,
  Languages,
  Loader2,
  MessageCircleHeart,
  Mic,
  MicOff,
  Pill,
  RotateCcw,
  Sparkles,
  Square,
  Stethoscope,
  Thermometer,
  UserCheck,
  Volume2,
  VolumeX,
  Wind,
} from 'lucide-react';
import { DOCTOR_LANGUAGES, DOCTOR_REPLY_TEMPLATES } from '../data/seedDialects';
import { buildDictionaryContext } from '../services/dialectStore';
import {
  ActiveRecordingSession,
  playAudioSampleOrSpeak,
  speakText,
  startAudioCapture,
  stopSpeaking,
} from '../services/speechService';
import {
  runPatientToDoctorTranslation,
  transcribeAudioWithContext,
  translateDoctorReplyViaApi,
} from '../services/translator';
import type {
  DialectProfile,
  DialectTermMapping,
  DoctorLanguageCode,
  SymptomCategory,
  TranscriptionSource,
  TranslationResult,
} from '../types/vanicare';
import { AudioWave } from './AudioWave';

type PipelineState = 'idle' | 'listening' | 'translating' | 'speaking';

interface PatientModeProps {
  dialects: DialectProfile[];
  mappings: DialectTermMapping[];
  selectedDialectId: string;
  onSelectDialect: (id: string) => void;
  targetLanguage: DoctorLanguageCode;
  onSelectTargetLanguage: (lang: DoctorLanguageCode) => void;
}

const ACCENT_MAP: Record<
  DialectProfile['accentColor'],
  { card: string; active: string; badge: string }
> = {
  teal: {
    card: 'border-teal-200 bg-white hover:border-teal-400',
    active: 'border-teal-700 bg-teal-700 text-white shadow-lg ring-4 ring-teal-200',
    badge: 'bg-teal-100 text-teal-900',
  },
  amber: {
    card: 'border-amber-200 bg-white hover:border-amber-400',
    active: 'border-amber-600 bg-amber-600 text-white shadow-lg ring-4 ring-amber-200',
    badge: 'bg-amber-100 text-amber-900',
  },
  indigo: {
    card: 'border-indigo-200 bg-white hover:border-indigo-400',
    active: 'border-indigo-700 bg-indigo-700 text-white shadow-lg ring-4 ring-indigo-200',
    badge: 'bg-indigo-100 text-indigo-900',
  },
  rose: {
    card: 'border-rose-200 bg-white hover:border-rose-400',
    active: 'border-rose-700 bg-rose-700 text-white shadow-lg ring-4 ring-rose-200',
    badge: 'bg-rose-100 text-rose-900',
  },
  emerald: {
    card: 'border-emerald-200 bg-white hover:border-emerald-400',
    active: 'border-emerald-700 bg-emerald-700 text-white shadow-lg ring-4 ring-emerald-200',
    badge: 'bg-emerald-100 text-emerald-900',
  },
};

function getCategoryIcon(category: SymptomCategory) {
  switch (category) {
    case 'Fever':
      return <Thermometer className="w-7 h-7" />;
    case 'Stomach':
      return <Flame className="w-7 h-7" />;
    case 'Breathing':
      return <Wind className="w-7 h-7" />;
    case 'Dizziness':
      return <Activity className="w-7 h-7" />;
    case 'Pain':
      return <HeartPulse className="w-7 h-7" />;
    default:
      return <Stethoscope className="w-7 h-7" />;
  }
}

export const PatientMode: React.FC<PatientModeProps> = ({
  dialects,
  mappings,
  selectedDialectId,
  onSelectDialect,
  targetLanguage,
  onSelectTargetLanguage,
}) => {
  const [pipelineState, setPipelineState] = useState<PipelineState>('idle');
  const [voiceGuideEnabled, setVoiceGuideEnabled] = useState(true);
  const [liveLevels, setLiveLevels] = useState<number[]>([]);
  const [result, setResult] = useState<TranslationResult | null>(null);
  const [showDoctorReply, setShowDoctorReply] = useState(false);
  const [doctorListening, setDoctorListening] = useState(false);
  const [doctorReplying, setDoctorReplying] = useState(false);
  const [doctorReplyOutput, setDoctorReplyOutput] = useState<{
    doctorPhrase: string;
    patientText: string;
    speakText: string;
    engine: 'gemini' | 'fallback';
  } | null>(null);
  const [speakingReply, setSpeakingReply] = useState(false);

  const recordingRef = useRef<ActiveRecordingSession | null>(null);
  const unsubLevelsRef = useRef<(() => void) | null>(null);
  const doctorRecordingRef = useRef<ActiveRecordingSession | null>(null);

  const activeDialect = useMemo(
    () => dialects.find((d) => d.id === selectedDialectId) || dialects[0],
    [dialects, selectedDialectId]
  );

  const activeDoctorLang = useMemo(
    () => DOCTOR_LANGUAGES.find((l) => l.code === targetLanguage) || DOCTOR_LANGUAGES[0],
    [targetLanguage]
  );

  const dialectMappings = useMemo(
    () => mappings.filter((m) => m.dialectId === activeDialect.id),
    [mappings, activeDialect.id]
  );

  const dictionaryContext = useMemo(
    () => buildDictionaryContext(activeDialect.id, mappings),
    [activeDialect.id, mappings]
  );

  useEffect(() => {
    return () => {
      stopSpeaking();
      unsubLevelsRef.current?.();
    };
  }, []);

  const speakTranslation = (text: string, rate: number) => {
    setPipelineState('speaking');
    speakText({
      text,
      bcp47: activeDoctorLang.bcp47,
      rate,
      onEnd: () => {
        setPipelineState('idle');
      },
    });
  };

  const handleSelectDialectCard = (dialect: DialectProfile) => {
    onSelectDialect(dialect.id);
    if (voiceGuideEnabled) {
      speakText({ text: dialect.voicePrompt, bcp47: dialect.bcp47, rate: 0.95 });
    }
  };

  const handleSelectDoctorLang = (code: DoctorLanguageCode) => {
    onSelectTargetLanguage(code);
    const langObj = DOCTOR_LANGUAGES.find((l) => l.code === code);
    if (langObj && voiceGuideEnabled) {
      speakText({ text: langObj.greetingAudio, bcp47: langObj.bcp47, rate: 0.98 });
    }
  };

  const processTranscriptAndTranslate = async (params: {
    transcript: string;
    source: TranscriptionSource;
    dictionaryContextUsed: string[];
  }) => {
    setPipelineState('translating');
    const translated = await runPatientToDoctorTranslation({
      transcript: params.transcript,
      transcriptionSource: params.source,
      dictionaryContextUsed: params.dictionaryContextUsed,
      dialect: activeDialect,
      targetLanguage,
      mappings,
    });
    setResult(translated);
    // Mandatory automatic voice output to the doctor
    speakTranslation(translated.clinicalTranslation, 1.0);
  };

  const handleTapAndSpeak = async () => {
    if (pipelineState === 'listening') {
      // Stop recording and run Wispr Flow -> Dialect Translation -> Auto TTS
      setPipelineState('translating');
      unsubLevelsRef.current?.();
      unsubLevelsRef.current = null;

      const session = recordingRef.current;
      recordingRef.current = null;
      if (!session) {
        setPipelineState('idle');
        return;
      }

      const captured = await session.stop();
      const stt = await transcribeAudioWithContext({
        audioBase64: captured.audioBase64,
        mimeType: captured.mimeType,
        dialectId: activeDialect.id,
        browserTranscript: captured.browserTranscript,
        mappings,
      });

      await processTranscriptAndTranslate({
        transcript: stt.transcript,
        source: stt.source,
        dictionaryContextUsed: stt.dictionaryContextUsed,
      });
      return;
    }

    if (pipelineState === 'speaking') {
      stopSpeaking();
      setPipelineState('idle');
      return;
    }

    if (pipelineState === 'translating') return;

    stopSpeaking();
    setPipelineState('listening');
    const session = await startAudioCapture(activeDialect.bcp47);
    recordingRef.current = session;
    unsubLevelsRef.current = session.subscribeLevel((levels) => setLiveLevels(levels));
  };

  /**
   * Zero-typing one-tap voice phrase card (plays volunteer sample or dialect speech,
   * then runs the complete Wispr Flow dictionary_context + translation + TTS pipeline).
   */
  const handleQuickSymptomTap = async (mapping: DialectTermMapping) => {
    if (pipelineState === 'listening' || pipelineState === 'translating') return;
    stopSpeaking();
    setPipelineState('translating');

    // Brief visual pronunciation preview if audio sample exists
    if (mapping.sampleAudioDataUrl) {
      playAudioSampleOrSpeak({
        sampleAudioDataUrl: mapping.sampleAudioDataUrl,
        fallbackText: mapping.nativeScript || mapping.localPhrase,
        bcp47: activeDialect.bcp47,
      });
    }

    const stt = await transcribeAudioWithContext({
      dialectId: activeDialect.id,
      browserTranscript: mapping.localPhrase,
      mappings,
    });

    await processTranscriptAndTranslate({
      transcript: stt.transcript,
      source: stt.source,
      dictionaryContextUsed: stt.dictionaryContextUsed,
    });
  };

  const handleDoctorTemplateReply = async (templateId: string) => {
    const tpl = DOCTOR_REPLY_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl || doctorReplying) return;
    stopSpeaking();
    setDoctorReplying(true);
    const doctorText = tpl.doctorText[targetLanguage] || tpl.doctorText.en;
    const localized = await translateDoctorReplyViaApi({
      spokenDoctorText: doctorText,
      templateId,
      doctorLanguageName: activeDoctorLang.name,
      doctorBcp47: activeDoctorLang.bcp47,
      patientClinicalContext: result?.clinicalTranslation,
      dialect: activeDialect,
    });
    setDoctorReplying(false);
    setDoctorReplyOutput({
      doctorPhrase: doctorText,
      patientText: localized.text,
      speakText: localized.speakText,
      engine: localized.engine,
    });
    setSpeakingReply(true);
    speakText({
      text: localized.speakText,
      romanFallbackText: localized.text,
      bcp47: localized.bcp47,
      rate: 0.92,
      onEnd: () => setSpeakingReply(false),
    });
  };

  const handleDoctorMicReply = async () => {
    if (doctorListening) {
      setDoctorListening(false);
      const session = doctorRecordingRef.current;
      doctorRecordingRef.current = null;
      if (!session) return;
      setDoctorReplying(true);
      const captured = await session.stop();
      const localized = await translateDoctorReplyViaApi({
        spokenDoctorText: captured.browserTranscript || undefined,
        audioBase64: captured.audioBase64,
        mimeType: captured.mimeType,
        doctorLanguageName: activeDoctorLang.name,
        doctorBcp47: activeDoctorLang.bcp47,
        patientClinicalContext: result?.clinicalTranslation,
        dialect: activeDialect,
      });
      setDoctorReplying(false);
      setDoctorReplyOutput({
        doctorPhrase: localized.doctorPhrase,
        patientText: localized.text,
        speakText: localized.speakText,
        engine: localized.engine,
      });
      setSpeakingReply(true);
      speakText({
        text: localized.speakText,
        romanFallbackText: localized.text,
        bcp47: localized.bcp47,
        rate: 0.92,
        onEnd: () => setSpeakingReply(false),
      });
      return;
    }

    stopSpeaking();
    setDoctorListening(true);
    doctorRecordingRef.current = await startAudioCapture(activeDoctorLang.bcp47);
  };

  return (
    <div className="space-y-5 pb-12">
      {/* Top Voice Guidance Strip (Zero typing) */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border-2 border-teal-200 rounded-2xl p-3 sm:p-4 shadow-sm">
        <button
          type="button"
          onClick={() =>
            speakText({
              text: activeDialect.voicePrompt,
              bcp47: activeDialect.bcp47,
              rate: 0.95,
            })
          }
          className="min-h-[64px] flex-1 rounded-xl bg-teal-50 hover:bg-teal-100 border border-teal-300 px-4 py-3 flex items-center gap-3 text-left transition"
        >
          <span className="w-12 h-12 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0">
            <Volume2 className="w-7 h-7" />
          </span>
          <div>
            <p className="text-sm font-extrabold text-teal-950">
              Hear Voice Instructions ({activeDialect.name})
            </p>
            <p className="text-xs sm:text-sm font-medium text-teal-800">
              {activeDialect.voicePrompt}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            const next = !voiceGuideEnabled;
            setVoiceGuideEnabled(next);
            if (!next) stopSpeaking();
          }}
          className={`min-h-[64px] px-4 rounded-xl border-2 font-bold text-sm flex items-center gap-2 transition ${
            voiceGuideEnabled
              ? 'bg-amber-50 border-amber-400 text-amber-950'
              : 'bg-slate-100 border-slate-300 text-slate-700'
          }`}
          aria-pressed={voiceGuideEnabled}
        >
          {voiceGuideEnabled ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
          <span>{voiceGuideEnabled ? 'Voice Prompts ON' : 'Prompts Muted'}</span>
        </button>
      </div>

      {/* Step 1: Patient Dialect Selector (Large Color-Coded Icon Cards) */}
      <section aria-labelledby="patient-dialect-heading" className="space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <h2
            id="patient-dialect-heading"
            className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2"
          >
            <span className="w-8 h-8 rounded-full bg-teal-700 text-white flex items-center justify-center text-sm font-black">
              1
            </span>
            <span>Patient&apos;s Regional Dialect</span>
          </h2>
          <span className="text-xs font-bold text-teal-800 bg-teal-100 px-2.5 py-1 rounded-full">
            {dictionaryContext.length} Wispr Terms Active
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {dialects.map((dialect) => {
            const isSelected = dialect.id === activeDialect.id;
            const theme = ACCENT_MAP[dialect.accentColor] || ACCENT_MAP.teal;
            return (
              <div
                key={dialect.id}
                className={`relative rounded-2xl border-2 transition-all ${
                  isSelected ? theme.active : theme.card
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSelectDialectCard(dialect)}
                  className="w-full min-h-[82px] p-3 text-left flex flex-col justify-between gap-1 rounded-2xl"
                >
                  <div className="flex items-center justify-between gap-1 w-full">
                    <span
                      className={`text-[11px] font-extrabold uppercase tracking-wide px-2 py-0.5 rounded-full ${
                        isSelected ? 'bg-white/20 text-white' : theme.badge
                      }`}
                    >
                      {dialect.parentLanguage}
                    </span>
                    <Volume2
                      className={`w-4 h-4 shrink-0 ${
                        isSelected ? 'text-white' : 'text-slate-500'
                      }`}
                    />
                  </div>
                  <div>
                    <div className="font-extrabold text-sm sm:text-base leading-tight">
                      {dialect.name}
                    </div>
                    <div
                      className={`text-xs font-semibold mt-0.5 ${
                        isSelected ? 'text-white/90' : 'text-slate-600'
                      }`}
                    >
                      {dialect.nativeName}
                    </div>
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Step 2: Doctor's Target Language (Large Touch Targets) */}
      <section aria-labelledby="doctor-lang-heading" className="space-y-2.5">
        <h2
          id="doctor-lang-heading"
          className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2 px-1"
        >
          <span className="w-8 h-8 rounded-full bg-sky-700 text-white flex items-center justify-center text-sm font-black">
            2
          </span>
          <span>Doctor&apos;s Spoken Language</span>
        </h2>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {DOCTOR_LANGUAGES.map((lang) => {
            const active = lang.code === targetLanguage;
            return (
              <button
                key={lang.code}
                type="button"
                onClick={() => handleSelectDoctorLang(lang.code)}
                className={`min-h-[68px] rounded-2xl border-2 px-3.5 py-2.5 flex items-center justify-between gap-2 transition-all ${
                  active
                    ? `${lang.badgeColor} shadow-md ring-4 ring-sky-200`
                    : 'bg-white border-slate-300 text-slate-900 hover:border-sky-400'
                }`}
              >
                <div className="text-left">
                  <div className="font-extrabold text-sm sm:text-base leading-tight">
                    {lang.name}
                  </div>
                  <div
                    className={`text-xs font-semibold ${
                      active ? 'text-white/90' : 'text-slate-600'
                    }`}
                  >
                    {lang.nativeName}
                  </div>
                </div>
                <Languages className="w-5 h-5 shrink-0 opacity-85" />
              </button>
            );
          })}
        </div>
      </section>

      {/* Step 3: Massive High-Contrast Pulsing "Tap & Speak" Hero */}
      <section
        aria-label="Voice Translator Control"
        className="bg-gradient-to-b from-white to-amber-50/70 border-2 border-teal-200 rounded-3xl p-5 sm:p-7 shadow-md text-center space-y-5"
      >
        {/* Visual Flow Icons for Non-Literate Comprehension */}
        <div className="flex items-center justify-center gap-3 sm:gap-5 text-xs sm:text-sm font-bold text-slate-700">
          <div
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border ${
              pipelineState === 'listening'
                ? 'bg-rose-100 border-rose-400 text-rose-900'
                : 'bg-slate-100 border-slate-200'
            }`}
          >
            <Mic className="w-4 h-4" />
            <span>Patient Speaks</span>
          </div>
          <span className="text-slate-400 font-black">→</span>
          <div
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border ${
              pipelineState === 'translating'
                ? 'bg-amber-100 border-amber-400 text-amber-900'
                : 'bg-slate-100 border-slate-200'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>Dialect AI</span>
          </div>
          <span className="text-slate-400 font-black">→</span>
          <div
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border ${
              pipelineState === 'speaking'
                ? 'bg-emerald-100 border-emerald-400 text-emerald-900'
                : 'bg-slate-100 border-slate-200'
            }`}
          >
            <Ear className="w-4 h-4" />
            <span>Doctor Hears</span>
          </div>
        </div>

        {/* Massive Pulsing Microphone Button */}
        <div className="relative inline-flex items-center justify-center py-2">
          {pipelineState === 'idle' && (
            <span
              className="absolute w-44 h-44 sm:w-48 sm:h-48 rounded-full bg-teal-400/35 animate-pulse-ring pointer-events-none"
              aria-hidden="true"
            />
          )}
          {pipelineState === 'listening' && (
            <span
              className="absolute w-48 h-48 sm:w-52 sm:h-52 rounded-full bg-rose-500/30 animate-ping pointer-events-none"
              aria-hidden="true"
            />
          )}

          <button
            type="button"
            onClick={handleTapAndSpeak}
            disabled={pipelineState === 'translating'}
            aria-label={
              pipelineState === 'listening'
                ? 'Stop listening and translate'
                : pipelineState === 'speaking'
                ? 'Stop audio playback'
                : 'Tap and Speak your health concern'
            }
            className={`relative z-10 w-44 h-44 sm:w-48 sm:h-48 rounded-full flex flex-col items-center justify-center gap-2 text-white font-black shadow-2xl border-4 transition-transform active:scale-95 ${
              pipelineState === 'listening'
                ? 'bg-rose-600 border-rose-200 hover:bg-rose-700'
                : pipelineState === 'translating'
                ? 'bg-amber-600 border-amber-200 cursor-wait'
                : pipelineState === 'speaking'
                ? 'bg-emerald-600 border-emerald-200 hover:bg-emerald-700'
                : 'bg-teal-700 border-teal-200 hover:bg-teal-800'
            }`}
          >
            {pipelineState === 'listening' ? (
              <>
                <Square className="w-12 h-12 fill-white" />
                <span className="text-lg leading-tight">Tap to Send</span>
                <span className="text-xs font-semibold text-rose-100">Listening...</span>
              </>
            ) : pipelineState === 'translating' ? (
              <>
                <Loader2 className="w-14 h-14 animate-spin" />
                <span className="text-base leading-tight">Translating</span>
              </>
            ) : pipelineState === 'speaking' ? (
              <>
                <Volume2 className="w-14 h-14 animate-bounce" />
                <span className="text-base leading-tight">Speaking...</span>
                <span className="text-xs font-semibold text-emerald-100">Tap to Pause</span>
              </>
            ) : (
              <>
                <Mic className="w-14 h-14" />
                <span className="text-xl leading-tight">Tap &amp; Speak</span>
                <span className="text-xs font-semibold text-teal-100">{activeDialect.name}</span>
              </>
            )}
          </button>
        </div>

        {/* Live Waveform / Speaking Wave Feedback */}
        <div className="min-h-[56px] flex flex-col items-center justify-center">
          {pipelineState === 'listening' && (
            <div className="space-y-1">
              <AudioWave mode="live" levels={liveLevels} colorClass="bg-rose-600" />
              <p className="text-sm font-bold text-rose-800">
                Listening in {activeDialect.name}... Tap red button when done
              </p>
            </div>
          )}
          {pipelineState === 'translating' && (
            <p className="text-sm font-bold text-amber-900">
              Matching {activeDialect.name} dialect glossary ({dictionaryContext.length} terms)...
            </p>
          )}
          {pipelineState === 'speaking' && (
            <div className="space-y-1">
              <AudioWave mode="speaking" colorClass="bg-emerald-600" />
              <p className="text-sm font-bold text-emerald-900">
                Speaking clinical summary aloud in {activeDoctorLang.name}
              </p>
            </div>
          )}
          {pipelineState === 'idle' && (
            <p className="text-sm font-semibold text-slate-600">
              Zero typing needed — tap the big microphone or choose a symptom picture below
            </p>
          )}
        </div>

        {/* One-Tap Visual Symptom Voice Triggers (Zero Typing, Pre-Seeded + Volunteer Trained) */}
        <div className="pt-2 border-t border-amber-200/80 text-left space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
              Quick Voice Samples ({activeDialect.name})
            </span>
            <span className="text-xs font-semibold text-teal-800">
              Tap picture to speak &amp; translate
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {dialectMappings.slice(0, 6).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleQuickSymptomTap(item)}
                className="min-h-[72px] rounded-2xl bg-white hover:bg-teal-50 border-2 border-slate-200 hover:border-teal-500 p-3 flex items-center gap-3 text-left transition shadow-sm"
              >
                <div
                  className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                    item.severity === 'urgent'
                      ? 'bg-rose-100 text-rose-700'
                      : 'bg-teal-100 text-teal-800'
                  }`}
                >
                  {getCategoryIcon(item.category)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-extrabold uppercase tracking-wide text-teal-800">
                      {item.category}
                    </span>
                    {!item.verified && (
                      <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                        NEW VOLUNTEER TERM
                      </span>
                    )}
                  </div>
                  <div className="font-bold text-sm text-slate-900 truncate">
                    &ldquo;{item.localPhrase}&rdquo;
                  </div>
                  <div className="text-xs text-slate-600 truncate">{item.nativeScript}</div>
                </div>
                <Volume2 className="w-5 h-5 text-teal-700 shrink-0" />
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Doctor View Card */}
      {result && (
        <section
          aria-label="Doctor Translation Card"
          className="bg-white border-2 border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xl space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-11 h-11 rounded-2xl bg-slate-900 text-white flex items-center justify-center">
                <Stethoscope className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">Doctor View</h3>
                <p className="text-xs font-semibold text-slate-600">
                  Source: {result.dialectName} → {activeDoctorLang.name}
                </p>
              </div>
            </div>

            <span className="text-xs font-bold px-3 py-1.5 rounded-full bg-slate-100 text-slate-800 border border-slate-300">
              ASR:{' '}
              {result.transcriptionSource === 'wispr-flow'
                ? 'Wispr Flow Live'
                : result.transcriptionSource === 'gemini-audio'
                ? 'Gemini Audio + Context'
                : result.transcriptionSource === 'web-speech'
                ? 'Browser Speech + Context'
                : 'Dialect Demo Fallback'}{' '}
              ({result.dictionaryContextUsed.length} terms)
              {result.translationEngine === 'gemini' ? ' • Gemini AI' : ''}
            </span>
          </div>

          {result.triageAlert && (
            <div className="bg-rose-50 border-2 border-rose-400 text-rose-950 rounded-2xl p-3.5 flex items-center gap-3">
              <AlertTriangle className="w-7 h-7 text-rose-600 shrink-0" />
              <p className="font-extrabold text-sm sm:text-base">{result.triageAlert}</p>
            </div>
          )}

          {/* (1) Detected Dialect & Matched Local Terms */}
          <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-4 space-y-2.5">
            <div className="text-xs font-extrabold uppercase tracking-wider text-amber-900">
              1. Detected Dialect &amp; Matched Local Terms ({result.dialectName})
            </div>
            <p className="text-base sm:text-lg font-bold text-slate-900">
              &ldquo;{result.transcript}&rdquo;
            </p>
            {result.matchedTerms.length > 0 ? (
              <div className="flex flex-wrap gap-2 pt-1">
                {result.matchedTerms.map((term) => (
                  <div
                    key={term.mappingId}
                    className="inline-flex flex-wrap items-center gap-1.5 bg-white border border-amber-300 rounded-xl px-3 py-1.5 text-xs sm:text-sm shadow-sm"
                  >
                    <span className="font-extrabold text-teal-900">{term.localPhrase}</span>
                    <span className="text-slate-400">→</span>
                    <span className="font-semibold text-slate-800">{term.medicalMeaning}</span>
                    <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900">
                      {Math.round(term.confidence * 100)}%
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs font-semibold text-amber-800">
                No exact glossary idiom matched — translated using general clinical symptom fallback.
              </p>
            )}
          </div>

          {/* (2) Clinical Translation for the Doctor */}
          <div className="bg-teal-900 text-white rounded-2xl p-5 space-y-2 shadow-inner">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-teal-200">
                2. Clinical Translation ({activeDoctorLang.name})
              </span>
              {pipelineState === 'speaking' && (
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                  <Volume2 className="w-4 h-4 animate-pulse" />
                  Speaking Aloud
                </span>
              )}
            </div>
            <p className="text-xl sm:text-2xl font-extrabold leading-snug">
              {result.clinicalTranslation}
            </p>
          </div>

          {/* (3) Key Symptoms Extracted */}
          <div className="space-y-2">
            <div className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
              3. Key Symptoms Extracted
            </div>
            <div className="flex flex-wrap gap-2">
              {result.extractedSymptoms.map((sym, idx) => (
                <div
                  key={idx}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border font-bold text-sm ${
                    sym.severity === 'urgent'
                      ? 'bg-rose-50 border-rose-300 text-rose-900'
                      : sym.severity === 'moderate'
                      ? 'bg-amber-50 border-amber-300 text-amber-900'
                      : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    {sym.category}: {sym.label}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Mandatory Playback & Doctor Reply Controls (>= 64px height) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
            <button
              type="button"
              onClick={() => speakTranslation(result.clinicalTranslation, 1.0)}
              className="min-h-[64px] rounded-2xl bg-teal-700 hover:bg-teal-800 text-white font-extrabold text-base px-4 flex items-center justify-center gap-2.5 shadow transition"
            >
              <RotateCcw className="w-5 h-5" />
              <span>Replay Audio</span>
            </button>

            <button
              type="button"
              onClick={() => speakTranslation(result.clinicalTranslation, 0.8)}
              className="min-h-[64px] rounded-2xl bg-sky-700 hover:bg-sky-800 text-white font-extrabold text-base px-4 flex items-center justify-center gap-2.5 shadow transition"
            >
              <Volume2 className="w-5 h-5" />
              <span>Speak Slower (0.8x)</span>
            </button>

            <button
              type="button"
              onClick={() => setShowDoctorReply((prev) => !prev)}
              className={`min-h-[64px] rounded-2xl font-extrabold text-base px-4 flex items-center justify-center gap-2.5 shadow border-2 transition ${
                showDoctorReply
                  ? 'bg-amber-600 border-amber-700 text-white'
                  : 'bg-amber-100 border-amber-400 text-amber-950 hover:bg-amber-200'
              }`}
            >
              <MessageCircleHeart className="w-5 h-5" />
              <span>Doctor Reply (Voice)</span>
            </button>
          </div>

          {/* Two-Way Doctor -> Patient Dialect Voice Reply */}
          {showDoctorReply && (
            <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-extrabold text-base text-slate-900">
                    Doctor Reply → {activeDialect.name}
                  </h4>
                  <p className="text-xs font-semibold text-slate-700">
                    Speak or tap an instruction — VaniCare translates &amp; speaks it to the patient
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleDoctorMicReply}
                  className={`min-h-[64px] px-5 rounded-2xl font-extrabold text-sm sm:text-base flex items-center gap-2.5 text-white shadow transition ${
                    doctorListening
                      ? 'bg-rose-600 hover:bg-rose-700 animate-pulse'
                      : 'bg-slate-900 hover:bg-slate-800'
                  }`}
                >
                  {doctorListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                  <span>
                    {doctorListening
                      ? 'Tap to Send Doctor Reply'
                      : `Speak in ${activeDoctorLang.name}`}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {DOCTOR_REPLY_TEMPLATES.map((tpl) => {
                  const Icon =
                    tpl.iconKey === 'water'
                      ? Droplets
                      : tpl.iconKey === 'medicine'
                      ? Pill
                      : UserCheck;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => handleDoctorTemplateReply(tpl.id)}
                      className="min-h-[72px] rounded-2xl bg-white hover:bg-amber-100 border-2 border-amber-300 p-3 flex items-center gap-3 text-left transition"
                    >
                      <span className="w-11 h-11 rounded-xl bg-amber-600 text-white flex items-center justify-center shrink-0">
                        <Icon className="w-6 h-6" />
                      </span>
                      <span className="text-xs sm:text-sm font-bold text-slate-900 leading-snug">
                        {tpl.doctorText[targetLanguage] || tpl.doctorText.en}
                      </span>
                    </button>
                  );
                })}
              </div>

              {doctorReplying && (
                <div className="flex items-center gap-2 text-sm font-bold text-amber-900 bg-white border border-amber-300 rounded-xl px-3.5 py-2.5">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>Translating doctor instruction into {activeDialect.name} via AI...</span>
                </div>
              )}

              {doctorReplyOutput && (
                <div className="bg-white border-2 border-emerald-400 rounded-2xl p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-800">
                      Spoken to Patient in {activeDialect.name}{' '}
                      {doctorReplyOutput.engine === 'gemini' ? '• Gemini AI' : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSpeakingReply(true);
                        speakText({
                          text: doctorReplyOutput.speakText,
                          romanFallbackText: doctorReplyOutput.patientText,
                          bcp47: activeDialect.bcp47,
                          rate: 0.9,
                          onEnd: () => setSpeakingReply(false),
                        });
                      }}
                      className="min-h-[44px] px-3 rounded-xl bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Volume2 className="w-4 h-4" />
                      <span>{speakingReply ? 'Speaking...' : 'Replay to Patient'}</span>
                    </button>
                  </div>
                  <p className="text-base font-extrabold text-slate-900">
                    &ldquo;{doctorReplyOutput.patientText}&rdquo;
                  </p>
                  <p className="text-sm font-semibold text-slate-600">
                    {doctorReplyOutput.speakText}
                  </p>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
