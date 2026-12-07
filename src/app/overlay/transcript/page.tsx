'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  OverlayMoveHandle,
  OverlayResizableShell,
  useOverlayPointerDrag,
} from '@/components/overlay/OverlayResizableShell';
import { StudioI18nProvider, useStudioI18n } from '@/components/studio/StudioI18nProvider';
import { isRxSubtitleItem } from '@/lib/overlaySubtitleFormat';
import type { OverlaySubtitlePayload, OverlayWindowState } from '@/types/electron';

const TRANSCRIPT_FONT_SIZES = [12, 14, 16, 18, 22] as const;
type TranscriptFontPx = (typeof TRANSCRIPT_FONT_SIZES)[number];
type OpacityPreset = '65' | '85' | '95';

const TRANSCRIPT_FONT_STORAGE_KEY = 'talksync_transcript_overlay_font_px_v1';

const BG_CLASS: Record<OpacityPreset, string> = {
  '65': 'bg-zinc-950/65',
  '85': 'bg-zinc-950/85',
  '95': 'bg-zinc-950/95',
};

export default function TranscriptOverlayPage() {
  return (
    <StudioI18nProvider>
      <TranscriptOverlayContent />
    </StudioI18nProvider>
  );
}

function TranscriptOverlayContent() {
  const { isKo } = useStudioI18n();
  const [payload, setPayload] = useState<OverlaySubtitlePayload>({
    subtitles: [],
    active: false,
    targetLabel: '',
  });
  const [winState, setWinState] = useState<OverlayWindowState>({
    open: true,
    clickThrough: false,
    transcriptOpen: true,
  });
  const [fontPx, setFontPx] = useState<TranscriptFontPx>(14);
  const [showFontPicker, setShowFontPicker] = useState(false);
  const [opacity, setOpacity] = useState<OpacityPreset>('85');
  const [channelFilter, setChannelFilter] = useState<'all' | 'rx'>('all');
  const endRef = useRef<HTMLDivElement>(null);

  const visibleSubtitles = useMemo(
    () =>
      channelFilter === 'rx'
        ? payload.subtitles.filter((item) => isRxSubtitleItem(item))
        : payload.subtitles,
    [payload.subtitles, channelFilter]
  );

  const headerDragHandlers = useOverlayPointerDrag('move', Boolean(winState.clickThrough));

  useEffect(() => {
    document.documentElement.classList.add('overlay-transparent');

    const hydrateTimer = window.setTimeout(() => {
      try {
        const savedPx = Number(window.localStorage.getItem(TRANSCRIPT_FONT_STORAGE_KEY));
        if (TRANSCRIPT_FONT_SIZES.includes(savedPx as TranscriptFontPx)) {
          setFontPx(savedPx as TranscriptFontPx);
        }
      } catch {
        // ignore storage errors
      }
    }, 0);

    const api = window.electronAPI;
    if (!api) {
      return () => {
        window.clearTimeout(hydrateTimer);
        document.documentElement.classList.remove('overlay-transparent');
      };
    }

    void api.getOverlayState().then((s) => setWinState(s)).catch(() => {});

    const unsubSubtitles = api.onOverlaySubtitles((next) => setPayload(next));
    const unsubState = api.onOverlayStateChange((next) => setWinState(next));

    return () => {
      window.clearTimeout(hydrateTimer);
      unsubSubtitles();
      unsubState();
      api.setOverlayHoverControls(false);
      document.documentElement.classList.remove('overlay-transparent');
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [visibleSubtitles]);

  const selectFontPx = (nextPx: TranscriptFontPx) => {
    setFontPx(nextPx);
    try {
      window.localStorage.setItem(TRANSCRIPT_FONT_STORAGE_KEY, String(nextPx));
    } catch {
      // ignore
    }
  };

  const stepFontSize = (delta: -1 | 1) => {
    const idx = TRANSCRIPT_FONT_SIZES.indexOf(fontPx);
    const nextIdx = Math.max(
      0,
      Math.min(TRANSCRIPT_FONT_SIZES.length - 1, (idx === -1 ? 1 : idx) + delta)
    );
    selectFontPx(TRANSCRIPT_FONT_SIZES[nextIdx]);
  };

  const cycleOpacity = () => {
    setOpacity((prev) => (prev === '65' ? '85' : prev === '85' ? '95' : '65'));
  };

  const sourceFontPx = Math.max(11, fontPx - 2);

  return (
    <>
      <style>{'html, body { background: transparent !important; overflow: hidden; }'}</style>
      <OverlayResizableShell clickThrough={Boolean(winState.clickThrough)} className="select-text">
        <div
          className={`h-full w-full rounded-2xl border border-white/15 ${BG_CLASS[opacity]} backdrop-blur-md text-white shadow-2xl px-4 py-3 flex flex-col gap-2`}
        >
          {/* 상단 바 */}
          <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-300 shrink-0 pb-1.5 border-b border-white/10 flex-wrap">
            <div
              className="flex items-center gap-1.5 min-w-0 flex-1 cursor-grab active:cursor-grabbing"
              {...headerDragHandlers}
            >
              <div
                onMouseEnter={() => window.electronAPI?.setOverlayHoverControls(true)}
                onMouseLeave={() => window.electronAPI?.setOverlayHoverControls(false)}
              >
                <OverlayMoveHandle compact />
              </div>
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  payload.active ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-500'
                }`}
              />
              <span className="font-semibold text-white/95 truncate">
                📄 {isKo ? '원문 · 번역' : 'Source · Translation'}
              </span>
              {visibleSubtitles.length > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] text-zinc-200 shrink-0">
                  {visibleSubtitles.length}
                </span>
              )}
            </div>

            <div
              className="flex items-center gap-1 shrink-0"
              onMouseEnter={() => window.electronAPI?.setOverlayHoverControls(true)}
              onMouseLeave={() => window.electronAPI?.setOverlayHoverControls(false)}
            >
              <button
                type="button"
                onClick={() => setChannelFilter((prev) => (prev === 'all' ? 'rx' : 'all'))}
                title={
                  isKo
                    ? '전체 대화 보기 또는 상대방(듣기) 자막만 필터링'
                    : 'Toggle between all turns and incoming listening (RX) only'
                }
                className={`px-2 py-0.5 rounded-lg text-[10px] font-medium transition-colors ${
                  channelFilter === 'rx'
                    ? 'bg-emerald-500/75 hover:bg-emerald-500 text-white'
                    : 'bg-white/10 hover:bg-white/20 text-zinc-100'
                }`}
              >
                {isKo ? (channelFilter === 'rx' ? '듣기만' : '전체') : channelFilter === 'rx' ? 'RX Only' : 'All'}
              </button>
              <div className="inline-flex items-center rounded-lg bg-white/10 overflow-hidden">
                <button
                  type="button"
                  onClick={() => stepFontSize(-1)}
                  disabled={fontPx === TRANSCRIPT_FONT_SIZES[0]}
                  title={isKo ? '글자 작게' : 'Decrease font size'}
                  className="px-1.5 py-0.5 hover:bg-white/15 disabled:opacity-40 text-[10px] font-bold text-zinc-100 transition-colors"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => setShowFontPicker((prev) => !prev)}
                  title={isKo ? '폰트 크기 선택' : 'Select font size'}
                  className={`px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                    showFontPicker
                      ? 'bg-indigo-500/80 text-white'
                      : 'hover:bg-white/15 text-zinc-100'
                  }`}
                >
                  {fontPx}px ▾
                </button>
                <button
                  type="button"
                  onClick={() => stepFontSize(1)}
                  disabled={fontPx === TRANSCRIPT_FONT_SIZES[TRANSCRIPT_FONT_SIZES.length - 1]}
                  title={isKo ? '글자 크게' : 'Increase font size'}
                  className="px-1.5 py-0.5 hover:bg-white/15 disabled:opacity-40 text-[10px] font-bold text-zinc-100 transition-colors"
                >
                  +
                </button>
              </div>
              <button
                type="button"
                onClick={cycleOpacity}
                title={isKo ? '배경 투명도 변경' : 'Cycle background opacity'}
                className="px-2 py-0.5 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] text-zinc-100 transition-colors"
              >
                {opacity}%
              </button>
              <button
                type="button"
                onClick={() => void window.electronAPI?.toggleTranscriptOverlay?.()}
                title={isKo ? '원문창 숨기기' : 'Hide transcript window'}
                className="px-2 py-0.5 rounded-lg bg-white/10 hover:bg-white/25 text-[10px] text-zinc-100 transition-colors"
              >
                {isKo ? '숨기기 ✕' : 'Hide ✕'}
              </button>
            </div>
          </div>

          {showFontPicker && (
            <div
              className="flex items-center justify-end gap-1 flex-wrap pb-1.5 border-b border-white/10 shrink-0"
              onMouseEnter={() => window.electronAPI?.setOverlayHoverControls(true)}
              onMouseLeave={() => window.electronAPI?.setOverlayHoverControls(false)}
            >
              {TRANSCRIPT_FONT_SIZES.map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => {
                    selectFontPx(size);
                    setShowFontPicker(false);
                  }}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors ${
                    fontPx === size
                      ? 'bg-indigo-500 text-white'
                      : 'bg-white/10 hover:bg-white/20 text-zinc-200'
                  }`}
                >
                  {size}px
                </button>
              ))}
            </div>
          )}

          {/* 스크롤 대본 영역 */}
          <div
            className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-1 select-text"
            onMouseEnter={() => window.electronAPI?.setOverlayHoverControls(true)}
            onMouseLeave={() => window.electronAPI?.setOverlayHoverControls(false)}
          >
            {visibleSubtitles.length === 0 ? (
              <div className="h-full flex items-center justify-center text-center px-4">
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {payload.active
                    ? isKo
                      ? '대화가 감지되면 원문과 번역 내역이 실시간으로 누적 표시됩니다.'
                      : 'Original speech and translations will accumulate here in real time.'
                    : isKo
                      ? '통역을 시작하면 원문과 번역 기록을 이곳에서 한눈에 볼 수 있습니다.'
                      : 'Start translating to view the running bilingual transcript here.'}
                </p>
              </div>
            ) : (
              visibleSubtitles.map((item) => {
                const isTx = item.speaker === 'tx';
                return (
                  <div
                    key={item.id}
                    className="rounded-xl bg-white/[0.06] border border-white/10 px-3 py-2 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-semibold ${
                          isTx
                            ? 'bg-indigo-500/35 text-indigo-200'
                            : 'bg-emerald-500/30 text-emerald-200'
                        }`}
                      >
                        {isTx
                          ? isKo
                            ? '내 말 (송출)'
                            : 'Me (Sent)'
                          : isKo
                            ? '상대방 (수신)'
                            : 'Counterpart (Rx)'}
                      </span>
                    </div>
                    {item.sourceText && (
                      <p
                        style={{ fontSize: `${sourceFontPx}px` }}
                        className="text-zinc-300 leading-relaxed break-words"
                      >
                        {item.sourceText}
                      </p>
                    )}
                    <p
                      style={{ fontSize: `${fontPx}px` }}
                      className="font-medium text-white leading-relaxed break-words"
                    >
                      {item.text || (isKo ? '번역 중...' : 'Translating...')}
                    </p>
                  </div>
                );
              })
            )}
            <div ref={endRef} />
          </div>
        </div>
      </OverlayResizableShell>
    </>
  );
}
