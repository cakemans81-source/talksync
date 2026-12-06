'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import {
  OverlayMoveHandle,
  OverlayResizableShell,
  useOverlayPointerDrag,
} from '@/components/overlay/OverlayResizableShell';
import { StudioI18nProvider, useStudioI18n } from '@/components/studio/StudioI18nProvider';
import { extractRollingSubtitleTail } from '@/lib/overlaySubtitleFormat';
import type { OverlaySubtitlePayload, OverlayWindowState } from '@/types/electron';

const FONT_SIZES = [16, 20, 24, 28, 34, 42] as const;
type SubtitleFontPx = (typeof FONT_SIZES)[number];
type OpacityPreset = '55' | '75' | '90';

const FONT_STORAGE_KEY = 'talksync_overlay_font_px_v1';
const OPACITY_STORAGE_KEY = 'talksync_overlay_opacity_v1';

const BG_CLASS: Record<OpacityPreset, string> = {
  '55': 'bg-zinc-950/55',
  '75': 'bg-zinc-950/75',
  '90': 'bg-zinc-950/90',
};

const SUBTITLE_FONT_STYLE: CSSProperties = {
  fontFamily:
    "'Pretendard Variable', 'Pretendard', 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', 'Noto Sans Thai', 'Segoe UI', sans-serif",
};

export default function OverlayPage() {
  return (
    <StudioI18nProvider>
      <OverlayPageContent />
    </StudioI18nProvider>
  );
}

