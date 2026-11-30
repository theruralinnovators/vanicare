import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  BookOpenCheck,
  Columns2,
  Lock,
  Mic,
  Play,
  Plus,
  Sparkles,
  Square,
  ThumbsUp,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { buildDictionaryContext } from '../services/dialectStore';
import {
  ActiveRecordingSession,
  playAudioSampleOrSpeak,
  startAudioCapture,
} from '../services/speechService';
import { transcribeAudioWithContext } from '../services/translator';
import type {
  DialectProfile,
  DialectTermMapping,
  SeverityLevel,
  SymptomCategory,
} from '../types/vanicare';
import { AudioWave } from './AudioWave';

interface VolunteerModeProps {
  dialects: DialectProfile[];
  mappings: DialectTermMapping[];
  selectedDialectId: string;
  onSelectDialect: (id: string) => void;
  onAddDialect: (input: Omit<DialectProfile, 'id' | 'isCustom'>) => Promise<DialectProfile>;
  onSaveMapping: (input: {
    dialectId: string;
    localPhrase: string;
    nativeScript?: string;
    medicalMeaning: string;
    category: SymptomCategory;
    severity: SeverityLevel;
    sampleAudioDataUrl?: string;
    contributor?: string;
  }) => Promise<DialectTermMapping>;
  onUpvoteMapping: (mappingId: string) => Promise<void>;
  onDeleteMapping: (
    mappingId: string,
    password: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onJumpToPatientMode: (dialectId: string) => void;
}

const CATEGORIES: SymptomCategory[] = [
  'Fever',
  'Stomach',
  'Pain',
  'Breathing',
  'Dizziness',
  'General',
];

const COMPARISON_CONCEPTS: Array<{ key: string; title: string; category: SymptomCategory }> = [
  { key: 'high_fever', title: 'High Fever & Chills', category: 'Fever' },
  { key: 'stomach_burn', title: 'Stomach Burning / Acid Reflux', category: 'Stomach' },
  { key: 'dizziness', title: 'Dizziness / Vertigo', category: 'Dizziness' },
  { key: 'chest_tightness', title: 'Chest Tightness & Dyspnea', category: 'Breathing' },
  { key: 'body_ache', title: 'Generalized Body & Joint Pain', category: 'Pain' },
];

export const VolunteerMode: React.FC<VolunteerModeProps> = ({
  dialects,
  mappings,
  selectedDialectId,
  onSelectDialect,
  onAddDialect,
  onSaveMapping,
  onUpvoteMapping,
  onDeleteMapping,
  onJumpToPatientMode,
}) => {
  // Step 1: Dialect selection or creation
  const [showNewDialectForm, setShowNewDialectForm] = useState(false);
  const [newDialectName, setNewDialectName] = useState('');
  const [newParentLang, setNewParentLang] = useState('Kannada');
  const [newRegion, setNewRegion] = useState('');
  const [newBcp47, setNewBcp47] = useState('kn-IN');

  // Step 2-4: Recording & Mapping form
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [liveLevels, setLiveLevels] = useState<number[]>([]);
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | undefined>(undefined);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeBadge, setTranscribeBadge] = useState<string>('');
  const [localPhrase, setLocalPhrase] = useState('');
  const [nativeScript, setNativeScript] = useState('');
  const [medicalMeaning, setMedicalMeaning] = useState('');
  const [category, setCategory] = useState<SymptomCategory>('Stomach');
  const [severity, setSeverity] = useState<SeverityLevel>('routine');
  const [contributor, setContributor] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // Library & Comparison filters
  const [libraryFilterDialect, setLibraryFilterDialect] = useState<string>('all');
  const [libraryFilterCategory, setLibraryFilterCategory] = useState<string>('all');
  const [showComparison, setShowComparison] = useState<boolean>(true);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DialectTermMapping | null>(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  const recordingRef = useRef<ActiveRecordingSession | null>(null);
  const unsubLevelsRef = useRef<(() => void) | null>(null);
  const timerRef = useRef<number | null>(null);

  const activeDialect = useMemo(
    () => dialects.find((d) => d.id === selectedDialectId) || dialects[0],
    [dialects, selectedDialectId]
  );

  const activeDictionaryContext = useMemo(
    () => buildDictionaryContext(activeDialect.id, mappings),
    [activeDialect.id, mappings]
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      unsubLevelsRef.current?.();
    };
  }, []);

  const formatTimer = (sec: number) => {
    const mins = Math.floor(sec / 60)
      .toString()
      .padStart(2, '0');
    const rem = (sec % 60).toString().padStart(2, '0');
    return `${mins}:${rem}`;
  };

  const handleToggleRecord = async () => {
    if (isRecording) {
      setIsRecording(false);
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      unsubLevelsRef.current?.();
      unsubLevelsRef.current = null;

      const session = recordingRef.current;
      recordingRef.current = null;
      if (!session) return;

      const captured = await session.stop();
      setRecordedAudioUrl(captured.audioDataUrl);
      setIsTranscribing(true);

      const stt = await transcribeAudioWithContext({
        audioBase64: captured.audioBase64,
        mimeType: captured.mimeType,
        dialectId: activeDialect.id,
        browserTranscript: captured.browserTranscript,
        mappings,
      });

      setIsTranscribing(false);
      if (
        captured.browserTranscript ||
        stt.source === 'wispr-flow' ||
        stt.source === 'gemini-audio'
      ) {
        setLocalPhrase(stt.transcript);
        setTranscribeBadge(
          stt.source === 'wispr-flow'
            ? 'Transcribed via Wispr Flow'
            : stt.source === 'gemini-audio'
            ? 'Transcribed via Gemini Multimodal Audio'
            : 'Captured via Browser Speech'
        );
      } else {
        setTranscribeBadge('Audio recorded — confirm phonetic spelling below');
      }
      return;
    }

    setSavedNotice(null);
    setTranscribeBadge('');
    setRecordSeconds(0);
    setRecordedAudioUrl(undefined);
    setIsRecording(true);

    const session = await startAudioCapture(activeDialect.bcp47);
    recordingRef.current = session;
    unsubLevelsRef.current = session.subscribeLevel((levels) => setLiveLevels(levels));
    timerRef.current = window.setInterval(() => {
      setRecordSeconds((prev) => prev + 1);
    }, 1000);
  };

  const handleCreateDialect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDialectName.trim() || !newParentLang.trim()) return;
    const created = await onAddDialect({
      name: newDialectName.trim(),
      nativeName: newDialectName.trim(),
      parentLanguage: newParentLang.trim(),
      region: newRegion.trim() || 'Rural Community',
      bcp47: newBcp47,
      accentColor: 'emerald',
      voicePrompt: 'Tap the big microphone button and speak your symptoms.',
    });
    onSelectDialect(created.id);
    setNewDialectName('');
    setNewRegion('');
    setShowNewDialectForm(false);
  };

  const handleSaveAndTrain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!localPhrase.trim() || !medicalMeaning.trim()) return;
    setIsSaving(true);
    const created = await onSaveMapping({
      dialectId: activeDialect.id,
      localPhrase: localPhrase.trim(),
      nativeScript: nativeScript.trim() || localPhrase.trim(),
      medicalMeaning: medicalMeaning.trim(),
      category,
      severity,
      sampleAudioDataUrl: recordedAudioUrl,
      contributor: contributor.trim() || 'Community Volunteer',
    });
    setIsSaving(false);
    setSavedNotice(
      `Trained "${created.localPhrase}" → "${created.medicalMeaning}" into ${activeDialect.name} & updated Wispr Flow dictionary_context!`
    );
    setLocalPhrase('');
    setNativeScript('');
    setMedicalMeaning('');
    setRecordedAudioUrl(undefined);
    setTranscribeBadge('');
    setRecordSeconds(0);
  };

  const filteredMappings = useMemo(() => {
    return mappings.filter((m) => {
      const matchDialect =
        libraryFilterDialect === 'all' || m.dialectId === libraryFilterDialect;
      const matchCat = libraryFilterCategory === 'all' || m.category === libraryFilterCategory;
      return matchDialect && matchCat;
    });
  }, [mappings, libraryFilterDialect, libraryFilterCategory]);

  const getDialectName = (id: string) =>
    dialects.find((d) => d.id === id)?.name || id;

  const getDialectBcp47 = (id: string) =>
    dialects.find((d) => d.id === id)?.bcp47 || 'kn-IN';

  return (
    <div className="space-y-6 pb-14">
      {/* Studio Hero Banner */}
      <section className="bg-gradient-to-r from-amber-600 to-orange-600 text-white rounded-3xl p-5 sm:p-6 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider bg-white/20 px-3 py-1 rounded-full">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Crowdsourced Dialect Engine</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold">
              Volunteer Dialect Training Studio
            </h2>
            <p className="text-sm text-amber-50 max-w-2xl">
              Record local dialect health idioms and map them to clinical meanings. Saved terms
              immediately update Wispr Flow&apos;s <code className="bg-black/20 px-1.5 py-0.5 rounded">dictionary_context</code> and work live in Patient Mode.
            </p>
          </div>
          <div className="bg-white/15 backdrop-blur rounded-2xl px-4 py-3 text-center">
            <div className="text-2xl font-black">{mappings.length}</div>
            <div className="text-xs font-bold text-amber-100">Trained Phrases</div>
          </div>
        </div>
      </section>

      {/* Voice-Based Training Form */}
      <section className="bg-white border-2 border-amber-200 rounded-3xl p-5 sm:p-6 shadow-sm space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-extrabold text-slate-900">
            Train a New Regional Phrase
          </h3>
          <button
            type="button"
            onClick={() => setShowNewDialectForm((v) => !v)}
            className="min-h-[44px] px-3.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 font-bold text-xs sm:text-sm flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>{showNewDialectForm ? 'Close New Dialect' : 'Add Regional Dialect'}</span>
          </button>
        </div>

        {/* Optional Add New Dialect Sub-form */}
        {showNewDialectForm && (
          <form
            onSubmit={handleCreateDialect}
            className="bg-emerald-50 border-2 border-emerald-300 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-3"
          >
            <div>
              <label className="block text-xs font-bold text-emerald-950 mb-1">
                Dialect Name *
              </label>
              <input
                type="text"
                required
                value={newDialectName}
                onChange={(e) => setNewDialectName(e.target.value)}
                placeholder="e.g., Gulbarga Kannada or Tulu"
                className="w-full rounded-xl border border-emerald-300 px-3 py-2.5 text-sm font-medium bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-emerald-950 mb-1">
                Parent Language *
              </label>
              <input
                type="text"
                required
                value={newParentLang}
                onChange={(e) => setNewParentLang(e.target.value)}
                placeholder="e.g., Kannada"
                className="w-full rounded-xl border border-emerald-300 px-3 py-2.5 text-sm font-medium bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-emerald-950 mb-1">
                Region / District
              </label>
              <input
                type="text"
                value={newRegion}
                onChange={(e) => setNewRegion(e.target.value)}
                placeholder="e.g., Kalaburagi Rural"
                className="w-full rounded-xl border border-emerald-300 px-3 py-2.5 text-sm font-medium bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-emerald-950 mb-1">
                Speech Locale (TTS / ASR)
              </label>
              <select
                value={newBcp47}
                onChange={(e) => setNewBcp47(e.target.value)}
                className="w-full rounded-xl border border-emerald-300 px-3 py-2.5 text-sm font-medium bg-white"
              >
                <option value="kn-IN">Kannada (kn-IN)</option>
                <option value="hi-IN">Hindi / Bhojpuri (hi-IN)</option>
                <option value="mr-IN">Marathi (mr-IN)</option>
                <option value="ta-IN">Tamil (ta-IN)</option>
              </select>
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <button
                type="submit"
                className="min-h-[48px] px-5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-sm"
              >
                Create Dialect
              </button>
            </div>
          </form>
        )}

        <form onSubmit={handleSaveAndTrain} className="space-y-5">
          {/* 1. Select Dialect */}
          <div className="space-y-2">
            <label className="block text-sm font-extrabold text-slate-800">
              1. Select Language &amp; Regional Dialect
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {dialects.map((d) => {
                const selected = d.id === activeDialect.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onSelectDialect(d.id)}
                    className={`min-h-[56px] rounded-xl border-2 px-3 py-2 text-left transition ${
                      selected
                        ? 'border-amber-600 bg-amber-600 text-white shadow'
                        : 'border-slate-200 bg-slate-50 text-slate-800 hover:border-amber-400'
                    }`}
                  >
                    <div className="font-bold text-sm">{d.name}</div>
                    <div className={`text-xs ${selected ? 'text-amber-100' : 'text-slate-500'}`}>
                      {d.region}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Record Volunteer Voice */}
          <div className="bg-slate-50 border-2 border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-extrabold text-slate-900">
                  2. Record Local Dialect Voice Sample
                </div>
                <p className="text-xs text-slate-600">
                  Speak the local phrase naturally into your microphone (`MediaRecorder` + Wispr Flow)
                </p>
              </div>
              <span className="font-mono text-sm font-extrabold px-3 py-1 rounded-lg bg-slate-200 text-slate-900">
                {formatTimer(recordSeconds)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleToggleRecord}
                className={`min-h-[56px] px-5 rounded-xl font-extrabold text-sm flex items-center gap-2 text-white shadow transition ${
                  isRecording
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-teal-700 hover:bg-teal-800'
                }`}
              >
                {isRecording ? <Square className="w-5 h-5 fill-white" /> : <Mic className="w-5 h-5" />}
                <span>{isRecording ? 'Stop Recording' : 'Record Voice Phrase'}</span>
              </button>

              {isRecording && (
                <div className="flex-1 min-w-[160px]">
                  <AudioWave mode="live" levels={liveLevels} colorClass="bg-rose-600" />
                </div>
              )}

              {recordedAudioUrl && !isRecording && (
                <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                  <audio controls src={recordedAudioUrl} className="h-10 w-full max-w-xs" />
                </div>
              )}
            </div>

            {(isTranscribing || transcribeBadge) && (
              <p className="text-xs font-bold text-teal-800">
                {isTranscribing ? 'Sending audio + dictionary_context to Wispr Flow...' : transcribeBadge}
              </p>
            )}
          </div>

          {/* 3 & 4. Phonetic Phrase + Standard Medical Meaning */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-extrabold text-slate-800 mb-1">
                3. Spoken Local Phrase (Phonetic / Roman) *
              </label>
              <input
                type="text"
                required
                value={localPhrase}
                onChange={(e) => setLocalPhrase(e.target.value)}
                placeholder="e.g., Kallu novu baratyati / Benki haage uri"
                className="w-full rounded-xl border-2 border-slate-300 focus:border-teal-600 focus:outline-none px-3.5 py-3 text-sm font-semibold"
              />
            </div>

            <div>
              <label className="block text-sm font-extrabold text-slate-800 mb-1">
                Native Script (Optional)
              </label>
              <input
                type="text"
                value={nativeScript}
                onChange={(e) => setNativeScript(e.target.value)}
                placeholder="e.g., ಕಲ್ಲು ನೋವು ಬರತ್ಯತಿ"
                className="w-full rounded-xl border-2 border-slate-300 focus:border-teal-600 focus:outline-none px-3.5 py-3 text-sm font-semibold"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-sm font-extrabold text-slate-800 mb-1">
                4. Standard Medical Meaning (Clinical Definition) *
              </label>
              <input
                type="text"
                required
                value={medicalMeaning}
                onChange={(e) => setMedicalMeaning(e.target.value)}
                placeholder="e.g., Burning sensation in chest / acid reflux (GERD)"
                className="w-full rounded-xl border-2 border-slate-300 focus:border-teal-600 focus:outline-none px-3.5 py-3 text-sm font-semibold"
              />
            </div>

            <div>
              <label className="block text-sm font-extrabold text-slate-800 mb-1">
                Symptom Category
              </label>
              <div className="flex flex-wrap gap-1.5">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`px-3 py-2 rounded-xl text-xs font-extrabold border transition ${
                      category === cat
                        ? 'bg-teal-700 text-white border-teal-800'
                        : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-extrabold text-slate-800 mb-1">
                  Triage Severity
                </label>
                <select
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as SeverityLevel)}
                  className="w-full rounded-xl border-2 border-slate-300 px-3 py-2.5 text-sm font-semibold bg-white"
                >
                  <option value="routine">Routine</option>
                  <option value="moderate">Moderate</option>
                  <option value="urgent">Urgent / Red Flag</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-extrabold text-slate-800 mb-1">
                  Volunteer Name
                </label>
                <input
                  type="text"
                  value={contributor}
                  onChange={(e) => setContributor(e.target.value)}
                  placeholder="ASHA / Volunteer"
                  className="w-full rounded-xl border-2 border-slate-300 px-3 py-2.5 text-sm font-semibold"
                />
              </div>
            </div>
          </div>

          {/* 5. Save & Train */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="submit"
              disabled={isSaving || !localPhrase.trim() || !medicalMeaning.trim()}
              className="min-h-[56px] px-7 rounded-2xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-extrabold text-base shadow-md transition"
            >
              {isSaving ? 'Saving & Updating Wispr...' : 'Save & Train AI Model'}
            </button>

            <div className="text-xs font-semibold text-slate-600">
              Wispr <code className="bg-slate-100 px-1.5 py-0.5 rounded">dictionary_context</code>{' '}
              for <strong>{activeDialect.name}</strong> currently holds{' '}
              <strong>{activeDictionaryContext.length}</strong> tokens.
            </div>
          </div>
        </form>

        {savedNotice && (
          <div className="bg-emerald-50 border-2 border-emerald-400 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-bold text-emerald-950">{savedNotice}</p>
            <button
              type="button"
              onClick={() => onJumpToPatientMode(activeDialect.id)}
              className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-extrabold text-xs sm:text-sm inline-flex items-center gap-1.5"
            >
              <span>Test Now in Patient Mode</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Live Wispr Flow dictionary_context Preview */}
        <details className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5">
          <summary className="cursor-pointer text-xs font-extrabold uppercase tracking-wider text-slate-700">
            Inspect Live Wispr Flow context.dictionary_context ({activeDialect.name} —{' '}
            {activeDictionaryContext.length} terms)
          </summary>
          <div className="flex flex-wrap gap-1.5 mt-3">
            {activeDictionaryContext.map((tok, i) => (
              <span
                key={`${tok}-${i}`}
                className="text-xs font-mono bg-white border border-slate-300 px-2 py-0.5 rounded-lg text-slate-800"
              >
                {tok}
              </span>
            ))}
          </div>
        </details>
      </section>

      {/* Side-by-Side Comparison: Dharwad Kannada vs Udupi Kannada */}
      <section className="bg-white border-2 border-teal-200 rounded-3xl p-5 sm:p-6 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Columns2 className="w-6 h-6 text-teal-700" />
            <div>
              <h3 className="text-lg font-extrabold text-slate-900">
                Dialect Difference Spotlight: Dharwad vs. Udupi Kannada
              </h3>
              <p className="text-xs font-medium text-slate-600">
                Same clinical symptoms expressed with distinct regional vocabulary &amp; verb endings
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowComparison((v) => !v)}
            className="px-3 py-1.5 rounded-xl bg-teal-50 border border-teal-200 text-teal-900 text-xs font-bold"
          >
            {showComparison ? 'Hide Comparison' : 'Show Comparison'}
          </button>
        </div>

        {showComparison && (
          <div className="space-y-2.5">
            {COMPARISON_CONCEPTS.map((concept) => {
              const dharwad = mappings.find(
                (m) => m.dialectId === 'kn-dharwad' && m.conceptKey === concept.key
              );
              const udupi = mappings.find(
                (m) => m.dialectId === 'kn-udupi' && m.conceptKey === concept.key
              );
              if (!dharwad || !udupi) return null;

              return (
                <div
                  key={concept.key}
                  className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-stretch bg-amber-50/50 border border-amber-200 rounded-2xl p-3"
                >
                  <div className="md:col-span-3 flex flex-col justify-center">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-teal-800">
                      {concept.category}
                    </span>
                    <div className="font-extrabold text-sm text-slate-900">{concept.title}</div>
                  </div>

                  <div className="md:col-span-4 bg-white border border-teal-200 rounded-xl p-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-extrabold uppercase text-teal-700">
                        Dharwad Kannada
                      </div>
                      <div className="font-bold text-sm text-slate-900">{dharwad.localPhrase}</div>
                      <div className="text-xs text-slate-600">{dharwad.nativeScript}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        playAudioSampleOrSpeak({
                          sampleAudioDataUrl: dharwad.sampleAudioDataUrl,
                          fallbackText: dharwad.nativeScript || dharwad.localPhrase,
                          bcp47: 'kn-IN',
                        })
                      }
                      aria-label={`Play Dharwad phrase for ${concept.title}`}
                      className="w-10 h-10 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 flex items-center justify-center shrink-0"
                    >
                      <Volume2 className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="md:col-span-5 bg-white border border-amber-200 rounded-xl p-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-extrabold uppercase text-amber-700">
                        Udupi Kannada
                      </div>
                      <div className="font-bold text-sm text-slate-900">{udupi.localPhrase}</div>
                      <div className="text-xs text-slate-600">{udupi.nativeScript}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        playAudioSampleOrSpeak({
                          sampleAudioDataUrl: udupi.sampleAudioDataUrl,
                          fallbackText: udupi.nativeScript || udupi.localPhrase,
                          bcp47: 'kn-IN',
                        })
                      }
                      aria-label={`Play Udupi phrase for ${concept.title}`}
                      className="w-10 h-10 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 flex items-center justify-center shrink-0"
                    >
                      <Volume2 className="w-5 h-5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Dialect Library & Verification View */}
      <section className="bg-white border-2 border-slate-200 rounded-3xl p-5 sm:p-6 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <BookOpenCheck className="w-6 h-6 text-amber-600" />
            <h3 className="text-lg font-extrabold text-slate-900">
              Dialect Library &amp; Verification ({filteredMappings.length})
            </h3>
          </div>

          <div className="flex flex-wrap gap-2">
            <select
              aria-label="Filter by dialect"
              value={libraryFilterDialect}
              onChange={(e) => setLibraryFilterDialect(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm font-bold bg-white"
            >
              <option value="all">All Dialects</option>
              {dialects.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by symptom category"
              value={libraryFilterCategory}
              onChange={(e) => setLibraryFilterCategory(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm font-bold bg-white"
            >
              <option value="all">All Categories</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredMappings.map((item) => (
            <div
              key={item.id}
              className="rounded-2xl border-2 border-slate-200 bg-slate-50/60 p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-xs font-extrabold px-2.5 py-0.5 rounded-full bg-teal-100 text-teal-900">
                    {getDialectName(item.dialectId)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-800">
                      {item.category}
                    </span>
                    {item.verified && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900">
                        <BadgeCheck className="w-3.5 h-3.5" />
                        Verified
                      </span>
                    )}
                  </div>
                </div>

                <div className="font-extrabold text-base text-slate-900">
                  &ldquo;{item.localPhrase}&rdquo;
                </div>
                {item.nativeScript && item.nativeScript !== item.localPhrase && (
                  <div className="text-xs font-semibold text-slate-600">{item.nativeScript}</div>
                )}
                <div className="text-sm font-semibold text-teal-900 bg-white border border-slate-200 rounded-xl px-3 py-2">
                  → {item.medicalMeaning}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200">
                <span className="text-xs text-slate-600 font-medium truncate">
                  By {item.contributor}
                  {item.sampleAudioDataUrl ? ' • Voice Sample Attached' : ''}
                </span>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setPlayingId(item.id);
                      playAudioSampleOrSpeak({
                        sampleAudioDataUrl: item.sampleAudioDataUrl,
                        fallbackText: item.nativeScript || item.localPhrase,
                        bcp47: getDialectBcp47(item.dialectId),
                        onEnd: () => setPlayingId(null),
                      });
                    }}
                    className={`min-h-[40px] px-3 rounded-xl font-bold text-xs flex items-center gap-1.5 border transition ${
                      playingId === item.id
                        ? 'bg-teal-700 text-white border-teal-800'
                        : 'bg-white hover:bg-teal-50 text-teal-900 border-teal-300'
                    }`}
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{playingId === item.id ? 'Playing' : 'Play'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onUpvoteMapping(item.id)}
                    className="min-h-[40px] px-3 rounded-xl bg-white hover:bg-amber-50 border border-amber-300 text-amber-900 font-bold text-xs flex items-center gap-1.5 transition"
                  >
                    <ThumbsUp className="w-3.5 h-3.5" />
                    <span>{item.upvotes}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setDeleteTarget(item);
                      setDeletePassword('');
                      setDeleteError('');
                    }}
                    aria-label={`Delete ${item.localPhrase}`}
                    className="min-h-[40px] px-2.5 rounded-xl bg-white hover:bg-rose-50 border border-rose-300 text-rose-700 font-bold text-xs flex items-center gap-1 transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Password-Protected Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Delete Training Voice"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-white border-2 border-rose-200 rounded-3xl max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-rose-700">
                <Lock className="w-5 h-5" />
                <h3 className="text-lg font-extrabold text-slate-900">
                  Delete Training Phrase
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3 space-y-1">
              <div className="text-xs font-extrabold uppercase text-rose-800">
                {getDialectName(deleteTarget.dialectId)}
              </div>
              <div className="font-bold text-sm text-slate-900">
                &ldquo;{deleteTarget.localPhrase}&rdquo;
              </div>
              <div className="text-xs text-slate-700">→ {deleteTarget.medicalMeaning}</div>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!deletePassword.trim()) {
                  setDeleteError('Please enter the deletion password.');
                  return;
                }
                setIsDeleting(true);
                setDeleteError('');
                const res = await onDeleteMapping(deleteTarget.id, deletePassword);
                setIsDeleting(false);
                if (res.ok) {
                  setDeleteTarget(null);
                  setDeletePassword('');
                } else {
                  setDeleteError(res.error || 'Incorrect deletion password.');
                }
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Admin Deletion Password *
                </label>
                <input
                  type="password"
                  autoFocus
                  required
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  placeholder="Enter deletion password..."
                  className="w-full rounded-xl border-2 border-slate-300 focus:border-rose-500 focus:outline-none px-3.5 py-2.5 text-sm font-semibold"
                />
              </div>

              {deleteError && (
                <p className="text-xs font-bold text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                  {deleteError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 text-sm font-bold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isDeleting}
                  className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-sm font-extrabold flex items-center gap-1.5"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{isDeleting ? 'Deleting...' : 'Confirm Delete'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
