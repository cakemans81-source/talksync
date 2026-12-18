'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppAudioCapture, type AppAudioSelection } from '@/hooks/useAppAudioCapture';
import { useGeminiLive, type LiveTranscriptEvent } from '@/hooks/useGeminiLive';
import {
  GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE,
  toGeminiLiveTranslateLanguageCode,
} from '@/lib/geminiModels';
import type { GlossaryEntry } from '@/lib/customGlossary';
import type { DomainPresetId } from '@/lib/domainPresets';
import { findMeetingPresetApp } from '@/lib/meetingPreset';
import { createTeamsDubbingGuard } from '@/lib/teamsDubbing';
import { isKoreanUi } from '@/lib/studioI18n';
import { createPcm16Base64Conditioner } from '@/lib/liveAudioDsp';
import { SUPPORTED_LANGUAGES } from '@/lib/stt';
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
  sourceVolumePercent = 20,
  onSubtitle,
  onTranscript,
  onSessionStart,
  onMissingApiKey,
}: {
  sourceVolumePercent?: number;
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
    sendAudioStreamEnd,
    setSubtitleCallback,
    setTranscriptCallback,
    setMonitorOutput,
  } = geminiLive;
  const { getSelection, hasCapture, setChunkHandler, startCapture, stopCapture, setDuckVolume } = appAudio;

  const [rxState, setRxState] = useState<TargetAppLiveState>('idle');
  const [rxError, setRxError] = useState<string | null>(null);
  const [dubbingEnabled, setDubbingState] = useState(true);
  const dubbingEnabledRef = useRef(true);
  const startedRef = useRef(false);
  const wasReadyRef = useRef(false);

  useEffect(() => {
    setSubtitleCallback(onSubtitle ?? null);
  }, [setSubtitleCallback, onSubtitle]);

  const [loopWarning, setLoopWarning] = useState(false);
  const loopGuard = useRef<ReturnType<typeof createTeamsDubbingGuard> | null>(null);
  const teamsSelected = appAudio.goToMode || (!!appAudio.selectedApp && !!findMeetingPresetApp('teams', [appAudio.selectedApp]));
  const setDubbingEnabled = useCallback((enabled: boolean) => {
    dubbingEnabledRef.current = enabled;
    setDubbingState(enabled);
    setMonitorOutput(enabled);
    loopGuard.current = enabled && teamsSelected ? createTeamsDubbingGuard() : null;
    setLoopWarning(false);
  }, [setMonitorOutput, teamsSelected]);

  useEffect(() => {
    setTranscriptCallback((event) => {
      if (teamsSelected && startedRef.current && dubbingEnabledRef.current &&
          loopGuard.current?.(event, Date.now())) {
        // This also clears queued playback, including the worklet ring buffer.
        setDubbingEnabled(false);
        setLoopWarning(true);
      }
      onTranscript?.(event);
    });
  }, [setTranscriptCallback, onTranscript, teamsSelected, setDubbingEnabled]);

  useEffect(() => {
    if (appAudio.state === 'ended' || appAudio.state === 'error') loopGuard.current = null;
  }, [appAudio.state]);

  const stop = useCallback(
    (message?: string, nextState: TargetAppLiveState = 'stopped') => {
      startedRef.current = false;
      wasReadyRef.current = false;
      setRxState(nextState === 'error' ? 'error' : 'stopping');

      setChunkHandler(null);
      setDuckVolume(100);
      disconnectLive();
      disableCustomTTS();

      setRxState(nextState);
      setRxError(message ?? null);
    },
    [disconnectLive, disableCustomTTS, setChunkHandler, setDuckVolume]
  );

  // Gemini Live WS 상태 변화 감지
  useEffect(() => {
    if (!startedRef.current) return;

    if (geminiLive.state === 'ready' && !wasReadyRef.current) {
      wasReadyRef.current = true;
      const conditioner = createPcm16Base64Conditioner({
        sampleRate: 16000,
        highPassHz: 70,
        kneeRms: 0.0018,
        floorGain: 0.45,
      });
      // setupComplete 이후 앱 오디오(100ms) 또는 B 입력(50ms)을 16kHz PCM16으로 전송한다.
      setChunkHandler((chunk) => {
        const conditionedBase64 = conditioner.processBase64(chunk.pcmBase64);
        sendAudioChunk(conditionedBase64, 16000);
        if (chunk.streamEnded) {
          conditioner.reset();
          sendAudioStreamEnd();
        }
      });
      queueMicrotask(() => {
        setRxState('translating');
        setRxError(null);
      });
    }

    if (geminiLive.state === 'error') {
      const msg = geminiLive.error ?? GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE;
      startedRef.current = false;
      wasReadyRef.current = false;
      setChunkHandler(null);
      void stopCapture();
      disconnectLive();
      queueMicrotask(() => {
        setRxState('error');
        setRxError(msg);
      });
    }

    if (geminiLive.state === 'disconnected' && wasReadyRef.current) {
      startedRef.current = false;
      wasReadyRef.current = false;
      setChunkHandler(null);
      void stopCapture();
      queueMicrotask(() => {
        setRxState('stopped');
        setRxError(
          isKoreanUi()
            ? 'Gemini Live Translate 연결이 종료되었습니다.'
            : 'Gemini Live Translate connection closed.'
        );
      });
    }
  }, [geminiLive.state, geminiLive.error, disconnectLive, sendAudioChunk, sendAudioStreamEnd, setChunkHandler, stopCapture]);

  // 캡처 상태 동기화 및 외부 요인(대상 앱 종료 등)으로 멈추면 통역도 정리
  useEffect(() => {
    if (!startedRef.current) return;
    if (appAudio.state !== 'capturing' && appAudio.state !== 'starting') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      stop(
        appAudio.error ??
          (isKoreanUi()
            ? '앱 오디오 캡처가 종료되어 통역을 중지했습니다.'
            : 'Translation stopped because app audio capture ended.'),
        'stopped'
      );
    }
  }, [appAudio.state, appAudio.error, stop]);

  useEffect(() => {
    return () => {
      setChunkHandler(null);
      disconnectLive();
    };
  }, [disconnectLive, setChunkHandler]);

  // 더빙 활성화 + 번역 중에만 대상 앱 원음 볼륨 덕킹/음소거 적용 (중지·자막만 모드 시 100% 원복)
  useEffect(() => {
    const shouldDuck = (rxState === 'translating' || rxState === 'connecting') && dubbingEnabled;
    const clamped = Math.max(0, Math.min(100, sourceVolumePercent));
    setDuckVolume(shouldDuck ? clamped : 100);
  }, [rxState, dubbingEnabled, sourceVolumePercent, setDuckVolume]);

  const ensureCapture = useCallback(
    async (selection: AppAudioSelection, outputId: string, micId?: string): Promise<boolean> => {
      if (selection !== getSelection()) {
        setRxState('error');
        setRxError(
          isKoreanUi()
            ? '캡처할 Windows 앱을 먼저 선택해 주세요.'
            : 'Please select a Windows app to capture first.'
        );
        return false;
      }

      if (hasCapture(selection)) {
        return true;
      }

      setRxState('idle');
      if (loopWarning) {
        // Auto-muted playback does not change the user's next session preference.
        dubbingEnabledRef.current = true;
        setDubbingState(true);
      }
      setLoopWarning(false);
      setRxError(null);
      const captured = await startCapture(selection, outputId, micId);
      if (!captured) {
        setRxState('error');
        return false;
      }

      return true;
    },
    [getSelection, hasCapture, startCapture, loopWarning]
  );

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
    selection,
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
    selection: AppAudioSelection;
  }): Promise<boolean> {
    if (!apiKey && !ephemeralToken) {
      setRxError(
        isKoreanUi()
          ? 'Gemini API 키 또는 시간 이용권이 필요합니다.'
          : 'A Gemini API key or active Time Pass balance is required.'
      );
      onMissingApiKey();
      return false;
    }

    if (liveActive) {
      setRxError(
        isKoreanUi()
          ? '양방향 Live Translate가 실행 중입니다. 먼저 중지해 주세요.'
          : 'Bidirectional Live Translate is currently active. Please stop it first.'
      );
      return false;
    }

    if (browserTabActive) {
      setRxError(
        isKoreanUi()
          ? '브라우저/탭 오디오 통역이 실행 중입니다. 먼저 중지해 주세요.'
          : 'Browser Tab translation is currently running. Please stop it first.'
      );
      return false;
    }

    // Both desktop entry points have already obtained consent. A stop or
    // device loss during authentication must never re-open the speaker.
    if (!hasCapture(selection) || selection !== getSelection()) {
      return false;
    }

    setChunkHandler(null);
    loopGuard.current = teamsSelected && dubbingEnabledRef.current ? createTeamsDubbingGuard() : null;
    startedRef.current = true;
    wasReadyRef.current = false;
    setRxState('connecting');
    setRxError(null);
    onSessionStart();
    disableCustomTTS();

    const targetLangEnglish =
      SUPPORTED_LANGUAGES.find((l) => l.code === micLang)?.englishName ?? 'English';
    const targetLanguageCode = toGeminiLiveTranslateLanguageCode(micLang);
    const systemInstruction = buildLiveTranslateInstruction(
      targetLangEnglish,
      domainPreset,
      customGlossary
    );

    try {
      await geminiLive.connect({
        apiKey,
        ephemeralToken,
        model,
        voiceName: liveVoice,
        outputDeviceId: appAudio.cable.sinkId ?? earphoneDeviceId,
        pinPhysicalOutput: appAudio.cable.listening,
        muteLocalOutput: !dubbingEnabledRef.current,
        inputSampleRate: 16000,
        translationTargetLanguageCode: targetLanguageCode,
        ...(systemInstruction ? { systemInstruction } : {}),
      });
      return true;
    } catch (err) {
      startedRef.current = false;
      wasReadyRef.current = false;
      setChunkHandler(null);
      setRxState('error');
      setRxError(
        err instanceof Error
          ? isKoreanUi()
            ? `연결 실패: ${err.message}`
            : `Connection failed: ${err.message}`
          : isKoreanUi()
            ? '연결 실패'
            : 'Connection failed'
      );
      return false;
    }
  }

  const panelLiveState: TargetAppLiveState =
    rxState === 'idle' && appAudio.state === 'capturing'
      ? 'capturing'
      : rxState;

  return {
    capture: appAudio,
    panelLiveState,
    error: rxError ?? appAudio.error ?? (loopWarning && teamsSelected && rxState === 'translating'
      ? isKoreanUi()
        ? '음성 반복이 감지되어 자막만 표시합니다. B 채널에는 회의 소리만 보내고 더빙은 실제 스피커로 재생하세요.'
        : 'Repeated speech detected. Switched to captions. Use a separate output for dubbing if possible.'
      : null),
    dubbingEnabled,
    setDubbingEnabled,
    speakingUntilRef: geminiLive.muteUntilRef,
    isRunning: () => startedRef.current,
    ensureCapture,
    rotateEphemeralToken: geminiLive.rotateEphemeralToken,
    start,
    stop: () => stop(undefined, 'stopped'),
    stopAll: async () => {
      stop(undefined, 'stopped');
      await stopCapture();
    },
  };
}
