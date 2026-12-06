import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { resolveServerSecret } from '../_shared/secrets.ts';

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
  paymentId: string;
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
    const authHeader = req.headers.get('Authorization') ?? '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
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

    const body = (await req.json().catch(() => ({}))) as { paymentId?: unknown };
    const paymentId = typeof body.paymentId === 'string' ? body.paymentId.trim() : '';
    if (!UUID_REGEX.test(paymentId)) {
      return reply({ ok: false, code: 'INVALID_PAYMENT_ID', error: '유효한 결제 ID가 아닙니다.' }, 400);
    }

    const tossSecretKey = await resolveServerSecret(supabaseAdmin, serviceRoleKey, 'TOSS_SECRET_KEY');
    if (!tossSecretKey) {
      return reply({ ok: false, code: 'TOSS_KEY_MISSING', error: '결제 시크릿 키가 설정되지 않았습니다.' }, 500);
    }

    const { data: prepData, error: prepErr } = await supabaseAdmin.rpc('prepare_self_refund_payment', {
      p_user_id: userData.user.id,
      p_payment_id: paymentId,
    });

    if (prepErr) {
      const msg = String(prepErr.message ?? '');
      for (const [code, info] of Object.entries(REFUND_ERROR_MAP)) {
        if (msg.includes(code)) {
          return reply({ ok: false, code, error: info.message }, info.status);
        }
      }
      console.error('[toss-refund] prepare_self_refund_payment failed:', msg);
      return reply({ ok: false, code: 'REFUND_PREPARE_FAILED', error: '환불 가능 여부를 확인하지 못했습니다.' }, 500);
    }

    const prepared = prepData as PreparedRefund;
    const basicToken = btoa(`${tossSecretKey}:`);

    let cancelJson: Record<string, unknown> = {};
    let cancelOk = false;
    try {
      const cancelRes = await fetch(
        `https://api.tosspayments.com/v1/payments/${encodeURIComponent(prepared.paymentKey)}/cancel`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basicToken}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': `self-refund-${prepared.orderId}`,
          },
          body: JSON.stringify({
            cancelReason: '고객 미사용 7일 이내 청약철회(전액환불)',
          }),
        }
      );
      cancelJson = (await cancelRes.json().catch(() => ({}))) as Record<string, unknown>;
      cancelOk = cancelRes.ok || cancelJson.code === 'ALREADY_CANCELED_PAYMENT';
    } catch (err) {
      console.error('[toss-refund] Toss API request error:', err);
      cancelOk = false;
    }

    if (!cancelOk) {
      await supabaseAdmin.rpc('rollback_self_refund_payment', {
        p_payment_id: paymentId,
      });
      const tossErrMsg =
        typeof cancelJson.message === 'string' && cancelJson.message.trim()
          ? cancelJson.message.trim()
          : '토스페이먼츠 결제 취소에 실패해 원복되었습니다. 잠시 후 다시 시도해 주세요.';
      return reply({ ok: false, code: 'TOSS_CANCEL_FAILED', error: tossErrMsg }, 502);
    }

    await supabaseAdmin.rpc('finalize_self_refund_payment', {
      p_payment_id: paymentId,
      p_raw_response: cancelJson,
    });

    return reply({
      ok: true,
      orderId: prepared.orderId,
      refundedAmountKrw: prepared.amountKrw,
      debitedSeconds: prepared.debitedSeconds,
      balanceSeconds: prepared.balanceSeconds,
    });
  } catch (err) {
    console.error('[toss-refund] unexpected error:', err);
    return reply({ ok: false, code: 'INTERNAL_ERROR', error: '환불 처리 중 예기치 않은 오류가 발생했습니다.' }, 500);
  }
});
