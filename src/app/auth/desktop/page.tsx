'use client';

import { useRef, useState } from 'react';
import { approveBrowserHandoff } from '@/lib/desktopAuthHandoff';
import { StudioI18nProvider, useStudioI18n } from '@/components/studio/StudioI18nProvider';

export default function DesktopHandoffPage() {
  return <StudioI18nProvider><DesktopHandoffApproval /></StudioI18nProvider>;
}

function DesktopHandoffApproval() {
  const { isKo } = useStudioI18n();
  const busy = useRef(false);
  const [result, setResult] = useState('');
  async function approve() {
    if (busy.current) return;
    busy.current = true;
    try {
      const link = await approveBrowserHandoff(window.location.hash);
      window.history.replaceState(null, '', window.location.pathname);
      setResult(isKo ? '데스크톱 앱에서 계속하세요.' : 'Continue in the desktop app.');
      window.location.href = link;
    } catch (error) {
      setResult(error instanceof Error ? error.message : (isKo ? '앱에서 다시 로그인해주세요.' : 'Sign in again in the app.'));
    }
  }
  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-4 px-5 text-center">
      <h1 className="text-xl font-semibold">{isKo ? '데스크톱 앱 로그인' : 'Sign in to TalkSync Desktop'}</h1>
      {result ? <p role="status">{result}</p> : (
        <button type="button" className="rounded-xl bg-zinc-900 px-5 py-3 text-white" onClick={() => void approve()}>
          {isKo ? '이 브라우저 계정으로 데스크톱 앱 로그인' : 'Use this browser account in the desktop app'}
        </button>
      )}
    </main>
  );
}
