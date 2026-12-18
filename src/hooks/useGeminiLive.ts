'use client';

/**
 * useGeminiLive.ts — Gemini Multimodal Live API 양방향 WebSocket 훅
 *
 * 데이터 흐름:
 *   [시스템 오디오] → VAD(onSpeechEnd) → sendAudioChunk() → [WS → Gemini]
 *                                                                    ↓
 *   [이어폰 재생] ← scheduleAudioChunk() ← [WS ← serverContent.modelTurn]
 *
 * AEC 게이트:
 *   muteUntilRef → attachVAD({ muteUntilRef }) 에 주입
 *   → Gemini 응답 재생 중 VAD 콜백 억제 → 에코 루프(Howling) 차단
 */

import { useRef, useCallback, useState, useEffect } from 'react';
import { WavAccumulator } from '@/lib/wavExporter';
import {
  isDeviceMatchingDefaultAlias,
  isVirtualAudioDevice,
  selectPreferredPhysicalDevice,
} from '@/lib/audioDeviceBinding';
import {
  GEMINI_LIVE_TRANSLATE_DISPLAY_NAME,
  GEMINI_LIVE_TRANSLATE_MODEL,
  GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE,
} from '@/lib/geminiModels';
import {
  LIVE_INITIAL_JITTER_BUFFER_SEC,
  LIVE_MAX_AUDIO_BACKLOG_SEC,
  applyBurstStartSoftFadeIn,
  computeChunkScheduleTiming,
  trimExcessSilenceForCatchup,
} from '@/lib/liveAudioDsp';
import {
  buildLiveSetupMessage,
  buildLiveWebSocketUrl,
  createHandoverAudioBuffer,
  createLiveMessageProcessor,
  type LiveServerMessage,
  type LiveTranscriptEvent,
} from '@/lib/geminiLiveProtocol';

export type { LiveTranscriptEvent } from '@/lib/geminiLiveProtocol';

/** TalkSync Tx setSinkId 실패 시 txError 메시지 */
const GEMINI_LIVE_TX_SINK_FAILED_MESSAGE =
  '회의방 송출 장치(TalkSync Virtual Microphone) 연결 실패 — 상대방에게 번역 음성이 전달되지 않습니다';

/** Gemini Live Translate API 기본 출력 PCM 샘플레이트 */
const DEFAULT_OUTPUT_SAMPLE_RATE = 24000;

type PendingWorkletChunk = {
  samples: Float32Array;
  sampleRate: number;
};

type ContextPlaybackPipeline = {
  input: AudioNode;
  nodes: AudioNode[];
  workletNode: AudioWorkletNode | null;
  workletFailed: boolean;
  initPromise: Promise<void> | null;
  pendingChunks: PendingWorkletChunk[];
  pendingFlush: boolean;
};

const playbackPipelines = new WeakMap<AudioContext, ContextPlaybackPipeline>();

function buildBroadcastMasteringChain(ctx: AudioContext): {
  input: AudioNode;
  nodes: AudioNode[];
} {
  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 65;
  highpass.Q.value = Math.SQRT1_2;

  // Anti-aliasing / metallic harmonic smoothing near 24kHz Nyquist
  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 11500;
  lowpass.Q.value = Math.SQRT1_2;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 12;
  compressor.ratio.value = 1.8;
  compressor.attack.value = 0.006;
  compressor.release.value = 0.18;

  const makeup = ctx.createGain();
  makeup.gain.value = 1.08;

  highpass.connect(lowpass);
  lowpass.connect(compressor);
  compressor.connect(makeup);
  makeup.connect(ctx.destination);

  return {
    input: highpass,
    nodes: [highpass, lowpass, compressor, makeup],
  };
}

function getOrCreatePlaybackPipeline(
  ctx: AudioContext,
  fallbackSources?: Set<AudioBufferSourceNode>,
  fallbackTimelineRef?: { current: number }
): ContextPlaybackPipeline {
  const existing = playbackPipelines.get(ctx);
  if (existing) {
    return existing;
  }

  const chain = buildBroadcastMasteringChain(ctx);
  const pipeline: ContextPlaybackPipeline = {
    input: chain.input,
    nodes: chain.nodes,
    workletNode: null,
    workletFailed: false,
    initPromise: null,
    pendingChunks: [],
    pendingFlush: false,
  };
  playbackPipelines.set(ctx, pipeline);

  if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') {
    pipeline.workletFailed = true;
    return pipeline;
  }

  pipeline.initPromise = ctx.audioWorklet
    .addModule('/pcm-playback-worklet.js')
    .then(() => {
      if (ctx.state === 'closed') return;
      const node = new AudioWorkletNode(ctx, 'talksync-pcm-playback', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      node.connect(pipeline.input);
      pipeline.workletNode = node;

      if (pipeline.pendingChunks.length > 0) {
        const queued = pipeline.pendingChunks.splice(0, pipeline.pendingChunks.length);
        for (const item of queued) {
          const copy = new Float32Array(item.samples);
          node.port.postMessage(
            {
              type: 'push',
              samples: copy,
              sampleRate: item.sampleRate,
              prebufferSamples: Math.round(item.sampleRate * LIVE_INITIAL_JITTER_BUFFER_SEC),
            },
            [copy.buffer]
          );
        }
      }
      if (pipeline.pendingFlush) {
        pipeline.pendingFlush = false;
        node.port.postMessage({ type: 'flush' });
      }
    })
    .catch((err) => {
      console.warn('[GeminiLive] AudioWorklet playback fallback:', err);
      pipeline.workletFailed = true;
      pipeline.pendingFlush = false;
      const queued = pipeline.pendingChunks.splice(0, pipeline.pendingChunks.length);
      if (fallbackSources && fallbackTimelineRef && ctx.state !== 'closed') {
        for (const item of queued) {
          scheduleFallbackBufferOnPipeline(
            ctx,
            pipeline.input,
            item.samples,
            item.sampleRate,
            fallbackTimelineRef,
            fallbackSources
          );
        }
      }
    });

  return pipeline;
}

