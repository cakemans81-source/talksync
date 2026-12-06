'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export type BrowserTabAudioCaptureState =
  | 'idle'
  | 'selecting'
  | 'sharing'
  | 'no-audio'
  | 'ended'
  | 'error';

type DisplayMediaError = Error & { name?: string };

export function useBrowserTabAudioCapture() {
  const [state, setState] = useState<BrowserTabAudioCaptureState>('idle');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [audioTrack, setAudioTrack] = useState<MediaStreamTrack | null>(null);
  const [sourceLabel, setSourceLabel] = useState('');
  const [isSystemLoopback, setIsSystemLoopback] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState(0);

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const levelRafRef = useRef<number | null>(null);

  const stopLevelMeter = useCallback(() => {
    if (levelRafRef.current !== null) {
      cancelAnimationFrame(levelRafRef.current);
      levelRafRef.current = null;
    }
    try { sourceRef.current?.disconnect(); } catch { /* already disconnected */ }
    sourceRef.current = null;
    analyserRef.current = null;
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    setLevel(0);
  }, []);

  const stopCapture = useCallback((nextState: BrowserTabAudioCaptureState = 'ended') => {
    stopLevelMeter();

    const current = streamRef.current;
    current?.getTracks().forEach((track) => {
      try { track.stop(); } catch { /* already stopped */ }
    });

    streamRef.current = null;
    setStream(null);
    setAudioTrack(null);
    setSourceLabel('');
    setIsSystemLoopback(false);
    setState(nextState);
  }, [stopLevelMeter]);

  const startLevelMeter = useCallback((track: MediaStreamTrack) => {
    stopLevelMeter();

    const audioStream = new MediaStream([track]);
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    const source = ctx.createMediaStreamSource(audioStream);
    source.connect(analyser);

    audioCtxRef.current = ctx;
    analyserRef.current = analyser;
    sourceRef.current = source;

    const samples = new Float32Array(analyser.fftSize);
    // 소비자 리렌더 억제: 최대 ~15회/초, 그리고 의미 있는 변화(≥0.02)일 때만 setLevel
    const LEVEL_MIN_INTERVAL_MS = 66;
    const LEVEL_MIN_DELTA = 0.02;
    let lastEmitted = 0;
    let lastEmitAt = 0;
    const tick = () => {
      if (!analyserRef.current) return;
      analyserRef.current.getFloatTimeDomainData(samples);
      let sum = 0;
      for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
      const next = Math.round(Math.min(1, Math.sqrt(sum / samples.length) * 6) * 100) / 100;
      const now = performance.now();
      if (now - lastEmitAt >= LEVEL_MIN_INTERVAL_MS && Math.abs(next - lastEmitted) >= LEVEL_MIN_DELTA) {
        lastEmitted = next;
        lastEmitAt = now;
        setLevel(next);
      }
      levelRafRef.current = requestAnimationFrame(tick);
    };

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    tick();
  }, [stopLevelMeter]);

  const startCapture = useCallback(async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setState('error');
      setError('현재 환경에서는 탭 오디오 공유가 제한될 수 있습니다.');
      return;
    }

    stopCapture('idle');
    setState('selecting');
    setError(null);

    try {
      // video 트랙은 세션 동안 의도적으로 유지 — Chrome에서 video를 stop하면 공유가 끝나며 탭 오디오도 함께 끊길 수 있음
      const captured = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      } as DisplayMediaStreamOptions);

      const track = captured.getAudioTracks()[0] ?? null;
      if (!track) {
        captured.getTracks().forEach((mediaTrack) => mediaTrack.stop());
        streamRef.current = null;
        setStream(null);
        setAudioTrack(null);
        setSourceLabel('');
        setIsSystemLoopback(false);
        setLevel(0);
        setError('오디오 트랙이 없습니다. [Chrome 탭](탭 오디오 공유 체크) 또는 [전체 화면 + 시스템 오디오 공유]를 선택해 주세요. (Discord·WeChat PC 앱은 TalkSync 데스크톱 앱에서 바로 잡힙니다)');
        setState('no-audio');
        return;
      }

      const endHandler = () => {
        stopCapture('ended');
      };
      captured.getTracks().forEach((mediaTrack) => {
        mediaTrack.addEventListener('ended', endHandler, { once: true });
      });

      const isElectronEnv = typeof window !== 'undefined' && Boolean(window.electronAPI?.isElectron);
      const videoSettings = captured.getVideoTracks()[0]?.getSettings() as
        | (MediaTrackSettings & { displaySurface?: string })
        | undefined;
      const loopback = isElectronEnv || videoSettings?.displaySurface !== 'browser';

      streamRef.current = captured;
      setStream(captured);
      setAudioTrack(track);
      setIsSystemLoopback(loopback);
      setSourceLabel(isElectronEnv ? 'Windows 시스템 오디오 (루프백)' : (track.label || '선택한 탭/창 오디오'));
      setError(null);
      setState('sharing');
      startLevelMeter(track);
    } catch (captureError) {
      const displayError = captureError as DisplayMediaError;
      const message =
        displayError.name === 'NotAllowedError'
          ? '공유가 취소되었습니다.'
          : '브라우저/Electron 캡처 권한을 확인하세요.';
      setError(message);
      setState(displayError.name === 'NotAllowedError' ? 'ended' : 'error');
    }
  }, [startLevelMeter, stopCapture]);

  useEffect(() => {
    return () => stopCapture('ended');
  }, [stopCapture]);

  return {
    state,
    stream,
    audioTrack,
    sourceLabel,
    isSystemLoopback,
    error,
    level,
    hasAudioTrack: Boolean(audioTrack),
    startCapture,
    stopCapture,
  };
}
