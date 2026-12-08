import Image from 'next/image';
import { useEffect, useId, useRef, useState } from 'react';
import type { CaptureTargetApp } from '@/lib/appAudioCapture';
import { useStudioI18n } from './StudioI18nProvider';
import { CheckIcon, ChevronDownIcon, HeadphonesWaveIcon, RefreshIcon, WindowOverlayIcon } from './StudioIcons';
import styles from './DesktopMeetingAppPicker.module.css';

const knownApps = [
  { processes: ['discord', 'discordcanary', 'discordptb'], icon: 'discord', name: 'Discord', kind: ['음성 채널', 'Voice channel'] },
  { processes: ['zoom', 'zoom workplace'], icon: 'zoom', name: 'Zoom Workplace', kind: ['화상 회의', 'Video meeting'] },
  { processes: ['teams', 'ms-teams', 'msteams', 'microsoft teams'], icon: 'teams', name: 'Microsoft Teams', kind: ['팀 회의', 'Team meeting'] },
  { processes: ['chrome', 'google chrome'], icon: 'chrome', name: 'Google Chrome', kind: ['브라우저 창', 'Browser window'] },
  { processes: ['msedge', 'microsoft edge'], icon: 'edge', name: 'Microsoft Edge', kind: ['브라우저 창', 'Browser window'] },
];

function describeMeetingApp(name: CaptureTargetApp['name'], isKo: boolean) {
  const process = name.trim().replace(/\.exe$/i, '');
  const brand = knownApps.find((entry) => entry.processes.includes(process.toLowerCase()));
  return {
    icon: brand?.icon,
    name: brand?.name ?? (process || (isKo ? '알 수 없는 앱' : 'Unknown app')),
    kind: brand?.kind[isKo ? 0 : 1] ?? (isKo ? '기타 앱' : 'Other app'),
  };
}

function MeetingAppIcon({ icon, compact = false }: { icon?: string; compact?: boolean }) {
  const size = compact ? 16 : 29;
  return (
    <span className={styles.logo} data-brand={icon} data-compact={compact || undefined} aria-hidden="true">
      {icon
        ? <Image src={`/meeting-apps/${icon}.png`} alt="" width={size} height={size} unoptimized draggable={false} />
        : <WindowOverlayIcon size={compact ? 14 : 22} />}
    </span>
  );
}

export function DesktopMeetingAppHint({
  firstAppName,
  isScanning,
}: {
  firstAppName: CaptureTargetApp['name'] | undefined;
  isScanning: boolean;
}) {
  const { isKo } = useStudioI18n();
  const example = firstAppName === undefined ? undefined : describeMeetingApp(firstAppName, isKo);

  return (
    <>
      <p className="text-base font-bold text-zinc-900">
        {isKo ? '어떤 앱의 소리를 통역할까요?' : 'Which app would you like to interpret?'}
      </p>
      {example ? (
        <>
          <div className="inline-flex max-w-full min-w-0 items-center gap-1.5 text-xs text-zinc-700">
            <span className="shrink-0 whitespace-nowrap text-zinc-600">{isKo ? '↑ 예시' : '↑ Example'}</span>
            <MeetingAppIcon icon={example.icon} compact />
            <span className="min-w-0 truncate font-semibold" title={example.name}>{example.name}</span>
          </div>
          <p className="max-w-xs text-sm leading-relaxed text-zinc-600">
            {isKo
              ? <>위에서 <strong className="text-emerald-700">회의 앱 카드</strong>를 하나 고르면 ‘듣기 시작’을 누를 수 있어요.</>
              : <>Choose a <strong className="text-emerald-700">meeting app card</strong> above to enable ‘Start Listening’.</>}
          </p>
        </>
      ) : (
        <p className="max-w-xs text-sm leading-relaxed text-zinc-600">
          {isScanning
            ? isKo ? '실행 중인 회의 앱을 찾고 있어요.' : 'Looking for running meeting apps.'
            : isKo
              ? '통역할 회의 앱을 연 뒤 위에서 ‘새로고침’을 눌러 주세요.'
              : 'Open the meeting app you want to interpret, then click ‘Refresh’ above.'}
        </p>
      )}
    </>
  );
}

type MouseDrag = { pointerId: number; startX: number; scrollLeft: number; moved: boolean };

