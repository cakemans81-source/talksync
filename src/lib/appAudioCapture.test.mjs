/**
 * Per-app WASAPI audio capture helper unit tests + conditional Windows helper --list smoke.
 * Run: node src/lib/appAudioCapture.test.mjs
 */

import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'app-audio-capture-'));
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
      join(__dirname, 'appAudioCapture.ts'),
      join(__dirname, 'meetingPreset.ts'),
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

  const mod = require(join(outDir, 'appAudioCapture.js'));
  const {
    PCM16_FRAME_BYTES,
    createPcm16FrameChunker,
    pcm16LeToFloat32,
    float32ToPcm16Base64,
    computeNormalizedLevel,
    createSilenceIpcGate,
    parseAndSortCaptureTargets,
  } = mod;

  // 1. Odd-byte split chunk reassembly
  const twoFramesBytes = new Uint8Array(PCM16_FRAME_BYTES * 2);
  const view = new DataView(twoFramesBytes.buffer);
  for (let i = 0; i < 3200; i++) {
    view.setInt16(i * 2, (i % 500) - 250, true);
  }
  const chunker = createPcm16FrameChunker(PCM16_FRAME_BYTES);
  const out1 = chunker.push(twoFramesBytes.subarray(0, 1001));
  const out2 = chunker.push(twoFramesBytes.subarray(1001, 3200));
  const out3 = chunker.push(twoFramesBytes.subarray(3200));
  assert('odd-byte split emits 0 frames before 3200 bytes', out1.length === 0);
  assert('odd-byte split reassembles exact first frame at 3200 bytes', out2.length === 1 && out2[0].byteLength === PCM16_FRAME_BYTES);
  assert('remaining bytes emit exact second frame', out3.length === 1 && out3[0].byteLength === PCM16_FRAME_BYTES);

  const f1 = pcm16LeToFloat32(out2[0]);
  const f2 = pcm16LeToFloat32(out3[0]);
  const sample0Expected = (-250) / 32768;
  const sample1600Expected = (1600 % 500 - 250) / 32767;
  assert('pcm16LeToFloat32 decodes first sample accurately', Math.abs(f1[0] - sample0Expected) < 1e-4);
  assert('pcm16LeToFloat32 decodes second frame boundary sample accurately', Math.abs(f2[0] - sample1600Expected) < 1e-4);

  // 2. Round-trip float32 -> base64 -> decode + level computation
  const testTone = new Float32Array(1600);
  for (let i = 0; i < testTone.length; i++) {
    testTone[i] = i % 2 === 0 ? 0.5 : -0.5;
  }
  const b64 = float32ToPcm16Base64(testTone);
  const decodedBytes = Uint8Array.from(Buffer.from(b64, 'base64'));
  const roundTripped = pcm16LeToFloat32(decodedBytes);
  assert(
    'float32ToPcm16Base64 round-trips cleanly',
    roundTripped.length === 1600 && Math.abs(roundTripped[0] - 0.5) < 1e-3 && Math.abs(roundTripped[1] + 0.5) < 1e-3
  );
  assert('computeNormalizedLevel scales 0.5 RMS to 1.0 cap', computeNormalizedLevel(testTone) === 1);
  assert('computeNormalizedLevel returns 0 for silence', computeNormalizedLevel(new Float32Array(100)) === 0);

  // 3. Silence IPC gate
  const gate = createSilenceIpcGate(3, 0.002);
  assert('gate starts muted/suppressed before first speech', gate.shouldForward(0.0001) === false);
  assert('gate forwards active speech frame', gate.shouldForward(0.05) === true);
  assert('gate forwards trailing silent frame 1', gate.shouldForward(0.0) === true);
  assert('gate forwards trailing silent frame 2', gate.shouldForward(0.0) === true);
  assert('gate forwards trailing silent frame 3', gate.shouldForward(0.0) === true);
  assert('gate suppresses silent frame 4', gate.shouldForward(0.0) === false);
  assert('gate resumes immediately on next active frame', gate.shouldForward(0.02) === true);

  // 4. Target app parsing and sorting
  const sorted = parseAndSortCaptureTargets(
    JSON.stringify([
      { pid: 100, name: 'notepad.exe', title: 'Untitled', hasActiveAudio: false },
      { pid: 200, name: 'Discord.exe', title: 'Discord', hasActiveAudio: false },
      { pid: 300, name: 'chrome.exe', title: 'YouTube', hasActiveAudio: true },
      { pid: -1, name: 'bad.exe', title: 'Invalid', hasActiveAudio: true },
    ])
  );
  assert('malformed json returns empty list', parseAndSortCaptureTargets('not-json').length === 0);
  assert('filters invalid pids', sorted.length === 3);
  assert('sorts active audio first', sorted[0].pid === 300);
  assert('sorts priority communication apps next', sorted[1].pid === 200 && sorted[2].pid === 100);

  const { findMeetingPresetApp } = require(join(outDir, 'meetingPreset.js'));
  const meetingApps = parseAndSortCaptureTargets(JSON.stringify([
    { pid: 1, name: 'chrome.exe', title: 'Zoom, Teams and Discord', hasActiveAudio: true },
    { pid: 2, name: 'Discord.exe', title: 'General', hasActiveAudio: false },
    { pid: 3, name: 'ZOOM.EXE', title: 'Meeting', hasActiveAudio: false },
    { pid: 4, name: 'ms-teams.exe', title: 'Chat', hasActiveAudio: false },
  ]));
  for (const [mode, pid] of [['discord', 2], ['zoom', 3], ['teams', 4]]) {
    assert(`${mode} preset selects its desktop process`, findMeetingPresetApp(mode, meetingApps)?.pid === pid);
    assert(`${mode} preset ignores browser titles`, !findMeetingPresetApp(mode, meetingApps.slice(0, 1)));
  }

  // 5. Conditional Windows native helper smoke
  if (process.platform === 'win32') {
    const exePath = join(__dirname, '..', '..', 'electron-bin', 'talksync-audio-capture.exe');
    if (existsSync(exePath)) {
      const stdout = execFileSync(exePath, ['--list'], { encoding: 'utf8', timeout: 5000 });
      const list = JSON.parse(stdout);
      assert('Windows native --list outputs valid JSON array', Array.isArray(list));
    } else {
      console.log('SKIP: electron-bin/talksync-audio-capture.exe not built yet');
    }
  }
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log('\nAll appAudioCapture tests passed (real module)');
