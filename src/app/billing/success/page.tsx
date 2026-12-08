'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { formatRemainingTime } from '@/lib/billing';
import { launchDesktopAppWithHandoff } from '@/lib/desktopAuthHandoff';
import { confirmTossPayment } from '@/lib/walletClient';

type ConfirmState =
  | { status: 'confirming' }
  | {
      status: 'success';
      orderName: string;
      creditedSeconds: number;
      balanceSeconds: number;
      fromDesktop: boolean;
    }
  | { status: 'error'; message: string; fromDesktop: boolean; canRetry: boolean };

export default function BillingSuccessPage() {
  const [state, setState] = useState<ConfirmState>({ status: 'confirming' });
  const [attempt, setAttempt] = useState(0);
  const requestedAttempt = useRef(-1);

  useEffect(() => {
    if (requestedAttempt.current === attempt) return;
    requestedAttempt.current = attempt;

    const params = new URLSearchParams(window.location.search);
    const paymentKey = params.get('paymentKey') ?? '';
    const orderId = params.get('orderId') ?? '';
    const amount = Number(params.get('amount') ?? '0');
    const fromDesktop = params.get('from') === 'desktop';

    async function runConfirm() {
      await Promise.resolve();
      if (!paymentKey || !orderId || !Number.isFinite(amount) || amount <= 0) {
        setState({
          status: 'error',
          message: '결제 승인 파라미터가 누락되었습니다.',
          fromDesktop,
          canRetry: false,
        });
        return;
      }

      const res = await confirmTossPayment({ paymentKey, orderId, amount });
      if (!res.ok) {
        setState({
          status: 'error',
          message: res.error,
          fromDesktop,
          canRetry: !['INVALID_REQUEST', 'AMOUNT_MISMATCH', 'PAYMENT_NOT_COMPLETED'].includes(res.code),
        });
        return;
      }

      setState({
        status: 'success',
        orderName: res.orderName,
        creditedSeconds: res.creditedSeconds,
        balanceSeconds: res.balanceSeconds,
        fromDesktop,
      });

      if (fromDesktop) {
        window.location.href = `talksync://billing/complete?credited=${res.creditedSeconds}`;
      }
    }

    void runConfirm();
  }, [attempt]);

  return (
    <div className="min-h-screen bg-zinc-50 flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-white border border-zinc-200 rounded-3xl p-8 shadow-sm text-center">
        {state.status === 'confirming' && (
          <div className="flex flex-col items-center gap-4 py-6">
            <span className="w-9 h-9 border-2 border-zinc-200 border-t-indigo-600 rounded-full animate-spin" />
            <h1 className="text-lg font-bold text-zinc-900">토스페이먼츠 결제 승인 중...</h1>
            <p className="text-xs text-zinc-500">
              잠시만 기다려 주세요. 승인 완료 즉시 시간 이용권이 계정에 적립됩니다.
            </p>
          </div>
        )}

        {state.status === 'success' && (
          <div className="space-y-5">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-2xl">
              ⚡
            </div>
            <div>
              <h1 className="text-xl font-bold text-zinc-900">이용권 충전 완료</h1>
              <p className="text-sm text-zinc-500 mt-1">{state.orderName}</p>
            </div>
            <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-4 space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-zinc-500">충전된 시간</span>
                <strong className="text-emerald-700">+{formatRemainingTime(state.creditedSeconds)}</strong>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-500">총 보유 잔여 시간</span>
                <strong className="text-indigo-700">{formatRemainingTime(state.balanceSeconds)}</strong>
              </div>
            </div>
            <div className="flex flex-col gap-2.5 pt-2">
              {state.fromDesktop && (
                <button
                  type="button"
                  onClick={() =>
                    void launchDesktopAppWithHandoff({
                      extraParams: {
                        from: 'billing',
                        credited: String(state.creditedSeconds),
                      },
                    })
                  }
                  className="w-full py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition"
                >
                  TalkSync 데스크톱 앱으로 돌아가기
                </button>
              )}
              <Link
                href="/studio"
                className={`w-full py-3 rounded-2xl text-sm font-semibold transition ${
                  state.fromDesktop
                    ? 'bg-zinc-100 hover:bg-zinc-200 text-zinc-700'
                    : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                }`}
              >
                웹 스튜디오로 이동
              </Link>
            </div>
          </div>
        )}

        {state.status === 'error' && (
          <div className="space-y-5">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-red-50 border border-red-200 flex items-center justify-center text-2xl">
              ⚠
            </div>
            <div>
              <h1 className="text-xl font-bold text-zinc-900">결제 완료를 확인할 수 없습니다</h1>
              <p className="text-sm text-red-600 mt-2 leading-relaxed">{state.message}</p>
            </div>
            {state.canRetry && (
              <button
                type="button"
                onClick={() => {
                  setState({ status: 'confirming' });
                  setAttempt(attempt + 1);
                }}
                className="w-full py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition"
              >
                결제 상태 다시 확인
              </button>
            )}
            <Link
              href={state.fromDesktop ? '/billing?from=desktop' : '/billing'}
              className="block w-full py-3 rounded-2xl bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-semibold transition"
            >
              결제 페이지로 돌아가기
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
