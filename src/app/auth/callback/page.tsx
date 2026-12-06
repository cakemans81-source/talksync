'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getSupabaseClient } from '@/lib/supabase';

function sanitizeNextPath(raw: string | null): string {
  if (!raw) return '/studio';
  if (raw.startsWith('/') && !raw.startsWith('//')) {
    return raw;
  }
  return '/studio';
}

// OAuth 콜백 처리 (클라이언트 컴포넌트)
// - 웹: 브라우저 리디렉션 후 이 페이지에서 code 교환 후 next 경로 또는 /studio로 이동
// - Electron: talksync:// 딥링크로 처리
// output: 'export' 정적 빌드와 완전 호환
export default function AuthCallbackPage() {
  const router = useRouter();

  useEffect(() => {
    let targetPath = '/studio';

    async function handleCallback() {
      try {
        const supabase = getSupabaseClient();
        const url = new URL(window.location.href);
        const code = url.searchParams.get('code');
        const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
        const accessToken = hash.get('access_token');
        const refreshToken = hash.get('refresh_token');
        targetPath = sanitizeNextPath(url.searchParams.get('next'));

        if (code) {
          await supabase.auth.exchangeCodeForSession(code);
        } else if (accessToken && refreshToken) {
          await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
        } else {
          await supabase.auth.getSession();
        }
      } catch {
        // 코드 교환 실패 시에도 대상 페이지로 이동 (인증 가드가 처리)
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
