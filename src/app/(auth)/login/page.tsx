'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatOAuthCallbackError } from '@/lib/authSafeguards';
import { getSupabaseClient } from '@/lib/supabase';

export default function LoginPage() {
  const router = useRouter();
  const [loadingProvider, setLoadingProvider] = useState<'kakao' | 'google' | null>(null);
  const [error, setError] = useState('');
  const cleanupRef = useRef<(() => void) | null>(null);

  const processElectronAuthCallback = useCallback(async (callbackUrl: string): Promise<boolean> => {
    if (!callbackUrl.startsWith('talksync://auth/')) return false;
    cleanupRef.current?.();
    cleanupRef.current = null;
    try {
      const supabase = getSupabaseClient();
      const url = new URL(callbackUrl);
      const code = url.searchParams.get('code');
      const hash = new URLSearchParams(url.hash.replace('#', ''));
      const accessToken = hash.get('access_token');
      const refreshToken = hash.get('refresh_token');

      const oauthErrMsg = formatOAuthCallbackError(
        url.searchParams.get('error_code') || url.searchParams.get('error') || hash.get('error_code') || hash.get('error'),
        url.searchParams.get('error_description') || hash.get('error_description')
      );
      if (oauthErrMsg) {
        setError(oauthErrMsg);
        setLoadingProvider(null);
        return false;
      }

      if (code) {
        const { error: exchangeErr } = await supabase.auth.exchangeCodeForSession(code);
        if (exchangeErr) {
          setError(formatOAuthCallbackError(exchangeErr.code, exchangeErr.message) || '로그인 콜백 처리에 실패했습니다.');
          setLoadingProvider(null);
          return false;
        }
      } else if (accessToken && refreshToken) {
        const { error: sessionErr } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        if (sessionErr) {
          setError(formatOAuthCallbackError(sessionErr.code, sessionErr.message) || '로그인 세션 설정에 실패했습니다.');
          setLoadingProvider(null);
          return false;
        }
      }
      router.replace('/studio');
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : '로그인 콜백 처리에 실패했습니다.');
      setLoadingProvider(null);
      return false;
    }
  }, [router]);

  useEffect(() => {
    const queryTimer = window.setTimeout(() => {
      const authError = new URLSearchParams(window.location.search).get('auth_error');
      if (authError?.trim()) {
        setError(authError.trim());
      }
    }, 0);

    const api = window.electronAPI;
    if (api?.isElectron && api.consumePendingDeepLink) {
      void api.consumePendingDeepLink().then((pending) => {
        if (pending && pending.startsWith('talksync://auth/')) {
          setLoadingProvider('kakao');
          void processElectronAuthCallback(pending);
        }
      });
    }

    return () => {
      window.clearTimeout(queryTimer);
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, [processElectronAuthCallback]);

  async function handleOAuthLogin(provider: 'kakao' | 'google') {
    setLoadingProvider(provider);
    setError('');
    cleanupRef.current?.();
    cleanupRef.current = null;

    try {
      const supabase = getSupabaseClient();
      const electronAPI = window.electronAPI;

      if (electronAPI?.isElectron) {
        // ── Electron: 외부 브라우저로 OAuth → talksync:// 딥링크 콜백 수신 ──
        const { data, error: oauthError } = await supabase.auth.signInWithOAuth({
          provider,
          options: {
            redirectTo: 'talksync://auth/callback',
            skipBrowserRedirect: true,
          },
        });
        if (oauthError) throw oauthError;
        if (!data.url) throw new Error('로그인 URL을 가져오지 못했습니다.');

        electronAPI.openExternal(data.url);

        const unsub = electronAPI.onOAuthCallback((callbackUrl) => {
          void processElectronAuthCallback(callbackUrl);
        });
        cleanupRef.current = unsub;
      } else {
        // ── 웹 브라우저: 리디렉션 방식 (next 쿼리 유지) ──
        const search = new URLSearchParams(window.location.search);
        const nextPath = search.get('next');
        const callbackUrl = nextPath
          ? `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`
          : `${window.location.origin}/auth/callback`;

        const { error: oauthError } = await supabase.auth.signInWithOAuth({
          provider,
          options: {
            redirectTo: callbackUrl,
          },
        });
        if (oauthError) throw oauthError;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '로그인에 실패했습니다.');
      setLoadingProvider(null);
    }
  }

  const isBusy = loadingProvider !== null;

  return (
    <div className="w-full max-w-sm">
      {/* 로고 */}
      <div className="text-center mb-8">
        <div className="inline-flex items-center justify-center w-16 h-16 bg-zinc-900 rounded-2xl mb-4 shadow-lg shadow-zinc-900/20">
          <span className="text-white text-2xl">🎙</span>
        </div>
        <h1 className="text-2xl font-bold text-zinc-900 tracking-tight">TalkSync</h1>
        <p className="text-zinc-500 text-sm mt-1.5">실시간 AI 양방향 음성 통역 · 견적온 자매 서비스</p>
      </div>

      {/* 카드 */}
      <div className="bg-white/85 backdrop-blur-xl border border-white/60 shadow-2xl shadow-zinc-200/50 rounded-3xl p-8">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-100 text-indigo-700 text-xs font-semibold mb-4">
          <span>🎁</span>
          <span>신규 가입 시 10분 무료 체험 자동 지급</span>
        </div>

        <h2 className="text-lg font-semibold text-zinc-900 mb-1">시작하기</h2>
        <p className="text-sm text-zinc-400 mb-6">API 키 없이 로그인 후 바로 통역을 시작하세요.</p>

        {error && (
          <div className="mb-5 p-3 bg-red-50 border border-red-100 rounded-xl text-sm text-red-600">
            {error}
          </div>
        )}

        <div className="space-y-3">
          {/* Kakao OAuth 버튼 */}
          <button
            type="button"
            onClick={() => void handleOAuthLogin('kakao')}
            disabled={isBusy}
            className="w-full flex items-center justify-center gap-2.5 px-5 py-3.5 bg-[#FEE500] hover:bg-[#FDD800] disabled:opacity-60 text-[#191919] font-semibold rounded-2xl transition-all duration-200 shadow-sm text-sm"
          >
            {loadingProvider === 'kakao' ? (
              <span className="w-5 h-5 border-2 border-[#191919]/25 border-t-[#191919] rounded-full animate-spin" />
            ) : (
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
                <path
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M9 1.5C4.58172 1.5 1 4.24854 1 7.63934C1 9.75498 2.39359 11.6197 4.49975 12.7165L3.61051 15.9781C3.53201 16.2657 3.86016 16.4957 4.10878 16.3277L7.94302 13.7376C8.28895 13.7647 8.64181 13.7787 9 13.7787C13.4183 13.7787 17 11.0301 17 7.63934C17 4.24854 13.4183 1.5 9 1.5Z"
                  fill="#191919"
                />
              </svg>
            )}
            {loadingProvider === 'kakao' ? '카카오 로그인 연결 중...' : '카카오로 3초 만에 시작하기'}
          </button>

          {/* Google OAuth 버튼 */}
          <button
            type="button"
            onClick={() => void handleOAuthLogin('google')}
            disabled={isBusy}
            className="w-full flex items-center justify-center gap-3 px-5 py-3.5 bg-white hover:bg-gray-50 disabled:bg-gray-50 border border-zinc-200 hover:border-zinc-300 text-zinc-800 font-medium rounded-2xl transition-all duration-200 shadow-sm hover:shadow-md text-sm"
          >
            {loadingProvider === 'google' ? (
              <span className="w-5 h-5 border-2 border-zinc-300 border-t-zinc-600 rounded-full animate-spin" />
            ) : (
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
                <path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844a4.14 4.14 0 01-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" fill="#4285F4"/>
                <path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 009 18z" fill="#34A853"/>
                <path d="M3.964 10.71A5.41 5.41 0 013.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 000 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" fill="#FBBC05"/>
                <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 00.957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" fill="#EA4335"/>
              </svg>
            )}
            {loadingProvider === 'google' ? 'Google 연결 중...' : 'Google 계정으로 계속하기'}
          </button>
        </div>

        <div className="flex items-center gap-3 my-6">
          <div className="flex-1 h-px bg-zinc-100" />
          <span className="text-xs text-zinc-400">주요 혜택</span>
          <div className="flex-1 h-px bg-zinc-100" />
        </div>

        <ul className="space-y-2.5">
          {[
            '가입 즉시 10분 AI 실시간 통역 무료 체험',
            'Discord · Zoom · Teams 앱별 무드라이버 분리 통역',
            '사용한 만큼만 차감되는 합리적 시간 이용권 (5초 미만 미차감)',
          ].map((item) => (
            <li key={item} className="flex items-start gap-2.5 text-xs text-zinc-500 leading-relaxed">
              <span className="w-4 h-4 mt-0.5 bg-zinc-100 rounded-full flex items-center justify-center flex-shrink-0 text-zinc-500">✓</span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>

      <p className="text-center text-xs text-zinc-400 mt-6 leading-relaxed">
        로그인 시 TalkSync{' '}
        <Link href="/terms" className="underline hover:text-zinc-700">
          이용약관
        </Link>
        ,{' '}
        <Link href="/privacy" className="underline hover:text-zinc-700">
          개인정보처리방침
        </Link>{' '}
        및{' '}
        <Link href="/refund" className="underline hover:text-zinc-700">
          환불정책
        </Link>
        에 동의합니다.
      </p>
    </div>
  );
}
