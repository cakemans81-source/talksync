/**
 * Admin key validation & masking unit tests against REAL production module (`src/lib/adminValidation.ts`).
 * Run: node src/lib/adminValidation.test.mjs
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'admin-val-test-'));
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
      join(__dirname, 'adminValidation.ts'),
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

  const mod = require(join(outDir, 'adminValidation.js'));
  const {
    maskSecretValue,
    validateGeminiApiKeyFormat,
    validateTossClientKeyFormat,
    validateTossSecretKeyFormat,
  } = mod;

  // 1. Masking never leaks full secret
  const fakeGemini = 'AIzaSyDummyKeyExample1234567890ABCD';
  const masked = maskSecretValue(fakeGemini);
  assert('maskSecretValue hides middle characters', masked === 'AIzaSy••••ABCD' && !masked.includes('DummyKeyExample'));
  assert('maskSecretValue handles short string safely', maskSecretValue('secret12') === 'se••••');
  assert('maskSecretValue handles empty string', maskSecretValue('') === '');

  // 2. Gemini API key validation
  assert('valid AIza key accepted', validateGeminiApiKeyFormat(fakeGemini).ok === true);
  assert('non-AIza key rejected', validateGeminiApiKeyFormat('sk-proj-123456789012345678901234567890').ok === false);
  assert('key with whitespace rejected', validateGeminiApiKeyFormat(`${fakeGemini} middle`).ok === false);
  assert('too short AIza key rejected', validateGeminiApiKeyFormat('AIza12345').ok === false);

  // 3. Toss client key validation
  assert('empty toss client key allowed for reset', validateTossClientKeyFormat('').ok === true);
  assert('test_ck_ accepted', validateTossClientKeyFormat('test_ck_D5GePWvyJnrK0W0k6q8gLzN97Eoq').ok === true);
  assert('live_ck_ accepted', validateTossClientKeyFormat('live_ck_abcdef123456').ok === true);
  const gckRes = validateTossClientKeyFormat('test_gck_docs_Ovk5rk1EwkEbP0W43n07xlzm');
  assert('test_gck_ widget key rejected with guidance', gckRes.ok === false && gckRes.reason.includes('test_ck_'));
  assert('secret key rejected in client key field', validateTossClientKeyFormat('test_sk_123456').ok === false);

  // 4. Toss secret key validation
  assert('test_sk_ accepted', validateTossSecretKeyFormat('test_sk_zXLkKEypNArWmo50nX3lmeaxYG5R').ok === true);
  assert('live_sk_ accepted', validateTossSecretKeyFormat('live_sk_abcdef123456').ok === true);
  assert('test_gsk_ rejected with guidance', validateTossSecretKeyFormat('test_gsk_123456').ok === false);
  assert('client key rejected in secret key field', validateTossSecretKeyFormat('test_ck_123456').ok === false);

  if (failed > 0) {
    console.error(`\n${failed} test(s) FAILED.`);
    process.exit(1);
  }
  console.log('\nAll adminValidation tests PASSED.');
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
