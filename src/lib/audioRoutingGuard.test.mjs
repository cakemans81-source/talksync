/**
 * AudioRoutingGuard unit tests against the REAL electron/audioRoutingGuard.ts module,
 * plus read-only CoreAudio snapshot smoke verification of talksync-driver-setup.exe.
 * Run: node src/lib/audioRoutingGuard.test.mjs
 */

import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..', '..');
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'audio-routing-guard-'));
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
      join(rootDir, 'electron', 'audioRoutingGuard.ts'),
      '--outDir',
      outDir,
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--strict',
      '--esModuleInterop',
      '--skipLibCheck',
    ],
    { stdio: 'pipe' }
  );

  const {
    AudioRoutingGuardManager,
    parseSnapshotJson,
    resolveCleanPhysicalRoles,
  } = require(join(outDir, 'audioRoutingGuard.js'));

  const spk = { id: '{0.0.0}.{spk}', name: 'Speakers (USB Audio)', isVirtual: false };
  const mic = { id: '{0.0.1}.{mic}', name: 'Microphone (HD-3000)', isVirtual: false };
  const vbRender = { id: '{0.0.0}.{vb}', name: 'CABLE Input (VB-Audio Virtual Cable)', isVirtual: true };
  const vbMic = { id: '{0.0.1}.{vb}', name: 'CABLE Output (VB-Audio Virtual Cable)', isVirtual: true };

  // 1. resolveCleanPhysicalRoles heals hijacked virtual speaker/mic
  {
    const healed = resolveCleanPhysicalRoles(
      { console: vbRender, multimedia: spk, communications: vbRender },
      undefined,
      spk
    );
    assert(
      'resolveCleanPhysicalRoles heals virtual console/comm roles back to bestPhysical',
      healed.needsHeal === true &&
        healed.roles.console.id === spk.id &&
        healed.roles.multimedia.id === spk.id &&
        healed.roles.communications.id === spk.id
    );

    const clean = resolveCleanPhysicalRoles(
      { console: spk, multimedia: spk, communications: spk },
      undefined,
      spk
    );
    assert(
      'resolveCleanPhysicalRoles marks needsHeal=false when all roles are physical',
      clean.needsHeal === false && clean.roles.console.id === spk.id
    );
  }

  // 2. Crash recovery + TX activate/restore lifecycle (mocked helper runner — never mutates host audio)
  {
    const stateFile = join(outDir, 'audio-routing-restore.json');
    const calls = [];
    let watchdogCancelled = false;
    let snapshotState = {
      ok: true,
      render: { console: vbRender, multimedia: vbRender, communications: vbRender },
      capture: { console: vbMic, multimedia: vbMic, communications: vbMic },
      bestPhysicalRender: spk,
      bestPhysicalCapture: mic,
      preferredVirtualMic: vbMic,
    };

    // Simulate previous crash with txSwitchedActive=true and saved physical speaker+mic
    writeFileSync(
      stateFile,
      JSON.stringify({
        version: 1,
        autoManageEnabled: true,
        txSwitchedActive: true,
        originalRender: { console: spk, multimedia: spk, communications: spk },
        originalCapture: { console: mic, multimedia: mic, communications: mic },
        updatedAt: Date.now() - 5000,
      }),
      'utf8'
    );

    const mgr = new AudioRoutingGuardManager({
      getHelperPath: () => 'C:\\fake\\talksync-driver-setup.exe',
      getStateFilePath: () => stateFile,
      platform: 'win32',
      helperExistsFn: () => true,
      parentPid: 99999,
      execAsync: async (_exe, args) => {
        calls.push(args);
        if (args[0] === '--audio-snapshot') {
          return { code: 0, stdout: JSON.stringify(snapshotState), stderr: '' };
        }
        if (args[0] === '--audio-set-defaults') {
          return { code: 0, stdout: '{"ok":true,"applied":6}', stderr: '' };
        }
        return { code: 1, stdout: '', stderr: 'unexpected' };
      },
      execSync: (_exe, args) => {
        calls.push(['SYNC', ...args]);
      },
      spawnWatchdogFn: (_exe, args) => {
        calls.push(['WATCHDOG', ...args]);
        return {
          cancel: () => {
            watchdogCancelled = true;
          },
        };
      },
    });

    const bootStatus = await mgr.initializeOnStartup();
    const setDefaultOnBoot = calls.find((c) => c[0] === '--audio-set-defaults');
    assert(
      'crash recovery heals hijacked speaker and mic on startup',
      Boolean(setDefaultOnBoot) &&
        setDefaultOnBoot[1] === spk.id &&
        setDefaultOnBoot[4] === mic.id &&
        bootStatus.txSwitchedActive === false &&
        bootStatus.speakerWasHealed === true &&
        bootStatus.micWasHealed === true
    );

    // Update mock snapshot to reflect healed physical baseline
    snapshotState = {
      ok: true,
      render: { console: spk, multimedia: spk, communications: spk },
      capture: { console: mic, multimedia: mic, communications: mic },
      bestPhysicalRender: spk,
      bestPhysicalCapture: mic,
      preferredVirtualMic: vbMic,
    };
    calls.length = 0;

    const txStatus = await mgr.activateTx('CABLE Input (VB-Audio Virtual Cable)');
    const watchdogCall = calls.find((c) => c[0] === 'WATCHDOG');
    const switchCall = calls.find((c) => c[0] === '--audio-set-defaults');
    const persistedMid = JSON.parse(readFileSync(stateFile, 'utf8'));

    assert(
      'activateTx switches capture defaults to virtual mic while avoiding redundant speaker resets and arming watchdog',
      txStatus.txSwitchedActive === true &&
        persistedMid.txSwitchedActive === true &&
        Boolean(watchdogCall) &&
        watchdogCall[1] === '--audio-watchdog' &&
        watchdogCall[2] === '99999' &&
        watchdogCall[6] === mic.id &&
        Boolean(switchCall) &&
        switchCall[1] === '-' &&
        switchCall[2] === '-' &&
        switchCall[3] === '-' &&
        switchCall[4] === vbMic.id &&
        switchCall[5] === vbMic.id &&
        switchCall[6] === vbMic.id
    );

    calls.length = 0;
    const restoredStatus = await mgr.restore();
    const restoreCall = calls.find((c) => c[0] === '--audio-set-defaults');
    const persistedAfter = JSON.parse(readFileSync(stateFile, 'utf8'));

    assert(
      'restore cancels watchdog and reverts all 6 roles to physical endpoints',
      watchdogCancelled === true &&
        restoredStatus.txSwitchedActive === false &&
        persistedAfter.txSwitchedActive === false &&
        Boolean(restoreCall) &&
        restoreCall[1] === spk.id &&
        restoreCall[4] === mic.id
    );
  }

  // 3. Read-only live smoke check against native helper on Windows (--audio-snapshot)
  const nativeHelper = join(rootDir, 'electron-bin', 'talksync-driver-setup.exe');
  if (process.platform === 'win32' && existsSync(nativeHelper)) {
    const raw = execFileSync(nativeHelper, ['--audio-snapshot'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    const parsed = parseSnapshotJson(raw);
    assert(
      'native talksync-driver-setup.exe --audio-snapshot returns valid CoreAudio snapshot',
      Boolean(parsed && parsed.ok === true && parsed.render && parsed.capture && parsed.bestPhysicalRender && parsed.bestPhysicalCapture)
    );
  } else {
    console.log('SKIP: native --audio-snapshot check (helper absent or non-Windows)');
  }

  if (failed > 0) {
    console.error(`\n${failed} test(s) failed`);
    process.exitCode = 1;
  } else {
    console.log('\nAll AudioRoutingGuard tests passed');
  }
} catch (err) {
  console.error('TEST HARNESS ERROR:', err instanceof Error ? err.message : err);
  if (err?.stdout) console.error(String(err.stdout));
  if (err?.stderr) console.error(String(err.stderr));
  process.exitCode = 1;
} finally {
  if (existsSync(outDir)) {
    try {
      rmSync(outDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}
