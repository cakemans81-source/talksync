'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isDeviceMatchingDefaultAlias,
  isPhysicalOutputDevice,
  isVirtualAudioDevice,
} from '@/lib/audioDeviceBinding';

export type BrowserTabAudioCaptureState =
  | 'idle'
  | 'selecting'
  | 'sharing'
  | 'no-audio'
  | 'ended'
  | 'error';

type DisplayMediaError = Error & { name?: string };
type AudioContextWithSink = AudioContext & {
  setSinkId?: (id: string) => Promise<void>;
};

async function applySinkToMonitorCtx(ctx: AudioContextWithSink, requestedSinkId: string): Promise<void> {
  if (typeof ctx.setSinkId !== 'function') return;
  let targetSinkId: string | undefined = requestedSinkId;

  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const outputs = all.filter((d) => d.kind === 'audiooutput');
    const defaultOut = outputs.find((d) => d.deviceId === 'default');

    if (!targetSinkId || targetSinkId === 'default' || targetSinkId === 'communications') {
      const physical = outputs.find(isPhysicalOutputDevice);
      if (physical) {
        if (isDeviceMatchingDefaultAlias(physical, defaultOut)) {
          targetSinkId = undefined;
        } else {
          targetSinkId = physical.deviceId;
        }
      } else {
        const hasAnyVirtualOut = outputs.some(isVirtualAudioDevice);
        if (hasAnyVirtualOut || (defaultOut && isVirtualAudioDevice(defaultOut))) {
          return;
        }
        targetSinkId = undefined;
      }
    } else {
      const matched = outputs.find((d) => d.deviceId === targetSinkId);
      if (matched && isVirtualAudioDevice(matched)) {
        return;
      }
      if (isDeviceMatchingDefaultAlias(matched, defaultOut)) {
        targetSinkId = undefined;
      }
    }

    if (targetSinkId) {
      await ctx.setSinkId(targetSinkId);
    }
  } catch {
    // 브라우저 권한 또는 장치 전환 중 일시 오류는 무시
  }
}

export function useBrowserTabAudioCapture() {
  const [state, setState] = useState<BrowserTabAudioCaptureState>('idle');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [audioTrack, setAudioTrack] = useState<MediaStreamTrack | null>(null);
  const [sourceLabel, setSourceLabel] = useState('');
  const [isSystemLoopback, setIsSystemLoopback] = useState(false);
  const [canControlSourceVolume, setCanControlSourceVolume] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState(0);

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContextWithSink | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const monitorGainNodeRef = useRef<GainNode | null>(null);
  const desiredMonitorGainRef = useRef<number>(1);
  const desiredSinkIdRef = useRef<string>('default');
  const levelRafRef = useRef<number | null>(null);

  const stopLevelMeter = useCallback(() => {
    if (levelRafRef.current !== null) {
      cancelAnimationFrame(levelRafRef.current);
      levelRafRef.current = null;
    }
    try { sourceRef.current?.disconnect(); } catch { /* already disconnected */ }
    try { monitorGainNodeRef.current?.disconnect(); } catch { /* already disconnected */ }
    sourceRef.current = null;
    analyserRef.current = null;
    monitorGainNodeRef.current = null;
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
    setCanControlSourceVolume(false);
    setState(nextState);
  }, [stopLevelMeter]);

  const startLevelMeter = useCallback((track: MediaStreamTrack, enableLocalMonitor: boolean) => {
    stopLevelMeter();

    const audioStream = new MediaStream([track]);
    const ctx = new AudioContext({ latencyHint: 'interactive' }) as AudioContextWithSink;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    const source = ctx.createMediaStreamSource(audioStream);
    source.connect(analyser);

    if (enableLocalMonitor) {
      const gainNode = ctx.createGain();
      gainNode.gain.value = desiredMonitorGainRef.current;
      source.connect(gainNode);
      gainNode.connect(ctx.destination);
      monitorGainNodeRef.current = gainNode;
      void applySinkToMonitorCtx(ctx, desiredSinkIdRef.current);
    }

    audioCtxRef.current = ctx;
    analyserRef.current = analyser;
    sourceRef.current = source;

    const samples = new Float32Array(analyser.fftSize);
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

  const setMonitorGain = useCallback((gain: number) => {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(gain) ? gain : 1));
    desiredMonitorGainRef.current = clamped;
    const ctx = audioCtxRef.current;
    const gainNode = monitorGainNodeRef.current;
    if (ctx && ctx.state !== 'closed' && gainNode) {
      gainNode.gain.setTargetAtTime(clamped, ctx.currentTime, 0.025);
    }
  }, []);

  const setMonitorSinkId = useCallback((deviceId: string) => {
    desiredSinkIdRef.current = deviceId || 'default';
    const ctx = audioCtxRef.current;
    if (ctx && ctx.state !== 'closed' && monitorGainNodeRef.current) {
      void applySinkToMonitorCtx(ctx, desiredSinkIdRef.current);
    }
  }, []);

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
      // suppressLocalAudioPlayback: Chrome 탭 공유 시 브라우저 자체 스피커 출력을 억제하고
      // Web Audio monitorGainNode를 통해 원음 음소거(0%)·볼륨 조절(0~100%)을 제어한다.
      const captured = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          suppressLocalAudioPlayback: true,
        } as MediaTrackConstraints,
      } as DisplayMediaStreamOptions);

      const track = captured.getAudioTracks()[0] ?? null;
      if (!track) {
        captured.getTracks().forEach((mediaTrack) => mediaTrack.stop());
        streamRef.current = null;
        setStream(null);
        setAudioTrack(null);
        setSourceLabel('');
        setIsSystemLoopback(false);
        setCanControlSourceVolume(false);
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
      const trackSettings = track.getSettings() as MediaTrackSettings & {
        suppressLocalAudioPlayback?: boolean;
      };
      const loopback = isElectronEnv || videoSettings?.displaySurface !== 'browser';
      const localMonitorControlled = !loopback && trackSettings.suppressLocalAudioPlayback === true;

      streamRef.current = captured;
      desiredMonitorGainRef.current = 1;
      setStream(captured);
      setAudioTrack(track);
      setIsSystemLoopback(loopback);
      setCanControlSourceVolume(localMonitorControlled);
      setSourceLabel(isElectronEnv ? 'Windows 시스템 오디오 (루프백)' : (track.label || '선택한 탭/창 오디오'));
      setError(null);
      setState('sharing');
      startLevelMeter(track, localMonitorControlled);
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
    canControlSourceVolume,
    error,
    level,
    hasAudioTrack: Boolean(audioTrack),
    setMonitorGain,
    setMonitorSinkId,
    startCapture,
    stopCapture,
  };
}
