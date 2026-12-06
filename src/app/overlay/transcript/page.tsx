'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { OverlaySubtitlePayload, OverlayWindowState } from '@/types/electron';

type FontScale = 'sm' | 'md' | 'lg';
type OpacityPreset = '65' | '85' | '95';

const FONT_CLASS: Record<FontScale, { label: string; source: string; translated: string }> = {
  sm: { label: 'S', source: 'text-[11px]', translated: 'text-[13px]' },
  md: { label: 'M', source: 'text-xs', translated: 'text-sm' },
  lg: { label: 'L', source: 'text-[13px]', translated: 'text-[15px]' },
};

const BG_CLASS: Record<OpacityPreset, string> = {
  '65': 'bg-zinc-950/65',
  '85': 'bg-zinc-950/85',
  '95': 'bg-zinc-950/95',
};

function dragRegionStyle(draggable: boolean): CSSProperties {
  return { WebkitAppRegion: draggable ? 'drag' : 'no-drag' } as CSSProperties;
}

export default function TranscriptOverlayPage() {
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
  const [fontScale, setFontScale] = useState<FontScale>('md');
  const [opacity, setOpacity] = useState<OpacityPreset>('85');
  const endRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [payload.subtitles]);

  const fonts = FONT_CLASS[fontScale];

  const cycleFontScale = () => {
    setFontScale((prev) => (prev === 'sm' ? 'md' : prev === 'md' ? 'lg' : 'sm'));
  };

  const cycleOpacity = () => {
    setOpacity((prev) => (prev === '65' ? '85' : prev === '85' ? '95' : '65'));
  };

  return (
    <>
      <style>{'html, body { background: transparent !important; overflow: hidden; }'}</style>
      <div className="h-screen w-screen p-2 flex flex-col select-text">
        <div
          className={`flex-1 min-h-0 w-full rounded-2xl border border-white/15 ${BG_CLASS[opacity]} backdrop-blur-md text-white shadow-2xl px-4 py-3 flex flex-col gap-2.5`}
        >
          {/* 상단 바 */}
          <div
            className="flex items-center justify-between gap-2 text-[11px] text-zinc-300 shrink-0 pb-1.5 border-b border-white/10"
            style={dragRegionStyle(!winState.clickThrough)}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  payload.active ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-500'
                }`}
              />
              <span className="font-semibold text-white/95 truncate">📄 원문 · 번역 기록</span>
              {payload.subtitles.length > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] text-zinc-200 shrink-0">
                  {payload.subtitles.length}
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
                {fonts.label}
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
                onClick={() => void window.electronAPI?.toggleTranscriptOverlay?.()}
                title="원문창 숨기기"
                className="px-2 py-0.5 rounded-lg bg-white/10 hover:bg-white/25 text-[10px] text-zinc-100 transition-colors"
              >
                숨기기 ✕
              </button>
            </div>
          </div>

          {/* 스크롤 대본 영역 */}
          <div
            className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-1"
            style={dragRegionStyle(false)}
            onMouseEnter={() => window.electronAPI?.setOverlayHoverControls(true)}
            onMouseLeave={() => window.electronAPI?.setOverlayHoverControls(false)}
          >
            {payload.subtitles.length === 0 ? (
              <div className="h-full flex items-center justify-center text-center px-4">
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {payload.active
                    ? '대화가 감지되면 원문과 번역 내역이 실시간으로 누적 표시됩니다.'
                    : '통역을 시작하면 원문과 번역 기록을 이곳에서 한눈에 볼 수 있습니다.'}
                </p>
              </div>
            ) : (
              payload.subtitles.map((item) => {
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
                        {isTx ? '내 말 (송출)' : '상대방 (수신)'}
                      </span>
                    </div>
                    {item.sourceText && (
                      <p className={`${fonts.source} text-zinc-300 leading-relaxed break-words`}>
                        {item.sourceText}
                      </p>
                    )}
                    <p className={`${fonts.translated} font-medium text-white leading-relaxed break-words`}>
                      {item.text || '번역 중...'}
                    </p>
                  </div>
                );
              })
            )}
            <div ref={endRef} />
          </div>
        </div>
      </div>
    </>
  );
}
