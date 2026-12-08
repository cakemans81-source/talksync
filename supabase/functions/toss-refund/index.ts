import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { resolveServerSecret } from '../_shared/secrets.ts';
import { reconcileTossRefund } from '../_shared/toss.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REFUND_ERROR_MAP: Record<string, { status: number; message: string }> = {
  REFUND_WINDOW_EXPIRED: {
    status: 400,
    message: '결제 후 7일이 경과하여 자동 청약철회 기간이 지났습니다.',
  },
  ACTIVE_SESSION_EXISTS: {
    status: 409,
    message: '진행 중인 통역 세션을 먼저 종료한 뒤 다시 시도해 주세요.',
  },
  ALREADY_USED: {
    status: 400,
    message: '결제 이후 통역 이용 이력이 있어 자동 전액환불 대상이 아닙니다. 부분 환불은 고객센터로 문의해 주세요.',
  },
  INSUFFICIENT_UNUSED_BALANCE: {
    status: 400,
    message: '충전된 이용 시간이 이미 일부 사용되어 자동 전액환불 대상이 아닙니다.',
  },
  PAYMENT_NOT_REFUNDABLE: {
    status: 400,
    message: '환불 가능한 결제 내역을 찾을 수 없습니다.',
  },
  PAYMENT_NOT_FOUND: {
    status: 404,
    message: '환불 가능한 결제 내역을 찾을 수 없습니다.',
  },
};

type PreparedRefund = {
  status: 'REFUND_PENDING' | 'CANCELED';
  attemptId: string | null;
  canReplay: boolean;
  orderId: string;
  paymentKey: string;
  amountKrw: number;
  debitedSeconds: number;
  balanceSeconds: number;
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return handleCorsPreflight(req);
  }
  const reply = (body: unknown, status = 200) => jsonResponse(body, status, req);
  if (req.method !== 'POST') {
    return reply({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405);
  }

  try {
    const jwt = /^Bearer\s+(\S+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1];
    if (!jwt) {
      return reply({ ok: false, code: 'UNAUTHORIZED', error: '로그인이 필요합니다.' }, 401);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceRoleKey) {
      return reply({ ok: false, code: 'SERVER_MISCONFIGURED', error: '서버 환경변수가 누락되었습니다.' }, 500);
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(jwt);
    if (userErr || !userData.user) {
      return reply({ ok: false, code: 'UNAUTHORIZED', error: '유효하지 않은 로그인 세션입니다.' }, 401);
    }

    const body = (await req.json().catch(() => null)) as { paymentId?: unknown } | null;
    const paymentId = typeof body?.paymentId === 'string' ? body.paymentId.trim() : '';
    if (!UUID_REGEX.test(paymentId)) {
      return reply({ ok: false, code: 'INVALID_PAYMENT_ID', error: '유효한 결제 ID가 아닙니다.' }, 400);
    }

    const tossSecretKey = await resolveServerSecret(supabaseAdmin, serviceRoleKey, 'TOSS_SECRET_KEY');
    if (!tossSecretKey) {
      return reply({ ok: false, code: 'TOSS_KEY_MISSING', error: '결제 시크릿 키가 설정되지 않았습니다.' }, 500);
    }

    const userId = userData.user.id;
    const { data: prepData, error: prepErr } = await supabaseAdmin.rpc('reserve_toss_refund', {
      p_user_id: userId,
      p_payment_id: paymentId,
    });

    if (prepErr) {
      const msg = String(prepErr.message ?? '');
      for (const [code, info] of Object.entries(REFUND_ERROR_MAP)) {
        if (msg.includes(code)) {
          return reply({ ok: false, code, error: info.message }, info.status);
        }
      }
      console.error('[toss-refund] reserve refund failed', prepErr.code);
      return reply({ ok: false, code: 'REFUND_PREPARE_FAILED', error: '환불 가능 여부를 확인하지 못했습니다.' }, 500);
    }

    const prepared = prepData as PreparedRefund;
    const pending = () => reply({ ok: true, status: 'pending' }, 202);
    const completed = (balanceSeconds: number) => reply({
      ok: true,
      status: 'completed',
      orderId: prepared.orderId,
      refundedAmountKrw: prepared.amountKrw,
      debitedSeconds: prepared.debitedSeconds,
      balanceSeconds,
    });
    if (prepared.status === 'CANCELED') return completed(prepared.balanceSeconds);

    const outcome = await reconcileTossRefund(tossSecretKey, prepared, prepared.canReplay);
    if (outcome.status === 'pending') return pending();

    if (outcome.status === 'canceled') {
      const { data, error } = await supabaseAdmin.rpc('apply_verified_toss_payment', {
        p_snapshot: outcome.snapshot,
        p_user_id: userId,
      });
      if (error || data?.status !== 'CANCELED') {
        console.error('[toss-refund] refund reconciliation failed', error?.code);
        return pending();
      }
      return completed(data.balanceSeconds);
    }

    const { data, error } = await supabaseAdmin.rpc('release_rejected_toss_refund', {
      p_user_id: userId,
      p_payment_id: paymentId,
      p_attempt_id: prepared.attemptId,
      p_snapshot: outcome.snapshot,
    });
    if (error) {
      console.error('[toss-refund] refund release failed', error.code);
      return pending();
    }
    if (data === 'CANCELED') {
      // A verified cancellation won the race. A later status check can read
      // the current ledger balance without reporting a stale release.
      return pending();
    }
    if (data !== 'RELEASED') return pending();
    return reply({ ok: false, code: 'TOSS_CANCEL_REJECTED', error: '토스에서 환불을 거절해 이용 시간이 복구되었습니다. 고객센터에 문의해 주세요.' }, 409);
  } catch {
    console.error('[toss-refund] unexpected error');
    return reply({ ok: false, code: 'INTERNAL_ERROR', error: '환불 처리 중 예기치 않은 오류가 발생했습니다.' }, 500);
  }
});
