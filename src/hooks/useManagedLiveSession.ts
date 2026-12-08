'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MAX_SESSION_SECONDS,
  MIN_START_SECONDS,
  SESSION_WARN_SECONDS,
  evaluateBalanceAlert,
} from '@/lib/billing';
import {
  fetchOrInitWallet,
  getWebBillingUrl,
  mintLiveSessionToken,
  settleLiveSessionHold,
  settleLiveSessionHoldKeepalive,
  syncWalletAccessToken,
  type WalletSnapshot,
} from '@/lib/walletClient';
import { extractUserAuthProfile, type UserAuthProfile } from '@/lib/authSafeguards';
import { consumePendingElectronDeepLinkOnce } from '@/lib/desktopAuthHandoff';
import { isKoreanUi } from '@/lib/studioI18n';
import { getSupabaseClient } from '@/lib/supabase';

export type AuthMode = 'managed' | 'byok';
export type WalletLoadStatus = 'loading' | 'ready' | 'unconfigured' | 'error';
export type ManagedChannelId = 'rx' | 'tx';

export type ManagedStartResult = {
  ephemeralToken: string;
  liveModel: string;
  holdId: string;
  fallbackToByok?: boolean;
};

export type ManagedDualStartResult = {
  rxToken: string;
  txToken: string;
  liveModel: string;
  holdId: string;
  fallbackToByok?: boolean;
};

type ChannelHandler = {
  onRotateToken: (nextToken: string) => void;
  onForceStop: (reason: string) => void;
};

type ActiveSessionContext = {
  holdId: string;
  heldSeconds: number;
  sessionGroupId: string;
  sessionStartedAtMs: number;
  baseBalanceSeconds: number;
  warnedHour: boolean;
  warnedLow1m: boolean;
  everReady: boolean;
  channels: Map<ManagedChannelId, ChannelHandler>;
};

