import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const owner = 'e106c9a2-2c3e-4aad-8463-7b3ef0a1dffc';
const other = '268f5abf-62fd-4a68-9012-be4660ad9d91';
const paymentId = 'a3985c88-5b20-4914-ad58-264b265ab0dc';
const orderId = 'TS_142f8666-1eb7-4d53-9eed-a6fe97114261';
const paymentKey = 'synthetic_payment';
const amountKrw = 9_900;
const paid = { paymentKey, orderId, totalAmount: amountKrw, balanceAmount: amountKrw, currency: 'KRW', status: 'DONE' };
const canceled = { ...paid, status: 'CANCELED', balanceAmount: 0 };
const reserved = {
  paymentKey, orderId, amountKrw, balanceSeconds: 87, debitedSeconds: 7200,
  attemptId: '40af0c64-06fb-41a6-a6fd-160a53f947b6', status: 'REFUND_PENDING', canReplay: true,
};

let handler;
const handlers = {};
const stub = Symbol.for('talksync-toss-test-client');
globalThis.Deno = {
  serve: (value) => { handler = value; },
  env: { get: (name) => name === 'ALLOWED_CORS_ORIGINS' ? undefined : 'synthetic_value' },
};
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'https://esm.sh/@supabase/supabase-js@2') {
      return { url: "data:text/javascript,export const createClient=()=>globalThis[Symbol.for('talksync-toss-test-client')]", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
try {
  for (const name of ['confirm', 'refund', 'webhook']) {
    await import(`../toss-${name}/index.ts`);
    handlers[name] = handler;
  }
} finally {
  hooks.deregister();
}

function setup(t, { provider = [], rpc = {}, existing = false, canReplay = true } = {}) {
  const orders = [{ user_id: owner, order_id: orderId, amount_krw: amountKrw }];
  const payments = existing ? [{ user_id: owner, order_id: orderId, amount_krw: amountKrw, payment_key: paymentKey }] : [];
  const calls = [];
  globalThis[stub] = {
    auth: { getUser: async (id) => ({ data: { user: { id } } }) },
    from(table) {
      const filters = [];
      let inserted;
      return {
        insert(data) { inserted = data; return this; },
        select() { return this; },
        eq(column, value) { filters.push([column, value]); return this; },
        async single() {
          assert.equal(table, 'toss_checkout_orders');
          calls.push({ inserted });
          return { data: { order_id: orderId } };
        },
        async maybeSingle() {
          const rows = table === 'toss_checkout_orders' ? orders : table === 'payments' ? payments : [];
          return { data: rows.find(row => filters.every(([column, value]) => row[column] === value)) ?? null };
        },
      };
    },
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === 'reserve_toss_refund') return { data: { ...reserved, canReplay } };
      assert.ok(Object.hasOwn(rpc, name), `Unexpected RPC: ${name}`);
      return rpc[name];
    },
  };
  t.after(() => { delete globalThis[stub]; });
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    calls.push({ method: options.method, key: options.headers.get('Idempotency-Key') });
    assert.ok(provider.length, 'Unexpected provider call');
    const result = provider.shift();
    if (result instanceof Error) throw result;
    return Response.json(result.body, { status: result.status ?? 200 });
  });
  t.after(() => assert.equal(provider.length, 0));
  return calls;
}

function request(name, user, payload) {
  return handlers[name](new Request('http://localhost/', {
    method: 'POST',
    headers: user ? { Authorization: `Bearer ${user}` } : undefined,
    body: JSON.stringify(payload),
  }));
}

test('creation stores verified owner and catalog price, account switching never calls Toss', async (t) => {
  const calls = setup(t);
  const order = { action: 'create-order', expectedUserId: owner, planId: 'pass_2h', amount: 1 };
  assert.equal((await request('confirm', other, order)).status, 409);
  assert.equal((await request('confirm', owner, { ...order, planId: '__proto__' })).status, 400);
  assert.equal((await request('confirm', owner, order)).status, 200);
  assert.deepEqual(calls, [{ inserted: {
    user_id: owner, plan_id: 'pass_2h', order_name: 'TalkSync 2시간 이용권',
    amount_krw: 9900, credited_seconds: 7200,
  } }]);
  assert.equal((await request('confirm', other, { orderId, paymentKey, amount: amountKrw })).status, 404);
  assert.equal((await request('confirm', owner, { orderId, paymentKey, amount: 1 })).status, 400);
  assert.equal(calls.length, 1);
});

