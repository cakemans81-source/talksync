import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { resolveServerSecret } from '../_shared/secrets.ts';

const SUMMARY_MODEL_ID = 'gemini-3.8-flash';
const MAX_PROMPT_LENGTH = 45000;

function extractInteractionText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const record = payload as { output_text?: unknown; steps?: unknown };
  if (typeof record.output_text === 'string' && record.output_text.trim()) {
    return record.output_text.trim();
  }
  if (!Array.isArray(record.steps)) return '';

  const parts: string[] = [];
  let collecting = false;
  for (let i = record.steps.length - 1; i >= 0; i -= 1) {
    const step = record.steps[i] as { type?: unknown; content?: unknown };
    if (!step || typeof step !== 'object') continue;
    if (step.type === 'user_input') {
      if (collecting) break;
      continue;
    }
    if (step.type === 'model_output' && Array.isArray(step.content)) {
      collecting = true;
      for (let j = step.content.length - 1; j >= 0; j -= 1) {
        const part = step.content[j] as { type?: unknown; text?: unknown };
        if (part?.type === 'text' && typeof part.text === 'string' && part.text) {
          parts.push(part.text);
        }
      }
    } else if (collecting) {
      break;
    }
  }
  return parts.reverse().join('').trim();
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

    const body = (await req.json().catch(() => ({}))) as { prompt?: unknown };
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      return jsonResponse({ ok: false, code: 'INVALID_PROMPT', error: '요약할 대본 내용이 없습니다.' }, 400);
    }
    if (prompt.length > MAX_PROMPT_LENGTH) {
      return jsonResponse({ ok: false, code: 'PROMPT_TOO_LONG', error: '요약 요청 길이가 허용 한도를 초과했습니다.' }, 400);
    }

    const geminiApiKey = await resolveServerSecret(supabaseAdmin, serviceRoleKey, 'GEMINI_API_KEY');
    if (!geminiApiKey) {
      return jsonResponse(
        {
          ok: false,
          code: 'GEMINI_KEY_MISSING',
          error: '서버 GEMINI_API_KEY 시크릿이 아직 설정되지 않았습니다.',
        },
        503
      );
    }

    const geminiRes = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': geminiApiKey,
      },
      body: JSON.stringify({
        model: SUMMARY_MODEL_ID,
        input: prompt,
        store: false,
      }),
    });

    if (!geminiRes.ok) {
      const errBody = await geminiRes.text().catch(() => '');
      console.error('[summarize-transcript] Gemini error:', geminiRes.status, errBody.slice(0, 300));
      return jsonResponse(
        {
          ok: false,
          code: 'GEMINI_SUMMARY_FAILED',
          error: `AI 회의록 생성 실패 (HTTP ${geminiRes.status})`,
        },
        502
      );
    }

    const interactionJson = await geminiRes.json().catch(() => ({}));
    const summary = extractInteractionText(interactionJson);
    if (!summary) {
      return jsonResponse(
        { ok: false, code: 'EMPTY_SUMMARY', error: 'AI 요약 결과가 비어 있습니다.' },
        502
      );
    }

    return jsonResponse({
      ok: true,
      summary,
      model: SUMMARY_MODEL_ID,
    });
  } catch (err) {
    console.error('[summarize-transcript] unexpected error:', err);
    return jsonResponse({ ok: false, code: 'INTERNAL_ERROR', error: '요청 처리 중 오류가 발생했습니다.' }, 500);
  }
});
