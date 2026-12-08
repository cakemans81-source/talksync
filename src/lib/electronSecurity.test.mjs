/**
 * Electron Security Policy & Key Cache tests against the REAL production modules.
 * Run: node src/lib/electronSecurity.test.mjs
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..', '..');
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'talksync-sec-'));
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
      join(rootDir, 'electron', 'securityPolicy.ts'),
      join(__dirname, 'crypto.ts'),
      join(__dirname, 'handoffBinding.ts'),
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

  const policy = require(join(outDir, 'electron', 'securityPolicy.js'));
  const cryptoMod = require(join(outDir, 'src', 'lib', 'crypto.js'));
  const {
    isTrustedAppUrl,
    isAllowedExternalUrl,
    isValidTalkSyncDeepLink,
    extractDeepLinkFromArgv,
    sanitizeWavFilename,
    buildAppContentSecurityPolicy,
  } = policy;

  // 1. isTrustedAppUrl
  assert('accepts app://localhost/studio/index.html', isTrustedAppUrl('app://localhost/studio/index.html', false) === true);
  assert('rejects app://evil.com/studio', isTrustedAppUrl('app://evil.com/studio', false) === false);
  assert('rejects https external origin', isTrustedAppUrl('https://evil.example/steal', true) === false);
  assert('rejects file:/// URLs', isTrustedAppUrl('file:///C:/Windows/win.ini', false) === false);
  assert('rejects dev localhost in prod mode', isTrustedAppUrl('http://localhost:3000/studio', false) === false);
  assert('accepts dev localhost in dev mode', isTrustedAppUrl('http://localhost:3000/studio', true) === true);

  // 2. isAllowedExternalUrl
  assert('accepts https billing URL', isAllowedExternalUrl('https://talksync-nu.vercel.app/billing?from=desktop', false) === true);
  assert('rejects javascript: URL', isAllowedExternalUrl('javascript:alert(1)', true) === false);
  assert('rejects file: URL', isAllowedExternalUrl('file:///etc/passwd', true) === false);
  assert('rejects plain http non-local URL', isAllowedExternalUrl('http://eston.co.kr', false) === false);
  assert('rejects URL containing credentials', isAllowedExternalUrl('https://user:pass@example.com', false) === false);
  assert('rejects overly long URL', isAllowedExternalUrl('https://example.com/' + 'a'.repeat(2100), false) === false);

  // 3. Deep link guards
  assert('accepts talksync://auth/callback', isValidTalkSyncDeepLink('talksync://auth/callback?code=abc') === true);
  assert('accepts talksync://auth/handoff', isValidTalkSyncDeepLink('talksync://auth/handoff?ticket=abc123') === true);
  assert('accepts talksync://billing/complete', isValidTalkSyncDeepLink('talksync://billing/complete') === true);
  assert('rejects talksync://exec/cmd', isValidTalkSyncDeepLink('talksync://exec/cmd') === false);
  assert('rejects https deep link check', isValidTalkSyncDeepLink('https://talksync-nu.vercel.app/auth/callback') === false);
  assert(
    'extractDeepLinkFromArgv returns first valid deep link',
    extractDeepLinkFromArgv(['TalkSync.exe', '--some-flag', 'talksync://auth/callback?code=ok']) ===
      'talksync://auth/callback?code=ok'
  );
  assert(
    'extractDeepLinkFromArgv ignores invalid deep links',
    extractDeepLinkFromArgv(['TalkSync.exe', 'talksync://shell/run']) === null
  );

  // 4. sanitizeWavFilename
  assert(
    'sanitizeWavFilename neutralizes path traversal and enforces .wav',
    sanitizeWavFilename('..\\..\\Windows\\System32\\cmd.exe') === 'cmd.exe.wav'
  );
  assert('sanitizeWavFilename blocks reserved Windows CON device name', sanitizeWavFilename('CON.wav') === 'TalkSync_audio.wav');
  assert('sanitizeWavFilename blocks reserved Windows NUL device name', sanitizeWavFilename('NUL') === 'TalkSync_audio.wav');
  assert('sanitizeWavFilename preserves normal Korean wav filename', sanitizeWavFilename('TalkSync_통역_20261206.wav') === 'TalkSync_통역_20261206.wav');

  // 5. CSP
  const prodCsp = buildAppContentSecurityPolicy(false);
  assert(
    'production CSP omits unsafe-eval while preserving wasm-unsafe-eval, core origins, and omitting elevenlabs',
    !prodCsp.includes("'unsafe-eval'") &&
      !prodCsp.includes('elevenlabs.io') &&
      prodCsp.includes("'wasm-unsafe-eval'") &&
      prodCsp.includes('wss://generativelanguage.googleapis.com') &&
      prodCsp.includes("object-src 'none'")
  );

  assert('rejects unknown auth routes', !isValidTalkSyncDeepLink('talksync://auth/unknown'));
  assert('rejects fragment callbacks', !isValidTalkSyncDeepLink('talksync://auth/callback#payload'));
  assert('rejects URL credentials', !isValidTalkSyncDeepLink('talksync://user@auth/callback?code=ok'));
  assert('rejects session credentials in callback query', !isValidTalkSyncDeepLink('talksync://auth/callback?access_token=fixture'));

  const binding = require(join(outDir, 'src', 'lib', 'handoffBinding.js'));
  const values = new Map();
  const storage = {
    setItem: (name, value) => values.set(name, value),
    getItem: (name) => values.get(name) ?? null,
    removeItem: (name) => values.delete(name),
  };
  const launch = binding.rememberBrowserLaunch(storage, 'account-a');
  assert('browser rejects a different launch or account', !binding.takeBrowserLaunch(storage, binding.randomProof(), 'account-a')
    && !binding.takeBrowserLaunch(storage, launch, 'account-b'));
  assert('browser launch can authorize only once', binding.takeBrowserLaunch(storage, launch, 'account-a')
    && !binding.takeBrowserLaunch(storage, launch, 'account-a'));
  const challenge = await binding.beginDeviceLaunch(launch);
  assert('unsolicited ticket has no device verifier', binding.takeDeviceVerifier(binding.randomProof()) === null);
  const verifier = binding.takeDeviceVerifier(launch);
  assert('device verifier matches only its one-time challenge', challenge === await binding.challengeFor(verifier)
    && binding.takeDeviceVerifier(launch) === null);
  const expired = binding.rememberBrowserLaunch(storage, 'account-a');
  await binding.beginDeviceLaunch(expired);
  const originalNow = Date.now;
  try {
    Date.now = () => originalNow() + 91_000;
    assert('expired browser and device requests cannot be consumed', !binding.takeBrowserLaunch(storage, expired, 'account-a')
      && binding.takeDeviceVerifier(expired) === null);
  } finally { Date.now = originalNow; }

  cryptoMod.cacheApiKeyInSession('account-a', 'fixture');
  assert('credential cache is scoped to the active account', cryptoMod.getCachedApiKey('account-a') === 'fixture'
    && cryptoMod.getCachedApiKey('account-b') === null);
  cryptoMod.clearCachedApiKey();
  assert('empty credential cache is safe', cryptoMod.getCachedApiKey('account-a') === null && cryptoMod.getCachedApiKey() === null);
  const sealed = structuredClone(await cryptoMod.sealDeviceKey('account-a', 'fixture'));
  assert('device wrapping key is not exportable', !sealed.wrappingKey.extractable);
  assert('stored key survives structured clone for its owner', await cryptoMod.openDeviceKey('account-a', sealed) === 'fixture');
  assert('stored key cannot be read under a different account', await cryptoMod.openDeviceKey('account-b', sealed) === null);
  const rebound = { ...sealed, owner: 'account-b' };
  assert('owner is authenticated with the ciphertext',
    await cryptoMod.openDeviceKey('account-b', rebound).then(() => false, () => true));
  const cryptoSrc = readFileSync(join(__dirname, 'crypto.ts'), 'utf8');
  assert('BYOK never persists plaintext or derives a key from user ID',
    !cryptoSrc.includes('sessionStorage.setItem') && !cryptoSrc.includes('PBKDF2'));

} finally {
  rmSync(outDir, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log('\nAll electronSecurity tests passed.');