test('approval response loss is reconciled by provider lookup for the stored owner', async (t) => {
  const calls = setup(t, {
    provider: [new Error('synthetic timeout'), { body: paid }],
    rpc: { apply_verified_toss_payment: { data: { found: true, status: 'DONE', creditedSeconds: 7200 } } },
  });
  const res = await request('confirm', owner, { orderId, paymentKey, amount: amountKrw });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).creditedSeconds, 7200);
  assert.deepEqual(calls.map(call => call.method ?? call.name), ['POST', 'GET', 'apply_verified_toss_payment']);
  assert.equal(calls[2].args.p_user_id, owner);
});

test('existing order replay verifies via GET and never sends another approval', async (t) => {
  const calls = setup(t, {
    existing: true,
    provider: [{ body: paid }],
    rpc: { apply_verified_toss_payment: { data: { found: true, status: 'DONE', alreadyProcessed: true } } },
  });
  const res = await request('confirm', owner, { orderId, paymentKey, amount: amountKrw });
  assert.equal((await res.json()).alreadyProcessed, true);
  assert.deepEqual(calls.map(call => call.method ?? call.name), ['GET', 'apply_verified_toss_payment']);
});

test('refund timeout and processing conflict retain the reservation and reuse the same key', async (t) => {
  const calls = setup(t, {
    provider: [
      { body: paid }, new Error('synthetic timeout'), { body: paid },
      { body: paid }, { status: 409, body: { code: 'IDEMPOTENT_REQUEST_PROCESSING' } }, { body: paid },
    ],
  });
  for (const _ of [1, 2]) {
    const res = await request('refund', owner, { paymentId });
    assert.equal(res.status, 202);
    assert.deepEqual(await res.json(), { ok: true, status: 'pending' });
  }
  assert.deepEqual(calls.filter(call => call.method === 'POST').map(call => call.key), [
    `self-refund-${orderId}`, `self-refund-${orderId}`,
  ]);
  assert.equal(calls.filter(call => call.name).every(call => call.name === 'reserve_toss_refund'), true);
});

test('verified cancellation with DB failure never reports a completed refund', async (t) => {
  const calls = setup(t, {
    provider: [{ body: canceled }],
    rpc: { apply_verified_toss_payment: { error: { code: 'synthetic_database_error' } } },
  });
  const res = await request('refund', owner, { paymentId });
  assert.equal(res.status, 202);
  assert.deepEqual(await res.json(), { ok: true, status: 'pending' });
  assert.deepEqual(calls.map(call => call.method ?? call.name), ['reserve_toss_refund', 'GET', 'apply_verified_toss_payment']);
});

test('definite refusal requires verified unchanged payment and a successful release', async (t) => {
  setup(t, {
    provider: [{ body: paid }, { status: 403, body: { code: 'EXCEED_MAX_REFUND_DUE' } }, { body: paid }],
    rpc: { release_rejected_toss_refund: { data: 'RELEASED' } },
  });
  const res = await request('refund', owner, { paymentId });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'TOSS_CANCEL_REJECTED');
});

test('expired refund key only checks the existing payment state', async (t) => {
  const calls = setup(t, { canReplay: false, provider: [{ body: paid }] });
  assert.equal((await request('refund', owner, { paymentId })).status, 202);
  assert.deepEqual(calls.map(call => call.method ?? call.name), ['reserve_toss_refund', 'GET']);
});

test('webhook uses verified status and exposes just a receipt acknowledgement', async (t) => {
  const calls = setup(t, {
    provider: [{ body: canceled }],
    rpc: { apply_verified_toss_payment: { data: { status: 'CANCELED', balanceSeconds: 599 } } },
  });
  const res = await request('webhook', null, { eventType: 'PAYMENT_STATUS_CHANGED', data: { paymentKey, orderId: 'different_order', status: 'DONE' } });
  assert.deepEqual(await res.json(), { ok: true });
  assert.deepEqual(calls[1].args, { p_snapshot: canceled, p_user_id: null });
});
