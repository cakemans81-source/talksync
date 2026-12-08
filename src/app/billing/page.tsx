'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { loadTossPayments } from '@tosspayments/tosspayments-sdk';
import { BusinessFooter } from '@/components/common/BusinessFooter';
import {
  TIME_PASS_PLANS,
  formatRemainingTime,
  formatSignedDuration,
  type TimePassPlanId,
} from '@/lib/billing';
import {
  evaluateBillingAccountMismatch,
  extractUserAuthProfile,
  type UserAuthProfile,
} from '@/lib/authSafeguards';
import { launchDesktopAppWithHandoff } from '@/lib/desktopAuthHandoff';
import { getSupabaseClient } from '@/lib/supabase';
import {
  createTossOrder,
  fetchMyBillingHistory,
  fetchOrInitWallet,
  getWebBillingUrl,
  requestSelfRefund,
  type BillingHistoryResult,
  type PaymentHistoryItem,
  type WalletSnapshot,
} from '@/lib/walletClient';

const LEDGER_LABELS: Record<string, string> = {
  trial_grant: '🎁 신규 10분 무료 체험 지급',
  purchase: '⚡ 시간 이용권 충전',
  session_hold: '🎙 실시간 통역 세션 선점',
  session_settle_refund: '↩️ 미사용 통역 시간 자동 환급',
  payment_cancel_debit: '⚠️ 결제 취소 회수',
  admin_adjust: '🛡 관리자 시간 조정',
};

const PAYMENT_STATUS_LABELS: Record<string, string> = {
  DONE: '결제 완료',
  REFUND_PENDING: '환불 확인 중',
  CANCELED: '결제 취소',
  PARTIAL_CANCELED: '부분 취소',
  ABORTED: '승인 실패',
};

