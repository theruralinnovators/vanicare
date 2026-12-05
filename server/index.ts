import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { getDictionaryContextForDialect, loadDataset, saveDataset } from './store.js';
import { transcribeWithWisprFlow } from './wisprService.js';
import { translateDialectTranscript } from './translationService.js';
import {
  transcribeDoctorAudioWithGemini,
  translateDoctorReplyWithGemini,
} from './geminiService.js';
import { synthesizeSpeechAudio } from './ttsService.js';
import {
  buildPublicSocialSnapshot,
  hashSocialPassword,
  loadSocialStore,
  makeThreadKey,
  sanitizeUsername,
  saveSocialStore,
  SocialNotification,
  SocialPost,
  SocialStory,
  SocialUserRecord,
  toPublicUser,
} from './socialService.js';
import type {
  DialectProfile,
  DialectTermMapping,
  DoctorLanguageCode,
  SymptomCategory,
  TranscriptionSource,
} from '../src/types/vanicare.js';

export const app = express();
const PORT = Number(process.env.PORT || 3001);

app.use(cors());
app.use(express.json({ limit: '12mb' }));

function getHealthPayload() {
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const openaiConfigured = Boolean(process.env.OPENAI_API_KEY?.trim());
  const elevenLabsConfigured = Boolean(process.env.ELEVENLABS_API_KEY?.trim().startsWith('sk_'));
  return {
    ok: true,
    service: 'VaniCare API',
    geminiConfigured,
    openaiConfigured,
    elevenLabsConfigured,
    llmConfigured: geminiConfigured || openaiConfigured,
  };
}

app.get('/api/health', (_req, res) => {
  res.json(getHealthPayload());
});

function persistEnvFile(): void {
  try {
    const envLines = [
      `PORT=${process.env.PORT || 3001}`,
      `GEMINI_API_KEY=${process.env.GEMINI_API_KEY || ''}`,
      `GEMINI_MODEL=${process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'}`,
      `ELEVENLABS_API_KEY=${process.env.ELEVENLABS_API_KEY || ''}`,
      `ELEVENLABS_MODEL_ID=${process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2'}`,
      `ELEVENLABS_VOICE_ID=${process.env.ELEVENLABS_VOICE_ID || ''}`,
      `OPENAI_API_KEY=${process.env.OPENAI_API_KEY || ''}`,
      `VOLUNTEER_DELETE_PASSWORD=${process.env.VOLUNTEER_DELETE_PASSWORD || 'scalarxflowhackathon'}`,
    ];
    fs.writeFileSync(path.resolve(process.cwd(), '.env'), envLines.join('\n') + '\n', 'utf-8');
  } catch (err) {
    console.warn('[config] Could not write .env:', err);
  }
}

function maskApiKey(raw?: string): string | null {
  const val = raw?.trim();
  if (!val) return null;
  if (val.length <= 8) return `${val.slice(0, 2)}***`;
  return `${val.slice(0, 4)}...${val.slice(-4)}`;
}

function getMaskedAdminKeys() {
  return {
    gemini: maskApiKey(process.env.GEMINI_API_KEY),
    elevenlabs: maskApiKey(process.env.ELEVENLABS_API_KEY),
    openai: maskApiKey(process.env.OPENAI_API_KEY),
  };
}

app.post('/api/config', (req, res) => {
  const { geminiApiKey, openaiApiKey, elevenLabsApiKey } = req.body as {
    geminiApiKey?: string;
    openaiApiKey?: string;
    elevenLabsApiKey?: string;
  };

  if (typeof elevenLabsApiKey === 'string' && elevenLabsApiKey.trim()) {
    const trimmed = elevenLabsApiKey.trim();
    if (!trimmed.startsWith('sk_')) {
      res.status(400).json({
        error:
          'ElevenLabs API keys must start with "sk_". Looks like an API Key ID was entered instead of the secret key.',
      });
      return;
    }
    process.env.ELEVENLABS_API_KEY = trimmed;
  }
  if (typeof geminiApiKey === 'string') {
    process.env.GEMINI_API_KEY = geminiApiKey.trim();
  }
  if (typeof openaiApiKey === 'string') {
    process.env.OPENAI_API_KEY = openaiApiKey.trim();
  }

  persistEnvFile();
  res.json(getHealthPayload());
});

app.get('/api/dialects', (_req, res) => {
  const dataset = loadDataset();
  res.json(dataset);
});

