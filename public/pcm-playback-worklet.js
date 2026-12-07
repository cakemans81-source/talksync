// AudioWorkletProcessor: continuous ring-buffer playback with 4-point Hermite cubic resampling
// and anti-click envelopes so 24kHz Gemini Live PCM streams smoothly to 44.1kHz/48kHz sinks without
// chunk-boundary discontinuities or playbackRate pitch warble.
class TalkSyncPcmPlaybackProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._capacity = 480000; // 20s @ 24kHz
    this._ring = new Float32Array(this._capacity);
    this._readIdx = 0;
    this._writeIdx = 0;
    this._available = 0;

    this._inSampleRate = 24000;
    this._prebufferSamples = Math.round(this._inSampleRate * 0.18);

    this._playing = false;
    this._flushRequested = false;
    this._primed = false;

    this._h0 = 0;
    this._h1 = 0;
    this._h2 = 0;
    this._h3 = 0;
    this._phase = 0;

    this._envGain = 0;
    this._lastOut = 0;

    // Decaying residual amplitude on explicit clear() so new post-clear chunks are never wiped
    this._clearFadeSample = 0;
    this._clearFadeGain = 0;

    this.port.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'push') {
        const samples = msg.samples;
        if (!samples || !samples.length) return;

        if (typeof msg.sampleRate === 'number' && Number.isFinite(msg.sampleRate) && msg.sampleRate > 0) {
          this._inSampleRate = msg.sampleRate;
          if (!(typeof msg.prebufferSamples === 'number' && msg.prebufferSamples > 0)) {
            this._prebufferSamples = Math.round(this._inSampleRate * 0.18);
          }
        }
        if (typeof msg.prebufferSamples === 'number' && Number.isFinite(msg.prebufferSamples) && msg.prebufferSamples > 0) {
          this._prebufferSamples = Math.round(msg.prebufferSamples);
        }

        let src = samples;
        if (src.length >= this._capacity) {
          src = src.subarray(src.length - this._capacity);
          this._readIdx = 0;
          this._writeIdx = 0;
          this._available = 0;
          this._primed = false;
          this._phase = 0;
        } else if (this._available + src.length > this._capacity) {
          const drop = this._available + src.length - this._capacity;
          this._readIdx = (this._readIdx + drop) % this._capacity;
          this._available -= drop;
          this._primed = false;
          this._phase = 0;
        }

        const n = src.length;
        const firstPart = Math.min(n, this._capacity - this._writeIdx);
        this._ring.set(src.subarray(0, firstPart), this._writeIdx);
        if (firstPart < n) {
          this._ring.set(src.subarray(firstPart), 0);
        }
        this._writeIdx = (this._writeIdx + n) % this._capacity;
        this._available += n;
        return;
      }

      if (msg.type === 'flush') {
        this._flushRequested = true;
        return;
      }

      if (msg.type === 'clear') {
        this._clearFadeSample = this._lastOut;
        this._clearFadeGain = Math.abs(this._lastOut) > 1e-6 ? 1.0 : 0;
        this._readIdx = 0;
        this._writeIdx = 0;
        this._available = 0;
        this._playing = false;
        this._flushRequested = false;
        this._primed = false;
        this._h0 = 0;
        this._h1 = 0;
        this._h2 = 0;
        this._h3 = 0;
        this._phase = 0;
        this._envGain = 0;
        this._lastOut = 0;
      }
    };
  }

  _popSample() {
    if (this._available <= 0) return 0;
    const s = this._ring[this._readIdx];
    this._readIdx = (this._readIdx + 1) % this._capacity;
    this._available -= 1;
    return s;
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const ch0 = output[0];
    if (!ch0) return true;

    const frames = ch0.length;
    const outRate = sampleRate > 0 ? sampleRate : 48000;
    const step = this._inSampleRate / outRate;
    const attackStep = 1 / Math.max(1, outRate * 0.006);
    const releaseStep = 1 / Math.max(1, outRate * 0.006);
    const clearStep = 1 / Math.max(1, outRate * 0.004);

    if (!this._playing) {
      if (this._available >= this._prebufferSamples || (this._flushRequested && this._available > 0)) {
        this._playing = true;
        if (!this._primed) {
          this._h0 = this._lastOut;
          this._h1 = this._popSample();
          this._h2 = this._available > 0 ? this._popSample() : this._h1;
          this._h3 = this._available > 0 ? this._popSample() : this._h2;
          this._phase = 0;
          this._primed = true;
        }
      }
    }

    for (let i = 0; i < frames; i += 1) {
      let sampleOut = 0;

      if (this._playing) {
        if (this._envGain < 1) {
          this._envGain = Math.min(1, this._envGain + attackStep);
        }

        const t = this._phase;
        const c0 = this._h1;
        const c1 = 0.5 * (this._h2 - this._h0);
        const c2 = this._h0 - 2.5 * this._h1 + 2.0 * this._h2 - 0.5 * this._h3;
        const c3 = 0.5 * (this._h3 - this._h0) + 1.5 * (this._h1 - this._h2);
        const raw = ((c3 * t + c2) * t + c1) * t + c0;

        sampleOut = raw * this._envGain;
        this._lastOut = sampleOut;

        this._phase += step;
        while (this._phase >= 1) {
          this._phase -= 1;
          if (this._available > 0) {
            this._h0 = this._h1;
            this._h1 = this._h2;
            this._h2 = this._h3;
            this._h3 = this._popSample();
          } else {
            this._playing = false;
            this._flushRequested = false;
            this._primed = false;
            this._phase = 0;
            this._envGain = 0;
            break;
          }
        }
      } else if (Math.abs(this._lastOut) > 1e-6) {
        // Gentle release ramp on underrun so boundary never steps discontinuously to 0
        const nextMag = Math.max(0, Math.abs(this._lastOut) - releaseStep);
        this._lastOut = this._lastOut >= 0 ? nextMag : -nextMag;
        sampleOut = this._lastOut;
      } else {
        this._lastOut = 0;
        sampleOut = 0;
      }

      if (this._clearFadeGain > 0) {
        sampleOut += this._clearFadeSample * this._clearFadeGain;
        this._clearFadeGain = Math.max(0, this._clearFadeGain - clearStep);
        if (this._clearFadeGain === 0) {
          this._clearFadeSample = 0;
        }
      }

      ch0[i] = sampleOut;
      for (let c = 1; c < output.length; c += 1) {
        if (output[c]) output[c][i] = sampleOut;
      }
    }

    return true;
  }
}

registerProcessor('talksync-pcm-playback', TalkSyncPcmPlaybackProcessor);
