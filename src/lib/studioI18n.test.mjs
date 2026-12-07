/**
 * Studio i18n unit tests against the REAL production modules.
 * Run: node src/lib/studioI18n.test.mjs
 */

import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'talksync-studio-i18n-'));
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
      join(__dirname, 'studioI18n.ts'),
      join(__dirname, 'localeAutoDetect.ts'),
      join(__dirname, 'domainPresets.ts'),
      join(__dirname, 'stt.ts'),
      join(__dirname, 'billing.ts'),
      join(__dirname, 'isolationHardGate.ts'),
      join(__dirname, 'audioDeviceBinding.ts'),
      join(__dirname, 'meetingMinutes.ts'),
      '--outDir',
      outDir,
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--skipLibCheck',
      '--esModuleInterop',
    ],
    { stdio: 'pipe' }
  );

  const i18n = require(join(outDir, 'studioI18n.js'));
  const billing = require(join(outDir, 'billing.js'));
  const gate = require(join(outDir, 'isolationHardGate.js'));
  const minutes = require(join(outDir, 'meetingMinutes.js'));

  assert(
    'savedUiLang overrides all signals',
    i18n.resolveInitialUiLang({
      savedUiLang: 'en',
      preferredLocale: 'ko',
      cookieHeader: 'talksync_geo_lang=ko-KR',
      navigatorLanguages: ['ko-KR'],
      timeZone: 'Asia/Seoul',
    }) === 'en'
  );

  assert(
    'non-Korean explicit locale resolves to en',
    i18n.resolveInitialUiLang({
      preferredLocale: 'ja',
      timeZone: 'Asia/Seoul',
    }) === 'en'
  );

  assert(
    'Korean explicit locale resolves to ko',
    i18n.resolveInitialUiLang({
      cookieHeader: 'talksync_locale=ko',
      navigatorLanguages: ['en-US'],
    }) === 'ko'
  );

  assert(
    'geo cookie ko-KR resolves to ko',
    i18n.resolveInitialUiLang({
      cookieHeader: 'talksync_geo_lang=ko-KR',
    }) === 'ko'
  );

  assert(
    'geo cookie ja-JP resolves to en',
    i18n.resolveInitialUiLang({
      cookieHeader: 'talksync_geo_lang=ja-JP',
    }) === 'en'
  );

  assert(
    'Electron navigatorLanguages zh-CN resolves to en',
    i18n.resolveInitialUiLang({
      navigatorLanguages: ['zh-CN', 'en-US'],
    }) === 'en'
  );

  assert(
    'Electron navigatorLanguages ko-KR resolves to ko',
    i18n.resolveInitialUiLang({
      navigatorLanguages: ['ko-KR'],
    }) === 'ko'
  );

  assert(
    'Timezone fallback America/New_York resolves to en and Asia/Seoul resolves to ko',
    i18n.resolveInitialUiLang({ timeZone: 'America/New_York' }) === 'en' &&
      i18n.resolveInitialUiLang({ timeZone: 'Asia/Seoul' }) === 'ko'
  );

  assert(
    'getLanguageDisplayLabel returns localized language names',
    i18n.getLanguageDisplayLabel('ja-JP', 'ko') === '일본어' &&
      i18n.getLanguageDisplayLabel('ja-JP', 'en') === 'Japanese'
  );

  const jaEnLabels = i18n.getLanguageOptionLabels(
    { code: 'ja-JP', label: '일본어', nativeLabel: '日本語', englishName: 'Japanese', flag: '🇯🇵' },
    'en'
  );
  assert(
    'getLanguageOptionLabels shows English + native script in en mode',
    jaEnLabels.primary === 'Japanese' && jaEnLabels.secondary === '日本語'
  );

  assert(
    'getDomainPresetText returns English labels for en mode',
    i18n.getDomainPresetText('manufacturing', 'en').shortLabel === 'Manufacturing & CAD' &&
      i18n.getDomainPresetText('sourcing', 'ko').shortLabel === '위챗 소싱·무역'
  );

  assert(
    'formatRemainingTime supports en locale while preserving ko default',
    billing.formatRemainingTime(7500, 'en') === '2h 5m' &&
      billing.formatRemainingTime(0, 'en') === '0m' &&
      billing.formatRemainingTime(7500) === '2시간 5분'
  );

  const enGate = gate.evaluateIsolationHardGate(
    {
      scanState: 'no-cable',
      bindingMode: 'missing',
      inputs: [],
      outputs: [],
      micDeviceId: 'default',
      virtualMicDeviceId: 'default',
      earphoneDeviceId: 'default',
    },
    'en'
  );
  assert(
    'isolationHardGate emits English messages when uiLang=en',
    enGate.ok === false &&
      enGate.summary.includes('TalkSync Virtual Speaker') &&
      gate.isolationGateDisabledReason(enGate, 'en').includes('more)')
  );

  const enMd = minutes.formatTranscriptMarkdown(
    [{ speaker: 'tx', translatedText: 'Hello', timestamp: 1796520000000 }],
    {
      myLangLabel: 'English',
      peerLangLabel: 'Korean',
      uiLang: 'en',
    }
  );
  assert(
    'formatTranscriptMarkdown formats English header when uiLang=en',
    enMd.includes('# TalkSync Live Translation Minutes') && enMd.includes('### [') && enMd.includes('Me (Sent)')
  );

  const enPrompt = minutes.buildMeetingSummaryPrompt(
    [{ speaker: 'rx', translatedText: 'Sample', timestamp: 1796520000000 }],
    { outputLanguageLabel: 'English', domainLabel: 'General Meeting' }
  );
  assert(
    'buildMeetingSummaryPrompt omits domain note for General Meeting and uses English headings',
    !enPrompt.includes('Terminology context:') && enPrompt.includes('### 📌 Key Summary')
  );

  const voiceNamesKo = i18n.getLiveVoiceOptions('ko').map((v) => v.name);
  assert(
    'getLiveVoiceOptions prioritizes Studio HD voices and retains auto option',
    i18n.DEFAULT_LIVE_RX_VOICE === 'Aoede' &&
      i18n.DEFAULT_LIVE_TX_VOICE === 'Kore' &&
      voiceNamesKo[0] === 'Kore' &&
      voiceNamesKo.includes('Aoede') &&
      voiceNamesKo.includes('Puck') &&
      voiceNamesKo.includes('Sulafat') &&
      voiceNamesKo.includes('Achird') &&
      voiceNamesKo[voiceNamesKo.length - 1] === 'auto'
  );

  if (failed > 0) {
    console.error(`\n${failed} test(s) failed`);
    process.exitCode = 1;
  } else {
    console.log('\nAll studioI18n tests passed.');
  }
} finally {
  if (existsSync(outDir)) {
    try {
      rmSync(outDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}
