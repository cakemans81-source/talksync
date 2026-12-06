'use client';

import type { AppAudioCaptureState } from '@/hooks/useAppAudioCapture';
import type { TargetAppLiveState } from '@/components/studio/useTargetAppRx';
import type { CaptureTargetApp } from '@/lib/appAudioCapture';

type TargetAppTranslatePanelProps = {
  apps: CaptureTargetApp[];
  selectedPid: number | null;
  captureState: AppAudioCaptureState;
  isScanning: boolean;
  level: number;
  targetLanguageLabel: string;
  liveState: TargetAppLiveState;
  error: string | null;
  apiKeyReady: boolean;
  authMissingLabel?: string;
  dubbingEnabled?: boolean;
  onToggleDubbing?: (enabled: boolean) => void;
  onSelectPid: (pid: number | null) => void;
  onRefreshApps: () => void;
  onStartCapture: () => void;
  onStopCapture: () => void;
  onStartTranslate: () => void;
  onStopTranslate: () => void;
};

const CAPTURE_STATE_LABEL: Record<AppAudioCaptureState, string> = {
  idle: '앱 선택 대기',
  starting: '캡처 연결 중',
  capturing: '앱 오디오 분리 캡처 중',
  ended: '캡처 중지됨',
  error: '캡처 오류',
};

const LIVE_STATE_LABEL: Record<TargetAppLiveState, string> = {
  idle: '통역 대기',
  capturing: '통역 시작 가능',
  connecting: 'Gemini 연결 중',
  translating: '실시간 앱 통역 중',
  stopping: '정리 중',
  stopped: '통역 중지됨',
  error: '통역 오류',
};

