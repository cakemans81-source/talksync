'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { useAudioRouter } from '@/hooks/useAudioRouter';
import { useGeminiLive, type LiveTranscriptEvent } from '@/hooks/useGeminiLive';
import type { GlossaryEntry } from '@/lib/customGlossary';
import type { DomainPresetId } from '@/lib/domainPresets';
import {
  GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE,
  toGeminiLiveTranslateLanguageCode,
} from '@/lib/geminiModels';
import { SUPPORTED_LANGUAGES } from '@/lib/stt';
import { VAD_SPEED_PRESETS, type VADSpeed } from './constants';
import { buildLiveTranslateInstruction } from './liveInstructions';

type StartVADWeb = ReturnType<typeof useAudioRouter>['startVADWeb'];

export type MicTxState = 'idle' | 'connecting' | 'transmitting' | 'error';

export function useMicTxTranslate({
  startVADWeb,
  ensureMicCapture,
  vadSpeed,
  onTranscript,
  onMissingAuth,
}: {
  startVADWeb: StartVADWeb;
  ensureMicCapture: (micDeviceId: string) => Promise<void>;
  vadSpeed: VADSpeed;
  onTranscript?: (ev: LiveTranscriptEvent & { speaker: 'tx'; speakerLabel?: string }) => void;
  onMissingAuth: () => void;
}) {
  const txGeminiLive = useGeminiLive();
  const {
    connect,
    disconnect,
    disableCustomTTS,
    sendAudioChunk,
    setMonitorOutput,
    setTranscriptCallback,
    rotateEphemeralToken,
    muteUntilRef,
  } = txGeminiLive;

  const [txState, setTxState] = useState<MicTxState>('idle');
  const [txError, setTxError] = useState<string | null>(null);
  const [previewInEarphone, setPreviewState] = useState(false);
  const previewInEarphoneRef = useRef(false);
  const hasVirtualMicRef = useRef(false);
  const targetLangLabelRef = useRef('');

  const stopVadRef = useRef<(() => void) | null>(null);
  const startedRef = useRef(false);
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
          ? `${targetLangLabelRef.current} 송출`
          : '회의방 송출',
      });
    });
    return () => {
      setTranscriptCallback(null);
    };
  }, [setTranscriptCallback]);

  const stop = useCallback(
    (message?: string, nextState: MicTxState = 'idle') => {
      startedRef.current = false;
      wasReadyRef.current = false;
      stopVadRef.current?.();
      stopVadRef.current = null;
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

  // WS 상태 변화 감지 → ready 시 마이크 VAD 시작
  useEffect(() => {
    if (!startedRef.current) return;

    if (txGeminiLive.state === 'ready' && !stopVadRef.current) {
      wasReadyRef.current = true;
      stopVadRef.current = () => {};
      startVADWeb(
        'mic',
        {
          onSpeechStart: () => {},
          onSpeechFrame: (base64) => {
            sendAudioChunk(base64, 16000);
          },
          onSpeechEnd: () => {},
          onVADFallback: (reason) => {
            setTxError(`VAD 폴백 동작 중 (${reason})`);
          },
        },
        {
          muteUntilRef,
          streamMode: 'speech',
          ...VAD_SPEED_PRESETS[vadSpeed],
        }
      )
        .then((cleanup) => {
          stopVadRef.current = cleanup;
          setTxState('transmitting');
          setTxError(null);
        })
        .catch((err: Error) => {
          stopVadRef.current = null;
          stop(`마이크 VAD 시작 실패: ${err.message}`, 'error');
        });
    }

    if (txGeminiLive.state === 'error') {
      const msg = txGeminiLive.error ?? GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE;
      startedRef.current = false;
      wasReadyRef.current = false;
      stopVadRef.current?.();
      stopVadRef.current = null;
      disconnect();
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTxState('error');
      setTxError(msg);
    }

    if (txGeminiLive.state === 'disconnected' && wasReadyRef.current) {
      startedRef.current = false;
      wasReadyRef.current = false;
      stopVadRef.current?.();
      stopVadRef.current = null;
      setTxState('idle');
      setTxError('내 말 통역 송출 연결이 종료되었습니다.');
    }
  }, [
    txGeminiLive.state,
    txGeminiLive.error,
    startVADWeb,
    sendAudioChunk,
    muteUntilRef,
    vadSpeed,
    disconnect,
    stop,
  ]);

  // 언마운트 정리
  useEffect(() => {
    return () => {
      stopVadRef.current?.();
      stopVadRef.current = null;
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
      setTxError('Gemini API 키 또는 시간 이용권이 필요합니다.');
      onMissingAuth();
      return false;
    }

    try {
      await ensureMicCapture(micDeviceId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '마이크 캡처 실패';
      setTxState('error');
      setTxError(`${msg} — 마이크 장치를 확인해 주세요`);
      return false;
    }

    const hasVirtualMic = Boolean(virtualMicDeviceId && virtualMicDeviceId !== 'default');
    hasVirtualMicRef.current = hasVirtualMic;

    const targetLangLabel = SUPPORTED_LANGUAGES.find((l) => l.code === sysLang)?.label ?? sysLang;
    targetLangLabelRef.current = targetLangLabel;
    const targetLanguageCode = toGeminiLiveTranslateLanguageCode(sysLang);
    const systemInstruction = buildLiveTranslateInstruction(
      targetLangLabel,
      domainPreset,
      customGlossary
    );

    stopVadRef.current?.();
    stopVadRef.current = null;
    startedRef.current = true;
    wasReadyRef.current = false;
    setTxState('connecting');
    setTxError(null);
    disableCustomTTS();

    // 가상 마이크가 없으면 내 이어폰/스피커로 통역 음성을 들으며 즉시 검증/대면 통역 가능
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
        systemInstruction,
      });
      return true;
    } catch (err) {
      startedRef.current = false;
      wasReadyRef.current = false;
      setTxState('error');
      setTxError(err instanceof Error ? `연결 실패: ${err.message}` : '연결 실패');
      return false;
    }
  }

  return {
    txState,
    txError,
    txWarning: txGeminiLive.txError,
    previewInEarphone,
    setPreviewInEarphone,
    rotateEphemeralToken,
    isRunning: () => startedRef.current,
    start,
    stop: () => stop(undefined, 'idle'),
  };
}
