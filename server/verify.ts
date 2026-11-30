import assert from 'node:assert/strict';
import { SEED_DIALECTS, SEED_MAPPINGS } from '../src/data/seedDialects.js';
import { getDictionaryContextForDialect } from './store.js';
import { translateDialectTranscript } from './translationService.js';
import { transcribeWithWisprFlow } from './wisprService.js';

async function runAcceptanceVerification() {
  console.log('Running VaniCare Acceptance Verification...');

  const dharwad = SEED_DIALECTS.find((d) => d.id === 'kn-dharwad')!;
  const udupi = SEED_DIALECTS.find((d) => d.id === 'kn-udupi')!;
  assert.ok(dharwad && udupi, 'Dharwad and Udupi Kannada dialects must be pre-seeded');

  const bhojpuri = SEED_DIALECTS.find((d) => d.id === 'bho-rural');
  const marathi = SEED_DIALECTS.find((d) => d.id === 'mr-vidarbha');
  assert.ok(bhojpuri && marathi, 'Bhojpuri and Rural Marathi dialects must be pre-seeded');

  // 1. Verify Dharwad vs Udupi dictionary_context and dialect translation differ appropriately
  const dharwadCtx = getDictionaryContextForDialect('kn-dharwad', {
    dialects: SEED_DIALECTS,
    mappings: SEED_MAPPINGS,
  });
  const udupiCtx = getDictionaryContextForDialect('kn-udupi', {
    dialects: SEED_DIALECTS,
    mappings: SEED_MAPPINGS,
  });

  assert.ok(dharwadCtx.includes('hotte uri'), 'Dharwad context should include hotte uri');
  assert.ok(udupiCtx.includes('banje'), 'Udupi context should include banje');

  const dharwadRes = await translateDialectTranscript({
    transcript: 'Hotte uri aagatyati, huli teegu baratyati',
    transcriptionSource: 'demo-fallback',
    dictionaryContextUsed: dharwadCtx,
    dialect: dharwad,
    targetLanguage: 'en',
    mappings: SEED_MAPPINGS,
  });
  assert.ok(dharwadRes.matchedTerms.length > 0, 'Dharwad phrase should match glossary');
  assert.match(dharwadRes.clinicalTranslation.toLowerCase(), /burning|reflux/);

  const dharwadShortRes = await translateDialectTranscript({
    transcript: 'Hotte uri aagatyati',
    transcriptionSource: 'web-speech',
    dictionaryContextUsed: dharwadCtx,
    dialect: dharwad,
    targetLanguage: 'en',
    mappings: SEED_MAPPINGS,
  });
  assert.equal(
    dharwadShortRes.matchedTerms.length,
    1,
    'Short Dharwad stomach phrase should not false-match dizziness on auxiliary verb'
  );
  assert.equal(dharwadShortRes.matchedTerms[0].category, 'Stomach');

  const udupiRes = await translateDialectTranscript({
    transcript: 'Banje uriyuthundu, edige thumba gudduthundu',
    transcriptionSource: 'demo-fallback',
    dictionaryContextUsed: udupiCtx,
    dialect: udupi,
    targetLanguage: 'hi',
    mappings: SEED_MAPPINGS,
  });
  assert.ok(udupiRes.matchedTerms.length > 0, 'Udupi phrase should match glossary');
  assert.equal(udupiRes.matchedTerms[0].localPhrase, 'Banje uriyuthundu, edige thumba gudduthundu');

  // 2. Verify Wispr Flow fallback uses dictionary_context cleanly
  const wisprOut = await transcribeWithWisprFlow({
    dialectId: 'kn-dharwad',
    bcp47: 'kn-IN',
    dictionaryContext: dharwadCtx,
    dialectMappings: SEED_MAPPINGS.filter((m) => m.dialectId === 'kn-dharwad'),
  });
  assert.ok(wisprOut.transcript.length > 0, 'Wispr fallback should produce transcript');
  assert.ok(
    wisprOut.wisprPayloadPreview.context.dictionary_context.length > 0,
    'Wispr payload preview must include context.dictionary_context'
  );

  // 3. Verify adding a new volunteer-trained term immediately improves translation & dictionary_context
  const newVolunteerTerm = {
    id: 'test-vol-term-1',
    dialectId: 'kn-dharwad',
    localPhrase: 'Kallu seledanga aagatyati',
    nativeScript: 'ಕಲ್ಲು ಸೆಳೆದಂಗ ಆಗತ್ಯತಿ',
    medicalMeaning: 'Severe calf muscle cramp and spasm',
    category: 'Pain' as const,
    severity: 'moderate' as const,
    clinicalTranslations: {
      en: 'Patient reports severe calf muscle cramp and spasm.',
      hi: 'मरीज़ को पिंडली की मांसपेशियों में तेज़ ऐंठन है।',
      kn: 'ರೋಗಿಗೆ ಕಾಲಿನ ಸ್ನಾಯು ಸೆಳೆತವಿದೆ.',
      ta: 'நோயாளிக்கு கால் தசைப்பிடிப்பு உள்ளது.',
    },
    dictionaryTokens: ['kallu seledanga', 'seledanga', 'aagatyati'],
    contributor: 'Test Volunteer',
    upvotes: 1,
    verified: false,
    createdAt: new Date().toISOString(),
  };

  const augmentedMappings = [newVolunteerTerm, ...SEED_MAPPINGS];
  const updatedCtx = getDictionaryContextForDialect('kn-dharwad', {
    dialects: SEED_DIALECTS,
    mappings: augmentedMappings,
  });
  assert.ok(
    updatedCtx.includes('kallu seledanga'),
    'Newly trained term must immediately appear in dictionary_context'
  );

  const postTrainRes = await translateDialectTranscript({
    transcript: 'Kallu seledanga aagatyati',
    transcriptionSource: 'web-speech',
    dictionaryContextUsed: updatedCtx,
    dialect: dharwad,
    targetLanguage: 'en',
    mappings: augmentedMappings,
  });
  assert.equal(postTrainRes.matchedTerms[0].mappingId, 'test-vol-term-1');
  assert.match(postTrainRes.clinicalTranslation.toLowerCase(), /calf muscle cramp/);

  console.log('All VaniCare acceptance checks PASSED.');
}

runAcceptanceVerification().catch((err) => {
  console.error('Verification failed:', err);
  process.exit(1);
});
