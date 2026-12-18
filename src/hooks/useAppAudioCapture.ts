'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { TeamsCableSession } from '@/lib/teamsCableSession';
import { findMeetingPresetApp } from '@/lib/meetingPreset';
import type { CaptureTargetApp } from '@/lib/appAudioCapture';

export type AppAudioCaptureState = 'idle' | 'starting' | 'capturing' | 'ended' | 'error';

export type AppAudioSelection = {
  pid: number;
  creationTime: string;
};

export function useAppAudioCapture() {
  const [apps, setApps] = useState<CaptureTargetApp[]>([]);
  const [selectedPid, setSelectedPidState] = useState<number | null>(null);
  const [state, setState] = useState<AppAudioCaptureState>('idle');
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [recoveryMonitor, setRecoveryMonitor] = useState(false);
  const [recoveryRevision, setRecoveryRevision] = useState(0);
  const [cable] = useState(() => new TeamsCableSession(setError, setRecoveryMonitor, () => setRecoveryRevision(n => n + 1)));
  const [usingCable, setUsingCable] = useState(false);
  const [goToMode, setGoToMode] = useState(false);
  const [manualCable, setManualCable] = useState(false);

  const chunkHandlerRef = useRef<((chunk: { pcmBase64: string; level: number; streamEnded?: boolean }) => void) | null>(null);
  const selectionRef = useRef<AppAudioSelection | null>(null);
  const appsRef = useRef<CaptureTargetApp[]>([]);
  const capturedSelectionRef = useRef<AppAudioSelection | null>(null);
  const latestCaptureRequest = useRef<symbol | null>(null);
  const latestScan = useRef<symbol | null>(null);

  const setSelectedApp = useCallback((app: CaptureTargetApp | null) => {
    if (app && !appsRef.current.some((candidate) => candidate.pid === app.pid && candidate.creationTime === app.creationTime)) {
      return;
    }

    const current = selectionRef.current;
    if (app && current?.pid === app.pid && current.creationTime === app.creationTime) return;
    selectionRef.current = app?.creationTime ? { pid: app.pid, creationTime: app.creationTime } : null;
    setSelectedPidState(selectionRef.current?.pid ?? null);
    setGoToMode(!!app && /^chrome\.exe$/i.test(app.name) &&
      /^GoTo(?:\s*Meeting)?(?:$|\s+[|–-])/i.test(app.title.trim()));
    setManualCable(false);
  }, []);

  const getSelection = useCallback(() => selectionRef.current, []);
  const hasCapture = useCallback((selection: AppAudioSelection) => capturedSelectionRef.current === selection, []);

  const routingMode = useCallback((selection: AppAudioSelection) => {
    const app = appsRef.current.find(a => a.pid === selection.pid && a.creationTime === selection.creationTime);
    if (!app) return;
    if (findMeetingPresetApp('teams', [app])) return 'teams' as const;
    if (goToMode && /^chrome\.exe$/i.test(app.name)) return 'goto' as const;
  }, [goToMode]);

  const prepareTeamsTx = useCallback(async (micId: string) => {
    const selection = selectionRef.current;
    const mode = selection && routingMode(selection);
    if (!selection || !mode) return;
    await cable.prepare(selection, { mode, manual: manualCable, micId, current: () => selection === selectionRef.current });
  }, [routingMode, manualCable, cable]);

  const stopCapture = useCallback(async () => {
    latestCaptureRequest.current = null;
    capturedSelectionRef.current = null;
    const api = window.electronAPI;
    const dedicated = cable.listening;
    const restoring = cable.stop('rx');
    setUsingCable(false);
    setLevel(0);
    setState('ended');
    if (!dedicated) {
      await api?.setAppAudioDuckVolume?.(100);
      await api?.stopAppAudioCapture();
    }
    await restoring;
  }, [cable]);

  const refreshApps = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.listAudioApps) return null;
    const scan = Symbol();
    latestScan.current = scan;
    setIsScanning(true);

    try {
      const res = await api.listAudioApps();
      if (scan !== latestScan.current) return null;
      if (!res.ok) {
        setError(res.reason ?? '실행 중인 앱 목록을 가져오지 못했습니다.');
        return null;
      }

      appsRef.current = res.apps;
      setApps(res.apps);
      setError(null);

      const current = selectionRef.current;
      if (current && !res.apps.some((app) => app.pid === current.pid && app.creationTime === current.creationTime)) {
        setSelectedApp(null);
        if (hasCapture(current)) void stopCapture();
      }

      return res.apps;
    } catch (e) {
      if (scan === latestScan.current) {
        setError(e instanceof Error ? e.message : '앱 목록 스캔 실패');
      }
      return null;
    } finally {
      if (scan === latestScan.current) setIsScanning(false);
    }
  }, [hasCapture, setSelectedApp, stopCapture]);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.isElectron) return;

    cable.mount();
    const initialScan = window.setTimeout(() => { void refreshApps(); }, 0);

    const unsubChunk = api.onAppAudioChunk((chunk) => {
      if (cable.listening) return;
      setLevel(chunk.level);
      chunkHandlerRef.current?.(chunk);
    });

    const unsubEnded = api.onAppAudioEnded((info) => {
      if (cable.listening) return;
      latestCaptureRequest.current = null;
      capturedSelectionRef.current = null;
      setLevel(0);
      setState('ended');
      if (info.reason) setError(info.reason);
    });

    return () => {
      window.clearTimeout(initialScan);
      latestScan.current = null;
      latestCaptureRequest.current = null;
      capturedSelectionRef.current = null;
      unsubChunk();
      unsubEnded();
      void api.stopAppAudioCapture();
      cable.dispose();
    };
  }, [refreshApps, cable]);

  useEffect(() => {
    if (!usingCable) return;
    const selection = capturedSelectionRef.current;
    if (!selection) return;
    let disposed = false;
    let checking = false;
    const timer = window.setInterval(async () => {
      if (checking || disposed) return;
      checking = true;
      try {
        const result = await window.electronAPI?.listAudioApps?.();
        if (disposed || !hasCapture(selection)) return;
        if (!result?.ok || !result.apps.some(a => a.pid === selection.pid && a.creationTime === selection.creationTime)) {
          void stopCapture();
        }
      } catch {
        if (!disposed && hasCapture(selection)) void stopCapture();
      } finally { checking = false; }
    }, 5000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [usingCable, hasCapture, stopCapture]);

  const startCapture = useCallback(async (selection: AppAudioSelection, outputId: string, micId?: string): Promise<boolean> => {
    const api = window.electronAPI;
    if (!api?.startAppAudioCapture) {
      setState('error');
      setError('Windows Electron 데스크톱 앱에서만 앱별 캡처를 지원합니다.');
      return false;
    }

    if (selection !== selectionRef.current) {
      setState('error');
      setError('캡처할 앱을 먼저 선택해 주세요.');
      return false;
    }

    const request = Symbol();
    latestCaptureRequest.current = request;
    capturedSelectionRef.current = null;
    setState('starting');
    setError(null);
    setLevel(0);

    try {
      const current = () => request === latestCaptureRequest.current && selection === selectionRef.current;
      const mode = routingMode(selection);
      if (mode) {
        const routed = await cable.prepare(selection, {
          mode, manual: manualCable, micId, current,
          listen: {
            outputId,
            onChunk: chunk => {
              if (!current()) return;
              setLevel(chunk.level);
              chunkHandlerRef.current?.(chunk);
            },
            onEnded: reason => {
              if (!current()) return;
              setError(reason);
              void stopCapture();
            },
          },
        });
        if (!current()) return false;
        if (routed) {
          setUsingCable(true);
          capturedSelectionRef.current = selection;
          setState('capturing');
          return true;
        }
      }
      const res = await api.startAppAudioCapture(selection.pid, selection.creationTime);
      if (request !== latestCaptureRequest.current) return false;
      if (selection !== selectionRef.current) {
        if (res.ok) await api.stopAppAudioCapture();
        if (request === latestCaptureRequest.current) setState('ended');
        return false;
      }
      if (!res.ok) {
        setState('error');
        setError(res.reason ?? '앱 오디오 캡처 시작에 실패했습니다.');
        return false;
      }
      capturedSelectionRef.current = selection;
      setState('capturing');
      return true;
    } catch (e) {
      if (request !== latestCaptureRequest.current) return false;
      setState('error');
      setError(e instanceof Error ? e.message : '앱 오디오 캡처 시작 실패');
      return false;
    }
  }, [cable, routingMode, manualCable, stopCapture]);

  const setDuckVolume = useCallback((percent: number) => {
    if (cable.listening) cable.setVolume(percent);
    else void window.electronAPI?.setAppAudioDuckVolume?.(percent);
  }, [cable]);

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
    setSelectedApp,
    getSelection,
    hasCapture,
    selectedApp,
    state,
    level,
    error,
    isScanning,
    refreshApps,
    prepareTeamsTx,
    cable,
    usingCable,
    recoveryMonitor, recoveryRevision,
    goToMode, setGoToMode,
    manualCable, setManualCable,
    startCapture,
    stopCapture,
    setDuckVolume,
    setChunkHandler,
  };
}
