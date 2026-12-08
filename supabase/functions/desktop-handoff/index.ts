import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateRandomTicketHex(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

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
      return reply(
        { ok: false, code: 'SERVER_MISCONFIGURED', error: 'Supabase 서버 환경변수가 누락되었습니다.' },
        500
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      ticket?: string;
      challenge?: string;
      verifier?: string;
    };
    const action = typeof body.action === 'string' ? body.action.trim() : '';

    if (action === 'create') {
      const challenge = body.challenge;
      if (typeof challenge !== 'string' || !/^[a-f0-9]{64}$/.test(challenge)) {
        return reply({ ok: false, code: 'DEVICE_CHALLENGE_REQUIRED' }, 400);
      }
      const authHeader = req.headers.get('Authorization') ?? '';
      const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
      if (!jwt) {
        return reply({ ok: false, code: 'UNAUTHORIZED', error: '로그인이 필요합니다.' }, 401);
      }

      const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(jwt);
      if (userErr || !userData.user) {
        return reply(
          { ok: false, code: 'UNAUTHORIZED', error: '유효하지 않은 로그인 세션입니다.' },
          401
        );
      }

      // 만료된 티켓 정리
      await supabaseAdmin
        .from('desktop_auth_handoffs')
        .delete()
        .lte('expires_at', new Date().toISOString());

      const ticket = generateRandomTicketHex();
      const ticketHash = await sha256Hex(ticket);
      const email = userData.user.email?.trim() ?? '';
      const provider = String(userData.user.app_metadata?.provider ?? 'google');

      let tokenHash: string | null = null;
      if (email) {
        const { data: linkData, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
          type: 'magiclink',
          email,
        });
        if (!linkErr && linkData?.user?.id === userData.user.id && linkData.properties?.hashed_token) {
          tokenHash = linkData.properties.hashed_token;
        }
      }

      const expiresAt = new Date(Date.now() + 90_000).toISOString();
      const { error: insertErr } = await supabaseAdmin.from('desktop_auth_handoffs').insert({
        ticket_hash: ticketHash,
        device_challenge: challenge,
        user_id: userData.user.id,
        token_hash: tokenHash,
        provider,
        expires_at: expiresAt,
      });

      if (insertErr) {
        console.error('[desktop-handoff] insert error:', insertErr.message);
        return reply(
          { ok: false, code: 'HANDOFF_CREATE_FAILED', error: '데스크톱 연동 티켓 생성에 실패했습니다.' },
          500
        );
      }

      return reply({
        ok: true,
        ticket,
      });
    }

    if (action === 'consume') {
      const rawTicket = typeof body.ticket === 'string' ? body.ticket.trim() : '';
      if (!/^[0-9a-f]{64}$/i.test(rawTicket)) {
        return reply(
          { ok: false, code: 'INVALID_TICKET', error: '유효하지 않은 로그인 연동 티켓 형식입니다.' },
          400
        );
      }

      const verifier = body.verifier;
      if (typeof verifier !== 'string' || !/^[a-f0-9]{64}$/.test(verifier)) {
        return reply({ ok: false, code: 'DEVICE_VERIFIER_REQUIRED' }, 400);
      }
      const deviceChallenge = await sha256Hex(verifier);
      const ticketHash = await sha256Hex(rawTicket.toLowerCase());
      const { data: row, error: consumeErr } = await supabaseAdmin
        .from('desktop_auth_handoffs')
        .delete()
        .eq('ticket_hash', ticketHash)
        .eq('device_challenge', deviceChallenge)
        .gt('expires_at', new Date().toISOString())
        .select('user_id, token_hash, provider')
        .maybeSingle();

      if (consumeErr) {
        console.error('[desktop-handoff] consume error:', consumeErr.message);
        return reply(
          { ok: false, code: 'HANDOFF_CONSUME_FAILED', error: '로그인 연동 티켓 확인에 실패했습니다.' },
          500
        );
      }

      if (!row) {
        return reply(
          {
            ok: false,
            code: 'INVALID_OR_EXPIRED_TICKET',
            error: '로그인 연동 티켓이 만료되었거나 이미 사용되었습니다. 다시 시도해 주세요.',
          },
          400
        );
      }

      return reply({
        ok: true,
        tokenHash: row.token_hash ?? null,
        provider: String(row.provider ?? 'google'),
      });
    }

    return reply({ ok: false, code: 'INVALID_ACTION', error: '지원하지 않는 요청입니다.' }, 400);
  } catch (err) {
    console.error('[desktop-handoff] unexpected error:', err);
    return reply(
      { ok: false, code: 'INTERNAL_ERROR', error: '요청 처리 중 오류가 발생했습니다.' },
      500
    );
  }
});
