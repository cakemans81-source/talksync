'use client';

import { LIVE_VOICES } from '@/components/studio/GeminiLivePanel';
import { MicLevelMeter } from '@/components/studio/LevelBar';
import type { MicTxState } from '@/components/studio/useMicTxTranslate';
import type { VoiceSelfTestState } from '@/components/studio/useVoiceSelfTest';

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
  selfTestState = 'idle',
  selfTestRemainingMs = 5000,
  selfTestSourceText = '',
  selfTestTranslatedText = '',
  selfTestError = null,
  onVoiceChange,
  onTogglePreview,
  onOpenAudioSettings,
  onStart,
  onStop,
  onStartSelfTest,
  onFinishSelfTestEarly,
  onReplaySelfTest,
  onStopSelfTestPlayback,
  onDismissSelfTest,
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
  selfTestState?: VoiceSelfTestState;
  selfTestRemainingMs?: number;
  selfTestSourceText?: string;
  selfTestTranslatedText?: string;
  selfTestError?: string | null;
  onVoiceChange: (voice: string) => void;
  onTogglePreview: (enabled: boolean) => void;
  onOpenAudioSettings?: () => void;
  onStart: () => void;
  onStop: () => void;
  onStartSelfTest?: () => void;
  onFinishSelfTestEarly?: () => void;
  onReplaySelfTest?: () => void;
  onStopSelfTestPlayback?: () => void;
  onDismissSelfTest?: () => void;
}) {
  const isConnecting = txState === 'connecting';
  const isTransmitting = txState === 'transmitting';
  const isActive = isConnecting || isTransmitting;
  const isSelfTestBusy =
    selfTestState === 'connecting' ||
    selfTestState === 'recording' ||
    selfTestState === 'synthesizing';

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
          disabled={isActive || isSelfTestBusy}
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

        {!isActive && onStartSelfTest && (
          <button
            type="button"
            disabled={isSelfTestBusy}
            onClick={onStartSelfTest}
            title="5초간 내 목소리를 녹음해 복제된 외국어 음성을 바로 들어봅니다"
            className="h-9 px-2.5 shrink-0 bg-violet-50 hover:bg-violet-100 border border-violet-200 text-violet-700 disabled:opacity-50 text-xs font-semibold rounded-xl transition-colors"
          >
            🎤 5초 테스트
          </button>
        )}

        {!isActive ? (
          <button
            type="button"
            disabled={isSelfTestBusy}
            onClick={onStart}
            className="h-9 px-4 shrink-0 bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-semibold rounded-xl transition-colors"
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

      {/* Row 3 (선택): 5초 복제 음성 셀프 테스트 카드 */}
      {selfTestState !== 'idle' && (
        <div className="rounded-xl bg-violet-50/75 border border-violet-200/80 px-3 py-2.5 space-y-2 text-xs">
          {selfTestState === 'connecting' && (
            <div className="flex items-center justify-between gap-2 text-violet-800">
              <span className="font-medium">⏳ 통역 엔진에 연결하는 중...</span>
              <button
                type="button"
                onClick={onDismissSelfTest}
                className="text-[11px] text-zinc-500 hover:text-zinc-800 px-2 py-0.5 rounded hover:bg-white/70"
              >
                취소
              </button>
            </div>
          )}

          {selfTestState === 'recording' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
                  <span className="font-semibold text-zinc-900 truncate">
                    마이크로 한 문장 말씀해 주세요
                  </span>
                  <span className="text-[11px] font-mono font-bold text-violet-700 tabular-nums shrink-0">
                    {(selfTestRemainingMs / 1000).toFixed(1)}초
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={onFinishSelfTestEarly}
                    className="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-semibold transition-colors"
                  >
                    바로 듣기
                  </button>
                  <button
                    type="button"
                    onClick={onDismissSelfTest}
                    className="px-2 py-1 rounded-lg text-[11px] text-zinc-500 hover:text-zinc-800 hover:bg-white/70"
                  >
                    취소
                  </button>
                </div>
              </div>
              <div className="h-1.5 w-full rounded-full bg-violet-200/70 overflow-hidden">
                <div
                  className="h-full bg-violet-600 rounded-full transition-[width] duration-100"
                  style={{
                    width: `${Math.min(100, Math.max(0, ((5000 - selfTestRemainingMs) / 5000) * 100))}%`,
                  }}
                />
              </div>
              {(selfTestSourceText || selfTestTranslatedText) && (
                <p className="text-[11px] text-zinc-600 truncate">
                  {selfTestSourceText || selfTestTranslatedText}
                </p>
              )}
            </div>
          )}

          {selfTestState === 'synthesizing' && (
            <div className="flex items-center justify-between gap-2 text-violet-800">
              <span className="font-medium">✨ 목소리 복제 · {sysLangLabel} 음성 생성 중...</span>
              <button
                type="button"
                onClick={onDismissSelfTest}
                className="text-[11px] text-zinc-500 hover:text-zinc-800 px-2 py-0.5 rounded hover:bg-white/70"
              >
                취소
              </button>
            </div>
          )}

          {(selfTestState === 'playing' || selfTestState === 'ready') && (
            <div className="space-y-2">
              <div className="rounded-lg bg-white/90 border border-violet-100 px-2.5 py-2 space-y-1">
                {selfTestSourceText && (
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    <span className="font-semibold text-zinc-600 mr-1.5">원문</span>
                    {selfTestSourceText}
                  </p>
                )}
                <p className="text-xs font-medium text-zinc-900 leading-relaxed">
                  <span className="text-[11px] font-semibold text-violet-700 mr-1.5">
                    {sysLangLabel}
                  </span>
                  {selfTestTranslatedText || '(번역 음성이 생성되었습니다)'}
                </p>
              </div>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5">
                  {selfTestState === 'playing' ? (
                    <button
                      type="button"
                      onClick={onStopSelfTestPlayback}
                      className="px-2.5 py-1 rounded-lg bg-red-500 hover:bg-red-600 text-white text-[11px] font-semibold transition-colors"
                    >
                      ⏹ 재생 중지
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onReplaySelfTest}
                      className="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-semibold transition-colors"
                    >
                      🔊 다시 듣기
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onStartSelfTest}
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-200 text-zinc-700 text-[11px] font-medium transition-colors"
                  >
                    🔄 다시 5초 녹음
                  </button>
                </div>
                <button
                  type="button"
                  onClick={onDismissSelfTest}
                  className="text-[11px] text-zinc-400 hover:text-zinc-700 px-2 py-1 rounded-lg hover:bg-white/70"
                >
                  닫기
                </button>
              </div>
            </div>
          )}

          {selfTestState === 'error' && (
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] text-red-700 font-medium">
                {selfTestError || '셀프 테스트 중 오류가 발생했습니다.'}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={onStartSelfTest}
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-zinc-100 border border-red-200 text-red-700 text-[11px] font-semibold transition-colors"
                >
                  🔄 다시 시도
                </button>
                <button
                  type="button"
                  onClick={onDismissSelfTest}
                  className="text-[11px] text-zinc-500 hover:text-zinc-800 px-2 py-1"
                >
                  닫기
                </button>
              </div>
            </div>
          )}
        </div>
      )}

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
