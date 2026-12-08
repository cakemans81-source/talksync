import { createClient } from '@supabase/supabase-js';

// ─────────────────────────────────────────────
// Supabase 클라이언트 (브라우저/Electron용)
// createClient (localStorage 기반) 사용 — Electron 정적 앱에서
// createBrowserClient(쿠키 기반)는 세션이 유지되지 않음
// ─────────────────────────────────────────────

function createSupabaseClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { flowType: 'pkce', detectSessionInUrl: false } }
  );
}

let client: ReturnType<typeof createSupabaseClient> | null = null;
export function getSupabaseClient() {
  if (!client) client = createSupabaseClient();
  return client;
}

// ── 현재 로그인한 사용자 조회 ────────────────
export async function getCurrentUser() {
  const supabase = getSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user;
}
