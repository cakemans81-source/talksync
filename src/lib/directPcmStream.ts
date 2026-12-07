'use client';

import type { MutableRefObject } from 'react';
import {
  computeEffectiveSpeechThreshold,
  createNoisePumpingSuppressor,
} from './liveAudioDsp';

const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SAMPLES = 1600; // 100ms @ 16kHz (official Gemini Live Translate chunk size)
const PRE_ROLL_CHUNKS = 2; // 200ms pre-roll before speech onset
const DEFAULT_IDLE_RMS = 0.0005;
const DEFAULT_MAX_TRAILING_SILENT_FRAMES = 25; // 2.5s trailing pause frames so Gemini streaming clock keeps advancing
const MUTE_FLUSH_SILENT_FRAMES = 10; // 1.0s digital silence flush when loopback mutes during dubbing
const SILENCE_PCM16_B64 = (() => {
  const bytes = new Uint8Array(CHUNK_SAMPLES * 2);
  let binary = '';
  const BLOCK = 8192;
  for (let i = 0; i < bytes.length; i += BLOCK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BLOCK));
  }
  return typeof btoa === 'function' ? btoa(binary) : '';
})();

export function float32ToPcm16LeBase64(samples: Float32Array): string {
  const int16 = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    int16[i] = clamped < 0 ? clamped * 32768 : clamped * 32767;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const BLOCK = 8192;
  for (let i = 0; i < bytes.length; i += BLOCK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BLOCK));
  }
  return btoa(binary);
}

function computeChunkRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
}

export type DirectPcmStreamCallbacks = {
  onAudioChunk: (base64: string) => void;
  onStreamPause?: () => void;
  onSpeechActivity?: (active: boolean) => void;
};

export type DirectPcmStreamOptions = {
  muteUntilRef?: MutableRefObject<number>;
  idleRmsThreshold?: number;
  maxTrailingSilentFrames?: number;
  /** Newly opened stream chunks (100ms each) to drop so hardware mic-open transients are skipped */
  warmupDropChunks?: number;
  /** Optional 2nd-order Butterworth high-pass cutoff in Hz (e.g. 85) to strip room rumble / DC */
  highPassHz?: number;
  /** Downward noise expander on quiet frames to suppress AGC noise pumping (default: true) */
  suppressNoisePumping?: boolean;
  /** Override knee RMS for downward noise expander */
  noiseFloorKneeRms?: number;
  /** Timestamp ref (ms) while counterpart RX audio plays on speakers so TX raises idle barge-in threshold */
  duckWhileRef?: MutableRefObject<number>;
  /** Elevated idle RMS threshold while duckWhileRef is active (default: idleRmsThreshold * 8) */
  duckedRmsThreshold?: number;
};

/**
 * Streams contiguous 100ms 16kHz PCM16 frames directly from a MediaStream to Gemini Live Translate.
 * Unlike conversational turn-based VAD, never drops unvoiced consonants, breaths, or short pauses;
 * forwards all frames continuously and only pauses (+ fires onStreamPause / audioStreamEnd) after
 * sustained silence (`maxTrailingSilentFrames` x 100ms).
 */
