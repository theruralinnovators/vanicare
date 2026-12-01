import { SEED_DIALECTS, SEED_MAPPINGS } from '../data/seedDialects';
import type {
  DialectProfile,
  DialectTermMapping,
  DoctorLanguageCode,
  SymptomCategory,
} from '../types/vanicare';

const DIALECTS_KEY = 'vanicare_dialects_v1';
const MAPPINGS_KEY = 'vanicare_mappings_v1';
const DELETED_IDS_KEY = 'vanicare_deleted_mapping_ids_v1';

function getDeletedIds(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_IDS_KEY);
    const parsed = raw ? (JSON.parse(raw) as string[]) : [];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function addDeletedId(id: string): void {
  try {
    const ids = getDeletedIds();
    ids.add(id);
    localStorage.setItem(DELETED_IDS_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // ignore
  }
}

export interface DialectStoreSnapshot {
  dialects: DialectProfile[];
  mappings: DialectTermMapping[];
}

export function loadLocalStore(): DialectStoreSnapshot {
  try {
    const rawDialects = localStorage.getItem(DIALECTS_KEY);
    const rawMappings = localStorage.getItem(MAPPINGS_KEY);
    const dialects = rawDialects ? (JSON.parse(rawDialects) as DialectProfile[]) : SEED_DIALECTS;
    const mappings = rawMappings ? (JSON.parse(rawMappings) as DialectTermMapping[]) : SEED_MAPPINGS;

    if (Array.isArray(dialects) && dialects.length > 0 && Array.isArray(mappings)) {
      const deleted = getDeletedIds();
      return { dialects, mappings: mappings.filter((m) => !deleted.has(m.id)) };
    }
  } catch {
    // Fall back to seed data
  }
  const seeded = {
    dialects: structuredClone(SEED_DIALECTS),
    mappings: structuredClone(SEED_MAPPINGS),
  };
  saveLocalStore(seeded);
  return seeded;
}

export function saveLocalStore(snapshot: DialectStoreSnapshot): void {
  try {
    localStorage.setItem(DIALECTS_KEY, JSON.stringify(snapshot.dialects));
    localStorage.setItem(MAPPINGS_KEY, JSON.stringify(snapshot.mappings));
  } catch {
    // Ignore storage quota errors if large audio recordings exceed quota
  }
}

export async function syncWithServer(): Promise<DialectStoreSnapshot> {
  const local = loadLocalStore();
  try {
    const res = await fetch('/api/dialects');
    if (!res.ok) return local;
    const server = (await res.json()) as DialectStoreSnapshot;

    // Merge server + any client-only custom entries so neither is lost
    const dialectMap = new Map<string, DialectProfile>();
    for (const d of server.dialects) dialectMap.set(d.id, d);
    for (const d of local.dialects) {
      if (!dialectMap.has(d.id)) dialectMap.set(d.id, d);
    }

    const deleted = getDeletedIds();
    const mappingMap = new Map<string, DialectTermMapping>();
    for (const m of local.mappings) {
      if (!deleted.has(m.id)) mappingMap.set(m.id, m);
    }
    for (const m of server.mappings) {
      if (!deleted.has(m.id) && !mappingMap.has(m.id)) mappingMap.set(m.id, m);
    }

    const merged: DialectStoreSnapshot = {
      dialects: Array.from(dialectMap.values()),
      mappings: Array.from(mappingMap.values()).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      ),
    };
    saveLocalStore(merged);
    return merged;
  } catch {
    return local;
  }
}

export function buildDictionaryContext(
  dialectId: string,
  mappings: DialectTermMapping[]
): string[] {
  const tokens = new Set<string>();
  for (const m of mappings) {
    if (m.dialectId !== dialectId) continue;
    tokens.add(m.localPhrase);
    for (const t of m.dictionaryTokens) {
      if (t.trim()) tokens.add(t.trim());
    }
  }
  return Array.from(tokens);
}