export default function BillingPage() {
  const [fromDesktop, setFromDesktop] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userProfile, setUserProfile] = useState<UserAuthProfile | null>(null);
  const [expectedHint, setExpectedHint] = useState<{
    uidPrefix: string | null;
    provider: string | null;
    email: string | null;
  }>({ uidPrefix: null, provider: null, email: null });
  const [allowMismatchCheckout, setAllowMismatchCheckout] = useState(false);
  const [wallet, setWallet] = useState<WalletSnapshot | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [walletUnconfigured, setWalletUnconfigured] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState<TimePassPlanId>('pass_6h');
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [refundPending, setRefundPending] = useState(false);
  const [confirmRefundId, setConfirmRefundId] = useState<string | null>(null);
  const [refundingId, setRefundingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [history, setHistory] = useState<BillingHistoryResult>({ payments: [], ledger: [] });
  const lastFocusRefreshRef = useRef(0);

  const reloadWalletAndHistory = useCallback(async (withSpinner = false) => {
    if (withSpinner) setRefreshing(true);
    try {
      const [res, historyRes] = await Promise.all([
        fetchOrInitWallet(),
        fetchMyBillingHistory(10),
      ]);
      setHistory(historyRes);
      if (res.status === 'ready') {
        setWallet(res.wallet);
        setWalletUnconfigured(false);
      } else if (res.status === 'unconfigured') {
        setWalletUnconfigured(true);
      } else if (res.status === 'error') {
        setError(res.reason);
      }
    } finally {
      if (withSpinner) setRefreshing(false);
    }
  }, []);

  const tossClientKey = (
    wallet?.tossClientKey?.trim() ||
    process.env.NEXT_PUBLIC_TOSS_CLIENT_KEY?.trim() ||
    ''
  );

  useEffect(() => {
    async function load() {
      try {
        const params = new URLSearchParams(window.location.search);
        const supabase = getSupabaseClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();

        setFromDesktop(params.get('from') === 'desktop');
        setExpectedHint({
          uidPrefix: params.get('expect_uid'),
          provider: params.get('expect_provider'),
          email: params.get('expect_email'),
        });

        if (!user) {
          setUserId(null);
          setUserEmail(null);
          setUserProfile(null);
          return;
        }
        setUserId(user.id);
        setUserEmail(user.email ?? null);
        setUserProfile(extractUserAuthProfile(user));

        const [res, historyRes] = await Promise.all([
          fetchOrInitWallet(),
          fetchMyBillingHistory(10),
        ]);
        setHistory(historyRes);
        if (res.status === 'ready') {
          setWallet(res.wallet);
          setWalletUnconfigured(false);
        } else if (res.status === 'unconfigured') {
          setWalletUnconfigured(true);
        } else if (res.status === 'error') {
          setError(res.reason);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : '계정 정보를 불러오지 못했습니다.');
      } finally {
        setLoadingAuth(false);
      }
    }

    void load();
  }, []);

  useEffect(() => {
    if (!userId) return;
    const handleFocusSync = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 3000) return;
      lastFocusRefreshRef.current = now;
      void reloadWalletAndHistory(false);
    };

    window.addEventListener('focus', handleFocusSync);
    document.addEventListener('visibilitychange', handleFocusSync);
    return () => {
      window.removeEventListener('focus', handleFocusSync);
      document.removeEventListener('visibilitychange', handleFocusSync);
    };
  }, [userId, reloadWalletAndHistory]);

  async function handleOAuthFromBilling(provider: 'kakao' | 'google') {
    if (typeof window !== 'undefined' && !window.location.protocol.startsWith('http') && window.electronAPI?.openExternal) {
      window.electronAPI.openExternal(getWebBillingUrl(true));
      return;
    }

    setError(null);
    const supabase = getSupabaseClient();
    const search = window.location.search || (fromDesktop ? '?from=desktop' : '');
    const nextPath = `/billing${search}`;
    const { error: oauthErr } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`,
      },
    });
    if (oauthErr) {
      setError(oauthErr.message);
    }
  }

  async function handleSwitchAccount() {
    setError(null);
    await getSupabaseClient().auth.signOut();
    setUserId(null);
    setUserEmail(null);
    setUserProfile(null);
    setWallet(null);
    setAllowMismatchCheckout(false);
  }

  const mismatchInfo = userProfile
    ? evaluateBillingAccountMismatch(expectedHint, {
        userId: userProfile.userId,
        email: userProfile.email,
        provider: userProfile.primaryProvider,
      })
    : null;

  async function handleCheckout() {
    if (typeof window !== 'undefined' && !window.location.protocol.startsWith('http') && window.electronAPI?.openExternal) {
      window.electronAPI.openExternal(getWebBillingUrl(true));
      return;
    }

    if (!userId) return;
    if (mismatchInfo?.mismatch && !allowMismatchCheckout) {
      setError('스튜디오 로그인 계정과 다른 계정으로 로그인되어 있습니다. 계정을 전환하거나 확인 체크 후 진행해 주세요.');
      return;
    }
    if (!agreedTerms) {
      setError('실시간 AI 음성 처리 및 시간권 환불 정책 동의 체크가 필요합니다.');
      return;
    }
    if (!tossClientKey) {
      setError('토스페이먼츠 클라이언트 키(NEXT_PUBLIC_TOSS_CLIENT_KEY)가 아직 설정되지 않았습니다.');
      return;
    }

    const plan = TIME_PASS_PLANS.find((p) => p.id === selectedPlanId);
    if (!plan) return;

    setPaying(true);
    setError(null);

    try {
      const tossPayments = await loadTossPayments(tossClientKey);
      const order = await createTossOrder(plan.id, userId);
      if (!order.ok) throw new Error(order.error);
      const { data: { session } } = await getSupabaseClient().auth.getSession();
      if (session?.user.id !== userId) {
        throw new Error('로그인 계정이 변경되었습니다. 결제 페이지를 새로고침해 주세요.');
      }
      const payment = tossPayments.payment({ customerKey: userId });
      const fromQuery = fromDesktop ? '?from=desktop' : '';

      await payment.requestPayment({
        method: 'CARD',
        amount: {
          currency: 'KRW',
          value: order.amountKrw,
        },
        orderId: order.orderId,
        orderName: order.orderName,
        successUrl: `${window.location.origin}/billing/success${fromQuery}`,
        failUrl: `${window.location.origin}/billing/fail${fromQuery}`,
        customerEmail: userEmail ?? undefined,
        card: {
          useEscrow: false,
          flowMode: 'DEFAULT',
          useCardPoint: false,
          useAppCardOnly: false,
        },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '결제창을 여는 중 오류가 발생했습니다.');
      setPaying(false);
    }
  }

  async function handleSelfRefund(item: PaymentHistoryItem) {
    setError(null);
    setSuccessMessage(null);
    setRefundPending(false);
    setRefundingId(item.id);
    const res = await requestSelfRefund(item.id);
    setRefundingId(null);
    setConfirmRefundId(null);

    if (!res.ok) {
      setError(res.error);
      await reloadWalletAndHistory();
      return;
    }

    if (res.status === 'pending') {
      setRefundPending(true);
    } else {
      setSuccessMessage(
        `결제 취소가 완료되어 ${res.refundedAmountKrw.toLocaleString('ko-KR')}원 전액 환불 처리되었습니다.`
      );
    }
    await reloadWalletAndHistory();
  }

  const selectedPlan = TIME_PASS_PLANS.find((p) => p.id === selectedPlanId) ?? TIME_PASS_PLANS[1];

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900">
      <header className="bg-white border-b border-zinc-200 px-6 py-4">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link href="/" className="text-xl font-bold tracking-tight text-zinc-900">
              TalkSync
            </Link>
            <span className="text-xs font-medium px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
              시간 이용권 충전
            </span>
            <a
              href="https://eston.co.kr"
              target="_blank"
              rel="noopener noreferrer"
              className="hidden sm:inline-flex text-[11px] text-zinc-400 hover:text-zinc-700 transition"
            >
              견적온 자매 서비스 ↗
            </a>
          </div>
          <div className="flex items-center gap-3 text-xs">
            {fromDesktop ? (
              <button
                type="button"
                onClick={() => void launchDesktopAppWithHandoff({ extraParams: { from: 'billing' } })}
                className="px-3 py-1.5 rounded-lg border border-zinc-200 text-zinc-600 hover:bg-zinc-100 transition"
              >
                데스크톱 앱으로 돌아가기
              </button>
            ) : (
              <Link
                href="/studio"
                className="px-3 py-1.5 rounded-lg border border-zinc-200 text-zinc-600 hover:bg-zinc-100 transition"
              >
                스튜디오로 돌아가기
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 py-10">
        <div className="mb-8">
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900">
            필요한 만큼만 쓰는 TalkSync 시간 이용권
          </h1>
          <p className="text-sm text-zinc-500 mt-1.5 leading-relaxed">
            월 구독 부담 없이 실제 사용한 통역 시간만 1초 단위로 정밀 차감됩니다. 5초 미만 연결 시 자동 전액 환불됩니다.
          </p>
        </div>

        {successMessage && (
          <div role="status" className="mb-6 p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
            {successMessage}
          </div>
        )}

        {refundPending && (
          <div role="status" className="mb-6 p-4 rounded-2xl bg-amber-50 border border-amber-200 text-sm text-amber-800">
            환불 결과를 확인 중입니다. 결제 내역에서 환불 상태를 다시 확인할 수 있습니다.
          </div>
        )}

        {error && (
          <div role="alert" className="mb-6 p-4 rounded-2xl bg-red-50 border border-red-200 text-sm text-red-700">
            {error}
          </div>
        )}

        {loadingAuth ? (
          <div className="bg-white border border-zinc-200 rounded-3xl p-10 flex flex-col items-center gap-3">
            <span className="w-7 h-7 border-2 border-zinc-200 border-t-zinc-900 rounded-full animate-spin" />
            <p className="text-sm text-zinc-500">계정 및 잔여 시간 확인 중...</p>
          </div>
        ) : !userId ? (
          <div className="bg-white border border-zinc-200 rounded-3xl p-8 max-w-md mx-auto shadow-sm">
            <h2 className="text-lg font-semibold text-zinc-900 mb-1">결제를 진행할 계정으로 로그인하세요</h2>
            <p className="text-xs text-zinc-500 mb-6">
              TalkSync 앱에서 사용 중인 동일한 카카오 또는 Google 계정으로 로그인해야 해당 계정에 시간이 충전됩니다.
            </p>
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => void handleOAuthFromBilling('kakao')}
                className="w-full py-3 rounded-2xl bg-[#FEE500] hover:bg-[#FDD800] text-[#191919] text-sm font-semibold transition"
              >
                카카오 계정으로 로그인
              </button>
              <button
                type="button"
                onClick={() => void handleOAuthFromBilling('google')}
                className="w-full py-3 rounded-2xl bg-white hover:bg-zinc-50 border border-zinc-200 text-zinc-800 text-sm font-medium transition"
              >
                Google 계정으로 로그인
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {/* 현재 잔여 시간 카드 */}
            <div className="bg-white border border-zinc-200 rounded-3xl p-6 flex items-center justify-between flex-wrap gap-4 shadow-sm">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs text-zinc-500">충전 계정:</span>
                  {userProfile && (
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        userProfile.primaryProvider === 'kakao'
                          ? 'bg-[#FEE500] text-[#191919]'
                          : 'bg-zinc-100 border border-zinc-200 text-zinc-800'
                      }`}
                    >
                      {userProfile.providerLabel}
                    </span>
                  )}
                  <span className="text-xs font-medium text-zinc-800">
                    {userEmail || '(이메일 미제공 계정)'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleSwitchAccount()}
                    className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 underline ml-1"
                  >
                    계정 전환
                  </button>
                </div>
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <p className="text-sm font-medium text-zinc-600">
                    현재 보유 잔여 시간:{' '}
                    <strong className="text-xl font-bold text-indigo-600 ml-1">
                      {wallet ? formatRemainingTime(wallet.balanceSeconds) : '0분'}
                    </strong>
                  </p>
                  <button
                    type="button"
                    onClick={() => void reloadWalletAndHistory(true)}
                    disabled={refreshing}
                    title="잔여 시간 및 내역 새로고침"
                    className="px-2 py-1 rounded-lg border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-[11px] font-medium text-zinc-600 transition disabled:opacity-50"
                  >
                    {refreshing ? '동기화 중...' : '↻ 새로고침'}
                  </button>
                </div>
              </div>
              <div className="text-xs text-zinc-500 bg-zinc-50 border border-zinc-200 px-3.5 py-2 rounded-xl">
                유효기간: 결제일로부터 1년 · 기존 잔여 시간과 합산
              </div>
            </div>

            {mismatchInfo?.mismatch && (
              <div className="p-5 rounded-3xl bg-amber-50 border-2 border-amber-300 space-y-3 shadow-sm">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-amber-950">
                      ⚠️ 스튜디오 앱 계정과 다른 소셜 계정으로 로그인되어 있습니다
                    </p>
                    <p className="text-xs text-amber-900 leading-relaxed">
                      스튜디오 계정: <strong>{mismatchInfo.expectedSummary}</strong> / 현재 결제 계정:{' '}
                      <strong>{mismatchInfo.actualSummary}</strong>
                      <br />
                      다른 소셜 계정(카카오 ↔ Google)으로 결제하면 스튜디오에서 잔여 시간이 공유되지 않습니다.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSwitchAccount()}
                    className="shrink-0 px-4 py-2 rounded-xl bg-amber-900 hover:bg-amber-950 text-white text-xs font-semibold transition"
                  >
                    스튜디오와 같은 계정으로 다시 로그인
                  </button>
                </div>
                <label className="flex items-center gap-2 text-xs text-amber-900 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={allowMismatchCheckout}
                    onChange={(e) => setAllowMismatchCheckout(e.target.checked)}
                    className="w-3.5 h-3.5 accent-amber-700"
                  />
                  <span>
                    현재 웹 계정(<strong>{mismatchInfo.actualSummary}</strong>)에 직접 충전하는 것을 확인했습니다.
                  </span>
                </label>
              </div>
            )}

            {walletUnconfigured && (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-800 leading-relaxed">
                현재 연결된 Supabase 프로젝트에 시간권 원장 테이블 마이그레이션이 아직 적용되지 않았습니다.{' '}
                <code className="font-mono">supabase/migrations/20261206000001_talksync_billing_ledger.sql</code> 적용 후 결제가 정상 적립됩니다.
              </div>
            )}

            {/* 이용권 3종 선택 */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {TIME_PASS_PLANS.map((plan) => {
                const selected = plan.id === selectedPlanId;
                return (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={() => setSelectedPlanId(plan.id)}
                    className={`text-left rounded-3xl p-6 border transition-all flex flex-col justify-between ${
                      selected
                        ? 'bg-indigo-50/70 border-indigo-500 ring-2 ring-indigo-500/20 shadow-md'
                        : 'bg-white border-zinc-200 hover:border-zinc-300'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-3">
                        <span className="text-base font-bold text-zinc-900">{plan.hours}시간 이용권</span>
                        {plan.badge && (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-600 text-white">
                            {plan.badge}
                          </span>
                        )}
                      </div>
                      <p className="text-2xl font-extrabold text-zinc-900">
                        {plan.priceKrw.toLocaleString('ko-KR')}원
                      </p>
                      <p className="text-xs text-zinc-500 mt-1">
                        시간당 약 {plan.perHourKrw.toLocaleString('ko-KR')}원 (총 {plan.minutes.toLocaleString('ko-KR')}분)
                      </p>
                      <p className="text-xs text-zinc-600 mt-4 leading-relaxed">{plan.summary}</p>
                    </div>
                    <div className="mt-5 pt-3 border-t border-zinc-200/70 flex items-center justify-between text-xs font-medium">
                      <span className={selected ? 'text-indigo-700' : 'text-zinc-400'}>
                        {selected ? '선택됨' : '선택하기'}
                      </span>
                      <span
                        className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                          selected ? 'border-indigo-600 bg-indigo-600 text-white text-[10px]' : 'border-zinc-300'
                        }`}
                      >
                        {selected ? '✓' : ''}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* 필수 동의 & 결제 버튼 */}
            <div className="bg-white border border-zinc-200 rounded-3xl p-6 space-y-5 shadow-sm">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={agreedTerms}
                  onChange={(e) => setAgreedTerms(e.target.checked)}
                  className="mt-1 w-4 h-4 accent-indigo-600 rounded"
                />
                <span className="text-xs text-zinc-600 leading-relaxed">
                  <strong>[필수]</strong> 실시간 AI 통역을 위한 음성 데이터의 외부 AI 처리(Google Gemini 유료 API · 모델 학습 미사용)와{' '}
                  <Link href="/terms" className="underline text-zinc-800" target="_blank">
                    이용약관
                  </Link>
                  ,{' '}
                  <Link href="/privacy" className="underline text-zinc-800" target="_blank">
                    개인정보처리방침
                  </Link>
                  ,{' '}
                  <Link href="/refund" className="underline text-zinc-800" target="_blank">
                    환불정책(미사용 시 7일 이내 전액 환불)
                  </Link>
                  을 확인하였으며 이에 동의합니다.
                </span>
              </label>

              {!tossClientKey && (
                <div className="p-3.5 rounded-2xl bg-zinc-100 border border-zinc-200 text-xs text-zinc-600">
                  결제 준비 중 — 환경변수 <code className="font-mono">NEXT_PUBLIC_TOSS_CLIENT_KEY</code> 설정 시 토스페이먼츠 카드/간편결제 창이 즉시 활성화됩니다.
                </div>
              )}

              <div className="flex items-center justify-between flex-wrap gap-4 pt-2 border-t border-zinc-100">
                <div>
                  <p className="text-xs text-zinc-400">선택 상품</p>
                  <p className="text-base font-bold text-zinc-900">
                    {selectedPlan.name} · {selectedPlan.priceKrw.toLocaleString('ko-KR')}원
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCheckout()}
                  disabled={paying || !agreedTerms || !tossClientKey || Boolean(mismatchInfo?.mismatch && !allowMismatchCheckout)}
                  className="px-7 py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-zinc-300 text-white text-sm font-semibold transition shadow-lg shadow-indigo-600/20 disabled:shadow-none"
                >
                  {paying ? '토스페이먼츠 결제창 연결 중...' : `${selectedPlan.priceKrw.toLocaleString('ko-KR')}원 결제하기`}
                </button>
              </div>
            </div>

            {/* 최근 결제 · 매출전표 및 시간 이용 내역 */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <section className="bg-white border border-zinc-200 rounded-3xl p-6 shadow-sm">
                <h2 className="text-sm font-bold text-zinc-900 mb-3">🧾 최근 결제 및 매출전표</h2>
                {history.payments.length === 0 ? (
                  <p className="text-xs text-zinc-400 py-4">아직 결제 내역이 없습니다.</p>
                ) : (
                  <ul className="divide-y divide-zinc-100">
                    {history.payments.map((item) => {
                      const planName =
                        TIME_PASS_PLANS.find((p) => p.id === item.planId)?.name ?? item.planId;
                      return (
                        <li key={item.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <p className="font-semibold text-zinc-800 truncate">{planName}</p>
                            <p className="text-[11px] text-zinc-400 mt-0.5">
                              {new Date(item.approvedAt || item.createdAt).toLocaleString('ko-KR')} ·{' '}
                              {PAYMENT_STATUS_LABELS[item.status] ?? item.status}
                            </p>
                          </div>
                          <div className="text-right shrink-0 flex flex-col items-end gap-1">
                            <span className="font-bold text-zinc-900">
                              {item.amountKrw.toLocaleString('ko-KR')}원
                            </span>
                            {item.receiptUrl && (
                              <a
                                href={item.receiptUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[11px] font-medium text-indigo-600 hover:underline"
                              >
                                매출전표 ↗
                              </a>
                            )}
                            {item.status === 'REFUND_PENDING' && (
                              <button
                                type="button"
                                disabled={refundingId === item.id}
                                onClick={() => void handleSelfRefund(item)}
                                className="text-[11px] font-medium text-indigo-600 hover:underline disabled:text-zinc-400 mt-0.5"
                              >
                                {refundingId === item.id ? '확인 중...' : '환불 상태 확인'}
                              </button>
                            )}
                            {item.canSelfRefund && (
                              confirmRefundId === item.id ? (
                                <div className="flex items-center gap-1 mt-1">
                                  <button
                                    type="button"
                                    disabled={refundingId === item.id}
                                    onClick={() => void handleSelfRefund(item)}
                                    className="px-2 py-0.5 rounded-md bg-red-600 hover:bg-red-700 disabled:bg-zinc-300 text-white text-[10px] font-semibold"
                                  >
                                    {refundingId === item.id ? '처리 중...' : '환불 확정'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={refundingId === item.id}
                                    onClick={() => setConfirmRefundId(null)}
                                    className="px-2 py-0.5 rounded-md border border-zinc-200 text-zinc-600 text-[10px] hover:bg-zinc-50"
                                  >
                                    취소
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmRefundId(item.id)}
                                  className="text-[11px] font-medium text-red-600 hover:underline mt-0.5"
                                >
                                  청약철회(전액환불)
                                </button>
                              )
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section className="bg-white border border-zinc-200 rounded-3xl p-6 shadow-sm">
                <h2 className="text-sm font-bold text-zinc-900 mb-3">⏱ 최근 시간 충전 · 차감 원장</h2>
                {history.ledger.length === 0 ? (
                  <p className="text-xs text-zinc-400 py-4">아직 시간 이용 내역이 없습니다.</p>
                ) : (
                  <ul className="divide-y divide-zinc-100">
                    {history.ledger.map((row) => {
                      const isPositive = row.deltaSeconds >= 0;
                      return (
                        <li key={row.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <p className="font-medium text-zinc-800 truncate">
                              {LEDGER_LABELS[row.entryType] ?? row.entryType}
                            </p>
                            <p className="text-[11px] text-zinc-400 mt-0.5">
                              {new Date(row.createdAt).toLocaleString('ko-KR')} · 잔여{' '}
                              {formatRemainingTime(row.balanceAfterSeconds)}
                            </p>
                          </div>
                          <span
                            className={`font-semibold shrink-0 ${
                              isPositive ? 'text-emerald-600' : 'text-zinc-700'
                            }`}
                          >
                            {formatSignedDuration(row.deltaSeconds)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>
          </div>
        )}
      </main>
      <BusinessFooter />
    </div>
  );
}
