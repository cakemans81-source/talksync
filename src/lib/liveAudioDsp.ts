/**
 * liveAudioDsp.ts — 실시간 Rx/Tx 통역 오디오 스케줄링 & AGC 노이즈 펌핑 억제 DSP 유틸리티
 *
 * CommonJS 단위 테스트(`liveAudioDsp.test.mjs`) 호환을 위해 경로 별칭(@/) 없이 작성합니다.
 */

export const LIVE_INITIAL_JITTER_BUFFER_SEC = 0.18;
export const LIVE_MAX_AUDIO_BACKLOG_SEC = 12.0;
export const LIVE_BURST_FADE_IN_MS = 8;

const DEFAULT_OUTPUT_SAMPLE_RATE = 24000;
const DEFAULT_INPUT_SAMPLE_RATE = 16000;

/**
 * RX(상대방 번역 음성)가 스피커로 출력되는 동안 TX 마이크가 스피커 잔향을 재번역하지 않도록
 * RMS 진입 문턱값을 동적으로 조정한다(대기 중에는 높은 barge-in 문턱값, 발화 중에는 유지).
 */
export function computeEffectiveSpeechThreshold(opts: {
  baseRms: number;
  duckedRms: number;
  isDucked: boolean;
  currentlyStreaming: boolean;
}): number {
  if (!opts.isDucked) {
    return opts.baseRms;
  }
  if (!opts.currentlyStreaming) {
    return Math.max(opts.baseRms, opts.duckedRms);
  }
  return Math.max(opts.baseRms, Math.min(opts.duckedRms, opts.baseRms * 2.5));
}

/**
 * 음높이(피치) 변조를 방지하기 위해 재생 속도는 항상 원음 1.0x로 고정한다.
 * 백로그 지연 해소는 배속 대신 `trimExcessSilenceForCatchup()`으로 문장 사이 과잉 무음만 압축한다.
 */
export function selectAdaptivePlaybackRate(_backlogSec: number): number {
  void _backlogSec;
  return 1.0;
}

/**
 * 실시간 통역 대기 버퍼가 `backlogSec > 3.5s`를 넘길 때만 20ms 단위로 무음 구간을 검사해,
 * 유성음/자음(`rms >= 0.0035`)과 짧은 숨 고르기(`40ms`)는 100% 보존하고 3프레임 연속 무음 이후만
 * 4ms 크로스페이드로 자연스럽게 단축한다. 발화 피치는 전혀 변형하지 않는다.
 */
export function trimExcessSilenceForCatchup(
  samples: Float32Array,
  sampleRate: number,
  backlogSec: number
): Float32Array {
  if (samples.length === 0 || !Number.isFinite(backlogSec) || backlogSec <= 3.5) {
    return samples;
  }

  const rate =
    Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : DEFAULT_OUTPUT_SAMPLE_RATE;
  const frameLen = Math.max(1, Math.round(rate * 0.02));
  if (samples.length <= frameLen * 2) {
    return samples;
  }

  const voiceRmsThreshold = 0.0035;
  const keepQuietRunMax = 2;
  const fadeSamples = Math.max(1, Math.min(frameLen, Math.round(rate * 0.004)));

  const keptSlices: Float32Array[] = [];
  let quietRun = 0;
  let droppedAny = false;
  let justResumedAfterDrop = false;

  for (let offset = 0; offset < samples.length; offset += frameLen) {
    const end = Math.min(samples.length, offset + frameLen);
    const frame = samples.subarray(offset, end);
    const rms = computeRms(frame);

    if (rms >= voiceRmsThreshold) {
      quietRun = 0;
      const slice = new Float32Array(frame);
      if (justResumedAfterDrop && slice.length > 0) {
        const len = Math.min(fadeSamples, slice.length);
        for (let i = 0; i < len; i += 1) {
          slice[i] *= (i + 1) / (len + 1);
        }
        justResumedAfterDrop = false;
      }
      keptSlices.push(slice);
      continue;
    }

    quietRun += 1;
    if (quietRun <= keepQuietRunMax) {
      const slice = new Float32Array(frame);
      if (justResumedAfterDrop && slice.length > 0) {
        const len = Math.min(fadeSamples, slice.length);
        for (let i = 0; i < len; i += 1) {
          slice[i] *= (i + 1) / (len + 1);
        }
        justResumedAfterDrop = false;
      }
      keptSlices.push(slice);
    } else {
      droppedAny = true;
      justResumedAfterDrop = true;
      if (keptSlices.length > 0 && quietRun === keepQuietRunMax + 1) {
        const prev = keptSlices[keptSlices.length - 1];
        const len = Math.min(fadeSamples, prev.length);
        for (let i = 0; i < len; i += 1) {
          prev[prev.length - 1 - i] *= (i + 1) / (len + 1);
        }
      }
    }
  }

  if (!droppedAny) {
    return samples;
  }

  let total = 0;
  for (const s of keptSlices) total += s.length;
  const out = new Float32Array(total);
  let cursor = 0;
  for (const s of keptSlices) {
    out.set(s, cursor);
    cursor += s.length;
  }
  return out;
}

