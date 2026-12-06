import pkg from '../../package.json';

export const PRODUCTION_WEB_URL = 'https://talksync-nu.vercel.app';

export const APP_VERSION = pkg.version;
export const WINDOWS_INSTALLER_FILENAME = `TalkSync-Setup-v${APP_VERSION}.exe`;

// GitHub Releases 버전 표기 인스톨러 링크 (package.json version과 자동 동기화)
export const WINDOWS_INSTALLER_URL =
  `https://github.com/cakemans81-source/talksync/releases/download/v${APP_VERSION}/${WINDOWS_INSTALLER_FILENAME}`;

export function parseSemver(raw: string): [number, number, number] | null {
  const cleaned = String(raw ?? '').trim().replace(/^[vV]/, '');
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(cleaned);
  if (!match) return null;
  const parts: [number, number, number] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return parts.every((n) => Number.isFinite(n)) ? parts : null;
}

export function isSemverOlder(currentVersion: string, minRequiredVersion: string): boolean {
  const cur = parseSemver(currentVersion);
  const req = parseSemver(minRequiredVersion);
  if (!cur || !req) return false;
  for (let i = 0; i < 3; i += 1) {
    if (cur[i] < req[i]) return true;
    if (cur[i] > req[i]) return false;
  }
  return false;
}

export function buildInstallerUrlForVersion(version: string): string {
  const parsed = parseSemver(version);
  if (!parsed) return WINDOWS_INSTALLER_URL;
  const ver = parsed.join('.');
  return `https://github.com/cakemans81-source/talksync/releases/download/v${ver}/TalkSync-Setup-v${ver}.exe`;
}
