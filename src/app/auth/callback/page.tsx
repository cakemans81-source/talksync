'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { formatOAuthCallbackError } from '@/lib/authSafeguards';
import { getSupabaseClient } from '@/lib/supabase';

function sanitizeNextPath(raw: string | null): string {
  if (!raw) return '/studio';
  if (raw.startsWith('/') && !raw.startsWith('//')) {
    try {
      const target = new URL(raw, window.location.origin);
      if (target.origin === window.location.origin && !target.pathname.startsWith('//')) return target.pathname + target.search + target.hash;
    } catch { /* Invalid callback destination. */ }
  }
  return '/studio';
}

// OAuth 콜백 처리 (클라이언트 컴포넌트)
// - 웹: 브라우저 리디렉션 후 이 페이지에서 code 교환 후 next 경로 또는 /studio로 이동
// - Electron: talksync:// 딥링크로 처리
// output: 'export' 정적 빌드와 완전 호환
export default function AuthCallbackPage() {
  const router = useRouter();

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let targetPath = '/studio';

    async function handleCallback() {
      try {
        const supabase = getSupabaseClient();
        const url = new URL(window.location.href);
        const code = url.searchParams.get('code');
        targetPath = sanitizeNextPath(url.searchParams.get('next'));

        const oauthErrMsg = formatOAuthCallbackError(
          url.searchParams.get('error_code') || url.searchParams.get('error'),
          url.searchParams.get('error_description')
        );
        if (oauthErrMsg) {
          targetPath = `/login?auth_error=${encodeURIComponent(oauthErrMsg)}`;
          return;
        }

        if (code && !url.hash && url.searchParams.getAll('code').length === 1) {
          const { error: exchangeErr } = await supabase.auth.exchangeCodeForSession(code);
          if (exchangeErr) {
            const msg = formatOAuthCallbackError(exchangeErr.code, exchangeErr.message);
            targetPath = `/login?auth_error=${encodeURIComponent(msg || '로그인 세션 교환에 실패했습니다.')}`;
          }
        } else {
          targetPath = '/login?auth_error=' + encodeURIComponent('로그인 요청이 만료되었습니다. 다시 로그인해 주세요.');
        }
      } catch (err) {
        const msg = formatOAuthCallbackError(
          null,
          err instanceof Error ? err.message : '로그인 처리 중 오류가 발생했습니다.'
        );
        targetPath = `/login?auth_error=${encodeURIComponent(msg || '로그인 처리 중 오류가 발생했습니다.')}`;
      } finally {
        router.replace(targetPath);
      }
    }

    void handleCallback();
  }, [router]);

  return (
    <div className="fixed inset-0 bg-white flex items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <span className="w-8 h-8 border-2 border-zinc-200 border-t-zinc-900 rounded-full animate-spin" />
        <p className="text-sm text-zinc-400">로그인 처리 중...</p>
      </div>
    </div>
  );
}
