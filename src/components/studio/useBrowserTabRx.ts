'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useBrowserTabAudioCapture } from '@/hooks/useBrowserTabAudioCapture';
import { useGeminiLive, type LiveTranscriptEvent } from '@/hooks/useGeminiLive';
import type { GlossaryEntry } from '@/lib/customGlossary';
import { attachDirectPcmStream } from '@/lib/directPcmStream';
import type { DomainPresetId } from '@/lib/domainPresets';
import {
  GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE,
  toGeminiLiveTranslateLanguageCode,
} from '@/lib/geminiModels';
import { isKoreanUi } from '@/lib/studioI18n';
import { SUPPORTED_LANGUAGES } from '@/lib/stt';
import type { BrowserTabLiveTranslateState } from '@/components/audio/BrowserTabTranslatePanel';
import { buildBrowserTabRxInstruction } from './liveInstructions';

// ─────────────────────────────────────────────
// Browser Tab Live Translate Rx — 탭/창 오디오 무손실 100ms 스트리밍 + 전용 Gemini Live 세션
// ─────────────────────────────────────────────
export function useBrowserTabRx({
  sourceVolumePercent = 20,
  earphoneDeviceId = 'default',
  onSubtitle,
  onTranscript,
  onSessionStart,
  onMissingApiKey,
}: {
  sourceVolumePercent?: number;
  earphoneDeviceId?: string;
  onSubtitle?: (text: string) => void;
  onTranscript?: (ev: LiveTranscriptEvent) => void;
  onSessionStart: () => void;
  onMissingApiKey: () => void;
}) {
  const browserTabAudio = useBrowserTabAudioCapture();
  const browserTabGeminiLive = useGeminiLive();
  const {
    disconnect: disconnectBrowserTabLive,
    disableCustomTTS: disableBrowserTabCustomTTS,
    sendAudioChunk: sendBrowserTabAudioChunk,
    sendAudioStreamEnd: sendBrowserTabAudioStreamEnd,
    setSubtitleCallback: setBrowserTabSubtitleCallback,
    setTranscriptCallback: setBrowserTabTranscriptCallback,
    muteUntilRef: browserTabMuteUntilRef,
  } = browserTabGeminiLive;

  const [browserTabRxState, setBrowserTabRxState] = useState<BrowserTabLiveTranslateState>('idle');
  const [browserTabRxError, setBrowserTabRxError] = useState<string | null>(null);
  const [dubbingEnabled, setDubbingState] = useState(true);
  const dubbingEnabledRef = useRef(true);
  const stopBrowserTabStreamRef = useRef<(() => void) | null>(null);
  const browserTabRxStartedRef = useRef(false);
  const browserTabRxWasReadyRef = useRef(false);

  useEffect(() => {
    setBrowserTabSubtitleCallback(onSubtitle ?? null);
  }, [setBrowserTabSubtitleCallback, onSubtitle]);

  useEffect(() => {
    setBrowserTabTranscriptCallback(onTranscript ?? null);
  }, [setBrowserTabTranscriptCallback, onTranscript]);

  const stopBrowserTabTranslate = useCallback((
    message?: string,
    nextState: BrowserTabLiveTranslateState = 'stopped'
  ) => {
    browserTabRxStartedRef.current = false;
    browserTabRxWasReadyRef.current = false;
    setBrowserTabRxState(nextState === 'error' ? 'error' : 'stopping');

    stopBrowserTabStreamRef.current?.();
    stopBrowserTabStreamRef.current = null;
    disconnectBrowserTabLive();
    disableBrowserTabCustomTTS();

    setBrowserTabRxState(nextState);
    setBrowserTabRxError(message ?? null);
  }, [disconnectBrowserTabLive, disableBrowserTabCustomTTS]);

  useEffect(() => {
    if (!browserTabRxStartedRef.current) return;

    if (browserTabGeminiLive.state === 'ready' && !stopBrowserTabStreamRef.current) {
      browserTabRxWasReadyRef.current = true;
      const audioTrack = browserTabAudio.audioTrack;
      if (!audioTrack || audioTrack.readyState !== 'live') {
        browserTabRxStartedRef.current = false;
        disconnectBrowserTabLive();
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setBrowserTabRxState('error');
        setBrowserTabRxError(
          isKoreanUi()
            ? '오디오 track이 없습니다. 공유 창에서 오디오 공유를 켜 주세요.'
            : 'No audio track detected. Please enable "Share tab audio" in the picker.'
        );
        return;
      }

      const audioOnlyStream = new MediaStream([audioTrack]);
      let cancelled = false;
      stopBrowserTabStreamRef.current = () => {
        cancelled = true;
      };

      void attachDirectPcmStream(
        audioOnlyStream,
        {
          onAudioChunk: (base64) => sendBrowserTabAudioChunk(base64, 16000),
          onStreamPause: () => sendBrowserTabAudioStreamEnd(),
          onSpeechActivity: (active) => {
            if (active) {
              setBrowserTabRxState('translating');
              setBrowserTabRxError(null);
            }
          },
        },
        {
          idleRmsThreshold: 0.0006,
          maxTrailingSilentFrames: 25,
          highPassHz: 80,
          suppressNoisePumping: true,
          ...(browserTabAudio.isSystemLoopback ? { muteUntilRef: browserTabMuteUntilRef } : {}),
        }
      )
        .then((cleanup) => {
          if (cancelled) {
            cleanup();
            return;
          }
          stopBrowserTabStreamRef.current = cleanup;
          setBrowserTabRxState('translating');
          setBrowserTabRxError(null);
        })
        .catch((err) => {
          stopBrowserTabStreamRef.current = null;
          browserTabRxStartedRef.current = false;
          disconnectBrowserTabLive();
          setBrowserTabRxState('error');
          setBrowserTabRxError(
            err instanceof Error
              ? isKoreanUi()
                ? `오디오 스트리밍 시작 실패: ${err.message}`
                : `Failed to start audio stream: ${err.message}`
              : isKoreanUi()
                ? '오디오 스트리밍 시작 실패'
                : 'Failed to start audio stream'
          );
        });
    }

    if (browserTabGeminiLive.state === 'error') {
      const msg = browserTabGeminiLive.error ?? GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE;
      browserTabRxStartedRef.current = false;
      browserTabRxWasReadyRef.current = false;
      stopBrowserTabStreamRef.current?.();
      stopBrowserTabStreamRef.current = null;
      disconnectBrowserTabLive();
      setBrowserTabRxState('error');
      setBrowserTabRxError(msg);
    }

    if (browserTabGeminiLive.state === 'disconnected' && browserTabRxWasReadyRef.current) {
      browserTabRxStartedRef.current = false;
      browserTabRxWasReadyRef.current = false;
      stopBrowserTabStreamRef.current?.();
      stopBrowserTabStreamRef.current = null;
      setBrowserTabRxState('stopped');
      setBrowserTabRxError(
        isKoreanUi()
          ? 'Gemini Live Translate 연결이 종료되었습니다.'
          : 'Gemini Live Translate connection closed.'
      );
    }
  }, [
    browserTabAudio.audioTrack,
    browserTabAudio.isSystemLoopback,
    browserTabGeminiLive.error,
    browserTabGeminiLive.state,
    browserTabMuteUntilRef,
    disconnectBrowserTabLive,
    sendBrowserTabAudioChunk,
    sendBrowserTabAudioStreamEnd,
  ]);

  useEffect(() => {
    if (!browserTabRxStartedRef.current) return;
    if (browserTabAudio.state !== 'sharing' || !browserTabAudio.hasAudioTrack) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      stopBrowserTabTranslate(
        isKoreanUi()
          ? '공유가 중단되어 Browser Tab Live Translate를 정리했습니다.'
          : 'Browser Tab Live Translate stopped because screen/tab sharing ended.',
        'stopped'
      );
    }
  }, [browserTabAudio.state, browserTabAudio.hasAudioTrack, stopBrowserTabTranslate]);

  useEffect(() => () => {
    stopBrowserTabStreamRef.current?.();
    stopBrowserTabStreamRef.current = null;
    disconnectBrowserTabLive();
  }, [disconnectBrowserTabLive]);

  const { setMonitorOutput } = browserTabGeminiLive;
  const { setMonitorGain, setMonitorSinkId } = browserTabAudio;
  const setDubbingEnabled = useCallback((enabled: boolean) => {
    dubbingEnabledRef.current = enabled;
    setDubbingState(enabled);
    setMonitorOutput(enabled);
  }, [setMonitorOutput]);

  // 더빙 활성화 + 번역 진행 중에만 원음 볼륨 덕킹/음소거 적용 (중지·자막만 모드 시 100% 원복)
  useEffect(() => {
    const shouldControl =
      (browserTabRxState === 'translating' || browserTabRxState === 'connecting') && dubbingEnabled;
    const clamped = Math.max(0, Math.min(100, sourceVolumePercent));
    setMonitorGain(shouldControl ? clamped / 100 : 1);
  }, [browserTabRxState, dubbingEnabled, sourceVolumePercent, setMonitorGain]);

  useEffect(() => {
    setMonitorSinkId(earphoneDeviceId);
  }, [earphoneDeviceId, setMonitorSinkId]);

  const hasLiveTrack = useCallback((): boolean => {
    const audioTrack = browserTabAudio.audioTrack;
    return (
      browserTabAudio.state === 'sharing' &&
      Boolean(browserTabAudio.stream) &&
      Boolean(audioTrack) &&
      audioTrack!.readyState === 'live'
    );
  }, [browserTabAudio.audioTrack, browserTabAudio.state, browserTabAudio.stream]);

  async function start({
    apiKey,
    ephemeralToken,
    model,
    liveActive,
    micLang,
    liveVoice,
    earphoneDeviceId,
    domainPreset,
    customGlossary,
  }: {
    apiKey?: string;
    ephemeralToken?: string;
    model?: string;
    liveActive: boolean;
    micLang: string;
    liveVoice: string;
    earphoneDeviceId: string;
    domainPreset?: DomainPresetId;
    customGlossary?: readonly GlossaryEntry[];
  }): Promise<boolean> {
    if (!apiKey && !ephemeralToken) {
      setBrowserTabRxError(
        isKoreanUi()
          ? 'Gemini API 키 또는 시간 이용권이 필요합니다.'
          : 'A Gemini API key or active Time Pass balance is required.'
      );
      onMissingApiKey();
      return false;
    }

    if (liveActive) {
      setBrowserTabRxError(
        isKoreanUi()
          ? '양방향 Live Translate가 실행 중입니다. 먼저 중지한 뒤 Browser Tab 통역을 시작해 주세요.'
          : 'Bidirectional Live Translate is active. Please stop it before starting Browser Tab mode.'
      );
      return false;
    }

    if (!hasLiveTrack()) {
      setBrowserTabRxState('error');
      setBrowserTabRxError(
        isKoreanUi()
          ? '오디오 track이 없습니다. 먼저 브라우저/탭 오디오를 공유해 주세요.'
          : 'No audio track found. Please share a browser tab with audio first.'
      );
      return false;
    }

    stopBrowserTabStreamRef.current?.();
    stopBrowserTabStreamRef.current = null;
    browserTabRxStartedRef.current = true;
    browserTabRxWasReadyRef.current = false;
    setBrowserTabRxState('connecting');
    setBrowserTabRxError(null);
    onSessionStart();
    browserTabGeminiLive.disableCustomTTS();

    const targetLangEnglish =
      SUPPORTED_LANGUAGES.find((l) => l.code === micLang)?.englishName ?? 'English';
    const targetLanguageCode = toGeminiLiveTranslateLanguageCode(micLang);
    const systemInstruction = buildBrowserTabRxInstruction(
      targetLangEnglish,
      domainPreset,
      customGlossary
    );

    try {
      await browserTabGeminiLive.connect({
        apiKey,
        ephemeralToken,
        model,
        voiceName: liveVoice,
        outputDeviceId: earphoneDeviceId,
        muteLocalOutput: !dubbingEnabledRef.current,
        inputSampleRate: 16000,
        translationTargetLanguageCode: targetLanguageCode,
        ...(systemInstruction ? { systemInstruction } : {}),
      });
      return true;
    } catch (err) {
      browserTabRxStartedRef.current = false;
      browserTabRxWasReadyRef.current = false;
      setBrowserTabRxState('error');
      setBrowserTabRxError(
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

  const panelLiveState: BrowserTabLiveTranslateState =
    browserTabRxState === 'idle' && browserTabAudio.hasAudioTrack
      ? 'captured'
      : browserTabRxState;

  return {
    audio: browserTabAudio,
    panelLiveState,
    error: browserTabRxError,
    dubbingEnabled,
    setDubbingEnabled,
    speakingUntilRef: browserTabMuteUntilRef,
    isRunning: () => browserTabRxStartedRef.current,
    hasLiveTrack,
    rotateEphemeralToken: browserTabGeminiLive.rotateEphemeralToken,
    start,
    stop: () => stopBrowserTabTranslate(undefined, 'stopped'),
    startCapture: () => {
      setBrowserTabRxState('idle');
      setBrowserTabRxError(null);
      void browserTabAudio.startCapture();
    },
    stopCapture: () => {
      stopBrowserTabTranslate(undefined, 'stopped');
      browserTabAudio.stopCapture();
    },
  };
}
