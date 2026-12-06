/**
 * voiceSelfTestAudio.ts — 5초 복제 음성 셀프 테스트 오디오 수집기 & DSP 후처리
 *
 * CommonJS 단위 테스트(`voiceSelfTestAudio.test.mjs`) 호환을 위해 경로 별칭(@/) 없이 작성합니다.
 */

export type TurnAudioCollector = {
  pushChunk: (samples: Float32Array) => void;
  onInterrupted: () => void;
  onTurnComplete: () => void;
  reset: () => void;
  hasAudio: () => boolean;
  consumeCombined: () => Float32Array;
};

export function concatFloat32Arrays(chunks: readonly Float32Array[]): Float32Array {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.length;
  }
  const combined = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.length;
  }
  return combined;
}

/**
 * Gemini Live Turn 오디오 수집기:
 * - `interrupted` 수신 시 현재 미확정 턴의 초기 보코더 파편만 폐기하고 이전 확정 턴은 보존합니다.
 * - `turnComplete` 수신 시 현재 턴 청크를 확정 버퍼로 커밋합니다.
 */
export function createTurnAudioCollector(): TurnAudioCollector {
  let completedChunks: Float32Array[] = [];
  let currentTurnChunks: Float32Array[] = [];

  return {
    pushChunk(samples: Float32Array): void {
      if (samples.length > 0) {
        currentTurnChunks.push(samples);
      }
    },
    onInterrupted(): void {
      currentTurnChunks = [];
    },
    onTurnComplete(): void {
      if (currentTurnChunks.length > 0) {
        completedChunks.push(...currentTurnChunks);
        currentTurnChunks = [];
      }
    },
    reset(): void {
      completedChunks = [];
      currentTurnChunks = [];
    },
    hasAudio(): boolean {
      return completedChunks.length > 0 || currentTurnChunks.length > 0;
    },
    consumeCombined(): Float32Array {
      const combined = concatFloat32Arrays([...completedChunks, ...currentTurnChunks]);
      completedChunks = [];
      currentTurnChunks = [];
      return combined;
    },
  };
}

/**
 * Gemini 24kHz PCM16 재생 전 클릭·DC·초반 미세 험 노이즈 정리:
 * 1. DC 오프셋 제거
 * 2. 초반 최대 120ms 구간 내 무음/미세 잡음(|x| < 0.0025) 트리밍 (15ms 프리마진 유지)
 * 3. 앞·뒤 18ms Raised-Cosine 페이드 인/아웃 적용 및 [-1, 1] 클램프
 */
export function polishSelfTestPcm(samples: Float32Array, sampleRate: number): Float32Array {
  if (samples.length === 0) {
    return new Float32Array(0);
  }

  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 24000;

  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    sum += samples[i];
  }
  const mean = sum / samples.length;

  const dcRemoved = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    dcRemoved[i] = samples[i] - mean;
  }

  const maxTrimSamples = Math.min(Math.floor(rate * 0.12), Math.max(0, dcRemoved.length - 1));
  const preMarginSamples = Math.floor(rate * 0.015);
  const threshold = 0.0025;

  let firstActiveIdx = -1;
  for (let i = 0; i < maxTrimSamples; i += 1) {
    if (Math.abs(dcRemoved[i]) >= threshold) {
      firstActiveIdx = i;
      break;
    }
  }

  const trimStart =
    firstActiveIdx >= 0
      ? Math.max(0, firstActiveIdx - preMarginSamples)
      : maxTrimSamples < dcRemoved.length && dcRemoved.length > rate * 0.25
        ? Math.max(0, maxTrimSamples - preMarginSamples)
        : 0;

  const out = trimStart > 0 ? dcRemoved.slice(trimStart) : dcRemoved;
  if (out.length === 0) {
    return new Float32Array(0);
  }

  const fadeTarget = Math.max(1, Math.floor(rate * 0.018));
  const fadeSamples = Math.min(fadeTarget, Math.floor(out.length / 2));

  if (fadeSamples > 1) {
    for (let i = 0; i < fadeSamples; i += 1) {
      const gainIn = 0.5 * (1 - Math.cos((Math.PI * i) / (fadeSamples - 1)));
      out[i] *= gainIn;

      const tailIdx = out.length - 1 - i;
      const gainOut = 0.5 * (1 - Math.cos((Math.PI * i) / (fadeSamples - 1)));
      out[tailIdx] *= gainOut;
    }
  } else if (fadeSamples === 1) {
    out[0] = 0;
    out[out.length - 1] = 0;
  }

  for (let i = 0; i < out.length; i += 1) {
    if (out[i] > 1) out[i] = 1;
    else if (out[i] < -1) out[i] = -1;
  }

  return out;
}
