'use client';

import type { BrowserTabAudioCaptureState } from '@/hooks/useBrowserTabAudioCapture';
import { SourceVolumeControlBar } from '@/components/audio/SourceVolumeControlBar';
import { LevelBar } from '@/components/studio/LevelBar';
import { useStudioI18n } from '@/components/studio/StudioI18nProvider';
import { getLiveVoiceOptions } from '@/lib/studioI18n';
import {
  DubbingModeToggle,
  GlobeIcon,
  HeadphonesWaveIcon,
  PlayIcon,
  StopIcon,
} from '@/components/studio/StudioIcons';

export type BrowserTabLiveTranslateState =
  | 'idle'
  | 'captured'
  | 'connecting'
  | 'translating'
  | 'stopping'
  | 'stopped'
  | 'error';

type BrowserTabTranslatePanelProps = {
  state: BrowserTabAudioCaptureState;
  sourceLabel: string;
  error: string | null;
  level: number;
  hasAudioTrack: boolean;
  targetLanguageLabel: string;
  txLanguageLabel?: string;
  liveState: BrowserTabLiveTranslateState;
  isPreparing?: boolean;
  liveError: string | null;
  apiKeyReady: boolean;
  authMissingLabel?: string;
  dubbingEnabled?: boolean;
  liveVoice?: string;
  sourceVolumePercent?: number;
  sourceMuted?: boolean;
  canControlSourceVolume?: boolean;
  onVoiceChange?: (voice: string) => void;
  onToggleDubbing?: (enabled: boolean) => void;
  onToggleSourceMute?: () => void;
  onSourceVolumeChange?: (percent: number) => void;
  onStartCapture: () => void;
  onStopCapture: () => void;
  onStartTranslate: () => void;
  onStopTranslate: () => void;
};

