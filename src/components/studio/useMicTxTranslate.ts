'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useGeminiLive, type LiveTranscriptEvent } from '@/hooks/useGeminiLive';
import type { GlossaryEntry } from '@/lib/customGlossary';
import { attachDirectPcmStream } from '@/lib/directPcmStream';
import type { DomainPresetId } from '@/lib/domainPresets';
import {
  GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE,
  toGeminiLiveTranslateLanguageCode,
} from '@/lib/geminiModels';
import { SUPPORTED_LANGUAGES } from '@/lib/stt';
import { buildLiveTranslateInstruction } from './liveInstructions';

export type MicTxState = 'idle' | 'connecting' | 'transmitting' | 'error';

export function useMicTxTranslate({
  getMicStream,
  ensureMicCapture,
  onTranscript,
  onMissingAuth,
}: {
  getMicStream: () => MediaStream | null;
  ensureMicCapture: (micDeviceId: string) => Promise<void>;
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
    muteUntilRef,
  } = txGeminiLive;

  const [txState, setTxState] = useState<MicTxState>('idle');
  const [txError, setTxError] = useState<string | null>(null);
  const [previewInEarphone, setPreviewState] = useState(false);
  const previewInEarphoneRef = useRef(false);
  const hasVirtualMicRef = useRef(false);
  const targetLangLabelRef = useRef('');

  const stopStreamRef = useRef<(() => void) | null>(null);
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
        stop('마이크 스트림이 비활성 상태입니다. 마이크 장치를 확인해 주세요.', 'error');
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
          muteUntilRef,
          idleRmsThreshold: 0.001,
          maxTrailingSilentFrames: 20,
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
          stop(`마이크 스트리밍 시작 실패: ${err.message}`, 'error');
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
      setTxError('내 말 통역 송출 연결이 종료되었습니다.');
    }
  }, [
    txGeminiLive.state,
    txGeminiLive.error,
    getMicStream,
    sendAudioChunk,
    sendAudioStreamEnd,
    muteUntilRef,
    disconnect,
    stop,
  ]);

  useEffect(() => {
    return () => {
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

    const langEntry = SUPPORTED_LANGUAGES.find((l) => l.code === sysLang);
    targetLangLabelRef.current = langEntry?.label ?? sysLang;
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
      return true;
    } catch (err) {
      startedRef.current = false;
      wasReadyRef.current = false;
      setTxState('error');
      setTxError(err instanceof Error ? err.message : '연결 실패');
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
