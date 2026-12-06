'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  adjustUserWalletMinutes,
  fetchAdminOverview,
  saveAdminSecrets,
  setUserAdminRole,
  testAdminGeminiKey,
  updateAdminConfig,
  type AdminOverviewResponse,
} from '@/lib/adminClient';
import {
  validateGeminiApiKeyFormat,
  validateTossClientKeyFormat,
  validateTossSecretKeyFormat,
} from '@/lib/adminValidation';
import { formatRemainingTime, formatSignedDuration } from '@/lib/billing';
import { getSupabaseClient } from '@/lib/supabase';

type AdminTab = 'keys' | 'config' | 'users' | 'logs';

type ForbiddenState = {
  userId: string;
  email: string;
  hasAnyAdmin: boolean;
};

const ADMIN_USERS_PER_PAGE = 25;

export default function AdminPage() {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [forbidden, setForbidden] = useState<ForbiddenState | null>(null);
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>('keys');

  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const hasOverviewRef = useRef(false);
  const lastFocusRefreshRef = useRef(0);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  // 탭 1: API · 결제 키 금고 입력 상태
  const [geminiInput, setGeminiInput] = useState('');
  const [tossClientInput, setTossClientInput] = useState('');
  const [tossSecretInput, setTossSecretInput] = useState('');

  // 탭 2: 서비스 정책 입력 상태
  const [liveModelInput, setLiveModelInput] = useState('gemini-3.5-live-translate-preview');
  const [trialMinutesInput, setTrialMinutesInput] = useState('10');
  const [holdMinutesInput, setHoldMinutesInput] = useState('5');
  const [graceSecondsInput, setGraceSecondsInput] = useState('5');
  const [managedEnabledInput, setManagedEnabledInput] = useState(true);
  const [minDesktopVersionInput, setMinDesktopVersionInput] = useState('0.2.8');

  // 탭 3: 회원 검색 & 서버 페이지네이션 & 수동 조정 입력
  const [userSearch, setUserSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [userPage, setUserPage] = useState(1);
  const [customMinutesMap, setCustomMinutesMap] = useState<Record<string, string>>({});
  const [customReason, setCustomReason] = useState('관리자 보너스 지급');

  useEffect(() => {
    const t = window.setTimeout(() => {
      const trimmed = userSearch.trim();
      setAppliedSearch((prev) => (prev === trimmed ? prev : trimmed));
      setUserPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [userSearch]);

  const loadOverview = useCallback(async () => {
    if (!hasOverviewRef.current) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    setUnauthenticated(false);
    setForbidden(null);

    const supabase = getSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      hasOverviewRef.current = false;
      setUnauthenticated(true);
      setOverview(null);
      setLoading(false);
      setRefreshing(false);
      return;
    }

    const res = await fetchAdminOverview({
      search: appliedSearch,
      page: userPage,
      perPage: ADMIN_USERS_PER_PAGE,
    });
    if (!res.ok) {
      hasOverviewRef.current = false;
      if (res.code === 'UNAUTHORIZED') {
        setUnauthenticated(true);
      } else if (res.code === 'NOT_ADMIN') {
        setForbidden({
          userId: res.userId ?? user.id,
          email: res.email ?? user.email ?? '',
          hasAnyAdmin: Boolean(res.hasAnyAdmin),
        });
      } else {
        setNotice({ type: 'err', text: res.error });
      }
      setOverview(null);
      setLoading(false);
      setRefreshing(false);
      return;
    }

    hasOverviewRef.current = true;
    setOverview(res);
    setTossClientInput(res.config.tossClientKey);
    setLiveModelInput(res.config.liveModel);
    setTrialMinutesInput(String(Math.round(res.config.trialGrantSeconds / 60)));
    setHoldMinutesInput(String(Math.round(res.config.holdSeconds / 60)));
    setGraceSecondsInput(String(Math.round(res.config.graceMs / 1000)));
    setManagedEnabledInput(res.config.managedEnabled);
    setMinDesktopVersionInput(res.config.minDesktopVersion ?? '0.2.8');
    setLoading(false);
    setRefreshing(false);
  }, [appliedSearch, userPage]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadOverview();
    }, 0);

    const handleFocusSync = () => {
      if (document.visibilityState === 'hidden' || busyRef.current) return;
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 5000) return;
      lastFocusRefreshRef.current = now;
      void loadOverview();
    };

    window.addEventListener('focus', handleFocusSync);
    document.addEventListener('visibilitychange', handleFocusSync);

    return () => {
      window.clearTimeout(t);
      window.removeEventListener('focus', handleFocusSync);
      document.removeEventListener('visibilitychange', handleFocusSync);
    };
  }, [loadOverview]);

  async function handleOAuthLogin(provider: 'kakao' | 'google') {
    const supabase = getSupabaseClient();
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent('/admin')}`,
      },
    });
    if (error) {
      setNotice({ type: 'err', text: error.message });
    }
  }

  async function handleSaveSecrets() {
    setNotice(null);
    const trimmedGemini = geminiInput.trim();
    const trimmedTossClient = tossClientInput.trim();
    const trimmedTossSecret = tossSecretInput.trim();

    if (trimmedGemini) {
      const check = validateGeminiApiKeyFormat(trimmedGemini);
      if (!check.ok) {
        setNotice({ type: 'err', text: check.reason });
        return;
      }
    }

    const clientCheck = validateTossClientKeyFormat(trimmedTossClient);
    if (!clientCheck.ok) {
      setNotice({ type: 'err', text: clientCheck.reason });
      return;
    }

    if (trimmedTossSecret) {
      const secCheck = validateTossSecretKeyFormat(trimmedTossSecret);
      if (!secCheck.ok) {
        setNotice({ type: 'err', text: secCheck.reason });
        return;
      }
    }

    setBusy(true);
    const res = await saveAdminSecrets({
      ...(trimmedGemini ? { geminiApiKey: trimmedGemini } : {}),
      ...(trimmedTossSecret ? { tossSecretKey: trimmedTossSecret } : {}),
      tossClientKey: trimmedTossClient,
    });
    setBusy(false);

    if (!res.ok) {
      setNotice({ type: 'err', text: res.error });
      return;
    }

    setGeminiInput('');
    setTossSecretInput('');
    setNotice({
      type: 'ok',
      text: `암호화 저장 완료 (${res.updatedItems.join(', ')}) — 코드 재배포 없이 실서버에 즉시 적용되었습니다.`,
    });
    await loadOverview();
  }

  async function handleTestGemini() {
    setBusy(true);
    setNotice(null);
    const res = await testAdminGeminiKey();
    setBusy(false);
    if (!res.ok) {
      setNotice({ type: 'err', text: res.error });
      return;
    }
    setNotice({ type: 'ok', text: res.message });
  }

  async function handleUpdateConfig() {
    setNotice(null);
    const trialSec = Math.max(0, Math.round(Number(trialMinutesInput) * 60));
    const holdSec = Math.max(60, Math.round(Number(holdMinutesInput) * 60));
    const graceMs = Math.max(0, Math.round(Number(graceSecondsInput) * 1000));

    setBusy(true);
    const res = await updateAdminConfig({
      liveModel: liveModelInput.trim(),
      trialGrantSeconds: trialSec,
      holdSeconds: holdSec,
      graceMs,
      managedEnabled: managedEnabledInput,
      minDesktopVersion: minDesktopVersionInput.trim() || '0.2.8',
    });
    setBusy(false);

    if (!res.ok) {
      setNotice({ type: 'err', text: res.error });
      return;
    }
    setNotice({ type: 'ok', text: '서비스 및 무료체험 정책이 저장되었습니다.' });
    await loadOverview();
  }

  async function handleAdjustMinutes(targetUserId: string, deltaMinutes: number) {
    if (!Number.isFinite(deltaMinutes) || deltaMinutes === 0) {
      setNotice({ type: 'err', text: '0이 아닌 조정 분(분)을 입력해 주세요.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await adjustUserWalletMinutes({
      targetUserId,
      deltaMinutes: Math.trunc(deltaMinutes),
      reason: customReason,
    });
    setBusy(false);

    if (!res.ok) {
      setNotice({ type: 'err', text: res.error });
      return;
    }
    setNotice({
      type: 'ok',
      text: `회원 지갑 조정 완료 (적용: ${res.result.actualDeltaSeconds >= 0 ? '+' : ''}${Math.round(
        res.result.actualDeltaSeconds / 60
      )}분 · 잔여: ${formatRemainingTime(res.result.balanceSeconds)})`,
    });
    await loadOverview();
  }

  async function handleToggleAdminRole(userId: string, email: string, makeAdmin: boolean) {
    setBusy(true);
    setNotice(null);
    const res = await setUserAdminRole({
      targetUserId: userId,
      targetEmail: email,
      makeAdmin,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ type: 'err', text: res.error });
      return;
    }
    setNotice({
      type: 'ok',
      text: makeAdmin ? `${email || userId} 계정을 관리자로 지정했습니다.` : `${email || userId} 관리자 권한을 해제했습니다.`,
    });
    await loadOverview();
  }

  const filteredUsers = useMemo(() => overview?.users ?? [], [overview?.users]);

  const bootstrapSql = forbidden
    ? `insert into public.admin_users (user_id, email, role)\nvalues ('${forbidden.userId}', '${forbidden.email}', 'super_admin')\non conflict (user_id) do update set role = 'super_admin';`
    : '';

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900">
      <header className="bg-white border-b border-zinc-200 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <Link href="/studio" className="text-xl font-bold tracking-tight text-zinc-900">
              TalkSync
            </Link>
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-zinc-900 text-white">
              🛡 관리자 콘솔
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <Link
              href="/studio"
              className="px-3 py-1.5 rounded-lg border border-zinc-200 text-zinc-700 hover:bg-zinc-100 transition"
            >
              스튜디오로
            </Link>
            <Link
              href="/billing"
              className="px-3 py-1.5 rounded-lg border border-zinc-200 text-zinc-700 hover:bg-zinc-100 transition"
            >
              결제 페이지
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-8">
        {notice && (
          <div
            className={`mb-6 p-4 rounded-2xl border text-sm flex items-center justify-between gap-3 ${
              notice.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-xs opacity-60 hover:opacity-100"
            >
              ✕
            </button>
          </div>
        )}

        {loading ? (
          <div className="bg-white border border-zinc-200 rounded-3xl p-12 flex flex-col items-center gap-3">
            <span className="w-8 h-8 border-2 border-zinc-200 border-t-zinc-900 rounded-full animate-spin" />
            <p className="text-sm text-zinc-500">관리자 권한 및 암호화 금고 상태 확인 중...</p>
          </div>
        ) : unauthenticated ? (
          <div className="bg-white border border-zinc-200 rounded-3xl p-8 max-w-md mx-auto shadow-sm space-y-5">
            <div>
              <h1 className="text-lg font-bold text-zinc-900">관리자 계정으로 로그인하세요</h1>
              <p className="text-xs text-zinc-500 mt-1 leading-relaxed">
                관리자 콘솔은 Supabase 인증 및 3중 RLS 화이트리스트로 보호됩니다.
              </p>
            </div>
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => void handleOAuthLogin('kakao')}
                className="w-full py-3 rounded-2xl bg-[#FEE500] hover:bg-[#FDD800] text-[#191919] text-sm font-semibold transition"
              >
                카카오 계정으로 로그인
              </button>
              <button
                type="button"
                onClick={() => void handleOAuthLogin('google')}
                className="w-full py-3 rounded-2xl bg-white hover:bg-zinc-50 border border-zinc-200 text-zinc-800 text-sm font-medium transition"
              >
                Google 계정으로 로그인
              </button>
            </div>
          </div>
        ) : forbidden ? (
          <div className="bg-white border border-zinc-200 rounded-3xl p-8 max-w-2xl mx-auto shadow-sm space-y-5">
            <div className="flex items-start gap-3">
              <span className="text-2xl">🔐</span>
              <div>
                <h1 className="text-lg font-bold text-zinc-900">
                  {forbidden.hasAnyAdmin
                    ? '관리자 권한이 없는 계정입니다'
                    : '최초 관리자 계정을 등록해 주세요'}
                </h1>
                <p className="text-xs text-zinc-500 mt-1 leading-relaxed">
                  현재 로그인 계정: <strong className="text-zinc-800">{forbidden.email || '(이메일 없음)'}</strong> ·
                  UUID: <code className="font-mono text-zinc-700">{forbidden.userId}</code>
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-zinc-900 text-zinc-100 p-4 text-xs font-mono whitespace-pre-wrap break-all">
              {bootstrapSql}
            </div>

            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(bootstrapSql);
                  setNotice({ type: 'ok', text: '관리자 등록 SQL을 복사했습니다. Supabase SQL Editor에 붙여넣어 실행하세요.' });
                }}
                className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition"
              >
                📋 관리자 등록 SQL 복사
              </button>
              <a
                href="https://supabase.com/dashboard/project/qmobfjkchewqpvbcxvij/sql/new"
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2.5 rounded-xl border border-zinc-200 text-zinc-700 hover:bg-zinc-100 text-xs font-medium transition"
              >
                Supabase SQL Editor 열기 ↗
              </a>
              <button
                type="button"
                onClick={() => void loadOverview()}
                className="px-4 py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-xs font-semibold transition"
              >
                🔄 권한 다시 확인
              </button>
            </div>
          </div>
        ) : overview ? (
          <div className="space-y-6">
            {/* 상단 KPI 카드 */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="bg-white border border-zinc-200 rounded-2xl p-4">
                <p className="text-xs text-zinc-400">총 가입 회원</p>
                <p className="text-2xl font-bold text-zinc-900 mt-1">{overview.stats.totalUsers}명</p>
              </div>
              <div className="bg-white border border-zinc-200 rounded-2xl p-4">
                <p className="text-xs text-zinc-400">누적 결제 매출</p>
                <p className="text-2xl font-bold text-indigo-600 mt-1">
                  {overview.stats.totalRevenueKrw.toLocaleString('ko-KR')}원
                </p>
              </div>
              <div className="bg-white border border-zinc-200 rounded-2xl p-4">
                <p className="text-xs text-zinc-400">총 누적 통역</p>
                <p className="text-2xl font-bold text-zinc-900 mt-1">
                  {overview.stats.totalUsedMinutes.toLocaleString('ko-KR')}분
                </p>
              </div>
              <div className="bg-white border border-zinc-200 rounded-2xl p-4">
                <p className="text-xs text-zinc-400">진행 중 세션 홀드</p>
                <p className="text-2xl font-bold text-emerald-600 mt-1">{overview.stats.activeHoldsCount}건</p>
              </div>
            </div>

            {/* 탭 내비게이션 */}
            <div className="flex items-center gap-2 border-b border-zinc-200 pb-3 flex-wrap">
              {(
                [
                  { id: 'keys', label: '🔑 API · 결제 키 금고' },
                  { id: 'config', label: '⚙️ 서비스 · 무료체험 정책' },
                  { id: 'users', label: '👥 회원 · 시간권 지급' },
                  { id: 'logs', label: '📊 결제 · 원장 로그' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-4 py-2 rounded-xl text-xs font-semibold transition ${
                    activeTab === tab.id
                      ? 'bg-zinc-900 text-white shadow-sm'
                      : 'bg-white border border-zinc-200 text-zinc-600 hover:bg-zinc-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => void loadOverview()}
                disabled={busy}
                className="ml-auto px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-xs text-zinc-600"
              >
                새로고침
              </button>
            </div>

            {/* ── TAB 1: API · 결제 키 금고 ── */}
            {activeTab === 'keys' && (
              <div className="bg-white border border-zinc-200 rounded-3xl p-6 space-y-6 shadow-sm">
                <div>
                  <h2 className="text-base font-bold text-zinc-900">
                    서버 암호화 키 금고 (AES-256-GCM · 코드 재배포 불필요)
                  </h2>
                  <p className="text-xs text-zinc-500 mt-1 leading-relaxed">
                    입력한 시크릿 키는 Edge Function 서버 내부에서 AES-256-GCM으로 암호화되어 DB 금고에만 저장되며, 브라우저로는 마스킹 힌트 외에 원문을 절대 반환하지 않습니다.
                  </p>
                </div>

                {/* GEMINI_API_KEY */}
                <div className="p-4 rounded-2xl border border-zinc-200 bg-zinc-50/70 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <p className="text-sm font-bold text-zinc-900">Gemini 유료 API 키 (`GEMINI_API_KEY`)</p>
                      <p className="text-xs text-zinc-500">사용자 10분 무료 체험 및 충전 이용권의 Ephemeral Token 발급에 사용됩니다.</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${
                          overview.secrets.geminiApiKey.configured
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {overview.secrets.geminiApiKey.configured
                          ? `✓ 설정됨 (${overview.secrets.geminiApiKey.maskedHint})`
                          : '미설정'}
                      </span>
                      <button
                        type="button"
                        disabled={busy || !overview.secrets.geminiApiKey.configured}
                        onClick={() => void handleTestGemini()}
                        className="px-3 py-1.5 rounded-xl bg-white border border-zinc-200 hover:bg-zinc-100 disabled:opacity-50 text-xs font-medium"
                      >
                        연결 테스트
                      </button>
                    </div>
                  </div>
                  <input
                    type="password"
                    autoComplete="off"
                    value={geminiInput}
                    onChange={(e) => setGeminiInput(e.target.value)}
                    placeholder="변경 시에만 새 키 입력 (AIza...)"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-zinc-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>

                {/* TOSS_CLIENT_KEY */}
                <div className="p-4 rounded-2xl border border-zinc-200 bg-zinc-50/70 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <p className="text-sm font-bold text-zinc-900">토스페이먼츠 클라이언트 키 (`TOSS_CLIENT_KEY`)</p>
                      <p className="text-xs text-zinc-500">
                        결제창 호출용 공개 키입니다. 반드시 <strong>API 개별 연동 키 (`test_ck_` / `live_ck_`)</strong>를 입력하세요 (`gck_` 아님).
                      </p>
                    </div>
                    <span
                      className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${
                        overview.config.tossClientKey
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-zinc-100 text-zinc-500 border-zinc-200'
                      }`}
                    >
                      {overview.config.tossClientKey ? '✓ 설정됨' : '미설정'}
                    </span>
                  </div>
                  <input
                    type="text"
                    autoComplete="off"
                    value={tossClientInput}
                    onChange={(e) => setTossClientInput(e.target.value)}
                    placeholder="test_ck_... 또는 live_ck_..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-zinc-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>

                {/* TOSS_SECRET_KEY */}
                <div className="p-4 rounded-2xl border border-zinc-200 bg-zinc-50/70 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <p className="text-sm font-bold text-zinc-900">토스페이먼츠 시크릿 키 (`TOSS_SECRET_KEY`)</p>
                      <p className="text-xs text-zinc-500">
                        서버 결제 승인(`toss-confirm`) 및 웹훅 검증(`toss-webhook`) 전용 비밀 키입니다 (`test_sk_` / `live_sk_`).
                      </p>
                    </div>
                    <span
                      className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${
                        overview.secrets.tossSecretKey.configured
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {overview.secrets.tossSecretKey.configured
                        ? `✓ 설정됨 (${overview.secrets.tossSecretKey.maskedHint})`
                        : '미설정'}
                    </span>
                  </div>
                  <input
                    type="password"
                    autoComplete="off"
                    value={tossSecretInput}
                    onChange={(e) => setTossSecretInput(e.target.value)}
                    placeholder="변경 시에만 새 키 입력 (test_sk_... 또는 live_sk_...)"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-zinc-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSaveSecrets()}
                    className="px-6 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-zinc-300 text-white text-sm font-semibold shadow-sm transition"
                  >
                    {busy ? '검증 및 저장 중...' : '유효성 검증 후 암호화 저장'}
                  </button>
                </div>
              </div>
            )}

            {/* ── TAB 2: 서비스 · 무료체험 정책 ── */}
            {activeTab === 'config' && (
              <div className="bg-white border border-zinc-200 rounded-3xl p-6 space-y-5 shadow-sm">
                <h2 className="text-base font-bold text-zinc-900">서비스 모델 &amp; 시간 이용권 정산 정책</h2>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-zinc-700">Live 통역 모델 ID</label>
                    <input
                      type="text"
                      value={liveModelInput}
                      onChange={(e) => setLiveModelInput(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm font-mono"
                    />
                    <div className="flex items-center gap-1.5 flex-wrap pt-1">
                      <button
                        type="button"
                        onClick={() => setLiveModelInput('gemini-3.5-live-translate-preview')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition ${
                          liveModelInput === 'gemini-3.5-live-translate-preview'
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-zinc-50 hover:bg-zinc-100 text-zinc-700 border-zinc-200'
                        }`}
                      >
                        gemini-3.5-live-translate-preview (권장 · 실시간 통역/음성복제)
                      </button>
                      <button
                        type="button"
                        onClick={() => setLiveModelInput('gemini-3.8-live')}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition ${
                          liveModelInput === 'gemini-3.8-live'
                            ? 'bg-zinc-900 text-white border-zinc-900'
                            : 'bg-zinc-50 hover:bg-zinc-100 text-zinc-600 border-zinc-200'
                        }`}
                      >
                        gemini-3.8-live (범용 음성 에이전트)
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-zinc-700">매니지드 시간권 모드 활성화</label>
                    <label className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 cursor-pointer text-sm">
                      <input
                        type="checkbox"
                        checked={managedEnabledInput}
                        onChange={(e) => setManagedEnabledInput(e.target.checked)}
                        className="accent-indigo-600"
                      />
                      <span>{managedEnabledInput ? '활성화 (유저 시간권 차감)' : '비활성화 (BYOK 키 전용)'}</span>
                    </label>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-zinc-700">신규 가입 무료 체험 (분)</label>
                    <input
                      type="number"
                      min={0}
                      max={600}
                      value={trialMinutesInput}
                      onChange={(e) => setTrialMinutesInput(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-zinc-700">토큰 선점 홀드 단위 (분)</label>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={holdMinutesInput}
                      onChange={(e) => setHoldMinutesInput(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-zinc-700">무과금 즉시 종료 유예 시간 (초)</label>
                    <input
                      type="number"
                      min={0}
                      max={60}
                      value={graceSecondsInput}
                      onChange={(e) => setGraceSecondsInput(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-zinc-700">
                      최소 데스크톱 버전 (강제 업데이트 기준)
                    </label>
                    <input
                      type="text"
                      value={minDesktopVersionInput}
                      onChange={(e) => setMinDesktopVersionInput(e.target.value)}
                      placeholder="0.2.8"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleUpdateConfig()}
                    className="px-6 py-3 rounded-2xl bg-zinc-900 hover:bg-zinc-800 disabled:bg-zinc-300 text-white text-sm font-semibold transition"
                  >
                    정책 저장
                  </button>
                </div>
              </div>
            )}

            {/* ── TAB 3: 회원 · 시간권 지급 ── */}
            {activeTab === 'users' && (
              <div className="bg-white border border-zinc-200 rounded-3xl p-6 space-y-4 shadow-sm">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="이메일 또는 UUID 검색..."
                    className="flex-1 min-w-[220px] px-3.5 py-2 rounded-xl border border-zinc-200 text-sm"
                  />
                  <input
                    type="text"
                    value={customReason}
                    onChange={(e) => setCustomReason(e.target.value)}
                    placeholder="조정 사유 (원장 기록용)"
                    className="w-60 px-3.5 py-2 rounded-xl border border-zinc-200 text-xs"
                  />
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-zinc-200 text-zinc-400">
                        <th className="py-2.5 pr-3">회원</th>
                        <th className="py-2.5 pr-3">가입경로</th>
                        <th className="py-2.5 pr-3">잔여 시간</th>
                        <th className="py-2.5 pr-3">누적 사용</th>
                        <th className="py-2.5 pr-3">시간 지급/차감</th>
                        <th className="py-2.5">권한</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {filteredUsers.map((u) => {
                        const customVal = customMinutesMap[u.id] ?? '';
                        return (
                          <tr key={u.id} className="hover:bg-zinc-50/70">
                            <td className="py-3 pr-3">
                              <div className="font-semibold text-zinc-900">
                                {u.email || '(이메일 비공개)'}
                              </div>
                              <div className="text-[10px] font-mono text-zinc-400">{u.id}</div>
                            </td>
                            <td className="py-3 pr-3 uppercase text-zinc-500">{u.provider}</td>
                            <td className="py-3 pr-3 font-bold text-indigo-600">
                              {formatRemainingTime(u.balanceSeconds)}
                            </td>
                            <td className="py-3 pr-3 text-zinc-500">
                              {u.totalUsedSeconds > 0 ? formatRemainingTime(u.totalUsedSeconds) : '0분'}
                            </td>
                            <td className="py-3 pr-3">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleAdjustMinutes(u.id, 10)}
                                  className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-medium"
                                >
                                  +10분
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleAdjustMinutes(u.id, 60)}
                                  className="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-medium"
                                >
                                  +1시간
                                </button>
                                <input
                                  type="number"
                                  value={customVal}
                                  onChange={(e) =>
                                    setCustomMinutesMap((prev) => ({
                                      ...prev,
                                      [u.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="분(±)"
                                  className="w-16 px-2 py-1 rounded-lg border border-zinc-200 text-xs"
                                />
                                <button
                                  type="button"
                                  disabled={busy || !customVal}
                                  onClick={() => void handleAdjustMinutes(u.id, Number(customVal))}
                                  className="px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:bg-zinc-300 text-white"
                                >
                                  적용
                                </button>
                              </div>
                            </td>
                            <td className="py-3">
                              <button
                                type="button"
                                disabled={busy || u.id === overview.admin.userId}
                                onClick={() => void handleToggleAdminRole(u.id, u.email, !u.isAdmin)}
                                className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium disabled:opacity-50 ${
                                  u.isAdmin
                                    ? 'bg-zinc-900 text-white border-zinc-900'
                                    : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-100'
                                }`}
                              >
                                {u.id === overview.admin.userId
                                  ? '본인(관리자)'
                                  : u.isAdmin
                                    ? '관리자 해제'
                                    : '관리자 지정'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {overview.pagination && (
                  <div className="flex items-center justify-between gap-3 pt-3 border-t border-zinc-100 text-xs text-zinc-500 flex-wrap">
                    <span>
                      {overview.pagination.page} / {overview.pagination.totalPages} 페이지 · 총{' '}
                      {overview.pagination.matchedUsers.toLocaleString('ko-KR')}명 검색됨
                      {refreshing ? ' (불러오는 중...)' : ''}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy || refreshing || overview.pagination.page <= 1}
                        onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                        className="px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-40 text-zinc-700 font-medium"
                      >
                        이전
                      </button>
                      <button
                        type="button"
                        disabled={busy || refreshing || overview.pagination.page >= overview.pagination.totalPages}
                        onClick={() =>
                          setUserPage((p) =>
                            Math.min(overview.pagination?.totalPages ?? p + 1, p + 1)
                          )
                        }
                        className="px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-40 text-zinc-700 font-medium"
                      >
                        다음
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ── TAB 4: 결제 · 원장 로그 ── */}
            {activeTab === 'logs' && (
              <div className="space-y-6">
                <div className="bg-white border border-zinc-200 rounded-3xl p-6 shadow-sm space-y-3">
                  <h2 className="text-sm font-bold text-zinc-900">최근 토스페이먼츠 결제 내역</h2>
                  {overview.payments.length === 0 ? (
                    <p className="text-xs text-zinc-400">아직 결제 내역이 없습니다.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-zinc-200 text-zinc-400">
                            <th className="py-2 pr-3">일시</th>
                            <th className="py-2 pr-3">주문번호</th>
                            <th className="py-2 pr-3">상품</th>
                            <th className="py-2 pr-3">금액</th>
                            <th className="py-2 pr-3">충전</th>
                            <th className="py-2">상태</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100">
                          {overview.payments.map((p) => (
                            <tr key={p.id}>
                              <td className="py-2.5 pr-3 text-zinc-500">
                                {new Date(p.createdAt).toLocaleString()}
                              </td>
                              <td className="py-2.5 pr-3 font-mono">{p.orderId}</td>
                              <td className="py-2.5 pr-3">{p.planId}</td>
                              <td className="py-2.5 pr-3 font-semibold">
                                {p.amountKrw.toLocaleString('ko-KR')}원
                              </td>
                              <td className="py-2.5 pr-3">{formatRemainingTime(p.creditedSeconds)}</td>
                              <td className="py-2.5 font-semibold">{p.status}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="bg-white border border-zinc-200 rounded-3xl p-6 shadow-sm space-y-3">
                  <h2 className="text-sm font-bold text-zinc-900">최근 원장 감사 로그 (usage_ledger)</h2>
                  {overview.ledger.length === 0 ? (
                    <p className="text-xs text-zinc-400">원장 기록이 없습니다.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-zinc-200 text-zinc-400">
                            <th className="py-2 pr-3">일시</th>
                            <th className="py-2 pr-3">유형</th>
                            <th className="py-2 pr-3">회원 ID</th>
                            <th className="py-2 pr-3">증감</th>
                            <th className="py-2">잔액</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100">
                          {overview.ledger.map((l) => (
                            <tr key={l.id}>
                              <td className="py-2.5 pr-3 text-zinc-500">
                                {new Date(l.createdAt).toLocaleString()}
                              </td>
                              <td className="py-2.5 pr-3 font-mono">{l.entryType}</td>
                              <td className="py-2.5 pr-3 font-mono text-zinc-400">{l.userId}</td>
                              <td
                                className={`py-2.5 pr-3 font-semibold ${
                                  l.deltaSeconds >= 0 ? 'text-emerald-700' : 'text-red-600'
                                }`}
                              >
                                {formatSignedDuration(l.deltaSeconds)}
                              </td>
                              <td className="py-2.5">{formatRemainingTime(l.balanceAfterSeconds)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : null}
      </main>
    </div>
  );
}
