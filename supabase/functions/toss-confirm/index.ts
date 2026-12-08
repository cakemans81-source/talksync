import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { SERVER_TIME_PASS_PLANS } from '../_shared/plans.ts';
import { resolveServerSecret } from '../_shared/secrets.ts';
import {
  approveTossPayment,
  isValidTossOrderId,
  isValidTossPaymentKey,
  isVerifiedTossSnapshot,
  lookupTossPayment,
} from '../_shared/toss.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return handleCorsPreflight(req);
  const reply = (body: unknown, status = 200) => jsonResponse(body, status, req);
  if (req.method !== 'POST') return reply({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405);

  try {
    const jwt = /^Bearer\s+(\S+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1];
    if (!jwt) return reply({ ok: false, code: 'UNAUTHORIZED', error: '로그인이 필요합니다.' }, 401);

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceRoleKey) {
      return reply({ ok: false, code: 'SERVER_MISCONFIGURED', error: '결제 서버 설정을 확인해 주세요.' }, 500);
    }
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: auth, error: authError } = await admin.auth.getUser(jwt);
    if (authError || !auth.user) {
      return reply({ ok: false, code: 'UNAUTHORIZED', error: '유효하지 않은 로그인 세션입니다.' }, 401);
    }

    const userId = auth.user.id;
    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (body?.action === 'create-order') {
      if (body.expectedUserId !== userId) {
        return reply({ ok: false, code: 'ACCOUNT_CHANGED', error: '로그인 계정이 변경되었습니다. 결제 페이지를 새로고침해 주세요.' }, 409);
      }
      const planId = typeof body.planId === 'string' ? body.planId : '';
      if (!Object.hasOwn(SERVER_TIME_PASS_PLANS, planId)) {
        return reply({ ok: false, code: 'INVALID_PLAN', error: '유효하지 않은 상품입니다.' }, 400);
      }
      const plan = SERVER_TIME_PASS_PLANS[planId];
      const { data: order, error } = await admin.from('toss_checkout_orders').insert({
        user_id: userId,
        plan_id: plan.id,
        order_name: plan.name,
        amount_krw: plan.priceKrw,
        credited_seconds: plan.seconds,
      }).select('order_id').single();
      if (error || !order) {
        console.error('[toss-confirm] create order failed', error?.code);
        return reply({ ok: false, code: 'ORDER_CREATE_FAILED', error: '결제 주문을 만들지 못했습니다.' }, 500);
      }
      return reply({ ok: true, orderId: order.order_id, orderName: plan.name, amountKrw: plan.priceKrw });
    }

    const paymentKey = typeof body?.paymentKey === 'string' ? body.paymentKey : '';
    const orderId = typeof body?.orderId === 'string' ? body.orderId : '';
    const amount = body?.amount;
    if (!isValidTossPaymentKey(paymentKey) || !isValidTossOrderId(orderId) ||
      typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) {
      return reply({ ok: false, code: 'INVALID_REQUEST', error: '결제 승인 요청 파라미터가 올바르지 않습니다.' }, 400);
    }

    const wrongOrder = () => reply({
      ok: false, code: 'PAYMENT_ORDER_NOT_FOUND', error: '로그인한 계정의 결제 주문을 찾을 수 없습니다. 결제를 시작한 계정을 확인해 주세요.',
    }, 404);
    const { data: order, error: orderError } = await admin.from('toss_checkout_orders')
      .select('amount_krw').eq('order_id', orderId).eq('user_id', userId).maybeSingle();
    if (orderError) throw orderError;

    // Existing payments can be replayed only by their original owner, and
    // legacy orders without a payment record cannot claim an owner.
    const { data: paid, error: paidError } = await admin.from('payments')
      .select('amount_krw, payment_key').eq('order_id', orderId).eq('user_id', userId).maybeSingle();
    if (paidError) throw paidError;
    if ((!order && !paid) || (paid && paid.payment_key !== paymentKey)) return wrongOrder();

    const amountKrw = order?.amount_krw ?? paid?.amount_krw;
    if (amountKrw !== amount) {
      return reply({ ok: false, code: 'AMOUNT_MISMATCH', error: '결제 금액이 주문 정보와 일치하지 않습니다.' }, 400);
    }
    const secret = await resolveServerSecret(admin, serviceRoleKey, 'TOSS_SECRET_KEY');
    if (!secret) {
      return reply({ ok: false, code: 'TOSS_KEY_MISSING', error: '결제 서버 설정을 확인해 주세요.' }, 500);
    }

    const identity = { orderId, paymentKey, amountKrw };
    let result = paid ? await lookupTossPayment(secret, paymentKey) : await approveTossPayment(secret, identity);
    if (!paid && !isVerifiedTossSnapshot(result, identity, 'DONE')) {
      result = await lookupTossPayment(secret, paymentKey);
    }
    if (!isVerifiedTossSnapshot(result, identity, 'DONE') && !isVerifiedTossSnapshot(result, identity, 'CANCELED')) {
      return reply({
        ok: false, code: 'TOSS_CONFIRM_UNVERIFIED',
        error: '결제 승인 상태를 확인하지 못했습니다. 이 페이지에서 다시 확인하거나 고객센터에 문의해 주세요.',
      }, 502);
    }

    const { data, error } = await admin.rpc('apply_verified_toss_payment', {
      p_snapshot: result.payload,
      p_user_id: userId,
    });
    if (error) {
      console.error('[toss-confirm] ledger reconciliation failed', error.code);
      return reply({
        ok: false, code: 'LEDGER_CREDIT_FAILED',
        error: '이용권 적립 상태를 확인하지 못했습니다. 이 페이지에서 다시 확인하거나 고객센터에 문의해 주세요.',
      }, 500);
    }
    if (!data?.found) return wrongOrder();
    if (data.status !== 'DONE') {
      return reply({ ok: false, code: 'PAYMENT_NOT_COMPLETED', error: '결제가 취소되었거나 환불을 확인 중입니다.' }, 409);
    }

    return reply({
      ok: true, orderId: data.orderId, planId: data.planId,
      orderName: data.orderName ?? SERVER_TIME_PASS_PLANS[data.planId]?.name ?? 'TalkSync 시간 이용권',
      creditedSeconds: data.creditedSeconds, balanceSeconds: data.balanceSeconds,
      alreadyProcessed: data.alreadyProcessed,
    });
  } catch {
    console.error('[toss-confirm] unexpected error');
    return reply({ ok: false, code: 'INTERNAL_ERROR', error: '결제 승인 처리 중 오류가 발생했습니다.' }, 500);
  }
});
