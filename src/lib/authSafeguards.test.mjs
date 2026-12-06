/**
 * Auth safeguards unit tests against the REAL module (`src/lib/authSafeguards.ts`).
 * Run: node src/lib/authSafeguards.test.mjs
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'talksync-auth-guard-'));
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
      join(__dirname, 'authSafeguards.ts'),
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

  const {
    extractUserAuthProfile,
    buildBillingExpectationQuery,
    evaluateBillingAccountMismatch,
    formatOAuthCallbackError,
  } = require(join(outDir, 'authSafeguards.js'));

  const googleUser = extractUserAuthProfile({
    id: '74f65510-68e6-46fb-8907-3a42c5cff893',
    email: 'cakemans81@gmail.com',
    app_metadata: { provider: 'google', providers: ['google', 'kakao'] },
    identities: [{ provider: 'google' }, { provider: 'kakao' }],
  });
  assert(
    'extractUserAuthProfile extracts Google primary and linked Korean provider labels',
    googleUser?.primaryProvider === 'google' &&
      googleUser.providerLabel === 'Google' &&
      googleUser.linkedProviders.includes('Google') &&
      googleUser.linkedProviders.includes('카카오')
  );

  const kakaoUser = extractUserAuthProfile({
    id: 'a1b2c3d4-1111-2222-3333-444455556666',
    email: '',
    app_metadata: { provider: 'kakao', providers: ['kakao'] },
  });
  assert(
    'extractUserAuthProfile handles Kakao user without email gracefully',
    kakaoUser?.primaryProvider === 'kakao' && kakaoUser.providerLabel === '카카오' && kakaoUser.email === ''
  );

  const qs = buildBillingExpectationQuery({
    isElectron: true,
    userId: '74f65510-68e6-46fb-8907-3a42c5cff893',
    email: 'cakemans81@gmail.com',
    provider: 'google',
  });
  assert(
    'buildBillingExpectationQuery encodes desktop origin and expected user prefix',
    qs.includes('from=desktop') &&
      qs.includes('expect_uid=74f65510') &&
      qs.includes('expect_provider=google')
  );

  const sameAcc = evaluateBillingAccountMismatch(
    { uidPrefix: '74f65510', email: 'cakemans81@gmail.com', provider: 'google' },
    { userId: '74f65510-68e6-46fb-8907-3a42c5cff893', email: 'cakemans81@gmail.com', provider: 'google' }
  );
  assert('evaluateBillingAccountMismatch allows matching user account', sameAcc.mismatch === false);

  const diffAcc = evaluateBillingAccountMismatch(
    { uidPrefix: 'a1b2c3d4', email: '', provider: 'kakao' },
    { userId: '74f65510-68e6-46fb-8907-3a42c5cff893', email: 'cakemans81@gmail.com', provider: 'google' }
  );
  assert(
    'evaluateBillingAccountMismatch flags Kakao Studio vs Google Web mismatch clearly',
    diffAcc.mismatch === true &&
      diffAcc.expectedSummary.includes('카카오') &&
      diffAcc.actualSummary.includes('cakemans81@gmail.com')
  );

  const conflictMsg = formatOAuthCallbackError(
    'server_error',
    'Multiple accounts with the same email address in the same linking domain detected'
  );
  assert(
    'formatOAuthCallbackError maps duplicate-email OAuth collision to helpful Korean guidance',
    Boolean(conflictMsg) && conflictMsg.includes('Google 또는 카카오')
  );

  const deniedMsg = formatOAuthCallbackError('access_denied', 'User denied access');
  assert('formatOAuthCallbackError handles user cancellation cleanly', Boolean(deniedMsg) && deniedMsg.includes('취소'));

  assert('formatOAuthCallbackError returns null when empty', formatOAuthCallbackError(null, null) === null);
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log('\nAll authSafeguards tests passed.');
