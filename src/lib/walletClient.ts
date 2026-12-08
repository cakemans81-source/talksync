import type { TimePassPlanId } from './billing';
import {
  buildBillingExpectationQuery,
  getOrCreateTrialDeviceHash,
} from './authSafeguards';
import { PRODUCTION_WEB_URL } from './release';
import { normalizeGeminiLiveTranslateModelId } from './geminiModels';
import { getSupabaseClient } from './supabase';

let cachedAccessToken: string | null = null;

export function syncWalletAccessToken(token: string | null): void {
  cachedAccessToken = token;
}

export type WalletSnapshot = {
  userId: string;
  balanceSeconds: number;
  trialGranted: boolean;
  totalPurchasedSeconds: number;
  totalUsedSeconds: number;
  liveModel: string;
  holdSeconds: number;
  managedEnabled: boolean;
  tossClientKey?: string;
  minDesktopVersion?: string;
  isAdmin?: boolean;
  trialBlockedByGuard?: boolean;
};

export type FetchWalletResult =
  | { status: 'ready'; wallet: WalletSnapshot }
  | { status: 'unauthenticated' }
  | { status: 'unconfigured'; reason: string }
  | { status: 'error'; reason: string };

export type MintLiveTokenResult =
  | {
      ok: true;
      ephemeralToken: string;
      ephemeralTokens?: string[];
      holdId: string;
      heldSeconds: number;
      remainingBalanceSeconds: number;
      liveModel: string;
      expiresAt: string;
      reusedHold?: boolean;
    }
  | {
      ok: false;
      code: string;
      error: string;
    };

export type SettleHoldResult =
  | {
      ok: true;
      holdId: string;
      chargedSeconds: number;
      refundedSeconds: number;
      balanceSeconds: number;
    }
  | {
      ok: false;
      code: string;
      error: string;
    };

export type ConfirmTossPaymentResult =
  | {
      ok: true;
      orderId: string;
      orderName: string;
      planId: TimePassPlanId;
      creditedSeconds: number;
      balanceSeconds: number;
      alreadyProcessed: boolean;
    }
  | {
      ok: false;
      code: string;
      error: string;
    };

type CreateTossOrderResult =
  | { ok: true; orderId: string; orderName: string; amountKrw: number }
  | { ok: false; code: string; error: string };

export async function createTossOrder(planId: TimePassPlanId, expectedUserId: string): Promise<CreateTossOrderResult> {
  const res = await callEdgeFunction<Extract<CreateTossOrderResult, { ok: true }>>('toss-confirm', {
    action: 'create-order',
    planId,
    expectedUserId,
  });
  if (!res.ok) return res;
  const order = res.data;
  if (order.ok !== true || typeof order.orderId !== 'string' || typeof order.orderName !== 'string' ||
    !Number.isSafeInteger(order.amountKrw) || order.amountKrw <= 0) {
    return { ok: false, code: 'ORDER_CREATE_FAILED', error: '결제 주문을 확인하지 못했습니다.' };
  }
  return order;
}

export type PaymentHistoryItem = {
  id: string;
  orderId: string;
  planId: string;
  amountKrw: number;
  creditedSeconds: number;
  status: string;
  method: string | null;
  approvedAt: string | null;
  createdAt: string;
  receiptUrl: string | null;
  canSelfRefund?: boolean;
};

export type LedgerHistoryItem = {
  id: string;
  entryType: string;
  deltaSeconds: number;
  balanceAfterSeconds: number;
  createdAt: string;
};

export type BillingHistoryResult = {
  payments: PaymentHistoryItem[];
  ledger: LedgerHistoryItem[];
};

function isMissingBackendError(code?: string, message?: string): boolean {
  const c = (code ?? '').toUpperCase();
  const m = (message ?? '').toLowerCase();
  return (
    c === 'PGRST202' ||
    c === '42883' ||
    c === '42P01' ||
    m.includes('could not find the function') ||
    m.includes('does not exist')
  );
}

/**
 * 현재 로그인 사용자의 지갑을 조회/초기화(신규 가입 시 10분 무료 체험 자동 지급)합니다.
 * 원격 DB에 아직 마이그레이션이 적용되지 않은 경우 'unconfigured'를 반환해 개발자 BYOK 폴백을 허용합니다.
 */
