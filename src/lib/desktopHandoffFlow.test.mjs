import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// Run the shipped browser, renderer and Edge code, with isolated browser profiles and an in-memory database.
function loadModule(file, imports, globals = {}) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  runInNewContext(js, {
    exports, require: name => { assert.ok(name in imports, name); return imports[name]; },
    URL, URLSearchParams, crypto, TextEncoder, Request, Response, ...globals,
  }, { filename: file });
  return exports;
}

const user = { id: 'owner', email: 'owner@example.invalid', app_metadata: { provider: 'google' } };
const browserSession = { user, access_token: 'fixture-session' };
const rows = new Map();
const database = {
  auth: {
    getUser: async jwt => ({ data: { user: jwt === browserSession.access_token ? user : null } }),
    admin: { generateLink: async () => ({ data: { user, properties: { hashed_token: 'fixture-otp' } } }) },
  },
  from(table) {
    assert.equal(table, 'desktop_auth_handoffs');
    return {
      insert: async row => { rows.set(row.ticket_hash, row); return {}; },
      delete() {
        const conditions = [];
        return {
          lte: async () => ({}),
          eq(field, value) { conditions.push(row => row[field] === value); return this; },
          gt(field, value) { conditions.push(row => row[field] > value); return this; },
          select() { return this; },
          maybeSingle: async () => {
            for (const [hash, row] of rows) {
              if (conditions.every(matches => matches(row))) {
                rows.delete(hash);
                return { data: row };
              }
            }
            return { data: null };
          },
        };
      },
    };
  },
};

let serve;
const deno = { env: { get: () => 'fixture' }, serve: handler => { serve = handler; } };
const cors = loadModule('../../supabase/functions/_shared/cors.ts', {}, { Deno: deno });
loadModule('../../supabase/functions/desktop-handoff/index.ts', {
  'https://esm.sh/@supabase/supabase-js@2': { createClient: () => database }, '../_shared/cors.ts': cors,
}, { Deno: deno });
const dispatch = (url, options) => serve(new Request(url, options));
const endpoint = 'https://fixture.invalid/functions/v1/desktop-handoff';
const post = (body, headers = {}) => dispatch(endpoint, { method: 'POST', body: JSON.stringify(body), headers });

function makeClient(window, auth) {
  const state = new Map();
  const localStorage = {
    getItem: key => state.get(key) ?? null,
    setItem: (key, value) => state.set(key, value),
    removeItem: key => state.delete(key),
  };
  return loadModule('./desktopAuthHandoff.ts', {
    './handoffBinding': loadModule('./handoffBinding.ts', {}),
    './release': { PRODUCTION_WEB_URL: 'https://fixture.invalid' },
    './authSafeguards': { formatOAuthCallbackError: () => null },
    './studioI18n': { isKoreanUi: () => false },
    './supabase': { getSupabaseClient: () => ({ auth }) },
  }, {
    window, localStorage, fetch: dispatch,
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://fixture.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture' } },
  });
}

let browserApproval;
let deviceSession = null;
let otpCount = 0;
const browserWindow = { location: { href: '' } };
const desktopWindow = { electronAPI: { isElectron: true, openExternal: url => { browserApproval = new URL(url); } } };
const desktop = makeClient(desktopWindow, {
  getSession: async () => ({ data: { session: deviceSession } }),
  verifyOtp: async options => {
    assert.equal(options.token_hash, 'fixture-otp');
    otpCount++;
    deviceSession = { user };
    return {};
  },
});
const browserAuth = { getSession: async () => ({ data: { session: browserSession } }) };
const browser = makeClient(browserWindow, browserAuth);
await browser.launchDesktopAppWithHandoff();
await desktop.processElectronAuthDeepLink(browserWindow.location.href);
assert.equal(browserApproval.pathname, '/auth/desktop/');
await assert.rejects(makeClient(browserWindow, browserAuth).approveBrowserHandoff(browserApproval.hash));
const approved = await browser.approveBrowserHandoff(browserApproval.hash);
await assert.rejects(browser.approveBrowserHandoff(browserApproval.hash));
assert.equal(rows.size, 1);
const ticket = new URL(approved).searchParams.get('ticket');
assert.equal((await post({ action: 'consume', ticket })).status, 400);
assert.equal((await post({ action: 'consume', ticket, verifier: '0'.repeat(64) })).status, 400);
assert.equal(rows.size, 1);
assert.equal((await desktop.processElectronAuthDeepLink(approved)).signedIn, true);
assert.equal(rows.size, 0);
assert.equal(otpCount, 1);
assert.equal((await desktop.processElectronAuthDeepLink(approved)).signedIn, false);
assert.equal(otpCount, 1);
browserApproval = null;
await desktop.processElectronAuthDeepLink(browserWindow.location.href);
assert.equal(browserApproval, null);
console.log('PASS: bound browser → device → Edge handoff, cross-profile rejection, one-time exchange and existing-session preservation.');
