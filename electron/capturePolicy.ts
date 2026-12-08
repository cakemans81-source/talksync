import { isTrustedAppUrl } from './securityPolicy';

type Frame = { url: string };
export function isStudioFrame(frame: Frame | null, mainFrame: Frame | null, isDev: boolean): boolean {
  if (!frame || frame !== mainFrame) return false;
  try {
    return isTrustedAppUrl(frame.url, isDev) && /^\/studio(?:\/|$)/.test(new URL(frame.url).pathname);
  } catch { return false; }
}

export function isAllowedDisplayRequest(
  frame: Frame | null, mainFrame: Frame | null, isDev: boolean,
  securityOrigin: string, userGesture: boolean, videoRequested: boolean,
): boolean {
  return isStudioFrame(frame, mainFrame, isDev) && userGesture && videoRequested &&
    isTrustedAppUrl(securityOrigin, isDev);
}