function OverlayPageContent() {
  const { isKo } = useStudioI18n();
  const [payload, setPayload] = useState<OverlaySubtitlePayload>({
    subtitles: [],
    active: false,
    targetLabel: '',
  });
  const [winState, setWinState] = useState<OverlayWindowState>({
    open: true,
    clickThrough: false,
    transcriptOpen: false,
  });
  const [fontPx, setFontPx] = useState<SubtitleFontPx>(24);
  const [showFontPicker, setShowFontPicker] = useState(false);
  const [opacity, setOpacity] = useState<OpacityPreset>('75');

  const headerDragHandlers = useOverlayPointerDrag('move', winState.clickThrough);

  useEffect(() => {
    document.documentElement.classList.add('overlay-transparent');

    const hydrateTimer = window.setTimeout(() => {
      try {
        const savedPx = Number(window.localStorage.getItem(FONT_STORAGE_KEY));
        if (FONT_SIZES.includes(savedPx as SubtitleFontPx)) {
          setFontPx(savedPx as SubtitleFontPx);
        }
        const savedOpacity = window.localStorage.getItem(OPACITY_STORAGE_KEY);
        if (savedOpacity === '55' || savedOpacity === '75' || savedOpacity === '90') {
          setOpacity(savedOpacity);
        }
      } catch {
        // localStorage 접근 실패 시 기본값 유지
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

  const latestItem = payload.subtitles[payload.subtitles.length - 1] ?? null;
  const displayText = latestItem
    ? extractRollingSubtitleTail(latestItem.text || latestItem.sourceText || '', 360)
    : '';
  const isFinal = latestItem ? latestItem.isFinal !== false : true;
  const isTx = latestItem?.speaker === 'tx';

  const selectFontPx = (nextPx: SubtitleFontPx) => {
    setFontPx(nextPx);
    try {
      window.localStorage.setItem(FONT_STORAGE_KEY, String(nextPx));
    } catch {
      // ignore
    }
  };

  const stepFontSize = (delta: -1 | 1) => {
    const idx = FONT_SIZES.indexOf(fontPx);
    const nextIdx = Math.max(0, Math.min(FONT_SIZES.length - 1, (idx === -1 ? 2 : idx) + delta));
    selectFontPx(FONT_SIZES[nextIdx]);
  };

  const cycleOpacity = () => {
    setOpacity((prev) => {
      const next: OpacityPreset = prev === '55' ? '75' : prev === '75' ? '90' : '55';
      try {
        window.localStorage.setItem(OPACITY_STORAGE_KEY, next);
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleToggleClickThrough = () => {
    const api = window.electronAPI;
    if (!api) return;
    const next = !winState.clickThrough;
    if (!next) api.setOverlayHoverControls(false);
    void api.setOverlayClickThrough(next);
  };

  const handleToggleTranscript = () => {
    void window.electronAPI?.toggleTranscriptOverlay?.();
  };

  return (
    <>
      <style>{'html, body { background: transparent !important; overflow: hidden; }'}</style>
      <OverlayResizableShell clickThrough={winState.clickThrough}>
        <div
          className={`h-full w-full rounded-2xl border border-white/15 ${BG_CLASS[opacity]} backdrop-blur-md text-white shadow-2xl px-4 pt-2 pb-3 flex flex-col gap-1.5`}
        >
          {/* 상단 컨트롤 바: 좌측 이동 그립 아이콘 + 상태 + 우측 폰트/원문창/투명도/투과 컨트롤 */}
          <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-300 shrink-0 flex-wrap">
            <div
              className="flex items-center gap-1.5 min-w-0 flex-1 cursor-grab active:cursor-grabbing"
              {...headerDragHandlers}
            >
              <div
                onMouseEnter={() => window.electronAPI?.setOverlayHoverControls(true)}
                onMouseLeave={() => window.electronAPI?.setOverlayHoverControls(false)}
              >
                <OverlayMoveHandle />
              </div>
              <span
                className={`w-2 h-2 rounded-full shrink-0 ml-0.5 ${
                  payload.active ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-500'
                }`}
              />
              <span className="font-medium text-white/85 truncate">
                {isKo ? 'TalkSync 자막' : 'TalkSync Subtitles'}
              </span>
              {payload.targetLabel && (
                <span className="px-1.5 py-0.5 rounded-md bg-white/10 text-[10px] text-zinc-200 shrink-0">
                  {payload.targetLabel}
                </span>
              )}
              {latestItem && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[9px] font-semibold shrink-0 ${
                    isTx
                      ? 'bg-indigo-500/35 text-indigo-200'
                      : 'bg-emerald-500/30 text-emerald-200'
                  }`}
                >
                  {isTx ? (isKo ? '송출' : 'Tx') : isKo ? '수신' : 'Rx'}
                </span>
              )}
              {winState.clickThrough && (
                <span className="px-1.5 py-0.5 rounded-md bg-amber-500/20 text-amber-200 text-[10px] shrink-0">
                  {isKo ? '투과 잠금 (Ctrl+Shift+L)' : 'Locked (Ctrl+Shift+L)'}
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
                onClick={handleToggleTranscript}
                title={
                  isKo
                    ? '우측 원문·번역 기록 창 열기/숨기기'
                    : 'Show or hide the source & translation transcript window'
                }
                className={`px-2 py-0.5 rounded-lg text-[10px] font-medium transition-colors ${
                  winState.transcriptOpen
                    ? 'bg-indigo-500/80 hover:bg-indigo-500 text-white'
                    : 'bg-white/10 hover:bg-white/20 text-zinc-100'
                }`}
              >
                📄 {winState.transcriptOpen ? (isKo ? '원문창 숨기기' : 'Hide Transcript') : isKo ? '원문창 보기' : 'Transcript'}
              </button>

              {/* 명시적 폰트 크기 선택 (- / 가 24px ▾ / +) */}
              <div className="inline-flex items-center rounded-lg bg-white/10 overflow-hidden">
                <button
                  type="button"
                  onClick={() => stepFontSize(-1)}
                  disabled={fontPx === FONT_SIZES[0]}
                  title={isKo ? '글자 작게' : 'Decrease font size'}
                  className="px-1.5 py-0.5 hover:bg-white/15 disabled:opacity-40 text-[10px] font-bold text-zinc-100 transition-colors"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => setShowFontPicker((prev) => !prev)}
                  title={isKo ? '폰트 크기 직접 선택' : 'Select font size'}
                  className={`px-2 py-0.5 text-[10px] font-medium transition-colors ${
                    showFontPicker
                      ? 'bg-indigo-500/80 text-white'
                      : 'hover:bg-white/15 text-zinc-100'
                  }`}
                >
                  {isKo ? '가' : 'Aa'} {fontPx}px ▾
                </button>
                <button
                  type="button"
                  onClick={() => stepFontSize(1)}
                  disabled={fontPx === FONT_SIZES[FONT_SIZES.length - 1]}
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
                onClick={handleToggleClickThrough}
                title={isKo ? '클릭 투과 잠금/해제 (Ctrl+Shift+L)' : 'Lock/Unlock click-through (Ctrl+Shift+L)'}
                className={`px-2 py-0.5 rounded-lg text-[10px] font-medium transition-colors ${
                  winState.clickThrough
                    ? 'bg-amber-500/80 hover:bg-amber-500 text-zinc-950'
                    : 'bg-white/10 hover:bg-white/20 text-zinc-100'
                }`}
              >
                {winState.clickThrough ? (isKo ? '🔓 해제' : '🔓 Unlock') : isKo ? '🔒 투과' : '🔒 Lock'}
              </button>
              <button
                type="button"
                onClick={() => void window.electronAPI?.toggleOverlay()}
                title={isKo ? '자막창 닫기 (Ctrl+Shift+O)' : 'Close subtitle overlay (Ctrl+Shift+O)'}
                className="px-2 py-0.5 rounded-lg bg-white/10 hover:bg-red-500/70 text-[10px] text-zinc-100 transition-colors"
              >
                ✕
              </button>
            </div>
          </div>

          {/* 폰트 크기 선택 바 (클립 없이 창 내부 인라인 표시) */}
          {showFontPicker && (
            <div
              className="flex items-center justify-end gap-1 flex-wrap py-0.5 border-b border-white/10 pb-1.5 shrink-0"
              onMouseEnter={() => window.electronAPI?.setOverlayHoverControls(true)}
              onMouseLeave={() => window.electronAPI?.setOverlayHoverControls(false)}
            >
              <span className="text-[10px] text-zinc-300 mr-1">
                {isKo ? '자막 글자 크기:' : 'Font size:'}
              </span>
              {FONT_SIZES.map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => {
                    selectFontPx(size);
                    setShowFontPicker(false);
                  }}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors ${
                    fontPx === size
                      ? 'bg-indigo-500 text-white shadow-xs'
                      : 'bg-white/10 hover:bg-white/20 text-zinc-200'
                  }`}
                >
                  {size}px
                </button>
              ))}
            </div>
          )}

          {/* 창 크기에 맞춰 자동 확장/축소되는 하단 정렬 자막 본문 */}
          <div className="flex-1 min-h-0 w-full overflow-hidden flex flex-col justify-end px-2 py-0.5">
            {!latestItem ? (
              <p className="text-sm text-zinc-400 text-center py-2">
                {payload.active
                  ? isKo
                    ? '말소리가 감지되면 자막이 여기에 깔끔하게 표시됩니다...'
                    : 'Subtitles will appear here automatically as speech is detected...'
                  : isKo
                    ? '통역을 시작하면 실시간 자막이 여기에 표시됩니다. 테두리를 드래그해 크기를 조절해 보세요.'
                    : 'Start translating to view live subtitles here. Drag edges to resize.'}
              </p>
            ) : (
              <p
                style={{ fontSize: `${fontPx}px`, ...SUBTITLE_FONT_STYLE }}
                className={`font-semibold text-center leading-[1.45] tracking-[-0.01em] break-words [text-shadow:0_2px_10px_rgba(0,0,0,0.92),0_1px_3px_rgba(0,0,0,0.95)] ${
                  isFinal ? 'text-white' : 'text-zinc-100'
                }`}
              >
                {displayText || (isKo ? '번역 중...' : 'Translating...')}
              </p>
            )}
          </div>
        </div>
      </OverlayResizableShell>
    </>
  );
}
