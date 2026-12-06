/**
 * Studio automatic language detection & 78-language normalization tests.
 * Run: node src/lib/localeAutoDetect.test.mjs
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'locale-auto-detect-'));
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
      join(__dirname, 'stt.ts'),
      join(__dirname, 'localeAutoDetect.ts'),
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

  const mod = require(join(outDir, 'localeAutoDetect.js'));
  const { normalizeSupportedLanguageCode, resolveStudioLanguagePair } = mod;

  // 1. Saved pair takes highest priority
  const savedRes = resolveStudioLanguagePair({
    savedPairJson: JSON.stringify({ micLang: 'ja-JP', sysLang: 'ko-KR' }),
    cookieHeader: 'talksync_locale=vi; talksync_geo_lang=th',
    timeZone: 'Europe/Berlin',
    navigatorLanguages: ['fr-FR'],
  });
  assert(
    'saved user pair wins over cookies, timezone, and navigator',
    savedRes.micLang === 'ja-JP' && savedRes.sysLang === 'ko-KR' && savedRes.source === 'saved'
  );

  // 2. Explicit talksync_locale cookie beats talksync_geo_lang
  const explicitRes = resolveStudioLanguagePair({
    cookieHeader: 'talksync_locale=zh-TW; talksync_geo_lang=ja-JP',
    timeZone: 'Asia/Tokyo',
  });
  assert(
    'explicit talksync_locale cookie wins over geo cookie',
    explicitRes.micLang === 'zh-TW' &&
      explicitRes.sysLang === 'en-US' &&
      explicitRes.source === 'explicit_locale'
  );

  // 3. Geo cookie resolution and counterpart pairing
  const geoJa = resolveStudioLanguagePair({ cookieHeader: 'talksync_geo_lang=ja-JP' });
  const geoVi = resolveStudioLanguagePair({ cookieHeader: 'talksync_geo_lang=vi-VN' });
  const geoPt = resolveStudioLanguagePair({ cookieHeader: 'talksync_geo_lang=pt-BR' });
  const geoAr = resolveStudioLanguagePair({ cookieHeader: 'talksync_geo_lang=ar' });
  const geoUs = resolveStudioLanguagePair({
    cookieHeader: 'talksync_geo_lang=en-US',
    timeZone: 'America/New_York',
  });
  const geoGb = resolveStudioLanguagePair({
    cookieHeader: 'talksync_geo_lang=en-US',
    timeZone: 'Europe/London',
  });

  assert(
    'geo cookie maps non-English countries to counterpart en-US',
    geoJa.micLang === 'ja-JP' &&
      geoJa.sysLang === 'en-US' &&
      geoJa.source === 'geo_cookie' &&
      geoVi.micLang === 'vi-VN' &&
      geoVi.sysLang === 'en-US' &&
      geoPt.micLang === 'pt-BR' &&
      geoPt.sysLang === 'en-US' &&
      geoAr.micLang === 'ar' &&
      geoAr.sysLang === 'en-US'
  );

  assert(
    'geo en-US pairs with es-ES in Americas and zh-CN outside Americas',
    geoUs.micLang === 'en-US' &&
      geoUs.sysLang === 'es-ES' &&
      geoUs.micLang !== geoUs.sysLang &&
      geoGb.micLang === 'en-US' &&
      geoGb.sysLang === 'zh-CN' &&
      geoGb.micLang !== geoGb.sysLang
  );

  // 4. Timezone fallback for desktop offline startup
  const tzTokyo = resolveStudioLanguagePair({ timeZone: 'Asia/Tokyo' });
  const tzVn = resolveStudioLanguagePair({ timeZone: 'Asia/Ho_Chi_Minh' });
  const tzBerlin = resolveStudioLanguagePair({ timeZone: 'Europe/Berlin' });
  const tzBrazil = resolveStudioLanguagePair({ timeZone: 'America/Sao_Paulo' });
  assert(
    'timezone fallback accurately sets desktop initial pair',
    tzTokyo.micLang === 'ja-JP' &&
      tzTokyo.source === 'timezone' &&
      tzVn.micLang === 'vi-VN' &&
      tzBerlin.micLang === 'de-DE' &&
      tzBrazil.micLang === 'pt-BR'
  );

  // 5. Browser navigator.languages across 78 languages
  assert(
    'normalizes 78-language variants cleanly',
    normalizeSupportedLanguageCode('zh-HK') === 'zh-TW' &&
      normalizeSupportedLanguageCode('zh-Hant-TW') === 'zh-TW' &&
      normalizeSupportedLanguageCode('zh-CN') === 'zh-CN' &&
      normalizeSupportedLanguageCode('pt-PT') === 'pt-PT' &&
      normalizeSupportedLanguageCode('pt-BR') === 'pt-BR' &&
      normalizeSupportedLanguageCode('tr-TR') === 'tr' &&
      normalizeSupportedLanguageCode('tl-PH') === 'fil' &&
      normalizeSupportedLanguageCode('nb-NO') === 'no'
  );

  const navTr = resolveStudioLanguagePair({ navigatorLanguages: ['xx-XX', 'tr-TR'] });
  assert(
    'navigator language skips unknown and picks supported language',
    navTr.micLang === 'tr' && navTr.sysLang === 'en-US' && navTr.source === 'browser_lang'
  );

  // 6. Final default fallback
  const fallback = resolveStudioLanguagePair({});
  assert(
    'empty signals default to ko-KR -> en-US',
    fallback.micLang === 'ko-KR' && fallback.sysLang === 'en-US' && fallback.source === 'default'
  );
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log('\nAll localeAutoDetect tests passed (real module)');
