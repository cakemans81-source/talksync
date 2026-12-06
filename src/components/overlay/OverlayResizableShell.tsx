'use client';

import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import type { OverlayDragMode } from '@/types/electron';

export function useOverlayPointerDrag(mode: OverlayDragMode, disabled = false) {
  const draggingRef = useRef(false);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (draggingRef.current) {
        draggingRef.current = false;
        window.electronAPI?.endOverlayBoundsDrag?.();
      }
    };
  }, []);

  const finishDrag = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    window.electronAPI?.endOverlayBoundsDrag?.();
  };

  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (disabled || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      draggingRef.current = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // 포인터 캡처 미지원 시 무시
      }
      window.electronAPI?.startOverlayBoundsDrag?.(mode);
    },
    onPointerMove: () => {
      if (!draggingRef.current || rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        if (draggingRef.current) {
          window.electronAPI?.updateOverlayBoundsDrag?.();
        }
      });
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      finishDrag();
    },
    onPointerCancel: finishDrag,
    onLostPointerCapture: finishDrag,
  };
}

export function OverlayMoveHandle({
  disabled = false,
  compact = false,
}: {
  disabled?: boolean;
  compact?: boolean;
}) {
  const dragHandlers = useOverlayPointerDrag('move', disabled);

  return (
    <button
      type="button"
      {...dragHandlers}
      title="마우스로 누른 채 드래그하여 화면 어디든 창 이동"
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/15 hover:bg-white/25 active:bg-indigo-500/70 text-[10px] font-medium text-white cursor-move active:cursor-grabbing shrink-0 transition-colors"
    >
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M5 9l-3 3 3 3" />
        <path d="M9 5l3-3 3 3" />
        <path d="M15 19l-3 3-3-3" />
        <path d="M19 9l3 3-3 3" />
        <line x1="2" y1="12" x2="22" y2="12" />
        <line x1="12" y1="2" x2="12" y2="22" />
      </svg>
      {!compact && <span>이동</span>}
    </button>
  );
}

function ResizeEdgeHandle({
  mode,
  className,
  title,
  children,
}: {
  mode: OverlayDragMode;
  className: string;
  title: string;
  children?: ReactNode;
}) {
  const handlers = useOverlayPointerDrag(mode, false);
  return (
    <div
      {...handlers}
      title={title}
      className={`absolute z-30 ${className}`}
    >
      {children}
    </div>
  );
}

export function OverlayResizableShell({
  clickThrough,
  className = '',
  children,
}: {
  clickThrough: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`relative h-screen w-screen p-1.5 select-none ${className}`}>
      {children}

      {!clickThrough && (
        <>
          {/* 4변 상하·좌우 크기 조절 핸들 */}
          <ResizeEdgeHandle
            mode="n"
            title="상단 테두리 드래그: 세로 크기 조절"
            className="top-0 left-3.5 right-3.5 h-2 cursor-ns-resize"
          />
          <ResizeEdgeHandle
            mode="s"
            title="하단 테두리 드래그: 세로 크기 조절"
            className="bottom-0 left-3.5 right-3.5 h-2 cursor-ns-resize"
          />
          <ResizeEdgeHandle
            mode="w"
            title="좌측 테두리 드래그: 가로 크기 조절"
            className="top-3.5 bottom-3.5 left-0 w-2 cursor-ew-resize"
          />
          <ResizeEdgeHandle
            mode="e"
            title="우측 테두리 드래그: 가로 크기 조절"
            className="top-3.5 bottom-3.5 right-0 w-2 cursor-ew-resize"
          />

          {/* 4모서리 대각선 크기 조절 핸들 */}
          <ResizeEdgeHandle
            mode="nw"
            title="좌상단 모서리 드래그: 크기 조절"
            className="top-0 left-0 w-3.5 h-3.5 cursor-nwse-resize"
          />
          <ResizeEdgeHandle
            mode="ne"
            title="우상단 모서리 드래그: 크기 조절"
            className="top-0 right-0 w-3.5 h-3.5 cursor-nesw-resize"
          />
          <ResizeEdgeHandle
            mode="sw"
            title="좌하단 모서리 드래그: 크기 조절"
            className="bottom-0 left-0 w-3.5 h-3.5 cursor-nesw-resize"
          />
          <ResizeEdgeHandle
            mode="se"
            title="우하단 모서리 드래그: 가로·세로 크기 조절"
            className="bottom-0 right-0 w-4 h-4 cursor-nwse-resize flex items-end justify-end pr-1.5 pb-1.5"
          >
            <svg
              width="9"
              height="9"
              viewBox="0 0 10 10"
              className="text-white/45 pointer-events-none"
              aria-hidden="true"
            >
              <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </ResizeEdgeHandle>
        </>
      )}
    </div>
  );
}
