import { formatOAuthCallbackError } from './authSafeguards';
import { isKoreanUi } from './studioI18n';
import { getSupabaseClient } from './supabase';

export type ElectronAuthDeepLinkResult = {
  handled: boolean;
  signedIn: boolean;
  error?: string;
  fallbackProvider?: 'kakao' | 'google';
};

let pendingDeepLinkPromise: Promise<string | null> | null = null;

/**
 * Electron cold-start 딥링크를 앱 생명주기 동안 정확히 1회만 소비하고
 * StudioPage / useManagedLiveSession 등이 결과를 공유할 수 있도록 Promise를 캐시합니다.
 */
export function consumePendingElectronDeepLinkOnce(): Promise<string | null> {
  if (typeof window === 'undefined' || !window.electronAPI?.isElectron || !window.electronAPI.consumePendingDeepLink) {
    return Promise.resolve(null);
  }
  if (!pendingDeepLinkPromise) {
    pendingDeepLinkPromise = window.electronAPI.consumePendingDeepLink().catch(() => null);
  }
  return pendingDeepLinkPromise;
}

function appendExtraParams(rawUrl: string, extraParams?: Record<string, string>): string {
  if (!extraParams) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    for (const [key, value] of Object.entries(extraParams)) {
      if (value) parsed.searchParams.set(key, value);
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

/**
 * 웹 로그인 세션이 있으면 90초 만료 1회용 보안 티켓(`talksync://auth/handoff?ticket=...`)을 발급하고,
 * 미로그인 상태거나 실패 시 앱 호출 전용 URL(`talksync://auth/open`)을 반환합니다.
 */
export async function createDesktopAuthHandoffUrl(
  extraParams?: Record<string, string>
): Promise<string> {
  const fallback = appendExtraParams('talksync://auth/open', extraParams);
  try {
    const supabase = getSupabaseClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session?.access_token) {
      return fallback;
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !anonKey) {
      return fallback;
    }

    const res = await fetch(`${supabaseUrl}/functions/v1/desktop-handoff`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
        apikey: anonKey,
      },
      body: JSON.stringify({ action: 'create' }),
    });

    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      deepLink?: string;
    };

    if (!res.ok || !json.ok || typeof json.deepLink !== 'string' || !json.deepLink.startsWith('talksync://auth/handoff')) {
      return fallback;
    }

    return appendExtraParams(json.deepLink, extraParams);
  } catch {
    return fallback;
  }
}

export async function launchDesktopAppWithHandoff(opts?: {
  extraParams?: Record<string, string>;
  onNotice?: (msg: string) => void;
}): Promise<void> {
  const url = await createDesktopAuthHandoffUrl(opts?.extraParams);
  opts?.onNotice?.(
    isKoreanUi()
      ? 'TalkSync 데스크톱 앱을 실행합니다...'
      : 'Launching TalkSync Desktop app...'
  );
  if (typeof window !== 'undefined') {
    window.location.href = url;
  }
}

/**
 * Electron에서 수신한 `talksync://auth/*` 딥링크(callback / handoff / open)를 처리합니다.
 */
export async function processElectronAuthDeepLink(
  rawUrl: string
): Promise<ElectronAuthDeepLinkResult> {
  if (!rawUrl.startsWith('talksync://auth/')) {
    return { handled: false, signedIn: false };
  }

  try {
    const url = new URL(rawUrl);

    if (url.pathname === '/open') {
      return { handled: true, signedIn: false };
    }

    const supabase = getSupabaseClient();

    if (url.pathname === '/handoff') {
      const ticket = url.searchParams.get('ticket')?.trim() ?? '';
      if (!ticket) {
        return {
          handled: true,
          signedIn: false,
          error: isKoreanUi() ? '유효하지 않은 앱 연동 티켓입니다.' : 'Invalid desktop handoff ticket.',
        };
      }

      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      if (!supabaseUrl || !anonKey) {
        return {
          handled: true,
          signedIn: false,
          error: isKoreanUi()
            ? 'Supabase 환경변수가 설정되지 않았습니다.'
            : 'Supabase environment variables are not configured.',
        };
      }

      const res = await fetch(`${supabaseUrl}/functions/v1/desktop-handoff`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: anonKey,
        },
        body: JSON.stringify({ action: 'consume', ticket }),
      });

      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        tokenHash?: string | null;
        provider?: string;
        error?: string;
      };

      if (!res.ok || !json.ok) {
        return {
          handled: true,
          signedIn: false,
          error:
            typeof json.error === 'string'
              ? json.error
              : isKoreanUi()
                ? '웹 로그인 연동 티켓 확인에 실패했습니다.'
                : 'Failed to verify web-to-desktop handoff ticket.',
        };
      }

      if (typeof json.tokenHash === 'string' && json.tokenHash) {
        const { error: otpErr } = await supabase.auth.verifyOtp({
          token_hash: json.tokenHash,
          type: 'magiclink',
        });
        if (otpErr) {
          return {
            handled: true,
            signedIn: false,
            error:
              formatOAuthCallbackError(otpErr.code, otpErr.message) ||
              (isKoreanUi()
                ? '웹 계정 세션 검증에 실패했습니다.'
                : 'Failed to verify web account session.'),
          };
        }
        return { handled: true, signedIn: true };
      }

      return {
        handled: true,
        signedIn: false,
        fallbackProvider: json.provider === 'kakao' ? 'kakao' : 'google',
      };
    }

    // talksync://auth/callback
    const code = url.searchParams.get('code');
    const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
    const accessToken = hash.get('access_token');
    const refreshToken = hash.get('refresh_token');

    const oauthErrMsg = formatOAuthCallbackError(
      url.searchParams.get('error_code') ||
        url.searchParams.get('error') ||
        hash.get('error_code') ||
        hash.get('error'),
      url.searchParams.get('error_description') || hash.get('error_description')
    );
    if (oauthErrMsg) {
      return { handled: true, signedIn: false, error: oauthErrMsg };
    }

    if (code) {
      const { error: exchangeErr } = await supabase.auth.exchangeCodeForSession(code);
      if (exchangeErr) {
        return {
          handled: true,
          signedIn: false,
          error:
            formatOAuthCallbackError(exchangeErr.code, exchangeErr.message) ||
            (isKoreanUi()
              ? '로그인 콜백 처리에 실패했습니다.'
              : 'Failed to process sign-in callback.'),
        };
      }
      return { handled: true, signedIn: true };
    }

    if (accessToken && refreshToken) {
      const { error: sessionErr } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });
      if (sessionErr) {
        return {
          handled: true,
          signedIn: false,
          error:
            formatOAuthCallbackError(sessionErr.code, sessionErr.message) ||
            (isKoreanUi()
              ? '로그인 세션 설정에 실패했습니다.'
              : 'Failed to establish sign-in session.'),
        };
      }
      return { handled: true, signedIn: true };
    }

    const { data } = await supabase.auth.getSession();
    return { handled: true, signedIn: Boolean(data.session) };
  } catch (err) {
    return {
      handled: true,
      signedIn: false,
      error:
        err instanceof Error
          ? err.message
          : isKoreanUi()
            ? '로그인 딥링크 처리 중 오류가 발생했습니다.'
            : 'An error occurred while handling the sign-in deep link.',
    };
  }
}