export function useManagedLiveSession({
  onToast,
  isElectron,
}: {
  onToast: (message: string) => void;
  isElectron: boolean | null;
}) {
  const [walletStatus, setWalletStatus] = useState<WalletLoadStatus>('loading');
  const [wallet, setWallet] = useState<WalletSnapshot | null>(null);
  const [authProfile, setAuthProfile] = useState<UserAuthProfile | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode>('managed');
  const [sessionElapsedSeconds, setSessionElapsedSeconds] = useState(0);
  const [sessionDisplayBaseSeconds, setSessionDisplayBaseSeconds] = useState(0);
  const [sessionActive, setSessionActive] = useState(false);

  const onToastRef = useRef(onToast);
  const activeRef = useRef<ActiveSessionContext | null>(null);
  const renewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const settlingRef = useRef(false);
  const pendingAcquireRef = useRef<Promise<
    | { ok: true; ctx: ActiveSessionContext; ephemeralToken: string; liveModel: string }
    | { ok: false; fallbackToByok?: boolean }
  > | null>(null);
  const cancelledDuringAcquireRef = useRef(false);
  const lastFocusRefreshRef = useRef(0);
  const shownTrialGuardRef = useRef(false);

  useEffect(() => {
    onToastRef.current = onToast;
  }, [onToast]);

  const clearTimers = useCallback(() => {
    if (renewTimerRef.current) {
      clearTimeout(renewTimerRef.current);
      renewTimerRef.current = null;
    }
    if (tickerRef.current) {
      clearInterval(tickerRef.current);
      tickerRef.current = null;
    }
  }, []);

  const refreshWallet = useCallback(async (opts?: { notifyOnIncrease?: boolean }): Promise<WalletSnapshot | null> => {
    const res = await fetchOrInitWallet();
    if (res.status === 'ready') {
      if (res.wallet.trialBlockedByGuard && !shownTrialGuardRef.current) {
        shownTrialGuardRef.current = true;
        onToastRef.current(
          isKoreanUi()
            ? '안내: 동일 기기·네트워크에서 이미 무료 체험이 사용되어 추가 무료 체험 지급이 제한되었습니다.'
            : 'Notice: A free trial was already claimed on this device/network, so an extra trial grant was skipped.'
        );
      }
      setWallet((prev) => {
        if (opts?.notifyOnIncrease && prev && res.wallet.balanceSeconds > prev.balanceSeconds) {
          onToastRef.current(
            isKoreanUi()
              ? '⚡ 이용권 충전이 완료되어 잔여 시간이 갱신되었습니다!'
              : '⚡ Time Pass topped up! Your remaining balance has been updated.'
          );
        }
        return res.wallet;
      });
      setWalletStatus('ready');
      if (!res.wallet.managedEnabled) {
        setAuthMode('byok');
      }
      return res.wallet;
    }

    if (res.status === 'unconfigured') {
      setWalletStatus('unconfigured');
      setAuthMode('byok');
      return null;
    }

    if (res.status === 'error') {
      setWalletStatus('error');
      return null;
    }

    return null;
  }, []);

  // 초기 지갑 조회 + 로그인/세션 변경 및 창 포커스 시 자동 동기화
  useEffect(() => {
    void refreshWallet();

    const supabase = getSupabaseClient();
    void supabase.auth.getSession().then(({ data }) => {
      syncWalletAccessToken(data.session?.access_token ?? null);
    });
    void supabase.auth.getUser().then(({ data }) => {
      if (data.user) {
        setAuthProfile(extractUserAuthProfile(data.user));
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      syncWalletAccessToken(session?.access_token ?? null);
      if (session?.user) {
        setAuthProfile(extractUserAuthProfile(session.user));
      } else if (event === 'SIGNED_OUT') {
        setAuthProfile(null);
      }
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        void refreshWallet();
      }
    });

    const handleFocusSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (activeRef.current) return;
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 3000) return;
      lastFocusRefreshRef.current = now;
      void refreshWallet({ notifyOnIncrease: true });
    };

    window.addEventListener('focus', handleFocusSync);
    document.addEventListener('visibilitychange', handleFocusSync);

    return () => {
      subscription.unsubscribe();
      window.removeEventListener('focus', handleFocusSync);
      document.removeEventListener('visibilitychange', handleFocusSync);
    };
  }, [refreshWallet]);

  // Electron 결제 완료 / 빌링 복귀 딥링크 수신 — warm + cold start 모두 처리
  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.isElectron) return;

    const isBillingReturnUrl = (rawUrl: string) =>
      rawUrl.startsWith('talksync://billing/complete') ||
      (rawUrl.startsWith('talksync://auth/open') && new URL(rawUrl).searchParams.get('from') === 'billing');

    void consumePendingElectronDeepLinkOnce().then((pending) => {
      if (pending && isBillingReturnUrl(pending)) {
        void refreshWallet({ notifyOnIncrease: true });
      }
    });

    if (!api.onOAuthCallback) return;
    const unsub = api.onOAuthCallback((url) => {
      if (isBillingReturnUrl(url)) {
        void refreshWallet({ notifyOnIncrease: true });
      }
    });
    return () => {
      unsub();
    };
  }, [refreshWallet]);

  const openBillingPage = useCallback(() => {
    const url = getWebBillingUrl(
      Boolean(isElectron),
      authProfile
        ? {
            userId: authProfile.userId,
            email: authProfile.email,
            provider: authProfile.primaryProvider,
          }
        : undefined
    );
    if (isElectron && window.electronAPI?.openExternal) {
      window.electronAPI.openExternal(url);
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  }, [authProfile, isElectron]);

  const endManagedSession = useCallback(async (forceFullRefund = false) => {
    cancelledDuringAcquireRef.current = true;
    clearTimers();
    const ctx = activeRef.current;
    activeRef.current = null;
    setSessionActive(false);
    setSessionElapsedSeconds(0);

    if (!ctx || settlingRef.current) return;
    settlingRef.current = true;
    try {
      const effectiveFullRefund = forceFullRefund || !ctx.everReady;
      const settled = await settleLiveSessionHold(ctx.holdId, effectiveFullRefund);
      if (settled.ok) {
        setWallet((prev) =>
          prev
            ? {
                ...prev,
                balanceSeconds: settled.balanceSeconds,
                totalUsedSeconds: prev.totalUsedSeconds + settled.chargedSeconds,
              }
            : prev
        );
      } else {
        void refreshWallet();
      }
    } finally {
      settlingRef.current = false;
    }
  }, [clearTimers, refreshWallet]);

  const forceStopAllChannels = useCallback((ctx: ActiveSessionContext, reason: string) => {
    activeRef.current = null;
    clearTimers();
    setSessionActive(false);
    setSessionElapsedSeconds(0);
    for (const handler of ctx.channels.values()) {
      handler.onForceStop(reason);
    }
  }, [clearTimers]);

  const scheduleRenewal = useCallback((ctx: ActiveSessionContext) => {
    const scheduleNext = (targetCtx: ActiveSessionContext) => {
      if (renewTimerRef.current) {
        clearTimeout(renewTimerRef.current);
        renewTimerRef.current = null;
      }

      const renewLeadSec = targetCtx.heldSeconds >= 60 ? 15 : 0;
      const delayMs = Math.max(10_000, (targetCtx.heldSeconds - renewLeadSec) * 1000);
      renewTimerRef.current = setTimeout(async () => {
        if (activeRef.current !== targetCtx) return;

        // 1. 기존 홀드 정산
        const settled = await settleLiveSessionHold(targetCtx.holdId, false);
        if (activeRef.current !== targetCtx) return;

        if (settled.ok) {
          setWallet((prev) =>
            prev
              ? {
                  ...prev,
                  balanceSeconds: settled.balanceSeconds,
                  totalUsedSeconds: prev.totalUsedSeconds + settled.chargedSeconds,
                }
              : prev
          );
        }

        // 2. 2시간 상한 체크
        const totalElapsedSec = Math.floor((Date.now() - targetCtx.sessionStartedAtMs) / 1000);
        if (totalElapsedSec >= MAX_SESSION_SECONDS) {
          forceStopAllChannels(
            targetCtx,
            isKoreanUi()
              ? '연속 통역 최대 시간(2시간)에 도달하여 안전하게 종료되었습니다.'
              : 'Session safely stopped after reaching the 2-hour continuous session limit.'
          );
          return;
        }

        // 3. 등록된 활성 채널(1개 또는 Rx+Tx 2개) 수만큼 새 토큰 일괄 발급 & 무중단 회전
        const tokenCount = Math.max(1, targetCtx.channels.size);
        const next = await mintLiveSessionToken({
          sessionGroupId: targetCtx.sessionGroupId,
          tokenCount,
        });

        if (activeRef.current !== targetCtx) {
          if (next.ok) {
            void settleLiveSessionHold(next.holdId, true);
          }
          return;
        }

        if (!next.ok) {
          if (next.code === 'INSUFFICIENT_BALANCE') {
            setWallet((prev) => (prev ? { ...prev, balanceSeconds: 0 } : prev));
            forceStopAllChannels(
              targetCtx,
              isKoreanUi()
                ? '보유하신 통역 이용 시간을 모두 사용했습니다. 충전 후 이어서 이용해 주세요.'
                : 'You have used all remaining Time Pass balance. Please top up to continue.'
            );
          } else {
            forceStopAllChannels(
              targetCtx,
              isKoreanUi() ? `통역 세션 갱신 실패: ${next.error}` : `Session renewal failed: ${next.error}`
            );
          }
          return;
        }

        targetCtx.holdId = next.holdId;
        targetCtx.heldSeconds = next.heldSeconds;

        const tokens = next.ephemeralTokens && next.ephemeralTokens.length > 0
          ? next.ephemeralTokens
          : [next.ephemeralToken];

        let tokenIndex = 0;
        for (const handler of targetCtx.channels.values()) {
          const assigned = tokens[Math.min(tokenIndex, tokens.length - 1)];
          handler.onRotateToken(assigned);
          tokenIndex += 1;
        }

        scheduleNext(targetCtx);
      }, delayMs);
    };

    scheduleNext(ctx);
  }, [forceStopAllChannels]);

  const attachToExistingHold = useCallback(
    async (
      existingCtx: ActiveSessionContext,
      channelId: ManagedChannelId,
      handlers: ChannelHandler
    ): Promise<ManagedStartResult | null> => {
      const shared = await mintLiveSessionToken({
        sessionGroupId: existingCtx.sessionGroupId,
        existingHoldId: existingCtx.holdId,
        tokenCount: 1,
      });

      if (!shared.ok) {
        if (shared.code === 'GEMINI_KEY_MISSING') {
          setAuthMode('byok');
          return { ephemeralToken: '', liveModel: '', holdId: '', fallbackToByok: true };
        }
        if (shared.code === 'INSUFFICIENT_BALANCE') {
          onToastRef.current(
            isKoreanUi()
              ? '보유하신 통역 시간이 부족합니다. 시간 이용권을 충전해 주세요.'
              : 'Insufficient Time Pass balance. Please top up to continue.'
          );
          openBillingPage();
        } else {
          onToastRef.current(shared.error);
        }
        return null;
      }

      if (activeRef.current !== existingCtx) {
        if (!shared.reusedHold) {
          void settleLiveSessionHold(shared.holdId, true);
        }
        return null;
      }

      if (!shared.reusedHold) {
        existingCtx.holdId = shared.holdId;
        existingCtx.heldSeconds = shared.heldSeconds;
        scheduleRenewal(existingCtx);
      }
      existingCtx.channels.set(channelId, handlers);

      return {
        ephemeralToken: shared.ephemeralToken,
        liveModel: shared.liveModel,
        holdId: existingCtx.holdId,
      };
    },
    [openBillingPage, scheduleRenewal]
  );

  const acquireChannelSession = useCallback(
    async (
      channelId: ManagedChannelId,
      handlers: ChannelHandler
    ): Promise<ManagedStartResult | null> => {
      // 이미 다른 채널(예: Rx)이 실행 중이면 동일 홀드에 편승 → 중복 홀드·2배 과금 방지
      if (activeRef.current) {
        return attachToExistingHold(activeRef.current, channelId, handlers);
      }

      // 다른 채널이 초기 홀드를 발급 중인 경우 완료까지 대기 후 동일 홀드에 편승
      if (pendingAcquireRef.current) {
        const pending = await pendingAcquireRef.current;
        if (!pending.ok || activeRef.current !== pending.ctx) {
          return null;
        }
        return attachToExistingHold(pending.ctx, channelId, handlers);
      }

      const currentBalance = wallet?.balanceSeconds ?? 0;
      if (evaluateBalanceAlert(currentBalance) === 'exhausted') {
        onToastRef.current(
          isKoreanUi()
            ? '잔여 통역 시간이 부족합니다(최소 10초 필요). 이용권을 충전해 주세요.'
            : 'Insufficient balance (at least 10 seconds required). Please top up.'
        );
        openBillingPage();
        return null;
      }

      cancelledDuringAcquireRef.current = false;
      const acquirePromise = (async (): Promise<
        | { ok: true; ctx: ActiveSessionContext; ephemeralToken: string; liveModel: string }
        | { ok: false; fallbackToByok?: boolean }
      > => {
        const sessionGroupId =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `ts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

        const minted = await mintLiveSessionToken({ sessionGroupId, tokenCount: 1 });
        if (!minted.ok) {
          if (minted.code === 'GEMINI_KEY_MISSING') {
            setAuthMode('byok');
            return { ok: false, fallbackToByok: true };
          }
          if (minted.code === 'INSUFFICIENT_BALANCE') {
            setWallet((prev) => (prev ? { ...prev, balanceSeconds: 0 } : prev));
            onToastRef.current(
              isKoreanUi()
                ? '보유하신 통역 시간이 부족합니다. 시간 이용권을 충전해 주세요.'
                : 'Insufficient Time Pass balance. Please top up to continue.'
            );
            openBillingPage();
          } else {
            onToastRef.current(minted.error);
          }
          return { ok: false };
        }

        if (cancelledDuringAcquireRef.current) {
          void settleLiveSessionHold(minted.holdId, true);
          return { ok: false };
        }

        const baseBalanceSeconds = minted.remainingBalanceSeconds + minted.heldSeconds;
        setWallet((prev) =>
          prev
            ? { ...prev, balanceSeconds: baseBalanceSeconds, liveModel: minted.liveModel }
            : prev
        );

        const channels = new Map<ManagedChannelId, ChannelHandler>();
        channels.set(channelId, handlers);

        const ctx: ActiveSessionContext = {
          holdId: minted.holdId,
          heldSeconds: minted.heldSeconds,
          sessionGroupId,
          sessionStartedAtMs: Date.now(),
          baseBalanceSeconds,
          warnedHour: false,
          warnedLow1m: false,
          everReady: false,
          channels,
        };
        activeRef.current = ctx;
        setSessionDisplayBaseSeconds(baseBalanceSeconds);
        setSessionElapsedSeconds(0);
        setSessionActive(true);

        scheduleRenewal(ctx);

        if (tickerRef.current) {
          clearInterval(tickerRef.current);
        }
        tickerRef.current = setInterval(() => {
          const current = activeRef.current;
          if (!current) return;

          const elapsed = Math.max(0, Math.floor((Date.now() - current.sessionStartedAtMs) / 1000));
          setSessionElapsedSeconds(elapsed);

          const approxRemaining = Math.max(0, current.baseBalanceSeconds - elapsed);
          if (!current.warnedLow1m && approxRemaining > 0 && approxRemaining <= 60) {
            current.warnedLow1m = true;
            onToastRef.current(
              isKoreanUi()
                ? '⏱ 잔여 통역 시간이 1분 이하입니다. 곧 세션이 종료될 수 있습니다.'
                : '⏱ Less than 1 minute of Time Pass balance remaining.'
            );
          }

          if (!current.warnedHour && elapsed >= SESSION_WARN_SECONDS) {
            current.warnedHour = true;
            onToastRef.current(
              isKoreanUi()
                ? '⏱ 연속 통역 1시간이 경과했습니다. 최대 2시간 경과 시 안전하게 자동 종료됩니다.'
                : '⏱ 1 hour continuous session reached. Auto-stops at 2 hours for safety.'
            );
          }

          if (elapsed >= MAX_SESSION_SECONDS) {
            const holdToSettle = current.holdId;
            forceStopAllChannels(
              current,
              isKoreanUi()
                ? '연속 통역 최대 시간(2시간)에 도달하여 자동 종료되었습니다.'
                : 'Session automatically stopped at the 2-hour maximum duration.'
            );
            void settleLiveSessionHold(holdToSettle, false).then((res) => {
              if (res.ok) {
                setWallet((prev) =>
                  prev ? { ...prev, balanceSeconds: res.balanceSeconds } : prev
                );
              }
            });
          }
        }, 1000);

        return {
          ok: true,
          ctx,
          ephemeralToken: minted.ephemeralToken,
          liveModel: minted.liveModel,
        };
      })();

      pendingAcquireRef.current = acquirePromise;
      try {
        const created = await acquirePromise;
        if (!created.ok) {
          return created.fallbackToByok
            ? { ephemeralToken: '', liveModel: '', holdId: '', fallbackToByok: true }
            : null;
        }

        return {
          ephemeralToken: created.ephemeralToken,
          liveModel: created.liveModel,
          holdId: created.ctx.holdId,
        };
      } finally {
        if (pendingAcquireRef.current === acquirePromise) {
          pendingAcquireRef.current = null;
        }
      }
    },
    [attachToExistingHold, forceStopAllChannels, openBillingPage, scheduleRenewal, wallet?.balanceSeconds]
  );

  const releaseChannelSession = useCallback(
    async (channelId: ManagedChannelId, forceFullRefund = false) => {
      const ctx = activeRef.current;
      if (!ctx) {
        if (pendingAcquireRef.current) {
          cancelledDuringAcquireRef.current = true;
        }
        return;
      }
      ctx.channels.delete(channelId);
      if (ctx.channels.size === 0) {
        await endManagedSession(forceFullRefund);
      }
    },
    [endManagedSession]
  );

  const markSessionReady = useCallback(() => {
    if (activeRef.current) {
      activeRef.current.everReady = true;
    }
  }, []);

  const beginManagedSession = useCallback(
    async (handlers: ChannelHandler) => acquireChannelSession('rx', handlers),
    [acquireChannelSession]
  );

  const acquireDualChannelSession = useCallback(
    async (
      rxHandlers: ChannelHandler,
      txHandlers: ChannelHandler
    ): Promise<ManagedDualStartResult | null> => {
      if (pendingAcquireRef.current) {
        const pending = await pendingAcquireRef.current;
        if (!pending.ok || activeRef.current !== pending.ctx) {
          return null;
        }
      }

      if (activeRef.current) {
        const [rxRes, txRes] = await Promise.all([
          attachToExistingHold(activeRef.current, 'rx', rxHandlers),
          attachToExistingHold(activeRef.current, 'tx', txHandlers),
        ]);
        if (!rxRes || !txRes) {
          if (rxRes?.fallbackToByok || txRes?.fallbackToByok) {
            return { rxToken: '', txToken: '', liveModel: '', holdId: '', fallbackToByok: true };
          }
          return null;
        }
        return {
          rxToken: rxRes.ephemeralToken,
          txToken: txRes.ephemeralToken,
          liveModel: rxRes.liveModel || txRes.liveModel,
          holdId: rxRes.holdId || txRes.holdId,
        };
      }

      const currentBalance = wallet?.balanceSeconds ?? 0;
      if (evaluateBalanceAlert(currentBalance) === 'exhausted') {
        onToastRef.current(
          isKoreanUi()
            ? '잔여 통역 시간이 부족합니다(최소 10초 필요). 이용권을 충전해 주세요.'
            : 'Insufficient balance (at least 10 seconds required). Please top up.'
        );
        openBillingPage();
        return null;
      }

      cancelledDuringAcquireRef.current = false;
      let mintedDualTokens: [string, string] = ['', ''];

      const acquirePromise = (async (): Promise<
        | { ok: true; ctx: ActiveSessionContext; ephemeralToken: string; liveModel: string }
        | { ok: false; fallbackToByok?: boolean }
      > => {
        const sessionGroupId =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `ts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

        const minted = await mintLiveSessionToken({ sessionGroupId, tokenCount: 2 });
        if (!minted.ok) {
          if (minted.code === 'GEMINI_KEY_MISSING') {
            setAuthMode('byok');
            return { ok: false, fallbackToByok: true };
          }
          if (minted.code === 'INSUFFICIENT_BALANCE') {
            setWallet((prev) => (prev ? { ...prev, balanceSeconds: 0 } : prev));
            onToastRef.current(
              isKoreanUi()
                ? '보유하신 통역 시간이 부족합니다. 시간 이용권을 충전해 주세요.'
                : 'Insufficient Time Pass balance. Please top up to continue.'
            );
            openBillingPage();
          } else {
            onToastRef.current(minted.error);
          }
          return { ok: false };
        }

        if (cancelledDuringAcquireRef.current) {
          void settleLiveSessionHold(minted.holdId, true);
          return { ok: false };
        }

        const tokens =
          minted.ephemeralTokens && minted.ephemeralTokens.length >= 2
            ? [minted.ephemeralTokens[0], minted.ephemeralTokens[1]]
            : [minted.ephemeralToken, minted.ephemeralToken];
        mintedDualTokens = [tokens[0], tokens[1]];

        const baseBalanceSeconds = minted.remainingBalanceSeconds + minted.heldSeconds;
        setWallet((prev) =>
          prev
            ? { ...prev, balanceSeconds: baseBalanceSeconds, liveModel: minted.liveModel }
            : prev
        );

        const channels = new Map<ManagedChannelId, ChannelHandler>();
        channels.set('rx', rxHandlers);
        channels.set('tx', txHandlers);

        const ctx: ActiveSessionContext = {
          holdId: minted.holdId,
          heldSeconds: minted.heldSeconds,
          sessionGroupId,
          sessionStartedAtMs: Date.now(),
          baseBalanceSeconds,
          warnedHour: false,
          warnedLow1m: false,
          everReady: false,
          channels,
        };
        activeRef.current = ctx;
        setSessionDisplayBaseSeconds(baseBalanceSeconds);
        setSessionElapsedSeconds(0);
        setSessionActive(true);

        scheduleRenewal(ctx);

        if (tickerRef.current) {
          clearInterval(tickerRef.current);
        }
        tickerRef.current = setInterval(() => {
          const current = activeRef.current;
          if (!current) return;

          const elapsed = Math.max(0, Math.floor((Date.now() - current.sessionStartedAtMs) / 1000));
          setSessionElapsedSeconds(elapsed);

          const approxRemaining = Math.max(0, current.baseBalanceSeconds - elapsed);
          if (!current.warnedLow1m && approxRemaining > 0 && approxRemaining <= 60) {
            current.warnedLow1m = true;
            onToastRef.current(
              isKoreanUi()
                ? '⏱ 잔여 통역 시간이 1분 이하입니다. 곧 세션이 종료될 수 있습니다.'
                : '⏱ Less than 1 minute of Time Pass balance remaining.'
            );
          }

          if (!current.warnedHour && elapsed >= SESSION_WARN_SECONDS) {
            current.warnedHour = true;
            onToastRef.current(
              isKoreanUi()
                ? '⏱ 연속 통역 1시간이 경과했습니다. 최대 2시간 경과 시 안전하게 자동 종료됩니다.'
                : '⏱ 1 hour continuous session reached. Auto-stops at 2 hours for safety.'
            );
          }

          if (elapsed >= MAX_SESSION_SECONDS) {
            const holdToSettle = current.holdId;
            forceStopAllChannels(
              current,
              isKoreanUi()
                ? '연속 통역 최대 시간(2시간)에 도달하여 자동 종료되었습니다.'
                : 'Session automatically stopped at the 2-hour maximum duration.'
            );
            void settleLiveSessionHold(holdToSettle, false).then((res) => {
              if (res.ok) {
                setWallet((prev) =>
                  prev ? { ...prev, balanceSeconds: res.balanceSeconds } : prev
                );
              }
            });
          }
        }, 1000);

        return {
          ok: true,
          ctx,
          ephemeralToken: tokens[0],
          liveModel: minted.liveModel,
        };
      })();

      pendingAcquireRef.current = acquirePromise;
      try {
        const created = await acquirePromise;
        if (!created.ok) {
          return created.fallbackToByok
            ? { rxToken: '', txToken: '', liveModel: '', holdId: '', fallbackToByok: true }
            : null;
        }
        return {
          rxToken: mintedDualTokens[0],
          txToken: mintedDualTokens[1],
          liveModel: created.liveModel,
          holdId: created.ctx.holdId,
        };
      } finally {
        if (pendingAcquireRef.current === acquirePromise) {
          pendingAcquireRef.current = null;
        }
      }
    },
    [attachToExistingHold, forceStopAllChannels, openBillingPage, scheduleRenewal, wallet?.balanceSeconds]
  );

  // 탭/앱 비정상 종료(pagehide / beforeunload) 시 동기 keepalive 정산 호출
  useEffect(() => {
    const handleUnload = () => {
      const ctx = activeRef.current;
      if (ctx && !settlingRef.current) {
        settleLiveSessionHoldKeepalive(ctx.holdId, !ctx.everReady);
      }
    };

    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.removeEventListener('pagehide', handleUnload);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, []);

  // 언마운트 시 활성 홀드 정리
  useEffect(() => {
    return () => {
      cancelledDuringAcquireRef.current = true;
      clearTimers();
      const ctx = activeRef.current;
      activeRef.current = null;
      if (ctx) {
        void settleLiveSessionHold(ctx.holdId, !ctx.everReady);
      }
    };
  }, [clearTimers]);

  const serverBalanceSeconds = wallet?.balanceSeconds ?? 0;
  const displayBalanceSeconds = sessionActive
    ? Math.max(0, sessionDisplayBaseSeconds - sessionElapsedSeconds)
    : serverBalanceSeconds;

  const isManagedReady = walletStatus === 'ready' && (wallet?.managedEnabled ?? false);
  const canStartManaged = authMode === 'managed' && isManagedReady && serverBalanceSeconds >= MIN_START_SECONDS;

  return {
    walletStatus,
    wallet,
    authProfile,
    authMode,
    setAuthMode,
    isManagedReady,
    canStartManaged,
    sessionActive,
    sessionElapsedSeconds,
    displayBalanceSeconds,
    refreshWallet,
    openBillingPage,
    acquireChannelSession,
    acquireDualChannelSession,
    releaseChannelSession,
    markSessionReady,
    beginManagedSession,
    endManagedSession,
  };
}
