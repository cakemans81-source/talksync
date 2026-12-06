'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { synthesizeGeminiTTS } from '@/lib/tts';
import { DEFAULT_TTS_VOICES } from './constants';

// ─────────────────────────────────────────────
// Gemini Live 커스텀 TTS 모드 (Gemini TTS 전용)
// ─────────────────────────────────────────────
export function useLiveCustomTTS({
  apiKey, setMuteUntil, playBlobToEarphone,
}: {
  /** 호환성 유지용 선택적 언어 코드 */
  micLang?: string;
  apiKey: string;
  /** useGeminiLive().setMuteUntil — 안정적인 useCallback */
  setMuteUntil: (ms: number) => void;
  /** useAudioRouter().playBlobToEarphone — 안정적인 useCallback */
  playBlobToEarphone: (blob: Blob) => Promise<void>;
}) {
  const [ttsVoice, setTtsVoice] = useState(DEFAULT_TTS_VOICES.gemini);
  // TTS 출력 모드: false = 초저지연(Gemini PCM), true = 커스텀 TTS
  const [liveCustomTTS, setLiveCustomTTSState] = useState(false);

  const liveCustomTTSParamsRef = useRef({ ttsVoice, apiKey });
  const liveCustomTTSCallbackRef = useRef<(text: string) => void>(() => {});

  useEffect(() => {
    const t = window.setTimeout(() => {
      const savedVoice = localStorage.getItem('ttsVoice_gemini');
      const resolvedVoice =
        !savedVoice || savedVoice.endsWith('Neural')
          ? DEFAULT_TTS_VOICES.gemini
          : savedVoice;
      setTtsVoice(resolvedVoice);

      if (localStorage.getItem('liveCustomTTS') === '1') setLiveCustomTTSState(true);
    }, 0);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    liveCustomTTSParamsRef.current = { ttsVoice, apiKey };
  }, [ttsVoice, apiKey]);

  useEffect(() => {
    liveCustomTTSCallbackRef.current = async (text: string) => {
      if (!text.trim()) return;
      const { ttsVoice: voice, apiKey: key } = liveCustomTTSParamsRef.current;
      if (!key.trim()) return;

      try {
        const audioBuffer = await synthesizeGeminiTTS(text, voice || DEFAULT_TTS_VOICES.gemini, key);
        if (audioBuffer) {
          const estimatedMs = (audioBuffer.byteLength / 6000) * 1000 + 5000;
          setMuteUntil(Date.now() + estimatedMs);
          await playBlobToEarphone(new Blob([audioBuffer], { type: 'audio/wav' }));
          setMuteUntil(Date.now() + 5000);
        }
      } catch (err) {
        console.warn('[Live Custom TTS] Gemini TTS 합성 실패:', err);
      }
    };
  }, [setMuteUntil, playBlobToEarphone]);

  const setLiveCustomTTS = useCallback((enabled: boolean) => {
    setLiveCustomTTSState(enabled);
    localStorage.setItem('liveCustomTTS', enabled ? '1' : '0');
  }, []);

  return {
    liveCustomTTS,
    setLiveCustomTTS,
    /** Gemini Live enableCustomTTS()에 전달할 콜백 Ref */
    liveCustomTTSCallbackRef,
  };
}
