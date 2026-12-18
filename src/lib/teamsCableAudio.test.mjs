// node src/lib/teamsCableAudio.test.mjs — offline mocked Web Audio and production TS.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const out = mkdtempSync(join(tmpdir(), 'teams-cable-'));
try {
  execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'),
    join(import.meta.dirname, 'teamsCableAudio.ts'), '--outDir', out, '--module', 'commonjs',
    '--target', 'es2020', '--strict', '--skipLibCheck'], { stdio: 'inherit' });
  const { openTeamsCableAudio } = require(join(out, 'teamsCableAudio.js'));
  const { resolveTeamsCables, selectAutoAudioDevices } = require(join(out, 'audioDeviceBinding.js'));
  const pair = tag => ['Input', 'Output'].map((dir, index) => ({
    kind: index ? 'audioinput' : 'audiooutput', deviceId: tag+dir,
    label: 'CABLE'+(tag ? '-'+tag : '')+' '+dir+' (VB-Audio Virtual Cable'+(tag ? ' '+tag : '')+')',
  }));
  const a = pair('A'), b = pair('B'), standard = pair('');
  const all = [...b, ...standard, ...a, { ...a[0], deviceId: 'default' },
    { ...b[0], deviceId: '16ch', label: b[0].label.replace('Input', 'In 16ch') }];
  assert.deepEqual(resolveTeamsCables(all), { tx: { render: a[0], capture: a[1] }, rx: { render: b[0], capture: b[1] } });
  assert.equal(selectAutoAudioDevices(all.filter(d=>d.kind==='audioinput'), all.filter(d=>d.kind==='audiooutput')).virtualOutput, a[0]);
  assert.equal(resolveTeamsCables([...b, ...standard]).tx.render, standard[0]);
  assert.equal(resolveTeamsCables([...b, a[1], ...standard]), 'incomplete');
  assert.equal(resolveTeamsCables([...a, ...b, { ...b[0], deviceId:'duplicate' }]), 'incomplete');
  assert.equal(resolveTeamsCables(a), null);
  const input = { kind: 'audioinput', deviceId: 'B', label: 'CABLE-B Output(VB-Audio Virtual Cable B)' };
  const output = { kind: 'audiooutput', deviceId: 'usb', label: 'USB Speakers', groupId: 'physical' };
  const alias = { ...output, deviceId: 'default', label: 'Default - USB Speakers' };
  const devices = [input, output, alias, { ...output, deviceId: 'A', label: 'CABLE-A Input' }];
  const media = new EventTarget();
  let track, context, tap, actualId = 'B', wrongSink = false;
  media.enumerateDevices = async () => devices;
  media.getUserMedia = async ({ audio }) => {
    assert.deepEqual(audio.deviceId, { exact: 'B' });
    for (const name of ['echoCancellation', 'autoGainControl', 'noiseSuppression']) {
      assert.deepEqual(audio[name], { exact: false });
    }
    track = Object.assign(new EventTarget(), {
      readyState: 'live', label: input.label, getSettings: () => ({ deviceId: actualId }),
      stop() { this.readyState = 'ended'; },
    });
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: media } });
  class Node extends EventTarget {
    links = [];
    connect(other) { this.links.push(other); }
    disconnect() { this.links = []; }
  }
  globalThis.AudioContext = class extends EventTarget {
    constructor({ sampleRate }) { super(); this.sampleRate = sampleRate; context = this; }
    async setSinkId(id) { this.sinkId = wrongSink ? 'A' : id; }
    state = 'running';
    audioWorklet = { addModule: async path => assert.equal(path, '/cable-rx-worklet.js') };
    createGain() { return Object.assign(new Node(), { gain: { value: 1 } }); }
    createMediaStreamSource() { return this.source = new Node(); }
    async close() { this.state = 'closed'; }
  };
  globalThis.AudioWorkletNode = class extends Node {
    constructor() { super(); tap = this; }
    port = { close() {} };
  };
  const chunks = [], ended = [];
  const options = { inputId: 'B', outputId: 'default', volume: 0,
    onChunk: chunk => chunks.push(chunk), onEnded: reason => ended.push(reason) };
  for (const outputId of ['A', 'missing', 'communications']) {
    await assert.rejects(openTeamsCableAudio({ ...options, outputId }));
  }
  const label = input.label;
  for (const bad of ['CABLE-A Output (VB-Audio Virtual Cable A)', 'CABLE-B In 16ch (VB-Audio Virtual Cable B)']) {
    input.label = bad;
    await assert.rejects(openTeamsCableAudio(options));
  }
  input.label = label;
  assert.equal(track, undefined);
  actualId = 'physical-mic';
  await assert.rejects(openTeamsCableAudio(options));
  assert.equal(track.readyState, 'ended');
  actualId = 'B';
  wrongSink = true;
  await assert.rejects(openTeamsCableAudio(options));
  assert.equal(context.state, 'closed');
  wrongSink = false;

  const audio = await openTeamsCableAudio(options);
  assert.equal(context.sinkId, 'usb');
  assert.equal(context.sampleRate, 48000);
  const [monitor, capture] = context.source.links;
  assert.equal(capture, tap);
  assert.equal(monitor.gain.value, 0);
  const emit = value => tap.port.onmessage({ data: new Float32Array(800).fill(value) });
  emit(0);
  assert.equal(chunks.length, 0);
  emit(-0.25);
  audio.setVolume(150);
  assert.equal(monitor.gain.value, 1);
  emit(-0.25);
  assert.deepEqual(chunks[0], chunks[1]);
  assert.equal(Buffer.from(chunks[0].pcmBase64, 'base64').readInt16LE(), -8192);
  assert.equal(chunks[0].level, 1);
  for (let i = 0; i < 60; i++) emit(0);
  assert.equal(chunks.length, 52);
  assert.equal(chunks.at(-1).streamEnded, true);
  emit(-0.25);
  assert.equal(chunks.length, 53);
  audio.stop();
  audio.stop();
  assert.equal(tap.port.onmessage, null);
  assert.equal(track.readyState, 'ended');
  assert.equal(ended.length, 0);

  await openTeamsCableAudio(options);
  devices.splice(1, 1);
  media.dispatchEvent(new Event('devicechange'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ended.length, 1);
  assert.equal(context.state, 'closed');
  assert.equal(track.readyState, 'ended');
  console.log('PASS Teams B capture, sink isolation, original volume, PCM, silence and disconnect');

  const compiled = ts.transpileModule(readFileSync(new URL('teamsCableSession.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const sessionLib = {};
  new Function('exports','require',compiled.outputText)(sessionLib, id => require(join(out, id + '.js')));
  const physicalMic = { kind: 'audioinput', deviceId: 'mic', label: 'USB microphone' };
  devices.splice(0, devices.length, output, alias, physicalMic, ...a, b[0], input);
  let allow = false, pending = false, monitorVisible = false, blocked = false;
  const actions = [], warnings = [];
  globalThis.window = {
    confirm: () => allow,
    electronAPI: {
      applyTeamsCable: async (pid, creationTime, mic, speaker, side) => {
        assert.deepEqual([pid, creationTime, mic, speaker], [7, '123', a[1].label, b[0].label]);
        assert.equal(context.source.links[0].gain.value, 1);
        actions.push(side);
        return { ok: !blocked, active: !blocked, pending: blocked };
      },
      restoreTeamsCable: async side => {
        actions.push('restore-' + side);
        return { ok: !pending, active: pending, pending };
      },
    },
  };
  const session = new sessionLib.TeamsCableSession(msg => warnings.push(msg), active => { monitorVisible = active; });
  const selection = { pid: 7, creationTime: '123' }, current = () => true;
  const listen = { outputId: 'usb', onChunk: options.onChunk, onEnded: options.onEnded };
  await assert.rejects(session.prepare(selection, { listen, current }));
  assert.deepEqual(actions, []);
  allow = true;
  blocked = true;
  await assert.rejects(session.prepare(selection, { listen, current }));
  assert.equal(context.state, 'closed');
  assert.equal(monitorVisible, false);
  blocked = false;
  await session.prepare(selection, { listen, current });
  assert.equal(session.sinkId, 'usb');
  await session.prepare(selection, { micId: 'mic', current });
  assert.equal(session.txId, a[0].deviceId);
  await session.stop('tx');
  assert.equal(session.listening, true);
  session.setVolume(0);
  pending = true;
  await session.stop('rx');
  assert.equal(monitorVisible, true);
  assert.equal(session.listening, false);
  assert.equal(context.source.links[0].gain.value, 1);
  const count = chunks.length;
  emit(0.4);
  assert.equal(chunks.length, count);
  assert.equal(warnings.length, 1);
  session.closeRecoveryMonitor('goto');
  assert.equal(monitorVisible, true);
  session.closeRecoveryMonitor('teams');
  assert.equal(context.state, 'closed');
  assert.deepEqual(actions, ['rx','rx','both','restore-tx','restore-rx']);
  console.log('PASS consent, preset conflict, RX to dual, partial TX stop and pending restore without forwarding');
  pending = false;
  actions.length = 0;
  window.electronAPI.applyTeamsCable = async (_pid,_created,_mic,_speaker,side,mode) => {
    actions.push([mode,side]);
    return { ok: true, active: true, pending: false };
  };
  window.electronAPI.restoreTeamsCable = async (side,mode) => {
    actions.push([mode,'restore-' + side]);
    return { ok: true, active: false, pending: false };
  };
  await session.prepare(selection, { micId: 'mic', current });
  window.electronAPI.listAudioApps = async () => ({ ok:true, apps:[{ ...selection, name:'ms-teams.exe' }] });
  window.electronAPI.getMeetingVoicePresetStatus = async mode => ({ ok:true, pending:false, active:mode === 'discord' });
  await assert.rejects(session.prepare(selection, { listen, manual:true, current }));
  window.electronAPI.getMeetingVoicePresetStatus = async mode => ({ ok:true, pending:mode === 'teams', active:false });
  await assert.rejects(session.prepare(selection, { listen, manual:true, current }));
  window.electronAPI.getMeetingVoicePresetStatus = async mode => ({ ok:true, pending:false, active:mode === 'teams' });
  await session.prepare(selection, { listen, manual: true, current });
  assert.equal(session.listening, true);
  await session.stop('rx');
  assert.equal(session.txId, a[0].deviceId);
  await session.stop('tx');
  assert.deepEqual(actions, [['teams','tx'],['teams','restore-tx']]);
  actions.length = 0;
  await session.prepare(selection, { mode:'goto', listen, micId:'mic', current });
  assert.equal(session.sinkId,'usb');
  assert.equal(session.txId, a[0].deviceId);
  await assert.rejects(session.prepare({ ...selection, pid:8 }, { mode:'goto', micId:'mic', current }));
  await session.stop('tx');
  assert.ok(session.listening);
  await session.stop('rx');
  assert.deepEqual(actions, [['goto','both'],['goto','restore-tx'],['goto','restore-rx']]);
  let refreshes = 0;
  const firstTx = new sessionLib.TeamsCableSession(() => {}, () => {}, () => refreshes++);
  window.electronAPI.applyTeamsCable = async () => ({ok:false, active:true, pending:true});
  await assert.rejects(firstTx.prepare(selection, {mode:'goto', micId:'mic', current}));
  assert.equal(refreshes, 1);
  assert.equal(firstTx.txId, undefined);
  console.log('PASS initial GoTo TX failure refreshes pending recovery');
  devices.splice(devices.indexOf(input),1);
  devices.splice(devices.indexOf(b[0]),1);
  assert.equal(await session.prepare(selection, { listen, current }),false);
  await assert.rejects(session.prepare(selection, { mode:'goto', listen, current }));
  console.log('PASS Teams manual B with active TX, GoTo dual, target binding and missing B handling');
} finally {
  rmSync(out, { recursive: true, force: true });
}
