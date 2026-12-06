'use client';

import { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import brandIcon from '@/app/icon.png';
import { CloseIcon, GiftIcon } from './StudioIcons';
import { useStudioI18n } from './StudioI18nProvider';
import { openExternal } from '@/components/studio/openExternal';
import { PRODUCTION_WEB_URL } from '@/lib/release';
import { getSupabaseClient } from '@/lib/supabase';

export function StudioLoginModal({
  onClose,
  initialError = null,
}: {
  onClose: () => void;
  onSignedIn?: () => void;
  initialError?: string | null;
}) {
  const { isKo } = useStudioI18n();
  const [loadingProvider, setLoadingProvider] = useState<'kakao' | 'google' | null>(null);
  const [error, setError] = useState('');
  const displayedError = error || initialError || '';
  const isElectron = typeof window !== 'undefined' && Boolean(window.electronAPI?.isElectron);

  async function handleOAuthLogin(provider: 'kakao' | 'google') {
    setLoadingProvider(provider);
    setError('');

    try {
      const supabase = getSupabaseClient();
      const electronAPI = window.electronAPI;

      if (electronAPI?.isElectron) {
        const { data, error: oauthError } = await supabase.auth.signInWithOAuth({
          provider,
          options: {
            redirectTo: 'talksync://auth/callback',
            skipBrowserRedirect: true,
          },
        });
        if (oauthError) throw oauthError;
        if (!data.url) {
          throw new Error(isKo ? '로그인 URL을 가져오지 못했습니다.' : 'Failed to get sign-in URL.');
        }

        electronAPI.openExternal(data.url);
      } else {
        const callbackUrl = `${window.location.origin}/auth/callback?next=/studio`;
        const { error: oauthError } = await supabase.auth.signInWithOAuth({
          provider,
          options: {
            redirectTo: callbackUrl,
          },
        });
        if (oauthError) throw oauthError;
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : isKo ? '로그인에 실패했습니다.' : 'Sign-in failed.'
      );
      setLoadingProvider(null);
    }
  }

  function renderLegalLink(path: string, label: string) {
    if (isElectron) {
      return (
        <button
          type="button"
          onClick={() => openExternal(`${PRODUCTION_WEB_URL}${path}`)}
          className="underline hover:text-zinc-700"
        >
          {label}
        </button>
      );
    }
    return (
      <Link href={path} className="underline hover:text-zinc-700">
        {label}
      </Link>
    );
  }

  const isBusy = loadingProvider !== null;

  return (
    <div className="fixed inset-0 bg-black/45 backdrop-blur-sm z-[210] flex items-center justify-center p-4">
      <div className="ts-modal-panel relative rounded-3xl w-full max-w-sm p-7">
        <button
          type="button"
          onClick={onClose}
          title={isKo ? '닫고 먼저 둘러보기' : 'Close and browse first'}
          aria-label={isKo ? '로그인 창 닫기' : 'Close sign-in modal'}
          className="ts-btn ts-btn-surface absolute right-4 top-4 w-8 h-8 rounded-full text-zinc-500"
        >
          <CloseIcon size={14} />
        </button>

        <div className="text-center mb-5">
          <div className="inline-flex items-center justify-center w-14 h-14 bg-white border border-zinc-200/90 rounded-2xl mb-3 shadow-[0_8px_20px_rgba(79,51,214,0.12)]">
            <Image
              src={brandIcon}
              alt="TalkSync"
              width={42}
              height={42}
              className="w-10 h-10 rounded-xl pointer-events-none"
            />
          </div>
          <h2 className="text-xl font-bold text-zinc-900 tracking-tight">
            {isKo ? 'TalkSync 로그인' : 'Sign in to TalkSync'}
          </h2>
          <p className="text-xs text-zinc-500 mt-1">
            {isKo
              ? 'API 키 없이 로그인 후 바로 실시간 통역을 시작하세요'
              : 'Sign in without an API key and start translating right away'}
          </p>
        </div>

        <div className="flex justify-center mb-4">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200/80 text-indigo-700 text-xs font-semibold">
            <GiftIcon size={13} />
            <span>{isKo ? '신규 가입 시 10분 무료 체험 자동 지급' : '10-minute free trial included on sign-up'}</span>
          </div>
        </div>

        {displayedError && (
          <div className="mb-4 p-3 bg-red-50 border border-red-100 rounded-xl text-xs text-red-600 leading-relaxed">
            {displayedError}
          </div>
        )}

        {isElectron && isBusy && (
          <div className="mb-4 p-3 bg-indigo-50/80 border border-indigo-100 rounded-xl text-xs text-indigo-900 flex items-center justify-between gap-2">
            <span className="leading-relaxed">
              {isKo
                ? '외부 브라우저에서 로그인을 완료하면 자동으로 연결됩니다.'
                : 'Complete sign-in in your browser and the desktop app will connect automatically.'}
            </span>
            <button
              type="button"
              onClick={() => setLoadingProvider(null)}
              className="shrink-0 font-semibold text-indigo-700 hover:underline"
            >
              {isKo ? '다시 선택' : 'Cancel'}
            </button>
          </div>
        )}

        <div className="space-y-2.5">
          {!isKo ? (
            <>
              <button
                type="button"
                onClick={() => void handleOAuthLogin('google')}
                disabled={isBusy}
                className="ts-btn ts-btn-surface w-full gap-3 px-5 py-3.5 disabled:opacity-60 font-semibold rounded-2xl text-sm"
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
                {loadingProvider === 'google' ? 'Connecting to Google...' : 'Continue with Google'}
              </button>

              <button
                type="button"
                onClick={() => void handleOAuthLogin('kakao')}
                disabled={isBusy}
                className="ts-btn w-full gap-2.5 px-5 py-3 bg-[#FEE500] hover:bg-[#FDD800] disabled:opacity-60 text-[#191919] font-semibold rounded-2xl border border-[#E6CE00] shadow-[0_1px_2px_rgba(0,0,0,0.08),inset_0_1px_0_rgba(255,255,255,0.45)] text-sm"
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
                {loadingProvider === 'kakao' ? 'Connecting to Kakao...' : 'Continue with Kakao'}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void handleOAuthLogin('kakao')}
                disabled={isBusy}
                className="ts-btn w-full gap-2.5 px-5 py-3.5 bg-[#FEE500] hover:bg-[#FDD800] disabled:opacity-60 text-[#191919] font-semibold rounded-2xl border border-[#E6CE00] shadow-[0_1px_2px_rgba(0,0,0,0.08),inset_0_1px_0_rgba(255,255,255,0.45)] text-sm"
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

              <button
                type="button"
                onClick={() => void handleOAuthLogin('google')}
                disabled={isBusy}
                className="ts-btn ts-btn-surface w-full gap-3 px-5 py-3.5 disabled:opacity-60 font-semibold rounded-2xl text-sm"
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
            </>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full mt-3 py-2 text-xs font-medium text-zinc-500 hover:text-zinc-800 transition-colors"
        >
          {isKo ? '닫고 먼저 둘러보기 →' : 'Skip & preview Studio →'}
        </button>

        <p className="text-center text-[11px] text-zinc-400 mt-4 leading-relaxed">
          {isKo ? (
            <>
              로그인 시 {renderLegalLink('/terms', '이용약관')},{' '}
              {renderLegalLink('/privacy', '개인정보처리방침')} 및{' '}
              {renderLegalLink('/refund', '환불정책')}에 동의합니다.
            </>
          ) : (
            <>
              By signing in, you agree to our {renderLegalLink('/terms', 'Terms')},{' '}
              {renderLegalLink('/privacy', 'Privacy Policy')}, and{' '}
              {renderLegalLink('/refund', 'Refund Policy')}.
            </>
          )}
        </p>
      </div>
    </div>
  );
}
