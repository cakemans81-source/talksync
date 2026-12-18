// Exercise the production worklet in real 128-frame quanta with stereo audio.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
let Worklet;
const source = fs.readFileSync(new URL('../../public/cable-rx-worklet.js', import.meta.url), 'utf8');
vm.runInNewContext(source, {
  sampleRate: 48000, AudioWorkletProcessor: class {},
  registerProcessor(name, cls) { assert.equal(name,'talksync-cable-rx'); Worklet = cls; },
});
function render(hz) {
  const packets = [];
  const tap = new Worklet();
  tap.port = { postMessage(data) { packets.push(data); } };
  for (let offset = 0; offset < 96000; offset += 128) {
    const channel = Float32Array.from({ length:128 }, (_,i) => Math.sin(2*Math.PI*hz*(offset+i)/48000));
    assert.equal(tap.process([[channel, new Float32Array(128)]]), true);
    assert.equal(packets.length, Math.floor((offset+128)/2400));
  }
  assert.equal(packets.length,40);
  assert.ok(packets.every(packet => packet.length === 800));
  return packets.flatMap(packet => Array.from(packet));
}
const signal = render(770);
let maxError = 0;
for (let i=60;i<signal.length;i++) {
  const expected = 0.5*Math.sin(2*Math.PI*770*(i*3+2-60)/48000);
  maxError = Math.max(maxError,Math.abs(signal[i]-expected));
}
assert.ok(maxError < 0.0001, String(maxError));
const alias = Math.max(...render(12000).slice(60).map(Math.abs));
assert.ok(alias < 0.0001, String(alias));
console.log('PASS 48k stereo -> 40 continuous 50ms mono PCM packets in 2s, max error',maxError,'out-of-band peak',alias);