export function TargetAppTranslatePanel({
  apps,
  selectedPid,
  captureState,
  isScanning,
  level,
  targetLanguageLabel,
  liveState,
  error,
  apiKeyReady,
  authMissingLabel = 'API 키 필요',
  dubbingEnabled = true,
  onToggleDubbing,
  onSelectPid,
  onRefreshApps,
  onStartCapture,
  onStopCapture,
  onStartTranslate,
  onStopTranslate,
}: TargetAppTranslatePanelProps) {
  const isCapturing = captureState === 'capturing';
  const isStartingCapture = captureState === 'starting';
  const isConnecting = liveState === 'connecting';
  const isTranslating = liveState === 'translating';
  const isStopping = liveState === 'stopping';
  const hasSelection = selectedPid !== null && apps.some((a) => a.pid === selectedPid);
  const canStartTranslate = hasSelection && !isConnecting && !isTranslating && !isStopping && !isStartingCapture;
  const levelWidth = `${Math.round(level * 100)}%`;

  return (
    <div className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50/60 px-4 py-3">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={`w-2 h-2 rounded-full ${
                isTranslating
                  ? 'bg-emerald-500 animate-pulse'
                  : isCapturing
                    ? 'bg-teal-500 animate-pulse'
                    : 'bg-zinc-300'
              }`}
            />
            <span className="text-xs font-semibold text-zinc-900">
              🎧 귀 — 데스크톱 앱 실시간 음성 더빙 &amp; 자막 (WeChat · Teams · Zoom · Discord)
            </span>
            <span className="text-[10px] font-medium text-emerald-700 bg-white border border-emerald-200 px-2 py-0.5 rounded-full">
              무드라이버 WASAPI
            </span>
          </div>

          <p className="text-[11px] text-zinc-500 mt-1 leading-relaxed">
            가상 드라이버 없이 선택한 앱의 소리만 OS 레벨에서 분리 캡처해{' '}
            <strong className="text-zinc-700">{targetLanguageLabel}</strong>로 통역합니다 (TalkSync 출력 음성은 자동 제외).
          </p>

          <div className="mt-3 flex items-center gap-2 flex-wrap">
            <select
              value={selectedPid ?? ''}
              onChange={(e) => {
                const v = Number(e.target.value);
                onSelectPid(Number.isInteger(v) && v > 0 ? v : null);
              }}
              disabled={isCapturing || isConnecting || isTranslating}
              className="flex-1 min-w-[240px] h-9 px-3 text-xs bg-white border border-emerald-200 rounded-xl text-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
            >
              {apps.length === 0 ? (
                <option value="">실행 중인 오디오 앱을 찾지 못했습니다</option>
              ) : (
                apps.map((app) => (
                  <option key={app.pid} value={app.pid}>
                    {app.hasActiveAudio ? '🔊 [재생 중] ' : ''}
                    {app.title} ({app.name})
                  </option>
                ))
              )}
            </select>

            <button
              type="button"
              onClick={onRefreshApps}
              disabled={isScanning || isCapturing || isTranslating}
              className="h-9 px-3 bg-white hover:bg-zinc-50 border border-emerald-200 text-zinc-700 text-xs font-medium rounded-xl disabled:opacity-50 transition-colors"
            >
              {isScanning ? '스캔 중...' : '새로고침'}
            </button>
          </div>
        </div>

        <div className="flex gap-2 shrink-0 flex-wrap justify-end pt-1">
          {!isCapturing ? (
            <button
              type="button"
              onClick={onStartCapture}
              disabled={!hasSelection || isStartingCapture || isTranslating}
              className="px-3.5 py-2 bg-white hover:bg-zinc-50 border border-emerald-200 text-emerald-800 disabled:opacity-50 text-xs font-semibold rounded-xl transition-colors"
            >
              {isStartingCapture ? '연결 중...' : '오디오 테스트'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onStopCapture}
              disabled={isTranslating || isConnecting}
              className="px-3.5 py-2 bg-white hover:bg-zinc-50 border border-emerald-200 text-emerald-800 disabled:opacity-50 text-xs font-semibold rounded-xl transition-colors"
            >
              캡처 중지
            </button>
          )}

          {onToggleDubbing && (
            <button
              type="button"
              onClick={() => onToggleDubbing(!dubbingEnabled)}
              title="상대방 말을 실시간 AI 한국어 음성으로 내 이어폰에 더빙 출력"
              className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                dubbingEnabled
                  ? 'bg-emerald-100/80 border-emerald-300 text-emerald-900 hover:bg-emerald-100'
                  : 'bg-white border-zinc-200 text-zinc-500 hover:bg-zinc-50'
              }`}
            >
              {dubbingEnabled ? '🔊 음성 더빙 켜짐' : '🔇 자막만 보기'}
            </button>
          )}

          {!isTranslating && !isConnecting ? (
            <button
              type="button"
              onClick={onStartTranslate}
              disabled={!canStartTranslate}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-zinc-300 text-white text-xs font-semibold rounded-xl transition-colors shadow shadow-emerald-600/20"
            >
              {!apiKeyReady ? authMissingLabel : hasSelection ? '선택 앱 통역 시작' : '앱 선택 필요'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onStopTranslate}
              disabled={isStopping}
              className="px-4 py-2 bg-red-500 hover:bg-red-600 disabled:bg-zinc-300 text-white text-xs font-semibold rounded-xl transition-colors"
            >
              {isConnecting ? '연결 취소' : isStopping ? '정리 중...' : '앱 통역 중지'}
            </button>
          )}
        </div>
      </div>

      <div className="mt-3 flex items-center gap-4 flex-wrap">
        <span className="text-[11px] text-zinc-600">
          캡처: <strong className="text-zinc-800">{CAPTURE_STATE_LABEL[captureState]}</strong>
        </span>
        <span className="text-[11px] text-zinc-600">
          상태: <strong className="text-zinc-800">{LIVE_STATE_LABEL[liveState]}</strong>
        </span>
        <div className="flex items-center gap-2 ml-auto shrink-0">
          <span className="text-[10px] text-zinc-500">입력 레벨</span>
          <div className="h-1.5 w-28 rounded-full bg-white border border-emerald-200 overflow-hidden">
            <div
              className="h-full bg-emerald-500 rounded-full transition-[width] duration-75"
              style={{ width: levelWidth }}
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="mt-3 px-3 py-2 bg-white border border-red-200 rounded-xl text-[11px] text-red-700">
          {error}
        </div>
      )}
    </div>
  );
}
