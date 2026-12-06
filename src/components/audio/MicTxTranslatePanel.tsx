'use client';

import { LIVE_VOICES } from '@/components/studio/GeminiLivePanel';
import { MicLevelMeter } from '@/components/studio/LevelBar';
import type { MicTxState } from '@/components/studio/useMicTxTranslate';

export function MicTxTranslatePanel({
  txState,
  txError,
  txWarning,
  sysLangLabel,
  hasVirtualMic,
  virtualMicLabel,
  txVoice,
  previewInEarphone,
  apiKeyReady,
  authMissingLabel = 'API 키 필요',
  getMicLevel,
  onVoiceChange,
  onTogglePreview,
  onOpenAudioSettings,
  onStart,
  onStop,
}: {
  txState: MicTxState;
  txError: string | null;
  txWarning: string | null;
  micLangLabel?: string;
  sysLangLabel: string;
  hasVirtualMic: boolean;
  virtualMicLabel: string;
  txVoice: string;
  previewInEarphone: boolean;
  apiKeyReady: boolean;
  authMissingLabel?: string;
  getMicLevel: () => number;
  onVoiceChange: (voice: string) => void;
  onTogglePreview: (enabled: boolean) => void;
  onOpenAudioSettings?: () => void;
  onStart: () => void;
  onStop: () => void;
}) {
  const isConnecting = txState === 'connecting';
  const isTransmitting = txState === 'transmitting';
  const isActive = isConnecting || isTransmitting;

  return (
    <div
      className={`rounded-2xl border p-3.5 transition-colors flex flex-col justify-between gap-2.5 ${
        isActive ? 'border-violet-300 bg-violet-50/70' : 'border-zinc-200 bg-white'
      }`}
    >
      {/* Row 1: 제목 + 모드 배지 + 마이크 레벨 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isTransmitting
                ? 'bg-violet-500 animate-pulse'
                : isConnecting
                  ? 'bg-indigo-500 animate-pulse'
                  : 'bg-zinc-300'
            }`}
          />
          <span className="text-xs font-bold text-zinc-900 truncate">🎙 내 말 보내기</span>
          <span className="text-[11px] font-medium text-violet-700 bg-violet-50 border border-violet-200 px-2 py-0.5 rounded-full shrink-0">
            송출 → {sysLangLabel}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenAudioSettings}
            title={
              hasVirtualMic
                ? `송출 대상: ${virtualMicLabel} (클릭하여 오디오 장치 변경)`
                : '이어폰 미리듣기 모드 (클릭하여 가상 마이크 설정)'
            }
            className={`text-[10px] font-medium px-2 py-0.5 rounded-full border transition max-w-[150px] truncate ${
              hasVirtualMic
                ? 'bg-violet-50 hover:bg-violet-100 text-violet-700 border-violet-200'
                : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200'
            }`}
          >
            {hasVirtualMic ? `📡 ${virtualMicLabel}` : '🎧 미리듣기 · 장치설정'}
          </button>
          <MicLevelMeter getLevel={getMicLevel} active={isActive} color="bg-violet-600" />
        </div>
      </div>

      {/* Row 2: 목소리 선택 + 미리듣기 + 시작 버튼 */}
      <div className="flex items-center gap-2">
        <select
          value={txVoice}
          onChange={(e) => onVoiceChange(e.target.value)}
          disabled={isActive}
          title="송출 목소리"
          className="flex-1 min-w-0 h-9 px-3 text-xs bg-zinc-50 border border-zinc-200 rounded-xl text-zinc-800 focus:outline-none disabled:opacity-50"
        >
          {LIVE_VOICES.map((v) => (
            <option key={v.name} value={v.name}>
              {v.label}
            </option>
          ))}
        </select>

        {hasVirtualMic && (
          <label className="h-9 px-2.5 bg-zinc-50 border border-zinc-200 rounded-xl flex items-center gap-1.5 text-[11px] text-zinc-600 cursor-pointer select-none shrink-0">
            <input
              type="checkbox"
              checked={previewInEarphone}
              onChange={(e) => onTogglePreview(e.target.checked)}
              className="accent-violet-600 rounded"
            />
            <span>미리듣기</span>
          </label>
        )}

        {!isActive ? (
          <button
            type="button"
            onClick={onStart}
            className="h-9 px-4 shrink-0 bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold rounded-xl transition-colors"
          >
            {!apiKeyReady ? authMissingLabel : '내 말 통역 시작'}
          </button>
        ) : (
          <button
            type="button"
            onClick={onStop}
            className="h-9 px-4 shrink-0 bg-red-500 hover:bg-red-600 text-white text-xs font-semibold rounded-xl transition-colors"
          >
            {isConnecting ? '연결 중...' : '중지'}
          </button>
        )}
      </div>

      {txWarning && (
        <div className="px-3 py-1.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-800">
          {txWarning}
        </div>
      )}

      {txError && (
        <div className="px-3 py-1.5 bg-red-50 border border-red-200 rounded-xl text-[11px] text-red-700">
          {txError}
        </div>
      )}
    </div>
  );
}
