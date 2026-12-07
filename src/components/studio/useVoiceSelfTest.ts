'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isPhysicalOutputDevice, isVirtualAudioDevice } from '@/lib/audioDeviceBinding';
import type { GlossaryEntry } from '@/lib/customGlossary';
import { attachDirectPcmStream, float32ToPcm16LeBase64 } from '@/lib/directPcmStream';
import type { DomainPresetId } from '@/lib/domainPresets';
import {
  buildLiveSetupMessage,
  buildLiveWebSocketUrl,
  createLiveMessageProcessor,
  type LiveServerMessage,
} from '@/lib/geminiLiveProtocol';
import {
  GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE,
  toGeminiLiveTranslateLanguageCode,
} from '@/lib/geminiModels';
import { isKoreanUi } from '@/lib/studioI18n';
import { SUPPORTED_LANGUAGES } from '@/lib/stt';
import { createTurnAudioCollector, polishSelfTestPcm } from '@/lib/voiceSelfTestAudio';
import { buildLiveTranslateInstruction } from './liveInstructions';

export type VoiceSelfTestState =
  | 'idle'
  | 'connecting'
  | 'recording'
  | 'synthesizing'
  | 'playing'
  | 'ready'
  | 'error';

const SELF_TEST_DURATION_MS = 5000;
const FLUSH_SILENCE_B64 = float32ToPcm16LeBase64(new Float32Array(1600));

type AudioContextWithSink = AudioContext & {
  setSinkId?: (id: string) => Promise<void>;
};

function decodePcm16Base64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const view = new DataView(bytes.buffer, 0, sampleCount * 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    const s = view.getInt16(i * 2, true);
    out[i] = s < 0 ? s / 32768 : s / 32767;
  }
  return out;
}

async function resolveSafePhysicalSinkId(requestedId: string): Promise<string | undefined> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const outputs = all.filter((d) => d.kind === 'audiooutput');
    if (!requestedId || requestedId === 'default' || requestedId === 'communications') {
      const physical = outputs.find(isPhysicalOutputDevice);
      if (physical) return physical.deviceId;
      const hasVirtual = outputs.some(isVirtualAudioDevice);
      const defaultDev = outputs.find((d) => d.deviceId === 'default');
      if (!hasVirtual && (!defaultDev || !isVirtualAudioDevice(defaultDev))) {
        return undefined;
      }
      return undefined;
    }
    const chosen = outputs.find((d) => d.deviceId === requestedId);
    if (chosen && isVirtualAudioDevice(chosen)) {
      const fallbackPhysical = outputs.find(isPhysicalOutputDevice);
      return fallbackPhysical?.deviceId;
    }
    return requestedId;
  } catch {
    return requestedId && requestedId !== 'default' && requestedId !== 'communications'
      ? requestedId
      : undefined;
  }
}

