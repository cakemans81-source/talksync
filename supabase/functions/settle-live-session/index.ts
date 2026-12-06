import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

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
      return jsonResponse({ ok: false, code: 'SERVER_MISCONFIGURED', error: '서버 환경변수가 누락되었습니다.' }, 500);
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(jwt);
    if (userErr || !userData.user) {
      return jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: '유효하지 않은 로그인 세션입니다.' }, 401);
    }

    const body = await req.json().catch(() => ({})) as { holdId?: string; forceFullRefund?: boolean };
    const holdId = typeof body.holdId === 'string' ? body.holdId.trim() : '';
    if (!holdId) {
      return jsonResponse({ ok: false, code: 'INVALID_HOLD_ID', error: '정산할 홀드 ID가 필요합니다.' }, 400);
    }

    const { data, error } = await supabaseAdmin.rpc('settle_live_hold', {
      p_user_id: userData.user.id,
      p_hold_id: holdId,
      p_force_full_refund: Boolean(body.forceFullRefund),
    });

    if (error) {
      if (error.message?.includes('HOLD_NOT_FOUND')) {
        return jsonResponse({ ok: false, code: 'HOLD_NOT_FOUND', error: '정산 대상을 찾을 수 없습니다.' }, 404);
      }
      console.error('[settle-live-session] error:', error.message);
      return jsonResponse({ ok: false, code: 'SETTLE_FAILED', error: '세션 정산 중 오류가 발생했습니다.' }, 500);
    }

    return jsonResponse({
      ok: true,
      ...(data as Record<string, unknown>),
    });
  } catch (err) {
    console.error('[settle-live-session] unexpected error:', err);
    return jsonResponse({ ok: false, code: 'INTERNAL_ERROR', error: '요청 처리 중 오류가 발생했습니다.' }, 500);
  }
});
