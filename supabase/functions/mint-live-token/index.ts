import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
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

type HoldRpcResult = {
  holdId: string;
  heldSeconds: number;
  remainingBalanceSeconds: number;
  expireSeconds: number;
  expiresAt: string;
  liveModel: string;
};

async function mintSingleGoogleEphemeralToken(
  geminiApiKey: string,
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
      expireTime,
      newSessionExpireTime,
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => '');
    console.error('[mint-live-token] Gemini auth_tokens error:', tokenRes.status, errText);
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

    const geminiApiKey = await resolveServerSecret(supabaseAdmin, serviceRoleKey, 'GEMINI_API_KEY');
    if (!geminiApiKey) {
      return jsonResponse({ ok: false, code: 'GEMINI_KEY_MISSING', error: '서버 GEMINI_API_KEY 시크릿이 설정되지 않았습니다.' }, 500);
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

    // 0. 기존 활성 홀드 공유 시도 (Rx + Tx 듀얼 채널 사용 시 시간 중복 차감 방지)
    if (existingHoldId) {
      const { data: existingHold } = await supabaseAdmin
        .from('live_session_holds')
        .select('id, held_seconds, expires_at, status')
        .eq('id', existingHoldId)
        .eq('user_id', userData.user.id)
        .maybeSingle();

      const nowMs = Date.now();
      const expiresAtMs = existingHold?.expires_at ? Date.parse(existingHold.expires_at) : 0;

      if (existingHold && existingHold.status === 'held' && expiresAtMs - nowMs >= 20_000) {
        const [{ data: cfg }, { data: walletRow }] = await Promise.all([
          supabaseAdmin.from('service_config').select('live_model').eq('id', 1).maybeSingle(),
          supabaseAdmin.from('wallets').select('balance_seconds').eq('user_id', userData.user.id).maybeSingle(),
        ]);

        const expireTime = new Date(expiresAtMs).toISOString();
        const newSessionExpireTime = new Date(
          Math.min(expiresAtMs - 5_000, nowMs + 90_000)
        ).toISOString();

        const mintedResults = await Promise.all(
          Array.from({ length: tokenCount }, () =>
            mintSingleGoogleEphemeralToken(geminiApiKey, expireTime, newSessionExpireTime)
          )
        );
        const failed = mintedResults.find((r) => !r.ok);
        if (failed && !failed.ok) {
          return jsonResponse({ ok: false, code: 'TOKEN_MINT_FAILED', error: failed.message }, 502);
        }

        const tokens = mintedResults
          .filter((r): r is { ok: true; token: string } => r.ok)
          .map((r) => r.token);

        return jsonResponse({
          ok: true,
          ephemeralToken: tokens[0],
          ephemeralTokens: tokens,
          holdId: existingHold.id,
          heldSeconds: existingHold.held_seconds,
          remainingBalanceSeconds: Number(walletRow?.balance_seconds ?? 0),
          liveModel: normalizeLiveModel(cfg?.live_model),
          expiresAt: existingHold.expires_at,
          reusedHold: true,
        });
      }
    }

    // 1. 지갑에서 5분(또는 잔여 분 단위) 홀드 신규 선점
    const { data: holdData, error: holdErr } = await supabaseAdmin.rpc('acquire_live_hold', {
      p_user_id: userData.user.id,
      p_session_group_id: sessionGroupId,
    });

    if (holdErr) {
      if (holdErr.message?.includes('INSUFFICIENT_BALANCE')) {
        return jsonResponse(
          { ok: false, code: 'INSUFFICIENT_BALANCE', error: '보유한 통역 이용 시간이 부족합니다.' },
          402
        );
      }
      console.error('[mint-live-token] acquire_live_hold error:', holdErr.message);
      return jsonResponse({ ok: false, code: 'HOLD_FAILED', error: '이용권 홀드 처리에 실패했습니다.' }, 500);
    }

    const hold = holdData as HoldRpcResult;

    // 2. Gemini Ephemeral Token 발급 (1개 또는 2개; 실패 시 즉시 전액 환불)
    const nowMs = Date.now();
    const expireTime = new Date(nowMs + hold.expireSeconds * 1000).toISOString();
    const newSessionExpireTime = new Date(nowMs + 90 * 1000).toISOString();

    const mintedResults = await Promise.all(
      Array.from({ length: tokenCount }, () =>
        mintSingleGoogleEphemeralToken(geminiApiKey, expireTime, newSessionExpireTime)
      )
    );
    const failed = mintedResults.find((r) => !r.ok);
    if (failed && !failed.ok) {
      await supabaseAdmin.rpc('settle_live_hold', {
        p_user_id: userData.user.id,
        p_hold_id: hold.holdId,
        p_force_full_refund: true,
      });

      return jsonResponse(
        { ok: false, code: 'TOKEN_MINT_FAILED', error: failed.message },
        502
      );
    }

    const tokens = mintedResults
      .filter((r): r is { ok: true; token: string } => r.ok)
      .map((r) => r.token);

    return jsonResponse({
      ok: true,
      ephemeralToken: tokens[0],
      ephemeralTokens: tokens,
      holdId: hold.holdId,
      heldSeconds: hold.heldSeconds,
      remainingBalanceSeconds: hold.remainingBalanceSeconds,
      liveModel: normalizeLiveModel(hold.liveModel),
      expiresAt: hold.expiresAt,
      reusedHold: false,
    });
  } catch (err) {
    console.error('[mint-live-token] unexpected error:', err);
    return jsonResponse({ ok: false, code: 'INTERNAL_ERROR', error: '요청 처리 중 오류가 발생했습니다.' }, 500);
  }
});