function stopScheduledSources(
  sources: Set<AudioBufferSourceNode>,
  timelineRef: { current: number },
  ctx: AudioContext | null
): void {
  if (ctx) {
    const pipeline = playbackPipelines.get(ctx);
    if (pipeline) {
      pipeline.pendingChunks.length = 0;
      pipeline.pendingFlush = false;
      if (pipeline.workletNode) {
        try {
          pipeline.workletNode.port.postMessage({ type: 'clear' });
        } catch {
          /* ignore */
        }
      }
    }
  }
  for (const src of sources) {
    try {
      src.stop();
      src.disconnect();
    } catch {
      /* already ended */
    }
  }
  sources.clear();
  timelineRef.current = ctx && ctx.state !== 'closed' ? ctx.currentTime : 0;
}

function flushPlaybackPipeline(ctx: AudioContext | null): void {
  if (!ctx || ctx.state === 'closed') return;
  const pipeline = playbackPipelines.get(ctx);
  if (!pipeline) return;
  if (pipeline.workletNode) {
    try {
      pipeline.workletNode.port.postMessage({ type: 'flush' });
    } catch {
      /* ignore */
    }
  } else if (!pipeline.workletFailed) {
    pipeline.pendingFlush = true;
  }
}

function scheduleFallbackBufferOnPipeline(
  ctx: AudioContext,
  destinationInput: AudioNode,
  float32: Float32Array,
  sampleRate: number,
  timelineRef: { current: number },
  sources: Set<AudioBufferSourceNode>
): number {
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }

  const timing = computeChunkScheduleTiming({
    currentTime: ctx.currentTime,
    nextPlayTime: timelineRef.current,
    initialJitterSec: LIVE_INITIAL_JITTER_BUFFER_SEC,
    maxBacklogSec: LIVE_MAX_AUDIO_BACKLOG_SEC,
  });
  if (timing.resetBacklog) {
    stopScheduledSources(sources, timelineRef, ctx);
  }

  const samplesToPlay = timing.isBurstStart
    ? applyBurstStartSoftFadeIn(float32, sampleRate)
    : float32;

  const audioBuffer = ctx.createBuffer(1, samplesToPlay.length, sampleRate);
  audioBuffer.copyToChannel(samplesToPlay as Float32Array<ArrayBuffer>, 0);

  const source = ctx.createBufferSource();
  source.buffer = audioBuffer;
  source.playbackRate.value = timing.rate;
  source.connect(destinationInput);

  sources.add(source);
  source.onended = () => {
    sources.delete(source);
  };

  source.start(timing.startAt);
  timelineRef.current = timing.startAt + audioBuffer.duration / timing.rate;
  return Math.max(0, timelineRef.current - ctx.currentTime) * 1000;
}

function scheduleBufferOnContext(
  ctx: AudioContext,
  float32: Float32Array,
  sampleRate: number,
  timelineRef: { current: number },
  sources: Set<AudioBufferSourceNode>
): number {
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }

  const pipeline = getOrCreatePlaybackPipeline(ctx, sources, timelineRef);
  const now = ctx.currentTime;
  const candidateStart = timelineRef.current <= now ? now + LIVE_INITIAL_JITTER_BUFFER_SEC : timelineRef.current;
  let backlogSec = Math.max(0, candidateStart - now);

  if (backlogSec > LIVE_MAX_AUDIO_BACKLOG_SEC) {
    stopScheduledSources(sources, timelineRef, ctx);
    backlogSec = LIVE_INITIAL_JITTER_BUFFER_SEC;
  }

  const samplesToPlay = trimExcessSilenceForCatchup(float32, sampleRate, backlogSec);
  if (samplesToPlay.length === 0) {
    return Math.max(0, timelineRef.current - ctx.currentTime) * 1000;
  }

  if (pipeline.workletFailed) {
    return scheduleFallbackBufferOnPipeline(
      ctx,
      pipeline.input,
      samplesToPlay,
      sampleRate,
      timelineRef,
      sources
    );
  }

  const baseStart = timelineRef.current <= now ? now + LIVE_INITIAL_JITTER_BUFFER_SEC : timelineRef.current;
  timelineRef.current = baseStart + samplesToPlay.length / sampleRate;

  const copy = new Float32Array(samplesToPlay);
  if (pipeline.workletNode) {
    pipeline.workletNode.port.postMessage(
      {
        type: 'push',
        samples: copy,
        sampleRate,
        prebufferSamples: Math.round(sampleRate * LIVE_INITIAL_JITTER_BUFFER_SEC),
      },
      [copy.buffer]
    );
  } else {
    if (pipeline.pendingChunks.length >= 60) {
      pipeline.pendingChunks.shift();
    }
    pipeline.pendingChunks.push({ samples: copy, sampleRate });
  }

  return Math.max(0, timelineRef.current - ctx.currentTime) * 1000;
}

// ─────────────────────────────────────────────────────────────────────────────
// 타입 정의
// ─────────────────────────────────────────────────────────────────────────────

export type GeminiLiveState = 'disconnected' | 'connecting' | 'ready' | 'error';

export type GeminiLiveConfig = {
  /** Gemini API 키 (ephemeralToken 미사용 시 필수) */
  apiKey?: string;
  /** 백엔드 발급 단기 Ephemeral Token (우선 사용) */
  ephemeralToken?: string;
  /**
   * Gemini Live Translate 지원 모델
   * 기본: GEMINI_LIVE_TRANSLATE_MODEL
   */
  model?: string;
  /**
   * 시스템 지침 — 번역 톤·용어·화자 맥락 정의
   */
  systemInstruction?: string;
  /**
   * Gemini Live Translate 전용 출력 언어 코드.
   * Raw WebSocket setup.generationConfig.translationConfig.targetLanguageCode로 전달한다.
   */
  translationTargetLanguageCode?: string;
  /**
   * 입력 음성이 이미 타겟 언어일 때 그대로 에코할지 여부 (기본: false)
   */
  echoTargetLanguage?: boolean;
  /**
   * 응답 음성 프리셋
   * 지원: 'Aoede' | 'Puck' | 'Charon' | 'Fenrir' | 'Kore' | 'Zephyr'
   * 기본: 'Aoede'
   */
  voiceName?: string;
  /**
   * 이어폰/스피커 출력 장치 ID (AudioContext.setSinkId, Chrome 110+)
   * useAudioRouter의 earphoneDeviceId 값을 전달
   */
  outputDeviceId?: string;
  pinPhysicalOutput?: boolean;
  /**
   * TalkSync 가상 마이크 출력 장치 ID — Discord/Teams 전달용
   * earphone 과 동시에 PCM 재생 (setSinkId 라우팅)
   */
  virtualMicDeviceId?: string;
  /**
   * true: 이어폰(로컬) 출력 차단 — TalkSync Tx 전용 세션에 사용
   * 내 마이크 번역이 이어폰으로 역류하는 메아리 현상 방지
   * 기본: false
   */
  muteLocalOutput?: boolean;
  /**
   * 입력 오디오 샘플레이트 (systemAudioCapture.ts는 16000Hz 고정)
   * 기본: 16000
   */
  inputSampleRate?: number;
};