app.post('/api/dialects', (req, res) => {
  const body = req.body as Partial<DialectProfile>;
  if (!body.name?.trim() || !body.parentLanguage?.trim()) {
    res.status(400).json({ error: 'Dialect name and parentLanguage are required.' });
    return;
  }
  const dataset = loadDataset();
  const id =
    body.id?.trim() ||
    `${body.parentLanguage.toLowerCase().slice(0, 3)}-${body.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')}-${Date.now().toString(36).slice(-3)}`;

  const existing = dataset.dialects.find((d) => d.id === id);
  if (existing) {
    res.json({ dialect: existing, dataset });
    return;
  }

  const newDialect: DialectProfile = {
    id,
    name: body.name.trim(),
    nativeName: body.nativeName?.trim() || body.name.trim(),
    parentLanguage: body.parentLanguage.trim(),
    region: body.region?.trim() || 'Rural Community',
    bcp47: body.bcp47?.trim() || 'hi-IN',
    accentColor: body.accentColor || 'emerald',
    voicePrompt:
      body.voicePrompt?.trim() || 'Tap the big microphone button and describe how you feel.',
    isCustom: true,
  };

  dataset.dialects.push(newDialect);
  saveDataset(dataset);
  res.status(201).json({ dialect: newDialect, dataset });
});

