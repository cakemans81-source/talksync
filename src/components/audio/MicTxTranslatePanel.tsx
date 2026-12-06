'use client';

import { LIVE_VOICES } from '@/components/studio/GeminiLivePanel';
import { MicLevelMeter } from '@/components/studio/LevelBar';
import type { MicTxState } from '@/components/studio/useMicTxTranslate';

export function MicTxTranslatePanel({
  txState,
  txError,
  txWarning,
  micLangLabel,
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
  onStart,
  onStop,
}: {
  txState: MicTxState;
  txError: string | null;
  txWarning: string | null;
  micLangLabel: string;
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
  onStart: () => void;
  onStop: () => void;
}) {
  const isConnecting = txState === 'connecting';
  const isTransmitting = txState === 'transmitting';
  const isActive = isConnecting || isTransmitting;

  return (
    <div
      className={`mb-4 rounded-2xl border px-4 py-3 transition-colors ${
        isActive
          ? 'bg-violet-50/70 border-violet-200'
          : 'bg-white border-zinc-200'
      }`}
    >
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={`w-2 h-2 rounded-full ${
                isTransmitting
                  ? 'bg-violet-500 animate-pulse'
                  : isConnecting
                    ? 'bg-indigo-500 animate-pulse'
                    : 'bg-zinc-300'
              }`}
            />
            <span className="text-xs font-semibold text-zinc-900">
              🎙 입 — 내 말 실시간 통역 송출 (WeChat · Teams · Zoom 마이크로 전달)
            </span>
            <span
              className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${
                hasVirtualMic
                  ? 'bg-violet-50 text-violet-700 border-violet-200'
                  : 'bg-amber-50 text-amber-700 border-amber-200'
              }`}
            >
              {hasVirtualMic ? `송출 대상: ${virtualMicLabel}` : '미리듣기 / 스피커폰 모드'}
            </span>
          </div>

          <p className="text-[11px] text-zinc-500 mt-1 leading-relaxed">
            내 마이크(<strong className="text-zinc-700">{micLangLabel}</strong>) 말을 실시간 AI 통역하여{' '}
            <strong className="text-zinc-700">{sysLangLabel}</strong> 음성으로 변환 후{' '}
            {hasVirtualMic ? '회의 앱 가상 마이크로 송출합니다.' : '이어폰으로 미리 들려드립니다.'}
          </p>

          <div className="mt-2.5 flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-1.5">
              <label className="text-[11px] text-zinc-400">송출 목소리</label>
              <select
                value={txVoice}
                onChange={(e) => onVoiceChange(e.target.value)}
                disabled={isActive}
                className="h-8 px-2 text-xs bg-white border border-zinc-200 rounded-lg text-zinc-700 focus:outline-none disabled:opacity-50"
              >
                {LIVE_VOICES.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>

            {hasVirtualMic && (
              <label className="flex items-center gap-1.5 text-[11px] text-zinc-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={previewInEarphone}
                  onChange={(e) => onTogglePreview(e.target.checked)}
                  className="accent-violet-600 rounded"
                />
                <span>내 통역 음성 이어폰 미리듣기</span>
              </label>
            )}

            <div className="flex items-center gap-2 ml-auto">
              <span className="text-[10px] text-zinc-400">마이크 입력</span>
              <MicLevelMeter getLevel={getMicLevel} active={isActive} color="bg-violet-600" />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 pt-1">
          {!isActive ? (
            <button
              type="button"
              onClick={onStart}
              className="px-4 py-2 bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold rounded-xl transition-colors shadow shadow-violet-600/20"
            >
              {!apiKeyReady ? authMissingLabel : '🎙 내 말 통역 송출 시작'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onStop}
              className="px-4 py-2 bg-red-500 hover:bg-red-600 text-white text-xs font-semibold rounded-xl transition-colors"
            >
              {isConnecting ? '송출 연결 중...' : '송출 중지'}
            </button>
          )}
        </div>
      </div>

      {!hasVirtualMic && (
        <p className="mt-2 text-[11px] text-amber-700 bg-amber-50/70 border border-amber-200/80 rounded-xl px-3 py-1.5">
          💡 WeChat / Teams 상대방에게 내 통역 음성을 직접 들려주려면 TalkSync 가상 오디오 드라이버(또는 VB-Cable) 설치 후 상대 앱 마이크를 가상 마이크로 지정하세요.
        </p>
      )}

      {txWarning && (
        <div className="mt-2 px-3 py-1.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-800">
          {txWarning}
        </div>
      )}

      {txError && (
        <div className="mt-2 px-3 py-1.5 bg-white border border-red-200 rounded-xl text-[11px] text-red-700">
          {txError}
        </div>
      )}
    </div>
  );
}
