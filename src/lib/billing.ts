/**
 * billing.ts — TalkSync 시간 이용권 카탈로그 · 원장 정산 수식 · 토스페이먼츠 주문 ID 규격 (SSOT)
 *
 * - Supabase Edge Functions / PostgreSQL 원장 RPC / 클라이언트 UI가 동일한 상수·수식을 공유합니다.
 * - CommonJS 단위 테스트(`billing.test.mjs`) 호환을 위해 경로 별칭(@/) 없이 순수 TypeScript로 작성합니다.
 */

export const TRIAL_GRANT_SECONDS = 600; // 신규 가입 시 10분 무료 체험
export const TOKEN_HOLD_SECONDS = 300; // 5분 단위 선점 홀드
export const TOKEN_GRACE_BUFFER_SECONDS = 120; // Google Ephemeral Token 만료 여유 2분
export const NEW_SESSION_EXPIRE_SECONDS = 90; // 발급 후 90초 이내 WebSocket 연결 시작 필요
export const SETTLEMENT_GRACE_MS = 5000; // 5초 미만 종료 시 전액 환불
export const SESSION_WARN_SECONDS = 3600; // 1시간 연속 통역 시 환기 토스트
export const MAX_SESSION_SECONDS = 7200; // 2시간 연속 통역 상한 자동 종료

export type TimePassPlanId = 'pass_2h' | 'pass_6h' | 'pass_15h';

export type TimePassPlan = {
  id: TimePassPlanId;
  name: string;
  hours: number;
  minutes: number;
  seconds: number;
  priceKrw: number;
  perHourKrw: number;
  badge: string | null;
  summary: string;
};

export const TIME_PASS_PLANS: readonly TimePassPlan[] = [
  {
    id: 'pass_2h',
    name: 'TalkSync 2시간 이용권',
    hours: 2,
    minutes: 120,
    seconds: 7200,
    priceKrw: 9900,
    perHourKrw: 4950,
    badge: null,
    summary: '가벼운 화상 면접 · 단기 미팅용',
  },
  {
    id: 'pass_6h',
    name: 'TalkSync 6시간 이용권',
    hours: 6,
    minutes: 360,
    seconds: 21600,
    priceKrw: 24900,
    perHourKrw: 4150,
    badge: '인기 · 16% 할인',
    summary: '주간 글로벌 스탠드업 · 해외 바이어 미팅용',
  },
  {
    id: 'pass_15h',
    name: 'TalkSync 15시간 이용권',
    hours: 15,
    minutes: 900,
    seconds: 54000,
    priceKrw: 49900,
    perHourKrw: 3327,
    badge: '실무 추천 · 33% 할인',
    summary: '상시 원격 근무 · 컨퍼런스 통역용',
  },
] as const;

export function getTimePassPlan(planId: string | null | undefined): TimePassPlan | null {
  if (!planId) return null;
  return TIME_PASS_PLANS.find((plan) => plan.id === planId) ?? null;
}

/**
 * 토스페이먼츠 orderId 규격(영문 대소문자, 숫자, -, _ 조합, 6~64자)에 맞춰 생성합니다.
 */
export function buildTossOrderId(
  planId: TimePassPlanId,
  userId: string,
  nowMs: number = Date.now(),
  rand?: string
): string {
  const cleanUserPrefix = (userId || 'anon')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 8) || 'anon';
  const ts = Math.max(0, Math.floor(nowMs)).toString(36);
  const rawRand =
    rand ??
    Math.random()
      .toString(36)
      .slice(2, 8);
  const cleanRand = rawRand.replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || '0000';
  return `TS_${planId}_${cleanUserPrefix}_${ts}_${cleanRand}`.slice(0, 64);
}

/**
 * orderId 접두사에서 planId를 안전하게 추출합니다.
 */
export function parsePlanIdFromOrderId(orderId: string | null | undefined): TimePassPlanId | null {
  if (!orderId) return null;
  const match = /^TS_(pass_2h|pass_6h|pass_15h)_[A-Za-z0-9_-]+$/.exec(orderId);
  if (!match) return null;
  return match[1] as TimePassPlanId;
}

/**
 * 현재 잔액에서 한 번의 통역 세션 홀드로 잡을 수 있는 최대 분 단위 시간(초)을 계산합니다.
 * 최소 통역 가능 단위는 60초(1분)입니다.
 */
export function computeHoldAllocation(
  balanceSeconds: number,
  requestedHoldSeconds: number = TOKEN_HOLD_SECONDS
): number {
  const safeBalance = Math.max(0, Math.floor(balanceSeconds));
  const safeRequested = Math.max(60, Math.floor(requestedHoldSeconds));
  if (safeBalance < 60) return 0;
  return Math.floor(Math.min(safeBalance, safeRequested) / 60) * 60;
}

/**
 * Ephemeral Token 만료 시간(초) 계산 — 홀드 시간보다 버퍼만큼 여유를 두어 중간 끊김을 방지합니다.
 */
export function computeTokenExpireSeconds(heldSeconds: number): number {
  return Math.max(180, Math.floor(heldSeconds) + TOKEN_GRACE_BUFFER_SECONDS);
}

/**
 * 홀드 정산 수식:
 * - forceFullRefund 또는 5초 미만(SETTLEMENT_GRACE_MS) 종료: 전액 환불(0초 차감)
 * - 5초 이상: 1분(60초) 단위 올림 차감, 최대 heldSeconds 한도
 *   (renew 주기가 heldSeconds*1000ms이면 만기 정산 시에도 Math.min(heldSeconds, ...) 덕분에 초과 차감 없음)
 */
export function computeHoldSettlement(
  heldSeconds: number,
  elapsedMs: number,
  forceFullRefund: boolean = false
): { chargedSeconds: number; refundedSeconds: number } {
  const safeHeld = Math.max(0, Math.floor(heldSeconds));
  if (safeHeld === 0) {
    return { chargedSeconds: 0, refundedSeconds: 0 };
  }
  if (forceFullRefund || elapsedMs < SETTLEMENT_GRACE_MS) {
    return { chargedSeconds: 0, refundedSeconds: safeHeld };
  }
  const safeElapsed = Math.max(0, elapsedMs);
  const rawCharged = Math.ceil(safeElapsed / 60000) * 60;
  const chargedSeconds = Math.min(safeHeld, Math.max(60, rawCharged));
  const refundedSeconds = safeHeld - chargedSeconds;
  return { chargedSeconds, refundedSeconds };
}

/**
 * 잔여 시간 한국어 포맷 ("2시간 5분", "10분", "1분 미만", "0분")
 */
export function formatRemainingTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s === 0) return '0분';
  if (s < 60) return '1분 미만';

  const totalMinutes = Math.floor(s / 60);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;

  if (hours > 0 && mins > 0) return `${hours}시간 ${mins}분`;
  if (hours > 0) return `${hours}시간`;
  return `${mins}분`;
}

/**
 * 실시간 카운트다운 포맷 ("10:00", "1:01:05")
 */
export function formatCountdownMmSs(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const mm = String(mins).padStart(hours > 0 ? 2 : 2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export type BalanceAlertLevel = 'exhausted' | 'critical_1m' | 'low_3m' | 'ok';

export function evaluateBalanceAlert(balanceSeconds: number): BalanceAlertLevel {
  const s = Math.max(0, Math.floor(balanceSeconds));
  if (s < 60) return 'exhausted';
  if (s <= 60) return 'critical_1m';
  if (s <= 180) return 'low_3m';
  return 'ok';
}
