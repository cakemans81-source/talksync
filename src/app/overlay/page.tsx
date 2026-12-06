'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import type { OverlaySubtitlePayload, OverlayWindowState } from '@/types/electron';

type FontScale = 'sm' | 'md' | 'lg';
type OpacityPreset = '60' | '80' | '95';

const FONT_CLASS: Record<FontScale, { source: string; translated: string }> = {
  sm: { source: 'text-[11px]', translated: 'text-sm' },
  md: { source: 'text-xs', translated: 'text-base' },
  lg: { source: 'text-sm', translated: 'text-lg' },
};

const BG_CLASS: Record<OpacityPreset, string> = {
  '60': 'bg-zinc-950/60',
  '80': 'bg-zinc-950/80',
  '95': 'bg-zinc-950/95',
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
  });
  const [fontScale, setFontScale] = useState<FontScale>('md');
  const [opacity, setOpacity] = useState<OpacityPreset>('80');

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

  const visibleSubtitles = payload.subtitles.slice(-2);
  const fonts = FONT_CLASS[fontScale];

  const cycleFontScale = () => {
    setFontScale((prev) => (prev === 'sm' ? 'md' : prev === 'md' ? 'lg' : 'sm'));
  };

  const cycleOpacity = () => {
    setOpacity((prev) => (prev === '60' ? '80' : prev === '80' ? '95' : '60'));
  };

  const handleToggleClickThrough = () => {
    const api = window.electronAPI;
    if (!api) return;
    const next = !winState.clickThrough;
    if (!next) api.setOverlayHoverControls(false);
    void api.setOverlayClickThrough(next);
  };

  return (
    <>
      <style>{'html, body { background: transparent !important; overflow: hidden; }'}</style>
      <div className="h-screen w-screen p-2 flex flex-col justify-end select-none">
        <div
          className={`w-full rounded-2xl border border-white/15 ${BG_CLASS[opacity]} backdrop-blur-md text-white shadow-2xl px-4 py-2.5 flex flex-col gap-2`}
        >
          {/* 상단 컨트롤 바 */}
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
              <span className="font-semibold text-white/90 truncate">TalkSync 오버레이</span>
              {payload.targetLabel && (
                <span className="px-1.5 py-0.5 rounded-md bg-white/10 text-[10px] text-zinc-200 shrink-0">
                  {payload.targetLabel}
                </span>
              )}
              {winState.clickThrough && (
                <span className="px-1.5 py-0.5 rounded-md bg-amber-500/20 text-amber-200 text-[10px] shrink-0">
                  클릭 투과 잠금 (Ctrl+Shift+L)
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
                onClick={cycleFontScale}
                title="글자 크기 변경"
                className="px-2 py-0.5 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] text-zinc-100 transition-colors"
              >
                {fontScale.toUpperCase()}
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
                {winState.clickThrough ? '🔓 투과 해제' : '🔒 클릭 투과'}
              </button>
              <button
                type="button"
                onClick={() => void window.electronAPI?.toggleOverlay()}
                title="오버레이 닫기 (Ctrl+Shift+O)"
                className="px-2 py-0.5 rounded-lg bg-white/10 hover:bg-red-500/70 text-[10px] text-zinc-100 transition-colors"
              >
                ✕
              </button>
            </div>
          </div>

          {/* 자막 본문 */}
          <div className="space-y-1.5 min-h-[56px] flex flex-col justify-center">
            {visibleSubtitles.length === 0 ? (
              <p className="text-xs text-zinc-400 text-center py-2">
                {payload.active
                  ? '말소리가 감지되면 실시간 자막이 여기에 표시됩니다...'
                  : '통역을 시작하면 실시간 자막이 여기에 표시됩니다.'}
              </p>
            ) : (
              visibleSubtitles.map((item) => {
                const isFinal = item.isFinal !== false;
                const isTx = item.speaker === 'tx';
                return (
                  <div key={item.id} className="leading-snug">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-semibold shrink-0 ${
                          isTx
                            ? 'bg-indigo-500/40 text-indigo-200'
                            : 'bg-emerald-500/30 text-emerald-200'
                        }`}
                      >
                        {isTx ? '송출' : '수신'}
                      </span>
                      {item.sourceText && (
                        <p className={`${fonts.source} text-zinc-300/90 truncate`}>
                          {item.sourceText}
                        </p>
                      )}
                    </div>
                    <p
                      className={`${fonts.translated} font-semibold ${
                        isFinal ? 'text-white' : 'text-emerald-300'
                      }`}
                    >
                      {item.text || '번역 중...'}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </>
  );
}