export function DesktopMeetingAppPicker({ apps, selectedPid, isScanning, isBusy, onSelect, onRefresh }: {
  apps: CaptureTargetApp[];
  selectedPid: number | null;
  isScanning: boolean;
  isBusy: boolean;
  onSelect: (pid: number | null) => void;
  onRefresh: () => void;
}) {
  const { isKo } = useStudioI18n();
  const id = useId();
  const railId = `${id}-apps`;
  const headingId = `${id}-heading`;
  const hintId = `${id}-hint`;
  const railRef = useRef<HTMLDivElement>(null);
  const drag = useRef<MouseDrag | null>(null);
  const suppressClick = useRef(false);
  const [canScrollBack, setCanScrollBack] = useState(false);
  const [canScrollForward, setCanScrollForward] = useState(false);
  const refreshLabel = isKo ? '회의 앱 목록 새로고침' : 'Refresh meeting apps';

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;

    function updateArrows() {
      if (!rail) return;
      setCanScrollBack(rail.scrollLeft > 1);
      setCanScrollForward(rail.scrollWidth - rail.clientWidth - rail.scrollLeft > 1);
    }

    const observer = new ResizeObserver(updateArrows);
    observer.observe(rail);
    updateArrows();
    rail.addEventListener('scroll', updateArrows, { passive: true });
    return () => {
      observer.disconnect();
      rail.removeEventListener('scroll', updateArrows);
    };
  }, [apps.length]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;

    function move(event: PointerEvent) {
      const gesture = drag.current;
      if (!rail || !gesture || gesture.pointerId !== event.pointerId) return;
      const delta = event.clientX - gesture.startX;
      if (!gesture.moved) {
        if (Math.abs(delta) < 6) return;
        gesture.moved = true;
        rail.dataset.dragging = '';
        rail.setPointerCapture(event.pointerId);
      }
      rail.scrollLeft = gesture.scrollLeft - delta;
      event.preventDefault();
    }

    function end(event: PointerEvent) {
      const gesture = drag.current;
      if (!rail || !gesture || gesture.pointerId !== event.pointerId) return;
      suppressClick.current = event.type === 'pointerup' && gesture.moved;
      drag.current = null;
      delete rail.dataset.dragging;
    }

    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    rail.addEventListener('lostpointercapture', end);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      rail.removeEventListener('lostpointercapture', end);
    };
  }, []);

  function scrollCards(direction: -1 | 1) {
    const rail = railRef.current;
    const first = rail?.firstElementChild;
    const second = first?.nextElementSibling;
    if (!rail || !first || !second) return;
    const step = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
    rail.scrollBy({
      left: direction * step,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }

  return (
    <section aria-labelledby={headingId} className={styles.picker}>
      <div className={styles.header}>
        <div className={styles.heading}>
          <span className={styles.headingIcon}><HeadphonesWaveIcon size={21} /></span>
          <div className="min-w-0">
            <h2 id={headingId}>{isKo ? '통역할 회의 앱' : 'Meeting app to interpret'}</h2>
            <p id={hintId} role="status">
              {apps.length > 0
                ? isKo ? '소리를 들을 앱을 하나 선택하세요.' : 'Select one app to listen to.'
                : isScanning
                  ? isKo ? '회의 앱 검색 중' : 'Scanning for meeting apps'
                  : isKo ? '실행 중인 회의 앱 없음' : 'No running meeting apps'}
            </p>
          </div>
        </div>
        <div className={styles.controls}>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isScanning || isBusy}
            aria-label={refreshLabel}
            title={refreshLabel}
            className={styles.refresh}
          >
            <RefreshIcon size={15} className={isScanning ? 'motion-safe:animate-spin' : ''} />
            <span>{isKo ? '새로고침' : 'Refresh'}</span>
          </button>
          <button
            type="button"
            aria-controls={railId}
            aria-disabled={!canScrollBack}
            aria-label={isKo ? '이전 카드' : 'Previous card'}
            onClick={() => { if (canScrollBack) scrollCards(-1); }}
          >
            <ChevronDownIcon size={17} className="rotate-90" />
          </button>
          <button
            type="button"
            aria-controls={railId}
            aria-disabled={!canScrollForward}
            aria-label={isKo ? '다음 카드' : 'Next card'}
            onClick={() => { if (canScrollForward) scrollCards(1); }}
          >
            <ChevronDownIcon size={17} className="-rotate-90" />
          </button>
        </div>
      </div>
      <div
        ref={railRef}
        id={railId}
        role="radiogroup"
        aria-labelledby={headingId}
        aria-describedby={hintId}
        aria-busy={isScanning}
        className={styles.rail}
        hidden={apps.length === 0}
        onPointerDown={(event) => {
          suppressClick.current = false;
          if (event.pointerType !== 'mouse' || event.button !== 0) return;
          if (event.currentTarget.scrollWidth <= event.currentTarget.clientWidth) return;
          drag.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            scrollLeft: event.currentTarget.scrollLeft,
            moved: false,
          };
        }}
        onClickCapture={(event) => {
          if (suppressClick.current && event.detail > 0) {
            event.preventDefault();
            event.stopPropagation();
            suppressClick.current = false;
          }
        }}
      >
        {apps.map((app) => {
          const { icon, name, kind } = describeMeetingApp(app.name, isKo);
          const windowTitle = app.title.trim() || (isKo ? '제목 없는 창' : 'Untitled window');
          return (
            <label key={app.pid} className={styles.card} title={windowTitle}>
              <input
                type="radio"
                name={railId}
                value={app.pid}
                checked={selectedPid === app.pid}
                disabled={isBusy}
                onChange={() => onSelect(app.pid)}
              />
              <span className={styles.check} aria-hidden="true"><CheckIcon size={11} /></span>
              <span className={styles.appHead}>
                <MeetingAppIcon icon={icon} />
                <span className={styles.appIdentity}>
                  <strong>{name}</strong>
                  <small>
                    {kind}
                    {app.hasActiveAudio && (
                      <span className={styles.activeAudio} title={isKo ? '오디오 재생 중' : 'Audio playing'}>
                        <span aria-hidden="true">●</span>
                        <span className="sr-only">{isKo ? '오디오 재생 중' : 'Audio playing'}</span>
                      </span>
                    )}
                  </small>
                </span>
              </span>
              <span className={styles.caption}><span className={styles.windowTitle}>{windowTitle}</span></span>
            </label>
          );
        })}
      </div>
    </section>
  );
}
