import path from 'path';

const RESERVED_WINDOWS_NAMES = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
const MAX_URL_LENGTH = 2048;

/**
 * Checks whether a URL belongs to our trusted Electron renderer origin.
 */
export function isTrustedAppUrl(rawUrl: string, isDev: boolean): boolean {
  if (!rawUrl || rawUrl.length > MAX_URL_LENGTH) return false;
  try {
    const url = new URL(rawUrl);
    if (url.protocol === 'app:' && url.hostname === 'localhost') {
      return true;
    }
    if (
      isDev &&
      url.protocol === 'http:' &&
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1') &&
      url.port === '3000'
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Checks whether an external URL is safe to hand off to shell.openExternal().
 */
export function isAllowedExternalUrl(rawUrl: string, isDev: boolean): boolean {
  if (!rawUrl || rawUrl.length > MAX_URL_LENGTH) return false;
  try {
    const url = new URL(rawUrl);
    if (url.username || url.password) return false;
    if (url.protocol === 'https:') return true;
    if (
      isDev &&
      url.protocol === 'http:' &&
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Checks whether a deep link matches TalkSync's OAuth or billing callback routes.
 */
export function isValidTalkSyncDeepLink(rawUrl: string): boolean {
  if (!rawUrl || rawUrl.length > MAX_URL_LENGTH) return false;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'talksync:' || url.username || url.password || url.port || url.hash) return false;
    if (url.hostname === 'auth') {
      return ['/callback', '/handoff', '/open'].includes(url.pathname) &&
        !url.searchParams.has('access_token') && !url.searchParams.has('refresh_token');
    }
    return url.hostname === 'billing' && ['/complete', '/cancel'].includes(url.pathname);
  } catch {
    return false;
  }
}

export function extractDeepLinkFromArgv(argv: readonly string[]): string | null {
  for (const arg of argv) {
    if (typeof arg === 'string' && isValidTalkSyncDeepLink(arg)) {
      return arg;
    }
  }
  return null;
}

/**
 * Sanitizes a WAV filename against path traversal, reserved Windows device names, and invalid extensions.
 */
export function sanitizeWavFilename(rawName: string): string {
  const baseOnly = path.win32.basename(String(rawName ?? '')).replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_');
  const trimmed = baseOnly.replace(/[. ]+$/g, '');
  let stem = trimmed.replace(/\.wav$/i, '').replace(/[. ]+$/g, '');
  if (!stem || RESERVED_WINDOWS_NAMES.test(stem)) {
    stem = 'TalkSync_audio';
  }
  const safeStem = stem.slice(0, 116);
  return `${safeStem}.wav`;
}

/**
 * Content-Security-Policy header applied to responses served over app://localhost.
 */
export function buildAppContentSecurityPolicy(isDev: boolean): string {
  return [
    "default-src 'self' app:",
    `script-src 'self' app: 'unsafe-inline' 'wasm-unsafe-eval' blob:${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' app: 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' app: data: https://fonts.gstatic.com",
    "img-src 'self' app: data: blob: https://lh3.googleusercontent.com",
    "media-src 'self' app: blob: data:",
    "worker-src 'self' app: blob:",
    `connect-src 'self' app: blob: data: https://*.supabase.co wss://*.supabase.co https://generativelanguage.googleapis.com wss://generativelanguage.googleapis.com${isDev ? ' http://localhost:3000 ws://localhost:3000' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; ');
}
