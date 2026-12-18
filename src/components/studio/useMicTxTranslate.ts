'use client';

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useGeminiLive, type LiveTranscriptEvent } from '@/hooks/useGeminiLive';
import type { GlossaryEntry } from '@/lib/customGlossary';
import { attachDirectPcmStream } from '@/lib/directPcmStream';
import type { DomainPresetId } from '@/lib/domainPresets';
import {
  GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE,
  toGeminiLiveTranslateLanguageCode,
} from '@/lib/geminiModels';
import { getCurrentUiLang, getLanguageDisplayLabel, isKoreanUi } from '@/lib/studioI18n';
import { SUPPORTED_LANGUAGES } from '@/lib/stt';
import { buildLiveTranslateInstruction } from './liveInstructions';

export type MicTxState = 'idle' | 'connecting' | 'transmitting' | 'error';

export function useMicTxTranslate({
  getMicStream,
  ensureMicCapture,
  rxSpeakingUntilRef,
  onTranscript,
  onMissingAuth,
}: {
  getMicStream: () => MediaStream | null;
  ensureMicCapture: (micDeviceId: string) => Promise<void>;
  rxSpeakingUntilRef?: MutableRefObject<number>;
  onTranscript?: (ev: LiveTranscriptEvent & { speaker: 'tx'; speakerLabel?: string }) => void;
  onMissingAuth: () => void;
}) {
  const txGeminiLive = useGeminiLive();
  const {
    connect,
    disconnect,
    disableCustomTTS,
    sendAudioChunk,
    sendAudioStreamEnd,
    setMonitorOutput,
    setTranscriptCallback,
    rotateEphemeralToken,
  } = txGeminiLive;

  const [txState, setTxState] = useState<MicTxState>('idle');
  const [txError, setTxError] = useState<string | null>(null);
  const [previewInEarphone, setPreviewState] = useState(false);
  const previewInEarphoneRef = useRef(false);
  const hasVirtualMicRef = useRef(false);
  const targetLangLabelRef = useRef('');

  const stopStreamRef = useRef<(() => void) | null>(null);
  const startedRef = useRef(false);
  const generation = useRef(0);
  const wasReadyRef = useRef(false);
  const onTranscriptRef = useRef(onTranscript);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  useEffect(() => {
    setTranscriptCallback((ev) => {
      onTranscriptRef.current?.({
        ...ev,
        turnId: `tx-${ev.turnId}`,
        speaker: 'tx',
        speakerLabel: targetLangLabelRef.current
          ? isKoreanUi()
            ? `${targetLangLabelRef.current} 송출`
            : `${targetLangLabelRef.current} Outbound`
          : isKoreanUi()
            ? '회의방 송출'
            : 'Outbound Mic',
      });
    });
    return () => {
      setTranscriptCallback(null);
    };
  }, [setTranscriptCallback]);

  const stop = useCallback(
    (message?: string, nextState: MicTxState = 'idle') => {
      generation.current++;
      startedRef.current = false;
      wasReadyRef.current = false;
      stopStreamRef.current?.();
      stopStreamRef.current = null;
      disconnect();
      disableCustomTTS();
      setTxState(nextState);
      setTxError(message ?? null);
    },
    [disconnect, disableCustomTTS]
  );

  const setPreviewInEarphone = useCallback(
    (enabled: boolean) => {
      previewInEarphoneRef.current = enabled;
      setPreviewState(enabled);
      const effectiveMonitor = hasVirtualMicRef.current ? enabled : true;
      setMonitorOutput(effectiveMonitor);
    },
    [setMonitorOutput]
  );

  // WS 상태 변화 감지 → ready 시 마이크 무손실 100ms 스트리밍 시작
  useEffect(() => {
    if (!startedRef.current) return;

    if (txGeminiLive.state === 'ready' && !stopStreamRef.current) {
      wasReadyRef.current = true;
      const micStream = getMicStream();
      if (!micStream) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        stop(
          isKoreanUi()
            ? '마이크 스트림이 비활성 상태입니다. 마이크 장치를 확인해 주세요.'
            : 'Microphone stream is inactive. Please check your mic device.',
          'error'
        );
        return;
      }

      let cancelled = false;
      stopStreamRef.current = () => {
        cancelled = true;
      };
      attachDirectPcmStream(
        micStream,
        {
          onAudioChunk: (base64) => sendAudioChunk(base64, 16000),
          onStreamPause: () => sendAudioStreamEnd(),
        },
        {
          // 물리 마이크는 WebRTC AEC/NS(echoCancellation/noiseSuppression: true)가 이미 적용되므로
          // 이중 노이즈 게이트로 자음·배음을 깎지 않고(suppressNoisePumping: false) 원음을 보존한다.
          idleRmsThreshold: 0.0014,
          maxTrailingSilentFrames: 25,
          warmupDropChunks: 1,
          highPassHz: 70,
          suppressNoisePumping: false,
          ...(rxSpeakingUntilRef
            ? { duckWhileRef: rxSpeakingUntilRef, duckedRmsThreshold: 0.014 }
            : {}),
        }
      )
        .then((cleanup) => {
          if (cancelled) {
            cleanup();
            return;
          }
          stopStreamRef.current = cleanup;
          setTxState('transmitting');
          setTxError(null);
        })
        .catch((err: Error) => {
          stopStreamRef.current = null;
          stop(
            isKoreanUi()
              ? `마이크 스트리밍 시작 실패: ${err.message}`
              : `Failed to start mic stream: ${err.message}`,
            'error'
          );
        });
    }

    if (txGeminiLive.state === 'error') {
      const msg = txGeminiLive.error ?? GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE;
      startedRef.current = false;
      wasReadyRef.current = false;
      stopStreamRef.current?.();
      stopStreamRef.current = null;
      disconnect();
      setTxState('error');
      setTxError(msg);
    }

    if (txGeminiLive.state === 'disconnected' && wasReadyRef.current) {
      startedRef.current = false;
      wasReadyRef.current = false;
      stopStreamRef.current?.();
      stopStreamRef.current = null;
      setTxState('idle');
      setTxError(
        isKoreanUi()
          ? '내 말 통역 송출 연결이 종료되었습니다.'
          : 'Outbound mic translation connection closed.'
      );
    }
  }, [
    txGeminiLive.state,
    txGeminiLive.error,
    getMicStream,
    rxSpeakingUntilRef,
    sendAudioChunk,
    sendAudioStreamEnd,
    disconnect,
    stop,
  ]);

  useEffect(() => {
    return () => {
      generation.current++;
      stopStreamRef.current?.();
      stopStreamRef.current = null;
      disconnect();
    };
  }, [disconnect]);

  async function start({
    apiKey,
    ephemeralToken,
    model,
    sysLang,
    txVoice,
    micDeviceId,
    earphoneDeviceId,
    virtualMicDeviceId,
    domainPreset,
    customGlossary,
  }: {
    apiKey?: string;
    ephemeralToken?: string;
    model?: string;
    sysLang: string;
    txVoice: string;
    micDeviceId: string;
    earphoneDeviceId: string;
    virtualMicDeviceId?: string;
    domainPreset?: DomainPresetId;
    customGlossary?: readonly GlossaryEntry[];
  }): Promise<boolean> {
    if (!apiKey && !ephemeralToken) {
      setTxError(
        isKoreanUi()
          ? 'Gemini API 키 또는 시간 이용권이 필요합니다.'
          : 'A Gemini API key or active Time Pass balance is required.'
      );
      onMissingAuth();
      return false;
    }

    const attempt = ++generation.current;
    try {
      await ensureMicCapture(micDeviceId);
      if (attempt !== generation.current) return false;
    } catch (err) {
      if (attempt !== generation.current) return false;
      const msg = err instanceof Error ? err.message : isKoreanUi() ? '마이크 캡처 실패' : 'Mic capture failed';
      setTxState('error');
      setTxError(
        isKoreanUi()
          ? `${msg} — 마이크 장치를 확인해 주세요`
          : `${msg} — Please check your microphone device`
      );
      return false;
    }

    const hasVirtualMic = Boolean(virtualMicDeviceId && virtualMicDeviceId !== 'default');
    hasVirtualMicRef.current = hasVirtualMic;

    const langEntry = SUPPORTED_LANGUAGES.find((l) => l.code === sysLang);
    targetLangLabelRef.current = getLanguageDisplayLabel(sysLang, getCurrentUiLang());
    const targetLangEnglish = langEntry?.englishName ?? 'English';
    const targetLanguageCode = toGeminiLiveTranslateLanguageCode(sysLang);
    const systemInstruction = buildLiveTranslateInstruction(
      targetLangEnglish,
      domainPreset,
      customGlossary
    );

    stopStreamRef.current?.();
    stopStreamRef.current = null;
    startedRef.current = true;
    wasReadyRef.current = false;
    setTxState('connecting');
    setTxError(null);
    disableCustomTTS();

    const muteLocalOutput = hasVirtualMic ? !previewInEarphoneRef.current : false;

    try {
      await connect({
        apiKey,
        ephemeralToken,
        model,
        voiceName: txVoice,
        outputDeviceId: earphoneDeviceId,
        virtualMicDeviceId: hasVirtualMic ? virtualMicDeviceId : undefined,
        muteLocalOutput,
        inputSampleRate: 16000,
        translationTargetLanguageCode: targetLanguageCode,
        ...(systemInstruction ? { systemInstruction } : {}),
      });
      return attempt === generation.current;
    } catch (err) {
      if (attempt !== generation.current) return false;
      startedRef.current = false;
      wasReadyRef.current = false;
      setTxState('error');
      setTxError(err instanceof Error ? err.message : isKoreanUi() ? '연결 실패' : 'Connection failed');
      return false;
    }
  }

  return {
    txState,
    txError,
    txWarning: txGeminiLive.txError,
    previewInEarphone,
    setPreviewInEarphone,
    isRunning: () => startedRef.current,
    rotateEphemeralToken,
    start,
    stop: () => stop(undefined, 'idle'),
  };
}
