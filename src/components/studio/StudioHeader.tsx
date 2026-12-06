import Link from 'next/link';
import { DOMAIN_PRESETS, type DomainPresetId } from '@/lib/domainPresets';
import { SUPPORTED_LANGUAGES } from '@/lib/stt';
import {
  evaluateBalanceAlert,
  formatCountdownMmSs,
  formatRemainingTime,
} from '@/lib/billing';

// ── 헤더 (상태 뱃지 · 언어/도메인 선택 · 잔여 시간/충전 · 오버레이 · BYOK · 로그아웃) ──────────
export function StudioHeader({
  liveActive,
  anySessionActive,
  micLang,
  sysLang,
  domainPreset = 'general',
  glossaryCount = 0,
  apiKey,
  authMode = 'byok',
  isManagedReady = false,
  balanceSeconds = 0,
  managedSessionActive = false,
  isAdmin = false,
  isElectron = false,
  overlayOpen = false,
  overlayClickThrough = false,
  onMicLangChange,
  onSysLangChange,
  onDomainPresetChange,
  onOpenGlossary,
  onToggleOverlay,
  onUnlockOverlay,
  onOpenBilling,
  onToggleAuthMode,
  onOpenApiKey,
  onLogout,
}: {
  liveActive: boolean;
  anySessionActive?: boolean;
  micLang: string;
  sysLang: string;
  domainPreset?: DomainPresetId;
  glossaryCount?: number;
  apiKey: string;
  authMode?: 'managed' | 'byok';
  isManagedReady?: boolean;
  balanceSeconds?: number;
  managedSessionActive?: boolean;
  isAdmin?: boolean;
  isElectron?: boolean;
  overlayOpen?: boolean;
  overlayClickThrough?: boolean;
  onMicLangChange: (code: string) => void;
  onSysLangChange: (code: string) => void;
  onDomainPresetChange?: (preset: DomainPresetId) => void;
  onOpenGlossary?: () => void;
  onToggleOverlay?: () => void;
  onUnlockOverlay?: () => void;
  onOpenBilling?: () => void;
  onToggleAuthMode?: () => void;
  onOpenApiKey: () => void;
  onLogout: () => void;
}) {
  const active = anySessionActive ?? liveActive;
  const alertLevel = evaluateBalanceAlert(balanceSeconds);
  const formattedBalance = managedSessionActive
    ? formatCountdownMmSs(balanceSeconds)
    : formatRemainingTime(balanceSeconds);

  const balanceBadgeStyle =
    alertLevel === 'exhausted'
      ? 'bg-red-50 text-red-700 border-red-200'
      : alertLevel === 'critical_1m' || alertLevel === 'low_3m'
        ? 'bg-amber-50 text-amber-800 border-amber-200'
        : 'bg-emerald-50 text-emerald-700 border-emerald-200';

  const balanceDotStyle =
    alertLevel === 'exhausted'
      ? 'bg-red-500 animate-pulse'
      : alertLevel === 'critical_1m' || alertLevel === 'low_3m'
        ? 'bg-amber-500 animate-pulse'
        : 'bg-emerald-500';

  return (
    <header className="flex items-center justify-between px-5 py-3 bg-white border-b border-zinc-100 shadow-sm gap-3 flex-wrap">
      <div className="flex items-center gap-2.5">
        <span className="text-xl font-bold text-zinc-900 tracking-tight">TalkSync</span>
        <span className="hidden xl:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-zinc-100 text-zinc-500">
          견적온 자매 서비스
        </span>
        <div className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
          active ? 'bg-indigo-50 text-indigo-700' : 'bg-zinc-100 text-zinc-500'
        }`}>
          <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-indigo-500 animate-pulse' : 'bg-zinc-300'}`} />
          {active ? 'Live 통역 중' : '대기'}
        </div>
      </div>

      {/* 언어 · 도메인 선택 */}
      <div className="flex items-center gap-2 flex-wrap">
        <select
          value={micLang}
          onChange={(e) => onMicLangChange(e.target.value)}
          disabled={active}
          title="내 언어 (귀로 들을 언어)"
          className="text-sm bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2 text-zinc-800 focus:outline-none focus:ring-2 focus:ring-zinc-900/20 transition disabled:opacity-50"
        >
          {SUPPORTED_LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>{l.flag} {l.label}</option>
          ))}
        </select>
        <span className="text-zinc-400 text-base">⇄</span>
        <select
          value={sysLang}
          onChange={(e) => onSysLangChange(e.target.value)}
          disabled={active}
          title="상대방 언어 (입으로 송출할 언어)"
          className="text-sm bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2 text-zinc-800 focus:outline-none focus:ring-2 focus:ring-zinc-900/20 transition disabled:opacity-50"
        >
          {SUPPORTED_LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>{l.flag} {l.label}</option>
          ))}
        </select>
        {onDomainPresetChange && (
          <select
            value={domainPreset}
            onChange={(e) => onDomainPresetChange(e.target.value as DomainPresetId)}
            disabled={active}
            title="전문 용어 통역 프리셋"
            className="text-xs bg-indigo-50/70 border border-indigo-200 rounded-xl px-2.5 py-2 text-indigo-900 font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/20 transition disabled:opacity-50"
          >
            {DOMAIN_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        )}
        {onOpenGlossary && (
          <button
            type="button"
            onClick={onOpenGlossary}
            disabled={active}
            title="고유명사·부품명 단어장 설정"
            className={`text-xs px-2.5 py-2 rounded-xl border font-medium transition disabled:opacity-50 ${
              glossaryCount > 0
                ? 'bg-violet-50 text-violet-800 border-violet-200 hover:bg-violet-100'
                : 'bg-zinc-50 text-zinc-600 border-zinc-200 hover:bg-zinc-100'
            }`}
          >
            📖 단어장{glossaryCount > 0 ? ` (${glossaryCount})` : ''}
          </button>
        )}
      </div>

      <div className="flex items-center gap-2">
        {isElectron && onToggleOverlay && (
          <>
            <button
              type="button"
              onClick={onToggleOverlay}
              title="단축키: Ctrl+Shift+O"
              className={`flex items-center gap-1.5 text-xs px-3 py-2 rounded-xl border transition ${
                overlayOpen
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                  : 'bg-zinc-50 hover:bg-zinc-100 text-zinc-700 border-zinc-200'
              }`}
            >
              🪟 {overlayOpen ? '자막 오버레이 켜짐' : '자막 오버레이'}
            </button>
            {overlayOpen && overlayClickThrough && onUnlockOverlay && (
              <button
                type="button"
                onClick={onUnlockOverlay}
                title="단축키: Ctrl+Shift+L"
                className="text-xs px-2.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 transition"
              >
                🔓 투과 해제
              </button>
            )}
          </>
        )}

        {isManagedReady && authMode === 'managed' ? (
          <>
            <div
              className={`flex items-center gap-1.5 text-xs px-3 py-2 rounded-xl border font-medium ${balanceBadgeStyle}`}
              title="보유 통역 잔여 시간"
            >
              <span className={`w-1.5 h-1.5 rounded-full ${balanceDotStyle}`} />
              <span>⏱ 잔여 {formattedBalance}</span>
            </div>
            {onOpenBilling && (
              <button
                type="button"
                onClick={onOpenBilling}
                className="flex items-center gap-1 text-xs font-semibold px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-600/20 transition"
              >
                ⚡ 시간 충전
              </button>
            )}
            {onToggleAuthMode && !active && (
              <button
                type="button"
                onClick={onToggleAuthMode}
                title="개발자용 개인 Gemini API 키 모드로 전환"
                className="text-[11px] px-2.5 py-2 rounded-xl bg-zinc-50 hover:bg-zinc-100 text-zinc-500 border border-zinc-200 transition"
              >
                🔑 BYOK
              </button>
            )}
          </>
        ) : (
          <>
            {isManagedReady && onToggleAuthMode && !active && (
              <button
                type="button"
                onClick={onToggleAuthMode}
                title="시간 이용권 모드로 전환"
                className="text-[11px] px-2.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition"
              >
                ⏱ 시간권 모드
              </button>
            )}
            <button
              onClick={onOpenApiKey}
              className={`flex items-center gap-1.5 text-xs px-3 py-2 rounded-xl transition ${
                apiKey
                  ? 'text-green-700 bg-green-50 hover:bg-green-100 border border-green-200'
                  : 'text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${apiKey ? 'bg-green-500' : 'bg-amber-400 animate-pulse'}`} />
              {apiKey
                ? `🔑 AIza···${apiKey.slice(-4)}`
                : '🔑 API 키 미설정'}
            </button>
          </>
        )}
        {isAdmin && (
          <Link
            href="/admin"
            title="관리자 전용 콘솔 (API 키 금고 · 정책 · 회원 지급)"
            className="text-xs font-semibold px-2.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white transition"
          >
            🛡 관리자
          </Link>
        )}
        <button
          onClick={onLogout}
          className="text-xs text-zinc-400 hover:text-zinc-600 px-3 py-2 rounded-xl hover:bg-zinc-100 transition"
        >
          로그아웃
        </button>
      </div>
    </header>
  );
}