export async function fetchOrInitWallet(): Promise<FetchWalletResult> {
  try {
    const supabase = getSupabaseClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();

    cachedAccessToken = session?.access_token ?? null;
    if (!session) {
      return { status: 'unauthenticated' };
    }

    const deviceHash = await getOrCreateTrialDeviceHash();
    const { data, error } = await supabase.rpc(
      'ensure_my_wallet',
      deviceHash ? { p_device_hash: deviceHash } : {}
    );
    if (error) {
      if (isMissingBackendError(error.code, error.message)) {
        return { status: 'unconfigured', reason: error.message };
      }
      return { status: 'error', reason: error.message || '지갑 정보를 불러오지 못했습니다.' };
    }

    const payload = data as Partial<WalletSnapshot> | null;
    if (!payload || typeof payload.balanceSeconds !== 'number') {
      return { status: 'error', reason: '지갑 응답 형식이 올바르지 않습니다.' };
    }

    return {
      status: 'ready',
      wallet: {
        userId: String(payload.userId ?? session.user.id),
        balanceSeconds: payload.balanceSeconds,
        trialGranted: Boolean(payload.trialGranted),
        totalPurchasedSeconds: Number(payload.totalPurchasedSeconds ?? 0),
        totalUsedSeconds: Number(payload.totalUsedSeconds ?? 0),
        liveModel: normalizeGeminiLiveTranslateModelId(
          typeof payload.liveModel === 'string' ? payload.liveModel : undefined
        ),
        holdSeconds: Number(payload.holdSeconds ?? 300),
        managedEnabled: payload.managedEnabled !== false,
        tossClientKey: typeof payload.tossClientKey === 'string' ? payload.tossClientKey : '',
        minDesktopVersion:
          typeof payload.minDesktopVersion === 'string' ? payload.minDesktopVersion : undefined,
        isAdmin: Boolean(payload.isAdmin),
        trialBlockedByGuard: Boolean(payload.trialBlockedByGuard),
      },
    };
  } catch (err) {
    return {
      status: 'error',
      reason: err instanceof Error ? err.message : '지갑 조회 중 오류가 발생했습니다.',
    };
  }
}

