import { formatOAuthCallbackError } from './authSafeguards';
import { beginDeviceLaunch, rememberBrowserLaunch, takeBrowserLaunch, takeDeviceVerifier, validProof } from './handoffBinding';
import { PRODUCTION_WEB_URL } from './release';
import { isKoreanUi } from './studioI18n';
import { getSupabaseClient } from './supabase';

type AuthResult = { handled: boolean; signedIn: boolean; error?: string; fallbackProvider?: 'kakao' | 'google' };
let pendingDeepLinkPromise: Promise<string | null> | null = null;

export function consumePendingElectronDeepLinkOnce(): Promise<string | null> {
  if (typeof window === 'undefined' || !window.electronAPI?.isElectron || !window.electronAPI.consumePendingDeepLink) {
    return Promise.resolve(null);
  }
  return pendingDeepLinkPromise ??= window.electronAPI.consumePendingDeepLink().catch(() => null);
}

function restartMessage(): string {
  return isKoreanUi() ? '연동 요청이 만료되었습니다. 같은 브라우저에서 데스크톱 앱 열기를 다시 눌러주세요.'
    : 'Restart the desktop launch from the same browser and profile.';
}

export async function launchDesktopAppWithHandoff(opts?: {
  extraParams?: Record<string, string>; onNotice?: (msg: string) => void;
}): Promise<void> {
  const url = new URL('talksync://auth/open');
  if (opts?.extraParams?.from === 'billing') url.searchParams.set('from', 'billing');
  try {
    const { data } = await getSupabaseClient().auth.getSession();
    if (data.session) url.searchParams.set('request', rememberBrowserLaunch(localStorage, data.session.user.id));
  } catch {
    // If the browser cannot retain intent, the desktop still opens with its own sign-in.
  }
  opts?.onNotice?.(isKoreanUi() ? 'TalkSync 데스크톱 앱을 실행합니다.' : 'Opening TalkSync Desktop.');
  window.location.href = url.href;
}

async function handoffRequest(body: Record<string, string>, jwt?: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const apikey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !apikey) throw new Error(restartMessage());
  const response = await fetch(`${url}/functions/v1/desktop-handoff`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey, ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}) },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(restartMessage());
  return await response.json() as { ticket?: string; tokenHash?: string; provider?: string };
}

// Only the browser profile and account that opened the app may authorize this new device challenge.
export async function approveBrowserHandoff(fragment: string): Promise<string> {
  const params = new URLSearchParams(fragment.slice(1));
  const request = params.get('request') ?? '';
  const challenge = params.get('challenge') ?? '';
  const { data } = await getSupabaseClient().auth.getSession();
  if (!validProof(challenge) || !data.session || !takeBrowserLaunch(localStorage, request, data.session.user.id)) {
    throw new Error(restartMessage());
  }
  const result = await handoffRequest({ action: 'create', challenge }, data.session.access_token);
  if (!validProof(result.ticket)) throw new Error(restartMessage());
  return `talksync://auth/handoff?request=${request}&ticket=${result.ticket}`;
}

export async function processElectronAuthDeepLink(rawUrl: string): Promise<AuthResult> {
  const ignored = { handled: false, signedIn: false };
  if (!window.electronAPI?.isElectron || !rawUrl.startsWith('talksync://auth/')) return ignored;
  try {
    const url = new URL(rawUrl);
    if (url.host !== 'auth' || url.username || url.password || url.hash) return ignored;
    const request = url.searchParams.get('request') ?? '';
    const auth = getSupabaseClient().auth;

    if (url.pathname === '/open') {
      // An existing desktop session is preserved even when a different browser account opens it.
      if (!validProof(request) || (await auth.getSession()).data.session) return { handled: true, signedIn: false };
      const challenge = await beginDeviceLaunch(request);
      if (challenge) window.electronAPI.openExternal(`${PRODUCTION_WEB_URL}/auth/desktop/#request=${request}&challenge=${challenge}`);
      return { handled: true, signedIn: false };
    }

    if (url.pathname === '/handoff') {
      const ticket = url.searchParams.get('ticket');
      if (!validProof(request) || !validProof(ticket)) return ignored;
      const verifier = takeDeviceVerifier(request);
      if (!verifier || (await auth.getSession()).data.session) return ignored;
      const result = await handoffRequest({ action: 'consume', ticket, verifier });
      if (!result.tokenHash) return { handled: true, signedIn: false, fallbackProvider: result.provider === 'kakao' ? 'kakao' : 'google' };
      if ((await auth.getSession()).data.session) return ignored;
      const { error } = await auth.verifyOtp({ type: 'magiclink', token_hash: result.tokenHash });
      if (error) throw error;
      return { handled: true, signedIn: true };
    }

    if (url.pathname !== '/callback') return ignored;
    const error = formatOAuthCallbackError(url.searchParams.get('error_code') || url.searchParams.get('error'), url.searchParams.get('error_description'));
    if (error) return { handled: true, signedIn: false, error };
    const code = url.searchParams.get('code');
    if (!code || url.searchParams.getAll('code').length !== 1 || (await auth.getSession()).data.session) return ignored;
    const { error: exchangeError } = await auth.exchangeCodeForSession(code);
    if (exchangeError) throw exchangeError;
    return { handled: true, signedIn: true };
  } catch {
    return { handled: true, signedIn: false, error: restartMessage() };
  }
}
