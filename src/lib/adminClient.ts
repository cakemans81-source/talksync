import { getSupabaseClient } from './supabase';

export type AdminSecretStatus = {
  configured: boolean;
  source: 'vault' | 'env' | 'none';
  maskedHint: string;
  updatedAt: string | null;
};

export type AdminServiceConfig = {
  liveModel: string;
  trialGrantSeconds: number;
  holdSeconds: number;
  graceMs: number;
  managedEnabled: boolean;
  tossClientKey: string;
  minDesktopVersion?: string;
  updatedAt: string | null;
};

export type AdminUserRow = {
  id: string;
  email: string;
  provider: string;
  createdAt: string;
  lastSignInAt: string | null;
  balanceSeconds: number;
  trialGranted: boolean;
  totalPurchasedSeconds: number;
  totalUsedSeconds: number;
  isAdmin: boolean;
  adminRole: string | null;
};

export type AdminPaymentRow = {
  id: string;
  userId: string;
  orderId: string;
  planId: string;
  amountKrw: number;
  creditedSeconds: number;
  status: string;
  method: string | null;
  approvedAt: string | null;
  createdAt: string;
};

export type AdminLedgerRow = {
  id: string;
  userId: string;
  entryType: string;
  deltaSeconds: number;
  balanceAfterSeconds: number;
  referenceId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type AdminPagination = {
  page: number;
  perPage: number;
  matchedUsers: number;
  totalPages: number;
};

export type AdminOverviewResponse = {
  ok: true;
  admin: {
    userId: string;
    email: string;
    role: string;
  };
  config: AdminServiceConfig;
  secrets: {
    geminiApiKey: AdminSecretStatus;
    tossSecretKey: AdminSecretStatus;
  };
  stats: {
    totalUsers: number;
    totalRevenueKrw: number;
    totalUsedMinutes: number;
    activeHoldsCount: number;
  };
  pagination?: AdminPagination;
  users: AdminUserRow[];
  payments: AdminPaymentRow[];
  ledger: AdminLedgerRow[];
};

export type AdminCallError = {
  ok: false;
  code: string;
  error: string;
  userId?: string;
  email?: string;
  hasAnyAdmin?: boolean;
};

async function invokeAdminConsole<T>(
  action: string,
  payload: Record<string, unknown> = {}
): Promise<T | AdminCallError> {
  const supabase = getSupabaseClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) {
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      error: '로그인이 필요합니다.',
    };
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    return {
      ok: false,
      code: 'CLIENT_MISCONFIGURED',
      error: 'Supabase 환경변수가 설정되지 않았습니다.',
    };
  }

  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/admin-console`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
        apikey: anonKey,
      },
      body: JSON.stringify({ action, ...payload }),
    });

    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || json.ok === false) {
      return {
        ok: false,
        code: typeof json.code === 'string' ? json.code : `HTTP_${res.status}`,
        error:
          typeof json.error === 'string'
            ? json.error
            : `요청 실패 (${res.status})`,
        userId: typeof json.userId === 'string' ? json.userId : undefined,
        email: typeof json.email === 'string' ? json.email : undefined,
        hasAnyAdmin: typeof json.hasAnyAdmin === 'boolean' ? json.hasAnyAdmin : undefined,
      };
    }

    return json as T;
  } catch (err) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: err instanceof Error ? err.message : '네트워크 오류가 발생했습니다.',
    };
  }
}

export function fetchAdminOverview(params?: {
  search?: string;
  page?: number;
  perPage?: number;
}) {
  return invokeAdminConsole<AdminOverviewResponse>('overview', params ?? {});
}

export function saveAdminSecrets(params: {
  geminiApiKey?: string;
  tossSecretKey?: string;
  tossClientKey?: string;
}) {
  return invokeAdminConsole<{ ok: true; updatedItems: string[] }>('save_secrets', params);
}

export function testAdminGeminiKey() {
  return invokeAdminConsole<{ ok: true; message: string }>('test_gemini_key');
}

export function updateAdminConfig(params: {
  liveModel: string;
  trialGrantSeconds: number;
  holdSeconds: number;
  graceMs: number;
  managedEnabled: boolean;
  minDesktopVersion?: string;
}) {
  return invokeAdminConsole<{ ok: true }>('update_config', params);
}

export function adjustUserWalletMinutes(params: {
  targetUserId: string;
  deltaMinutes: number;
  reason?: string;
}) {
  return invokeAdminConsole<{
    ok: true;
    result: { userId: string; actualDeltaSeconds: number; balanceSeconds: number };
  }>('adjust_wallet', params);
}

export function setUserAdminRole(params: {
  targetUserId: string;
  targetEmail?: string;
  makeAdmin: boolean;
}) {
  return invokeAdminConsole<{ ok: true }>('set_admin_role', params);
}
