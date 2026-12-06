'use client';

import { useSyncExternalStore } from 'react';
import Link from 'next/link';

const subscribeNoop = () => () => {};
const getClientSearch = () => window.location.search;
const getServerSearch = () => '';

export default function BillingFailPage() {
  const search = useSyncExternalStore(subscribeNoop, getClientSearch, getServerSearch);
  const params = new URLSearchParams(search);
  const code = params.get('code') ?? '';
  const message = params.get('message') ?? '결제가 취소되었거나 완료되지 않았습니다.';
  const fromDesktop = params.get('from') === 'desktop';

  return (
    <div className="min-h-screen bg-zinc-50 flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-white border border-zinc-200 rounded-3xl p-8 shadow-sm text-center space-y-5">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-2xl">
          💳
        </div>
        <div>
          <h1 className="text-xl font-bold text-zinc-900">결제가 완료되지 않았습니다</h1>
          <p className="text-sm text-zinc-600 mt-2 leading-relaxed">{message}</p>
          {code && (
            <p className="text-xs text-zinc-400 mt-1 font-mono">코드: {code}</p>
          )}
        </div>
        <div className="flex flex-col gap-2.5 pt-2">
          <Link
            href={fromDesktop ? '/billing?from=desktop' : '/billing'}
            className="w-full py-3 rounded-2xl bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-semibold transition"
          >
            다시 결제하기
          </Link>
          {fromDesktop && (
            <a
              href="talksync://billing/cancel"
              className="w-full py-3 rounded-2xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-sm font-medium transition"
            >
              데스크톱 앱으로 돌아가기
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
