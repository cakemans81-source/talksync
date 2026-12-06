import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import {
  encryptSecret,
  getSecretStatus,
  resolveServerSecret,
} from '../_shared/secrets.ts';

const DEFAULT_LIVE_MODEL = 'gemini-3.5-live-translate-preview';

function normalizeLiveModel(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  const stripped = s.startsWith('models/') ? s.slice('models/'.length) : s;
  if (!stripped || stripped === 'gemini-4-live-translate') {
    return DEFAULT_LIVE_MODEL;
  }
  return stripped;
}

type AdminAction =
  | 'overview'
  | 'save_secrets'
  | 'test_gemini_key'
  | 'update_config'
  | 'adjust_wallet'
  | 'set_admin_role';

function validateGeminiKeyFormat(key: string): string | null {
  if (!key) return 'Gemini API 키를 입력해 주세요.';
  if (/\s/.test(key)) return 'Gemini API 키에 공백이 포함될 수 없습니다.';
  if (!key.startsWith('AIza')) return 'Google AI Studio Gemini API 키는 "AIza"로 시작해야 합니다.';
  if (key.length < 30 || key.length > 128) return 'Gemini API 키 길이가 올바르지 않습니다.';
  return null;
}

function validateTossClientKeyFormat(key: string): string | null {
  if (!key) return null; // 빈 문자열 초기화 허용
  if (/^(test|live)_gck_/.test(key)) {
    return '결제위젯용 키(gck) 대신 "API 개별 연동 키(test_ck_ 또는 live_ck_)"를 입력해 주세요.';
  }
  if (/^(test|live)_(g)?sk_/.test(key)) {
    return '시크릿 키(sk)는 TOSS_SECRET_KEY 입력란에 넣어 주세요.';
  }
  if (!/^(test|live)_ck_[A-Za-z0-9]+$/.test(key)) {
    return '토스 클라이언트 키는 "test_ck_" 또는 "live_ck_"로 시작해야 합니다.';
  }
  return null;
}

function validateTossSecretKeyFormat(key: string): string | null {
  if (!key) return '토스 시크릿 키를 입력해 주세요.';
  if (/^(test|live)_gsk_/.test(key)) {
    return '결제위젯용 시크릿 키(gsk) 대신 "API 개별 연동 키(test_sk_ 또는 live_sk_)"를 입력해 주세요.';
  }
  if (/^(test|live)_(g)?ck_/.test(key)) {
    return '클라이언트 키(ck)는 시크릿 키가 아닙니다. "test_sk_" 또는 "live_sk_"로 시작해야 합니다.';
  }
  if (!/^(test|live)_sk_[A-Za-z0-9]+$/.test(key)) {
    return '토스 시크릿 키는 "test_sk_" 또는 "live_sk_"로 시작해야 합니다.';
  }
  return null;
}

