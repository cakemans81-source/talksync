import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { resolveServerSecret } from '../_shared/secrets.ts';
import {
  isValidTossOrderId,
  isValidTossPaymentKey,
  isVerifiedTossSnapshot,
  lookupTossPayment,
} from '../_shared/toss.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return handleCorsPreflight(req);
  const reply = (body: unknown, status = 200) => jsonResponse(body, status, req);
  if (req.method !== 'POST') return reply({ ok: false }, 405);

  try {
    const body = (await req.json().catch(() => null)) as {
      eventType?: unknown;
      data?: { paymentKey?: unknown };
    } | null;
    const paymentKey = typeof body?.data?.paymentKey === 'string' ? body.data.paymentKey : '';
    if (body?.eventType !== 'PAYMENT_STATUS_CHANGED' || !isValidTossPaymentKey(paymentKey)) {
      return reply({ ok: true });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceRoleKey) return reply({ ok: false }, 500);
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const secret = await resolveServerSecret(admin, serviceRoleKey, 'TOSS_SECRET_KEY');
    if (!secret) return reply({ ok: false }, 500);

    // Only the server-to-server Toss lookup can determine the ledger update.
    const verified = await lookupTossPayment(secret, paymentKey);
    if (verified.httpStatus === 404) return reply({ ok: true });
    if (verified.httpStatus < 200 || verified.httpStatus >= 300) {
      console.error('[toss-webhook] lookup failed', verified.httpStatus);
      return reply({ ok: false }, 502);
    }
    const { orderId, totalAmount, status } = verified.payload;
    if (status !== 'DONE' && status !== 'CANCELED') return reply({ ok: true });
    if (typeof orderId !== 'string' || !isValidTossOrderId(orderId) ||
      typeof totalAmount !== 'number' || !Number.isSafeInteger(totalAmount) || totalAmount <= 0 ||
      !isVerifiedTossSnapshot(verified, { orderId, paymentKey, amountKrw: totalAmount }, status)) {
      console.error('[toss-webhook] invalid payment snapshot');
      return reply({ ok: false }, 502);
    }
    const { error } = await admin.rpc('apply_verified_toss_payment', {
      p_snapshot: verified.payload,
      p_user_id: null,
    });
    if (error) {
      console.error('[toss-webhook] ledger reconciliation failed', error.code);
      return reply({ ok: false }, 500);
    }
    return reply({ ok: true });
  } catch {
    console.error('[toss-webhook] unexpected error');
    return reply({ ok: false }, 500);
  }
});