export async function attachDirectPcmStream(
  stream: MediaStream,
  callbacks: DirectPcmStreamCallbacks,
  options: DirectPcmStreamOptions = {}
): Promise<() => void> {
  const {
    muteUntilRef,
    idleRmsThreshold = DEFAULT_IDLE_RMS,
    maxTrailingSilentFrames = DEFAULT_MAX_TRAILING_SILENT_FRAMES,
    warmupDropChunks = 0,
    highPassHz = 0,
    suppressNoisePumping = true,
    noiseFloorKneeRms,
    duckWhileRef,
    duckedRmsThreshold,
  } = options;

  const ctx = new AudioContext({
    sampleRate: TARGET_SAMPLE_RATE,
    latencyHint: 'interactive',
  });
  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => {});
  }

  let closed = false;
  let streaming = false;
  let silentFrames = 0;
  let remainingWarmupChunks = Math.max(0, Math.floor(warmupDropChunks));
  const preRoll: string[] = [];
  const noiseSuppressor = suppressNoisePumping
    ? createNoisePumpingSuppressor({
        sampleRate: TARGET_SAMPLE_RATE,
        ...(noiseFloorKneeRms ? { kneeRms: noiseFloorKneeRms } : {}),
      })
    : null;

  const isMuted = () => muteUntilRef != null && Date.now() < muteUntilRef.current;

  const pauseStream = (flushSilence: boolean) => {
    preRoll.length = 0;
    noiseSuppressor?.reset();
    if (streaming) {
      streaming = false;
      silentFrames = 0;
      if (flushSilence && SILENCE_PCM16_B64) {
        for (let i = 0; i < MUTE_FLUSH_SILENT_FRAMES; i += 1) {
          callbacks.onAudioChunk(SILENCE_PCM16_B64);
        }
      }
      callbacks.onSpeechActivity?.(false);
      callbacks.onStreamPause?.();
    }
  };

  const handleChunk = (chunk: Float32Array) => {
    if (closed || chunk.length === 0) return;

    if (remainingWarmupChunks > 0) {
      remainingWarmupChunks -= 1;
      return;
    }

    if (isMuted()) {
      pauseStream(true);
      return;
    }

    const rms = computeChunkRms(chunk);
    const isDucked = Boolean(duckWhileRef && Date.now() < duckWhileRef.current);
    const effectiveThreshold = computeEffectiveSpeechThreshold({
      baseRms: idleRmsThreshold,
      duckedRms: duckedRmsThreshold ?? idleRmsThreshold * 8,
      isDucked,
      currentlyStreaming: streaming,
    });
    const conditioned = noiseSuppressor ? noiseSuppressor.processChunk(chunk) : chunk;
    const b64 = float32ToPcm16LeBase64(conditioned);

    if (rms >= effectiveThreshold) {
      if (!streaming) {
        streaming = true;
        silentFrames = 0;
        callbacks.onSpeechActivity?.(true);
        for (const prior of preRoll) {
          callbacks.onAudioChunk(prior);
        }
        preRoll.length = 0;
      } else {
        silentFrames = 0;
      }
      callbacks.onAudioChunk(b64);
      return;
    }

    if (streaming) {
      silentFrames += 1;
      if (silentFrames <= maxTrailingSilentFrames) {
        // Forward silence frames continuously for 2.5s so Gemini's streaming decoder finishes phrases without stalling
        callbacks.onAudioChunk(b64);
      } else {
        pauseStream(false);
      }
    } else {
      preRoll.push(b64);
      if (preRoll.length > PRE_ROLL_CHUNKS) {
        preRoll.shift();
      }
    }
  };

  const source = ctx.createMediaStreamSource(stream);
  let highPassNode: BiquadFilterNode | null = null;
  let captureInput: AudioNode = source;
  if (Number.isFinite(highPassHz) && highPassHz > 0) {
    highPassNode = ctx.createBiquadFilter();
    highPassNode.type = 'highpass';
    highPassNode.frequency.value = highPassHz;
    highPassNode.Q.value = Math.SQRT1_2;
    source.connect(highPassNode);
    captureInput = highPassNode;
  }

  const silentGain = ctx.createGain();
  silentGain.gain.value = 0;

  let workletNode: AudioWorkletNode | null = null;
  let scriptNode: ScriptProcessorNode | null = null;

  try {
    if (!ctx.audioWorklet) {
      throw new Error('AudioWorklet unavailable');
    }
    await ctx.audioWorklet.addModule('/pcm-capture-worklet.js');
    if (closed) {
      await ctx.close().catch(() => {});
      return () => {};
    }
    workletNode = new AudioWorkletNode(ctx, 'talksync-pcm-capture', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCountMode: 'max',
    });
    workletNode.port.onmessage = (ev: MessageEvent<Float32Array>) => {
      if (ev.data instanceof Float32Array) {
        handleChunk(ev.data);
      }
    };
    captureInput.connect(workletNode);
    workletNode.connect(silentGain);
    silentGain.connect(ctx.destination);
  } catch (workletErr) {
    console.warn('[DirectPcmStream] AudioWorklet fallback to ScriptProcessor:', workletErr);
    scriptNode = ctx.createScriptProcessor(2048, 2, 1);
    const accum = new Float32Array(CHUNK_SAMPLES);
    let accumOffset = 0;

    scriptNode.onaudioprocess = (ev) => {
      if (closed) return;
      const inBuf = ev.inputBuffer;
      const chCount = Math.max(1, inBuf.numberOfChannels);
      const ch0 = inBuf.getChannelData(0);
      const ch1 = chCount > 1 ? inBuf.getChannelData(1) : null;

      for (let i = 0; i < ch0.length; i++) {
        accum[accumOffset++] = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
        if (accumOffset === CHUNK_SAMPLES) {
          handleChunk(accum.slice());
          accumOffset = 0;
        }
      }
    };
    captureInput.connect(scriptNode);
    scriptNode.connect(silentGain);
    silentGain.connect(ctx.destination);
  }

  return () => {
    if (closed) return;
    closed = true;
    pauseStream(false);
    try {
      source.disconnect();
    } catch {
      /* ignore */
    }
    if (highPassNode) {
      try {
        highPassNode.disconnect();
      } catch {
        /* ignore */
      }
    }
    if (workletNode) {
      workletNode.port.onmessage = null;
      try {
        workletNode.disconnect();
      } catch {
        /* ignore */
      }
    }
    if (scriptNode) {
      scriptNode.onaudioprocess = null;
      try {
        scriptNode.disconnect();
      } catch {
        /* ignore */
      }
    }
    try {
      silentGain.disconnect();
    } catch {
      /* ignore */
    }
    ctx.close().catch(() => {});
  };
}