export function BrowserTabTranslatePanel({
  state,
  sourceLabel,
  error,
  level,
  hasAudioTrack,
  targetLanguageLabel,
  liveState,
  isPreparing = false,
  liveError,
  apiKeyReady,
  authMissingLabel,
  dubbingEnabled = true,
  liveVoice = 'auto',
  sourceVolumePercent = 20,
  sourceMuted = false,
  canControlSourceVolume,
  onVoiceChange,
  onToggleDubbing,
  onToggleSourceMute,
  onSourceVolumeChange,
  onStartCapture,
  onStopCapture,
  onStartTranslate,
  onStopTranslate,
}: BrowserTabTranslatePanelProps) {
  const { uiLang, isKo } = useStudioI18n();
  const voiceOptions = getLiveVoiceOptions(uiLang);
  const resolvedAuthMissing = authMissingLabel ?? (isKo ? 'API 키 필요' : 'API Key Needed');
  const isSelecting = state === 'selecting';
  const isSharing = state === 'sharing';
  const isLiveConnecting = liveState === 'connecting' || isPreparing;
  const isLiveTranslating = liveState === 'translating';
  const isLiveStopping = liveState === 'stopping';
  const canStartTranslate = isSharing && hasAudioTrack && !isLiveConnecting && !isLiveTranslating && !isLiveStopping;

  return (
    <div className="select-none flex flex-col">
      {/* 상단 좌측 엣지 채널 탭 */}
      <div className="flex items-end">
        <div
          className={`ts-deck-tab ${
            isLiveTranslating || isLiveConnecting ? 'ts-deck-tab-blue' : ''
          }`}
        >
          <div className="w-7 h-7 rounded-lg bg-blue-50 border border-blue-200/80 text-blue-700 flex items-center justify-center shrink-0">
            <HeadphonesWaveIcon size={17} />
          </div>
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isLiveTranslating
                ? 'bg-emerald-500 animate-pulse'
                : isLiveConnecting || isSharing
                  ? 'bg-blue-500 animate-pulse'
                  : 'bg-zinc-300'
            }`}
          />
          <span className="text-[13px] font-bold tracking-tight text-zinc-900 whitespace-nowrap">
            {isKo ? '브라우저 탭 듣기' : 'Listen to Browser Tab'}
          </span>
          <span className="text-[10px] font-bold tracking-wider text-blue-700 bg-blue-50 border border-blue-200/80 px-1.5 py-0.5 rounded-md">
            RX
          </span>
        </div>
      </div>

      {/* 카드 본체 */}
      <div
        className={`ts-card-deck flex-1 rounded-2xl rounded-tl-none p-3.5 flex flex-col justify-between gap-2.5 ${
          isLiveTranslating || isLiveConnecting ? 'ts-card-deck-blue' : ''
        }`}
      >
        {/* Row 1: 언어 방향 배지 + 더빙 토글 + 레벨 */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200/80 px-2.5 py-0.5 rounded-full truncate">
            {isKo ? '자동감지' : 'Auto'} → {targetLanguageLabel}
          </span>

          <div className="flex items-center gap-2 shrink-0">
            {onToggleDubbing && (
              <DubbingModeToggle
                enabled={dubbingEnabled}
                accent="blue"
                onChange={onToggleDubbing}
              />
            )}
            <div title={isKo ? '탭 입력 레벨' : 'Tab audio input level'}>
              <LevelBar level={level} color="bg-gradient-to-r from-blue-400 to-blue-600" />
            </div>
          </div>
        </div>

      {/* Row 2: 공유 상태 + 공유/통역 버튼 */}
      <div className="flex items-center gap-2">
        <div className="ts-well flex-1 min-w-0 h-9 px-3 rounded-xl flex items-center text-xs text-zinc-600 font-medium">
          <span className="truncate">
            {isSharing && hasAudioTrack
              ? sourceLabel || (isKo ? '브라우저/탭 오디오 연결됨' : 'Browser tab audio connected')
              : isKo
                ? 'Meet · Teams 웹 · YouTube 탭을 공유해 주세요'
                : 'Share a Meet, Teams Web, or YouTube tab'}
          </span>
        </div>

        {!isSharing ? (
          <button
            type="button"
            onClick={onStartCapture}
            disabled={isSelecting}
            className="ts-btn ts-btn-blue h-9 px-3.5 shrink-0 text-xs font-semibold rounded-xl"
          >
            <GlobeIcon size={13} />
            <span>{isSelecting ? (isKo ? '선택 중...' : 'Selecting...') : isKo ? '탭 공유' : 'Share Tab'}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onStopCapture}
            disabled={isLiveTranslating || isLiveConnecting}
            className="ts-btn ts-btn-surface h-9 px-3 shrink-0 text-xs font-semibold rounded-xl"
          >
            {isKo ? '공유 중지' : 'Stop Share'}
          </button>
        )}

        {!isLiveTranslating && !isLiveConnecting ? (
          <button
            type="button"
            onClick={onStartTranslate}
            disabled={!canStartTranslate}
            className="ts-btn ts-btn-primary h-9 px-4 shrink-0 text-xs font-semibold rounded-xl"
          >
            <PlayIcon size={12} />
            <span>{!apiKeyReady ? resolvedAuthMissing : isKo ? '통역 시작' : 'Start'}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onStopTranslate}
            disabled={isLiveStopping}
            className="ts-btn ts-btn-danger h-9 px-4 shrink-0 text-xs font-semibold rounded-xl"
          >
            {isLiveConnecting ? (
              <span className="w-3 h-3 border-2 border-white/35 border-t-white rounded-full animate-spin" />
            ) : (
              <StopIcon size={11} />
            )}
            <span>
              {isLiveConnecting
                ? isKo
                  ? '연결 중...'
                  : 'Connecting...'
                : isLiveStopping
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
                disabled={isLiveConnecting || isLiveTranslating || isLiveStopping}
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
              accent="blue"
              unsupportedHint={
                isSharing && canControlSourceVolume === false
                  ? isKo
                    ? '[Chrome 탭] 단위로 공유하면 원음 음소거·볼륨 조절을 사용할 수 있습니다.'
                    : 'Share a single Chrome Tab (not entire screen) to mute or adjust original volume.'
                  : undefined
              }
              onToggleMute={onToggleSourceMute}
              onChangeVolume={onSourceVolumeChange}
            />
          )}
        </div>
      )}

      {error && (
        <div className="px-3 py-1.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-800">
          {error}
        </div>
      )}

      {liveError && (
        <div className="px-3 py-1.5 bg-red-50 border border-red-200 rounded-xl text-[11px] text-red-700">
          {liveError}
        </div>
      )}
      </div>
    </div>
  );
}
