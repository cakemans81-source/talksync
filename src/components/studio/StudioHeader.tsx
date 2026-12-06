import type { MouseEvent } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import brandIcon from '@/app/icon.png';
import { type DomainPresetId } from '@/lib/domainPresets';
import LanguageSelectPopover from './LanguageSelectPopover';
import {
  ArrowLeftIcon,
  ClockIcon,
  HeadphonesIcon,
  KeyIcon,
  MicIcon,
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

// ── 심플 헤더 (상태 · 언어 쌍 · 잔여시간/충전 · 자막창 · 설정) ──────────
export function StudioHeader({
  liveActive,
  anySessionActive,
  micLang,
  sysLang,
  domainPreset = 'general',
  glossaryCount = 0,
  apiKey,
  isAuthenticated = true,
  authMode = 'byok',
  isManagedReady = false,
  balanceSeconds = 0,
  managedSessionActive = false,
  isElectron = false,
  overlayOpen = false,
  overlayClickThrough = false,
  overlayTranscriptOpen = false,
  onMicLangChange,
  onSysLangChange,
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
  micLang: string;
  sysLang: string;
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
  overlayOpen?: boolean;
  overlayClickThrough?: boolean;
  overlayTranscriptOpen?: boolean;
  onMicLangChange: (code: string) => void;
  onSysLangChange: (code: string) => void;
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
  const active = anySessionActive ?? liveActive;
  const alertLevel = evaluateBalanceAlert(balanceSeconds);
  const formattedBalance = managedSessionActive
    ? formatCountdownMmSs(balanceSeconds)
    : formatRemainingTime(balanceSeconds);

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
    if (active && !window.confirm('진행 중인 통역이 중지됩니다. 메인 페이지로 이동할까요?')) {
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
              title="메인 페이지로 이동"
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
              title="메인 페이지로 돌아가기"
              className="ts-btn ts-btn-surface px-2.5 py-1 rounded-lg text-xs font-medium"
            >
              <ArrowLeftIcon size={13} />
              <span>메인</span>
            </Link>
          </>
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
          {active ? '통역 중' : '대기'}
        </div>
      </div>

      {/* 중앙: 언어 방향 (상대방 자동감지 → 내 언어 / 내 말 송출 → 상대방 언어) */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 bg-emerald-50/75 border border-emerald-200/80 rounded-xl pl-2.5 pr-1.5 py-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]">
          <HeadphonesIcon size={13} className="text-emerald-700" />
          <span className="text-[11px] font-semibold text-emerald-800 whitespace-nowrap">자동감지 →</span>
          <LanguageSelectPopover
            value={micLang}
            onChange={onMicLangChange}
            disabled={active}
            variant="rx"
            title="상대방 언어를 자동 감지하여 번역해 들려줄 언어"
          />
        </div>

        <div className="flex items-center gap-1.5 bg-violet-50/75 border border-violet-200/80 rounded-xl pl-2.5 pr-1.5 py-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]">
          <MicIcon size={13} className="text-violet-700" />
          <span className="text-[11px] font-semibold text-violet-800 whitespace-nowrap">송출 →</span>
          <LanguageSelectPopover
            value={sysLang}
            onChange={onSysLangChange}
            disabled={active}
            variant="tx"
            title="내 말을 변환하여 회의방 상대방에게 보낼 언어"
          />
        </div>
      </div>

      {/* 우측: 잔여시간/키 + 자막창 + 설정 */}
      <div className="flex items-center gap-2">
        {!isAuthenticated && !apiKey && onOpenLogin ? (
          <button
            type="button"
            onClick={onOpenLogin}
            className="ts-btn ts-btn-primary text-xs px-3.5 py-1.5 rounded-xl font-semibold"
          >
            <UserIcon size={14} />
            <span>로그인 · 무료 시작</span>
          </button>
        ) : isManagedReady && authMode === 'managed' ? (
          <button
            type="button"
            onClick={onOpenBilling}
            title="클릭하여 시간 충전"
            className={`ts-btn text-xs px-3 py-1.5 rounded-xl border font-semibold ${balanceBadgeVariant}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${balanceDotStyle}`} />
            <ClockIcon size={13} />
            <span className="tabular-nums">{formattedBalance}</span>
            <span className="opacity-65">· 충전</span>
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
            <span>{apiKey ? `···${apiKey.slice(-4)}` : 'API 키 설정'}</span>
          </button>
        )}

        {isElectron && onToggleOverlay && (
          <>
            <button
              type="button"
              onClick={onToggleOverlay}
              title="단축키: Ctrl+Shift+O"
              className={`ts-btn text-xs px-3 py-1.5 rounded-xl font-semibold ${
                overlayOpen ? 'ts-btn-primary' : 'ts-btn-surface'
              }`}
            >
              <WindowOverlayIcon size={14} />
              <span>{overlayOpen ? '자막창 ON' : '자막창'}</span>
            </button>
            {overlayOpen && onToggleTranscriptOverlay && (
              <button
                type="button"
                onClick={onToggleTranscriptOverlay}
                title="우측 원문·번역 기록 창 열기/숨기기"
                className={`ts-btn text-xs px-2.5 py-1.5 rounded-xl font-semibold ${
                  overlayTranscriptOpen ? 'ts-btn-tinted-indigo' : 'ts-btn-surface'
                }`}
              >
                <TranscriptDocIcon size={14} />
                <span>{overlayTranscriptOpen ? '원문창 ON' : '원문창'}</span>
              </button>
            )}
            {overlayOpen && overlayClickThrough && onUnlockOverlay && (
              <button
                type="button"
                onClick={onUnlockOverlay}
                title="투과 잠금 해제 (Ctrl+Shift+L)"
                aria-label="투과 잠금 해제"
                className="ts-btn ts-btn-tinted-amber text-xs px-2.5 py-1.5 rounded-xl font-semibold"
              >
                <UnlockIcon size={14} />
              </button>
            )}
          </>
        )}

        {onOpenSettings && (
          <button
            type="button"
            onClick={onOpenSettings}
            title="프리셋 · 단어장 · 오디오 장치 · 세팅 가이드"
            className="ts-btn ts-btn-surface relative text-xs font-semibold px-3 py-1.5 rounded-xl"
          >
            <SettingsGearIcon size={14} />
            <span>설정</span>
            {hasCustomSetting && <span className="w-1.5 h-1.5 rounded-full bg-indigo-600" />}
          </button>
        )}
      </div>
    </header>
  );
}
