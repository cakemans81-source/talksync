/**
 * authSafeguards.ts — 카카오 / Google 다중 소셜 계정 안전장치 유틸리티
 *
 * CommonJS 단위 테스트(`authSafeguards.test.mjs`) 호환을 위해 경로 별칭(@/) 없이 작성합니다.
 */

export type SocialProviderId = 'kakao' | 'google' | 'email';

export type UserAuthProfile = {
  userId: string;
  email: string;
  primaryProvider: SocialProviderId;
  providerLabel: string;
  linkedProviders: string[];
};

const DEVICE_STORAGE_KEY = 'talksync_trial_device_v1';

const PROVIDER_LABELS: Record<string, string> = {
  kakao: '카카오',
  google: 'Google',
  email: '이메일',
};

export function formatProviderLabel(rawProvider: string | null | undefined): string {
  const key = String(rawProvider ?? '').trim().toLowerCase();
  if (!key) return '계정';
  return PROVIDER_LABELS[key] ?? key;
}

function normalizeProviderId(rawProvider: string | null | undefined): SocialProviderId {
  const key = String(rawProvider ?? '').trim().toLowerCase();
  if (key === 'kakao') return 'kakao';
  if (key === 'google') return 'google';
  return 'email';
}

function fallbackHexHash(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seed.length; i += 1) {
    const c = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  const part = `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
  return (part + part).slice(0, 32);
}

/**
 * 기기별 무료 체험 중복 수령 방지를 위한 SHA-256 디바이스 식별 해시 생성/조회.
 * 원시 기기 ID는 저장하지 않고 SHA-256 단방향 해시만 반환한다.
 */
export async function getOrCreateTrialDeviceHash(): Promise<string> {
  if (typeof window === 'undefined') return '';

  let seed = '';
  try {
    seed = window.localStorage.getItem(DEVICE_STORAGE_KEY) ?? '';
    if (!seed) {
      seed =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `tsdev-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      window.localStorage.setItem(DEVICE_STORAGE_KEY, seed);
    }
  } catch {
    return '';
  }

  if (!seed) return '';

  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      const bytes = new TextEncoder().encode(`talksync-device-v1:${seed}`);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // subtle crypto 불가 환경에서는 결정론적 32자 16진수 폴백
  }

  return fallbackHexHash(seed);
}

/**
 * Supabase User 객체에서 주 로그인 수단, 이메일, 연결된 소셜 계정 목록 추출.
 */
export function extractUserAuthProfile(user: unknown): UserAuthProfile | null {
  if (!user || typeof user !== 'object') return null;
  const record = user as {
    id?: unknown;
    email?: unknown;
    app_metadata?: { provider?: unknown; providers?: unknown };
    identities?: Array<{ provider?: unknown }>;
  };

  const userId = typeof record.id === 'string' ? record.id.trim() : '';
  if (!userId) return null;

  const email = typeof record.email === 'string' ? record.email.trim() : '';
  const rawProviders: string[] = [];

  if (typeof record.app_metadata?.provider === 'string' && record.app_metadata.provider.trim()) {
    rawProviders.push(record.app_metadata.provider.trim().toLowerCase());
  }
  if (Array.isArray(record.app_metadata?.providers)) {
    for (const p of record.app_metadata.providers) {
      if (typeof p === 'string' && p.trim()) {
        rawProviders.push(p.trim().toLowerCase());
      }
    }
  }
  if (Array.isArray(record.identities)) {
    for (const idItem of record.identities) {
      if (typeof idItem?.provider === 'string' && idItem.provider.trim()) {
        rawProviders.push(idItem.provider.trim().toLowerCase());
      }
    }
  }

  const uniqueLabels: string[] = [];
  for (const p of rawProviders) {
    const label = formatProviderLabel(p);
    if (!uniqueLabels.includes(label)) {
      uniqueLabels.push(label);
    }
  }

  const primaryProvider = normalizeProviderId(rawProviders[0]);
  const providerLabel = formatProviderLabel(primaryProvider);

  return {
    userId,
    email,
    primaryProvider,
    providerLabel,
    linkedProviders: uniqueLabels.length > 0 ? uniqueLabels : [providerLabel],
  };
}

export function buildBillingExpectationQuery(opts: {
  isElectron: boolean;
  userId?: string;
  email?: string;
  provider?: string;
}): string {
  const params = new URLSearchParams();
  if (opts.isElectron) {
    params.set('from', 'desktop');
  }
  if (opts.userId?.trim()) {
    params.set('expect_uid', opts.userId.trim().slice(0, 8));
  }
  if (opts.provider?.trim()) {
    params.set('expect_provider', opts.provider.trim().toLowerCase());
  }
  if (opts.email?.trim()) {
    params.set('expect_email', opts.email.trim());
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

function summarizeAccount(provider?: string | null, email?: string | null): string {
  const label = formatProviderLabel(provider);
  const cleanEmail = (email ?? '').trim();
  return cleanEmail ? `${label} · ${cleanEmail}` : `${label} 계정`;
}

export function evaluateBillingAccountMismatch(
  expected: {
    uidPrefix?: string | null;
    email?: string | null;
    provider?: string | null;
  },
  actual: {
    userId: string;
    email?: string | null;
    provider?: string | null;
  }
): {
  mismatch: boolean;
  expectedSummary: string;
  actualSummary: string;
} {
  const cleanExpectedUid = (expected.uidPrefix ?? '').trim().toLowerCase();
  const cleanExpectedEmail = (expected.email ?? '').trim().toLowerCase();
  const actualUidPrefix = actual.userId.trim().slice(0, 8).toLowerCase();
  const actualEmail = (actual.email ?? '').trim().toLowerCase();

  let mismatch = false;
  if (cleanExpectedUid) {
    mismatch = actualUidPrefix !== cleanExpectedUid;
  } else if (cleanExpectedEmail) {
    mismatch = actualEmail !== cleanExpectedEmail;
  }

  return {
    mismatch,
    expectedSummary: summarizeAccount(expected.provider, expected.email),
    actualSummary: summarizeAccount(actual.provider, actual.email),
  };
}

/**
 * OAuth 콜백 실패(동일 이메일 소셜 충돌·사용자 취소·상태 만료 등) 시 친절한 한국어 안내 생성.
 */
export function formatOAuthCallbackError(
  errorCode?: string | null,
  errorDescription?: string | null
): string | null {
  const code = String(errorCode ?? '').trim().toLowerCase();
  const desc = String(errorDescription ?? '').trim();
  const combined = `${code} ${desc.toLowerCase()}`;

  if (!combined.trim()) return null;

  if (
    combined.includes('multiple accounts') ||
    combined.includes('same email') ||
    combined.includes('email_exists') ||
    combined.includes('identity_already_exists') ||
    combined.includes('already registered') ||
    combined.includes('unverified')
  ) {
    return '이미 다른 소셜 로그인(Google 또는 카카오)으로 가입된 이메일입니다. 기존에 처음 가입하셨던 로그인 버튼을 사용해 주세요.';
  }

  if (code === 'access_denied' || combined.includes('cancelled') || combined.includes('canceled')) {
    return '소셜 로그인이 취소되었습니다. 다시 시도하려면 로그인 버튼을 눌러 주세요.';
  }

  if (combined.includes('flow_state_expired') || combined.includes('bad_oauth_state') || combined.includes('expired')) {
    return '로그인 인증 시간이 만료되었습니다. 로그인 버튼을 다시 눌러 처음부터 진행해 주세요.';
  }

  return desc || '소셜 로그인 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
}
