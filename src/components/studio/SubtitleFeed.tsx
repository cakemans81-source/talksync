'use client';

import { useEffect, useMemo, useRef, useState, type Ref } from 'react';
import Image from 'next/image';
import brandIcon from '@/app/icon.png';
import type { AutoAudioState } from '@/hooks/useAutoAudioSetup';
import { formatRemainingTime } from '@/lib/billing';
import { splitSubtitlesByChannel } from '@/lib/overlaySubtitleFormat';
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

// ── V2 실시간 자막 피드 (RX·TX 좌우 분리 레인 + 번역 중심 카드 + 통합 대본 전환) ──
export function SubtitleFeed({
  subtitles,
  phase,
  endRef,
  isRxActive = false,
  isTxActive = false,
  rxLangLabel,
  txLangLabel,
  onClear,
  onOpenSummary,
  onDownloadTranscript,
  onCopyTranscript,
}: {
  subtitles: LiveSubtitle[];
  phase: LivePhase;
  endRef?: Ref<HTMLDivElement>;
  isRxActive?: boolean;
  isTxActive?: boolean;
  rxLangLabel?: string;
  txLangLabel?: string;
  onClear?: () => void;
  onOpenSummary?: () => void;
  onDownloadTranscript?: () => void;
  onCopyTranscript?: () => void;
}) {
  const { isKo } = useStudioI18n();
  const [viewMode, setViewMode] = useState<'auto' | 'split' | 'timeline'>('auto');
  const [showSource, setShowSource] = useState(true);

  const rxScrollRef = useRef<HTMLDivElement>(null);
  const txScrollRef = useRef<HTMLDivElement>(null);
  const timelineScrollRef = useRef<HTMLDivElement>(null);

  const { rx: rxItems, tx: txItems } = useMemo(
    () => splitSubtitlesByChannel(subtitles),
    [subtitles]
  );

  const dualChannelPresent = Boolean(
    (isRxActive && isTxActive) || (rxItems.length > 0 && txItems.length > 0)
  );
  const effectiveSplit =
    viewMode === 'split' || (viewMode === 'auto' && dualChannelPresent);

  const lastRx = rxItems[rxItems.length - 1];
  const rxTailKey = lastRx
    ? `${lastRx.id}:${lastRx.text.length}:${lastRx.sourceText?.length ?? 0}:${lastRx.isFinal !== false}`
    : '';
  const lastTx = txItems[txItems.length - 1];
  const txTailKey = lastTx
    ? `${lastTx.id}:${lastTx.text.length}:${lastTx.sourceText?.length ?? 0}:${lastTx.isFinal !== false}`
    : '';
  const lastAll = subtitles[subtitles.length - 1];
  const timelineTailKey = lastAll
    ? `${lastAll.id}:${lastAll.text.length}:${lastAll.sourceText?.length ?? 0}:${lastAll.isFinal !== false}`
    : '';

  useEffect(() => {
    if (!effectiveSplit || !rxScrollRef.current) return;
    rxScrollRef.current.scrollTop = rxScrollRef.current.scrollHeight;
  }, [rxTailKey, effectiveSplit]);

  useEffect(() => {
    if (!effectiveSplit || !txScrollRef.current) return;
    txScrollRef.current.scrollTop = txScrollRef.current.scrollHeight;
  }, [txTailKey, effectiveSplit]);

  useEffect(() => {
    if (effectiveSplit || !timelineScrollRef.current) return;
    timelineScrollRef.current.scrollTop = timelineScrollRef.current.scrollHeight;
  }, [timelineTailKey, effectiveSplit]);

  if (subtitles.length === 0 && !isRxActive && !isTxActive) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-4">
        <LiveStatusIndicator phase={phase} />
        <p className="text-sm text-zinc-400">
          {isKo ? '상대방 음성을 기다리는 중...' : 'Waiting for counterpart speech...'}
        </p>
      </div>
    );
  }

  const renderTurnCard = (s: LiveSubtitle, inSplitLane: boolean) => {
    const isFinal = s.isFinal !== false;
    const isTx = s.speaker === 'tx';
    const srcTag = formatLangTag(s.sourceLangCode);
    const tgtTag = formatLangTag(s.targetLangCode);
    const srcParagraphs = splitIntoReadableParagraphs(s.sourceText ?? '');
    const tgtParagraphs = splitIntoReadableParagraphs(s.text ?? '');

    const cardTone = !isFinal
      ? isTx
        ? 'bg-violet-50/45 border-violet-200/80'
        : 'bg-emerald-50/45 border-emerald-200/80'
      : inSplitLane
        ? 'bg-white border-zinc-200/80 hover:border-zinc-300/80'
        : isTx
          ? 'bg-white border-zinc-200/80 border-l-[3px] border-l-violet-400'
          : 'bg-white border-zinc-200/80 border-l-[3px] border-l-emerald-400';

    return (
      <div
        key={s.id}
        className={`rounded-xl border px-3.5 py-2.5 transition-colors shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${cardTone}`}
      >
        {/* 상단 메타 바 */}
        <div className="flex items-center gap-1.5 mb-1.5 flex-wrap">
          {!inSplitLane && (
            <span
              className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                isTx
                  ? 'bg-violet-50 text-violet-700 border border-violet-200/70'
                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
              }`}
            >
              {isTx ? <MicIcon size={10} /> : <HeadphonesIcon size={10} />}
              <span>{isTx ? (isKo ? '내 발화' : 'Me') : isKo ? '상대방' : 'Counterpart'}</span>
            </span>
          )}
          {(srcTag || tgtTag) && (
            <span
              className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border ${
                isTx
                  ? 'bg-violet-50/80 text-violet-700 border-violet-200/70'
                  : 'bg-emerald-50/80 text-emerald-700 border-emerald-200/70'
              }`}
            >
              {srcTag ? `${srcTag} → ` : '→ '}
              {tgtTag ?? ''}
            </span>
          )}
          <span
            className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full ${
              isFinal
                ? 'text-zinc-400 bg-zinc-50 border border-zinc-100'
                : isTx
                  ? 'text-violet-700 bg-violet-100/70 border border-violet-200/70'
                  : 'text-emerald-700 bg-emerald-100/70 border border-emerald-200/70'
            }`}
          >
            {isFinal ? (isKo ? '완료' : 'Final') : isKo ? '● 통역 중' : '● Live'}
          </span>
          <span className="text-[10px] text-zinc-400 tabular-nums ml-auto">
            {new Date(s.timestamp).toLocaleTimeString()}
          </span>
        </div>

        {/* 주 표시: 번역 결과 (크고 선명하게) */}
        {tgtParagraphs.length > 0 ? (
          <div className="space-y-1.5">
            {tgtParagraphs.map((para, i) => (
              <p key={i} className="text-[15px] font-medium leading-[1.65] text-zinc-900 break-words">
                {para}
              </p>
            ))}
          </div>
        ) : (
          <p className="text-[14px] text-zinc-400 italic">
            {isKo ? '번역 생성 중...' : 'Translating...'}
          </p>
        )}

        {/* 보조 캡션: 원문 (토글 가능) */}
        {showSource && srcParagraphs.length > 0 && (
          <div className="mt-2 pt-1.5 border-t border-zinc-100 flex items-baseline gap-1.5">
            <span className="text-[9.5px] font-semibold uppercase tracking-wide text-zinc-400 bg-zinc-100 px-1.5 py-0.5 rounded shrink-0">
              {isKo ? '원문' : 'SRC'}
            </span>
            <div className="space-y-1 min-w-0">
              {srcParagraphs.map((para, i) => (
                <p key={i} className="text-[12.5px] leading-[1.55] text-zinc-500 break-words">
                  {para}
                </p>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 gap-2.5">
      {/* 상단 액션 바 */}
      <div className="flex items-center justify-between gap-2 px-0.5 flex-wrap shrink-0">
        <div className="flex items-center gap-2">
          <LiveStatusIndicator phase={phase} />
          <span className="text-xs font-semibold text-zinc-700">
            {isKo ? '실시간 통역 대본' : 'Live Translation Transcript'}
          </span>
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-500 tabular-nums">
            {effectiveSplit
              ? isKo
                ? `듣기 ${rxItems.length} · 송출 ${txItems.length}`
                : `RX ${rxItems.length} · TX ${txItems.length}`
              : isKo
                ? `${subtitles.length}턴`
                : `${subtitles.length} turns`}
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {/* 보기 방식 전환 (좌·우 분리 / 통합 대본) */}
          <div className="ts-segmented p-0.5 rounded-lg gap-0.5">
            <button
              type="button"
              onClick={() => setViewMode('split')}
              className={`ts-segmented-item px-2 py-1 rounded-md text-[11px] font-semibold ${
                effectiveSplit ? 'ts-segmented-item-active' : ''
              }`}
            >
              {isKo ? '좌·우 분리' : 'Split'}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('timeline')}
              className={`ts-segmented-item px-2 py-1 rounded-md text-[11px] font-semibold ${
                !effectiveSplit ? 'ts-segmented-item-active' : ''
              }`}
            >
              {isKo ? '통합 대본' : 'Timeline'}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowSource((v) => !v)}
            className={`ts-btn text-[11px] font-semibold px-2.5 py-1 rounded-lg ${
              showSource ? 'ts-btn-surface' : 'ts-btn-tinted-indigo'
            }`}
          >
            {showSource ? (isKo ? '원문 숨김' : 'Hide Source') : isKo ? '원문 보기' : 'Show Source'}
          </button>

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
      </div>

      {/* 본문: 좌(RX) · 우(TX) 분리 레인 vs 단일 통합 타임라인 */}
      {effectiveSplit ? (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 gap-3">
          {/* 왼쪽 레인: 상대방 듣기 (RX) */}
          <div className="flex flex-col min-h-[220px] lg:min-h-0 rounded-2xl border border-emerald-200/80 bg-zinc-50/50 shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden">
            <div className="px-4 py-2.5 bg-white border-b border-emerald-100 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-6 h-6 rounded-lg bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center shrink-0">
                  <HeadphonesIcon size={13} />
                </span>
                <span className="text-xs font-bold text-zinc-900 truncate">
                  {isKo ? '상대방 듣기' : 'Counterpart (Listen)'}
                </span>
                {rxLangLabel && (
                  <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full truncate">
                    → {rxLangLabel}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  className={`w-2 h-2 rounded-full ${
                    isRxActive ? 'bg-emerald-500 animate-pulse' : 'bg-zinc-300'
                  }`}
                />
                <span className="text-[10px] font-bold tracking-wider text-emerald-700">RX</span>
              </div>
            </div>

            <div ref={rxScrollRef} className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
              {rxItems.length === 0 ? (
                <div className="h-full min-h-[120px] flex items-center justify-center text-center px-4">
                  <p className="text-xs text-zinc-400">
                    {isKo
                      ? '상대방이나 영상 음성이 들어오면 여기에 번역 자막이 순서대로 표시됩니다.'
                      : 'Incoming counterpart or video subtitles will appear here.'}
                  </p>
                </div>
              ) : (
                rxItems.map((s) => renderTurnCard(s, true))
              )}
            </div>
          </div>

          {/* 오른쪽 레인: 내 말 보내기 (TX) */}
          <div className="flex flex-col min-h-[220px] lg:min-h-0 rounded-2xl border border-violet-200/80 bg-zinc-50/50 shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden">
            <div className="px-4 py-2.5 bg-white border-b border-violet-100 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-6 h-6 rounded-lg bg-violet-50 border border-violet-200/80 text-violet-700 flex items-center justify-center shrink-0">
                  <MicIcon size={13} />
                </span>
                <span className="text-xs font-bold text-zinc-900 truncate">
                  {isKo ? '내 말 보내기' : 'My Voice (Send)'}
                </span>
                {txLangLabel && (
                  <span className="text-[10px] font-semibold text-violet-700 bg-violet-50 border border-violet-200/80 px-2 py-0.5 rounded-full truncate">
                    → {txLangLabel}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  className={`w-2 h-2 rounded-full ${
                    isTxActive ? 'bg-violet-500 animate-pulse' : 'bg-zinc-300'
                  }`}
                />
                <span className="text-[10px] font-bold tracking-wider text-violet-700">TX</span>
              </div>
            </div>

            <div ref={txScrollRef} className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
              {txItems.length === 0 ? (
                <div className="h-full min-h-[120px] flex items-center justify-center text-center px-4">
                  <p className="text-xs text-zinc-400">
                    {isKo
                      ? '마이크로 말씀하시면 상대방에게 송출된 번역 자막이 여기에 표시됩니다.'
                      : 'Speak into your mic to view your translated outbound turns here.'}
                  </p>
                </div>
              ) : (
                txItems.map((s) => renderTurnCard(s, true))
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col rounded-2xl border border-zinc-200/90 bg-zinc-50/40 shadow-[0_1px_3px_rgba(15,23,42,0.05),0_6px_16px_rgba(15,23,42,0.02)] overflow-hidden">
          <div className="px-4 py-2.5 bg-white border-b border-zinc-200/80 flex items-center justify-between gap-2 shrink-0">
            <span className="text-[11px] font-semibold text-zinc-700">
              {isKo ? '번역 결과 중심 보기' : 'Translation-First View'}
            </span>
            <span className="text-[10px] text-zinc-400">
              {showSource
                ? isKo
                  ? '번역문 위 · 원문 아래'
                  : 'Translation above · Source below'
                : isKo
                  ? '번역문만 표시 중'
                  : 'Showing translations only'}
            </span>
          </div>

          <div ref={timelineScrollRef} className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-2.5">
            {subtitles.length === 0 ? (
              <div className="h-full min-h-[140px] flex items-center justify-center text-center px-4">
                <p className="text-xs text-zinc-400">
                  {isKo ? '음성이 감지되면 번역 자막이 여기에 표시됩니다.' : 'Subtitles will appear here when speech is detected.'}
                </p>
              </div>
            ) : (
              subtitles.map((s) => renderTurnCard(s, false))
            )}
            <div ref={endRef} />
          </div>
        </div>
      )}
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