async function probeGeminiAuthTokens(
  geminiApiKey: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  const nowMs = Date.now();
  const expireTime = new Date(nowMs + 120 * 1000).toISOString();
  const newSessionExpireTime = new Date(nowMs + 60 * 1000).toISOString();

  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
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

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return {
        ok: false,
        message: `Google Ephemeral Token 발급 테스트 실패 (HTTP ${res.status}): ${errBody.slice(0, 180)}`,
      };
    }

    const json = (await res.json().catch(() => ({}))) as { name?: string };
    if (!json.name) {
      return {
        ok: false,
        message: 'Google API 응답에 Ephemeral Token name 이 누락되었습니다.',
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Google API 연결 중 네트워크 오류',
    };
  }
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

    const currentUser = userData.user;

    // 2계층 보호: public.admin_users 소속 검증
    const { data: adminRow } = await supabaseAdmin
      .from('admin_users')
      .select('user_id, role')
      .eq('user_id', currentUser.id)
      .maybeSingle();

    if (!adminRow) {
      const { count } = await supabaseAdmin
        .from('admin_users')
        .select('user_id', { count: 'exact', head: true });

      return reply(
        {
          ok: false,
          code: 'NOT_ADMIN',
          error: '관리자 권한이 없는 계정입니다.',
          userId: currentUser.id,
          email: currentUser.email ?? '',
          hasAnyAdmin: (count ?? 0) > 0,
        },
        403
      );
    }

    const isSuperAdmin = String(adminRow.role) === 'super_admin';

    const body = (await req.json().catch(() => ({}))) as {
      action?: AdminAction;
      [key: string]: unknown;
    };
    const action = body.action ?? 'overview';

    // ── 1. overview ────────────────────────────────────────────────
    if (action === 'overview') {
      const search = typeof body.search === 'string' ? body.search.trim().slice(0, 120) : '';
      const page = Math.max(1, Math.floor(Number(body.page) || 1));
      const perPage = Math.min(100, Math.max(1, Math.floor(Number(body.perPage) || 25)));

      const [
        cfgRes,
        geminiStatus,
        tossSecretStatus,
        dashboardRes,
        paymentsRes,
        ledgerRes,
      ] = await Promise.all([
        supabaseAdmin.from('service_config').select('*').eq('id', 1).maybeSingle(),
        getSecretStatus(supabaseAdmin, 'GEMINI_API_KEY'),
        getSecretStatus(supabaseAdmin, 'TOSS_SECRET_KEY'),
        supabaseAdmin.rpc('admin_query_dashboard', {
          p_search: search,
          p_page: page,
          p_per_page: perPage,
        }),
        supabaseAdmin.from('payments').select('*').order('created_at', { ascending: false }).limit(50),
        supabaseAdmin.from('usage_ledger').select('*').order('created_at', { ascending: false }).limit(50),
      ]);

      if (dashboardRes.error) {
        console.error('[admin-console] admin_query_dashboard error:', dashboardRes.error);
        return reply(
          { ok: false, code: 'DASHBOARD_QUERY_FAILED', error: dashboardRes.error.message },
          500
        );
      }

      const dashboard = (dashboardRes.data ?? {}) as {
        stats?: {
          totalUsers?: number;
          totalRevenueKrw?: number;
          totalUsedMinutes?: number;
          activeHoldsCount?: number;
        };
        pagination?: {
          page?: number;
          perPage?: number;
          matchedUsers?: number;
          totalPages?: number;
        };
        users?: unknown[];
      };

      const cfg = (cfgRes.data ?? {}) as Record<string, unknown>;

      return reply({
        ok: true,
        admin: {
          userId: currentUser.id,
          email: currentUser.email ?? '',
          role: String(adminRow.role),
        },
        config: {
          liveModel: normalizeLiveModel(cfg.live_model),
          trialGrantSeconds: Number(cfg.trial_grant_seconds ?? 600),
          holdSeconds: Number(cfg.hold_seconds ?? 300),
          graceMs: Number(cfg.grace_ms ?? 5000),
          managedEnabled: cfg.managed_enabled !== false,
          tossClientKey: String(cfg.toss_client_key ?? ''),
          minDesktopVersion: String(cfg.min_desktop_version ?? '0.2.8'),
          updatedAt: cfg.updated_at ? String(cfg.updated_at) : null,
        },
        secrets: {
          geminiApiKey: geminiStatus,
          tossSecretKey: tossSecretStatus,
        },
        stats: {
          totalUsers: Number(dashboard.stats?.totalUsers ?? 0),
          totalRevenueKrw: Number(dashboard.stats?.totalRevenueKrw ?? 0),
          totalUsedMinutes: Number(dashboard.stats?.totalUsedMinutes ?? 0),
          activeHoldsCount: Number(dashboard.stats?.activeHoldsCount ?? 0),
        },
        pagination: {
          page: Number(dashboard.pagination?.page ?? page),
          perPage: Number(dashboard.pagination?.perPage ?? perPage),
          matchedUsers: Number(dashboard.pagination?.matchedUsers ?? 0),
          totalPages: Number(dashboard.pagination?.totalPages ?? 1),
        },
        users: Array.isArray(dashboard.users) ? dashboard.users : [],
        payments: (paymentsRes.data ?? []).map((p) => ({
          id: p.id,
          userId: p.user_id,
          orderId: p.order_id,
          planId: p.plan_id,
          amountKrw: p.amount_krw,
          creditedSeconds: p.credited_seconds,
          status: p.status,
          method: p.method,
          approvedAt: p.approved_at,
          createdAt: p.created_at,
        })),
        ledger: (ledgerRes.data ?? []).map((l) => ({
          id: l.id,
          userId: l.user_id,
          entryType: l.entry_type,
          deltaSeconds: l.delta_seconds,
          balanceAfterSeconds: l.balance_after_seconds,
          referenceId: l.reference_id,
          metadata: l.metadata,
          createdAt: l.created_at,
        })),
      });
    }

    // ── 2. save_secrets (super_admin 전용) ─────────────────────────
    if (action === 'save_secrets') {
      if (!isSuperAdmin) {
        return reply(
          {
            ok: false,
            code: 'SUPER_ADMIN_REQUIRED',
            error: '서버 API 시크릿 변경은 최고 관리자(super_admin)만 수행할 수 있습니다.',
          },
          403
        );
      }
      const geminiRaw = typeof body.geminiApiKey === 'string' ? body.geminiApiKey.trim() : '';
      const tossSecretRaw = typeof body.tossSecretKey === 'string' ? body.tossSecretKey.trim() : '';
      const hasTossClientKey = typeof body.tossClientKey === 'string';
      const tossClientRaw = hasTossClientKey ? String(body.tossClientKey).trim() : '';

      const updatedItems: string[] = [];

      if (geminiRaw) {
        const formatErr = validateGeminiKeyFormat(geminiRaw);
        if (formatErr) {
          return reply({ ok: false, code: 'INVALID_GEMINI_KEY', error: formatErr }, 400);
        }
        const probe = await probeGeminiAuthTokens(geminiRaw);
        if (!probe.ok) {
          return reply({ ok: false, code: 'GEMINI_PROBE_FAILED', error: probe.message }, 400);
        }
        const encrypted = await encryptSecret(serviceRoleKey, 'GEMINI_API_KEY', geminiRaw);
        const { error } = await supabaseAdmin.from('admin_secrets').upsert(
          {
            key_name: 'GEMINI_API_KEY',
            ciphertext_b64: encrypted.ciphertextB64,
            iv_b64: encrypted.ivB64,
            masked_hint: encrypted.maskedHint,
            updated_by: currentUser.id,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'key_name' }
        );
        if (error) {
          return reply({ ok: false, error: `Gemini 키 저장 실패: ${error.message}` }, 500);
        }
        updatedItems.push('GEMINI_API_KEY');
      }

      if (tossSecretRaw) {
        const formatErr = validateTossSecretKeyFormat(tossSecretRaw);
        if (formatErr) {
          return reply({ ok: false, code: 'INVALID_TOSS_SECRET_KEY', error: formatErr }, 400);
        }
        const encrypted = await encryptSecret(serviceRoleKey, 'TOSS_SECRET_KEY', tossSecretRaw);
        const { error } = await supabaseAdmin.from('admin_secrets').upsert(
          {
            key_name: 'TOSS_SECRET_KEY',
            ciphertext_b64: encrypted.ciphertextB64,
            iv_b64: encrypted.ivB64,
            masked_hint: encrypted.maskedHint,
            updated_by: currentUser.id,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'key_name' }
        );
        if (error) {
          return reply({ ok: false, error: `Toss 시크릿 키 저장 실패: ${error.message}` }, 500);
        }
        updatedItems.push('TOSS_SECRET_KEY');
      }

      if (hasTossClientKey) {
        const formatErr = validateTossClientKeyFormat(tossClientRaw);
        if (formatErr) {
          return reply({ ok: false, code: 'INVALID_TOSS_CLIENT_KEY', error: formatErr }, 400);
        }
        const { error } = await supabaseAdmin
          .from('service_config')
          .update({
            toss_client_key: tossClientRaw,
            updated_at: new Date().toISOString(),
          })
          .eq('id', 1);
        if (error) {
          return reply({ ok: false, error: `Toss 클라이언트 키 저장 실패: ${error.message}` }, 500);
        }
        updatedItems.push('TOSS_CLIENT_KEY');
      }

      if (updatedItems.length === 0) {
        return reply({ ok: false, error: '저장할 키 변경사항이 없습니다.' }, 400);
      }

      return reply({
        ok: true,
        updatedItems,
      });
    }

    // ── 3. test_gemini_key ─────────────────────────────────────────
    if (action === 'test_gemini_key') {
      const activeKey = await resolveServerSecret(supabaseAdmin, serviceRoleKey, 'GEMINI_API_KEY');
      if (!activeKey) {
        return reply(
          { ok: false, code: 'GEMINI_KEY_MISSING', error: '저장된 GEMINI_API_KEY가 없습니다.' },
          400
        );
      }
      const probe = await probeGeminiAuthTokens(activeKey);
      if (!probe.ok) {
        return reply({ ok: false, code: 'GEMINI_PROBE_FAILED', error: probe.message }, 400);
      }
      return reply({
        ok: true,
        message: 'Gemini Live Ephemeral Token 실시간 발급 테스트에 성공했습니다.',
      });
    }

    // ── 4. update_config ───────────────────────────────────────────
    if (action === 'update_config') {
      const liveModel = normalizeLiveModel(body.liveModel);
      const trialGrantSeconds = Math.floor(Number(body.trialGrantSeconds));
      const holdSeconds = Math.floor(Number(body.holdSeconds));
      const graceMs = Math.floor(Number(body.graceMs));
      const managedEnabled = Boolean(body.managedEnabled);
      const minDesktopVersion =
        typeof body.minDesktopVersion === 'string' && body.minDesktopVersion.trim()
          ? body.minDesktopVersion.trim()
          : '0.2.8';

      if (!liveModel || liveModel.length > 120) {
        return reply({ ok: false, error: '유효한 Live 모델명을 입력해 주세요.' }, 400);
      }
      if (!/^\d+\.\d+\.\d+$/.test(minDesktopVersion)) {
        return reply({ ok: false, error: '최소 데스크톱 버전은 x.y.z 형식(예: 0.2.8)이어야 합니다.' }, 400);
      }
      if (!Number.isFinite(trialGrantSeconds) || trialGrantSeconds < 0 || trialGrantSeconds > 36000) {
        return reply({ ok: false, error: '무료 체험 시간은 0~36000초(600분) 사이여야 합니다.' }, 400);
      }
      if (!Number.isFinite(holdSeconds) || holdSeconds < 60 || holdSeconds > 1800) {
        return reply({ ok: false, error: '홀드 단위는 60~1800초(1~30분) 사이여야 합니다.' }, 400);
      }
      if (!Number.isFinite(graceMs) || graceMs < 0 || graceMs > 60000) {
        return reply({ ok: false, error: '무과금 유예 시간은 0~60000ms(60초) 사이여야 합니다.' }, 400);
      }

      const { error } = await supabaseAdmin
        .from('service_config')
        .update({
          live_model: liveModel,
          trial_grant_seconds: trialGrantSeconds,
          hold_seconds: holdSeconds,
          grace_ms: graceMs,
          managed_enabled: managedEnabled,
          min_desktop_version: minDesktopVersion,
          updated_at: new Date().toISOString(),
        })
        .eq('id', 1);

      if (error) {
        return reply({ ok: false, error: error.message }, 500);
      }
      return reply({ ok: true });
    }

    // ── 5. adjust_wallet ───────────────────────────────────────────
    if (action === 'adjust_wallet') {
      const targetUserId = typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
      const deltaMinutes = Math.trunc(Number(body.deltaMinutes));
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 200) : '';

      if (!targetUserId) {
        return reply({ ok: false, error: '대상 회원 ID가 필요합니다.' }, 400);
      }
      if (!Number.isFinite(deltaMinutes) || deltaMinutes === 0 || Math.abs(deltaMinutes) > 10000) {
        return reply({ ok: false, error: '조정 분(minute)은 0이 아닌 -10000~10000 사이 정수여야 합니다.' }, 400);
      }

      const { data, error } = await supabaseAdmin.rpc('admin_adjust_wallet_seconds', {
        p_admin_user_id: currentUser.id,
        p_target_user_id: targetUserId,
        p_delta_seconds: deltaMinutes * 60,
        p_reason: reason || '관리자 콘솔 수동 조정',
      });

      if (error) {
        return reply({ ok: false, error: error.message }, 500);
      }
      return reply({ ok: true, result: data });
    }

    // ── 6. set_admin_role (super_admin 전용) ───────────────────────
    if (action === 'set_admin_role') {
      if (!isSuperAdmin) {
        return reply(
          {
            ok: false,
            code: 'SUPER_ADMIN_REQUIRED',
            error: '관리자 권한 부여 및 해제는 최고 관리자(super_admin)만 수행할 수 있습니다.',
          },
          403
        );
      }
      const targetUserId = typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
      const targetEmail = typeof body.targetEmail === 'string' ? body.targetEmail.trim() : '';
      const makeAdmin = Boolean(body.makeAdmin);

      if (!targetUserId) {
        return reply({ ok: false, error: '대상 회원 ID가 필요합니다.' }, 400);
      }
      if (!makeAdmin && targetUserId === currentUser.id) {
        return reply({ ok: false, error: '현재 로그인한 본인 계정의 관리자 권한은 해제할 수 없습니다.' }, 400);
      }

      if (makeAdmin) {
        const { error } = await supabaseAdmin.from('admin_users').upsert(
          {
            user_id: targetUserId,
            email: targetEmail || null,
            role: 'admin',
          },
          { onConflict: 'user_id' }
        );
        if (error) {
          return reply({ ok: false, error: error.message }, 500);
        }
      } else {
        const { data: targetAdmin } = await supabaseAdmin
          .from('admin_users')
          .select('role')
          .eq('user_id', targetUserId)
          .maybeSingle();

        if (targetAdmin?.role === 'super_admin') {
          return reply(
            {
              ok: false,
              code: 'CANNOT_REVOKE_SUPER_ADMIN',
              error: '최고 관리자(super_admin) 권한은 콘솔에서 해제할 수 없습니다.',
            },
            403
          );
        }

        const { error } = await supabaseAdmin
          .from('admin_users')
          .delete()
          .eq('user_id', targetUserId);
        if (error) {
          return reply({ ok: false, error: error.message }, 500);
        }
      }

      return reply({ ok: true });
    }

    return reply({ ok: false, error: `지원하지 않는 action: ${action}` }, 400);
  } catch (err) {
    console.error('[admin-console] unexpected error:', err);
    return reply({ ok: false, code: 'INTERNAL_ERROR', error: '관리자 요청 처리 중 오류가 발생했습니다.' }, 500);
  }
});