export type ChunkScheduleTiming = {
  startAt: number;
  rate: number;
  isBurstStart: boolean;
  resetBacklog: boolean;
};

export function computeChunkScheduleTiming(params: {
  currentTime: number;
  nextPlayTime: number;
  initialJitterSec?: number;
  maxBacklogSec?: number;
}): ChunkScheduleTiming {
  const initialJitterSec = params.initialJitterSec ?? LIVE_INITIAL_JITTER_BUFFER_SEC;
  const maxBacklogSec = params.maxBacklogSec ?? LIVE_MAX_AUDIO_BACKLOG_SEC;

  let startAt: number;
  let isBurstStart = false;
  let resetBacklog = false;

  if (params.nextPlayTime <= params.currentTime + 0.005) {
    startAt = params.currentTime + initialJitterSec;
    isBurstStart = true;
  } else {
    const queuedSec = params.nextPlayTime - params.currentTime;
    if (queuedSec > maxBacklogSec) {
      startAt = params.currentTime + initialJitterSec;
      isBurstStart = true;
      resetBacklog = true;
    } else {
      startAt = params.nextPlayTime;
    }
  }

  const backlogSec = Math.max(0, startAt - params.currentTime);
  const rate = selectAdaptivePlaybackRate(backlogSec);

  return { startAt, rate, isBurstStart, resetBacklog };
}

/**
 * 발화 시작 첫 청크(`isBurstStart`)에만 적용하는 8ms Raised-Cosine 소프트 페이드인.
 * 원본 배열을 변경하지 않으며, fade 구간 이후 샘플은 정확히 1.0 게인으로 보존한다.
 */
export function applyBurstStartSoftFadeIn(
  samples: Float32Array,
  sampleRate: number,
  fadeMs = LIVE_BURST_FADE_IN_MS
): Float32Array {
  if (samples.length === 0 || fadeMs <= 0) {
    return samples;
  }

  const rate =
    Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : DEFAULT_OUTPUT_SAMPLE_RATE;
  const targetFadeSamples = Math.max(1, Math.round((rate * fadeMs) / 1000));
  const fadeSamples = Math.min(samples.length, targetFadeSamples);

  const out = new Float32Array(samples);
  if (fadeSamples === 1) {
    out[0] = 0;
    return out;
  }

  for (let i = 0; i < fadeSamples; i += 1) {
    const gain = 0.5 * (1 - Math.cos((Math.PI * i) / (fadeSamples - 1)));
    out[i] = samples[i] * gain;
  }

  return out;
}

export type NoisePumpingSuppressor = {
  processChunk: (chunk: Float32Array) => Float32Array;
  reset: () => void;
};

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
}

/**
 * Downward Noise Expander:
 * 침묵/숨 고르기 구간에서 AGC나 상대방 마이크가 끌어올린 배경 히스를 부드럽게 감쇠(`floorGain`)하고,
 * 발화/자음 진입(`rms >= kneeRms`) 시 4ms 내 즉시 `1.0`으로 복귀해 첫 음절 손실 없이 노이즈 펌핑을 억제한다.
 */
