'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppAudioCapture } from '@/hooks/useAppAudioCapture';
import { useGeminiLive, type LiveTranscriptEvent } from '@/hooks/useGeminiLive';
import { float32ToPcm16Base64, pcm16LeToFloat32 } from '@/lib/appAudioCapture';
import {
  GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE,
  toGeminiLiveTranslateLanguageCode,
} from '@/lib/geminiModels';
import { createRmsVadEngine, type RmsVadEngine } from '@/lib/rmsVadEngine';
import type { GlossaryEntry } from '@/lib/customGlossary';
import type { DomainPresetId } from '@/lib/domainPresets';
import { SUPPORTED_LANGUAGES } from '@/lib/stt';
import { VAD_SPEED_PRESETS, type VADSpeed } from './constants';
import { buildLiveTranslateInstruction } from './liveInstructions';

export type TargetAppLiveState =
  | 'idle'
  | 'capturing'
  | 'connecting'
  | 'translating'
  | 'stopping'
  | 'stopped'
  | 'error';

export function useTargetAppRx({
  vadSpeed,
  onSubtitle,
  onTranscript,
  onSessionStart,
  onMissingApiKey,
}: {
  vadSpeed: VADSpeed;
  onSubtitle?: (text: string) => void;
  onTranscript?: (ev: LiveTranscriptEvent) => void;
  onSessionStart: () => void;
  onMissingApiKey: () => void;
}) {
  const appAudio = useAppAudioCapture();
  const geminiLive = useGeminiLive();
  const {
    disconnect: disconnectLive,
    disableCustomTTS,
    sendAudioChunk,
    setSubtitleCallback,
    setTranscriptCallback,
  } = geminiLive;
  const { setChunkHandler, startCapture, stopCapture } = appAudio;

  const [rxState, setRxState] = useState<TargetAppLiveState>('idle');
  const [rxError, setRxError] = useState<string | null>(null);
  const [dubbingEnabled, setDubbingState] = useState(true);
  const dubbingEnabledRef = useRef(true);
  const startedRef = useRef(false);
  const wasReadyRef = useRef(false);
  const vadEngineRef = useRef<RmsVadEngine | null>(null);

  useEffect(() => {
    setSubtitleCallback(onSubtitle ?? null);
  }, [setSubtitleCallback, onSubtitle]);

  useEffect(() => {
    setTranscriptCallback(onTranscript ?? null);
  }, [setTranscriptCallback, onTranscript]);

  const stop = useCallback(
    (message?: string, nextState: TargetAppLiveState = 'stopped') => {
      startedRef.current = false;
      wasReadyRef.current = false;
      setRxState(nextState === 'error' ? 'error' : 'stopping');

      setChunkHandler(null);
      vadEngineRef.current?.reset();
      vadEngineRef.current = null;
      disconnectLive();
      disableCustomTTS();

      setRxState(nextState);
      setRxError(message ?? null);
    },
    [disconnectLive, disableCustomTTS, setChunkHandler]
  );

  // Gemini Live WS 상태 변화 감지
  useEffect(() => {
    if (!startedRef.current) return;

    if (geminiLive.state === 'ready' && !wasReadyRef.current) {
      wasReadyRef.current = true;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRxState('translating');
      setRxError(null);
    }

    if (geminiLive.state === 'error') {
      const msg = geminiLive.error ?? GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE;
      startedRef.current = false;
      wasReadyRef.current = false;
      setChunkHandler(null);
      vadEngineRef.current?.reset();
      vadEngineRef.current = null;
      disconnectLive();
      setRxState('error');
      setRxError(msg);
    }

    if (geminiLive.state === 'disconnected' && wasReadyRef.current) {
      startedRef.current = false;
      wasReadyRef.current = false;
      setChunkHandler(null);
      vadEngineRef.current?.reset();
      vadEngineRef.current = null;
      setRxState('stopped');
      setRxError('Gemini Live Translate 연결이 종료되었습니다.');
    }
  }, [geminiLive.state, geminiLive.error, disconnectLive, setChunkHandler]);

  // 캡처가 외부 요인(대상 앱 종료 등)으로 멈추면 통역도 정리
  useEffect(() => {
    if (!startedRef.current) return;
    if (appAudio.state !== 'capturing' && appAudio.state !== 'starting') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      stop(appAudio.error ?? '앱 오디오 캡처가 종료되어 통역을 중지했습니다.', 'stopped');
    }
  }, [appAudio.state, appAudio.error, stop]);

  useEffect(() => {
    return () => {
      setChunkHandler(null);
      vadEngineRef.current?.reset();
      vadEngineRef.current = null;
      disconnectLive();
    };
  }, [disconnectLive, setChunkHandler]);

  const setDubbingEnabled = useCallback((enabled: boolean) => {
    dubbingEnabledRef.current = enabled;
    setDubbingState(enabled);
    geminiLive.setMonitorOutput(enabled);
  }, [geminiLive]);

  async function start({
    apiKey,
    ephemeralToken,
    model,
    liveActive,
    browserTabActive,
    micLang,
    liveVoice,
    earphoneDeviceId,
    domainPreset,
    customGlossary,
    pid,
  }: {
    apiKey?: string;
    ephemeralToken?: string;
    model?: string;
    liveActive: boolean;
    browserTabActive: boolean;
    micLang: string;
    liveVoice: string;
    earphoneDeviceId: string;
    domainPreset?: DomainPresetId;
    customGlossary?: readonly GlossaryEntry[];
    pid?: number;
  }) {
    if (!apiKey && !ephemeralToken) {
      setRxError('Gemini API 키 또는 시간 이용권이 필요합니다.');
      onMissingApiKey();
      return;
    }

    if (liveActive) {
      setRxError('양방향 Live Translate가 실행 중입니다. 먼저 중지해 주세요.');
      return;
    }

    if (browserTabActive) {
      setRxError('브라우저/탭 오디오 통역이 실행 중입니다. 먼저 중지해 주세요.');
      return;
    }

    const targetPid = pid ?? appAudio.selectedPid;
    if (!targetPid) {
      setRxState('error');
      setRxError('캡처할 Windows 앱을 먼저 선택해 주세요.');
      return;
    }

    // 1-click 통역 시작: 아직 캡처 중이 아니거나 다른 앱이면 자동 캡처 시작
    if (appAudio.state !== 'capturing' || appAudio.selectedPid !== targetPid) {
      const captured = await startCapture(targetPid);
      if (!captured) {
        setRxState('error');
        return;
      }
    }

    const preset = VAD_SPEED_PRESETS[vadSpeed];
    const engine = createRmsVadEngine(
      {
        sampleRate: 16000,
        minRms: preset.minRms,
        rmsTimeoutMs: preset.rmsTimeoutMs,
        minSpeechMs: preset.minSpeechMs,
        maxSpeechMs: preset.maxSpeechMs,
        streamMode: 'continuous',
        streaming: true,
        chunkSamples: 1600,
      },
      {
        onSpeechStart: () => {
          setRxState('translating');
          setRxError(null);
        },
        onSpeechEnd: () => {},
        onSpeechFrame: (pcm) => {
          sendAudioChunk(float32ToPcm16Base64(pcm), 16000);
        },
      }
    );
    vadEngineRef.current = engine;

    // WASAPI 프로세스 루프백은 TalkSync 자체 프로세스 출력을 포함하지 않으므로 에코 게이트 불필요
    setChunkHandler((chunk) => {
      const binary = atob(chunk.pcmBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      vadEngineRef.current?.process(pcm16LeToFloat32(bytes), false);
    });

    startedRef.current = true;
    wasReadyRef.current = false;
    setRxState('connecting');
    setRxError(null);
    onSessionStart();
    disableCustomTTS();

    const targetLangLabel = SUPPORTED_LANGUAGES.find((l) => l.code === micLang)?.label ?? micLang;
    const targetLanguageCode = toGeminiLiveTranslateLanguageCode(micLang);
    const systemInstruction = buildLiveTranslateInstruction(
      targetLangLabel,
      domainPreset,
      customGlossary
    );

    try {
      await geminiLive.connect({
        apiKey,
        ephemeralToken,
        model,
        voiceName: liveVoice,
        outputDeviceId: earphoneDeviceId,
        muteLocalOutput: !dubbingEnabledRef.current,
        inputSampleRate: 16000,
        translationTargetLanguageCode: targetLanguageCode,
        systemInstruction,
      });
    } catch (err) {
      startedRef.current = false;
      wasReadyRef.current = false;
      setChunkHandler(null);
      vadEngineRef.current?.reset();
      vadEngineRef.current = null;
      setRxState('error');
      setRxError(err instanceof Error ? `연결 실패: ${err.message}` : '연결 실패');
    }
  }

  const panelLiveState: TargetAppLiveState =
    rxState === 'idle' && appAudio.state === 'capturing'
      ? 'capturing'
      : rxState;

  return {
    capture: appAudio,
    panelLiveState,
    error: rxError ?? appAudio.error,
    dubbingEnabled,
    setDubbingEnabled,
    isRunning: () => startedRef.current,
    rotateEphemeralToken: geminiLive.rotateEphemeralToken,
    start,
    stop: () => stop(undefined, 'stopped'),
    stopAll: async () => {
      stop(undefined, 'stopped');
      await stopCapture();
    },
  };
}
