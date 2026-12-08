const TOSS_PAYMENTS_URL = 'https://api.tosspayments.com/v1/payments';
const TOSS_TIMEOUT_MS = 8_000;

export type TossPaymentIdentity = {
  orderId: string;
  paymentKey: string;
  amountKrw: number;
};

type TossFinalStatus = 'DONE' | 'CANCELED';
export type TossPayload = Record<string, unknown>;

type TossResult = { httpStatus: number; payload: TossPayload };

async function requestToss(
  url: string,
  secret: string,
  request?: { body: TossPayload; idempotencyKey: string },
): Promise<TossResult> {
  const headers = new Headers({ Authorization: `Basic ${btoa(`${secret}:`)}` });
  if (request) {
    headers.set('Content-Type', 'application/json');
    headers.set('Idempotency-Key', request.idempotencyKey);
  }
  try {
    const res = await fetch(url, {
      method: request ? 'POST' : 'GET',
      headers,
      body: request ? JSON.stringify(request.body) : undefined,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(TOSS_TIMEOUT_MS),
    });
    const json: unknown = await res.json().catch(() => null);
    const payload = json && typeof json === 'object' && !Array.isArray(json) ? json as TossPayload : {};
    return { httpStatus: res.status, payload };
  } catch {
    // A transport error cannot establish whether a POST succeeded.
    return { httpStatus: 0, payload: {} };
  }
}

export function isValidTossPaymentKey(key: string): boolean {
  return /^[!-~]{1,200}$/.test(key) && key !== '.' && key !== '..';
}

export function isValidTossOrderId(orderId: string): boolean {
  return /^[A-Za-z0-9_=-]{6,64}$/.test(orderId);
}

export function lookupTossPayment(secret: string, paymentKey: string): Promise<TossResult> {
  return requestToss(`${TOSS_PAYMENTS_URL}/${encodeURIComponent(paymentKey)}`, secret);
}

export function approveTossPayment(secret: string, payment: TossPaymentIdentity): Promise<TossResult> {
  const { orderId, paymentKey, amountKrw } = payment;
  return requestToss(`${TOSS_PAYMENTS_URL}/confirm`, secret, {
    idempotencyKey: `confirm-${orderId}-${paymentKey}`,
    body: { orderId, paymentKey, amount: amountKrw },
  });
}

export function cancelTossPayment(secret: string, payment: TossPaymentIdentity): Promise<TossResult> {
  return requestToss(`${TOSS_PAYMENTS_URL}/${encodeURIComponent(payment.paymentKey)}/cancel`, secret, {
    idempotencyKey: `self-refund-${payment.orderId}`,
    body: { cancelReason: '고객 미사용 7일 이내 청약철회(전액환불)' },
  });
}

export function isVerifiedTossSnapshot(
  result: TossResult,
  identity: TossPaymentIdentity,
  status: TossFinalStatus,
): boolean {
  const { httpStatus, payload } = result;
  return httpStatus >= 200 && httpStatus < 300 &&
    payload.orderId === identity.orderId && payload.paymentKey === identity.paymentKey &&
    payload.currency === 'KRW' && payload.totalAmount === identity.amountKrw && payload.status === status &&
    payload.balanceAmount === (status === 'DONE' ? identity.amountKrw : 0);
}

const DEFINITE_CANCELLATION_REJECTIONS = new Set([
  'NOT_CANCELABLE_AMOUNT',
  'NOT_CANCELABLE_PAYMENT',
  'EXCEED_MAX_REFUND_DUE',
  'NOT_CANCELABLE_PAYMENT_FOR_DORMANT_USER',
  'EXCEED_CANCEL_LIMIT',
]);

function isDefinitiveTossRefundRejection(result: TossResult): boolean {
  return result.httpStatus === 403 && typeof result.payload.code === 'string' &&
    DEFINITE_CANCELLATION_REJECTIONS.has(result.payload.code);
}

type TossRefundOutcome =
  | { status: 'canceled' | 'rejected'; snapshot: TossPayload }
  | { status: 'pending' };

export async function reconcileTossRefund(
  secret: string,
  payment: TossPaymentIdentity,
  canReplay: boolean,
): Promise<TossRefundOutcome> {
  const beforeCancel = await lookupTossPayment(secret, payment.paymentKey);
  if (isVerifiedTossSnapshot(beforeCancel, payment, 'CANCELED')) {
    return { status: 'canceled', snapshot: beforeCancel.payload };
  }
  if (!canReplay || !isVerifiedTossSnapshot(beforeCancel, payment, 'DONE')) {
    return { status: 'pending' };
  }

  const cancel = await cancelTossPayment(secret, payment);
  if (isVerifiedTossSnapshot(cancel, payment, 'CANCELED')) {
    return { status: 'canceled', snapshot: cancel.payload };
  }

  const afterCancel = await lookupTossPayment(secret, payment.paymentKey);
  if (isVerifiedTossSnapshot(afterCancel, payment, 'CANCELED')) {
    return { status: 'canceled', snapshot: afterCancel.payload };
  }
  if (isDefinitiveTossRefundRejection(cancel) && isVerifiedTossSnapshot(afterCancel, payment, 'DONE')) {
    return { status: 'rejected', snapshot: afterCancel.payload };
  }
  return { status: 'pending' };
}
