'use client';

import { useEffect, useState } from 'react';
import { launchDesktopAppWithHandoff } from '@/lib/desktopAuthHandoff';
import { getSupabaseClient } from '@/lib/supabase';

export function DesktopLaunchButton() {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let active = true;
    const supabase = getSupabaseClient();

    void supabase.auth
      .getSession()
      .then(({ data }) => {
        if (active) setSignedIn(Boolean(data.session));
      })
      .catch(() => {});

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) setSignedIn(Boolean(session));
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  if (!signedIn) return null;

  return (
    <button
      type="button"
      onClick={() => void launchDesktopAppWithHandoff()}
      title="로그인된 계정을 유지한 채 TalkSync 데스크톱 앱 실행"
      className="border border-zinc-300 bg-white hover:border-zinc-900 text-zinc-900 px-4 py-2 text-sm font-medium transition-colors"
    >
      데스크톱 앱 열기
    </button>
  );
}
