'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { SourceVolumeControlBar } from '@/components/audio/SourceVolumeControlBar';
import { splitSubtitlesByChannel } from '@/lib/overlaySubtitleFormat';
import { getLiveVoiceOptions } from '@/lib/studioI18n';
import type { LiveSubtitle } from './constants';
import { DesktopMeetingAppHint } from './DesktopMeetingAppPicker';
import { LiveStatusIndicator, type LivePhase } from './GeminiLivePanel';
import LanguageSelectPopover from './LanguageSelectPopover';
import { LevelBar, MicLevelMeter } from './LevelBar';
import { useStudioI18n } from './StudioI18nProvider';
import {
  BoltIcon,
  BookOpenIcon,
  CheckCircleIcon,
  CopyIcon,
  DownloadIcon,
  DubbingModeToggle,
  GlobeIcon,
  HeadphonesIcon,
  HeadphonesWaveIcon,
  MicIcon,
  MicWaveIcon,
  PlayIcon,
  RadioIcon,
  RefreshIcon,
  SettingsGearIcon,
  SparklesIcon,
  StopIcon,
  TactileSwitch,
  TrashIcon,
  VolumeUpIcon,
} from './StudioIcons';
import type { VoiceSelfTestState } from './useVoiceSelfTest';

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

function InPaneCountdownCard({
  channel,
  targetLangLabel,
  onCancel,
}: {
  channel: 'rx' | 'tx';
  targetLangLabel: string;
  onCancel?: () => void;
}) {
  const { isKo } = useStudioI18n();
  const [count, setCount] = useState(3);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setCount((prev) => (prev > 1 ? prev - 1 : 1));
    }, 850);
    return () => window.clearInterval(timer);
  }, []);

  const isRx = channel === 'rx';

  return (
    <div className="h-full min-h-[210px] flex flex-col items-center justify-center text-center px-4 py-4 select-none">
      <div className="w-full max-w-xs rounded-2xl bg-white border border-zinc-200/90 shadow-sm p-5 space-y-3.5 animate-in fade-in zoom-in-95 duration-200">
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
            isRx
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200/90'
              : 'bg-violet-50 text-violet-700 border-violet-200/90'
          }`}
        >
          {isRx ? <HeadphonesWaveIcon size={12} /> : <MicWaveIcon size={12} />}
          <span>
            {isRx
              ? isKo
                ? `듣기 준비 중 (→ ${targetLangLabel})`
                : `Preparing Listen (→ ${targetLangLabel})`
              : isKo
                ? `말하기 준비 중 (→ ${targetLangLabel})`
                : `Preparing Speak (→ ${targetLangLabel})`}
          </span>
        </span>

        <div className="relative mx-auto w-16 h-16 flex items-center justify-center">
          <div
            className={`absolute inset-0 rounded-full border-[3px] border-t-transparent animate-spin ${
              isRx ? 'border-emerald-500/80' : 'border-violet-500/80'
            }`}
          />
          <div className="w-12 h-12 rounded-full bg-zinc-50 border border-zinc-200 flex items-center justify-center">
            <span className="text-2xl font-extrabold tabular-nums text-zinc-900">{count}</span>
          </div>
        </div>

        <p className="text-xs font-medium text-zinc-600 leading-relaxed">
          {count === 3
            ? isKo
              ? '오디오 스트림을 연결하고 있습니다...'
              : 'Connecting audio stream...'
            : count === 2
              ? isKo
                ? 'Gemini Live 엔진을 예열하는 중...'
                : 'Warming up Gemini Live engine...'
              : isKo
                ? '카운트가 끝나면 바로 통역됩니다!'
                : 'Almost ready — speak right ahead!'}
        </p>

        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="ts-btn ts-btn-surface px-3 py-1 rounded-lg text-[11px] font-medium text-zinc-500"
          >
            {isKo ? '취소' : 'Cancel'}
          </button>
        )}
      </div>
    </div>
  );
}

export type UnifiedStudioWorkspaceProps = {
  isElectron: boolean;
  subtitles: LiveSubtitle[];
  phase: LivePhase;
  readyBanner?: string | null;
  micLang: string;
  sysLang: string;
  rxLangLabel: string;
  txLangLabel: string;
  onMicLangChange: (code: string) => void;
  onSysLangChange: (code: string) => void;
  apiKeyReady: boolean;
  authMissingLabel: string;
  glossaryCount: number;

  // RX props
  hasRxSource: boolean;
  firstDesktopAppName?: string;
  isScanningDesktopApps: boolean;
  rxLevel: number;
  isRxActive: boolean;
  isRxPreparing: boolean;
  isRxConnecting: boolean;
  isRxStopping: boolean;
  dubbingEnabled: boolean;
  liveVoice: string;
  sourceVolumePercent: number;
  sourceMuted: boolean;
  rxUnsupportedVolumeHint?: string;
  rxError: string | null;
  onStartTabShare: () => void;
  onStopTabShare: () => void;
  sharedTabLabel: string;
  selectingTab: boolean;
  onVoiceChange: (voice: string) => void;
  onToggleDubbing: (enabled: boolean) => void;
  onToggleSourceMute: () => void;
  onSourceVolumeChange: (percent: number) => void;
  onStartRx: () => void;
  onStopRx: () => void;

  // TX props
  hasVirtualMic: boolean;
  virtualMicLabel: string;
  micDeviceLabel: string;
  txVoice: string;
  previewInEarphone: boolean;
  isTxActive: boolean;
  isTxPreparing: boolean;
  isTxConnecting: boolean;
  txError: string | null;
  txWarning: string | null;
  getMicLevel: () => number;
  selfTestState: VoiceSelfTestState;
  selfTestRemainingMs: number;
  selfTestSourceText: string;
  selfTestTranslatedText: string;
  selfTestError: string | null;
  onTxVoiceChange: (voice: string) => void;
  onTogglePreview: (enabled: boolean) => void;
  onStartTx: () => void;
  onStopTx: () => void;
  onStartSelfTest: () => void;
  onFinishSelfTestEarly: () => void;
  onReplaySelfTest: () => void;
  onStopSelfTestPlayback: () => void;
  onDismissSelfTest: () => void;

  // Shared actions
  rxCountdownKey: number;
  txCountdownKey: number;
  onStartSimultaneous: () => void;
  onStopAll: () => void;
  onCancelPreparing: () => void;
  onOpenMeetingMicModal: () => void;
  onOpenAudioSettings: () => void;
  onOpenGlossary: () => void;
  onOpenGuide: () => void;
  onClearSubtitles: () => void;
  onOpenSummary: () => void;
  onDownloadTranscript: () => void;
  onCopyTranscript: () => void;
};

export function UnifiedStudioWorkspace({
  isElectron,
  subtitles,
  phase,
  readyBanner,
  micLang,
  sysLang,
  rxLangLabel,
  txLangLabel,
  onMicLangChange,
  onSysLangChange,
  apiKeyReady,
  authMissingLabel,
  glossaryCount,
  hasRxSource,
  firstDesktopAppName,
  isScanningDesktopApps,
  rxLevel,
  isRxActive,
  isRxPreparing,
  isRxConnecting,
  isRxStopping,
  dubbingEnabled,
  liveVoice,
  sourceVolumePercent,
  sourceMuted,
  rxUnsupportedVolumeHint,
  rxError,
  onStartTabShare,
  onStopTabShare,
  sharedTabLabel,
  selectingTab,
  onVoiceChange,
  onToggleDubbing,
  onToggleSourceMute,
  onSourceVolumeChange,
  onStartRx,
  onStopRx,
  hasVirtualMic,
  virtualMicLabel,
  micDeviceLabel,
  txVoice,
  previewInEarphone,
  isTxActive,
  isTxPreparing,
  isTxConnecting,
  txError,
  txWarning,
  getMicLevel,
  selfTestState,
  selfTestRemainingMs,
  selfTestSourceText,
  selfTestTranslatedText,
  selfTestError,
  onTxVoiceChange,
  onTogglePreview,
  onStartTx,
  onStopTx,
  onStartSelfTest,
  onFinishSelfTestEarly,
  onReplaySelfTest,
  onStopSelfTestPlayback,
  onDismissSelfTest,
  rxCountdownKey,
  txCountdownKey,
  onStartSimultaneous,
  onStopAll,
  onCancelPreparing,
  onOpenMeetingMicModal,
  onOpenAudioSettings,
  onOpenGlossary,
  onOpenGuide,
  onClearSubtitles,
  onOpenSummary,
  onDownloadTranscript,
  onCopyTranscript,
}: UnifiedStudioWorkspaceProps) {
  const { uiLang, isKo } = useStudioI18n();
  const voiceOptions = getLiveVoiceOptions(uiLang);

  const [viewMode, setViewMode] = useState<'split' | 'timeline'>('split');
  const [showSource, setShowSource] = useState(true);

  const rxScrollRef = useRef<HTMLDivElement>(null);
  const txScrollRef = useRef<HTMLDivElement>(null);
  const timelineScrollRef = useRef<HTMLDivElement>(null);

  const { rx: rxItems, tx: txItems } = useMemo(
    () => splitSubtitlesByChannel(subtitles),
    [subtitles]
  );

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
    if (viewMode !== 'split' || !rxScrollRef.current) return;
    rxScrollRef.current.scrollTop = rxScrollRef.current.scrollHeight;
  }, [rxTailKey, viewMode]);

  useEffect(() => {
    if (viewMode !== 'split' || !txScrollRef.current) return;
    txScrollRef.current.scrollTop = txScrollRef.current.scrollHeight;
  }, [txTailKey, viewMode]);

  useEffect(() => {
    if (viewMode !== 'timeline' || !timelineScrollRef.current) return;
    timelineScrollRef.current.scrollTop = timelineScrollRef.current.scrollHeight;
  }, [timelineTailKey, viewMode]);

  const anyBusy = isRxActive || isTxActive || isRxPreparing || isTxPreparing;
  const rxLiveOrConnecting = isRxActive || isRxPreparing || isRxConnecting;
  const txLiveOrConnecting = isTxActive || isTxPreparing || isTxConnecting;
  const canStartRx = hasRxSource && !rxLiveOrConnecting && !isRxStopping;
  const isSelfTestBusy =
    selfTestState === 'connecting' ||
    selfTestState === 'recording' ||
    selfTestState === 'synthesizing';

  const tabControlsDisabled = selectingTab || rxLiveOrConnecting || isRxStopping;
  const tabShareButton = (
    <button
      type="button"
      onClick={onStartTabShare}
      disabled={tabControlsDisabled}
      className="ts-btn ts-btn-blue px-4 py-2 rounded-xl text-xs font-semibold shadow-sm"
    >
      <GlobeIcon size={13} />
      <span>{isKo ? '탭 공유로 소리 연결하기' : 'Share Tab Audio'}</span>
    </button>
  );
  const meetingMicButton = (
    <button
      type="button"
      onClick={onOpenMeetingMicModal}
      className="ts-btn ts-btn-surface px-3 py-1.5 rounded-xl text-xs font-semibold text-zinc-700"
    >
      <span>{isKo ? '회의 앱 마이크 설정' : 'Meeting app mic setup'}</span>
    </button>
  );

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
      {/* ── 상단 컨트롤 & 대본 액션 바 ── */}
      <div className="flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          {rxLiveOrConnecting || txLiveOrConnecting ? (
            <LiveStatusIndicator phase={phase} />
          ) : (
            <span
              className="w-2 h-2 rounded-full bg-zinc-300 shrink-0"
              aria-hidden="true"
              title={isKo ? '대기 중' : 'Standby'}
            />
          )}
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-white border border-zinc-200/80 text-zinc-600 tabular-nums">
            {isKo
              ? `듣기 ${rxItems.length} · 송출 ${txItems.length}`
              : `RX ${rxItems.length} · TX ${txItems.length}`}
          </span>

          {isRxActive && isTxActive ? (
            <button
              type="button"
              onClick={onStopAll}
              className="ts-btn ts-btn-danger text-xs font-semibold px-3 py-1.5 rounded-xl"
            >
              <StopIcon size={11} />
              <span>{isKo ? '동시 통역 전체 중지' : 'Stop All Channels'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onStartSimultaneous}
              disabled={isRxPreparing || isTxPreparing || !hasRxSource}
              title={
                !hasRxSource
                  ? isElectron
                    ? isKo
                      ? '먼저 [통역할 회의 앱]에서 앱을 선택해 주세요'
                      : 'Choose a meeting app above first'
                    : isKo
                      ? '[상대방 듣기]에서 먼저 탭 소리를 연결해 주세요'
                      : 'Share tab audio in the Counterpart panel first'
                  : isKo
                    ? '듣기(RX)와 내 말 보내기(TX)를 한 번에 시작합니다 (1배율 차감)'
                    : 'Start listening & speaking simultaneously (1x rate)'
              }
              className="ts-btn ts-btn-primary text-xs font-semibold px-3 py-1.5 rounded-xl"
            >
              <BoltIcon size={12} />
              <span>{isKo ? '듣기 + 말하기 동시 시작' : 'Start Simultaneous RX + TX'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenGlossary}
            className="ts-btn ts-btn-surface text-[11px] font-semibold px-2.5 py-1.5 rounded-xl"
          >
            <BookOpenIcon size={12} className="text-violet-600" />
            <span>
              {glossaryCount > 0
                ? isKo
                  ? `단어장 (${glossaryCount})`
                  : `Glossary (${glossaryCount})`
                : isKo
                  ? '단어장'
                  : 'Glossary'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenGuide}
            className="ts-btn ts-btn-surface text-[11px] font-semibold px-2.5 py-1.5 rounded-xl"
          >
            <SettingsGearIcon size={12} className="text-zinc-600" />
            <span>{isKo ? '가이드' : 'Guide'}</span>
          </button>

          {readyBanner && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold animate-in fade-in duration-200">
              <CheckCircleIcon size={13} className="text-emerald-600" />
              <span>{readyBanner}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="ts-segmented p-0.5 rounded-lg gap-0.5">
            <button
              type="button"
              onClick={() => setViewMode('split')}
              className={`ts-segmented-item px-2 py-1 rounded-md text-[11px] font-semibold ${
                viewMode === 'split' ? 'ts-segmented-item-active' : ''
              }`}
            >
              {isKo ? '좌·우 분리' : 'Split'}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('timeline')}
              className={`ts-segmented-item px-2 py-1 rounded-md text-[11px] font-semibold ${
                viewMode === 'timeline' ? 'ts-segmented-item-active' : ''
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

          {subtitles.length > 0 && (
            <>
              <button
                type="button"
                onClick={onOpenSummary}
                className="ts-btn ts-btn-tinted-indigo text-[11px] font-semibold px-2.5 py-1 rounded-lg"
              >
                <SparklesIcon size={12} />
                <span>{isKo ? 'AI 요약' : 'AI Summary'}</span>
              </button>
              <button
                type="button"
                onClick={onCopyTranscript}
                className="ts-btn ts-btn-surface text-[11px] font-medium px-2.5 py-1 rounded-lg"
              >
                <CopyIcon size={12} />
                <span>{isKo ? '복사' : 'Copy'}</span>
              </button>
              <button
                type="button"
                onClick={onDownloadTranscript}
                className="ts-btn ts-btn-surface text-[11px] font-medium px-2.5 py-1 rounded-lg"
              >
                <DownloadIcon size={12} />
                <span>{isKo ? '저장' : 'Save'}</span>
              </button>
              <button
                type="button"
                onClick={onClearSubtitles}
                className="ts-btn text-[11px] text-zinc-400 hover:text-zinc-700 px-2 py-1 rounded-lg hover:bg-zinc-200/60"
              >
                <TrashIcon size={12} />
                <span>{isKo ? '지우기' : 'Clear'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* ── 2박스 통합 워크스페이스: 왼쪽 [상대방 듣기 RX] | 오른쪽 [내 말 보내기 TX] ── */}
      <div
        className={
          viewMode === 'split'
            ? 'flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 gap-3.5'
            : 'grid grid-cols-1 lg:grid-cols-2 gap-3.5 shrink-0'
        }
      >
        {/* ══ LEFT COLUMN: 상대방 듣기 (RX) ══ */}
        <div className="flex flex-col min-h-0">
          {/* 폴더 탭 + 우측 듣기 번역 언어 선택 */}
          <div className="flex items-end justify-between gap-2 flex-wrap">
            <div className="flex items-end gap-2 flex-wrap">
              <div
                className={`ts-deck-tab ${
                  rxLiveOrConnecting ? 'ts-deck-tab-emerald' : ''
                }`}
              >
                <div className="w-6 h-6 rounded-lg bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center shrink-0">
                  <HeadphonesWaveIcon size={15} />
                </div>
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    isRxActive && !isRxConnecting
                      ? 'bg-emerald-500 animate-pulse'
                      : isRxPreparing || isRxConnecting
                        ? 'bg-teal-500 animate-pulse'
                        : 'bg-zinc-300'
                  }`}
                />
                <span className="text-[13px] font-bold tracking-tight text-zinc-900 whitespace-nowrap">
                  {isKo ? '상대방 듣기' : 'Counterpart'}
                </span>
                <span className="text-[10px] font-bold tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-1.5 py-0.5 rounded-md">
                  RX
                </span>
              </div>

              {/* 탭 우측: 듣기 번역 언어 선택 */}
              <div className="mb-1 flex items-center gap-1.5 bg-emerald-50/90 border border-emerald-200/85 rounded-xl pl-2.5 pr-1.5 py-1 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <HeadphonesIcon size={12} className="text-emerald-700 shrink-0" />
                <span className="text-[11px] font-semibold text-emerald-800 whitespace-nowrap">
                  {isKo ? '듣기 번역 →' : 'Listen →'}
                </span>
                <LanguageSelectPopover
                  value={micLang}
                  onChange={onMicLangChange}
                  disabled={anyBusy}
                  variant="rx"
                  title={
                    isKo
                      ? '상대방·영상 언어를 자동 감지하여 번역할 언어 선택'
                      : 'Target language to translate incoming audio into'
                  }
                />
              </div>
            </div>

            <div className="pb-2 shrink-0" title={isKo ? '상대방 오디오 레벨' : 'Incoming audio level'}>
              <LevelBar level={rxLevel} color="bg-gradient-to-r from-emerald-400 to-emerald-600" />
            </div>
          </div>

          {/* RX 통합 카드 본체 */}
          <div
            className={`ts-card-deck rounded-2xl rounded-tl-none overflow-hidden flex flex-col ${
              viewMode === 'split' ? 'flex-1 min-h-[260px]' : ''
            } ${rxLiveOrConnecting ? 'ts-card-deck-emerald' : ''}`}
          >
            {/* 상단 RX 제어 바 */}
            <div className="p-3 bg-white/95 border-b border-zinc-200/80 space-y-2 shrink-0">
              {!isElectron && hasRxSource && (
                <div className="flex items-center gap-1.5 flex-wrap bg-emerald-50/85 border border-emerald-200/90 rounded-xl px-2.5 py-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                  <span className="text-xs font-semibold text-emerald-800 max-w-[180px] truncate">
                    {sharedTabLabel || (isKo ? '탭 오디오 연결됨' : 'Tab audio connected')}
                  </span>
                  <button
                    type="button"
                    onClick={onStartTabShare}
                    disabled={tabControlsDisabled}
                    className="ts-btn ts-btn-surface text-[11px] font-semibold px-2 py-0.5 rounded-lg"
                  >
                    {isKo ? '탭 변경' : 'Change'}
                  </button>
                  <button
                    type="button"
                    onClick={onStopTabShare}
                    disabled={tabControlsDisabled}
                    className="ts-btn ts-btn-surface text-[11px] font-medium px-2 py-0.5 rounded-lg text-zinc-500"
                  >
                    {isKo ? '해제' : 'Stop'}
                  </button>
                </div>
              )}
              {!isElectron && !hasRxSource && (viewMode === 'timeline' || rxItems.length > 0) && tabShareButton}
              {isElectron && (
                <div className="min-h-10">
                  {dubbingEnabled && (
                    <SourceVolumeControlBar
                      volumePercent={sourceVolumePercent}
                      muted={sourceMuted}
                      accent="emerald"
                      unsupportedHint={rxUnsupportedVolumeHint}
                      onToggleMute={onToggleSourceMute}
                      onChangeVolume={onSourceVolumeChange}
                    />
                  )}
                </div>
              )}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap flex-1 min-w-0">
                  <DubbingModeToggle
                    enabled={dubbingEnabled}
                    accent="emerald"
                    onChange={onToggleDubbing}
                  />
                  {dubbingEnabled && (
                    <select
                      value={liveVoice}
                      onChange={(e) => onVoiceChange(e.target.value)}
                      disabled={rxLiveOrConnecting || isRxStopping}
                      title={isKo ? '더빙 목소리 선택' : 'Select dubbing voice'}
                      aria-label={isKo ? '더빙 목소리 선택' : 'Select dubbing voice'}
                      className="ts-select flex-1 min-w-[140px] h-8 px-2.5 text-xs rounded-xl text-zinc-800 font-medium"
                    >
                      {voiceOptions.map((v) => (
                        <option key={v.name} value={v.name}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {!rxLiveOrConnecting ? (
                  <button
                    type="button"
                    onClick={onStartRx}
                    disabled={!canStartRx}
                    className="ts-btn ts-btn-emerald h-8 px-3.5 shrink-0 text-xs font-semibold rounded-xl"
                  >
                    <PlayIcon size={11} />
                    <span>
                      {!apiKeyReady
                        ? authMissingLabel
                        : !hasRxSource
                          ? isElectron
                            ? isKo
                              ? '회의 앱 선택 필요'
                              : 'Select Meeting App'
                            : isKo
                              ? '탭 소리 연결 필요'
                              : 'Share Tab Audio First'
                          : isKo
                            ? '듣기 시작'
                            : 'Start Listening'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onStopRx}
                    disabled={isRxStopping}
                    className="ts-btn ts-btn-danger h-8 px-3.5 shrink-0 text-xs font-semibold rounded-xl"
                  >
                    {isRxPreparing || isRxConnecting ? (
                      <span className="w-3 h-3 border-2 border-white/35 border-t-white rounded-full animate-spin" />
                    ) : (
                      <StopIcon size={11} />
                    )}
                    <span>
                      {isRxPreparing || isRxConnecting
                        ? isKo
                          ? '연결 중...'
                          : 'Connecting...'
                        : isRxStopping
                          ? isKo
                            ? '정리 중...'
                            : 'Stopping...'
                          : isKo
                            ? '듣기 중지'
                            : 'Stop Listening'}
                    </span>
                  </button>
                )}
              </div>

              {!isElectron && dubbingEnabled && (
                <SourceVolumeControlBar
                  volumePercent={sourceVolumePercent}
                  muted={sourceMuted}
                  accent="emerald"
                  unsupportedHint={rxUnsupportedVolumeHint}
                  onToggleMute={onToggleSourceMute}
                  onChangeVolume={onSourceVolumeChange}
                />
              )}

              {rxError && (
                <div className="px-3 py-1.5 bg-red-50 border border-red-200 rounded-xl text-[11px] text-red-700">
                  {rxError}
                </div>
              )}
            </div>

            {/* RX 실시간 번역 자막 영역 */}
            {viewMode === 'split' && (
              <div ref={rxScrollRef} className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-2.5 bg-zinc-50/50">
                {(isRxPreparing || isRxConnecting) && rxItems.length === 0 ? (
                  <InPaneCountdownCard
                    key={rxCountdownKey}
                    channel="rx"
                    targetLangLabel={rxLangLabel}
                    onCancel={onCancelPreparing}
                  />
                ) : rxItems.length === 0 ? (
                  <div className="h-full min-h-[160px] flex flex-col items-center justify-center text-center px-4 gap-3">
                    {isRxActive ? (
                      <>
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold">
                          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                          <span>{isKo ? '상대방 음성 대기 중' : 'Listening for counterpart'}</span>
                        </span>
                        <p className="text-xs text-zinc-400 max-w-xs leading-relaxed">
                          {isKo
                            ? `상대방이나 영상 소리가 들리면 자동으로 감지해 ${rxLangLabel} 자막으로 번역합니다.`
                            : `Incoming audio will automatically translate into ${rxLangLabel} subtitles here.`}
                        </p>
                      </>
                    ) : !isElectron && !hasRxSource ? (
                      <>
                        <p className="text-xs text-zinc-500 max-w-xs leading-relaxed">
                          {isKo
                            ? '화면 공개가 아니라 YouTube · Google Meet · Teams 탭의 소리만 가져옵니다.'
                            : 'Only audio from your chosen YouTube, Meet, or Teams tab is captured.'}
                        </p>
                        {tabShareButton}
                      </>
                    ) : isElectron && !hasRxSource ? (
                      <DesktopMeetingAppHint firstAppName={firstDesktopAppName} isScanning={isScanningDesktopApps} />
                    ) : (
                      <>
                        <p className="text-xs text-zinc-400 max-w-xs leading-relaxed">
                          {isKo
                            ? `연결 완료! 위 [듣기 시작]을 누르면 상대방 음성이 ${rxLangLabel}(으)로 번역됩니다.`
                            : `Source ready! Click [Start Listening] above to translate into ${rxLangLabel}.`}
                        </p>
                        <button
                          type="button"
                          onClick={onStartRx}
                          disabled={!canStartRx}
                          className="ts-btn ts-btn-emerald px-4 py-2 rounded-xl text-xs font-semibold"
                        >
                          <PlayIcon size={11} />
                          <span>{isKo ? '바로 듣기 시작' : 'Start Listening'}</span>
                        </button>
                      </>
                    )}
                  </div>
                ) : (
                  rxItems.map((s) => renderTurnCard(s, true))
                )}
              </div>
            )}
          </div>
        </div>

        {/* ══ RIGHT COLUMN: 내 말 보내기 (TX) ══ */}
        <div className="flex flex-col min-h-0">
          {/* 폴더 탭 + 우측 내 말 송출 언어 선택 */}
          <div className="flex items-end justify-between gap-2 flex-wrap">
            <div className="flex items-end gap-2 flex-wrap">
              <div
                className={`ts-deck-tab ${
                  txLiveOrConnecting ? 'ts-deck-tab-violet' : ''
                }`}
              >
                <div className="w-6 h-6 rounded-lg bg-violet-50 border border-violet-200/80 text-violet-700 flex items-center justify-center shrink-0">
                  <MicWaveIcon size={15} />
                </div>
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    isTxActive && !isTxConnecting
                      ? 'bg-violet-500 animate-pulse'
                      : isTxPreparing || isTxConnecting
                        ? 'bg-indigo-500 animate-pulse'
                        : 'bg-zinc-300'
                  }`}
                />
                <span className="text-[13px] font-bold tracking-tight text-zinc-900 whitespace-nowrap">
                  {isKo ? '내 말 보내기' : 'My Voice'}
                </span>
                <span className="text-[10px] font-bold tracking-wider text-violet-700 bg-violet-50 border border-violet-200/80 px-1.5 py-0.5 rounded-md">
                  TX
                </span>
              </div>

              {/* 탭 우측: 내 말 송출 언어 선택 */}
              <div className="mb-1 flex items-center gap-1.5 bg-violet-50/90 border border-violet-200/85 rounded-xl pl-2.5 pr-1.5 py-1 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <MicIcon size={12} className="text-violet-700 shrink-0" />
                <span className="text-[11px] font-semibold text-violet-800 whitespace-nowrap">
                  {isKo ? '내 말 송출 →' : 'Speak →'}
                </span>
                <LanguageSelectPopover
                  value={sysLang}
                  onChange={onSysLangChange}
                  disabled={anyBusy}
                  variant="tx"
                  title={
                    isKo
                      ? '내 말을 번역해 상대방 회의방으로 보낼 언어 선택'
                      : 'Target language to translate your voice into'
                  }
                />
              </div>
            </div>

            <div className="pb-2 flex items-center gap-2 shrink-0 min-w-0">
              {isElectron && (
                <button
                  type="button"
                  onClick={onOpenAudioSettings}
                  title={micDeviceLabel}
                  className="ts-btn ts-btn-surface h-6 min-w-0 max-w-[138px] px-2 rounded-full text-[10px] font-semibold"
                >
                  <MicIcon size={10} className="text-violet-700 shrink-0" />
                  <span className="shrink-0 whitespace-nowrap text-zinc-800">{isKo ? '입력' : 'Input'}</span>
                  <span className="min-w-0 truncate text-zinc-600">{micDeviceLabel}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onOpenAudioSettings}
                title={
                  hasVirtualMic
                    ? isKo
                      ? `송출 대상: ${virtualMicLabel} (클릭하여 장치 설정)`
                      : `Output target: ${virtualMicLabel}`
                    : isKo
                      ? '이어폰 미리듣기 모드 (클릭하여 가상 마이크 설정)'
                      : 'Earphone monitor mode (click to set up virtual mic)'
                }
                className={`ts-btn text-[10px] font-semibold px-2 py-0.5 rounded-full max-w-[138px] ${
                  hasVirtualMic ? 'ts-btn-tinted-violet' : 'ts-btn-tinted-amber'
                } ${isElectron ? 'h-6 min-w-0 [&>svg]:shrink-0' : ''}`}
              >
                {hasVirtualMic ? <RadioIcon size={10} /> : <HeadphonesIcon size={10} />}
                {isElectron && <span className="shrink-0 whitespace-nowrap">{isKo ? '송출' : 'Output'}</span>}
                <span className="truncate">
                  {hasVirtualMic ? virtualMicLabel : isKo ? '장치 설정' : 'Audio Setup'}
                </span>
              </button>
              <MicLevelMeter
                getLevel={getMicLevel}
                active={isTxActive}
                color="bg-gradient-to-r from-violet-400 to-violet-600"
              />
            </div>
          </div>

          {/* TX 통합 카드 본체 */}
          <div
            className={`ts-card-deck rounded-2xl rounded-tl-none overflow-hidden flex flex-col ${
              viewMode === 'split' ? 'flex-1 min-h-[260px]' : ''
            } ${txLiveOrConnecting ? 'ts-card-deck-violet' : ''}`}
          >
            {/* 상단 TX 제어 바 */}
            <div className="p-3 bg-white/95 border-b border-zinc-200/80 space-y-2 shrink-0">
              {!isElectron && (viewMode === 'timeline' || txItems.length > 0 || txLiveOrConnecting) && meetingMicButton}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap flex-1 min-w-0">
                  <select
                    value={txVoice}
                    onChange={(e) => onTxVoiceChange(e.target.value)}
                    disabled={txLiveOrConnecting || isSelfTestBusy}
                    title={isKo ? '송출 목소리' : 'Outbound Voice'}
                    className="ts-select flex-1 min-w-[130px] h-8 px-2.5 text-xs rounded-xl text-zinc-800 font-medium"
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

                  {!txLiveOrConnecting && (
                    <button
                      type="button"
                      disabled={isSelfTestBusy}
                      onClick={onStartSelfTest}
                      className="ts-btn ts-btn-tinted-violet h-8 px-2.5 shrink-0 text-xs font-semibold rounded-xl"
                    >
                      <SparklesIcon size={12} />
                      <span>{isKo ? '5초 테스트' : '5s Test'}</span>
                    </button>
                  )}
                </div>

                {!txLiveOrConnecting ? (
                  <button
                    type="button"
                    disabled={isSelfTestBusy}
                    onClick={onStartTx}
                    className="ts-btn ts-btn-violet h-8 px-3.5 shrink-0 text-xs font-semibold rounded-xl"
                  >
                    <MicIcon size={12} />
                    <span>{!apiKeyReady ? authMissingLabel : isKo ? '내 말 시작' : 'Start Mic'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onStopTx}
                    className="ts-btn ts-btn-danger h-8 px-3.5 shrink-0 text-xs font-semibold rounded-xl"
                  >
                    {isTxPreparing || isTxConnecting ? (
                      <span className="w-3 h-3 border-2 border-white/35 border-t-white rounded-full animate-spin" />
                    ) : (
                      <StopIcon size={11} />
                    )}
                    <span>
                      {isTxPreparing || isTxConnecting
                        ? isKo
                          ? '연결 중...'
                          : 'Connecting...'
                        : isKo
                          ? '말하기 중지'
                          : 'Stop Mic'}
                    </span>
                  </button>
                )}
              </div>

              {/* 5초 복제 음성 셀프 테스트 카드 */}
              {selfTestState !== 'idle' && (
                <div className="rounded-xl bg-violet-50/75 border border-violet-200/80 px-3 py-2 space-y-1.5 text-xs">
                  {selfTestState === 'connecting' && (
                    <div className="flex items-center justify-between gap-2 text-violet-800">
                      <span className="inline-flex items-center gap-2 font-medium">
                        <span className="w-3.5 h-3.5 border-2 border-violet-300 border-t-violet-700 rounded-full animate-spin" />
                        <span>{isKo ? '통역 엔진에 연결하는 중...' : 'Connecting to engine...'}</span>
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
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
                          <span className="font-semibold text-zinc-900 truncate">
                            {isKo ? '마이크로 한 문장 말씀해 주세요' : 'Speak a sentence'}
                          </span>
                          <span className="text-[11px] font-mono font-bold text-violet-700 tabular-nums shrink-0">
                            {(selfTestRemainingMs / 1000).toFixed(1)}{isKo ? '초' : 's'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={onFinishSelfTestEarly}
                            className="ts-btn ts-btn-violet px-2.5 py-0.5 rounded-lg text-[11px] font-semibold"
                          >
                            <PlayIcon size={10} />
                            <span>{isKo ? '바로 듣기' : 'Play'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={onDismissSelfTest}
                            className="ts-btn ts-btn-surface px-2 py-0.5 rounded-lg text-[11px] font-medium"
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
                            ? `목소리 복제 · ${txLangLabel} 음성 생성 중...`
                            : `Generating ${txLangLabel} audio...`}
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
                    <div className="space-y-1.5">
                      <div className="rounded-lg bg-white/95 border border-violet-100 px-2.5 py-1.5 space-y-0.5">
                        {selfTestSourceText && (
                          <p className="text-[11px] text-zinc-500">
                            <span className="font-semibold text-zinc-600 mr-1.5">{isKo ? '원문' : 'SRC'}</span>
                            {selfTestSourceText}
                          </p>
                        )}
                        <p className="text-xs font-medium text-zinc-900">
                          <span className="text-[11px] font-semibold text-violet-700 mr-1.5">
                            {txLangLabel}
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
                              className="ts-btn ts-btn-danger px-2.5 py-0.5 rounded-lg text-[11px] font-semibold"
                            >
                              <StopIcon size={10} />
                              <span>{isKo ? '중지' : 'Stop'}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={onReplaySelfTest}
                              className="ts-btn ts-btn-violet px-2.5 py-0.5 rounded-lg text-[11px] font-semibold"
                            >
                              <VolumeUpIcon size={12} />
                              <span>{isKo ? '다시 듣기' : 'Replay'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={onStartSelfTest}
                            className="ts-btn ts-btn-surface px-2.5 py-0.5 rounded-lg text-[11px] font-medium"
                          >
                            <RefreshIcon size={11} />
                            <span>{isKo ? '다시 녹음' : 'Retry'}</span>
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={onDismissSelfTest}
                          className="ts-btn ts-btn-surface text-[11px] px-2.5 py-0.5 rounded-lg"
                        >
                          {isKo ? '닫기' : 'Close'}
                        </button>
                      </div>
                    </div>
                  )}

                  {selfTestState === 'error' && (
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11px] text-red-700 font-medium">
                        {selfTestError || (isKo ? '셀프 테스트 오류' : 'Self-test error')}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={onStartSelfTest}
                          className="ts-btn ts-btn-surface border-red-200 text-red-700 px-2.5 py-0.5 rounded-lg text-[11px] font-semibold"
                        >
                          {isKo ? '다시 시도' : 'Retry'}
                        </button>
                        <button
                          type="button"
                          onClick={onDismissSelfTest}
                          className="ts-btn ts-btn-surface text-[11px] px-2 py-0.5 rounded-lg"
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

            {/* TX 실시간 송출 자막 영역 */}
            {viewMode === 'split' && (
              <div ref={txScrollRef} className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-2.5 bg-zinc-50/50">
                {(isTxPreparing || isTxConnecting) && txItems.length === 0 ? (
                  <InPaneCountdownCard
                    key={txCountdownKey}
                    channel="tx"
                    targetLangLabel={txLangLabel}
                    onCancel={onCancelPreparing}
                  />
                ) : txItems.length === 0 ? (
                  <div className="h-full min-h-[160px] flex flex-col items-center justify-center text-center px-4 gap-3">
                    {isTxActive ? (
                      <>
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-violet-50 border border-violet-200 text-violet-700 text-xs font-semibold">
                          <span className="w-2 h-2 rounded-full bg-violet-500 animate-pulse" />
                          <span>{isKo ? '마이크 송출 대기 중' : 'Ready for your voice'}</span>
                        </span>
                        <p className="text-xs text-zinc-400 max-w-xs leading-relaxed">
                          {isKo
                            ? `마이크로 말씀하시면 ${txLangLabel} 음성으로 변환되어 상대방에게 전달되고 여기에 자막이 표시됩니다.`
                            : `Speak into your mic to transmit ${txLangLabel} audio and see your transcript here.`}
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-xs text-zinc-400 max-w-xs leading-relaxed">
                          {isKo
                            ? `내 말을 ${txLangLabel}(으)로 번역해 상대방에게 들려줄 때 [내 말 시작]을 누르세요. (영상 시청 시에는 끌 수 있습니다)`
                            : `Click [Start Mic] to translate your speech into ${txLangLabel} for meetings.`}
                        </p>
                        <div className="flex items-center justify-center gap-2 flex-wrap">
                          <button
                            type="button"
                            disabled={isSelfTestBusy}
                            onClick={onStartTx}
                            className="ts-btn ts-btn-violet px-3.5 py-1.5 rounded-xl text-xs font-semibold"
                          >
                            <MicIcon size={12} />
                            <span>{isKo ? '내 말 시작' : 'Start Mic'}</span>
                          </button>
                          {meetingMicButton}
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  txItems.map((s) => renderTurnCard(s, true))
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 통합 대본 보기 (timeline 선택 시 하단에 전체 폭으로 표시) */}
      {viewMode === 'timeline' && (
        <div className="flex-1 min-h-0 flex flex-col rounded-2xl border border-zinc-200/90 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden">
          <div className="px-4 py-2 bg-zinc-50/70 border-b border-zinc-200/80 flex items-center justify-between gap-2 shrink-0">
            <span className="text-[11px] font-semibold text-zinc-700">
              {isKo ? '통합 대화 대본 (시간순)' : 'Unified Timeline Transcript'}
            </span>
            <span className="text-[10px] text-zinc-400">
              {showSource
                ? isKo
                  ? '번역문 위 · 원문 아래'
                  : 'Translation above · Source below'
                : isKo
                  ? '번역문만 표시 중'
                  : 'Translations only'}
            </span>
          </div>
          <div ref={timelineScrollRef} className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-2.5 bg-zinc-50/40">
            {subtitles.length === 0 ? (
              <div className="h-full min-h-[140px] flex items-center justify-center text-center px-4">
                <p className="text-xs text-zinc-400">
                  {isKo ? '음성이 감지되면 번역 자막이 시간순으로 표시됩니다.' : 'Subtitles will appear chronologically here.'}
                </p>
              </div>
            ) : (
              subtitles.map((s) => renderTurnCard(s, false))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
