import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { SERVER_TIME_PASS_PLANS } from '../_shared/plans.ts';
import { resolveServerSecret } from '../_shared/secrets.ts';

type ConfirmRequestBody = {
  paymentKey?: string;
  orderId?: string;
  amount?: number;
  planId?: string;
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405);
  }

  try {
    const authHeader = req.headers.get('Authorization') ?? '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!jwt) {
      return jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: '로그인이 필요합니다.' }, 401);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ ok: false, code: 'SERVER_MISCONFIGURED', error: 'Supabase 서버 환경변수가 누락되었습니다.' }, 500);
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(jwt);
    if (userErr || !userData.user) {
      return jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: '유효하지 않은 로그인 세션입니다.' }, 401);
    }

    const tossSecretKey = await resolveServerSecret(supabaseAdmin, serviceRoleKey, 'TOSS_SECRET_KEY');
    if (!tossSecretKey) {
      return jsonResponse({ ok: false, code: 'TOSS_KEY_MISSING', error: '결제 서버 TOSS_SECRET_KEY 시크릿이 설정되지 않았습니다.' }, 500);
    }

    const body = (await req.json().catch(() => ({}))) as ConfirmRequestBody;
    const paymentKey = typeof body.paymentKey === 'string' ? body.paymentKey.trim() : '';
    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    const amount = typeof body.amount === 'number' ? body.amount : Number(body.amount);

    // planId는 요청값 또는 orderId 접두사에서 추출 후 검증
    const planFromOrder = /^TS_(pass_2h|pass_6h|pass_15h)_/.exec(orderId)?.[1] ?? '';
    const planId = (typeof body.planId === 'string' && body.planId.trim()) || planFromOrder;
    const plan = SERVER_TIME_PASS_PLANS[planId];

    if (!paymentKey || !orderId || !plan || !Number.isFinite(amount)) {
      return jsonResponse({ ok: false, code: 'INVALID_REQUEST', error: '결제 승인 요청 파라미터가 올바르지 않습니다.' }, 400);
    }
    if (!orderId.startsWith(`TS_${plan.id}_`)) {
      return jsonResponse({ ok: false, code: 'ORDER_PLAN_MISMATCH', error: '주문번호와 상품 정보가 일치하지 않습니다.' }, 400);
    }
    if (amount !== plan.priceKrw) {
      return jsonResponse({ ok: false, code: 'AMOUNT_MISMATCH', error: '결제 금액이 상품 정가와 일치하지 않습니다.' }, 400);
    }

    // 토스페이먼츠 v1 결제 승인 API 호출
    const basicToken = btoa(`${tossSecretKey}:`);
    const confirmRes = await fetch('https://api.tosspayments.com/v1/payments/confirm', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicToken}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': orderId,
      },
      body: JSON.stringify({
        paymentKey,
        orderId,
        amount: plan.priceKrw,
      }),
    });

    const tossPayload = (await confirmRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (!confirmRes.ok) {
      const code = typeof tossPayload.code === 'string' ? tossPayload.code : 'TOSS_CONFIRM_FAILED';
      const message = typeof tossPayload.message === 'string' ? tossPayload.message : '결제 승인에 실패했습니다.';
      return jsonResponse({ ok: false, code, error: message }, confirmRes.status >= 400 && confirmRes.status < 500 ? 400 : 502);
    }

    if (tossPayload.status !== 'DONE' || tossPayload.totalAmount !== plan.priceKrw) {
      return jsonResponse(
        { ok: false, code: 'INVALID_TOSS_STATUS', error: '결제가 최종 완료(DONE) 상태가 아닙니다.' },
        400
      );
    }

    const { data: creditData, error: creditErr } = await supabaseAdmin.rpc('credit_toss_payment', {
      p_user_id: userData.user.id,
      p_order_id: orderId,
      p_payment_key: paymentKey,
      p_plan_id: plan.id,
      p_amount_krw: plan.priceKrw,
      p_credited_seconds: plan.seconds,
      p_method: typeof tossPayload.method === 'string' ? tossPayload.method : 'CARD',
      p_approved_at: typeof tossPayload.approvedAt === 'string' ? tossPayload.approvedAt : new Date().toISOString(),
      p_raw_response: tossPayload,
    });

    if (creditErr) {
      console.error('[toss-confirm] credit_toss_payment error:', creditErr.message);
      return jsonResponse({ ok: false, code: 'LEDGER_CREDIT_FAILED', error: '결제는 완료되었으나 이용권 적립 중 오류가 발생했습니다. 고객센터로 문의해 주세요.' }, 500);
    }

    return jsonResponse({
      ok: true,
      orderName: plan.name,
      planId: plan.id,
      ...(creditData as Record<string, unknown>),
    });
  } catch (err) {
    console.error('[toss-confirm] unexpected error:', err);
    return jsonResponse({ ok: false, code: 'INTERNAL_ERROR', error: '결제 승인 처리 중 오류가 발생했습니다.' }, 500);
  }
});
