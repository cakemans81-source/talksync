// node src/lib/teamsVoicePreset.test.mjs
// Run the real serial manager against a simulated Teams UI and a temporary
// journal. Never launch a process or enumerate the host's audio devices.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const compiled = ts.transpileModule(fs.readFileSync(new URL('../../electron/discordVoicePreset.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
});
const exports = {};
runInNewContext(compiled.outputText, {
  exports, process: { platform: 'win32', env: {}, pid: 100 },
  require(id) {
    if (id === './localeUtil') return { pickOsLocaleMessage: (_, en) => en };
    if (id === 'child_process') return {
      execFile(_exe, _args, _opts, cb) { cb(null, '1234'); return {}; },
    };
    assert.ok(['fs', 'path', 'crypto'].includes(id));
    return require(id);
  },
});
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teams-preset-'));
const journal = path.join(dir, 'settings.json');
const read = () => JSON.parse(fs.readFileSync(journal, 'utf8'));
const A = 'CABLE-A Output (VB-Audio Virtual Cable A)';
const B = 'CABLE-B Input(2- VB-Audio Virtual Cable B)';
const device = option => ({ option, display: option });
let ui = { microphone: device('Physical mic'), profile: 'On', speaker: device('Headphones') };
let blockSpeakerRestore = false;
let failAfterWrite = false;
let requests = 0;
const manager = new exports.DiscordVoicePresetManager({
  mode: 'teams', journalPath: () => journal,
  listApps: async () => ({ ok: true, apps: [{ name: 'ms-teams.exe', pid: 11 }] }),
});
manager.guardAlive = async () => true;
manager.arm = async entry => entry;
manager.recordHelper = async entry => manager.save(entry);
manager.run = async (request, beforeSend) => {
  requests++;
  await beforeSend?.(111);
  const original = { ...ui };
  if (!request.targetSpeakerName) delete original.speaker;
  if (request.op === 'snapshot') return { ok: true, state: original };
  if (request.op === 'plan') {
    const applied = { ...original };
    if (!request.speakerOnly) {
      applied.microphone = device(request.targetMicName);
      applied.profile = 'Off';
    }
    if (request.targetSpeakerName) applied.speaker = device(request.targetSpeakerName);
    return { ok: true, original, applied };
  }
  if (request.op === 'apply') {
    const attemptedMicrophone = ui.microphone.option !== request.applied.microphone.option;
    const attemptedProfile = ui.profile !== request.applied.profile;
    const attemptedSpeaker = !!request.applied.speaker && ui.speaker.option !== request.applied.speaker.option;
    if (attemptedSpeaker) assert.equal(read().restoreSpeaker, true);
    ui = { ...ui, ...request.applied };
    return { ok: !failAfterWrite, state: request.applied, attemptedMicrophone, attemptedProfile, attemptedSpeaker };
  }
  assert.equal(request.op, 'restore');
  if (request.restoreMicrophone && ui.microphone.option === request.applied.microphone.option) ui.microphone = request.original.microphone;
  if (request.restoreProfile && ui.profile === request.applied.profile) ui.profile = request.original.profile;
  if (request.restoreSpeaker && !blockSpeakerRestore && ui.speaker.option === request.applied.speaker.option) ui.speaker = request.original.speaker;
  return { ok: !blockSpeakerRestore, microphoneRestored: true, profileRestored: true, speakerRestored: !blockSpeakerRestore };
};
try {
  for (const invalid of ['Default - ' + B, B + ' 16ch', A, 'CABLE-B Input (VB-Audio Virtual Cable A)']) {
    assert.equal((await manager.apply(A, 11, invalid)).ok, false);
  }
  assert.equal((await manager.apply(B, 11, B)).ok, false);
  assert.equal(requests, 0);
  assert.ok((await manager.apply(A, 11, B, true)).ok);
  assert.equal(ui.microphone.option, 'Physical mic');
  assert.equal(ui.profile, 'On');
  assert.equal(ui.speaker.option, B);
  assert.ok((await manager.apply(A, 11, B)).ok);
  assert.equal(read().original.speaker.option, 'Headphones');
  assert.equal(ui.microphone.option, A);
  assert.ok((await manager.restoreMicrophone()).active);
  assert.equal(ui.profile, 'On');
  assert.equal(ui.microphone.option, 'Physical mic');
  assert.equal(ui.speaker.option, B);
  ui.speaker = device('User choice');
  assert.ok((await manager.restoreSpeaker()).ok);
  assert.equal(ui.speaker.option, 'User choice');
  assert.equal(fs.existsSync(journal), false);

  assert.ok((await manager.apply(A, 11)).ok);
  assert.equal(read().restoreSpeaker, undefined);
  failAfterWrite = true;
  assert.equal((await manager.apply(A, 11, B)).ok, false);
  assert.equal(ui.speaker.option, 'User choice');
  assert.equal(ui.microphone.option, A);
  failAfterWrite = false;
  assert.ok((await manager.apply(A, 11, B)).ok);
  blockSpeakerRestore = true;
  assert.ok((await manager.restoreSpeaker()).pending);
  assert.ok(read().restoreSpeaker && read().restoreMicrophone);
  blockSpeakerRestore = false;
  assert.ok((await manager.restoreSpeaker()).ok);
  assert.equal(ui.speaker.option, 'User choice');
  assert.equal(ui.microphone.option, A);
  assert.ok((await manager.restore()).ok);
  assert.equal(ui.microphone.option, 'Physical mic');
  assert.equal(ui.profile, 'On');
  // Enter a call after preparing TX on the main window. The call panel
  // need not expose the main window's noise control to add listening.
  assert.ok((await manager.apply(A, 11)).ok);
  ui.profile = 'TeamsCallUnmanaged';
  assert.ok((await manager.apply(A, 11, B)).ok);
  assert.equal(ui.profile, 'TeamsCallUnmanaged');
  assert.equal(read().applied.profile, 'Off');
  assert.equal(read().original.profile, 'On');
  assert.equal(read().speakerOnly, false);
  assert.ok((await manager.restoreSpeaker()).active);
  ui.profile = 'Off';
  assert.ok((await manager.restoreMicrophone()).ok);
  assert.equal(ui.profile, 'On');
  assert.ok((await manager.apply('CABLE Output (VB-Audio Virtual Cable)', 11, B)).ok);
  assert.ok((await manager.restore()).ok);
  assert.equal(fs.existsSync(journal), false);
  console.log('PASS Teams voice routing and independent recovery');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
