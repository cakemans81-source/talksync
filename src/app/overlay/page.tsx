'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { extractRollingSubtitleTail } from '@/lib/overlaySubtitleFormat';
import type { OverlaySubtitlePayload, OverlayWindowState } from '@/types/electron';

type FontScale = 'sm' | 'md' | 'lg' | 'xl';
type OpacityPreset = '55' | '75' | '90';

const FONT_CLASS: Record<FontScale, { label: string; sizeClass: string; maxChars: number }> = {
  sm: { label: 'S', sizeClass: 'text-[18px]', maxChars: 175 },
  md: { label: 'M', sizeClass: 'text-[22px]', maxChars: 160 },
  lg: { label: 'L', sizeClass: 'text-[27px]', maxChars: 140 },
  xl: { label: 'XL', sizeClass: 'text-[32px]', maxChars: 115 },
};

const BG_CLASS: Record<OpacityPreset, string> = {
  '55': 'bg-zinc-950/55',
  '75': 'bg-zinc-950/75',
  '90': 'bg-zinc-950/90',
};

const SUBTITLE_FONT_STYLE: CSSProperties = {
  fontFamily:
    "'Pretendard Variable', 'Pretendard', 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', 'Noto Sans Thai', 'Segoe UI', sans-serif",
};

function dragRegionStyle(draggable: boolean): CSSProperties {
  return { WebkitAppRegion: draggable ? 'drag' : 'no-drag' } as CSSProperties;
}

export default function OverlayPage() {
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
  const [fontScale, setFontScale] = useState<FontScale>('md');
  const [opacity, setOpacity] = useState<OpacityPreset>('75');

  useEffect(() => {
    document.documentElement.classList.add('overlay-transparent');

    const api = window.electronAPI;
    if (!api) {
      return () => {
        document.documentElement.classList.remove('overlay-transparent');
      };
    }

    void api.getOverlayState().then((s) => setWinState(s)).catch(() => {});

    const unsubSubtitles = api.onOverlaySubtitles((next) => setPayload(next));
    const unsubState = api.onOverlayStateChange((next) => setWinState(next));

    return () => {
      unsubSubtitles();
      unsubState();
      api.setOverlayHoverControls(false);
      document.documentElement.classList.remove('overlay-transparent');
    };
  }, []);

  const latestItem = payload.subtitles[payload.subtitles.length - 1] ?? null;
  const fontMeta = FONT_CLASS[fontScale];
  const displayText = latestItem
    ? extractRollingSubtitleTail(latestItem.text || latestItem.sourceText || '', fontMeta.maxChars)
    : '';
  const isFinal = latestItem ? latestItem.isFinal !== false : true;
  const isTx = latestItem?.speaker === 'tx';

  const cycleFontScale = () => {
    setFontScale((prev) =>
      prev === 'sm' ? 'md' : prev === 'md' ? 'lg' : prev === 'lg' ? 'xl' : 'sm'
    );
  };

  const cycleOpacity = () => {
    setOpacity((prev) => (prev === '55' ? '75' : prev === '75' ? '90' : '55'));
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
      <div className="h-screen w-screen p-2 flex flex-col justify-end select-none">
        <div
          className={`w-full rounded-2xl border border-white/15 ${BG_CLASS[opacity]} backdrop-blur-md text-white shadow-2xl px-5 pt-2 pb-3 flex flex-col gap-1.5`}
        >
          {/* 상단 슬림 컨트롤 바 */}
          <div
            className="flex items-center justify-between gap-2 text-[11px] text-zinc-300"
            style={dragRegionStyle(!winState.clickThrough)}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  payload.active ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-500'
                }`}
              />
              <span className="font-medium text-white/85 truncate">TalkSync 자막</span>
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
                  {isTx ? '송출' : '수신'}
                </span>
              )}
              {winState.clickThrough && (
                <span className="px-1.5 py-0.5 rounded-md bg-amber-500/20 text-amber-200 text-[10px] shrink-0">
                  투과 잠금 (Ctrl+Shift+L)
                </span>
              )}
            </div>

            <div
              className="flex items-center gap-1 shrink-0"
              style={dragRegionStyle(false)}
              onMouseEnter={() => window.electronAPI?.setOverlayHoverControls(true)}
              onMouseLeave={() => window.electronAPI?.setOverlayHoverControls(false)}
            >
              <button
                type="button"
                onClick={handleToggleTranscript}
                title="우측 원문·번역 기록 창 열기/숨기기"
                className={`px-2 py-0.5 rounded-lg text-[10px] font-medium transition-colors ${
                  winState.transcriptOpen
                    ? 'bg-indigo-500/80 hover:bg-indigo-500 text-white'
                    : 'bg-white/10 hover:bg-white/20 text-zinc-100'
                }`}
              >
                📄 {winState.transcriptOpen ? '원문창 숨기기' : '원문창 보기'}
              </button>
              <button
                type="button"
                onClick={cycleFontScale}
                title="자막 글자 크기 변경 (S / M / L / XL)"
                className="px-2 py-0.5 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] text-zinc-100 transition-colors"
              >
                {fontMeta.label}
              </button>
              <button
                type="button"
                onClick={cycleOpacity}
                title="배경 투명도 변경"
                className="px-2 py-0.5 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] text-zinc-100 transition-colors"
              >
                {opacity}%
              </button>
              <button
                type="button"
                onClick={handleToggleClickThrough}
                title="클릭 투과 잠금/해제 (Ctrl+Shift+L)"
                className={`px-2 py-0.5 rounded-lg text-[10px] font-medium transition-colors ${
                  winState.clickThrough
                    ? 'bg-amber-500/80 hover:bg-amber-500 text-zinc-950'
                    : 'bg-white/10 hover:bg-white/20 text-zinc-100'
                }`}
              >
                {winState.clickThrough ? '🔓 해제' : '🔒 투과'}
              </button>
              <button
                type="button"
                onClick={() => void window.electronAPI?.toggleOverlay()}
                title="자막창 닫기 (Ctrl+Shift+O)"
                className="px-2 py-0.5 rounded-lg bg-white/10 hover:bg-red-500/70 text-[10px] text-zinc-100 transition-colors"
              >
                ✕
              </button>
            </div>
          </div>

          {/* 방송형 2~3줄 자막 본문 (최신 2~3줄만 깔끔하게 하단 정렬) */}
          <div className="w-full min-h-[68px] flex flex-col justify-end px-2 py-0.5">
            {!latestItem ? (
              <p className="text-sm text-zinc-400 text-center py-2">
                {payload.active
                  ? '말소리가 감지되면 2~3줄 자막이 여기에 깔끔하게 표시됩니다...'
                  : '통역을 시작하면 실시간 자막이 여기에 표시됩니다.'}
              </p>
            ) : (
              <div
                className="w-full overflow-hidden flex flex-col justify-end"
                style={{ maxHeight: '4.44em', ...SUBTITLE_FONT_STYLE }}
              >
                <p
                  className={`${fontMeta.sizeClass} font-semibold text-center leading-[1.48] tracking-[-0.01em] break-words [text-shadow:0_2px_10px_rgba(0,0,0,0.92),0_1px_3px_rgba(0,0,0,0.95)] ${
                    isFinal ? 'text-white' : 'text-zinc-100'
                  }`}
                >
                  {displayText || '번역 중...'}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