export function useVoiceSelfTest() {
  const [state, setState] = useState<VoiceSelfTestState>('idle');
  const [remainingMs, setRemainingMs] = useState(SELF_TEST_DURATION_MS);
  const [sourceText, setSourceText] = useState('');
  const [translatedText, setTranslatedText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const runSeqRef = useRef(0);
  const stateRef = useRef<VoiceSelfTestState>('idle');
  const wsRef = useRef<WebSocket | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const stopPcmStreamRef = useRef<(() => void) | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const flushTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const chunkIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hardDeadlineRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playbackCtxRef = useRef<AudioContextWithSink | null>(null);
  const playbackSourceRef = useRef<AudioBufferSourceNode | null>(null);

  const audioCollectorRef = useRef(createTurnAudioCollector());
  const outputSampleRateRef = useRef<number>(24000);
  const audioResultRef = useRef<Float32Array | null>(null);
  const earphoneDeviceIdRef = useRef<string>('default');
  const sessionReleaseRef = useRef<(() => void) | null>(null);

  const setSyncedState = useCallback((next: VoiceSelfTestState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const releaseManagedSessionOnce = useCallback(() => {
    const fn = sessionReleaseRef.current;
    sessionReleaseRef.current = null;
    fn?.();
  }, []);

  const stopPlaybackOnly = useCallback(() => {
    if (playbackSourceRef.current) {
      try {
        playbackSourceRef.current.onended = null;
        playbackSourceRef.current.stop();
        playbackSourceRef.current.disconnect();
      } catch {
        /* ignore */
      }
      playbackSourceRef.current = null;
    }
  }, []);

  const clearTimers = useCallback(() => {
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (flushTimerRef.current) {
      clearInterval(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    if (chunkIdleTimerRef.current) {
      clearTimeout(chunkIdleTimerRef.current);
      chunkIdleTimerRef.current = null;
    }
    if (hardDeadlineRef.current) {
      clearTimeout(hardDeadlineRef.current);
      hardDeadlineRef.current = null;
    }
  }, []);

  const teardownCaptureAndSocket = useCallback(() => {
    clearTimers();
    stopPcmStreamRef.current?.();
    stopPcmStreamRef.current = null;
    micStreamRef.current?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        /* ignore */
      }
    });
    micStreamRef.current = null;
    if (wsRef.current) {
      try {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onerror = null;
        wsRef.current.onclose = null;
        wsRef.current.close(1000, 'self-test finished');
      } catch {
        /* ignore */
      }
      wsRef.current = null;
    }
    releaseManagedSessionOnce();
  }, [clearTimers, releaseManagedSessionOnce]);

  const playBufferedResult = useCallback(async (seq: number) => {
    const samples = audioResultRef.current;
    if (!samples || samples.length === 0) {
      setSyncedState('error');
      setError(
        isKoreanUi()
          ? '인식된 음성이 없습니다. 마이크 가까이에서 한 문장 말씀해 주세요.'
          : 'No voice detected. Please speak a sentence closer to your microphone.'
      );
      return;
    }

    stopPlaybackOnly();
    try {
      if (!playbackCtxRef.current || playbackCtxRef.current.state === 'closed') {
        playbackCtxRef.current = new AudioContext({ latencyHint: 'interactive' }) as AudioContextWithSink;
      }
      const ctx = playbackCtxRef.current;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (runSeqRef.current !== seq) return;

      const sinkId = await resolveSafePhysicalSinkId(earphoneDeviceIdRef.current);
      if (runSeqRef.current !== seq) return;
      if (sinkId && typeof ctx.setSinkId === 'function') {
        await ctx.setSinkId(sinkId).catch(() => {});
      }
      if (runSeqRef.current !== seq) return;

      const buffer = ctx.createBuffer(1, samples.length, outputSampleRateRef.current || 24000);
      buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);

      const source = ctx.createBufferSource();
      source.buffer = buffer;

      // 실사용 방송 마스터링 체인과 동일한 톤(70Hz HPF + 3.4kHz 명료도 + 11.2kHz 스무딩)으로 재생
      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = 70;
      highpass.Q.value = Math.SQRT1_2;

      const peaking = ctx.createBiquadFilter();
      peaking.type = 'peaking';
      peaking.frequency.value = 3400;
      peaking.Q.value = 0.9;
      peaking.gain.value = 2.0;

      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 11200;
      lowpass.Q.value = Math.SQRT1_2;

      source.connect(highpass);
      highpass.connect(peaking);
      peaking.connect(lowpass);
      lowpass.connect(ctx.destination);

      playbackSourceRef.current = source;
      setSyncedState('playing');
      source.onended = () => {
        try {
          highpass.disconnect();
          peaking.disconnect();
          lowpass.disconnect();
        } catch {
          /* ignore */
        }
        if (playbackSourceRef.current === source) {
          playbackSourceRef.current = null;
        }
        if (runSeqRef.current === seq && stateRef.current === 'playing') {
          setSyncedState('ready');
        }
      };
      source.start(ctx.currentTime + 0.06);
    } catch (err) {
      if (runSeqRef.current !== seq) return;
      setSyncedState('error');
      setError(
        err instanceof Error
          ? isKoreanUi()
            ? `재생 오류: ${err.message}`
            : `Playback error: ${err.message}`
          : isKoreanUi()
            ? '음성 재생에 실패했습니다.'
            : 'Audio playback failed.'
      );
    }
  }, [setSyncedState, stopPlaybackOnly]);

  const finalizeAndPlay = useCallback((seq: number) => {
    if (runSeqRef.current !== seq) return;
    if (stateRef.current !== 'synthesizing' && stateRef.current !== 'recording') return;

    teardownCaptureAndSocket();
    const rawCombined = audioCollectorRef.current.consumeCombined();
    const combined = polishSelfTestPcm(rawCombined, outputSampleRateRef.current || 24000);
    if (combined.length === 0) {
      audioResultRef.current = null;
      setSyncedState('error');
      setError(
        isKoreanUi()
          ? '인식된 음성이 없습니다. 마이크 가까이에서 한 문장 말씀해 주세요.'
          : 'No voice detected. Please speak a sentence closer to your microphone.'
      );
      return;
    }

    audioResultRef.current = combined;
    void playBufferedResult(seq);
  }, [playBufferedResult, setSyncedState, teardownCaptureAndSocket]);

  const enterSynthesizingPhase = useCallback((seq: number) => {
    if (runSeqRef.current !== seq || stateRef.current !== 'recording') return;

    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setRemainingMs(0);

    // 1. 마이크를 먼저 완전히 종료해 스피커-마이크 피드백을 원천 차단
    stopPcmStreamRef.current?.();
    stopPcmStreamRef.current = null;
    micStreamRef.current?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        /* ignore */
      }
    });
    micStreamRef.current = null;

    setSyncedState('synthesizing');

    // 2. 실시간(100ms) 무음 프레임으로 자연스럽게 말끝을 플러시한 뒤 audioStreamEnd 전송
    const ws = wsRef.current;
    let sent = 0;
    const sendSilenceFrame = () => {
      if (runSeqRef.current !== seq || !ws || ws.readyState !== WebSocket.OPEN) {
        if (flushTimerRef.current) {
          clearInterval(flushTimerRef.current);
          flushTimerRef.current = null;
        }
        return;
      }
      ws.send(
        JSON.stringify({
          realtimeInput: {
            audio: {
              data: FLUSH_SILENCE_B64,
              mimeType: 'audio/pcm;rate=16000',
            },
          },
        })
      );
      sent += 1;
      if (sent >= 8) {
        if (flushTimerRef.current) {
          clearInterval(flushTimerRef.current);
          flushTimerRef.current = null;
        }
        try {
          ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
        } catch {
          /* ignore */
        }
      }
    };
    sendSilenceFrame();
    flushTimerRef.current = setInterval(sendSilenceFrame, 100);

    // 이미 확정/수신 청크를 다 받은 상태일 수도 있으므로 짧은 무응답 타이머 + 최종 하드 타임아웃 예약
    if (audioCollectorRef.current.hasAudio()) {
      chunkIdleTimerRef.current = setTimeout(() => finalizeAndPlay(seq), 850);
    }
    hardDeadlineRef.current = setTimeout(() => finalizeAndPlay(seq), 3600);
  }, [finalizeAndPlay, setSyncedState]);

  const startTest = useCallback(
    async ({
      apiKey,
      ephemeralToken,
      model,
      sysLang,
      txVoice,
      micDeviceId,
      earphoneDeviceId,
      domainPreset,
      customGlossary,
      onSessionRelease,
    }: {
      apiKey?: string;
      ephemeralToken?: string;
      model?: string;
      sysLang: string;
      txVoice: string;
      micDeviceId: string;
      earphoneDeviceId: string;
      domainPreset?: DomainPresetId;
      customGlossary?: readonly GlossaryEntry[];
      onSessionRelease?: () => void;
    }) => {
      runSeqRef.current += 1;
      const seq = runSeqRef.current;

      stopPlaybackOnly();
      teardownCaptureAndSocket();
      audioCollectorRef.current.reset();
      outputSampleRateRef.current = 24000;
      audioResultRef.current = null;
      earphoneDeviceIdRef.current = earphoneDeviceId || 'default';
      sessionReleaseRef.current = onSessionRelease ?? null;

      setRemainingMs(SELF_TEST_DURATION_MS);
      setSourceText('');
      setTranslatedText('');
      setError(null);
      setSyncedState('connecting');

      // 재생 AudioContext & setSinkId 사전 워밍업 (Windows WASAPI/USB 엔드포인트 클럭 선잠금)
      try {
        if (!playbackCtxRef.current || playbackCtxRef.current.state === 'closed') {
          playbackCtxRef.current = new AudioContext({ latencyHint: 'interactive' }) as AudioContextWithSink;
        }
        const warmCtx = playbackCtxRef.current;
        if (warmCtx.state === 'suspended') {
          await warmCtx.resume().catch(() => {});
        }
        const warmSinkId = await resolveSafePhysicalSinkId(earphoneDeviceIdRef.current);
        if (warmSinkId && typeof warmCtx.setSinkId === 'function') {
          await warmCtx.setSinkId(warmSinkId).catch(() => {});
        }
      } catch {
        /* fallback on playback */
      }
      if (runSeqRef.current !== seq) {
        releaseManagedSessionOnce();
        return;
      }

      let wsUrl: string;
      try {
        wsUrl = buildLiveWebSocketUrl({ apiKey, ephemeralToken });
      } catch (err) {
        releaseManagedSessionOnce();
        setSyncedState('error');
        setError(err instanceof Error ? err.message : GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE);
        return;
      }

      const hasExactMic = Boolean(
        micDeviceId && micDeviceId !== 'default' && micDeviceId !== 'communications'
      );
      let micStream: MediaStream;
      try {
        // 5초 셀프 테스트는 녹음 중 재생이 없으므로 WebRTC AEC/AGC/NS 및 스테레오 합성을 끄고
        // 모노 원음을 보존해 auto 목소리 복제의 기계음·이중 DSP 울림을 방지
        const cleanConstraints: MediaTrackConstraints = {
          channelCount: { ideal: 1 },
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          sampleRate: { ideal: 16000 },
          ...(hasExactMic ? { deviceId: { exact: micDeviceId } } : {}),
        };
        try {
          micStream = await navigator.mediaDevices.getUserMedia({ audio: cleanConstraints });
        } catch {
          micStream = await navigator.mediaDevices.getUserMedia({
            audio: hasExactMic ? { deviceId: { exact: micDeviceId } } : true,
          });
        }
      } catch (err) {
        releaseManagedSessionOnce();
        setSyncedState('error');
        setError(
          err instanceof Error
            ? isKoreanUi()
              ? `마이크 연결 실패: ${err.message}`
              : `Mic connection failed: ${err.message}`
            : isKoreanUi()
              ? '마이크 권한 또는 장치를 확인해 주세요.'
              : 'Please check microphone permissions or device settings.'
        );
        return;
      }

      if (runSeqRef.current !== seq) {
        micStream.getTracks().forEach((t) => t.stop());
        releaseManagedSessionOnce();
        return;
      }
      micStreamRef.current = micStream;

      const langEntry = SUPPORTED_LANGUAGES.find((l) => l.code === sysLang);
      const targetLangEnglish = langEntry?.englishName ?? 'English';
      const targetLanguageCode = toGeminiLiveTranslateLanguageCode(sysLang);
      const systemInstruction = buildLiveTranslateInstruction(
        targetLangEnglish,
        domainPreset,
        customGlossary
      );

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      const processor = createLiveMessageProcessor(`selftest-${seq}`);
      const completedSources: string[] = [];
      const completedTranslated: string[] = [];

      const handleServerMessage = (raw: string) => {
        if (runSeqRef.current !== seq) return;
        let parsed: LiveServerMessage;
        try {
          parsed = JSON.parse(raw) as LiveServerMessage;
        } catch {
          return;
        }

        const dispatch = processor.processMessage(parsed);

        if (dispatch.setupComplete) {
          setSyncedState('recording');
          const deadline = Date.now() + SELF_TEST_DURATION_MS;
          setRemainingMs(SELF_TEST_DURATION_MS);

          countdownTimerRef.current = setInterval(() => {
            if (runSeqRef.current !== seq) return;
            const left = Math.max(0, deadline - Date.now());
            setRemainingMs(left);
            if (left <= 0) {
              enterSynthesizingPhase(seq);
            }
          }, 100);

          void attachDirectPcmStream(
            micStream,
            {
              onAudioChunk: (b64) => {
                if (runSeqRef.current !== seq || ws.readyState !== WebSocket.OPEN) return;
                ws.send(
                  JSON.stringify({
                    realtimeInput: {
                      audio: { data: b64, mimeType: 'audio/pcm;rate=16000' },
                    },
                  })
                );
              },
            },
            {
              // 300ms 마이크 오픈 팝/잡음 스킵 + 85Hz 고역통과 + 저에너지 배경소음 차단 → 깔끔한 음색 복제
              idleRmsThreshold: 0.0008,
              maxTrailingSilentFrames: 60,
              warmupDropChunks: 3,
              highPassHz: 85,
            }
          )
            .then((cleanup) => {
              if (runSeqRef.current !== seq || stateRef.current !== 'recording') {
                cleanup();
                return;
              }
              stopPcmStreamRef.current = cleanup;
            })
            .catch((err) => {
              if (runSeqRef.current !== seq) return;
              teardownCaptureAndSocket();
              setSyncedState('error');
              setError(
                err instanceof Error
                  ? err.message
                  : isKoreanUi()
                    ? '마이크 스트리밍에 실패했습니다.'
                    : 'Failed to stream microphone audio.'
              );
            });
          return;
        }

        if (dispatch.interrupted) {
          audioCollectorRef.current.onInterrupted();
          if (chunkIdleTimerRef.current) {
            clearTimeout(chunkIdleTimerRef.current);
            chunkIdleTimerRef.current = null;
          }
          setSourceText(completedSources.join(' '));
          setTranslatedText(completedTranslated.join(' '));
          return;
        }

        if (dispatch.audioSampleRate) {
          outputSampleRateRef.current = dispatch.audioSampleRate;
        }

        if (dispatch.audioChunks.length > 0) {
          for (const b64 of dispatch.audioChunks) {
            const decoded = decodePcm16Base64ToFloat32(b64);
            if (decoded.length > 0) {
              audioCollectorRef.current.pushChunk(decoded);
            }
          }
          if (stateRef.current === 'synthesizing') {
            if (chunkIdleTimerRef.current) clearTimeout(chunkIdleTimerRef.current);
            chunkIdleTimerRef.current = setTimeout(() => finalizeAndPlay(seq), 850);
          }
        }

        if (dispatch.transcriptEvent) {
          const ev = dispatch.transcriptEvent;
          if (ev.isFinal) {
            if (ev.sourceText) completedSources.push(ev.sourceText);
            if (ev.translatedText) completedTranslated.push(ev.translatedText);
            setSourceText(completedSources.join(' '));
            setTranslatedText(completedTranslated.join(' '));
          } else {
            setSourceText([...completedSources, ev.sourceText].filter(Boolean).join(' '));
            setTranslatedText([...completedTranslated, ev.translatedText].filter(Boolean).join(' '));
          }
        }

        if (dispatch.turnComplete) {
          audioCollectorRef.current.onTurnComplete();
          if (stateRef.current === 'synthesizing' && audioCollectorRef.current.hasAudio()) {
            if (chunkIdleTimerRef.current) clearTimeout(chunkIdleTimerRef.current);
            chunkIdleTimerRef.current = setTimeout(() => finalizeAndPlay(seq), 250);
          }
        }
      };

      ws.onopen = () => {
        if (runSeqRef.current !== seq) return;
        const setupMsg = buildLiveSetupMessage({
          model,
          voiceName: txVoice,
          translationTargetLanguageCode: targetLanguageCode,
          ...(systemInstruction ? { systemInstruction } : {}),
        });
        ws.send(JSON.stringify(setupMsg));
      };

      ws.onmessage = (ev) => {
        if (runSeqRef.current !== seq) return;
        if (typeof ev.data === 'string') {
          handleServerMessage(ev.data);
        } else if (ev.data instanceof Blob) {
          void ev.data.text().then((txt) => {
            if (runSeqRef.current === seq) handleServerMessage(txt);
          }).catch(() => {});
        }
      };

      ws.onerror = () => {
        if (runSeqRef.current !== seq) return;
        teardownCaptureAndSocket();
        setSyncedState('error');
        setError(GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE);
      };

      ws.onclose = (ev) => {
        if (runSeqRef.current !== seq) return;
        wsRef.current = null;
        if (stateRef.current === 'connecting') {
          teardownCaptureAndSocket();
          setSyncedState('error');
          setError(`${GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE} [${ev.code}]`);
        } else if (stateRef.current === 'synthesizing' && audioCollectorRef.current.hasAudio()) {
          finalizeAndPlay(seq);
        }
      };
    },
    [
      enterSynthesizingPhase,
      finalizeAndPlay,
      releaseManagedSessionOnce,
      setSyncedState,
      stopPlaybackOnly,
      teardownCaptureAndSocket,
    ]
  );

  const finishEarly = useCallback(() => {
    enterSynthesizingPhase(runSeqRef.current);
  }, [enterSynthesizingPhase]);

  const replay = useCallback(() => {
    if (!audioResultRef.current || audioResultRef.current.length === 0) return;
    void playBufferedResult(runSeqRef.current);
  }, [playBufferedResult]);

  const stopPlayback = useCallback(() => {
    stopPlaybackOnly();
    if (audioResultRef.current && audioResultRef.current.length > 0) {
      setSyncedState('ready');
    } else {
      setSyncedState('idle');
    }
  }, [setSyncedState, stopPlaybackOnly]);

  const dismiss = useCallback(() => {
    runSeqRef.current += 1;
    stopPlaybackOnly();
    teardownCaptureAndSocket();
    audioCollectorRef.current.reset();
    audioResultRef.current = null;
    setSourceText('');
    setTranslatedText('');
    setError(null);
    setSyncedState('idle');
  }, [setSyncedState, stopPlaybackOnly, teardownCaptureAndSocket]);

  useEffect(() => {
    return () => {
      runSeqRef.current += 1;
      stopPlaybackOnly();
      teardownCaptureAndSocket();
      playbackCtxRef.current?.close().catch(() => {});
      playbackCtxRef.current = null;
    };
  }, [stopPlaybackOnly, teardownCaptureAndSocket]);

  return {
    state,
    remainingMs,
    sourceText,
    translatedText,
    error,
    startTest,
    finishEarly,
    replay,
    stopPlayback,
    dismiss,
  };
}
