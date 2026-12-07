/**
 * Unit tests for electron/driverManager.ts against the REAL production module.
 * Run: node src/lib/driverSetup.test.mjs
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..', '..');
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'talksync-drv-mgr-'));
const tempDriverDir = mkdtempSync(join(tmpdir(), 'talksync-drv-files-'));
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
      join(rootDir, 'electron', 'driverManager.ts'),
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

  const {
    resolveBundledInfPath,
    parseDriverHelperJson,
    evaluateDriverReadiness,
  } = require(join(outDir, 'driverManager.js'));

  const modernDir = join(tempDriverDir, 'modern');
  const legacyDir = join(tempDriverDir, 'legacy');
  const emptyDir = join(tempDriverDir, 'empty');
  mkdirSync(modernDir, { recursive: true });
  mkdirSync(legacyDir, { recursive: true });
  mkdirSync(emptyDir, { recursive: true });

  const modernInf = join(modernDir, 'TalkSyncAudio.inf');
  const legacyInf = join(legacyDir, 'ComponentizedAudioSample.inf');
  writeFileSync(modernInf, '[Version]\n', 'utf8');
  writeFileSync(legacyInf, '[Version]\n', 'utf8');

  assert(
    'resolveBundledInfPath prefers TalkSyncAudio.inf cleanly',
    resolveBundledInfPath([emptyDir, modernDir, legacyDir]) === modernInf
  );
  assert(
    'resolveBundledInfPath falls back to ComponentizedAudioSample.inf when modern INF is absent',
    resolveBundledInfPath([emptyDir, legacyDir]) === legacyInf
  );
  assert(
    'resolveBundledInfPath returns null when no INF is bundled',
    resolveBundledInfPath([emptyDir, join(tempDriverDir, 'missing')]) === null
  );

  const parsedJson = parseDriverHelperJson(
    'warning noise line\n{"ok":true,"packageValid":true,"catTrusted":true,"isTestCert":false,"started":true,"problemCode":0}\n'
  );
  assert(
    'parseDriverHelperJson extracts trailing JSON line cleanly',
    parsedJson !== null && parsedJson.catTrusted === true && parsedJson.started === true
  );
  assert('parseDriverHelperJson returns null on malformed output', parseDriverHelperJson('not-json') === null);

  const readyProd = evaluateDriverReadiness({
    platform: 'win32',
    helperExists: true,
    infPath: modernInf,
    helperPayload: {
      packageValid: true,
      catTrusted: true,
      isTestCert: false,
      signer: 'Microsoft Windows Hardware Compatibility Publisher',
      installed: false,
      started: false,
      nodeCount: 0,
      problemCode: 0,
    },
  });
  assert(
    'attested production package marks packageReady=true and packageTrusted=true',
    readyProd.supported === true &&
      readyProd.helperAvailable === true &&
      readyProd.packageReady === true &&
      readyProd.packageTrusted === true &&
      readyProd.isTestCert === false
  );

  const blockedTest = evaluateDriverReadiness({
    platform: 'win32',
    helperExists: true,
    infPath: modernInf,
    helperPayload: {
      packageValid: true,
      catTrusted: true,
      isTestCert: true,
      signer: 'WDKTestCert user,13418997',
      installed: true,
      started: false,
      nodeCount: 1,
      problemCode: 52,
    },
  });
  assert(
    'WDKTestCert + Code 52 marks packageTrusted=false and preserves problemCode=52',
    blockedTest.packageReady === true &&
      blockedTest.packageTrusted === false &&
      blockedTest.isTestCert === true &&
      blockedTest.problemCode === 52
  );
} finally {
  rmSync(outDir, { recursive: true, force: true });
  rmSync(tempDriverDir, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log('\nAll driverSetup tests PASSED.');
