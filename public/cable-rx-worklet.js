// Cable monitoring stays on the native 48 kHz branch. Only the translator
// needs 16 kHz mono. Decimate continuously across render quanta and packets.
class CableRxProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    if (sampleRate !== 48000) throw new Error('Expected 48 kHz cable input');
    this.packet = new Float32Array(800);
    this.used = 0;
    this.phase = 0;
    this.index = 0;
    this.history = new Float32Array(128);
    // The 121-tap Blackman-windowed
    // sinc adds 1.25 ms of group delay and rolls off ahead of 8 kHz.
    this.kernel = new Float32Array(121);
    const cutoff = 6800 / sampleRate;
    let sum = 0;
    for (let n = 0; n < this.kernel.length; n++) {
      const t = n - 60;
      const a = Math.PI * n / 60;
      const window = 0.42 - 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a);
      const sinc = t ? Math.sin(2 * Math.PI * cutoff * t) / (Math.PI * t) : 2 * cutoff;
      this.kernel[n] = window * sinc;
      sum += this.kernel[n];
    }
    for (let n = 0; n < this.kernel.length; n++) this.kernel[n] /= sum;
  }

  process(inputs) {
    const channels = inputs[0];
    if (!channels?.length) return true;
    for (let i = 0; i < channels[0].length; i++) {
      let s = 0;
      for (let c = 0; c < channels.length; c++) s += channels[c][i];
      const pos = this.index;
      this.history[pos] = s / channels.length;
      this.index = (pos + 1) & 127;
      if (++this.phase < 3) continue;
      this.phase = 0;
      let filtered = 0;
      for (let j = 0; j < this.kernel.length; j++) {
        filtered += this.kernel[j] * this.history[(pos - j) & 127];
      }
      this.packet[this.used++] = filtered;
      if (this.used === this.packet.length) {
        this.port.postMessage(this.packet, [this.packet.buffer]);
        this.packet = new Float32Array(800);
        this.used = 0;
      }
    }
    return true;
  }
}
registerProcessor('talksync-cable-rx', CableRxProcessor);
