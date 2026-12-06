// AudioWorkletProcessor: downmixes input channels and emits contiguous 1600-sample (100ms @ 16kHz) Float32 chunks
class TalkSyncPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._chunkSize = 1600;
    this._buffer = new Float32Array(this._chunkSize);
    this._offset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;

    const channelCount = input.length;
    const ch0 = input[0];
    if (!ch0 || ch0.length === 0) return true;
    const frames = ch0.length;

    for (let i = 0; i < frames; i++) {
      let sample = 0;
      for (let c = 0; c < channelCount; c++) {
        sample += input[c]?.[i] ?? 0;
      }
      this._buffer[this._offset++] = sample / channelCount;

      if (this._offset === this._chunkSize) {
        const out = this._buffer;
        this.port.postMessage(out, [out.buffer]);
        this._buffer = new Float32Array(this._chunkSize);
        this._offset = 0;
      }
    }

    return true;
  }
}

registerProcessor('talksync-pcm-capture', TalkSyncPcmCaptureProcessor);
