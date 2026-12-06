import type { MouseEvent } from 'react';
import Link from 'next/link';
import { type DomainPresetId } from '@/lib/domainPresets';
import LanguageSelectPopover from './LanguageSelectPopover';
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

  const balanceBadgeStyle =
    alertLevel === 'exhausted'
      ? 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
      : alertLevel === 'critical_1m' || alertLevel === 'low_3m'
        ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
        : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100';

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
    <header className="flex items-center justify-between px-5 py-3 bg-white border-b border-zinc-100 gap-3 flex-wrap">
      {/* 좌측: 로고 + 메인 이동 + 상태 */}
      <div className="flex items-center gap-2.5">
        {isElectron ? (
          <span className="text-lg font-bold text-zinc-900 tracking-tight">TalkSync</span>
        ) : (
          <>
            <Link
              href="/"
              onClick={handleNavigateHome}
              title="메인 페이지로 이동"
              className="text-lg font-bold text-zinc-900 hover:text-indigo-600 tracking-tight transition-colors"
            >
              TalkSync
            </Link>
            <Link
              href="/"
              onClick={handleNavigateHome}
              title="메인 페이지로 돌아가기"
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-zinc-600 hover:text-zinc-900 bg-zinc-100 hover:bg-zinc-200/80 transition-colors"
            >
              <span aria-hidden="true">←</span>
              <span>메인</span>
            </Link>
          </>
        )}
        <div
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
            active ? 'bg-indigo-50 text-indigo-700' : 'bg-zinc-100 text-zinc-500'
          }`}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-indigo-500 animate-pulse' : 'bg-zinc-300'}`} />
          {active ? '통역 중' : '대기'}
        </div>
      </div>

      {/* 중앙: 언어 방향 (상대방 자동감지 → 내 언어 / 내 말 송출 → 상대방 언어) */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 bg-emerald-50/60 border border-emerald-200/80 rounded-xl pl-2.5 pr-1.5 py-1">
          <span className="text-[11px] font-semibold text-emerald-800 whitespace-nowrap">🎧 자동감지 →</span>
          <LanguageSelectPopover
            value={micLang}
            onChange={onMicLangChange}
            disabled={active}
            variant="rx"
            title="상대방 언어를 자동 감지하여 번역해 들려줄 언어"
          />
        </div>

        <div className="flex items-center gap-1.5 bg-violet-50/60 border border-violet-200/80 rounded-xl pl-2.5 pr-1.5 py-1">
          <span className="text-[11px] font-semibold text-violet-800 whitespace-nowrap">🎙 송출 →</span>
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
            className="flex items-center gap-1.5 text-xs px-3.5 py-1.5 rounded-xl border border-indigo-200 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold transition shadow-xs"
          >
            <span>👤 로그인 · 무료 시작</span>
          </button>
        ) : isManagedReady && authMode === 'managed' ? (
          <button
            type="button"
            onClick={onOpenBilling}
            title="클릭하여 시간 충전"
            className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-xl border font-semibold transition ${balanceBadgeStyle}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${balanceDotStyle}`} />
            <span>⏱ {formattedBalance}</span>
            <span className="opacity-65">· 충전</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenApiKey}
            className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-xl border font-medium transition ${
              apiKey
                ? 'text-green-700 bg-green-50 hover:bg-green-100 border-green-200'
                : 'text-amber-700 bg-amber-50 hover:bg-amber-100 border-amber-200'
            }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${apiKey ? 'bg-green-500' : 'bg-amber-400 animate-pulse'}`} />
            {apiKey ? `🔑 ···${apiKey.slice(-4)}` : '🔑 API 키 설정'}
          </button>
        )}

        {isElectron && onToggleOverlay && (
          <>
            <button
              type="button"
              onClick={onToggleOverlay}
              title="단축키: Ctrl+Shift+O"
              className={`text-xs px-3 py-1.5 rounded-xl border font-medium transition ${
                overlayOpen
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                  : 'bg-zinc-50 hover:bg-zinc-100 text-zinc-700 border-zinc-200'
              }`}
            >
              🪟 {overlayOpen ? '자막창 ON' : '자막창'}
            </button>
            {overlayOpen && onToggleTranscriptOverlay && (
              <button
                type="button"
                onClick={onToggleTranscriptOverlay}
                title="우측 원문·번역 기록 창 열기/숨기기"
                className={`text-xs px-2.5 py-1.5 rounded-xl border font-medium transition ${
                  overlayTranscriptOpen
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                    : 'bg-zinc-50 hover:bg-zinc-100 text-zinc-700 border-zinc-200'
                }`}
              >
                📄 {overlayTranscriptOpen ? '원문창 ON' : '원문창'}
              </button>
            )}
            {overlayOpen && overlayClickThrough && onUnlockOverlay && (
              <button
                type="button"
                onClick={onUnlockOverlay}
                title="투과 잠금 해제 (Ctrl+Shift+L)"
                className="text-xs px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 transition"
              >
                🔓
              </button>
            )}
          </>
        )}

        {onOpenSettings && (
          <button
            type="button"
            onClick={onOpenSettings}
            title="프리셋 · 단어장 · 오디오 장치 · 세팅 가이드"
            className="relative flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 transition"
          >
            <span>⚙ 설정</span>
            {hasCustomSetting && <span className="w-1.5 h-1.5 rounded-full bg-indigo-600" />}
          </button>
        )}
      </div>
    </header>
  );
}
