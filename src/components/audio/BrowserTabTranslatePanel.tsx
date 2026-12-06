'use client';

import type { BrowserTabAudioCaptureState } from '@/hooks/useBrowserTabAudioCapture';
import { LIVE_VOICES } from '@/components/studio/GeminiLivePanel';
import { SourceVolumeControlBar } from '@/components/audio/SourceVolumeControlBar';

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
  liveError,
  apiKeyReady,
  authMissingLabel = 'API 키 필요',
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
  const isSelecting = state === 'selecting';
  const isSharing = state === 'sharing';
  const isLiveConnecting = liveState === 'connecting';
  const isLiveTranslating = liveState === 'translating';
  const isLiveStopping = liveState === 'stopping';
  const canStartTranslate = isSharing && hasAudioTrack && !isLiveConnecting && !isLiveTranslating && !isLiveStopping;
  const levelWidth = `${Math.round(level * 100)}%`;

  return (
    <div
      className={`rounded-2xl border p-3.5 transition-colors flex flex-col justify-between gap-2.5 ${
        isLiveTranslating || isLiveConnecting
          ? 'border-blue-300 bg-blue-50/70'
          : 'border-zinc-200 bg-white'
      }`}
    >
      {/* Row 1: 제목 + 더빙 토글 + 레벨 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isLiveTranslating
                ? 'bg-emerald-500 animate-pulse'
                : isLiveConnecting || isSharing
                  ? 'bg-blue-500 animate-pulse'
                  : 'bg-zinc-300'
            }`}
          />
          <span className="text-xs font-bold text-zinc-900 truncate">🌐 브라우저 탭 듣기</span>
          <span className="text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full shrink-0">
            자동감지 → {targetLanguageLabel}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onVoiceChange && dubbingEnabled && (
            <select
              value={liveVoice}
              onChange={(e) => onVoiceChange(e.target.value)}
              disabled={isLiveConnecting || isLiveTranslating || isLiveStopping}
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
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                dubbingEnabled
                  ? 'bg-blue-50 border-blue-200 text-blue-800 hover:bg-blue-100'
                  : 'bg-zinc-50 border-zinc-200 text-zinc-500 hover:bg-zinc-100'
              }`}
            >
              {dubbingEnabled ? '🔊 더빙' : '🔇 자막만'}
            </button>
          )}
          <div className="h-1.5 w-14 rounded-full bg-zinc-100 overflow-hidden" title="탭 입력 레벨">
            <div className="h-full bg-blue-500 rounded-full transition-[width] duration-75" style={{ width: levelWidth }} />
          </div>
        </div>
      </div>

      {/* Row 2: 공유 상태 + 공유/통역 버튼 */}
      <div className="flex items-center gap-2">
        <div className="flex-1 min-w-0 h-9 px-3 bg-zinc-50 border border-zinc-200 rounded-xl flex items-center text-xs text-zinc-600 truncate">
          {isSharing && hasAudioTrack
            ? sourceLabel || '브라우저/탭 오디오 연결됨'
            : 'Meet · Teams 웹 · YouTube 탭을 공유해 주세요'}
        </div>

        {!isSharing ? (
          <button
            type="button"
            onClick={onStartCapture}
            disabled={isSelecting}
            className="h-9 px-3.5 shrink-0 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white text-xs font-semibold rounded-xl transition-colors"
          >
            {isSelecting ? '선택 중...' : '탭 공유'}
          </button>
        ) : (
          <button
            type="button"
            onClick={onStopCapture}
            disabled={isLiveTranslating || isLiveConnecting}
            className="h-9 px-3 shrink-0 bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 text-zinc-700 disabled:opacity-50 text-xs font-medium rounded-xl transition-colors"
          >
            공유 중지
          </button>
        )}

        {!isLiveTranslating && !isLiveConnecting ? (
          <button
            type="button"
            onClick={onStartTranslate}
            disabled={!canStartTranslate}
            className="h-9 px-4 shrink-0 bg-indigo-600 hover:bg-indigo-700 disabled:bg-zinc-200 disabled:text-zinc-400 text-white text-xs font-semibold rounded-xl transition-colors"
          >
            {!apiKeyReady ? authMissingLabel : '통역 시작'}
          </button>
        ) : (
          <button
            type="button"
            onClick={onStopTranslate}
            disabled={isLiveStopping}
            className="h-9 px-4 shrink-0 bg-red-500 hover:bg-red-600 disabled:bg-zinc-300 text-white text-xs font-semibold rounded-xl transition-colors"
          >
            {isLiveConnecting ? '연결 중...' : isLiveStopping ? '정리 중...' : '중지'}
          </button>
        )}
      </div>

      {dubbingEnabled && onToggleSourceMute && onSourceVolumeChange && (
        <SourceVolumeControlBar
          volumePercent={sourceVolumePercent}
          muted={sourceMuted}
          accent="blue"
          unsupportedHint={
            isSharing && canControlSourceVolume === false
              ? '[Chrome 탭] 단위로 공유하면 원음 음소거·볼륨 조절을 사용할 수 있습니다.'
              : undefined
          }
          onToggleMute={onToggleSourceMute}
          onChangeVolume={onSourceVolumeChange}
        />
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
  );
}
