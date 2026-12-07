'use client';

import type { AppAudioCaptureState } from '@/hooks/useAppAudioCapture';
import type { TargetAppLiveState } from '@/components/studio/useTargetAppRx';
import { SourceVolumeControlBar } from '@/components/audio/SourceVolumeControlBar';
import { LevelBar } from '@/components/studio/LevelBar';
import { useStudioI18n } from '@/components/studio/StudioI18nProvider';
import {
  DubbingModeToggle,
  HeadphonesWaveIcon,
  PlayIcon,
  RefreshIcon,
  StopIcon,
} from '@/components/studio/StudioIcons';
import type { CaptureTargetApp } from '@/lib/appAudioCapture';
import { getLiveVoiceOptions } from '@/lib/studioI18n';

type TargetAppTranslatePanelProps = {
  apps: CaptureTargetApp[];
  selectedPid: number | null;
  captureState: AppAudioCaptureState;
  isScanning: boolean;
  level: number;
  targetLanguageLabel: string;
  liveState: TargetAppLiveState;
  isPreparing?: boolean;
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
  isPreparing = false,
  error,
  apiKeyReady,
  authMissingLabel,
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
  const { uiLang, isKo } = useStudioI18n();
  const voiceOptions = getLiveVoiceOptions(uiLang);
  const resolvedAuthMissing = authMissingLabel ?? (isKo ? 'API 키 필요' : 'API Key Needed');
  const isCapturing = captureState === 'capturing';
  const isStartingCapture = captureState === 'starting';
  const isConnecting = liveState === 'connecting' || isPreparing;
  const isTranslating = liveState === 'translating';
  const isStopping = liveState === 'stopping';
  const hasSelection = selectedPid !== null && apps.some((a) => a.pid === selectedPid);
  const canStartTranslate = hasSelection && !isConnecting && !isTranslating && !isStopping && !isStartingCapture;

  return (
    <div className="select-none flex flex-col">
      {/* 상단 좌측 엣지 채널 탭 */}
      <div className="flex items-end">
        <div
          className={`ts-deck-tab ${
            isTranslating || isConnecting ? 'ts-deck-tab-emerald' : ''
          }`}
        >
          <div className="w-7 h-7 rounded-lg bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center shrink-0">
            <HeadphonesWaveIcon size={17} />
          </div>
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isTranslating
                ? 'bg-emerald-500 animate-pulse'
                : isConnecting || isCapturing
                  ? 'bg-teal-500 animate-pulse'
                  : 'bg-zinc-300'
            }`}
          />
          <span className="text-[13px] font-bold tracking-tight text-zinc-900 whitespace-nowrap">
            {isKo ? '상대방 듣기' : 'Listen to App'}
          </span>
          <span className="text-[10px] font-bold tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-1.5 py-0.5 rounded-md">
            RX
          </span>
        </div>
      </div>

      {/* 카드 본체 */}
      <div
        className={`ts-card-deck flex-1 rounded-2xl rounded-tl-none p-3.5 flex flex-col justify-between gap-2.5 ${
          isTranslating || isConnecting ? 'ts-card-deck-emerald' : ''
        }`}
      >
        {/* Row 1: 언어 방향 배지 + 더빙 토글 + 레벨 */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2.5 py-0.5 rounded-full truncate">
            {isKo ? '자동감지' : 'Auto'} → {targetLanguageLabel}
          </span>

          <div className="flex items-center gap-2 shrink-0">
            {onToggleDubbing && (
              <DubbingModeToggle
                enabled={dubbingEnabled}
                accent="emerald"
                onChange={onToggleDubbing}
              />
            )}
            <div title={isKo ? '앱 입력 레벨' : 'App audio input level'}>
              <LevelBar level={level} color="bg-gradient-to-r from-emerald-400 to-emerald-600" />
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
          className="ts-select flex-1 min-w-0 h-9 px-3 text-xs rounded-xl text-zinc-800 font-medium"
        >
          {apps.length === 0 ? (
            <option value="">
              {isKo ? '실행 중인 앱 없음 (Zoom / Teams / WeChat)' : 'No running audio apps (Zoom / Teams / WeChat)'}
            </option>
          ) : (
            apps.map((app) => (
              <option key={app.pid} value={app.pid}>
                {app.hasActiveAudio ? '● ' : ''}
                {app.title} ({app.name})
              </option>
            ))
          )}
        </select>

        <button
          type="button"
          onClick={onRefreshApps}
          disabled={isScanning || isCapturing || isTranslating}
          title={isKo ? '실행 중인 앱 목록 새로고침' : 'Refresh running apps list'}
          aria-label={isKo ? '실행 중인 앱 목록 새로고침' : 'Refresh running apps list'}
          className="ts-btn ts-btn-surface h-9 w-9 shrink-0 rounded-xl text-zinc-700"
        >
          <RefreshIcon size={14} className={isScanning ? 'animate-spin text-emerald-600' : ''} />
        </button>

        {!isTranslating && !isConnecting ? (
          <button
            type="button"
            onClick={onStartTranslate}
            disabled={!canStartTranslate}
            className="ts-btn ts-btn-emerald h-9 px-4 shrink-0 text-xs font-semibold rounded-xl"
          >
            <PlayIcon size={12} />
            <span>
              {!apiKeyReady
                ? resolvedAuthMissing
                : hasSelection
                  ? isKo
                    ? '통역 시작'
                    : 'Start'
                  : isKo
                    ? '앱 선택'
                    : 'Select App'}
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onStopTranslate}
            disabled={isStopping}
            className="ts-btn ts-btn-danger h-9 px-4 shrink-0 text-xs font-semibold rounded-xl"
          >
            {isConnecting ? (
              <span className="w-3 h-3 border-2 border-white/35 border-t-white rounded-full animate-spin" />
            ) : (
              <StopIcon size={11} />
            )}
            <span>
              {isConnecting
                ? isKo
                  ? '연결 중...'
                  : 'Connecting...'
                : isStopping
                  ? isKo
                    ? '정리 중...'
                    : 'Stopping...'
                  : isKo
                    ? '중지'
                    : 'Stop'}
            </span>
          </button>
        )}
      </div>

      {dubbingEnabled && (onVoiceChange || (onToggleSourceMute && onSourceVolumeChange)) && (
        <div className="ts-well rounded-xl px-2.5 py-2 space-y-1.5">
          {onVoiceChange && (
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-zinc-500 whitespace-nowrap shrink-0">
                {isKo ? '더빙 음성' : 'Dub Voice'}
              </span>
              <select
                value={liveVoice}
                onChange={(e) => onVoiceChange(e.target.value)}
                disabled={isConnecting || isTranslating || isStopping}
                title={isKo ? '더빙 목소리 선택' : 'Select dubbing voice'}
                aria-label={isKo ? '더빙 목소리 선택' : 'Select dubbing voice'}
                className="ts-select flex-1 min-w-0 h-7 px-2.5 text-[11px] rounded-lg text-zinc-800 font-medium"
              >
                {voiceOptions.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          {onToggleSourceMute && onSourceVolumeChange && (
            <SourceVolumeControlBar
              embedded={Boolean(onVoiceChange)}
              volumePercent={sourceVolumePercent}
              muted={sourceMuted}
              accent="emerald"
              onToggleMute={onToggleSourceMute}
              onChangeVolume={onSourceVolumeChange}
            />
          )}
        </div>
      )}

      {error && (
        <div className="px-3 py-1.5 bg-red-50 border border-red-200 rounded-xl text-[11px] text-red-700">
          {error}
        </div>
      )}
      </div>
    </div>
  );
}