async function callEdgeFunction<T>(
  functionName: string,
  body: Record<string, unknown>,
  options?: { keepalive?: boolean }
): Promise<{ ok: true; data: T } | { ok: false; code: string; error: string }> {
  const supabase = getSupabaseClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  cachedAccessToken = session?.access_token ?? null;
  if (!session?.access_token) {
    return { ok: false, code: 'UNAUTHORIZED', error: '로그인이 필요합니다.' };
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    return { ok: false, code: 'CLIENT_MISCONFIGURED', error: 'Supabase 환경변수가 설정되지 않았습니다.' };
  }

  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/${functionName}`, {
      method: 'POST',
      keepalive: options?.keepalive,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
        apikey: anonKey,
      },
      body: JSON.stringify(body),
    });

    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || json.ok === false) {
      return {
        ok: false,
        code: typeof json.code === 'string' ? json.code : `HTTP_${res.status}`,
        error:
          typeof json.error === 'string'
            ? json.error
            : `서버 요청 실패 (${res.status})`,
      };
    }

    return { ok: true, data: json as T };
  } catch (err) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: err instanceof Error ? err.message : '네트워크 오류가 발생했습니다.',
    };
  }
}

export async function mintLiveSessionToken(
  input:
    | string
    | {
        sessionGroupId: string;
        existingHoldId?: string;
        tokenCount?: number;
      }
): Promise<MintLiveTokenResult> {
  const payload =
    typeof input === 'string'
      ? { sessionGroupId: input }
      : {
          sessionGroupId: input.sessionGroupId,
          existingHoldId: input.existingHoldId,
          tokenCount: input.tokenCount,
        };

  const res = await callEdgeFunction<{
    ok: true;
    ephemeralToken: string;
    ephemeralTokens?: string[];
    holdId: string;
    heldSeconds: number;
    remainingBalanceSeconds: number;
    liveModel: string;
    expiresAt: string;
    reusedHold?: boolean;
  }>('mint-live-token', payload);

  if (!res.ok) return res;
  return res.data;
}

export async function settleLiveSessionHold(
  holdId: string,
  forceFullRefund = false
): Promise<SettleHoldResult> {
  const res = await callEdgeFunction<{
    ok: true;
    holdId: string;
    chargedSeconds: number;
    refundedSeconds: number;
    balanceSeconds: number;
  }>('settle-live-session', { holdId, forceFullRefund }, { keepalive: true });

  if (!res.ok) return res;
  return res.data;
}

export function settleLiveSessionHoldKeepalive(
  holdId: string,
  forceFullRefund = false
): void {
  const token = cachedAccessToken;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!holdId || !token || !supabaseUrl || !anonKey) return;

  try {
    void fetch(`${supabaseUrl}/functions/v1/settle-live-session`, {
      method: 'POST',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        apikey: anonKey,
      },
      body: JSON.stringify({ holdId, forceFullRefund }),
    }).catch(() => {});
  } catch {
    /* ignore */
  }
}

export async function confirmTossPayment(params: {
  paymentKey: string;
  orderId: string;
  amount: number;
}): Promise<ConfirmTossPaymentResult> {
  const res = await callEdgeFunction<{
    ok: true;
    orderId: string;
    orderName: string;
    planId: TimePassPlanId;
    creditedSeconds: number;
    balanceSeconds: number;
    alreadyProcessed: boolean;
  }>('toss-confirm', {
    paymentKey: params.paymentKey,
    orderId: params.orderId,
    amount: params.amount,
  });

  if (!res.ok) return res;
  return res.data;
}

export function getWebBillingUrl(
  isElectron: boolean,
  hint?: { userId?: string; email?: string; provider?: string }
): string {
  const query = buildBillingExpectationQuery({
    isElectron,
    userId: hint?.userId,
    email: hint?.email,
    provider: hint?.provider,
  });
  const configuredOrigin = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, '');
  if (configuredOrigin) {
    return `${configuredOrigin}/billing${query}`;
  }
  if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
    return `${window.location.origin}/billing${query}`;
  }
  return `${PRODUCTION_WEB_URL}/billing${query}`;
}

function extractReceiptUrl(rawResponse: unknown): string | null {
  if (!rawResponse || typeof rawResponse !== 'object') return null;
  const receipt = (rawResponse as { receipt?: unknown }).receipt;
  if (!receipt || typeof receipt !== 'object') return null;
  const url = (receipt as { url?: unknown }).url;
  return typeof url === 'string' && url.startsWith('https://') ? url : null;
}

export async function fetchMyBillingHistory(limit = 10): Promise<BillingHistoryResult> {
  try {
    const supabase = getSupabaseClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session?.user) {
      return { payments: [], ledger: [] };
    }

    const [{ data: paymentsData }, { data: ledgerData }, { data: walletRow }, { data: holdsData }] =
      await Promise.all([
        supabase
          .from('payments')
          .select(
            'id, order_id, plan_id, amount_krw, credited_seconds, status, method, approved_at, created_at, raw_response'
          )
          .order('created_at', { ascending: false })
          .limit(limit),
        supabase
          .from('usage_ledger')
          .select('id, entry_type, delta_seconds, balance_after_seconds, created_at')
          .order('created_at', { ascending: false })
          .limit(limit),
        supabase
          .from('wallets')
          .select('balance_seconds')
          .eq('user_id', session.user.id)
          .maybeSingle(),
        supabase
          .from('live_session_holds')
          .select('started_at, status, charged_seconds')
          .eq('user_id', session.user.id)
          .order('started_at', { ascending: false })
          .limit(50),
      ]);

    const walletBalance = Number(walletRow?.balance_seconds ?? 0);
    const holdRows = Array.isArray(holdsData)
      ? (holdsData as Array<Record<string, unknown>>)
      : [];
    const hasActiveHold = holdRows.some((h) => String(h.status ?? '') === 'held');
    const nowMs = Date.now();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

    const payments: PaymentHistoryItem[] = Array.isArray(paymentsData)
      ? paymentsData.map((row: Record<string, unknown>) => {
          const status = String(row.status ?? '');
          const creditedSeconds = Number(row.credited_seconds ?? 0);
          const approvedAt = typeof row.approved_at === 'string' ? row.approved_at : null;
          const createdAt = String(row.created_at ?? '');
          const paidAtMs = Date.parse(approvedAt || createdAt);
          const within7Days =
            Number.isFinite(paidAtMs) && nowMs - paidAtMs >= 0 && nowMs - paidAtMs <= sevenDaysMs;
          const usedAfterPayment =
            Number.isFinite(paidAtMs) &&
            holdRows.some((h) => {
              const charged = Number(h.charged_seconds ?? 0);
              const startedMs = Date.parse(String(h.started_at ?? ''));
              return charged > 0 && Number.isFinite(startedMs) && startedMs >= paidAtMs;
            });

          return {
            id: String(row.id ?? ''),
            orderId: String(row.order_id ?? ''),
            planId: String(row.plan_id ?? ''),
            amountKrw: Number(row.amount_krw ?? 0),
            creditedSeconds,
            status,
            method: typeof row.method === 'string' ? row.method : null,
            approvedAt,
            createdAt,
            receiptUrl: extractReceiptUrl(row.raw_response),
            canSelfRefund:
              status === 'DONE' &&
              within7Days &&
              !hasActiveHold &&
              !usedAfterPayment &&
              walletBalance >= creditedSeconds,
          };
        })
      : [];

    const ledger: LedgerHistoryItem[] = Array.isArray(ledgerData)
      ? ledgerData.map((row: Record<string, unknown>) => ({
          id: String(row.id ?? ''),
          entryType: String(row.entry_type ?? ''),
          deltaSeconds: Number(row.delta_seconds ?? 0),
          balanceAfterSeconds: Number(row.balance_after_seconds ?? 0),
          createdAt: String(row.created_at ?? ''),
        }))
      : [];

    return { payments, ledger };
  } catch {
    return { payments: [], ledger: [] };
  }
}

type SelfRefundResult =
  | {
      ok: true;
      status: 'completed';
      orderId: string;
      refundedAmountKrw: number;
      debitedSeconds: number;
      balanceSeconds: number;
    }
  | { ok: true; status: 'pending' }
  | { ok: false; code: string; error: string };

export async function requestSelfRefund(paymentId: string): Promise<SelfRefundResult> {
  const res = await callEdgeFunction<Extract<SelfRefundResult, { ok: true }>>('toss-refund', { paymentId });
  if (!res.ok) return res;
  const refund = res.data;
  if (refund.ok === true && refund.status === 'completed' && typeof refund.refundedAmountKrw === 'number') {
    return refund;
  }
  return { ok: true, status: 'pending' };
}
