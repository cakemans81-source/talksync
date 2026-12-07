import type { MouseEvent } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import brandIcon from '@/app/icon.png';
import type { BrowserTabAudioCaptureState } from '@/hooks/useBrowserTabAudioCapture';
import type { CaptureTargetApp } from '@/lib/appAudioCapture';
import { type DomainPresetId } from '@/lib/domainPresets';
import { useStudioI18n } from './StudioI18nProvider';
import {
  ArrowLeftIcon,
  ClockIcon,
  GlobeIcon,
  HeadphonesWaveIcon,
  KeyIcon,
  MicIcon,
  RefreshIcon,
  SettingsGearIcon,
  TranscriptDocIcon,
  UnlockIcon,
  UserIcon,
  WindowOverlayIcon,
} from './StudioIcons';
import {
  evaluateBalanceAlert,
  formatCountdownMmSs,
  formatRemainingTime,
} from '@/lib/billing';

// ── 심플 헤더 (상태 · 탭공유/회의앱 연결 · 잔여시간/충전 · 자막창 · 설정) ──
export function StudioHeader({
  liveActive,
  anySessionActive,
  domainPreset = 'general',
  glossaryCount = 0,
  apiKey,
  isAuthenticated = true,
  authMode = 'byok',
  isManagedReady = false,
  balanceSeconds = 0,
  managedSessionActive = false,
  isElectron = false,
  appVersion,
  overlayOpen = false,
  overlayClickThrough = false,
  overlayTranscriptOpen = false,
  tabCaptureState,
  sharedTabLabel,
  hasSharedTabAudio = false,
  onStartTabShare,
  onStopTabShare,
  desktopApps = [],
  selectedDesktopPid = null,
  isScanningApps = false,
  isRxBusy = false,
  onSelectDesktopPid,
  onRefreshDesktopApps,
  hasVirtualMic = false,
  onOpenMeetingMicModal,
  onToggleOverlay,
  onToggleTranscriptOverlay,
  onUnlockOverlay,
  onOpenBilling,
  onOpenLogin,
  onOpenApiKey,
  onOpenSettings,
}: {
  liveActive: boolean;
  anySessionActive?: boolean;
  micLang?: string;
  sysLang?: string;
  domainPreset?: DomainPresetId;
  glossaryCount?: number;
  apiKey: string;
  isAuthenticated?: boolean;
  authMode?: 'managed' | 'byok';
  isManagedReady?: boolean;
  balanceSeconds?: number;
  managedSessionActive?: boolean;
  isAdmin?: boolean;
  isElectron?: boolean;
  appVersion?: string;
  overlayOpen?: boolean;
  overlayClickThrough?: boolean;
  overlayTranscriptOpen?: boolean;
  tabCaptureState?: BrowserTabAudioCaptureState;
  sharedTabLabel?: string;
  hasSharedTabAudio?: boolean;
  onStartTabShare?: () => void;
  onStopTabShare?: () => void;
  desktopApps?: CaptureTargetApp[];
  selectedDesktopPid?: number | null;
  isScanningApps?: boolean;
  isRxBusy?: boolean;
  onSelectDesktopPid?: (pid: number | null) => void;
  onRefreshDesktopApps?: () => void;
  hasVirtualMic?: boolean;
  virtualMicLabel?: string;
  onOpenMeetingMicModal?: () => void;
  onMicLangChange?: (code: string) => void;
  onSysLangChange?: (code: string) => void;
  onDomainPresetChange?: (preset: DomainPresetId) => void;
  onOpenGlossary?: () => void;
  onToggleOverlay?: () => void;
  onToggleTranscriptOverlay?: () => void;
  onUnlockOverlay?: () => void;
  onOpenBilling?: () => void;
  onToggleAuthMode?: () => void;
  onOpenLogin?: () => void;
  onOpenApiKey: () => void;
  onOpenSettings?: () => void;
  onLogout?: () => void;
}) {
  const { uiLang, isKo, toggleUiLang } = useStudioI18n();
  const active = anySessionActive ?? liveActive;
  const alertLevel = evaluateBalanceAlert(balanceSeconds);
  const formattedBalance = managedSessionActive
    ? formatCountdownMmSs(balanceSeconds)
    : formatRemainingTime(balanceSeconds, uiLang);

  const balanceBadgeVariant =
    alertLevel === 'exhausted'
      ? 'bg-red-50 text-red-700 border-red-200/90 hover:bg-red-100/90 shadow-xs'
      : alertLevel === 'critical_1m' || alertLevel === 'low_3m'
        ? 'ts-btn-tinted-amber'
        : 'ts-btn-tinted-emerald';

  const balanceDotStyle =
    alertLevel === 'exhausted'
      ? 'bg-red-500 animate-pulse'
      : alertLevel === 'critical_1m' || alertLevel === 'low_3m'
        ? 'bg-amber-500 animate-pulse'
        : 'bg-emerald-500';

  const hasCustomSetting = glossaryCount > 0 || domainPreset !== 'general';

  function handleNavigateHome(e: MouseEvent<HTMLAnchorElement>) {
    if (
      active &&
      !window.confirm(
        isKo
          ? '진행 중인 통역이 중지됩니다. 메인 페이지로 이동할까요?'
          : 'Your active translation session will stop. Return to the home page?'
      )
    ) {
      e.preventDefault();
    }
  }

  return (
    <header className="select-none flex items-center justify-between px-5 py-2.5 bg-white/95 backdrop-blur-md border-b border-zinc-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] gap-3 flex-wrap">
      {/* 좌측: 브랜드 심볼 + 로고 + 메인 이동 + 상태 */}
      <div className="flex items-center gap-2.5">
        {isElectron ? (
          <div className="flex items-center gap-2">
            <Image
              src={brandIcon}
              alt=""
              width={28}
              height={28}
              className="w-7 h-7 rounded-lg shrink-0 pointer-events-none"
            />
            <span className="text-[17px] font-bold text-zinc-900 tracking-tight">TalkSync</span>
          </div>
        ) : (
          <>
            <Link
              href="/"
              onClick={handleNavigateHome}
              title={isKo ? '메인 페이지로 이동' : 'Go to home page'}
              className="flex items-center gap-2 text-[17px] font-bold text-zinc-900 hover:text-indigo-600 tracking-tight transition-colors"
            >
              <Image
                src={brandIcon}
                alt=""
                width={28}
                height={28}
                className="w-7 h-7 rounded-lg shrink-0 pointer-events-none"
              />
              <span>TalkSync</span>
            </Link>
            <Link
              href="/"
              onClick={handleNavigateHome}
              title={isKo ? '메인 페이지로 돌아가기' : 'Back to home'}
              className="ts-btn ts-btn-surface px-2.5 py-1 rounded-lg text-xs font-medium"
            >
              <ArrowLeftIcon size={13} />
              <span>{isKo ? '메인' : 'Home'}</span>
            </Link>
          </>
        )}
        {appVersion && (
          <span
            title={isElectron ? `TalkSync Desktop v${appVersion}` : `TalkSync Web v${appVersion}`}
            className="px-1.5 py-0.5 rounded-md bg-zinc-100/90 text-zinc-500 border border-zinc-200/80 text-[10px] font-semibold font-mono tabular-nums tracking-tight"
          >
            v{appVersion}
          </span>
        )}
        <div
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold ${
            active
              ? 'bg-indigo-50 text-indigo-700 border-indigo-200/90 shadow-[0_0_0_2px_rgba(99,102,241,0.08)]'
              : 'bg-zinc-100/80 text-zinc-500 border-zinc-200/80'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              active ? 'bg-indigo-500 animate-pulse' : 'bg-zinc-400'
            }`}
          />
          {active ? (isKo ? '통역 중' : 'Live') : isKo ? '대기' : 'Standby'}
        </div>
      </div>

      {/* 중앙: 탭 공유 / 회의 앱 선택 · 마이크 설정 (통역 중에도 상시 고정) */}
      <div className="flex items-center gap-2 flex-wrap">
        {isElectron ? (
          <div className="flex items-center gap-1.5 bg-zinc-50 border border-zinc-200/90 rounded-xl px-2.5 py-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]">
            <HeadphonesWaveIcon size={14} className="text-emerald-600 shrink-0" />
            <span className="text-[11px] font-semibold text-zinc-600 whitespace-nowrap hidden sm:inline">
              {isKo ? '회의 앱' : 'App'}
            </span>
            {onSelectDesktopPid && (
              <select
                value={selectedDesktopPid ?? ''}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  onSelectDesktopPid(Number.isInteger(v) && v > 0 ? v : null);
                }}
                disabled={isRxBusy}
                title={isKo ? '통역할 회의 앱 선택' : 'Select meeting app to listen to'}
                className="ts-select h-7 px-2 text-xs rounded-lg text-zinc-800 font-medium max-w-[230px] min-w-[140px]"
              >
                {desktopApps.length === 0 ? (
                  <option value="">
                    {isKo ? '실행 중인 회의 앱 없음 (Teams / Discord / WeChat)' : 'No running audio apps'}
                  </option>
                ) : (
                  desktopApps.map((app) => (
                    <option key={app.pid} value={app.pid}>
                      {app.hasActiveAudio ? '● ' : ''}
                      {app.title} ({app.name})
                    </option>
                  ))
                )}
              </select>
            )}
            {onRefreshDesktopApps && (
              <button
                type="button"
                onClick={onRefreshDesktopApps}
                disabled={isScanningApps || isRxBusy}
                title={isKo ? '실행 중인 앱 목록 새로고침' : 'Refresh running apps'}
                aria-label={isKo ? '실행 중인 앱 목록 새로고침' : 'Refresh running apps'}
                className="ts-btn ts-btn-surface h-7 w-7 rounded-lg text-zinc-600 shrink-0"
              >
                <RefreshIcon size={13} className={isScanningApps ? 'animate-spin text-emerald-600' : ''} />
              </button>
            )}
            {onOpenMeetingMicModal && (
              <button
                type="button"
                onClick={onOpenMeetingMicModal}
                title={isKo ? 'Teams · Discord 마이크 자동 설정' : 'Teams & Discord Mic Setup'}
                className="ts-btn ts-btn-tinted-violet h-7 px-2.5 rounded-lg text-[11px] font-semibold shrink-0"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    hasVirtualMic ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                <MicIcon size={12} />
                <span>{isKo ? '마이크 설정' : 'Mic Setup'}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 flex-wrap">
            {!hasSharedTabAudio ? (
              <div className="flex items-center gap-2">
                {onStartTabShare && (
                  <button
                    type="button"
                    onClick={onStartTabShare}
                    disabled={tabCaptureState === 'selecting'}
                    className="ts-btn ts-btn-blue text-xs font-semibold px-3.5 py-1.5 rounded-xl"
                  >
                    <GlobeIcon size={13} />
                    <span>
                      {tabCaptureState === 'selecting'
                        ? isKo
                          ? '탭 선택 중...'
                          : 'Selecting...'
                        : isKo
                          ? '탭 공유 (회의·영상 연결)'
                          : 'Share Tab (Audio)'}
                    </span>
                  </button>
                )}
                <span className="text-[11px] text-zinc-500 hidden xl:inline">
                  {isKo ? 'YouTube · Teams · Meet 탭 소리 연결' : 'Capture YouTube / Meet / Teams audio'}
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 bg-emerald-50/85 border border-emerald-200/90 rounded-xl px-2.5 py-1">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                <span className="text-xs font-semibold text-emerald-800 max-w-[180px] truncate">
                  {sharedTabLabel || (isKo ? '탭 오디오 연결됨' : 'Tab audio connected')}
                </span>
                {onStartTabShare && (
                  <button
                    type="button"
                    onClick={onStartTabShare}
                    disabled={isRxBusy || tabCaptureState === 'selecting'}
                    className="ts-btn ts-btn-surface text-[11px] font-semibold px-2 py-0.5 rounded-lg"
                  >
                    {isKo ? '탭 변경' : 'Change'}
                  </button>
                )}
                {onStopTabShare && (
                  <button
                    type="button"
                    onClick={onStopTabShare}
                    disabled={isRxBusy}
                    className="ts-btn ts-btn-surface text-[11px] font-medium px-2 py-0.5 rounded-lg text-zinc-500"
                  >
                    {isKo ? '해제' : 'Stop'}
                  </button>
                )}
              </div>
            )}

            {onOpenMeetingMicModal && (
              <button
                type="button"
                onClick={onOpenMeetingMicModal}
                className="ts-btn ts-btn-tinted-violet text-xs font-semibold px-3 py-1.5 rounded-xl"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    hasVirtualMic ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                <MicIcon size={12} />
                <span>{isKo ? 'Teams·Discord 마이크' : 'Teams·Discord Mic'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* 우측: 잔여시간/키 + 자막창 + UI언어 + 설정 */}
      <div className="flex items-center gap-2">
        {!isAuthenticated && !apiKey && onOpenLogin ? (
          <button
            type="button"
            onClick={onOpenLogin}
            className="ts-btn ts-btn-primary text-xs px-3.5 py-1.5 rounded-xl font-semibold"
          >
            <UserIcon size={14} />
            <span>{isKo ? '로그인 · 무료 시작' : 'Sign In · Free Trial'}</span>
          </button>
        ) : isManagedReady && authMode === 'managed' ? (
          <button
            type="button"
            onClick={onOpenBilling}
            title={isKo ? '클릭하여 시간 충전' : 'Click to top up hours'}
            className={`ts-btn text-xs px-3 py-1.5 rounded-xl border font-semibold ${balanceBadgeVariant}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${balanceDotStyle}`} />
            <ClockIcon size={13} />
            <span className="tabular-nums">{formattedBalance}</span>
            <span className="opacity-65">{isKo ? '· 충전' : '· Top Up'}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenApiKey}
            className={`ts-btn text-xs px-3 py-1.5 rounded-xl font-semibold ${
              apiKey ? 'ts-btn-tinted-emerald' : 'ts-btn-tinted-amber'
            }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${apiKey ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse'}`} />
            <KeyIcon size={13} />
            <span>{apiKey ? `···${apiKey.slice(-4)}` : isKo ? 'API 키 설정' : 'Set API Key'}</span>
          </button>
        )}

        {isElectron && onToggleOverlay && (
          <>
            <button
              type="button"
              onClick={onToggleOverlay}
              title={isKo ? '단축키: Ctrl+Shift+O' : 'Shortcut: Ctrl+Shift+O'}
              className={`ts-btn text-xs px-3 py-1.5 rounded-xl font-semibold ${
                overlayOpen ? 'ts-btn-primary' : 'ts-btn-surface'
              }`}
            >
              <WindowOverlayIcon size={14} />
              <span>{overlayOpen ? (isKo ? '자막창 ON' : 'Subtitles ON') : isKo ? '자막창' : 'Subtitles'}</span>
            </button>
            {overlayOpen && onToggleTranscriptOverlay && (
              <button
                type="button"
                onClick={onToggleTranscriptOverlay}
                title={
                  isKo
                    ? '우측 원문·번역 기록 창 열기/숨기기'
                    : 'Show or hide live source & translation transcript window'
                }
                className={`ts-btn text-xs px-2.5 py-1.5 rounded-xl font-semibold ${
                  overlayTranscriptOpen ? 'ts-btn-tinted-indigo' : 'ts-btn-surface'
                }`}
              >
                <TranscriptDocIcon size={14} />
                <span>
                  {overlayTranscriptOpen
                    ? isKo
                      ? '원문창 ON'
                      : 'Transcript ON'
                    : isKo
                      ? '원문창'
                      : 'Transcript'}
                </span>
              </button>
            )}
            {overlayOpen && overlayClickThrough && onUnlockOverlay && (
              <button
                type="button"
                onClick={onUnlockOverlay}
                title={isKo ? '투과 잠금 해제 (Ctrl+Shift+L)' : 'Unlock Click-Through (Ctrl+Shift+L)'}
                aria-label={isKo ? '투과 잠금 해제' : 'Unlock click-through'}
                className="ts-btn ts-btn-tinted-amber text-xs px-2.5 py-1.5 rounded-xl font-semibold"
              >
                <UnlockIcon size={14} />
              </button>
            )}
          </>
        )}

        <button
          type="button"
          onClick={toggleUiLang}
          title={isKo ? 'Switch UI language to English' : '인터페이스 언어를 한국어로 변경'}
          aria-label={isKo ? 'Switch interface language to English' : 'Switch interface language to Korean'}
          className="ts-btn ts-btn-surface text-xs font-semibold px-2.5 py-1.5 rounded-xl"
        >
          <GlobeIcon size={13} />
          <span>{isKo ? 'EN' : 'KO'}</span>
        </button>

        {onOpenSettings && (
          <button
            type="button"
            onClick={onOpenSettings}
            title={
              isKo
                ? '프리셋 · 단어장 · 오디오 장치 · 세팅 가이드'
                : 'Presets · Glossary · Audio Devices · Setup Guide'
            }
            className="ts-btn ts-btn-surface relative text-xs font-semibold px-3 py-1.5 rounded-xl"
          >
            <SettingsGearIcon size={14} />
            <span>{isKo ? '설정' : 'Settings'}</span>
            {hasCustomSetting && <span className="w-1.5 h-1.5 rounded-full bg-indigo-600" />}
          </button>
        )}
      </div>
    </header>
  );
}
