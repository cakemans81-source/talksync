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

  const { AudioRoutingGuardManager, parseSnapshotJson } = require(join(outDir, 'audioRoutingGuard.js'));

  const endpoint = (id, isVirtual = false) => ({ id, name: id, isVirtual });
  const roles = (console, multimedia, communications) => ({ console, multimedia, communications });
  const ids = (r) => [r.console.id, r.multimedia.id, r.communications.id];
  const spk = endpoint('speaker');
  const otherSpeaker = endpoint('other-speaker');
  const mic = endpoint('microphone');
  const mic2 = endpoint('microphone-2');
  const manual = endpoint('user-choice');
  const virtual = endpoint('talksync-virtual', true);
  const otherVirtual = endpoint('user-virtual', true);
  let caseNumber = 0;

  // All native calls below mutate only this in-memory model; they never touch host audio.
  function makeHarness(options = {}) {
    const stateFile = options.stateFile ?? join(outDir, `state-${++caseNumber}.json`);
    const current = {
      render: roles(otherVirtual, spk, otherSpeaker),
      capture: roles(otherVirtual, mic, mic2),
    };
    const entries = new Map([spk, otherSpeaker, mic, mic2, manual, virtual, otherVirtual].map((e) => [e.id, e]));
    const calls = [];
    let failRestore = false;
    let watchdogCancels = 0;
    let releaseSwitch;
    let signalSwitch;
    const switchStarted = new Promise((resolve) => { signalSwitch = resolve; });
    const switchGate = new Promise((resolve) => { releaseSwitch = resolve; });
    const snapshot = () => ({
      ok: true, ...current, bestPhysicalRender: spk, bestPhysicalCapture: mic,
      preferredVirtualMic: virtual,
    });
    const apply = (args) => {
      const command = args[0];
      if (command === '--audio-snapshot') return { code: 0, stdout: JSON.stringify(snapshot()), stderr: '' };
      if (command === '--audio-restore' && failRestore) {
        return { code: 1, stdout: JSON.stringify({ ok: false }), stderr: 'injected failure' };
      }
      if (command !== '--audio-set-defaults' && command !== '--audio-restore') throw new Error(`Unexpected helper command: ${command}`);
      const expected = command === '--audio-restore' ? args[args.indexOf('--if-current') + 1] : null;
      if (command === '--audio-restore' && (!expected || expected.startsWith('--'))) throw new Error('Missing restore ownership guard');
      let applied = 0;
      for (const [i, key] of ['console', 'multimedia', 'communications'].entries()) {
        for (const [offset, group] of [[1, 'render'], [4, 'capture']]) {
          const target = args[offset + i];
          if (!target || target === '-') continue;
          if (!entries.has(target)) throw new Error(`Unknown endpoint: ${target}`);
          if (expected && current[group][key].id !== expected) continue;
          current[group][key] = entries.get(target);
          applied++;
        }
      }
      return { code: 0, stdout: JSON.stringify({ ok: true, applied }), stderr: '' };
    };
    const manager = new AudioRoutingGuardManager({
      getHelperPath: () => 'C:\\fake\\helper.exe',
      getStateFilePath: () => stateFile,
      platform: 'win32', helperExistsFn: () => true, parentPid: 99999,
      execAsync: async (_exe, args) => {
        calls.push([...args]);
        if (options.pauseSwitch && args[0] === '--audio-set-defaults') { signalSwitch(); await switchGate; }
        return apply(args);
      },
      spawnWatchdogFn: (_exe, args) => {
        calls.push(['WATCHDOG', ...args]);
        if (options.watchdogFailure) return null;
        return { cancel: () => { watchdogCancels++; } };
      },
    });
    return { manager, stateFile, current, calls, switchStarted, releaseSwitch, setRestoreFailure: (v) => { failRestore = v; }, get watchdogCancels() { return watchdogCancels; } };
  }
  const same = (actual, expected) => JSON.stringify(actual) === JSON.stringify(expected);
  const state = (h) => JSON.parse(readFileSync(h.stateFile, 'utf8'));
  const changes = (h) => h.calls.filter((c) => c[0] === '--audio-set-defaults' || c[0] === '--audio-restore');

  // Startup/status must leave user-owned physical and virtual defaults untouched.
  {
    const h = makeHarness();
    const before = JSON.stringify(h.current);
    await h.manager.initializeOnStartup();
    await h.manager.getStatus();
    assert('startup and status never rewrite unowned defaults, including virtual devices', changes(h).length === 0 && JSON.stringify(h.current) === before);
  }

  // Restore each captured role exactly, and preserve user changes made during TX.
  {
    const h = makeHarness();
    const originalRender = ids(h.current.render);
    const originalCapture = ids(h.current.capture);
    await h.manager.initializeOnStartup();
    await h.manager.activateTx(virtual.name);
    const firstState = state(h);
    const firstWatchdogs = h.calls.filter((c) => c[0] === 'WATCHDOG').length;
    await h.manager.activateTx(virtual.name);
    assert('duplicate activation keeps original role targets and does not arm a second watchdog', same(ids(state(h).originalCapture), originalCapture) && h.calls.filter((c) => c[0] === 'WATCHDOG').length === firstWatchdogs);
    assert('activation writes only capture defaults and saves each original role, including virtual', same(ids(h.current.render), originalRender) && same(ids(h.current.capture), [virtual.id, virtual.id, virtual.id]) && same(ids(firstState.originalCapture), originalCapture) && changes(h).every((c) => c.slice(1, 4).every((id) => id === '-')));
    h.current.capture.multimedia = manual;
    await h.manager.restore();
    assert('normal restore keeps user changes and restores only owned roles to exact originals', same(ids(h.current.render), originalRender) && same(ids(h.current.capture), [otherVirtual.id, manual.id, mic2.id]) && state(h).txSwitchedActive === false && h.watchdogCancels > 0);
  }

  // Windows may propagate a role change to another role that already had the target device.
  {
    const h = makeHarness();
    h.current.capture.communications = virtual;
    await h.manager.activateTx(virtual.name);
    await h.manager.restore();
    const restore = h.calls.find((args) => args[0] === '--audio-restore');
    assert('native readback includes a role that was already using the virtual mic',
      restore?.[6] === virtual.id && same(ids(h.current.capture), [otherVirtual.id, mic.id, virtual.id]));
  }

  // Keep enough state to retry an interrupted restoration.
  {
    const h = makeHarness();
    await h.manager.initializeOnStartup();
    await h.manager.activateTx(virtual.name);
    h.setRestoreFailure(true);
    try { await h.manager.restore(); } catch { /* expected */ }
    assert('failed restore preserves active recovery record and watchdog', state(h).txSwitchedActive === true && h.watchdogCancels === 0);
    h.setRestoreFailure(false);
    await h.manager.initializeOnStartup();
    assert('later recovery restores original per-role defaults and clears recovery record', same(ids(h.current.capture), [otherVirtual.id, mic.id, mic2.id]) && state(h).txSwitchedActive === false);
  }

  // A close arriving while activation is in flight must wait for it and then restore.
  {
    const h = makeHarness({ pauseSwitch: true });
    await h.manager.initializeOnStartup();
    const activating = h.manager.activateTx(virtual.name);
    await Promise.race([h.switchStarted, activating.then(() => { throw new Error('activation finished before the switch'); }), new Promise((_, reject) => setTimeout(() => reject(new Error('activation did not reach switch')), 3000))]);
    const closing = h.manager.restore();
    h.releaseSwitch();
    await activating;
    await closing;
    assert('close queued during activation leaves the original roles restored', same(ids(h.current.capture), [otherVirtual.id, mic.id, mic2.id]) && state(h).txSwitchedActive === false);
  }

  // Disabling auto-management must not discard failed recovery.
  {
    const h = makeHarness();
    await h.manager.initializeOnStartup();
    await h.manager.activateTx(virtual.name);
    h.setRestoreFailure(true);
    try { await h.manager.setAutoManage(false); } catch { /* expected */ }
    assert('disabling automatic routing preserves recovery record on restore failure', state(h).autoManageEnabled === false && state(h).txSwitchedActive === true);
  }

  // Fail closed before switching if durable recovery or watchdog readiness fails.
  {
    const h = makeHarness({ stateFile: outDir }); // writing to a directory cannot persist a state file
    const before = JSON.stringify(h.current);
    try { await h.manager.activateTx(virtual.name); } catch { /* expected */ }
    assert('state persistence failure does not change any device', changes(h).length === 0 && JSON.stringify(h.current) === before);
  }
  {
    const h = makeHarness({ watchdogFailure: true });
    await h.manager.initializeOnStartup();
    const before = JSON.stringify(h.current);
    try { await h.manager.activateTx(virtual.name); } catch { /* expected */ }
    assert('watchdog readiness failure does not switch any device', !h.calls.some((c) => c[0] === '--audio-set-defaults') && JSON.stringify(h.current) === before);
  }

  {
    const h = makeHarness();
    writeFileSync(h.stateFile, '{invalid json', 'utf8');
    const before = JSON.stringify(h.current);
    try { await h.manager.activateTx(virtual.name); } catch { /* expected */ }
    assert('invalid recovery record fails closed without changing defaults', changes(h).length === 0 && JSON.stringify(h.current) === before && readFileSync(h.stateFile, 'utf8') === '{invalid json');
  }

  // A previous-version active record can only restore roles still on its virtual device.
  {
    const h = makeHarness();
    writeFileSync(h.stateFile, JSON.stringify({ version: 1, autoManageEnabled: true, txSwitchedActive: true,
      originalRender: roles(spk, spk, spk), originalCapture: roles(mic, mic2, mic), updatedAt: Date.now() }), 'utf8');
    h.current.capture = roles(virtual, manual, virtual);
    const renderBefore = ids(h.current.render);
    await h.manager.initializeOnStartup();
    assert('legacy recovery preserves manually changed capture and all render roles', same(ids(h.current.render), renderBefore) && same(ids(h.current.capture), [mic.id, manual.id, mic.id]));
  }

  // 3. Read-only live smoke check against native helper on Windows (--audio-snapshot)
  const nativeHelper = join(rootDir, 'electron-bin', 'talksync-driver-setup.exe');
  if (process.platform === 'win32' && existsSync(nativeHelper) && !process.argv.includes('--mock-only')) {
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
    console.log('SKIP: native --audio-snapshot check (mock-only, helper absent or non-Windows)');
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
