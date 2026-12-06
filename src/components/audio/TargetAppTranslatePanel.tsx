'use client';

import type { AppAudioCaptureState } from '@/hooks/useAppAudioCapture';
import type { TargetAppLiveState } from '@/components/studio/useTargetAppRx';
import { LIVE_VOICES } from '@/components/studio/GeminiLivePanel';
import { SourceVolumeControlBar } from '@/components/audio/SourceVolumeControlBar';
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
  liveVoice?: string;
  sourceVolumePercent?: number;
  sourceMuted?: boolean;
  onVoiceChange?: (voice: string) => void;
  onToggleDubbing?: (enabled: boolean) => void;
  onToggleSourceMute?: () => void;
  onSourceVolumeChange?: (percent: number) => void;
  onSelectPid: (pid: number | null) => void;
  onRefreshApps: () => void;
  onStartCapture?: () => void;
  onStopCapture?: () => void;
  onStartTranslate: () => void;
  onStopTranslate: () => void;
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
  liveVoice = 'auto',
  sourceVolumePercent = 20,
  sourceMuted = false,
  onVoiceChange,
  onToggleDubbing,
  onToggleSourceMute,
  onSourceVolumeChange,
  onSelectPid,
  onRefreshApps,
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
    <div
      className={`rounded-2xl border p-3.5 transition-colors flex flex-col justify-between gap-2.5 ${
        isTranslating || isConnecting
          ? 'border-emerald-300 bg-emerald-50/70'
          : 'border-zinc-200 bg-white'
      }`}
    >
      {/* Row 1: 제목 + 더빙 토글 + 레벨 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isTranslating
                ? 'bg-emerald-500 animate-pulse'
                : isConnecting || isCapturing
                  ? 'bg-teal-500 animate-pulse'
                  : 'bg-zinc-300'
            }`}
          />
          <span className="text-xs font-bold text-zinc-900 truncate">🎧 상대방 듣기</span>
          <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full shrink-0">
            자동감지 → {targetLanguageLabel}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onVoiceChange && dubbingEnabled && (
            <select
              value={liveVoice}
              onChange={(e) => onVoiceChange(e.target.value)}
              disabled={isConnecting || isTranslating || isStopping}
              title="더빙 목소리 선택"
              aria-label="더빙 목소리 선택"
              className="h-7 max-w-[140px] px-2 text-[11px] bg-white border border-zinc-200 rounded-lg text-zinc-700 focus:outline-none disabled:opacity-50"
            >
              {LIVE_VOICES.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.label}
                </option>
              ))}
            </select>
          )}
          {onToggleDubbing && (
            <button
              type="button"
              onClick={() => onToggleDubbing(!dubbingEnabled)}
              title="상대방 말을 실시간 AI 음성으로 이어폰 출력"
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                dubbingEnabled
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                  : 'bg-zinc-50 border-zinc-200 text-zinc-500 hover:bg-zinc-100'
              }`}
            >
              {dubbingEnabled ? '🔊 더빙' : '🔇 자막만'}
            </button>
          )}
          <div className="h-1.5 w-14 rounded-full bg-zinc-100 overflow-hidden" title="앱 입력 레벨">
            <div
              className="h-full bg-emerald-500 rounded-full transition-[width] duration-75"
              style={{ width: levelWidth }}
            />
          </div>
        </div>
      </div>

      {/* Row 2: 앱 선택 + 새로고침 + 통역 시작 */}
      <div className="flex items-center gap-2">
        <select
          value={selectedPid ?? ''}
          onChange={(e) => {
            const v = Number(e.target.value);
            onSelectPid(Number.isInteger(v) && v > 0 ? v : null);
          }}
          disabled={isCapturing || isConnecting || isTranslating}
          className="flex-1 min-w-0 h-9 px-3 text-xs bg-zinc-50 border border-zinc-200 rounded-xl text-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
        >
          {apps.length === 0 ? (
            <option value="">실행 중인 앱 없음 (Zoom / Teams / WeChat)</option>
          ) : (
            apps.map((app) => (
              <option key={app.pid} value={app.pid}>
                {app.hasActiveAudio ? '🔊 ' : ''}
                {app.title} ({app.name})
              </option>
            ))
          )}
        </select>

        <button
          type="button"
          onClick={onRefreshApps}
          disabled={isScanning || isCapturing || isTranslating}
          title="실행 중인 앱 목록 새로고침"
          className="h-9 w-9 shrink-0 bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 text-zinc-700 text-xs font-semibold rounded-xl disabled:opacity-50 transition-colors flex items-center justify-center"
        >
          {isScanning ? '…' : '↻'}
        </button>

        {!isTranslating && !isConnecting ? (
          <button
            type="button"
            onClick={onStartTranslate}
            disabled={!canStartTranslate}
            className="h-9 px-4 shrink-0 bg-emerald-600 hover:bg-emerald-700 disabled:bg-zinc-200 disabled:text-zinc-400 text-white text-xs font-semibold rounded-xl transition-colors"
          >
            {!apiKeyReady ? authMissingLabel : hasSelection ? '통역 시작' : '앱 선택'}
          </button>
        ) : (
          <button
            type="button"
            onClick={onStopTranslate}
            disabled={isStopping}
            className="h-9 px-4 shrink-0 bg-red-500 hover:bg-red-600 disabled:bg-zinc-300 text-white text-xs font-semibold rounded-xl transition-colors"
          >
            {isConnecting ? '연결 중...' : isStopping ? '정리 중...' : '중지'}
          </button>
        )}
      </div>

      {dubbingEnabled && onToggleSourceMute && onSourceVolumeChange && (
        <SourceVolumeControlBar
          volumePercent={sourceVolumePercent}
          muted={sourceMuted}
          accent="emerald"
          onToggleMute={onToggleSourceMute}
          onChangeVolume={onSourceVolumeChange}
        />
      )}

      {error && (
        <div className="px-3 py-1.5 bg-red-50 border border-red-200 rounded-xl text-[11px] text-red-700">
          {error}
        </div>
      )}
    </div>
  );
}