export function createNoisePumpingSuppressor(options?: {
  kneeRms?: number;
  floorGain?: number;
  attackCoeff?: number;
  releaseCoeff?: number;
  sampleRate?: number;
}): NoisePumpingSuppressor {
  const kneeRms = options?.kneeRms ?? 0.0028;
  const floorGain = options?.floorGain ?? 0.18;
  const attackCoeff = options?.attackCoeff ?? 0.9;
  const releaseCoeff = options?.releaseCoeff ?? 0.35;
  const sampleRate = options?.sampleRate ?? DEFAULT_INPUT_SAMPLE_RATE;

  let currentGain = floorGain;

  return {
    processChunk(chunk: Float32Array): Float32Array {
      if (chunk.length === 0) return chunk;

      const rms = computeRms(chunk);
      let targetGain: number;
      if (rms >= kneeRms) {
        targetGain = 1.0;
      } else if (rms <= 0) {
        targetGain = floorGain;
      } else {
        const r = rms / kneeRms;
        targetGain = Math.max(floorGain, floorGain + (1 - floorGain) * r * Math.sqrt(r));
      }

      const out = new Float32Array(chunk.length);
      if (rms >= kneeRms) {
        if (currentGain >= 0.999) {
          out.set(chunk);
        } else {
          const rampLen = Math.min(chunk.length, Math.max(1, Math.round(sampleRate * 0.004)));
          const denom = Math.max(1, rampLen - 1);
          for (let i = 0; i < rampLen; i += 1) {
            const gain = rampLen === 1 ? 1.0 : currentGain + (1.0 - currentGain) * (i / denom);
            out[i] = chunk[i] * gain;
          }
          for (let i = rampLen; i < chunk.length; i += 1) {
            out[i] = chunk[i];
          }
        }
        currentGain = 1.0;
      } else {
        const coeff = targetGain > currentGain ? attackCoeff : releaseCoeff;
        const nextGain = currentGain + coeff * (targetGain - currentGain);
        const step = chunk.length > 1 ? (nextGain - currentGain) / (chunk.length - 1) : 0;
        for (let i = 0; i < chunk.length; i += 1) {
          out[i] = chunk[i] * (currentGain + step * i);
        }
        currentGain = nextGain;
      }

      return out;
    },
    reset(): void {
      currentGain = floorGain;
    },
  };
}

function decodeBase64Bytes(base64: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

function encodeBytesBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let binary = '';
    const BLOCK = 8192;
    for (let i = 0; i < bytes.length; i += BLOCK) {
      binary += String.fromCharCode(...bytes.subarray(i, i + BLOCK));
    }
    return btoa(binary);
  }
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

export type Pcm16Base64Conditioner = {
  processBase64: (pcmBase64: string) => string;
  reset: () => void;
};

/**
 * Windows WASAPI 앱 캡처 등 base64 Int16 LE 프레임 전용 상태 유지형 컨디셔너:
 * 2차 Butterworth 하이패스(저역 험/DC 제거) + Downward Noise Expander(상대방 AGC 펌핑 억제).
 */
export function createPcm16Base64Conditioner(options?: {
  sampleRate?: number;
  highPassHz?: number;
  kneeRms?: number;
  floorGain?: number;
}): Pcm16Base64Conditioner {
  const sampleRate = options?.sampleRate ?? DEFAULT_INPUT_SAMPLE_RATE;
  const highPassHz = options?.highPassHz ?? 80;
  const expander = createNoisePumpingSuppressor({
    sampleRate,
    kneeRms: options?.kneeRms ?? 0.0025,
    floorGain: options?.floorGain ?? 0.2,
  });

  const useHighPass = Number.isFinite(highPassHz) && highPassHz > 0 && highPassHz < sampleRate * 0.45;
  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a1 = 0;
  let a2 = 0;

  if (useHighPass) {
    const w0 = (2 * Math.PI * highPassHz) / sampleRate;
    const cosw0 = Math.cos(w0);
    const alpha = Math.sin(w0) / Math.SQRT2;
    const a0 = 1 + alpha;
    b0 = (1 + cosw0) / 2 / a0;
    b1 = -(1 + cosw0) / a0;
    b2 = b0;
    a1 = (-2 * cosw0) / a0;
    a2 = (1 - alpha) / a0;
  }

  let z1 = 0;
  let z2 = 0;

  return {
    processBase64(pcmBase64: string): string {
      if (!pcmBase64) return pcmBase64;

      const bytes = decodeBase64Bytes(pcmBase64);
      const sampleCount = Math.floor(bytes.byteLength / 2);
      if (sampleCount === 0) return pcmBase64;

      const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
      const samples = new Float32Array(sampleCount);
      for (let i = 0; i < sampleCount; i += 1) {
        const s = view.getInt16(i * 2, true);
        samples[i] = s < 0 ? s / 32768 : s / 32767;
      }

      if (useHighPass) {
        for (let i = 0; i < sampleCount; i += 1) {
          const x = samples[i];
          const y = b0 * x + z1;
          z1 = b1 * x - a1 * y + z2;
          z2 = b2 * x - a2 * y;
          samples[i] = y;
        }
      }

      const processed = expander.processChunk(samples);
      const outBytes = new Uint8Array(sampleCount * 2);
      const outView = new DataView(outBytes.buffer);
      for (let i = 0; i < sampleCount; i += 1) {
        const clamped = Math.max(-1, Math.min(1, processed[i]));
        const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
        outView.setInt16(i * 2, Math.max(-32768, Math.min(32767, int16)), true);
      }

      return encodeBytesBase64(outBytes);
    },
    reset(): void {
      z1 = 0;
      z2 = 0;
      expander.reset();
    },
  };
}
