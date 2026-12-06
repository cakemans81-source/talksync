'use client';

import type { Ref } from 'react';
import Image from 'next/image';
import brandIcon from '@/app/icon.png';
import type { AutoAudioState } from '@/hooks/useAutoAudioSetup';
import { formatRemainingTime } from '@/lib/billing';
import { LiveStatusIndicator, type LivePhase } from './GeminiLivePanel';
import { useStudioI18n } from './StudioI18nProvider';
import {
  AlertIcon,
  BookOpenIcon,
  ClockIcon,
  CopyIcon,
  DownloadIcon,
  HeadphonesIcon,
  MicIcon,
  SettingsGearIcon,
  SparklesIcon,
  TrashIcon,
} from './StudioIcons';
import type { LiveSubtitle } from './constants';

function formatLangTag(code?: string): string | null {
  if (!code) return null;
  const cleaned = code.trim().split('-')[0];
  return cleaned ? cleaned.toUpperCase() : null;
}

function splitIntoReadableParagraphs(text: string): string[] {
  const normalized = text.trim();
  if (!normalized) return [];
  const sentences = normalized
    .split(/(?<=[.!?。！？])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length <= 3) return [normalized];

  const paragraphs: string[] = [];
  for (let i = 0; i < sentences.length; i += 3) {
    paragraphs.push(sentences.slice(i, i + 3).join(' '));
  }
  return paragraphs;
}