app.post('/api/mappings', (req, res) => {
  const body = req.body as Partial<DialectTermMapping>;
  if (!body.dialectId || !body.localPhrase?.trim() || !body.medicalMeaning?.trim()) {
    res.status(400).json({ error: 'dialectId, localPhrase, and medicalMeaning are required.' });
    return;
  }

  const dataset = loadDataset();
  const tokens =
    body.dictionaryTokens && body.dictionaryTokens.length > 0
      ? body.dictionaryTokens
      : Array.from(
          new Set([
            body.localPhrase.trim(),
            ...body.localPhrase
              .trim()
              .split(/\s+/)
              .filter((w) => w.length >= 3),
          ])
        );

  const medical = body.medicalMeaning.trim();
  const newMapping: DialectTermMapping = {
    id: body.id || `vol-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    dialectId: body.dialectId,
    conceptKey: body.conceptKey,
    localPhrase: body.localPhrase.trim(),
    nativeScript: body.nativeScript?.trim() || body.localPhrase.trim(),
    medicalMeaning: medical,
    category: (body.category as SymptomCategory) || 'General',
    severity: body.severity || 'routine',
    clinicalTranslations: body.clinicalTranslations || {
      en: `Patient reports: ${medical}.`,
      hi: `मरीज़ को यह समस्या है: ${medical}।`,
      kn: `ರೋಗಿಗೆ ಈ ತೊಂದರೆ ಇದೆ: ${medical}.`,
      ta: `நோயாளிக்கு இந்த அறிகுறி உள்ளது: ${medical}.`,
    },
    dictionaryTokens: tokens,
    sampleAudioDataUrl: body.sampleAudioDataUrl,
    contributor: body.contributor?.trim() || 'Community Volunteer',
    upvotes: body.upvotes ?? 1,
    verified: body.verified ?? false,
    createdAt: new Date().toISOString(),
  };

  dataset.mappings.unshift(newMapping);
  saveDataset(dataset);

  res.status(201).json({
    mapping: newMapping,
    dictionaryContext: getDictionaryContextForDialect(body.dialectId, dataset),
  });
});

app.post('/api/mappings/:id/upvote', (req, res) => {
  const dataset = loadDataset();
  const mapping = dataset.mappings.find((m) => m.id === req.params.id);
  if (!mapping) {
    res.status(404).json({ error: 'Mapping not found.' });
    return;
  }
  mapping.upvotes += 1;
  if (mapping.upvotes >= 3) {
    mapping.verified = true;
  }
  saveDataset(dataset);
  res.json({ mapping });
});

function handleDeleteMappingRequest(req: express.Request, res: express.Response) {
  const body = (req.body || {}) as { password?: string };
  const providedPassword =
    typeof body.password === 'string' && body.password
      ? body.password
      : String(req.headers['x-delete-password'] || '');

  const expectedPassword = process.env.VOLUNTEER_DELETE_PASSWORD?.trim() || 'scalarxflowhackathon';

  if (!providedPassword || providedPassword !== expectedPassword) {
    res.status(403).json({ error: 'Incorrect deletion password.' });
    return;
  }

  const dataset = loadDataset();
  const target = dataset.mappings.find((m) => m.id === req.params.id);
  const nextMappings = dataset.mappings.filter((m) => m.id !== req.params.id);

  if (nextMappings.length !== dataset.mappings.length) {
    dataset.mappings = nextMappings;
    saveDataset(dataset);
  }

  res.json({
    ok: true,
    deletedId: req.params.id,
    dictionaryContext: target ? getDictionaryContextForDialect(target.dialectId, dataset) : [],
  });
}

app.delete('/api/mappings/:id', handleDeleteMappingRequest);
app.post('/api/mappings/:id/delete', handleDeleteMappingRequest);

app.post('/api/transcribe', async (req, res) => {
  const {
    audioBase64,
    mimeType,
    dialectId,
    browserTranscript,
    customDictionaryContext,
    customMappings,
  } = req.body as {
    audioBase64?: string;
    mimeType?: string;
    dialectId: string;
    browserTranscript?: string;
    customDictionaryContext?: string[];
    customMappings?: DialectTermMapping[];
  };

  const dataset = loadDataset();
  const dialect = dataset.dialects.find((d) => d.id === dialectId) || dataset.dialects[0];
  const mergedMappings = customMappings?.length
    ? [...customMappings, ...dataset.mappings.filter((m) => !customMappings.some((c) => c.id === m.id))]
    : dataset.mappings;

  const dialectMappings = mergedMappings.filter((m) => m.dialectId === dialect.id);
  const serverDict = getDictionaryContextForDialect(dialect.id, {
    dialects: dataset.dialects,
    mappings: mergedMappings,
  });
  const dictionaryContext = Array.from(
    new Set([...(customDictionaryContext || []), ...serverDict])
  );

  const result = await transcribeWithWisprFlow({
    audioBase64,
    mimeType,
    dialectId: dialect.id,
    dialectName: dialect.name,
    bcp47: dialect.bcp47,
    dictionaryContext,
    browserTranscript,
    dialectMappings,
  });

  res.json(result);
});

app.post('/api/translate', async (req, res) => {
  const {
    transcript,
    transcriptionSource = 'demo-fallback',
    dictionaryContextUsed = [],
    dialectId,
    targetLanguage = 'en',
    customMappings,
    customDialect,
  } = req.body as {
    transcript: string;
    transcriptionSource?: TranscriptionSource;
    dictionaryContextUsed?: string[];
    dialectId: string;
    targetLanguage: DoctorLanguageCode;
    customMappings?: DialectTermMapping[];
    customDialect?: DialectProfile;
  };

  if (!transcript?.trim()) {
    res.status(400).json({ error: 'transcript is required.' });
    return;
  }

  const dataset = loadDataset();
  const dialect =
    customDialect || dataset.dialects.find((d) => d.id === dialectId) || dataset.dialects[0];
  const mergedMappings = customMappings?.length
    ? [...customMappings, ...dataset.mappings.filter((m) => !customMappings.some((c) => c.id === m.id))]
    : dataset.mappings;

  const result = await translateDialectTranscript({
    transcript,
    transcriptionSource,
    dictionaryContextUsed,
    dialect,
    targetLanguage,
    mappings: mergedMappings,
  });

  res.json(result);
});

app.post('/api/doctor-reply', async (req, res) => {
  const {
    spokenDoctorText,
    audioBase64,
    mimeType,
    doctorLanguageName = 'English',
    doctorBcp47 = 'en-IN',
    dialectId,
    patientClinicalContext,
  } = req.body as {
    spokenDoctorText?: string;
    audioBase64?: string;
    mimeType?: string;
    doctorLanguageName?: string;
    doctorBcp47?: string;
    dialectId?: string;
    patientClinicalContext?: string;
  };

  let effectiveDoctorText = spokenDoctorText?.trim() || '';

  if (!effectiveDoctorText && audioBase64) {
    const transcribed = await transcribeDoctorAudioWithGemini({
      audioBase64,
      mimeType: mimeType || 'audio/webm',
      doctorLanguageName,
      bcp47: doctorBcp47,
    });
    if (transcribed) effectiveDoctorText = transcribed.trim();
  }

  if (!effectiveDoctorText) {
    effectiveDoctorText =
      'Drink clean boiled water with ORS and take medicine after eating food.';
  }

  const dataset = loadDataset();
  const dialect = dataset.dialects.find((d) => d.id === dialectId) || dataset.dialects[0];

  const translated = await translateDoctorReplyWithGemini({
    spokenDoctorText: effectiveDoctorText,
    dialectName: dialect.name,
    parentLanguage: dialect.parentLanguage,
    patientClinicalContext,
  });

  if (translated) {
    res.json({
      ...translated,
      doctorPhrase: effectiveDoctorText,
      bcp47: dialect.bcp47,
      engine: 'gemini',
    });
    return;
  }

  res.json({
    text: effectiveDoctorText,
    speakText: effectiveDoctorText,
    doctorPhrase: effectiveDoctorText,
    bcp47: dialect.bcp47,
    engine: 'fallback',
  });
});

app.get('/api/tts', async (req, res) => {
  const text = String(req.query.text || '').trim();
  const rawLang = String(req.query.lang || 'en-IN').trim();

  if (!text) {
    res.status(400).json({ error: 'text query parameter is required.' });
    return;
  }

  try {
    const { buffer, provider } = await synthesizeSpeechAudio({
      text,
      bcp47: rawLang,
    });
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('X-VaniCare-TTS-Provider', provider);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(buffer);
  } catch (err) {
    console.warn('[tts] Failed to synthesize TTS audio:', err);
    res.status(502).json({ error: 'TTS service unavailable' });
  }
});

interface SecretChatMessage {
  id: string;
  sender: string;
  text: string;
  createdAt: string;
}

type ChatRoomId = 'primary' | 'secondary';

const SECRET_CHAT_PASSCODE = process.env.SECRET_CHAT_PASSCODE?.trim() || 'THEWHITELOTUS';
const SECRET_CHAT_ADMIN_PASSCODE =
  process.env.SECRET_CHAT_ADMIN_PASSCODE?.trim() || 'FORTHESURVIVALOFELORA';
const SECRET_CHAT_ROOM2_PASSCODE =
  process.env.SECRET_CHAT_ROOM2_PASSCODE?.trim() || 'INSTABAN';

function normalizeRoom(raw: unknown): ChatRoomId {
  return raw === 'secondary' ? 'secondary' : 'primary';
}

function isValidChatPasscode(room: ChatRoomId, passcode: string): boolean {
  if (room === 'secondary') {
    return passcode === SECRET_CHAT_ROOM2_PASSCODE;
  }
  return passcode === SECRET_CHAT_PASSCODE || passcode === SECRET_CHAT_ADMIN_PASSCODE;
}

function isAdminChatPasscode(room: ChatRoomId, passcode: string): boolean {
  return room === 'primary' && passcode === SECRET_CHAT_ADMIN_PASSCODE;
}

const CHAT_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), 'vanicare-data')
  : path.resolve(process.cwd(), 'data');

const CHAT_FILES: Record<ChatRoomId, string> = {
  primary: path.join(CHAT_DIR, 'secret-chat.json'),
  secondary: path.join(CHAT_DIR, 'secret-chat-room2.json'),
};

const secretChatMemory: Record<ChatRoomId, SecretChatMessage[] | null> = {
  primary: null,
  secondary: null,
};

function loadSecretChat(room: ChatRoomId): SecretChatMessage[] {
  const mem = secretChatMemory[room];
  if (mem) return mem;
  try {
    const file = CHAT_FILES[room];
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as SecretChatMessage[];
      if (Array.isArray(parsed)) {
        secretChatMemory[room] = parsed.slice(-100);
        return secretChatMemory[room]!;
      }
    }
  } catch {
    // ignore read failures
  }
  secretChatMemory[room] = [];
  return secretChatMemory[room]!;
}

function saveSecretChat(room: ChatRoomId, messages: SecretChatMessage[]): void {
  secretChatMemory[room] = messages.slice(-100);
  try {
    if (!fs.existsSync(CHAT_DIR)) fs.mkdirSync(CHAT_DIR, { recursive: true });
    fs.writeFileSync(CHAT_FILES[room], JSON.stringify(secretChatMemory[room], null, 2), 'utf-8');
  } catch {
    // ignore read-only disk errors
  }
}

app.post('/api/secret-chat/verify', (req, res) => {
  const { passcode, room: rawRoom } = (req.body || {}) as { passcode?: string; room?: string };
  const room = normalizeRoom(rawRoom);
  const clean = passcode?.trim() || '';
  if (!isValidChatPasscode(room, clean)) {
    res.status(403).json({ error: 'Incorrect password.' });
    return;
  }
  res.json({ ok: true, room, role: isAdminChatPasscode(room, clean) ? 'admin' : 'user' });
});

app.get('/api/secret-chat', (req, res) => {
  const room = normalizeRoom(req.headers['x-secret-room'] || req.query.room);
  const passcode = String(req.headers['x-secret-passcode'] || req.query.passcode || '').trim();
  if (!isValidChatPasscode(room, passcode)) {
    res.status(403).json({ error: 'Unauthorized' });
    return;
  }
  res.json({ messages: loadSecretChat(room) });
});

app.post('/api/secret-chat', (req, res) => {
  const { passcode, sender, text, room: rawRoom } = (req.body || {}) as {
    passcode?: string;
    sender?: string;
    text?: string;
    room?: string;
  };
  const room = normalizeRoom(rawRoom || req.headers['x-secret-room']);
  if (!isValidChatPasscode(room, passcode?.trim() || '')) {
    res.status(403).json({ error: 'Unauthorized' });
    return;
  }
  if (!text?.trim()) {
    res.status(400).json({ error: 'Message text is required.' });
    return;
  }
  const messages = loadSecretChat(room);
  const nextMsg: SecretChatMessage = {
    id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    sender: (sender?.trim() || 'Guest').slice(0, 32),
    text: text.trim().slice(0, 1000),
    createdAt: new Date().toISOString(),
  };
  const updated = [...messages, nextMsg].slice(-100);
  saveSecretChat(room, updated);
  res.status(201).json({ message: nextMsg, messages: updated });
});

app.delete('/api/secret-chat/:id', (req, res) => {
  const room = normalizeRoom(req.headers['x-secret-room'] || req.query.room);
  const passcode = String(
    req.headers['x-secret-passcode'] || (req.body as { passcode?: string } | undefined)?.passcode || ''
  ).trim();
  if (!isAdminChatPasscode(room, passcode)) {
    res.status(403).json({ error: 'Admin password required to delete messages.' });
    return;
  }
  const messages = loadSecretChat(room);
  const updated = messages.filter((m) => m.id !== req.params.id);
  saveSecretChat(room, updated);
  res.json({ ok: true, deletedId: req.params.id, messages: updated });
});

app.post('/api/secret-chat/delete', (req, res) => {
  const { passcode, id, room: rawRoom } = (req.body || {}) as {
    passcode?: string;
    id?: string;
    room?: string;
  };
  const room = normalizeRoom(rawRoom || req.headers['x-secret-room']);
  const effectivePass = String(passcode || req.headers['x-secret-passcode'] || '').trim();
  if (!isAdminChatPasscode(room, effectivePass)) {
    res.status(403).json({ error: 'Admin password required to delete messages.' });
    return;
  }
  if (!id?.trim()) {
    res.status(400).json({ error: 'Message id is required.' });
    return;
  }
  const messages = loadSecretChat(room);
  const updated = messages.filter((m) => m.id !== id.trim());
  saveSecretChat(room, updated);
  res.json({ ok: true, deletedId: id.trim(), messages: updated });
});

app.delete('/api/secret-chat', (req, res) => {
  const room = normalizeRoom(req.headers['x-secret-room'] || req.query.room);
  const passcode = String(
    req.headers['x-secret-passcode'] || (req.body as { passcode?: string } | undefined)?.passcode || ''
  ).trim();
  if (!isAdminChatPasscode(room, passcode)) {
    res.status(403).json({ error: 'Admin password required to clear messages.' });
    return;
  }
  saveSecretChat(room, []);
  res.json({ ok: true, messages: [] });
});

app.post('/api/secret-chat/clear', (req, res) => {
  const { passcode, room: rawRoom } = (req.body || {}) as { passcode?: string; room?: string };
  const room = normalizeRoom(rawRoom || req.headers['x-secret-room']);
  const effectivePass = String(passcode || req.headers['x-secret-passcode'] || '').trim();
  if (!isAdminChatPasscode(room, effectivePass)) {
    res.status(403).json({ error: 'Admin password required to clear messages.' });
    return;
  }
  saveSecretChat(room, []);
  res.json({ ok: true, messages: [] });
});

app.get('/api/secret-chat/keys', (req, res) => {
  const passcode = String(req.headers['x-secret-passcode'] || '').trim();
  if (!isAdminChatPasscode('primary', passcode)) {
    res.status(403).json({ error: 'Admin password required.' });
    return;
  }
  res.json({ keys: getMaskedAdminKeys() });
});

app.post('/api/config/clear', (req, res) => {
  const { passcode, targets } = (req.body || {}) as {
    passcode?: string;
    targets?: Array<'gemini' | 'elevenlabs' | 'openai'>;
  };
  const headerPass = String(req.headers['x-secret-passcode'] || '').trim();
  const effectivePass = (passcode || headerPass).trim();

  if (!isAdminChatPasscode('primary', effectivePass)) {
    res.status(403).json({ error: 'Admin password required to remove API keys.' });
    return;
  }

  const list = targets && targets.length > 0 ? targets : ['gemini', 'elevenlabs', 'openai'];
  if (list.includes('gemini')) process.env.GEMINI_API_KEY = '';
  if (list.includes('elevenlabs')) process.env.ELEVENLABS_API_KEY = '';
  if (list.includes('openai')) process.env.OPENAI_API_KEY = '';

  persistEnvFile();
  res.json({
    ok: true,
    health: getHealthPayload(),
    keys: getMaskedAdminKeys(),
  });
});

// ================= ISOLATED INSTAGRAM-STYLE SOCIAL APP (UNLOCKED VIA RVKCHAT + INSTABAN) =================
function verifySocialPasscode(req: express.Request): boolean {
  const bodyPass = (req.body as { passcode?: string } | undefined)?.passcode;
  const headerPass = req.headers['x-secret-passcode'];
  const pass = String(bodyPass || headerPass || '').trim();
  return pass === SECRET_CHAT_ROOM2_PASSCODE;
}

const AVATAR_GRADIENTS = [
  'from-amber-500 via-pink-500 to-purple-600',
  'from-teal-500 via-cyan-500 to-indigo-600',
  'from-rose-500 via-orange-500 to-amber-500',
  'from-fuchsia-600 via-purple-600 to-indigo-700',
];

function pushSocialNotification(
  store: ReturnType<typeof loadSocialStore>,
  input: Omit<SocialNotification, 'id' | 'read' | 'createdAt'>
) {
  if (!input.recipient || input.recipient === input.actor) return;
  store.notifications.unshift({
    id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    recipient: input.recipient,
    actor: input.actor,
    type: input.type,
    text: input.text,
    postId: input.postId,
    read: false,
    createdAt: new Date().toISOString(),
  });
  store.notifications = store.notifications.slice(0, 120);
}

app.post('/api/social/auth/register', (req, res) => {
  if (!verifySocialPasscode(req)) {
    res.status(403).json({ error: 'Unauthorized' });
    return;
  }
  const { username, fullName, password, bio } = (req.body || {}) as {
    username?: string;
    fullName?: string;
    password?: string;
    bio?: string;
  };
  const cleanUser = sanitizeUsername(username || '');
  if (!cleanUser || cleanUser.length < 2) {
    res.status(400).json({ error: 'Username must be at least 2 characters.' });
    return;
  }
  if (!password || password.length < 3) {
    res.status(400).json({ error: 'Password must be at least 3 characters.' });
    return;
  }

  const store = loadSocialStore();
  if (store.users.some((u) => u.username === cleanUser)) {
    res.status(409).json({ error: 'That username is already taken.' });
    return;
  }

  const newUser: SocialUserRecord = {
    username: cleanUser,
    fullName: (fullName?.trim() || cleanUser).slice(0, 40),
    bio: (bio?.trim() || 'New on InstaBan').slice(0, 160),
    avatarGradient: AVATAR_GRADIENTS[store.users.length % AVATAR_GRADIENTS.length],
    passwordHash: hashSocialPassword(password),
    followers: [],
    following: ['campus_vibes'],
    createdAt: new Date().toISOString(),
  };

  // Auto-add as follower to campus_vibes if present
  const starter = store.users.find((u) => u.username === 'campus_vibes');
  if (starter && !starter.followers.includes(cleanUser)) {
    starter.followers.push(cleanUser);
  }

  store.users.push(newUser);
  saveSocialStore(store);

  res.status(201).json({
    user: toPublicUser(newUser),
    ...buildPublicSocialSnapshot(store, cleanUser),
  });
});

app.post('/api/social/auth/login', (req, res) => {
  if (!verifySocialPasscode(req)) {
    res.status(403).json({ error: 'Unauthorized' });
    return;
  }
  const { username, password } = (req.body || {}) as {
    username?: string;
    password?: string;
  };
  const cleanUser = sanitizeUsername(username || '');
  const store = loadSocialStore();
  const user = store.users.find((u) => u.username === cleanUser);

  if (!user || user.passwordHash !== hashSocialPassword(password || '')) {
    res.status(401).json({ error: 'Invalid username or password.' });
    return;
  }

  res.json({
    user: toPublicUser(user),
    ...buildPublicSocialSnapshot(store, cleanUser),
  });
});

app.post('/api/social/profile/update', (req, res) => {
  if (!verifySocialPasscode(req)) {
    res.status(403).json({ error: 'Unauthorized' });
    return;
  }
  const { username, fullName, bio, avatarUrl } = (req.body || {}) as {
    username?: string;
    fullName?: string;
    bio?: string;
    avatarUrl?: string;
  };
  const cleanUser = sanitizeUsername(username || '');
  const store = loadSocialStore();
  const user = store.users.find((u) => u.username === cleanUser);
  if (!user) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  if (typeof fullName === 'string' && fullName.trim()) {
    user.fullName = fullName.trim().slice(0, 40);
  }
  if (typeof bio === 'string') {
    user.bio = bio.trim().slice(0, 160);
  }
  if (typeof avatarUrl === 'string') {
    user.avatarUrl = avatarUrl.trim() || undefined;
  }
  saveSocialStore(store);
  res.json({
    user: toPublicUser(user),
    ...buildPublicSocialSnapshot(store, cleanUser),
  });
});

app.post('/api/social/follow', (req, res) => {
  if (!verifySocialPasscode(req)) {
    res.status(403).json({ error: 'Unauthorized' });
    return;
  }
  const { actor, target } = (req.body || {}) as { actor?: string; target?: string };
  const cleanActor = sanitizeUsername(actor || '');
  const cleanTarget = sanitizeUsername(target || '');
  if (!cleanActor || !cleanTarget || cleanActor === cleanTarget) {
    res.status(400).json({ error: 'Valid actor and target usernames required.' });
    return;
  }

  const store = loadSocialStore();
  const actorUser = store.users.find((u) => u.username === cleanActor);
  const targetUser = store.users.find((u) => u.username === cleanTarget);
  if (!actorUser || !targetUser) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const alreadyFollowing = actorUser.following.includes(cleanTarget);
  if (alreadyFollowing) {
    actorUser.following = actorUser.following.filter((u) => u !== cleanTarget);
    targetUser.followers = targetUser.followers.filter((u) => u !== cleanActor);
  } else {
    actorUser.following.push(cleanTarget);
    if (!targetUser.followers.includes(cleanActor)) {
      targetUser.followers.push(cleanActor);
    }
    pushSocialNotification(store, {
      recipient: cleanTarget,
      actor: cleanActor,
      type: 'follow',
      text: 'started following you.',
    });
  }

  saveSocialStore(store);
  res.json({
    following: !alreadyFollowing,
    ...buildPublicSocialSnapshot(store, cleanActor),
  });
});

app.get('/api/social/feed', (req, res) => {
  if (!verifySocialPasscode(req)) {
    res.status(403).json({ error: 'Unauthorized' });
    return;
  }
  const viewer = String(req.query.viewer || '');
  const store = loadSocialStore();
  res.json(buildPublicSocialSnapshot(store, viewer));
});

app.post('/api/social/posts', (req, res) => {
  if (!verifySocialPasscode(req)) {
    res.status(403).json({ error: 'Unauthorized' });
    return;
  }
  const { author, caption, location, imageDataUrl, gradient } = (req.body || {}) as {
    author?: string;
    caption?: string;
    location?: string;
    imageDataUrl?: string;
    gradient?: string;
  };
  if (!caption?.trim() && !imageDataUrl?.trim()) {
    res.status(400).json({ error: 'Caption or image is required.' });
    return;
  }
  const cleanAuthor = sanitizeUsername(author || 'guest') || 'guest';
  const store = loadSocialStore();
  const post: SocialPost = {
    id: `post-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    author: cleanAuthor,
    location: location?.trim().slice(0, 40) || undefined,
    caption: (caption?.trim() || '').slice(0, 800),
    imageDataUrl: imageDataUrl?.trim() || undefined,
    gradient: gradient?.trim() || 'from-amber-500 via-rose-500 to-purple-600',
    likedBy: [],
    comments: [],
    createdAt: new Date().toISOString(),
  };
  store.posts = [post, ...store.posts].slice(0, 80);
  saveSocialStore(store);
  res.status(201).json({ post, ...buildPublicSocialSnapshot(store, cleanAuthor) });
});

