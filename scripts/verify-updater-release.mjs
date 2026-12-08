import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

assert.equal(process.platform, 'win32', 'The updater release check requires Windows');

const root = resolve(import.meta.dirname, '..');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
assert.match(version, /^\d+\.\d+\.\d+$/, 'The package version must be a release version');

// The release build runs without arguments. For a separate compatibility check,
// run --regression <release output directory> <installed signed app>.
// From PowerShell 7, set TALKSYNC_TEST_PS7_MODULES to its Modules directory.
const [mode, fixtureDist, fixtureApp, ...extraArgs] = process.argv.slice(2);
const regression = mode === '--regression';
assert.ok(mode === undefined || (regression && fixtureDist && fixtureApp && extraArgs.length === 0),
  'Usage: node scripts/verify-updater-release.mjs [--regression <release output directory> <installed signed app>]');

const dist = regression ? resolve(fixtureDist) : join(root, 'dist-electron');
const installer = join(dist, `TalkSync-Setup-v${version}.exe`);
const app = regression ? resolve(fixtureApp) : join(dist, 'win-unpacked', 'TalkSync.exe');
const require = createRequire(import.meta.url);
const out = regression ? mkdtempSync(join(tmpdir(), 'talksync-updater-release-')) : join(root, 'electron-dist');
const inheritedModulePath = process.env.PSModulePath;
try {
  if (regression) {
    execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'),
      join(root, 'electron/installerAuthenticode.ts'), '--outDir', out, '--module', 'commonjs',
      '--target', 'es2020', '--esModuleInterop', '--skipLibCheck', '--strict'], { cwd: root, stdio: 'inherit' });
  }
  const { verifyInstallerAuthenticode } = require(join(out, 'installerAuthenticode.js'));

  if (regression && process.env.TALKSYNC_TEST_PS7_MODULES) {
    process.env.PSModulePath = process.env.TALKSYNC_TEST_PS7_MODULES;
  }
  const result = await verifyInstallerAuthenticode(installer, version, app, false);
  assert.ok(result.ok, result.reason);
  console.log(`PASS: production updater accepts the signed v${version} installer against the signed app`);

  if (regression) {
    const wrongVersion = version === '0.0.0' ? '0.0.1' : '0.0.0';
    const wrongVersionResult = await verifyInstallerAuthenticode(installer, wrongVersion, app, false);
    assert.equal(wrongVersionResult.code, 'version', wrongVersionResult.reason);

    const unsigned = join(out, 'unsigned.ps1');
    writeFileSync(unsigned, '# Unsigned Authenticode test fixture\n');
    const unsignedResult = await verifyInstallerAuthenticode(unsigned, version, app, false);
    assert.equal(unsignedResult.code, 'signature', unsignedResult.reason);

    // A signed Microsoft executable supplies a valid signature with a different signer.
    const otherSigner = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const wrongSignerResult = await verifyInstallerAuthenticode(installer, version, otherSigner, false);
    assert.equal(wrongSignerResult.code, 'signer', wrongSignerResult.reason);
    console.log('PASS: wrong release version, unsigned target, and different signer are rejected');
  }
} finally {
  if (regression) {
    if (inheritedModulePath === undefined) delete process.env.PSModulePath;
    else process.env.PSModulePath = inheritedModulePath;
    rmSync(out, { recursive: true, force: true });
  }
}
