'use client';

import { MicLevelMeter } from '@/components/studio/LevelBar';
import { useStudioI18n } from '@/components/studio/StudioI18nProvider';
import { getLiveVoiceOptions } from '@/lib/studioI18n';
import {
  HeadphonesIcon,
  MicIcon,
  MicWaveIcon,
  PlayIcon,
  RadioIcon,
  RefreshIcon,
  SparklesIcon,
  StopIcon,
  TactileSwitch,
  VolumeUpIcon,
} from '@/components/studio/StudioIcons';
import type { MicTxState } from '@/components/studio/useMicTxTranslate';
import type { VoiceSelfTestState } from '@/components/studio/useVoiceSelfTest';

export function MicTxTranslatePanel({
  txState,
  isPreparing = false,
  txError,
  txWarning,
  sysLangLabel,
  hasVirtualMic,
  virtualMicLabel,
  txVoice,
  previewInEarphone,
  apiKeyReady,
  authMissingLabel,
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
  isPreparing?: boolean;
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
  const { uiLang, isKo } = useStudioI18n();
  const voiceOptions = getLiveVoiceOptions(uiLang);
  const resolvedAuthMissing = authMissingLabel ?? (isKo ? 'API 키 필요' : 'API Key Needed');
  const isConnecting = txState === 'connecting' || isPreparing;
  const isTransmitting = txState === 'transmitting';
  const isActive = isConnecting || isTransmitting;
  const isSelfTestBusy =
    selfTestState === 'connecting' ||
    selfTestState === 'recording' ||
    selfTestState === 'synthesizing';

  return (
    <div className="select-none flex flex-col">
      {/* 상단 좌측 엣지 채널 탭 */}
      <div className="flex items-end">
        <div className={`ts-deck-tab ${isActive ? 'ts-deck-tab-violet' : ''}`}>
          <div className="w-7 h-7 rounded-lg bg-violet-50 border border-violet-200/80 text-violet-700 flex items-center justify-center shrink-0">
            <MicWaveIcon size={17} />
          </div>
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isTransmitting
                ? 'bg-violet-500 animate-pulse'
                : isConnecting
                  ? 'bg-indigo-500 animate-pulse'
                  : 'bg-zinc-300'
            }`}
          />
          <span className="text-[13px] font-bold tracking-tight text-zinc-900 whitespace-nowrap">
            {isKo ? '내 말 보내기' : 'Speak & Send'}
          </span>
          <span className="text-[10px] font-bold tracking-wider text-violet-700 bg-violet-50 border border-violet-200/80 px-1.5 py-0.5 rounded-md">
            TX
          </span>
        </div>
      </div>

      {/* 카드 본체 */}
      <div
        className={`ts-card-deck flex-1 rounded-2xl rounded-tl-none p-3.5 flex flex-col justify-between gap-2.5 ${
          isActive ? 'ts-card-deck-violet' : ''
        }`}
      >
        {/* Row 1: 송출 언어 배지 + 장치 설정 + 마이크 레벨 */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-violet-700 bg-violet-50 border border-violet-200/80 px-2.5 py-0.5 rounded-full truncate">
            {isKo ? '송출' : 'Send'} → {sysLangLabel}
          </span>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenAudioSettings}
              title={
                hasVirtualMic
                  ? isKo
                    ? `송출 대상: ${virtualMicLabel} (클릭하여 오디오 장치 변경)`
                    : `Output target: ${virtualMicLabel} (click to change audio device)`
                  : isKo
                    ? '이어폰 미리듣기 모드 (클릭하여 가상 마이크 설정)'
                    : 'Earphone monitor mode (click to set up virtual mic)'
              }
              className={`ts-btn text-[10px] font-semibold px-2 py-0.5 rounded-full max-w-[156px] ${
                hasVirtualMic ? 'ts-btn-tinted-violet' : 'ts-btn-tinted-amber'
              }`}
            >
              {hasVirtualMic ? <RadioIcon size={11} /> : <HeadphonesIcon size={11} />}
              <span className="truncate">
                {hasVirtualMic
                  ? virtualMicLabel
                  : isKo
                    ? '미리듣기 · 장치설정'
                    : 'Monitor · Audio Setup'}
              </span>
            </button>
            <MicLevelMeter
              getLevel={getMicLevel}
              active={isActive}
              color="bg-gradient-to-r from-violet-400 to-violet-600"
            />
          </div>
        </div>

      {/* Row 2: 목소리 선택 + 미리듣기 + 시작 버튼 */}
      <div className="flex items-center gap-2">
        <select
          value={txVoice}
          onChange={(e) => onVoiceChange(e.target.value)}
          disabled={isActive || isSelfTestBusy}
          title={isKo ? '송출 목소리' : 'Outbound Voice'}
          className="ts-select flex-1 min-w-0 h-9 px-3 text-xs rounded-xl text-zinc-800 font-medium"
        >
          {voiceOptions.map((v) => (
            <option key={v.name} value={v.name}>
              {v.label}
            </option>
          ))}
        </select>

        {hasVirtualMic && (
          <TactileSwitch
            checked={previewInEarphone}
            onChange={onTogglePreview}
            label={isKo ? '미리듣기' : 'Monitor'}
            accent="violet"
          />
        )}

        {!isActive && onStartSelfTest && (
          <button
            type="button"
            disabled={isSelfTestBusy}
            onClick={onStartSelfTest}
            title={
              isKo
                ? '5초간 내 목소리를 녹음해 복제된 외국어 음성을 바로 들어봅니다'
                : 'Record 5s of your voice and preview your cloned foreign speech'
            }
            className="ts-btn ts-btn-tinted-violet h-9 px-3 shrink-0 text-xs font-semibold rounded-xl"
          >
            <SparklesIcon size={13} />
            <span>{isKo ? '5초 테스트' : '5s Test'}</span>
          </button>
        )}

        {!isActive ? (
          <button
            type="button"
            disabled={isSelfTestBusy}
            onClick={onStart}
            className="ts-btn ts-btn-violet h-9 px-4 shrink-0 text-xs font-semibold rounded-xl"
          >
            <MicIcon size={13} />
            <span>{!apiKeyReady ? resolvedAuthMissing : isKo ? '내 말 통역 시작' : 'Start Mic'}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onStop}
            className="ts-btn ts-btn-danger h-9 px-4 shrink-0 text-xs font-semibold rounded-xl"
          >
            {isConnecting ? (
              <span className="w-3 h-3 border-2 border-white/35 border-t-white rounded-full animate-spin" />
            ) : (
              <StopIcon size={11} />
            )}
            <span>{isConnecting ? (isKo ? '연결 중...' : 'Connecting...') : isKo ? '중지' : 'Stop'}</span>
          </button>
        )}
      </div>

      {/* Row 3 (선택): 5초 복제 음성 셀프 테스트 카드 */}
      {selfTestState !== 'idle' && (
        <div className="rounded-xl bg-violet-50/75 border border-violet-200/80 px-3 py-2.5 space-y-2 text-xs shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]">
          {selfTestState === 'connecting' && (
            <div className="flex items-center justify-between gap-2 text-violet-800">
              <span className="inline-flex items-center gap-2 font-medium">
                <span className="w-3.5 h-3.5 border-2 border-violet-300 border-t-violet-700 rounded-full animate-spin" />
                <span>{isKo ? '통역 엔진에 연결하는 중...' : 'Connecting to translation engine...'}</span>
              </span>
              <button
                type="button"
                onClick={onDismissSelfTest}
                className="ts-btn ts-btn-surface text-[11px] px-2 py-0.5 rounded-lg"
              >
                {isKo ? '취소' : 'Cancel'}
              </button>
            </div>
          )}

          {selfTestState === 'recording' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
                  <span className="font-semibold text-zinc-900 truncate">
                    {isKo ? '마이크로 한 문장 말씀해 주세요' : 'Speak a sentence into your mic'}
                  </span>
                  <span className="text-[11px] font-mono font-bold text-violet-700 tabular-nums shrink-0">
                    {(selfTestRemainingMs / 1000).toFixed(1)}{isKo ? '초' : 's'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={onFinishSelfTestEarly}
                    className="ts-btn ts-btn-violet px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                  >
                    <PlayIcon size={10} />
                    <span>{isKo ? '바로 듣기' : 'Play Now'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onDismissSelfTest}
                    className="ts-btn ts-btn-surface px-2 py-1 rounded-lg text-[11px] font-medium"
                  >
                    {isKo ? '취소' : 'Cancel'}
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
              <span className="inline-flex items-center gap-1.5 font-medium">
                <SparklesIcon size={13} className="text-violet-600 animate-pulse" />
                <span>
                  {isKo
                    ? `목소리 복제 · ${sysLangLabel} 음성 생성 중...`
                    : `Cloning voice · Generating ${sysLangLabel} audio...`}
                </span>
              </span>
              <button
                type="button"
                onClick={onDismissSelfTest}
                className="ts-btn ts-btn-surface text-[11px] px-2 py-0.5 rounded-lg"
              >
                {isKo ? '취소' : 'Cancel'}
              </button>
            </div>
          )}

          {(selfTestState === 'playing' || selfTestState === 'ready') && (
            <div className="space-y-2">
              <div className="rounded-lg bg-white/95 border border-violet-100 px-2.5 py-2 space-y-1">
                {selfTestSourceText && (
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    <span className="font-semibold text-zinc-600 mr-1.5">{isKo ? '원문' : 'Original'}</span>
                    {selfTestSourceText}
                  </p>
                )}
                <p className="text-xs font-medium text-zinc-900 leading-relaxed">
                  <span className="text-[11px] font-semibold text-violet-700 mr-1.5">
                    {sysLangLabel}
                  </span>
                  {selfTestTranslatedText ||
                    (isKo ? '(번역 음성이 생성되었습니다)' : '(Translated audio generated)')}
                </p>
              </div>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5">
                  {selfTestState === 'playing' ? (
                    <button
                      type="button"
                      onClick={onStopSelfTestPlayback}
                      className="ts-btn ts-btn-danger px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                    >
                      <StopIcon size={10} />
                      <span>{isKo ? '재생 중지' : 'Stop Playback'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onReplaySelfTest}
                      className="ts-btn ts-btn-violet px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                    >
                      <VolumeUpIcon size={12} />
                      <span>{isKo ? '다시 듣기' : 'Replay'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onStartSelfTest}
                    className="ts-btn ts-btn-surface px-2.5 py-1 rounded-lg text-[11px] font-medium"
                  >
                    <RefreshIcon size={11} />
                    <span>{isKo ? '다시 5초 녹음' : 'Record 5s Again'}</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={onDismissSelfTest}
                  className="ts-btn ts-btn-surface text-[11px] px-2.5 py-1 rounded-lg"
                >
                  {isKo ? '닫기' : 'Close'}
                </button>
              </div>
            </div>
          )}

          {selfTestState === 'error' && (
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] text-red-700 font-medium">
                {selfTestError || (isKo ? '셀프 테스트 중 오류가 발생했습니다.' : 'An error occurred during the voice test.')}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={onStartSelfTest}
                  className="ts-btn ts-btn-surface border-red-200 text-red-700 px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                >
                  <RefreshIcon size={11} />
                  <span>{isKo ? '다시 시도' : 'Retry'}</span>
                </button>
                <button
                  type="button"
                  onClick={onDismissSelfTest}
                  className="ts-btn ts-btn-surface text-[11px] px-2 py-1 rounded-lg"
                >
                  {isKo ? '닫기' : 'Close'}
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
    </div>
  );
}