app.post('/api/social/posts/:id/like', (req, res) => {
  if (!verifySocialPasscode(req)) {
    res.status(403).json({ error: 'Unauthorized' });
    return;
  }
  const actor = sanitizeUsername(
    String((req.body as { actor?: string } | undefined)?.actor || 'guest')
  );
  const store = loadSocialStore();
  const post = store.posts.find((p) => p.id === req.params.id);
  if (!post) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  if (post.likedBy.includes(actor)) {
    post.likedBy = post.likedBy.filter((u) => u !== actor);
  } else {
    post.likedBy.push(actor);
    pushSocialNotification(store, {
      recipient: post.author,
      actor,
      type: 'like',
      text: 'liked your post.',
      postId: post.id,
    });
  }
  saveSocialStore(store);
  res.json({ post, ...buildPublicSocialSnapshot(store, actor) });
});

app.post('/api/social/posts/:id/comment', (req, res) => {
  if (!verifySocialPasscode(req)) {
    res.status(403).json({ error: 'Unauthorized' });
    return;
  }
  const { author, text } = (req.body || {}) as { author?: string; text?: string };
  if (!text?.trim()) {
    res.status(400).json({ error: 'Comment text is required.' });
    return;
  }
  const cleanAuthor = sanitizeUsername(author || 'guest') || 'guest';
  const store = loadSocialStore();
  const post = store.posts.find((p) => p.id === req.params.id);
  if (!post) {
    res.status(404).json({ error: 'Post not found.' });
    return;
  }
  post.comments.push({
    id: `cmt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    author: cleanAuthor,
    text: text.trim().slice(0, 300),
    createdAt: new Date().toISOString(),
  });
  pushSocialNotification(store, {
    recipient: post.author,
    actor: cleanAuthor,
    type: 'comment',
    text: `commented: "${text.trim().slice(0, 60)}"`,
    postId: post.id,
  });
  saveSocialStore(store);
  res.status(201).json({ post, ...buildPublicSocialSnapshot(store, cleanAuthor) });
});

app.post('/api/social/posts/:id/delete', (req, res) => {
  if (!verifySocialPasscode(req)) {
    res.status(403).json({ error: 'Unauthorized' });
    return;
  }
  const actor = sanitizeUsername(
    String((req.body as { actor?: string } | undefined)?.actor || '')
  );
  const store = loadSocialStore();
  const target = store.posts.find((p) => p.id === req.params.id);
  if (target && actor && target.author !== actor) {
    res.status(403).json({ error: 'You can only delete your own posts.' });
    return;
  }
  store.posts = store.posts.filter((p) => p.id !== req.params.id);
  saveSocialStore(store);
  res.json({ ok: true, deletedId: req.params.id, ...buildPublicSocialSnapshot(store, actor) });
});

app.post('/api/social/stories', (req, res) => {
  if (!verifySocialPasscode(req)) {
    res.status(403).json({ error: 'Unauthorized' });
    return;
  }
  const { author, text, imageDataUrl, gradient } = (req.body || {}) as {
    author?: string;
    text?: string;
    imageDataUrl?: string;
    gradient?: string;
  };
  if (!text?.trim() && !imageDataUrl?.trim()) {
    res.status(400).json({ error: 'Story text or image is required.' });
    return;
  }
  const cleanAuthor = sanitizeUsername(author || 'guest') || 'guest';
  const store = loadSocialStore();
  const story: SocialStory = {
    id: `story-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    author: cleanAuthor,
    text: (text?.trim() || '').slice(0, 240),
    imageDataUrl: imageDataUrl?.trim() || undefined,
    gradient: gradient?.trim() || 'from-amber-500 via-pink-500 to-purple-600',
    createdAt: new Date().toISOString(),
  };
  store.stories = [story, ...store.stories].slice(0, 40);
  saveSocialStore(store);
  res.status(201).json({ story, ...buildPublicSocialSnapshot(store, cleanAuthor) });
});

app.post('/api/social/notifications/read', (req, res) => {
  if (!verifySocialPasscode(req)) {
    res.status(403).json({ error: 'Unauthorized' });
    return;
  }
  const username = sanitizeUsername(
    String((req.body as { username?: string } | undefined)?.username || '')
  );
  const store = loadSocialStore();
  for (const n of store.notifications) {
    if (n.recipient === username) n.read = true;
  }
  saveSocialStore(store);
  res.json({ ok: true, ...buildPublicSocialSnapshot(store, username) });
});

app.post('/api/social/dms', (req, res) => {
  if (!verifySocialPasscode(req)) {
    res.status(403).json({ error: 'Unauthorized' });
    return;
  }
  const { from, to, text } = (req.body || {}) as {
    from?: string;
    to?: string;
    text?: string;
  };
  const cleanFrom = sanitizeUsername(from || '');
  const cleanTo = to === 'all' ? 'all' : sanitizeUsername(to || '');
  if (!cleanFrom || !cleanTo || !text?.trim()) {
    res.status(400).json({ error: 'Sender, recipient, and message text are required.' });
    return;
  }
  const store = loadSocialStore();
  const dm = {
    id: `dm-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    threadKey: makeThreadKey(cleanFrom, cleanTo),
    from: cleanFrom,
    to: cleanTo,
    text: text.trim().slice(0, 800),
    createdAt: new Date().toISOString(),
  };
  store.dms = [...store.dms, dm].slice(-150);
  if (cleanTo !== 'all') {
    pushSocialNotification(store, {
      recipient: cleanTo,
      actor: cleanFrom,
      type: 'dm',
      text: `sent you a message: "${dm.text.slice(0, 50)}"`,
    });
  }
  saveSocialStore(store);
  res.status(201).json({ dm, ...buildPublicSocialSnapshot(store, cleanFrom) });
});

// Serve built frontend in local/VM production (Vercel CDN serves dist/ directly)
if (!process.env.VERCEL) {
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, () => {
    console.log(`VaniCare API server listening on http://localhost:${PORT}`);
  });
}
