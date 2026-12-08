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
  const appsRef = useRef<CaptureTargetApp[]>([]);
  const selectedIdentityRef = useRef<string | null>(null);
  const captureGeneration = useRef(0);
  const scanGeneration = useRef(0);

  const setSelectedPid = useCallback((pid: number | null) => {
    selectedPidRef.current = pid;
    selectedIdentityRef.current = appsRef.current.find((app) => app.pid === pid)?.creationTime ?? null;
    setSelectedPidState(pid);
  }, []);

  const scanApps = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.listAudioApps) return;
    const generation = ++scanGeneration.current;
    return api.listAudioApps().then((res) => {
      if (generation !== scanGeneration.current) return;
      if (!res.ok) {
        setError(res.reason ?? '실행 중인 앱 목록을 가져오지 못했습니다.');
        return;
      }
      appsRef.current = res.apps;
      setApps(res.apps);
      setError(null);
      if (res.apps.length > 0) {
        const current = selectedPidRef.current;
        if (!current || !res.apps.some((a) => a.pid === current)) {
          setSelectedPid(res.apps[0].pid);
        }
      } else {
        setSelectedPid(null);
      }
    }).catch((e: unknown) => {
      if (generation !== scanGeneration.current) return;
      setError(e instanceof Error ? e.message : '앱 목록 스캔 실패');
    }).finally(() => {
      if (generation === scanGeneration.current) setIsScanning(false);
    });
  }, [setSelectedPid]);

  const refreshApps = useCallback(async () => {
    if (!window.electronAPI?.listAudioApps) return;
    setIsScanning(true);
    await scanApps();
  }, [scanApps]);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.isElectron) return;

    void scanApps();

    const unsubChunk = api.onAppAudioChunk((chunk) => {
      setLevel(chunk.level);
      chunkHandlerRef.current?.(chunk);
    });

    const unsubEnded = api.onAppAudioEnded((info) => {
      captureGeneration.current++;
      setLevel(0);
      setState('ended');
      if (info.reason) setError(info.reason);
    });

    return () => {
      scanGeneration.current++;
      unsubChunk();
      unsubEnded();
      void api.stopAppAudioCapture();
    };
  }, [scanApps]);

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

    const generation = ++captureGeneration.current;
    setState('starting');
    setError(null);
    setLevel(0);

    try {
      const creationTime = targetPid === selectedPidRef.current
        ? selectedIdentityRef.current
        : appsRef.current.find((app) => app.pid === targetPid)?.creationTime;
      if (!creationTime) throw new Error('선택한 앱의 프로세스 정보를 다시 확인해 주세요.');
      const res = await api.startAppAudioCapture(targetPid, creationTime);
      if (generation !== captureGeneration.current) return false;
      if (!res.ok) {
        setState('error');
        setError(res.reason ?? '앱 오디오 캡처 시작에 실패했습니다.');
        return false;
      }
      setSelectedPid(targetPid);
      setState('capturing');
      return true;
    } catch (e) {
      if (generation !== captureGeneration.current) return false;
      setState('error');
      setError(e instanceof Error ? e.message : '앱 오디오 캡처 시작 실패');
      return false;
    }
  }, [setSelectedPid]);

  const stopCapture = useCallback(async () => {
    captureGeneration.current++;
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