// AudioContext + setSinkId 확장 타입 (Chrome 110+)
type AudioContextWithSink = AudioContext & {
  setSinkId?: (id: string) => Promise<void>;
};

// ─────────────────────────────────────────────────────────────────────────────
// PCM 변환 유틸리티
// ─────────────────────────────────────────────────────────────────────────────

/**
 * base64(Int16 LE PCM) → Float32Array [-1, 1]
 * Gemini 서버 응답 오디오 디코딩에 사용
 */
function base64PcmToFloat32(base64: string): Float32Array {
  const binaryStr = atob(base64);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const int16 = new Int16Array(bytes.buffer, 0, sampleCount);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = int16[i] / (int16[i] < 0 ? 32768 : 32767);
  }
  return float32;
}

/** 이미 연결(중)인 세션과 다른 config로 connect()가 호출되면 경고 (세션은 유지, 키 값은 출력하지 않음) */
function warnIfConfigDiffers(current: GeminiLiveConfig | null, next: GeminiLiveConfig) {
  if (!current) return;
  const keys = new Set([...Object.keys(current), ...Object.keys(next)] as Array<keyof GeminiLiveConfig>);
  // muteLocalOutput / ephemeralToken 은 런타임 변경 가능하므로 비교에서 제외
  keys.delete('muteLocalOutput');
  keys.delete('ephemeralToken');
  const differs = [...keys].filter((k) => current[k] !== next[k]);
  if (differs.length > 0) {
    console.warn(
      '[GeminiLive] connect() 무시 — 이미 연결(중)인 세션의 설정을 유지합니다. 다른 키:',
      differs.join(', '),
      '— 설정을 바꾸려면 disconnect() 후 connect() 하세요.'
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// useGeminiLive Hook
// ─────────────────────────────────────────────────────────────────────────────

export function useGeminiLive() {
  const wsRef = useRef<WebSocket | null>(null);
  const ctxRef = useRef<AudioContextWithSink | null>(null);

  // 다음 청크를 재생할 AudioContext 타임라인 포인터 (초 단위)
  // 이전 청크 종료 시각에 새 청크를 이어 붙여 갭 없는 연속 재생 보장
  const nextPlayTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  // TalkSync Tx AudioContext + 재생 타임라인
  const vbCtxRef = useRef<AudioContextWithSink | null>(null);
  const nextVbPlayTimeRef = useRef<number>(0);
  const activeVbSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  /**
   * AEC 게이트 Ref ─ attachVAD({ muteUntilRef }) 에 그대로 주입
   *
   * Gemini 응답 오디오 재생 예상 종료 시각(ms)을 저장.
   * Date.now() < muteUntilRef.current 이면 VAD onSpeechEnd 억제
   * → TTS/응답 오디오가 VAD → Gemini → 재생으로 되먹임되는 Howling 차단
   */
  const muteUntilRef = useRef<number>(0);

  const configRef = useRef<GeminiLiveConfig | null>(null);
  // 자동 재연결 & GoAway 세션 핸드오버 제어
  const reconnectCountRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handoverPendingRef = useRef(false);
  const sessionResumptionHandleRef = useRef<string | null>(null);
  const intentionalDisconnectRef = useRef(false); // 의도적 종료 플래그
  // 재연결 타이머가 최신 connect를 호출하기 위한 Ref (자기 참조 회피)
  const resumeConnectRef = useRef<((config: GeminiLiveConfig) => Promise<void>) | null>(null);
  // keepalive ping 타이머
  const keepaliveTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // connect() 세대 카운터 — disconnect()/새 connect() 시 증가.
  // await 도중 세대가 바뀌면 진행 중이던 connect는 소켓을 만들지 않고 종료한다.
  const connectSeqRef = useRef(0);
  // 진행 중인 connect() Promise — 중복 호출 시 같은 Promise를 반환 (소켓 이중 생성 방지)
  const connectPromiseRef = useRef<Promise<void> | null>(null);
  // BidiGenerateContentSetupComplete 수신 전에는 realtimeInput 전송 금지
  const setupReadyRef = useRef<boolean>(false);
  // 5분 토큰 교체 / GoAway 핸드오버 중 오디오 드롭 방지 링 버퍼 (~3초)
  const handoverBufferRef = useRef(createHandoverAudioBuffer(75));

  const earphoneSinkReadyRef = useRef<boolean>(true);

  // ── 자막 추출 Refs ────────────────────────────────────────
  const onSubtitleRef = useRef<((text: string) => void) | null>(null);
  const onTranscriptRef = useRef<((ev: LiveTranscriptEvent) => void) | null>(null);

  // ── 커스텀 TTS 모드 제어 Refs ─────────────────────────────────
  // enableCustomTTS() 호출 시 true → serverContent 수신 시 PCM 재생 차단, 텍스트 수집
  const customTtsModeRef = useRef<boolean>(false);
  const onTranscriptReadyRef = useRef<((text: string) => void) | null>(null);

  // ── WAV 자동 저장 Refs ────────────────────────────────────
  // enableWavExport() 호출 시 true → 모든 PCM 청크를 누적 → turnComplete 시 flush
  const wavExportEnabledRef = useRef<boolean>(false);
  // Output PCM 녹음용 어큐뮬레이터 (Gemini → 이어폰 방향)
  const wavAccRef = useRef<WavAccumulator | null>(null);
  // Input PCM 녹음용 어큐뮬레이터 (마이크 → Gemini 방향)
  const wavInputAccRef = useRef<WavAccumulator | null>(null);

  const [state, setState] = useState<GeminiLiveState>('disconnected');
  const [error, setError] = useState<string | null>(null);
  // TalkSync Tx(회의방 송출) 실패 — 세션은 'ready'로 계속되지만 상대방에게 번역 음성이 전달되지 않음
  const [txError, setTxError] = useState<string | null>(null);

  // ── AudioContext 지연 초기화 ────────────────────────────────
  // 브라우저 AutoPlay 정책: 사용자 제스처(버튼 클릭) 이후에만 생성 가능
  const getCtx = useCallback(async (outputDeviceId?: string): Promise<AudioContextWithSink> => {
    if (!ctxRef.current || ctxRef.current.state === 'closed') {
      ctxRef.current = new AudioContext({ latencyHint: 'interactive' }) as AudioContextWithSink;
    }
    if (ctxRef.current.state === 'suspended') await ctxRef.current.resume();

    earphoneSinkReadyRef.current = true;

    let targetSinkId = outputDeviceId;

    // 만약 outputDeviceId가 'default' 또는 'communications'인 경우 물리 장치로 자동 매핑 시도
    if (targetSinkId === 'default' || targetSinkId === 'communications' || !targetSinkId) {
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        const outputs = all.filter((d) => d.kind === 'audiooutput');
        const defaultOut = outputs.find((d) => d.deviceId === 'default');
        const physicalOutput = selectPreferredPhysicalDevice(outputs, 'audiooutput');
        if (physicalOutput) {
          if (isDeviceMatchingDefaultAlias(physicalOutput, defaultOut)) {
            // OS default가 이미 동일 물리 스피커이므로 setSinkId 우회를 생략해 Chromium WebRTC AEC를 살린다
            targetSinkId = undefined;
          } else {
            targetSinkId = physicalOutput.deviceId;
            console.log('[GeminiLive] outputDeviceId가 default이므로 물리 장치 자동 대체:', physicalOutput.label);
          }
        } else {
          const hasAnyVirtualOut = outputs.some(isVirtualAudioDevice);
          if (!hasAnyVirtualOut && (!defaultOut || !isVirtualAudioDevice(defaultOut))) {
            // 가상 오디오 드라이버 미설치(또는 default alias만 노출) 환경 → OS 기본 물리 출력 허용
            targetSinkId = undefined;
          } else {
            console.error('[GeminiLive] [누수 방쇄] 물리 출력 장치를 찾을 수 없어 이어폰 출력을 차단합니다.');
            earphoneSinkReadyRef.current = false;
          }
        }
      } catch (e) {
        console.error('[GeminiLive] 장치 스캔 오류 및 출력 차단:', e);
        earphoneSinkReadyRef.current = false;
      }
    } else {
      // 지정된 장치가 가상 디바이스인지 검증하여 차단 (이미 OS 기본 물리 장치와 같으면 setSinkId 생략해 AEC 유지)
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        const outputs = all.filter((d) => d.kind === 'audiooutput');
        const defaultOut = outputs.find((d) => d.deviceId === 'default');
        const currentDevice = outputs.find((d) => d.deviceId === targetSinkId);
        if (currentDevice && isVirtualAudioDevice(currentDevice)) {
          console.error('[GeminiLive] [누수 방쇄] 가상 장치로의 이어폰 출력이 감지되어 차단합니다:', currentDevice.label);
          earphoneSinkReadyRef.current = false;
        } else if (configRef.current?.pinPhysicalOutput) {
          if (!currentDevice || !ctxRef.current.setSinkId) earphoneSinkReadyRef.current = false;
        } else if (isDeviceMatchingDefaultAlias(currentDevice, defaultOut)) {
          targetSinkId = undefined;
        }
      } catch (e) {
        console.error('[GeminiLive] 장치 검증 오류:', e);
      }
    }

    if (earphoneSinkReadyRef.current && targetSinkId && typeof ctxRef.current.setSinkId === 'function') {
      try {
        await ctxRef.current.setSinkId(targetSinkId);
        console.log('[GeminiLive] 출력 장치 →', targetSinkId);
      } catch (e) {
        console.error('[GeminiLive] setSinkId 실패로 인해 재생이 차단되었습니다 (누수 방쇄):', e);
        earphoneSinkReadyRef.current = false;
      }
    }
    return ctxRef.current;
  }, []);

  const stopAllScheduledAudio = useCallback(() => {
    stopScheduledSources(activeSourcesRef.current, nextPlayTimeRef, ctxRef.current);
    stopScheduledSources(activeVbSourcesRef.current, nextVbPlayTimeRef, vbCtxRef.current);
    muteUntilRef.current = 0;
  }, []);

  // ── PCM 청크 스케줄 재생 ─────────────────────────────────────
  // 네이티브 샘플레이트 AudioContext + 130ms 지터 버퍼 + 발화 시작 8ms 소프트 페이드인 + 연속 발화 시 완만한 배속 따라잡기
  // 재생 잔여 시간 기반으로 muteUntilRef 갱신 → AEC 게이트 자동 연장
  const scheduleAudioChunk = useCallback((base64: string, sampleRate = DEFAULT_OUTPUT_SAMPLE_RATE) => {
    const float32 = base64PcmToFloat32(base64);
    if (float32.length === 0) return;

    // ── WAV 누적 (출력 스트림 레코딩) ─────────────────────────
    wavAccRef.current?.push(float32);

    // ── 이어폰 AudioContext ──────────────────────────────────
    const ctx = ctxRef.current;
    if (ctx && ctx.state !== 'closed' && !configRef.current?.muteLocalOutput && earphoneSinkReadyRef.current) {
      const remainingMs = scheduleBufferOnContext(
        ctx,
        float32,
        sampleRate,
        nextPlayTimeRef,
        activeSourcesRef.current
      );
      muteUntilRef.current = Date.now() + remainingMs + 300;
    }

    // ── TalkSync Tx AudioContext (이어폰과 동시 송출) ─────────
    const vbCtx = vbCtxRef.current;
    if (vbCtx && vbCtx.state !== 'closed') {
      scheduleBufferOnContext(
        vbCtx,
        float32,
        sampleRate,
        nextVbPlayTimeRef,
        activeVbSourcesRef.current
      );
    }
  }, []);

  // ── 서버 메시지 파싱 & 처리 ─────────────────────────────────
  const handleMessage = useCallback(
    (
      raw: string,
      processor: ReturnType<typeof createLiveMessageProcessor>,
      ws: WebSocket,
      isCurrent: () => boolean,
      onSetupComplete?: () => void
    ) => {
      let msg: LiveServerMessage;
      try {
        msg = JSON.parse(raw) as LiveServerMessage;
      } catch {
        return; // 파싱 불가 메시지 무시
      }

      const dispatch = processor.processMessage(msg);

      if (dispatch.resumptionHandle) {
        sessionResumptionHandleRef.current = dispatch.resumptionHandle;
      }

      if (dispatch.goAwayDelayMs !== undefined && !handoverTimerRef.current && !intentionalDisconnectRef.current) {
        console.log(`[GeminiLive] goAway 수신 — ${dispatch.goAwayDelayMs}ms 후 무중단 세션 전환 예약`);
        handoverTimerRef.current = setTimeout(() => {
          handoverTimerRef.current = null;
          if (!isCurrent() || intentionalDisconnectRef.current) return;
          handoverBufferRef.current.startBuffering();
          handoverPendingRef.current = true;
          ws.close(1000, 'goAway handover');
        }, dispatch.goAwayDelayMs);
      }

      // ── 1) setupComplete: 세션 준비 완료 ──────────────────
      if (dispatch.setupComplete) {
        console.log('[GeminiLive] setupComplete ✓ — 오디오 스트리밍 준비 완료');
        setupReadyRef.current = true;
        reconnectCountRef.current = 0; // 실제 세션 setup 완료 시점에만 재시도 카운터 초기화
        const bufferedChunks = handoverBufferRef.current.drain();
        if (bufferedChunks.length > 0 && ws.readyState === WebSocket.OPEN) {
          for (const chunk of bufferedChunks) {
            ws.send(
              JSON.stringify({
                realtimeInput: {
                  audio: {
                    data: chunk.base64,
                    mimeType: `audio/pcm;rate=${chunk.rate}`,
                  },
                },
              })
            );
          }
          console.log(`[GeminiLive] 핸드오버 버퍼 ${bufferedChunks.length}개 오디오 청크 무손실 재전송`);
        }
        onSetupComplete?.();
        setState('ready');
        return;
      }

      // ── 2) 응답 중단 (새 입력으로 덮어씌워짐) ─────────────
      if (dispatch.interrupted) {
        console.log('[GeminiLive] interrupted — 재생 타임라인 리셋');
        stopAllScheduledAudio();
        wavAccRef.current?.reset();
        return;
      }

      // ── 3) 오디오 출력 파트 재생 (초저지연 모드) ───────────
      if (!customTtsModeRef.current && dispatch.audioChunks.length > 0) {
        const chunkSampleRate = dispatch.audioSampleRate ?? DEFAULT_OUTPUT_SAMPLE_RATE;
        for (const chunk of dispatch.audioChunks) {
          scheduleAudioChunk(chunk, chunkSampleRate);
        }
      }

      // ── 4) 실시간/확정 자막 이벤트 ─────────────────────────
      if (dispatch.transcriptEvent) {
        onTranscriptRef.current?.(dispatch.transcriptEvent);
        if (dispatch.transcriptEvent.isFinal && dispatch.transcriptEvent.translatedText) {
          onSubtitleRef.current?.(dispatch.transcriptEvent.translatedText);
          if (customTtsModeRef.current) {
            onTranscriptReadyRef.current?.(dispatch.transcriptEvent.translatedText);
          }
        }
      }

      // ── 5) 턴 완료 처리 ────────────────────────────────────
      if (dispatch.turnComplete) {
        if (!customTtsModeRef.current) {
          flushPlaybackPipeline(ctxRef.current);
          flushPlaybackPipeline(vbCtxRef.current);
          const ctx = ctxRef.current;
          const hasScheduledAudio = ctx && nextPlayTimeRef.current > ctx.currentTime;
          if (!hasScheduledAudio) {
            muteUntilRef.current = 0;
          }
        }

        // WAV 자동 저장 (출력)
        if (wavExportEnabledRef.current && wavAccRef.current && !wavAccRef.current.isEmpty) {
          wavAccRef.current.flush({ minSamples: 2400 }).catch((e) =>
            console.warn('[GeminiLive] WAV flush 실패:', e)
          );
        }

        console.log('[GeminiLive] turnComplete');
      }
    },
    [scheduleAudioChunk, stopAllScheduledAudio]
  );

  // ── WebSocket 연결 & Setup 메시지 전송 ──────────────────────
  const connectImpl = useCallback(
    async (config: GeminiLiveConfig, seq: number) => {
      // 이 connect() 호출이 여전히 최신인지 (disconnect()/새 connect()로 무효화되지 않았는지)
      const isStale = () => connectSeqRef.current !== seq;

      configRef.current = config;
      setupReadyRef.current = false;
      setState('connecting');
      setError(null);
      setTxError(null);

      let wsUrl: string;
      try {
        wsUrl = buildLiveWebSocketUrl({
          apiKey: config.apiKey,
          ephemeralToken: config.ephemeralToken,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE;
        setError(msg);
        setState('error');
        throw e;
      }

      // 이어폰/로컬 AudioContext 미리 초기화 — TX가 가상 마이크 송출 전용 + 미리듣기 OFF이면 불필요한 AudioContext 생성 생략
      const hasVirtualTarget = Boolean(config.virtualMicDeviceId && config.virtualMicDeviceId !== 'default');
      if (!config.muteLocalOutput || !hasVirtualTarget) {
        const ctx = await getCtx(config.outputDeviceId);
        if (isStale()) return;
        const localPipeline = getOrCreatePlaybackPipeline(
          ctx,
          activeSourcesRef.current,
          nextPlayTimeRef
        );
        if (localPipeline.initPromise) {
          await localPipeline.initPromise;
        }
        if (isStale()) return;
        nextPlayTimeRef.current = ctx.currentTime;
      } else if (ctxRef.current) {
        ctxRef.current.close().catch(() => {});
        ctxRef.current = null;
        nextPlayTimeRef.current = 0;
      }

      // TalkSync Tx AudioContext 초기화 (2ch WDM 가상 케이블 언더런 방지용 playback 버퍼 + resume 전 setSinkId)
      if (config.virtualMicDeviceId && config.virtualMicDeviceId !== 'default') {
        if (!vbCtxRef.current || vbCtxRef.current.state === 'closed') {
          vbCtxRef.current = new AudioContext({ latencyHint: 'playback' }) as AudioContextWithSink;
        }
        const vbCtx = vbCtxRef.current;
        if (isStale()) return;
        let vbSinkOk = false;
        if (typeof vbCtx.setSinkId === 'function') {
          try {
            await vbCtx.setSinkId(config.virtualMicDeviceId);
            vbSinkOk = true;
            console.log('[GeminiLive] TalkSync Tx 출력 장치 →', config.virtualMicDeviceId);
          } catch (e) {
            console.error('[GeminiLive] TalkSync Tx setSinkId 실패 — Tx 출력 비활성화 (기본 출력 누수 방지):', e);
          }
        } else {
          console.error('[GeminiLive] setSinkId 미지원 — TalkSync Tx 출력 비활성화 (기본 출력 누수 방지)');
        }
        if (isStale()) return;
        if (vbSinkOk && vbCtx.state === 'suspended') {
          await vbCtx.resume();
        }
        if (isStale()) return;
        if (vbSinkOk) {
          const vbPipeline = getOrCreatePlaybackPipeline(
            vbCtx,
            activeVbSourcesRef.current,
            nextVbPlayTimeRef
          );
          if (vbPipeline.initPromise) {
            await vbPipeline.initPromise;
          }
          if (isStale()) return;
          nextVbPlayTimeRef.current = vbCtx.currentTime;
        } else {
          // setSinkId 실패 시 vbCtx는 시스템 기본 출력으로 재생되므로 사용하지 않는다.
          if (vbCtxRef.current === vbCtx) vbCtxRef.current = null;
          vbCtx.close().catch(() => {});
          setTxError(GEMINI_LIVE_TX_SINK_FAILED_MESSAGE);
        }
      } else if (vbCtxRef.current) {
        // 이번 세션은 Tx 출력이 없음 → 이전 세션의 Tx sink로 오디오가 흘러가지 않도록 정리
        vbCtxRef.current.close().catch(() => {});
        vbCtxRef.current = null;
        nextVbPlayTimeRef.current = 0;
      }

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      // 이 소켓이 여전히 현재 소켓인지 — 이전 소켓의 늦은 이벤트가 새 세션을 덮어쓰지 않도록
      const isCurrent = () => wsRef.current === ws;
      const processor = createLiveMessageProcessor(`turn-${seq}`);

      // onerror/onclose 중복 setState 방지
      let didError = false;
      // setupComplete 수신 여부 — WS handshake(onopen) 후 setup 거절 시 무한 재연결 방지
      let setupCompleted = false;

      ws.onopen = () => {
        if (!isCurrent()) return;

        if (handoverTimerRef.current) {
          clearTimeout(handoverTimerRef.current);
          handoverTimerRef.current = null;
        }

        const setupMsg = buildLiveSetupMessage({
          model: config.model,
          voiceName: config.voiceName,
          translationTargetLanguageCode: config.translationTargetLanguageCode,
          echoTargetLanguage: config.echoTargetLanguage,
          systemInstruction: config.systemInstruction,
          resumptionHandle: sessionResumptionHandleRef.current,
        });
        ws.send(JSON.stringify(setupMsg));
        console.log(`[GeminiLive] ${GEMINI_LIVE_TRANSLATE_DISPLAY_NAME} setup 전송 완료`);

        // Live API는 realtimeInput 오디오 스트림 자체가 세션 활동 신호다.
        if (keepaliveTimerRef.current) {
          clearInterval(keepaliveTimerRef.current);
          keepaliveTimerRef.current = null;
        }
      };

      ws.onmessage = (ev) => {
        if (!isCurrent()) return;
        const markSetupComplete = () => {
          setupCompleted = true;
        };
        // Gemini Live는 JSON string 또는 Blob으로 메시지를 전송할 수 있음
        if (typeof ev.data === 'string') {
          handleMessage(ev.data, processor, ws, isCurrent, markSetupComplete);
        } else if (ev.data instanceof Blob) {
          ev.data.text().then((text) => {
            if (isCurrent()) handleMessage(text, processor, ws, isCurrent, markSetupComplete);
          }).catch(() => {});
        }
      };

      ws.onerror = () => {
        if (!isCurrent()) return;
        didError = true;
        const msg = GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE;
        console.error('[GeminiLive]', msg);
        setError(msg);
      };

      ws.onclose = (ev) => {
        if (!isCurrent()) return;
        wsRef.current = null;
        setupReadyRef.current = false;
        if (keepaliveTimerRef.current) {
          clearInterval(keepaliveTimerRef.current);
          keepaliveTimerRef.current = null;
        }
        if (handoverTimerRef.current) {
          clearTimeout(handoverTimerRef.current);
          handoverTimerRef.current = null;
        }
        if (!didError) {
          console.log('[GeminiLive] 연결 종료:', ev.code, ev.reason || '정상 종료');
        }
        if (intentionalDisconnectRef.current) {
          intentionalDisconnectRef.current = false;
          handoverPendingRef.current = false;
          handoverBufferRef.current.stopAndClear();
          sessionResumptionHandleRef.current = null;
          setState('disconnected');
          return;
        }

        // GoAway 선제 핸드오버: 즉시 sessionResumption 핸들로 새 소켓 연결
        if (handoverPendingRef.current && configRef.current) {
          handoverPendingRef.current = false;
          setState('connecting');
          resumeConnectRef.current?.(configRef.current).catch((e) => {
            console.error('[GeminiLive] GoAway 핸드오버 재연결 실패:', e);
            handoverBufferRef.current.stopAndClear();
            setError(GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE);
            setState('error');
          });
          return;
        }

        // 예상치 못한 연결 끊김 → 자동 재연결 (setupComplete 이전 실패 / 치명적 정책·모델 오류 / 1회용 토큰 미복구 상태는 즉시 중단)
        const MAX_RETRIES = 3;
        const initialSetupFailed = !setupCompleted && reconnectCountRef.current === 0;
        const fatalCloseCode = ev.code === 1007 || ev.code === 1008;
        const cannotReuseEphemeral =
          Boolean(configRef.current?.ephemeralToken) && !sessionResumptionHandleRef.current;
        if (
          !initialSetupFailed &&
          !fatalCloseCode &&
          !cannotReuseEphemeral &&
          reconnectCountRef.current < MAX_RETRIES &&
          configRef.current
        ) {
          const delay = Math.pow(2, reconnectCountRef.current) * 1000; // 1s, 2s, 4s
          reconnectCountRef.current += 1;
          console.log(`[GeminiLive] ${delay / 1000}초 후 자동 재연결 시도 (${reconnectCountRef.current}/${MAX_RETRIES})`);
          setState('connecting');
          if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
          reconnectTimerRef.current = setTimeout(() => {
            reconnectTimerRef.current = null;
            if (configRef.current && !intentionalDisconnectRef.current) {
              resumeConnectRef.current?.(configRef.current).catch((e) =>
                console.error('[GeminiLive] 자동 재연결 실패:', e)
              );
            }
          }, delay);
        } else {
          reconnectCountRef.current = 0;
          sessionResumptionHandleRef.current = null;
          handoverBufferRef.current.stopAndClear();
          if (didError || ev.code !== 1000) {
            const reason = ev.reason ? ` (${ev.reason})` : '';
            const closeDetail = ev.code !== 1000 ? ` [close ${ev.code}${reason}]` : '';
            const msg = `${GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE}${closeDetail}`;
            console.error('[GeminiLive]', msg);
            setError(msg);
            setState('error');
          } else {
            setState('disconnected');
          }
        }
      };
    },
    [getCtx, handleMessage]
  );

  const startConnection = useCallback(
    (config: GeminiLiveConfig, preserveResumption: boolean): Promise<void> => {
      const existing = wsRef.current;
      if (
        existing &&
        (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)
      ) {
        warnIfConfigDiffers(configRef.current, config);
        return Promise.resolve();
      }
      if (connectPromiseRef.current) {
        warnIfConfigDiffers(configRef.current, config);
        return connectPromiseRef.current;
      }

      intentionalDisconnectRef.current = false;
      handoverPendingRef.current = false;
      if (!preserveResumption) {
        sessionResumptionHandleRef.current = null;
      }
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (handoverTimerRef.current) {
        clearTimeout(handoverTimerRef.current);
        handoverTimerRef.current = null;
      }

      connectSeqRef.current += 1;
      const seq = connectSeqRef.current;
      const promise = connectImpl(config, seq).finally(() => {
        if (connectPromiseRef.current === promise) connectPromiseRef.current = null;
      });
      connectPromiseRef.current = promise;
      return promise;
    },
    [connectImpl]
  );

  const connect = useCallback(
    (config: GeminiLiveConfig): Promise<void> => startConnection(config, false),
    [startConnection]
  );

  const resumeConnect = useCallback(
    (config: GeminiLiveConfig): Promise<void> => startConnection(config, true),
    [startConnection]
  );

  useEffect(() => {
    resumeConnectRef.current = resumeConnect;
  }, [resumeConnect]);

  // ── 오디오 청크 전송 ─────────────────────────────────────────
  const sendAudioChunk = useCallback((base64: string, inputSampleRate?: number) => {
    if (!base64) return;

    // ── WAV 누적 (입력 스트림 — 마이크 방향) ──────────────────
    if (wavExportEnabledRef.current && wavInputAccRef.current) {
      const binaryStr = atob(base64);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
      wavInputAccRef.current.pushInt16Bytes(bytes);
    }
    const rate = inputSampleRate ?? configRef.current?.inputSampleRate ?? 16000;
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !setupReadyRef.current) {
      if (handoverBufferRef.current.isBuffering()) {
        handoverBufferRef.current.push({ base64, rate });
      }
      return;
    }

    ws.send(
      JSON.stringify({
        realtimeInput: {
          audio: {
            data: base64,
            mimeType: `audio/pcm;rate=${rate}`,
          },
        },
      })
    );
  }, []);

  const sendAudioStreamEnd = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !setupReadyRef.current) return;
    ws.send(
      JSON.stringify({
        realtimeInput: {
          audioStreamEnd: true,
        },
      })
    );
  }, []);
  // ── 텍스트 턴 전송 (비-Live-Translate 모델 전용) ─────────────
  const sendTextTurn = useCallback((text: string) => {
    const activeModel = configRef.current?.model ?? GEMINI_LIVE_TRANSLATE_MODEL;
    if (activeModel.includes('live-translate')) {
      console.warn('[GeminiLive] sendTextTurn 무시 — Live Translate 모델은 오디오 입력만 지원합니다.');
      return;
    }
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text }] }],
          turnComplete: true,
        },
      })
    );
  }, []);

  // ── WAV Export 제어 ──────────────────────────────────────────
  const enableWavExport = useCallback((
    opts?: {
      outputPrefix?: string;
      inputPrefix?: string | null;
      inputSampleRate?: number;
    }
  ) => {
    wavExportEnabledRef.current = true;
    wavAccRef.current = new WavAccumulator(
      { sampleRate: DEFAULT_OUTPUT_SAMPLE_RATE, numChannels: 1, bitsPerSample: 16 },
      opts?.outputPrefix ?? 'TalkSync_통역'
    );
    if (opts?.inputPrefix !== null) {
      wavInputAccRef.current = new WavAccumulator(
        { sampleRate: opts?.inputSampleRate ?? 16000, numChannels: 1, bitsPerSample: 16 },
        opts?.inputPrefix ?? 'TalkSync_입력'
      );
    }
    console.log('[GeminiLive] WAV Export 활성화 — 턴 완료 시 자동 저장');
  }, []);

  const disableWavExport = useCallback(async () => {
    wavExportEnabledRef.current = false;
    const flushOut = wavAccRef.current?.flush({ minSamples: 2400 });
    const flushIn = wavInputAccRef.current?.flush({ minSamples: 1600 });
    await Promise.allSettled([flushOut, flushIn].filter(Boolean));
    wavAccRef.current = null;
    wavInputAccRef.current = null;
    console.log('[GeminiLive] WAV Export 비활성화');
  }, []);

  // ── 커스텀 TTS 모드 제어 ─────────────────────────────────────
  const enableCustomTTS = useCallback((onTranscriptReady: (text: string) => void) => {
    customTtsModeRef.current = true;
    onTranscriptReadyRef.current = onTranscriptReady;
    console.log('[GeminiLive] 프리미엄 모드 (커스텀 TTS) 활성화');
  }, []);

  const disableCustomTTS = useCallback(() => {
    customTtsModeRef.current = false;
    onTranscriptReadyRef.current = null;
    console.log('[GeminiLive] 초저지연 모드 (Gemini 네이티브 오디오) 활성화');
  }, []);

  const setMuteUntil = useCallback((ms: number) => {
    muteUntilRef.current = ms;
  }, []);

  // ── 연결 종료 ────────────────────────────────────────────────
  const disconnect = useCallback(() => {
    intentionalDisconnectRef.current = true;
    handoverPendingRef.current = false;
    handoverBufferRef.current.stopAndClear();
    setupReadyRef.current = false;
    sessionResumptionHandleRef.current = null;
    connectSeqRef.current += 1;
    connectPromiseRef.current = null;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (handoverTimerRef.current) {
      clearTimeout(handoverTimerRef.current);
      handoverTimerRef.current = null;
    }
    if (keepaliveTimerRef.current) {
      clearInterval(keepaliveTimerRef.current);
      keepaliveTimerRef.current = null;
    }
    const ws = wsRef.current;
    wsRef.current = null;
    ws?.close(1000, 'user disconnect');
    stopAllScheduledAudio();
    if (vbCtxRef.current) {
      vbCtxRef.current.close().catch(() => {});
      vbCtxRef.current = null;
    }
    if (ctxRef.current) {
      ctxRef.current.close().catch(() => {});
      ctxRef.current = null;
      nextPlayTimeRef.current = 0;
    }
    reconnectCountRef.current = 0;
    setTxError(null);
    if (wavExportEnabledRef.current) {
      wavAccRef.current?.flush({ minSamples: 2400 }).catch(() => {});
      wavInputAccRef.current?.flush({ minSamples: 1600 }).catch(() => {});
    }
    setState('disconnected');
  }, [stopAllScheduledAudio]);

  // ── 자막 콜백 등록/해제 ──────────────────────────────────────
  const setSubtitleCallback = useCallback((cb: ((text: string) => void) | null) => {
    onSubtitleRef.current = cb;
  }, []);

  const setTranscriptCallback = useCallback((cb: ((ev: LiveTranscriptEvent) => void) | null) => {
    onTranscriptRef.current = cb;
  }, []);

  // ── 런타임 Ephemeral Token 갱신 + 무중단 세션 핸드오버 ───────
  const rotateEphemeralToken = useCallback((nextToken: string) => {
    if (!nextToken) return;
    if (configRef.current) {
      configRef.current = { ...configRef.current, ephemeralToken: nextToken };
    }
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      handoverBufferRef.current.startBuffering();
      handoverPendingRef.current = true;
      ws.close(1000, 'token rotation handover');
    }
  }, []);

  // ── 런타임 이어폰 모니터링 토글 ──────────────────────────────
  const setMonitorOutput = useCallback((enabled: boolean) => {
    if (configRef.current) {
      configRef.current = { ...configRef.current, muteLocalOutput: !enabled };
    }
    if (enabled) {
      if (!ctxRef.current || ctxRef.current.state === 'closed') {
        void getCtx(configRef.current?.outputDeviceId);
      }
    } else {
      stopScheduledSources(activeSourcesRef.current, nextPlayTimeRef, ctxRef.current);
      muteUntilRef.current = 0;
    }
  }, [getCtx]);

  // ── 언마운트 정리 ────────────────────────────────────────────
  useEffect(() => {
    const headphoneSources = activeSourcesRef.current;
    const vbSources = activeVbSourcesRef.current;
    const handoverBuf = handoverBufferRef.current;
    return () => {
      intentionalDisconnectRef.current = true;
      handoverPendingRef.current = false;
      handoverBuf.stopAndClear();
      connectSeqRef.current += 1;
      connectPromiseRef.current = null;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (handoverTimerRef.current) clearTimeout(handoverTimerRef.current);
      if (keepaliveTimerRef.current) clearInterval(keepaliveTimerRef.current);
      for (const src of headphoneSources) {
        try {
          src.stop();
        } catch {
          /* ignore */
        }
      }
      for (const src of vbSources) {
        try {
          src.stop();
        } catch {
          /* ignore */
        }
      }
      headphoneSources.clear();
      vbSources.clear();
      wsRef.current?.close(1000, 'unmount');
      ctxRef.current?.close();
      vbCtxRef.current?.close();
    };
  }, []);

  return {
    state,
    error,
    txError,
    muteUntilRef,
    connect,
    disconnect,
    sendAudioChunk,
    sendAudioStreamEnd,
    sendTextTurn,
    enableCustomTTS,
    disableCustomTTS,
    setMuteUntil,
    setSubtitleCallback,
    setTranscriptCallback,
    setMonitorOutput,
    rotateEphemeralToken,
    enableWavExport,
    disableWavExport,
  };
}