export async function addCustomDialect(
  input: Omit<DialectProfile, 'id' | 'isCustom'>
): Promise<DialectProfile> {
  const id = `${input.parentLanguage.toLowerCase().slice(0, 3)}-${input.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')}-${Date.now().toString(36).slice(-3)}`;

  const newDialect: DialectProfile = { ...input, id, isCustom: true };

  const current = loadLocalStore();
  const updated = {
    dialects: [...current.dialects, newDialect],
    mappings: current.mappings,
  };
  saveLocalStore(updated);

  try {
    await fetch('/api/dialects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newDialect),
    });
  } catch {
    // Local persistence already updated
  }

  return newDialect;
}

export async function addVolunteerMapping(input: {
  dialectId: string;
  localPhrase: string;
  nativeScript?: string;
  medicalMeaning: string;
  category: SymptomCategory;
  severity: 'routine' | 'moderate' | 'urgent';
  sampleAudioDataUrl?: string;
  contributor?: string;
  clinicalTranslations?: Partial<Record<DoctorLanguageCode, string>>;
}): Promise<DialectTermMapping> {
  const medical = input.medicalMeaning.trim();
  const phrase = input.localPhrase.trim();
  const tokens = Array.from(
    new Set([
      phrase,
      ...phrase
        .toLowerCase()
        .split(/\s+/)
        .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
        .filter((w) => w.length >= 3),
    ])
  );

  const newMapping: DialectTermMapping = {
    id: `vol-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    dialectId: input.dialectId,
    localPhrase: phrase,
    nativeScript: input.nativeScript?.trim() || phrase,
    medicalMeaning: medical,
    category: input.category,
    severity: input.severity,
    clinicalTranslations: {
      en: input.clinicalTranslations?.en?.trim() || `Patient reports: ${medical}.`,
      hi: input.clinicalTranslations?.hi?.trim() || `मरीज़ को यह समस्या है: ${medical}।`,
      kn: input.clinicalTranslations?.kn?.trim() || `ರೋಗಿಗೆ ಈ ತೊಂದರೆ ಇದೆ: ${medical}.`,
      ta: input.clinicalTranslations?.ta?.trim() || `நோயாளிக்கு இந்த அறிகுறி உள்ளது: ${medical}.`,
    },
    dictionaryTokens: tokens,
    sampleAudioDataUrl: input.sampleAudioDataUrl,
    contributor: input.contributor?.trim() || 'Community Health Volunteer',
    upvotes: 1,
    verified: false,
    createdAt: new Date().toISOString(),
  };

  const current = loadLocalStore();
  saveLocalStore({
    dialects: current.dialects,
    mappings: [newMapping, ...current.mappings],
  });

  try {
    await fetch('/api/mappings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newMapping),
    });
  } catch {
    // Offline fallback saved to localStorage
  }

  return newMapping;
}

export async function upvoteMapping(mappingId: string): Promise<DialectTermMapping | null> {
  const current = loadLocalStore();
  let updatedItem: DialectTermMapping | null = null;
  const nextMappings = current.mappings.map((m) => {
    if (m.id !== mappingId) return m;
    const nextVotes = m.upvotes + 1;
    updatedItem = {
      ...m,
      upvotes: nextVotes,
      verified: m.verified || nextVotes >= 3,
    };
    return updatedItem;
  });

  saveLocalStore({ dialects: current.dialects, mappings: nextMappings });

  try {
    await fetch(`/api/mappings/${encodeURIComponent(mappingId)}/upvote`, { method: 'POST' });
  } catch {
    // Local upvote saved
  }

  return updatedItem;
}

export async function deleteMappingWithPassword(
  mappingId: string,
  password: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`/api/mappings/${encodeURIComponent(mappingId)}/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-delete-password': password,
      },
      body: JSON.stringify({ password }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; ok?: boolean };
    if (!res.ok) {
      return { ok: false, error: data.error || 'Incorrect deletion password.' };
    }
  } catch {
    return {
      ok: false,
      error: 'Unable to reach VaniCare server to verify deletion password.',
    };
  }

  addDeletedId(mappingId);
  const current = loadLocalStore();
  saveLocalStore({
    dialects: current.dialects,
    mappings: current.mappings.filter((m) => m.id !== mappingId),
  });
  return { ok: true };
}
