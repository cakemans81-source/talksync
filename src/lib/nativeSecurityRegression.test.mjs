import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '../..');
const out = mkdtempSync(join(tmpdir(), 'talksync-native-test-'));
try {
  execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'),
    join(root, 'electron/capturePolicy.ts'), join(root, 'electron/versionCheck.ts'),
    join(root, 'electron/appAudioManager.ts'), '--outDir', out, '--module', 'commonjs',
    '--target', 'es2020', '--esModuleInterop', '--skipLibCheck'], { stdio: 'pipe' });
  const { isStudioFrame, isAllowedDisplayRequest } = require(join(out, 'capturePolicy.js'));
  const studio = { url: 'app://localhost/studio/index.html' };
  const overlay = { url: 'app://localhost/overlay/index.html' };
  assert.equal(isStudioFrame(studio, studio, false), true);
  assert.equal(isStudioFrame(overlay, studio, false), false);
  assert.equal(isStudioFrame({ ...studio }, studio, false), false);
  assert.equal(isAllowedDisplayRequest(studio, studio, false, 'app://localhost', true, true), true);
  assert.equal(isAllowedDisplayRequest(studio, studio, false, 'app://localhost', false, true), false);
  assert.equal(isAllowedDisplayRequest(overlay, studio, false, 'app://localhost', true, true), false);
  assert.equal(isAllowedDisplayRequest(studio, studio, false, 'https://evil.example', true, true), false);
  console.log('PASS: Studio frame, gesture, and origin gates');

  const { isApprovedUpdate, buildVersionedInstallerUrl, INSTALLER_IDENTITY_FUNCTION } = require(join(out, 'versionCheck.js'));
  const url = buildVersionedInstallerUrl('0.2.17');
  const release = { hasUpdate: true, currentVersion: '0.2.16', latestVersion: '0.2.17', downloadUrl: url };
  assert.equal(isApprovedUpdate('0.2.16', release, url), true);
  assert.equal(isApprovedUpdate('0.2.17', release, url), false);
  assert.equal(isApprovedUpdate('0.2.18', release, url), false);
  assert.equal(isApprovedUpdate('0.2.16', { ...release, downloadUrl: buildVersionedInstallerUrl('0.2.18') }), false);
  assert.equal(isApprovedUpdate('0.2.16', release, 'https://evil.example/update.exe'), false);
  assert.equal(isApprovedUpdate('0.2.16', null), false);
  const ps = `${INSTALLER_IDENTITY_FUNCTION}\n` + [
    "if (-not (Test-TalkSyncInstallerIdentity 'Valid' 'A' 'Valid' 'A' '0.2.17.0' '0.2.17')) { exit 11 }",
    "if (Test-TalkSyncInstallerIdentity 'Valid' 'A' 'Valid' 'B' '0.2.17.0' '0.2.17') { exit 12 }",
    "if (Test-TalkSyncInstallerIdentity 'Valid' 'A' 'NotSigned' 'A' '0.2.17.0' '0.2.17') { exit 13 }",
    "if (Test-TalkSyncInstallerIdentity 'Valid' '' 'Valid' '' '0.2.17.0' '0.2.17') { exit 14 }",
    "if (Test-TalkSyncInstallerIdentity 'Valid' 'A' 'Valid' 'A' '0.2.16.0' '0.2.17') { exit 15 }",
    "if (Test-TalkSyncInstallerIdentity 'Valid' 'A' 'Valid' 'A' '0x2x17x0' '0.2.17') { exit 16 }",
  ].join('\n');
  if (process.platform === 'win32') {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { stdio: 'pipe' });
  } else {
    console.log('SKIP: Authenticode PowerShell predicate requires Windows');
  }
  console.log('PASS: release and requested URL gates');

  const { AppAudioCaptureManager } = require(join(out, 'appAudioManager.js'));
  const children = [];
  function makeChild() {
    const p = new EventEmitter();
    p.exitCode = null; p.signalCode = null;
    p.stdout = new EventEmitter(); p.stderr = new EventEmitter();
    p.stdin = { writable: true, write() {}, end() { this.writable = false; } };
    p.kill = () => {};
    children.push(p);
    return p;
  }
  const manager = new AppAudioCaptureManager(makeChild, 'win32', () => true);
  const ended = [];
  const first = manager.start('fake.exe', 10, '123', () => {}, x => ended.push(x));
  children[0].stderr.emit('data', Buffer.from('{"event":"ready"}\n'));
  assert.equal((await first).ok, true);
  const second = manager.start('fake.exe', 11, '124', () => {}, x => ended.push(x));
  const third = manager.start('fake.exe', 12, '125', () => {}, x => ended.push(x));
  assert.equal(children.length, 1, 'replacement must await retiring helper');
  children[0].exitCode = 0; children[0].emit('exit', 0);
  await Promise.resolve(); await Promise.resolve();
  assert.equal((await second).ok, false);
  assert.equal(children.length, 2);
  children[1].stderr.emit('data', Buffer.from('{"event":"ready"}\n'));
  assert.equal((await third).ok, true);
  children[0].emit('error', new Error('late exit'));
  assert.equal(ended.length, 0, 'stale helper cannot terminate new capture');
  manager.stop(); children[1].exitCode = 0; children[1].emit('exit', 0);
  console.log('PASS: replacement waits for old helper and ignores stale events');
  const source = join(root, 'tools/win-audio-capture/volume-policy.test.cpp');
  const executable = join(out, process.platform === 'win32' ? 'volume-test.exe' : 'volume-test');
  if (process.platform === 'win32') {
    const vswhere = join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio/Installer/vswhere.exe');
    const vs = execFileSync(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], { encoding: 'utf8' }).trim();
    if (!vs) throw new Error('Visual C++ build tools are required for the volume regression test');
    const dev = join(vs, 'Common7/Tools/VsDevCmd.bat');
    const obj = join(out, 'volume-test.obj');
    const cmd = `"call "${dev}" -no_logo -arch=x64 && cl.exe /nologo /EHsc /std:c++17 /Fo:"${obj}" /Fe:"${executable}" "${source}""`;
    execFileSync('cmd.exe', ['/d', '/s', '/c', cmd], { windowsVerbatimArguments: true, stdio: 'pipe', cwd: out });
  } else {
    execFileSync('c++', ['-std=c++17', source, '-o', executable], { stdio: 'pipe', cwd: out });
  }
  execFileSync(executable, [], { stdio: 'pipe' });
  console.log('PASS: native low-volume, mute and user-change restoration policy');
} finally { rmSync(out, { recursive: true, force: true }); }
