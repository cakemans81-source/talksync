'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CaptureTargetApp } from '@/lib/appAudioCapture';

export type AppAudioCaptureState = 'idle' | 'starting' | 'capturing' | 'ended' | 'error';

export function useAppAudioCapture() {
  const [apps, setApps] = useState<CaptureTargetApp[]>([]);
  const [selectedPid, setSelectedPidState] = useState<number | null>(null);
  const [state, setState] = useState<AppAudioCaptureState>('idle');
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);

  const chunkHandlerRef = useRef<((chunk: { pcmBase64: string; level: number; streamEnded?: boolean }) => void) | null>(null);
  const selectedPidRef = useRef<number | null>(null);

  const scanState = useRef({ generation: 0 });
  const setSelectedPid = useCallback((pid: number | null) => {
    selectedPidRef.current = pid;
    setSelectedPidState(pid);
  }, []);
  const getSelectedPid = useCallback(() => selectedPidRef.current, []);

  const refreshApps = useCallback(async (autoSelect = true) => {
    const api = window.electronAPI;
    if (!api?.listAudioApps) return null;
    const scan = scanState.current;
    const generation = ++scan.generation;
    setIsScanning(true);
    try {
      const res = await api.listAudioApps();
      if (generation !== scan.generation) return null;
      if (!res.ok) {
        setError(res.reason ?? '실행 중인 앱 목록을 가져오지 못했습니다.');
        return null;
      }
      setApps(res.apps);
      setError(null);
      if (!res.apps.some((app) => app.pid === selectedPidRef.current)) {
        setSelectedPid(autoSelect ? res.apps[0]?.pid ?? null : null);
      }
      return res.apps;
    } catch (e) {
      if (generation === scan.generation) {
        setError(e instanceof Error ? e.message : '앱 목록 스캔 실패');
      }
      return null;
    } finally {
      if (generation === scan.generation) setIsScanning(false);
    }
  }, [setSelectedPid]);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.isElectron) return;

    const scan = scanState.current;
    const initialScan = window.setTimeout(() => { void refreshApps(); }, 0);

    const unsubChunk = api.onAppAudioChunk((chunk) => {
      setLevel(chunk.level);
      chunkHandlerRef.current?.(chunk);
    });

    const unsubEnded = api.onAppAudioEnded((info) => {
      setLevel(0);
      setState('ended');
      if (info.reason) setError(info.reason);
    });

    return () => {
      window.clearTimeout(initialScan);
      ++scan.generation;
      unsubChunk();
      unsubEnded();
      void api.stopAppAudioCapture();
    };
  }, [refreshApps]);

  const startCapture = useCallback(async (pidOverride?: number): Promise<boolean> => {
    const api = window.electronAPI;
    if (!api?.startAppAudioCapture) {
      setState('error');
      setError('Windows Electron 데스크톱 앱에서만 앱별 캡처를 지원합니다.');
      return false;
    }

    const targetPid = pidOverride ?? selectedPidRef.current;
    if (!targetPid) {
      setState('error');
      setError('캡처할 앱을 먼저 선택해 주세요.');
      return false;
    }

    setState('starting');
    setError(null);
    setLevel(0);

    try {
      const res = await api.startAppAudioCapture(targetPid);
      if (!res.ok) {
        setState('error');
        setError(res.reason ?? '앱 오디오 캡처 시작에 실패했습니다.');
        return false;
      }
      setSelectedPid(targetPid);
      setState('capturing');
      return true;
    } catch (e) {
      setState('error');
      setError(e instanceof Error ? e.message : '앱 오디오 캡처 시작 실패');
      return false;
    }
  }, [setSelectedPid]);

  const stopCapture = useCallback(async () => {
    const api = window.electronAPI;
    await api?.setAppAudioDuckVolume?.(100);
    await api?.stopAppAudioCapture();
    setLevel(0);
    setState('ended');
  }, []);

  const setDuckVolume = useCallback((percent: number) => {
    const api = window.electronAPI;
    void api?.setAppAudioDuckVolume?.(percent);
  }, []);

  const setChunkHandler = useCallback(
    (handler: ((chunk: { pcmBase64: string; level: number; streamEnded?: boolean }) => void) | null) => {
      chunkHandlerRef.current = handler;
    },
    []
  );

  const selectedApp = apps.find((a) => a.pid === selectedPid) ?? null;

  return {
    apps,
    selectedPid,
    getSelectedPid,
    setSelectedPid,
    selectedApp,
    state,
    level,
    error,
    isScanning,
    refreshApps,
    startCapture,
    stopCapture,
    setDuckVolume,
    setChunkHandler,
  };
}
