/**
 * Gemini Live protocol unit tests against the REAL production module.
 * Run: node src/lib/geminiLiveProtocol.test.mjs
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'gemini-live-proto-'));
let failed = 0;

function assert(name, cond) {
  if (!cond) {
    console.error('FAIL:', name);
    failed += 1;
  } else {
    console.log('PASS:', name);
  }
}

try {
  execFileSync(
    process.execPath,
    [
      require.resolve('typescript/bin/tsc'),
      join(__dirname, 'geminiModels.ts'),
      join(__dirname, 'stt.ts'),
      join(__dirname, 'geminiLiveProtocol.ts'),
      join(__dirname, 'domainPresets.ts'),
      join(__dirname, 'customGlossary.ts'),
      join(__dirname, '..', 'components', 'studio', 'liveInstructions.ts'),
      '--outDir',
      outDir,
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--lib',
      'es2020,dom',
      '--skipLibCheck',
      '--esModuleInterop',
    ],
    { stdio: 'pipe' }
  );

  // tsc emits nested src/ subdirs when compiling files from multiple directories
  const modelsMod = require(join(outDir, 'lib', 'geminiModels.js'));
  const sttMod = require(join(outDir, 'lib', 'stt.js'));
  const proto = require(join(outDir, 'lib', 'geminiLiveProtocol.js'));
  const instMod = require(join(outDir, 'components', 'studio', 'liveInstructions.js'));
  const { toGeminiLiveTranslateLanguageCode, GEMINI_SUMMARY_MODEL_ID } = modelsMod;
  const {
    WS_ENDPOINT_API_KEY,
    WS_ENDPOINT_CONSTRAINED,
    buildLiveWebSocketUrl,
    buildLiveSetupMessage,
    parseGoAwayDelayMs,
    createLiveMessageProcessor,
    createHandoverAudioBuffer,
  } = proto;

  // 1. WebSocket URL builder (API key vs Ephemeral token)
  const tokenUrl = buildLiveWebSocketUrl({ apiKey: 'AIza-ignored', ephemeralToken: 'auth_tokens/abc+123=' });
  assert(
    'ephemeralToken uses BidiGenerateContentConstrained with encoded access_token',
    tokenUrl === `${WS_ENDPOINT_CONSTRAINED}?access_token=${encodeURIComponent('auth_tokens/abc+123=')}`
  );

  const keyUrl = buildLiveWebSocketUrl({ apiKey: 'AIza+key/123' });
  assert(
    'apiKey uses BidiGenerateContent with encoded key',
    keyUrl === `${WS_ENDPOINT_API_KEY}?key=${encodeURIComponent('AIza+key/123')}`
  );

  let threwMissing = false;
  try {
    buildLiveWebSocketUrl({ apiKey: '  ', ephemeralToken: '' });
  } catch {
    threwMissing = true;
  }
  assert('missing both apiKey and ephemeralToken throws', threwMissing);

  // 2. Setup message structure
  const freshSetup = buildLiveSetupMessage({
    translationTargetLanguageCode: 'ko',
    systemInstruction: 'Keep product names untranslated.',
  });
  assert(
    'freshSetup defaults model to Gemini 3.5 Live Translate Preview',
    freshSetup.setup.model === 'models/gemini-3.5-live-translate-preview'
  );
  const normalizedLegacyModelSetup = buildLiveSetupMessage({
    model: 'models/gemini-4-live-translate',
    translationTargetLanguageCode: 'ko',
  });
  const normalizedBareLegacyModelSetup = buildLiveSetupMessage({
    model: 'gemini-4-live-translate',
    translationTargetLanguageCode: 'ko',
  });
  assert(
    'legacy invalid gemini-4-live-translate normalizes to models/gemini-3.5-live-translate-preview',
    normalizedLegacyModelSetup.setup.model === 'models/gemini-3.5-live-translate-preview' &&
      normalizedBareLegacyModelSetup.setup.model === 'models/gemini-3.5-live-translate-preview'
  );
  assert('freshSetup enables inputAudioTranscription', JSON.stringify(freshSetup.setup.inputAudioTranscription) === '{}');
  assert('freshSetup enables outputAudioTranscription', JSON.stringify(freshSetup.setup.outputAudioTranscription) === '{}');
  assert(
    'freshSetup sets slidingWindow compression without zero triggerTokens',
    JSON.stringify(freshSetup.setup.contextWindowCompression) === JSON.stringify({ slidingWindow: {} })
  );
  assert('freshSetup sets empty sessionResumption object', JSON.stringify(freshSetup.setup.sessionResumption) === '{}');
  assert(
    'freshSetup sets translationConfig with echoTargetLanguage false',
    freshSetup.setup.generationConfig.translationConfig.targetLanguageCode === 'ko' &&
      freshSetup.setup.generationConfig.translationConfig.echoTargetLanguage === false
  );

  // Old clients saved named voices in local and per-user preferences.
  const legacyVoices = [
    undefined, 'auto', 'Kore', 'Aoede', 'Sulafat', 'Despina', 'Leda', 'Zephyr',
    'Puck', 'Achird', 'Charon', 'Orus', 'Schedar', 'Fenrir',
  ];
  for (const voiceName of legacyVoices) {
    const setup = buildLiveSetupMessage({
      translationTargetLanguageCode: 'ko',
      systemInstruction: 'Keep product names untranslated.',
      voiceName,
    });
    assert(
      `speaker matching ignores legacy voice ${voiceName} and never sets speechConfig`,
      !('speechConfig' in setup.setup.generationConfig) &&
        JSON.stringify(setup) === JSON.stringify(freshSetup)
    );
  }

  const resumedSetup = buildLiveSetupMessage({
    translationTargetLanguageCode: 'en',
    echoTargetLanguage: true,
    resumptionHandle: 'handle-xyz',
  });
  assert(
    'resumedSetup sets sessionResumption handle, echoTargetLanguage, and omits speechConfig when omitted',
    resumedSetup.setup.sessionResumption.handle === 'handle-xyz' &&
      resumedSetup.setup.generationConfig.translationConfig.echoTargetLanguage === true &&
      resumedSetup.setup.generationConfig.speechConfig === undefined
  );

  // 3. sessionResumptionUpdate retains last valid handle across non-resumable updates
  const proc = createLiveMessageProcessor('s1');
  const r1 = proc.processMessage({
    sessionResumptionUpdate: { resumable: true, newHandle: 'handle-valid-1' },
  });
  assert('resumable update stores newHandle', r1.resumptionHandle === 'handle-valid-1' && proc.getResumptionHandle() === 'handle-valid-1');

  const r2 = proc.processMessage({
    sessionResumptionUpdate: { resumable: false, newHandle: '' },
  });
  assert('non-resumable update keeps previous valid handle', r2.resumptionHandle === undefined && proc.getResumptionHandle() === 'handle-valid-1');

  // 4. GoAway delay parsing
  assert('parseGoAwayDelayMs("30s") caps at 4000ms', parseGoAwayDelayMs('30s') === 4000);
  assert('parseGoAwayDelayMs("4.5s") subtracts 2500ms buffer', parseGoAwayDelayMs('4.5s') === 2000);
  assert('parseGoAwayDelayMs("1.5s") clamps to 200ms', parseGoAwayDelayMs('1.5s') === 200);
  assert('parseGoAwayDelayMs(undefined) returns 200ms', parseGoAwayDelayMs(undefined) === 200);

  // 5. Streaming transcriptions + multi-part audio + turnComplete + interruption
  const d1 = proc.processMessage({
    serverContent: {
      inputTranscription: { text: 'Hello ' },
      modelTurn: {
        parts: [
          { inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'PCM1' } },
          { text: 'Fallback should not duplicate' },
          { inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'PCM2' } },
        ],
      },
    },
  });
  assert('collects all audio parts in single event', d1.audioChunks.length === 2 && d1.audioChunks[0] === 'PCM1' && d1.audioChunks[1] === 'PCM2');
  assert('emits interim transcript before turnComplete', d1.transcriptEvent?.turnId === 's1-0' && d1.transcriptEvent?.isFinal === false && d1.transcriptEvent?.sourceText === 'Hello');

  const d2 = proc.processMessage({
    serverContent: {
      inputTranscription: { text: 'world' },
      outputTranscription: { text: '안녕 세계' },
    },
  });
  assert(
    'prefers outputTranscription over fallback part.text without duplication',
    d2.transcriptEvent?.sourceText === 'Hello world' &&
      d2.transcriptEvent?.translatedText === '안녕 세계' &&
      d2.transcriptEvent?.isFinal === false
  );

  const d3 = proc.processMessage({
    serverContent: {
      turnComplete: true,
    },
  });
  assert(
    'turnComplete finalizes turn and emits isFinal=true',
    d3.turnComplete === true &&
      d3.transcriptEvent?.turnId === 's1-0' &&
      d3.transcriptEvent?.sourceText === 'Hello world' &&
      d3.transcriptEvent?.translatedText === '안녕 세계' &&
      d3.transcriptEvent?.isFinal === true
  );

  // Partial turn followed by interrupted should discard state and advance turnId
  proc.processMessage({
    serverContent: {
      inputTranscription: { text: 'Partial' },
      outputTranscription: { text: '부분' },
    },
  });
  const dInt = proc.processMessage({
    serverContent: {
      interrupted: true,
    },
  });
  assert('interrupted flags reset and emits no transcript', dInt.interrupted === true && !dInt.transcriptEvent);

  const dNext = proc.processMessage({
    serverContent: {
      inputTranscription: { text: 'Clean' },
      outputTranscription: { text: '깔끔' },
      turnComplete: true,
    },
  });
  assert(
    'next turn after interruption starts clean with incremented turnId',
    dNext.transcriptEvent?.turnId === 's1-2' &&
      dNext.transcriptEvent?.sourceText === 'Clean' &&
      dNext.transcriptEvent?.translatedText === '깔끔' &&
      dNext.transcriptEvent?.isFinal === true
  );

  // Domain presets (PartStream manufacturing & WeChat sourcing) + custom glossary + BCP-47 Chinese codes
  assert(
    'toGeminiLiveTranslateLanguageCode maps zh-CN/zh-TW to zh-Hans/zh-Hant and summary uses gemini-3.8-flash',
    toGeminiLiveTranslateLanguageCode('zh-CN') === 'zh-Hans' &&
      toGeminiLiveTranslateLanguageCode('zh-TW') === 'zh-Hant' &&
      toGeminiLiveTranslateLanguageCode('th-TH') === 'th' &&
      GEMINI_SUMMARY_MODEL_ID === 'gemini-3.8-flash'
  );
  const mfgInst = instMod.buildLiveTranslateInstruction('Korean', 'manufacturing', [
    { id: '1', source: 'PartStream' },
    { id: '2', source: '초도품', target: 'FAI Sample' },
  ]);
  assert(
    'manufacturing preset includes CNC/tolerance/MOQ domain terms and custom glossary',
    mfgInst.includes('CNC machining') &&
      mfgInst.includes('tolerances') &&
      mfgInst.includes('MOQ') &&
      mfgInst.includes('PartStream') &&
      mfgInst.includes('"초도품" -> "FAI Sample"')
  );
  const generalInst = instMod.buildLiveTranslateInstruction('Korean', 'general');
  assert(
    'general preset returns empty instruction for pure AI Studio low-latency fidelity',
    generalInst === ''
  );

  // Language codes and dynamic output PCM sample rate extraction
  const langSampleDispatch = proc.processMessage({
    serverContent: {
      modelTurn: {
        parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAAA' } }],
      },
      inputTranscription: { text: 'Test', languageCode: 'en' },
      outputTranscription: { text: '테스트', languageCode: 'ko' },
      turnComplete: true,
    },
  });
  assert(
    'extracts audioSampleRate, sourceLangCode, and targetLangCode from serverContent',
    langSampleDispatch.audioSampleRate === 24000 &&
      langSampleDispatch.transcriptEvent?.sourceLangCode === 'en' &&
      langSampleDispatch.transcriptEvent?.targetLangCode === 'ko'
  );

  // Official 78 Gemini 4 Live Translate language codes
  const OFFICIAL_GEMINI_78_CODES = [
    'af', 'ak', 'sq', 'am', 'ar', 'hy', 'az', 'eu', 'be', 'bn', 'bg', 'my', 'ca',
    'zh-Hans', 'zh-Hant', 'hr', 'cs', 'da', 'nl', 'en', 'et', 'fil', 'fi', 'fr',
    'gl', 'ka', 'de', 'el', 'gu', 'ha', 'he', 'hi', 'hu', 'is', 'id', 'it', 'ja',
    'jv', 'kn', 'kk', 'km', 'rw', 'ko', 'lo', 'lv', 'lt', 'mk', 'ms', 'ml', 'mr',
    'mn', 'ne', 'no', 'fa', 'pl', 'pt-BR', 'pt-PT', 'pa', 'ro', 'ru', 'sr', 'sd',
    'si', 'sk', 'sl', 'es', 'su', 'sw', 'sv', 'ta', 'te', 'th', 'tr', 'uk', 'ur',
    'uz', 'vi', 'zu',
  ];
  const supportedList = sttMod.SUPPORTED_LANGUAGES;
  const mappedCodes = new Set(supportedList.map((item) => toGeminiLiveTranslateLanguageCode(item.code)));
  assert(
    'SUPPORTED_LANGUAGES contains all 78 official Gemini Live Translate languages without duplicates',
    supportedList.length === 78 &&
      mappedCodes.size === 78 &&
      OFFICIAL_GEMINI_78_CODES.every((code) => mappedCodes.has(code))
  );
  assert(
    'pt-BR, pt-PT, fil, nb map accurately in toGeminiLiveTranslateLanguageCode',
    toGeminiLiveTranslateLanguageCode('pt-BR') === 'pt-BR' &&
      toGeminiLiveTranslateLanguageCode('pt-PT') === 'pt-PT' &&
      toGeminiLiveTranslateLanguageCode('fil') === 'fil' &&
      toGeminiLiveTranslateLanguageCode('nb') === 'no'
  );

  // Handover audio buffer
  const hbuf = createHandoverAudioBuffer(3);
  hbuf.push({ base64: 'IGNORED', rate: 16000 });
  assert('handover buffer ignores push when inactive', hbuf.size() === 0 && !hbuf.isBuffering());

  hbuf.startBuffering();
  assert('handover buffer activates buffering', hbuf.isBuffering());
  hbuf.push({ base64: 'C1', rate: 16000 });
  hbuf.push({ base64: 'C2', rate: 16000 });
  hbuf.push({ base64: 'C3', rate: 24000 });
  hbuf.push({ base64: 'C4', rate: 16000 });
  assert('handover buffer enforces ring cap by dropping oldest chunk', hbuf.size() === 3);

  const drained = hbuf.drain();
  assert(
    'drain returns bounded chunks in FIFO order and resets buffering',
    drained.length === 3 &&
      drained[0].base64 === 'C2' &&
      drained[1].base64 === 'C3' &&
      drained[1].rate === 24000 &&
      drained[2].base64 === 'C4' &&
      !hbuf.isBuffering() &&
      hbuf.size() === 0
  );

  hbuf.startBuffering();
  hbuf.push({ base64: 'C5', rate: 16000 });
  hbuf.stopAndClear();
  assert('stopAndClear empties buffer and disables buffering', hbuf.size() === 0 && !hbuf.isBuffering());
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log('\nAll Gemini Live protocol tests passed (real module)');