// ── V2 실시간 좌우 2단(원문 | 번역) 대본 ──
export function SubtitleFeed({
  subtitles,
  phase,
  endRef,
  onClear,
  onOpenSummary,
  onDownloadTranscript,
  onCopyTranscript,
}: {
  subtitles: LiveSubtitle[];
  phase: LivePhase;
  endRef: Ref<HTMLDivElement>;
  onClear?: () => void;
  onOpenSummary?: () => void;
  onDownloadTranscript?: () => void;
  onCopyTranscript?: () => void;
}) {
  const { isKo } = useStudioI18n();
  if (subtitles.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-4">
        <LiveStatusIndicator phase={phase} />
        <p className="text-sm text-zinc-400">
          {isKo ? '상대방 음성을 기다리는 중...' : 'Waiting for counterpart speech...'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3 py-1">
      {/* 상단 액션 바 */}
      <div className="flex items-center justify-between gap-2 px-1 flex-wrap">
        <div className="flex items-center gap-2">
          <LiveStatusIndicator phase={phase} />
          <span className="text-xs font-semibold text-zinc-700">
            {isKo ? '실시간 통역 대본' : 'Live Translation Transcript'}
          </span>
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-500">
            {isKo ? `${subtitles.length}턴` : `${subtitles.length} turns`}
          </span>
        </div>

        {(onClear || onOpenSummary || onDownloadTranscript || onCopyTranscript) && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {onOpenSummary && (
              <button
                type="button"
                onClick={onOpenSummary}
                className="ts-btn ts-btn-tinted-indigo text-[11px] font-semibold px-2.5 py-1 rounded-lg"
              >
                <SparklesIcon size={12} />
                <span>{isKo ? 'AI 요약 정리' : 'AI Summary'}</span>
              </button>
            )}
            {onCopyTranscript && (
              <button
                type="button"
                onClick={onCopyTranscript}
                className="ts-btn ts-btn-surface text-[11px] font-medium px-2.5 py-1 rounded-lg"
              >
                <CopyIcon size={12} />
                <span>{isKo ? '복사' : 'Copy'}</span>
              </button>
            )}
            {onDownloadTranscript && (
              <button
                type="button"
                onClick={onDownloadTranscript}
                className="ts-btn ts-btn-surface text-[11px] font-medium px-2.5 py-1 rounded-lg"
              >
                <DownloadIcon size={12} />
                <span>{isKo ? '대본 저장' : 'Save (.md)'}</span>
              </button>
            )}
            {onClear && (
              <button
                type="button"
                onClick={onClear}
                className="ts-btn text-[11px] text-zinc-400 hover:text-zinc-700 px-2 py-1 rounded-lg hover:bg-zinc-200/60"
              >
                <TrashIcon size={12} />
                <span>{isKo ? '자막 지우기' : 'Clear'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* 좌우 2단 분할 대본 카드 */}
      <div className="rounded-2xl border border-zinc-200/90 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.05),0_6px_16px_rgba(15,23,42,0.02)] overflow-hidden">
        {/* 2단 헤더 */}
        <div className="hidden md:grid md:grid-cols-2 border-b border-zinc-200/80 bg-zinc-50/90">
          <div className="px-5 py-2.5 border-r border-zinc-200/70 flex items-center justify-between">
            <span className="text-[11px] font-semibold text-zinc-600 tracking-wide">
              {isKo ? '원문 · Input transcript' : 'Input · Original Transcript'}
            </span>
            <span className="text-[10px] text-zinc-400">
              {isKo ? '자동 언어 감지' : 'Auto-detect language'}
            </span>
          </div>
          <div className="px-5 py-2.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold text-zinc-800 tracking-wide">
              {isKo ? '번역 · Output transcript' : 'Output · Translated Transcript'}
            </span>
            <span className="text-[10px] text-emerald-600 font-medium">
              {isKo ? '실시간 통역' : 'Live Translation'}
            </span>
          </div>
        </div>

        {/* 턴별 수평 동기화 행 */}
        <div className="divide-y divide-zinc-100">
          {subtitles.map((s) => {
            const isFinal = s.isFinal !== false;
            const isTx = s.speaker === 'tx';
            const srcTag = formatLangTag(s.sourceLangCode);
            const tgtTag = formatLangTag(s.targetLangCode);
            const srcParagraphs = splitIntoReadableParagraphs(s.sourceText ?? '');
            const tgtParagraphs = splitIntoReadableParagraphs(s.text ?? '');

            return (
              <div
                key={s.id}
                className={`grid grid-cols-1 md:grid-cols-2 transition-colors ${
                  !isFinal
                    ? isTx
                      ? 'bg-violet-50/35'
                      : 'bg-emerald-50/35'
                    : 'hover:bg-zinc-50/50'
                }`}
              >
                {/* 좌측: 원문 */}
                <div className="px-4 py-3.5 md:px-5 md:py-4 md:border-r md:border-zinc-100">
                  <div className="flex items-center gap-1.5 mb-2 flex-wrap">
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                        isTx
                          ? 'bg-violet-50 text-violet-700 border border-violet-200/70'
                          : 'bg-zinc-100 text-zinc-600 border border-zinc-200/60'
                      }`}
                    >
                      {isTx ? <MicIcon size={10} /> : <HeadphonesIcon size={10} />}
                      <span>{isTx ? (isKo ? '내 발화' : 'Me') : isKo ? '상대방' : 'Counterpart'}</span>
                    </span>
                    {srcTag && (
                      <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200/60">
                        {srcTag}
                      </span>
                    )}
                    <span className="text-[10px] text-zinc-300 tabular-nums ml-auto">
                      {new Date(s.timestamp).toLocaleTimeString()}
                    </span>
                  </div>

                  {srcParagraphs.length > 0 ? (
                    <div className="space-y-2">
                      {srcParagraphs.map((para, i) => (
                        <p key={i} className="text-[13.5px] leading-[1.75] text-zinc-600">
                          {para}
                        </p>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[13px] text-zinc-300 italic">
                      {isKo ? '음성 인식 중...' : 'Listening to speech...'}
                    </p>
                  )}
                </div>

                {/* 우측: 번역 */}
                <div className="px-4 pb-3.5 pt-1 md:px-5 md:py-4 border-t border-zinc-100/80 md:border-t-0">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-1.5">
                      {tgtTag && (
                        <span
                          className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border ${
                            isTx
                              ? 'bg-violet-50 text-violet-700 border-violet-200/70'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200/70'
                          }`}
                        >
                          {tgtTag}
                        </span>
                      )}
                      {s.speakerLabel && (
                        <span className="text-[10px] text-zinc-400">{s.speakerLabel}</span>
                      )}
                    </div>

                    <span
                      className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                        isFinal
                          ? 'text-zinc-400 bg-zinc-50 border border-zinc-100'
                          : 'text-amber-700 bg-amber-50 border border-amber-200/70'
                      }`}
                    >
                      {isFinal ? (isKo ? '완료' : 'Final') : isKo ? '● 실시간 번역 중' : '● Translating'}
                    </span>
                  </div>

                  {tgtParagraphs.length > 0 ? (
                    <div className="space-y-2">
                      {tgtParagraphs.map((para, i) => (
                        <p key={i} className="text-[14.5px] font-medium leading-[1.75] text-zinc-900">
                          {para}
                        </p>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[14px] text-zinc-400 italic">
                      {isKo ? '번역 생성 중...' : 'Translating...'}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div ref={endRef} />
    </div>
  );
}

// ── 심플 빈 상태 가이드 ──
export function UsageGuide({
  apiKeyReady,
  isManagedMode = false,
  isElectron = true,
  balanceSeconds = 0,
  onOpenApiKey,
  onOpenBilling,
  onOpenGlossary,
  onOpenGuide,
}: {
  apiKeyReady: boolean;
  isManagedMode?: boolean;
  isElectron?: boolean;
  balanceSeconds?: number;
  autoAudioState?: AutoAudioState;
  cableDetected?: boolean;
  earphoneSelected?: boolean;
  onOpenApiKey: () => void;
  onOpenBilling?: () => void;
  onOpenGlossary?: () => void;
  onOpenGuide?: () => void;
}) {
  const { uiLang, isKo } = useStudioI18n();
  return (
    <div className="select-none flex flex-col items-center justify-center h-full text-center px-6 py-10 gap-5">
      <div className="w-16 h-16 bg-white border border-zinc-200/90 rounded-[20px] flex items-center justify-center shadow-[0_8px_24px_rgba(79,51,214,0.12),0_1px_3px_rgba(0,0,0,0.06)]">
        <Image
          src={brandIcon}
          alt="TalkSync"
          width={48}
          height={48}
          className="w-12 h-12 rounded-xl pointer-events-none"
        />
      </div>

      <div className="space-y-1.5 max-w-md">
        <h2 className="text-base font-bold text-zinc-900">
          {isElectron
            ? isKo
              ? '아래에서 회의 앱을 선택하고 [통역 시작]을 누르세요'
              : 'Select a meeting app below and click [Start]'
            : isKo
              ? '아래에서 [탭 공유] 후 [통역 시작]을 누르세요'
              : 'Click [Share Tab] below and press [Start]'}
        </h2>
        <p className="text-xs text-zinc-500 leading-relaxed">
          {isElectron
            ? isKo
              ? 'WeChat · Teams · Zoom 상대방 음성을 드라이버 없이 바로 번역하고, 필요 시 내 말 통역도 함께 켤 수 있습니다.'
              : 'Translate incoming audio from WeChat, Teams, or Zoom with zero drivers, and turn on mic voice translation whenever you need to speak.'
            : isKo
              ? 'Teams 웹 · Google Meet · YouTube 탭 음성을 실시간 번역하고, 통역 종료 후 AI 회의록으로 정리합니다.'
              : 'Translate audio from Teams Web, Google Meet, or YouTube tabs in real time, then generate AI meeting notes afterwards.'}
        </p>
      </div>

      {!apiKeyReady && (
        isManagedMode && onOpenBilling ? (
          <button
            type="button"
            onClick={onOpenBilling}
            className="ts-btn ts-btn-tinted-indigo px-4 py-2 text-xs font-semibold rounded-xl"
          >
            <ClockIcon size={14} />
            <span>
              {isKo
                ? `통역 시간 충전 필요 (${formatRemainingTime(balanceSeconds, 'ko')} 보유)`
                : `Top up hours to start (${formatRemainingTime(balanceSeconds, uiLang)} left)`}
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenApiKey}
            className="ts-btn ts-btn-tinted-amber px-4 py-2 text-xs font-semibold rounded-xl"
          >
            <AlertIcon size={14} />
            <span>{isKo ? 'Gemini API 키 설정 필요' : 'Gemini API Key Required'}</span>
          </button>
        )
      )}

      {(onOpenGlossary || onOpenGuide) && (
        <div className="flex items-center justify-center gap-2.5 flex-wrap">
          {onOpenGlossary && (
            <button
              type="button"
              onClick={onOpenGlossary}
              className="ts-btn ts-btn-surface text-xs font-semibold px-3.5 py-2 rounded-xl"
            >
              <BookOpenIcon size={14} className="text-violet-600" />
              <span>{isKo ? '단어장 설정' : 'Custom Glossary'}</span>
            </button>
          )}
          {onOpenGuide && (
            <button
              type="button"
              onClick={onOpenGuide}
              className="ts-btn ts-btn-surface text-xs font-semibold px-3.5 py-2 rounded-xl"
            >
              <SettingsGearIcon size={14} className="text-zinc-600" />
              <span>{isKo ? '오디오 · WeChat/Teams 세팅 가이드' : 'Audio · WeChat/Teams Setup Guide'}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
