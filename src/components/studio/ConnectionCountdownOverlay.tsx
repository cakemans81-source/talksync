'use client';

import { useEffect, useState } from 'react';
import { useStudioI18n } from './StudioI18nProvider';
import { BoltIcon, HeadphonesWaveIcon, MicWaveIcon } from './StudioIcons';

/**
 * 실시간 통역 연결 중(토큰 발급 · 오디오 캡처 · WebSocket 핸드셰이크) 동안
 * 화면 중앙에 `3 → 2 → 1` 카운트다운 준비 카드를 표시해 대기 체감을 없애고
 * 첫 문장이 연결 전에 잘리는 현상을 방지한다.
 */
export function ConnectionCountdownOverlay({
  isPreparingRx,
  isPreparingTx,
  rxLangLabel,
  txLangLabel,
  isElectron,
  onCancel,
}: {
  isPreparingRx: boolean;
  isPreparingTx: boolean;
  rxLangLabel: string;
  txLangLabel: string;
  isElectron: boolean;
  onCancel?: () => void;
}) {
  const { isKo } = useStudioI18n();
  const [count, setCount] = useState(3);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setCount((prev) => (prev > 1 ? prev - 1 : 1));
    }, 900);
    return () => window.clearInterval(timer);
  }, []);

  const isDual = isPreparingRx && isPreparingTx;

  const modeTitle = isDual
    ? isKo
      ? '듣기 + 말하기 동시 통역 준비 중'
      : 'Preparing Simultaneous RX + TX'
    : isPreparingRx
      ? isKo
        ? '상대방 듣기 통역 준비 중'
        : 'Preparing Counterpart Listening (RX)'
      : isKo
        ? '내 말 보내기 통역 준비 중'
        : 'Preparing Outbound Voice (TX)';

  const stepHint =
    count === 3
      ? isKo
        ? isElectron
          ? '오디오 장치와 회의 소스를 안전하게 연결하고 있습니다...'
          : '탭 오디오와 마이크 입력을 확인하고 있습니다...'
        : 'Connecting audio devices and capture stream...'
      : count === 2
        ? isKo
          ? '실시간 AI 통역 엔진(Gemini Live)을 예열하고 있습니다...'
          : 'Warming up real-time Gemini Live engine...'
        : isKo
          ? '곧 시작됩니다! 카운트가 끝나면 바로 말씀하세요.'
          : 'Almost ready! Speak right after the countdown.';

  return (
    <div className="flex flex-col items-center justify-center h-full px-6 py-8 select-none">
      <div className="w-full max-w-md rounded-3xl bg-white/95 border border-zinc-200/90 shadow-[0_14px_40px_rgba(79,51,214,0.10),0_2px_8px_rgba(15,23,42,0.05)] p-7 text-center space-y-5 animate-in fade-in zoom-in-95 duration-200">
        {/* 상단 채널 배지 */}
        <div className="flex items-center justify-center gap-2 flex-wrap">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${
              isDual
                ? 'bg-indigo-50 text-indigo-700 border-indigo-200/90'
                : isPreparingRx
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200/90'
                  : 'bg-violet-50 text-violet-700 border-violet-200/90'
            }`}
          >
            {isDual ? (
              <BoltIcon size={13} />
            ) : isPreparingRx ? (
              <HeadphonesWaveIcon size={13} />
            ) : (
              <MicWaveIcon size={13} />
            )}
            <span>{modeTitle}</span>
          </span>
        </div>

        {/* 중앙 카운트다운 링 */}
        <div className="relative mx-auto w-24 h-24 flex items-center justify-center">
          <div
            className={`absolute inset-0 rounded-full border-4 border-t-transparent animate-spin ${
              isDual
                ? 'border-indigo-500/80'
                : isPreparingRx
                  ? 'border-emerald-500/80'
                  : 'border-violet-500/80'
            }`}
          />
          <div className="w-[78px] h-[78px] rounded-full bg-zinc-50 border border-zinc-200/80 flex items-center justify-center shadow-inner">
            <span className="text-4xl font-extrabold tabular-nums text-zinc-900 tracking-tight">
              {count}
            </span>
          </div>
        </div>

        {/* 진행 단계 설명 */}
        <div className="space-y-1.5">
          <p className="text-sm font-semibold text-zinc-900">{stepHint}</p>
          <p className="text-xs text-zinc-500 leading-relaxed">
            {isKo
              ? '잠시만 기다려 주세요 — 준비가 끝나면 자동으로 통역이 시작됩니다.'
              : 'Please wait a moment — translation begins automatically once ready.'}
          </p>
        </div>

        {/* 선택된 언어 방향 요약 */}
        <div className="flex items-center justify-center gap-2 flex-wrap pt-1">
          {isPreparingRx && (
            <span className="text-[11px] font-medium px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200/70">
              {isKo ? '듣기' : 'Listen'}: {rxLangLabel}
            </span>
          )}
          {isPreparingTx && (
            <span className="text-[11px] font-medium px-2.5 py-1 rounded-xl bg-violet-50 text-violet-800 border border-violet-200/70">
              {isKo ? '송출' : 'Send'}: {txLangLabel}
            </span>
          )}
        </div>

        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="ts-btn ts-btn-surface px-4 py-1.5 rounded-xl text-xs font-medium text-zinc-600"
          >
            {isKo ? '취소' : 'Cancel'}
          </button>
        )}
      </div>
    </div>
  );
}
