import { useEffect, useState } from 'react';
import { AppMode, Header } from './components/Header';
import { PatientMode } from './components/PatientMode';
import { VolunteerMode } from './components/VolunteerMode';
import {
  addCustomDialect,
  addVolunteerMapping,
  deleteMappingWithPassword,
  loadLocalStore,
  syncWithServer,
  upvoteMapping,
} from './services/dialectStore';
import type {
  DialectProfile,
  DialectTermMapping,
  DoctorLanguageCode,
  SeverityLevel,
  SymptomCategory,
} from './types/vanicare';

export function App() {
  const initial = loadLocalStore();
  const [mode, setMode] = useState<AppMode>('patient');
  const [dialects, setDialects] = useState<DialectProfile[]>(initial.dialects);
  const [mappings, setMappings] = useState<DialectTermMapping[]>(initial.mappings);
  const [selectedDialectId, setSelectedDialectId] = useState<string>(
    initial.dialects[0]?.id || 'kn-dharwad'
  );
  const [targetLanguage, setTargetLanguage] = useState<DoctorLanguageCode>('en');
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [openaiConfigured, setOpenaiConfigured] = useState(false);
  const [elevenLabsConfigured, setElevenLabsConfigured] = useState(false);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const refreshHealthStatus = () => {
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            geminiConfigured?: boolean;
            openaiConfigured?: boolean;
            elevenLabsConfigured?: boolean;
          } | null
        ) => {
          if (data) {
            setGeminiConfigured(Boolean(data.geminiConfigured));
            setOpenaiConfigured(Boolean(data.openaiConfigured));
            setElevenLabsConfigured(Boolean(data.elevenLabsConfigured));
          }
        }
      )
      .catch(() => {
        // Offline / client-only mode
      });
  };

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    syncWithServer().then((merged) => {
      setDialects(merged.dialects);
      setMappings(merged.mappings);
    });

    refreshHealthStatus();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const handleUpdateApiKeys = async (keys: {
    geminiApiKey?: string;
    openaiApiKey?: string;
    elevenLabsApiKey?: string;
  }) => {
    try {
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(keys),
      });
      const data = (await res.json()) as {
        geminiConfigured?: boolean;
        openaiConfigured?: boolean;
        elevenLabsConfigured?: boolean;
        error?: string;
      };
      if (!res.ok) {
        return { ok: false, error: data.error || 'Failed to update API keys.' };
      }
      setGeminiConfigured(Boolean(data.geminiConfigured));
      setOpenaiConfigured(Boolean(data.openaiConfigured));
      setElevenLabsConfigured(Boolean(data.elevenLabsConfigured));
      return { ok: true };
    } catch {
      return { ok: false, error: 'Could not reach API server.' };
    }
  };

  const handleAddDialect = async (input: Omit<DialectProfile, 'id' | 'isCustom'>) => {
    const created = await addCustomDialect(input);
    const updated = loadLocalStore();
    setDialects(updated.dialects);
    return created;
  };

  const handleSaveMapping = async (input: {
    dialectId: string;
    localPhrase: string;
    nativeScript?: string;
    medicalMeaning: string;
    category: SymptomCategory;
    severity: SeverityLevel;
    sampleAudioDataUrl?: string;
    contributor?: string;
  }) => {
    const created = await addVolunteerMapping(input);
    const updated = loadLocalStore();
    setMappings(updated.mappings);
    return created;
  };

  const handleUpvote = async (mappingId: string) => {
    await upvoteMapping(mappingId);
    const updated = loadLocalStore();
    setMappings(updated.mappings);
  };

  const handleDeleteMapping = async (mappingId: string, password: string) => {
    const res = await deleteMappingWithPassword(mappingId, password);
    if (res.ok) {
      const updated = loadLocalStore();
      setMappings(updated.mappings);
    }
    return res;
  };

  return (
    <div className="min-h-screen bg-[#FFFBF5] text-slate-900">
      <Header
        mode={mode}
        onModeChange={setMode}
        totalMappings={mappings.length}
        geminiConfigured={geminiConfigured}
        openaiConfigured={openaiConfigured}
        elevenLabsConfigured={elevenLabsConfigured}
        isOnline={isOnline}
        onUpdateApiKeys={handleUpdateApiKeys}
        onRefreshHealth={refreshHealthStatus}
      />

      <main className="max-w-4xl mx-auto px-3 sm:px-5 pt-4 sm:pt-6">
        {mode === 'patient' ? (
          <PatientMode
            dialects={dialects}
            mappings={mappings}
            selectedDialectId={selectedDialectId}
            onSelectDialect={setSelectedDialectId}
            targetLanguage={targetLanguage}
            onSelectTargetLanguage={setTargetLanguage}
          />
        ) : (
          <VolunteerMode
            dialects={dialects}
            mappings={mappings}
            selectedDialectId={selectedDialectId}
            onSelectDialect={setSelectedDialectId}
            onAddDialect={handleAddDialect}
            onSaveMapping={handleSaveMapping}
            onUpvoteMapping={handleUpvote}
            onDeleteMapping={handleDeleteMapping}
            onJumpToPatientMode={(dialectId) => {
              setSelectedDialectId(dialectId);
              setMode('patient');
            }}
          />
        )}
      </main>
    </div>
  );
}

export default App;
