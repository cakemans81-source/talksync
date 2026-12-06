import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { resolveServerSecret } from '../_shared/secrets.ts';

type TossWebhookBody = {
  eventType?: string;
  data?: {
    paymentKey?: string;
    orderId?: string;
    status?: string;
  };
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
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceRoleKey) {
      return reply({ ok: false, error: 'SERVER_MISCONFIGURED' }, 500);
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const tossSecretKey = await resolveServerSecret(supabaseAdmin, serviceRoleKey, 'TOSS_SECRET_KEY');
    if (!tossSecretKey) {
      return reply({ ok: false, error: 'TOSS_KEY_MISSING' }, 500);
    }

    const body = (await req.json().catch(() => ({}))) as TossWebhookBody;
    const paymentKey = body.data?.paymentKey?.trim();
    if (!paymentKey) {
      return reply({ ok: true, ignored: true });
    }

    // 위변조 방지를 위해 반드시 토스페이먼츠 조회 API로 원장 상태 직접 검증
    const basicToken = btoa(`${tossSecretKey}:`);
    const verifyRes = await fetch(
      `https://api.tosspayments.com/v1/payments/${encodeURIComponent(paymentKey)}`,
      {
        headers: {
          Authorization: `Basic ${basicToken}`,
        },
      }
    );

    if (!verifyRes.ok) {
      console.error('[toss-webhook] verify payment failed:', verifyRes.status);
      return reply({ ok: false, error: 'VERIFY_FAILED' }, 502);
    }

    const verifiedPayment = (await verifyRes.json()) as Record<string, unknown>;
    const status = typeof verifiedPayment.status === 'string' ? verifiedPayment.status : '';

    if (status === 'CANCELED') {
      const { data, error } = await supabaseAdmin.rpc('cancel_toss_payment', {
        p_payment_key: paymentKey,
        p_raw_response: verifiedPayment,
      });
      if (error) {
        console.error('[toss-webhook] cancel_toss_payment error:', error.message);
        return reply({ ok: false, error: 'CANCEL_LEDGER_FAILED' }, 500);
      }
      return reply({ ok: true, handled: 'CANCELED', result: data });
    }

    return reply({ ok: true, status });
  } catch (err) {
    console.error('[toss-webhook] unexpected error:', err);
    return reply({ ok: false, error: 'INTERNAL_ERROR' }, 500);
  }
});
