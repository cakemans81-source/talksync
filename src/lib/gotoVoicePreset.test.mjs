// node src/lib/gotoVoicePreset.test.mjs — real manager with an in-memory Chrome helper.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const code = ts.transpileModule(fs.readFileSync(new URL('../../electron/discordVoicePreset.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
});
const exports = {};
runInNewContext(code.outputText, {
  exports, process: { platform: 'win32', env: {}, pid: 100 },
  require(id) {
    if (id === './localeUtil') return { pickOsLocaleMessage: (_, en) => en };
    if (id === 'child_process') return { execFile(_exe, _args, _opts, cb) { cb(null, '1234'); return {}; } };
    assert.ok(['fs', 'path', 'crypto'].includes(id));
    return require(id);
  },
});
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'goto-preset-'));
const journal = path.join(dir, 'settings.json');
const read = () => JSON.parse(fs.readFileSync(journal, 'utf8'));
const A = 'CABLE-A Output (VB-Audio Virtual Cable A)';
const B = 'CABLE-B Input (VB-Audio Virtual Cable B)';
const browser = { name: 'chrome.exe', pid: 11, creationTime: '134303040000000000' };
const meeting = 'goto:' + browser.creationTime + ':1234:' + 'a'.repeat(64);
const device = option => ({ option, display: option });
const initial = { profile: meeting, microphone: device('Mic'), speaker: device('Headset') };
let ui = { ...initial };
let current = browser;
const requests = [];
const manager = new exports.DiscordVoicePresetManager({
  mode: 'goto', journalPath: () => journal,
  listApps: async () => ({ ok: true, apps: [current] }),
});
manager.guardAlive = async () => true;
manager.arm = async entry => entry;
manager.recordHelper = async entry => manager.save(entry);
manager.run = async (request, beforeSend) => {
  requests.push(request);
  await beforeSend?.(200);
  const original = { ...ui };
  if (!request.targetSpeakerName) delete original.speaker;
  if (request.op === 'snapshot') return { ok: true, state: original };
  if (request.op === 'plan') {
    const applied = { ...original };
    if (!request.speakerOnly) applied.microphone = device(request.targetMicName);
    if (request.targetSpeakerName) applied.speaker = device(request.targetSpeakerName);
    return { ok: true, original, applied };
  }
  if (request.original.profile !== ui.profile || request.applied.profile !== ui.profile) return { ok: false };
  if (request.op === 'apply') {
    const attemptedMicrophone = ui.microphone.option !== request.applied.microphone.option;
    const attemptedSpeaker = !!request.applied.speaker && ui.speaker.option !== request.applied.speaker.option;
    ui = { ...ui, ...request.applied };
    return { ok: true, state: request.applied, attemptedMicrophone, attemptedSpeaker, attemptedProfile: false };
  }
  if (request.restoreMicrophone) ui.microphone = request.original.microphone;
  if (request.restoreSpeaker) ui.speaker = request.original.speaker;
  return { ok: true, microphoneRestored: true, speakerRestored: true };
};
const apply = side => manager.apply(A, browser.pid, side === 'tx' ? undefined : B, side === 'rx', browser.creationTime);
try {
  assert.equal((await manager.apply(A, browser.pid)).ok, false);
  for (const patch of [{ name: 'msedge.exe' }, { name: 'chrome' }, { pid: 22 }, { creationTime: '999' }]) {
    current = { ...browser, ...patch };
    assert.equal((await apply('rx')).ok, false);
  }
  assert.equal(requests.length, 0);
  current = browser;
  for (const profile of [meeting.replace(browser.creationTime, '99'), meeting.slice(0, -1), 'On']) {
    ui.profile = profile;
    assert.equal((await apply('both')).ok, false);
    assert.equal(fs.existsSync(journal), false);
  }
  ui.profile = meeting;
  assert.ok((await apply('rx')).ok);
  assert.equal(ui.microphone.option, 'Mic');
  assert.equal(ui.speaker.option, B);
  assert.equal(read().edition, 'chrome');
  assert.ok((await apply('rx')).ok);
  ui.profile = meeting.replace('1234:', '6789:');
  assert.equal((await apply('rx')).ok, false);
  ui.profile = meeting.slice(0, -1) + 'b';
  assert.equal((await apply('both')).ok, false);
  assert.equal(read().original.profile, meeting);
  assert.equal(ui.microphone.option, 'Mic');
  ui.profile = meeting;
  assert.ok((await apply('both')).ok);
  assert.equal(ui.microphone.option, A);
  assert.ok((await manager.restoreSpeaker()).active);
  assert.equal(ui.speaker.option, 'Headset');
  assert.equal(ui.microphone.option, A);
  assert.ok((await manager.restoreMicrophone()).ok);
  assert.deepEqual(structuredClone(ui), initial);
  assert.ok((await apply('tx')).ok);
  assert.ok((await apply('both')).ok);
  assert.ok((await manager.restoreMicrophone()).active);
  assert.equal(ui.microphone.option, 'Mic');
  assert.equal(ui.speaker.option, B);
  const count = requests.length;
  for (const patch of [{ pid: 22 }, { creationTime: '999' }]) {
    current = { ...browser, ...patch };
    assert.equal((await manager.restore()).pending, true);
  }
  assert.equal(requests.length, count);
  current = browser;
  assert.ok((await manager.restore()).ok);
  assert.deepEqual(structuredClone(ui), initial);
  assert.equal(fs.existsSync(journal), false);
  assert.ok(requests.every(r => r.pid === browser.pid && r.creationTime === browser.creationTime));
  assert.ok((await apply('both')).ok);
  assert.equal((await manager.confirmGoToRecovery(async () => true)).ok, false);
  current = { ...browser, pid: 29 };
  assert.ok((await manager.restore()).pending);
  assert.ok((await manager.confirmGoToRecovery(async () => false)).pending);
  assert.ok(fs.existsSync(journal));
  assert.ok((await manager.confirmGoToRecovery(async () => true)).ok);
  assert.equal(fs.existsSync(journal), false);
  console.log('PASS: GoTo Chrome identity, RX/TX upgrades, snapshots, partial restore and explicit manual recovery');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
