/**
 * Electron desktop update version check tests against the REAL production module.
 * Run: node src/lib/versionCheck.test.mjs
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..', '..');
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'talksync-ver-'));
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
      join(rootDir, 'electron', 'versionCheck.ts'),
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

  const mod = require(join(outDir, 'versionCheck.js'));
  const {
    DEFAULT_WINDOWS_INSTALLER_URL,
    buildVersionedInstallerUrl,
    parseSemverTriplet,
    isNewerSemver,
    evaluateGitHubReleasePayload,
    isAllowedInstallerDownloadUrl,
    buildSilentInnoUpdateArgs,
  } = mod;

  assert('parseSemverTriplet parses v0.2.2 cleanly', JSON.stringify(parseSemverTriplet('v0.2.2')) === '[0,2,2]');
  assert('parseSemverTriplet rejects invalid tag', parseSemverTriplet('invalid-tag') === null);

  assert('0.2.2 vs v0.1.0 is not newer', isNewerSemver('0.2.2', 'v0.1.0') === false);
  assert('0.2.2 vs v0.2.2 is not newer', isNewerSemver('0.2.2', 'v0.2.2') === false);
  assert('0.2.2 vs v0.2.3 is newer', isNewerSemver('0.2.2', 'v0.2.3') === true);
  assert('0.2.2 vs v1.0.0 is newer', isNewerSemver('0.2.2', 'v1.0.0') === true);

  const draftRes = evaluateGitHubReleasePayload('0.2.2', {
    tag_name: 'v0.9.9',
    draft: true,
    prerelease: false,
  });
  assert('draft release never triggers update prompt', draftRes.hasUpdate === false);

  const preRes = evaluateGitHubReleasePayload('0.2.2', {
    tag_name: 'v0.9.9',
    draft: false,
    prerelease: true,
  });
  assert('prerelease never triggers update prompt', preRes.hasUpdate === false);

  assert(
    'buildVersionedInstallerUrl formats semver installer URL',
    buildVersionedInstallerUrl('v0.2.4') ===
      'https://github.com/cakemans81-source/talksync/releases/download/v0.2.4/TalkSync-Setup-v0.2.4.exe'
  );

  const validRes = evaluateGitHubReleasePayload('0.2.2', {
    tag_name: 'v0.2.3',
    draft: false,
    prerelease: false,
    assets: [
      {
        browser_download_url:
          'https://github.com/cakemans81-source/talksync/releases/download/v0.2.3/TalkSync-Setup.exe',
      },
      {
        browser_download_url:
          'https://github.com/cakemans81-source/talksync/releases/download/v0.2.3/TalkSync-Setup-v0.2.3.exe',
      },
    ],
  });
  assert(
    'valid newer release prefers versioned exe asset URL',
    validRes.hasUpdate === true &&
      validRes.latestVersion === '0.2.3' &&
      validRes.downloadUrl ===
        'https://github.com/cakemans81-source/talksync/releases/download/v0.2.3/TalkSync-Setup-v0.2.3.exe'
  );

  const spoofedRes = evaluateGitHubReleasePayload('0.2.2', {
    tag_name: 'v0.2.3',
    draft: false,
    prerelease: false,
    assets: [
      { browser_download_url: 'https://evil.example.com/TalkSync-Setup-v0.2.3.exe' },
    ],
  });
  assert(
    'untrusted asset URL falls back to versioned GitHub release URL',
    spoofedRes.hasUpdate === true && spoofedRes.downloadUrl === buildVersionedInstallerUrl('0.2.3')
  );

  // isAllowedInstallerDownloadUrl
  assert(
    'accepts GitHub release asset versioned exe URL',
    isAllowedInstallerDownloadUrl(
      'https://github.com/cakemans81-source/talksync/releases/download/v0.2.3/TalkSync-Setup-v0.2.3.exe'
    ) === true
  );
  assert(
    'accepts GitHub default versioned exe URL',
    isAllowedInstallerDownloadUrl(DEFAULT_WINDOWS_INSTALLER_URL) === true
  );
  assert(
    'rejects plain http installer URL',
    isAllowedInstallerDownloadUrl(
      'http://github.com/cakemans81-source/talksync/releases/latest/download/TalkSync-Setup.exe'
    ) === false
  );
  assert(
    'rejects URL with embedded credentials',
    isAllowedInstallerDownloadUrl(
      'https://user:pass@github.com/cakemans81-source/talksync/releases/latest/download/TalkSync-Setup.exe'
    ) === false
  );
  assert(
    'rejects non-GitHub origin and other repositories',
    isAllowedInstallerDownloadUrl('https://evil.example.com/TalkSync-Setup.exe') === false &&
      isAllowedInstallerDownloadUrl(
        'https://github.com/other/repo/releases/download/v0.2.3/TalkSync-Setup.exe'
      ) === false
  );
  assert(
    'rejects non-exe installer URL',
    isAllowedInstallerDownloadUrl(
      'https://github.com/cakemans81-source/talksync/releases/download/v0.2.3/TalkSync.zip'
    ) === false
  );

  // buildSilentInnoUpdateArgs
  const silentArgs = buildSilentInnoUpdateArgs();
  assert(
    'buildSilentInnoUpdateArgs includes Inno silent update flags and AUTOLAUNCH=1',
    silentArgs.includes('/VERYSILENT') &&
      silentArgs.includes('/SUPPRESSMSGBOXES') &&
      silentArgs.includes('/NORESTART') &&
      silentArgs.includes('/CLOSEAPPLICATIONS') &&
      silentArgs.includes('/SP-') &&
      silentArgs.includes('/AUTOLAUNCH=1')
  );
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log('\nAll versionCheck tests passed.');
