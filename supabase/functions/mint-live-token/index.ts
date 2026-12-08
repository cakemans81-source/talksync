import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { resolveServerSecret } from '../_shared/secrets.ts';

const DEFAULT_LIVE_MODEL = 'gemini-3.5-live-translate-preview';

function normalizeLiveModel(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  const stripped = s.startsWith('models/') ? s.slice('models/'.length) : s;
  if (!stripped || stripped === 'gemini-4-live-translate') {
    return DEFAULT_LIVE_MODEL;
  }
  return stripped;
}

type ClaimTokensResult = {
  holdId: string;
  heldSeconds: number;
  expiresAt: string;
  reusedHold: boolean;
  batchId: string;
  remainingBalanceSeconds: number;
  liveModel: string;
};

async function mintSingleGoogleEphemeralToken(
  geminiApiKey: string,
  model: string,
  expireTime: string,
  newSessionExpireTime: string
): Promise<{ ok: true; token: string } | { ok: false; status: number; message: string }> {
  const tokenRes = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': geminiApiKey,
    },
    body: JSON.stringify({
      uses: 1,
      bidiGenerateContentSetup: { model: `models/${model}` },
      expireTime,
      newSessionExpireTime,
    }),
  });

  if (!tokenRes.ok) {
    console.error('[mint-live-token] Google grant failed:', tokenRes.status);
    return {
      ok: false,
      status: tokenRes.status,
      message: '실시간 통역 토큰 발급에 실패했습니다. 잠시 후 다시 시도해 주세요.',
    };
  }

  const tokenJson = (await tokenRes.json().catch(() => ({}))) as { name?: string };
  if (!tokenJson.name) {
    return {
      ok: false,
      status: 502,
      message: '토큰 응답 형식이 올바르지 않습니다.',
    };
  }

  return { ok: true, token: tokenJson.name };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return handleCorsPreflight(req);
  }
  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, req);
  }

  try {
    const authHeader = req.headers.get('Authorization') ?? '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!jwt) {
      return jsonResponse({ ok: false, code: 'UNAUTHORIZED', error: '로그인이 필요합니다.' }, 401, req);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse(
        { ok: false, code: 'SERVER_MISCONFIGURED', error: 'Supabase 서버 환경변수가 누락되었습니다.' },
        500,
        req
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(jwt);
    if (userErr || !userData.user) {
      return jsonResponse(
        { ok: false, code: 'UNAUTHORIZED', error: '유효하지 않은 로그인 세션입니다.' },
        401,
        req
      );
    }

    const geminiApiKey = await resolveServerSecret(supabaseAdmin, serviceRoleKey, 'GEMINI_API_KEY');
    if (!geminiApiKey) {
      return jsonResponse(
        { ok: false, code: 'GEMINI_KEY_MISSING', error: '서버 GEMINI_API_KEY 시크릿이 설정되지 않았습니다.' },
        500,
        req
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      sessionGroupId?: string;
      existingHoldId?: string;
      tokenCount?: number;
    };
    const sessionGroupId =
      typeof body.sessionGroupId === 'string' && body.sessionGroupId.trim()
        ? body.sessionGroupId.trim().slice(0, 128)
        : crypto.randomUUID();
    const existingHoldId =
      typeof body.existingHoldId === 'string' && body.existingHoldId.trim()
        ? body.existingHoldId.trim()
        : '';
    const tokenCount = Math.min(2, Math.max(1, Math.floor(Number(body.tokenCount) || 1)));

    const { data, error } = await supabaseAdmin.rpc('reserve_live_token_batch', {
      p_user_id: userData.user.id, p_group: sessionGroupId,
      p_existing: existingHoldId || null, p_count: tokenCount,
    });
    if (error || !data) {
      const failures: Record<string, [number, string, string]> = {
        MANAGED_DISABLED: [503, 'MANAGED_DISABLED', '관리형 통역이 일시 중지되었습니다.'],
        HOLD_NOT_ACTIVE: [409, 'HOLD_NOT_ACTIVE', '통역 세션이 종료되었습니다. 다시 시작해 주세요.'],
        HOLD_TOKEN_LIMIT_EXCEEDED: [429, 'TOKEN_LIMIT_EXCEEDED', '이 세션에서 발급 가능한 통역 권한을 모두 사용했습니다.'],
        INSUFFICIENT_BALANCE: [402, 'INSUFFICIENT_BALANCE', '보유한 통역 이용 시간이 부족합니다.'],
      };
      const key = error?.message ?? '';
      const [status, code, message] = Object.hasOwn(failures, key)
        ? failures[key]
        : [503, 'HOLD_FAILED', '통역 이용 시간을 확보하지 못했습니다. 잠시 후 다시 시도해 주세요.'];
      return jsonResponse({ ok: false, code, error: message }, status, req);
    }

    const hold = data as ClaimTokensResult;
    const model = normalizeLiveModel(hold.liveModel);
    const deadline = Date.parse(hold.expiresAt);
    const startDeadline = Math.min(deadline, Date.now() + 90_000);
    try {
      if (!Number.isFinite(deadline) || startDeadline <= Date.now()) throw new Error('expired');
      const results = await Promise.all(Array.from({ length: tokenCount }, () =>
        mintSingleGoogleEphemeralToken(geminiApiKey, model, new Date(deadline).toISOString(),
          new Date(startDeadline).toISOString())));
      const tokens = results.flatMap(result => result.ok ? [result.token] : []);
      if (tokens.length !== tokenCount || Date.now() >= startDeadline) throw new Error('not issued');

      // Settlement or an administrative pause can race the external provisioning request.
      const { data: usable, error: confirmError } = await supabaseAdmin.rpc('can_deliver_live_grant', {
        p_hold: hold.holdId, p_user_id: userData.user.id,
      });
      if (confirmError || usable !== true) throw new Error('inactive');
      return jsonResponse({
        ok: true, ephemeralToken: tokens[0], ephemeralTokens: tokens, holdId: hold.holdId,
        heldSeconds: hold.heldSeconds, remainingBalanceSeconds: hold.remainingBalanceSeconds,
        liveModel: model, expiresAt: hold.expiresAt, reusedHold: hold.reusedHold,
      }, 200, req);
    } catch {
      const { error: discardError } = await supabaseAdmin.rpc('discard_live_token_batch', {
        p_user_id: userData.user.id, p_hold: hold.holdId, p_batch: hold.batchId,
      });
      if (discardError) console.error('[mint-live-token] Failed to release undelivered grant');
      return jsonResponse({ ok: false, code: 'TOKEN_MINT_FAILED', error: '통역 권한을 발급하지 못했습니다. 잠시 후 다시 시도해 주세요.' }, 503, req);
    }
  } catch {
    console.error('[mint-live-token] Unexpected provisioning failure');
    return jsonResponse({ ok: false, code: 'INTERNAL_ERROR', error: '요청 처리 중 오류가 발생했습니다.' }, 500, req);
  }
});
