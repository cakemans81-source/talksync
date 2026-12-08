export const GITHUB_LATEST_RELEASE_API =
  'https://api.github.com/repos/cakemans81-source/talksync/releases/latest';

export const DEFAULT_WINDOWS_INSTALLER_URL =
  'https://github.com/cakemans81-source/talksync/releases/download/v0.2.21/TalkSync-Setup-v0.2.21.exe';

export type AppUpdateCheckResult = {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string | null;
  downloadUrl: string;
};

export type AppUpdateProgressPayload = {
  stage: 'downloading' | 'verifying' | 'installing' | 'error';
  percent?: number;
  message?: string;
};

export function isAllowedInstallerDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(String(rawUrl ?? '').trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.hostname !== 'github.com') return false;
    const lowerPath = parsed.pathname.toLowerCase();
    if (!lowerPath.endsWith('.exe')) return false;
    return (
      parsed.pathname.startsWith('/cakemans81-source/talksync/releases/download/') ||
      parsed.pathname.startsWith('/cakemans81-source/talksync/releases/latest/download/')
    );
  } catch {
    return false;
  }
}

export function buildSilentInnoUpdateArgs(): string[] {
  return [
    '/VERYSILENT',
    '/SUPPRESSMSGBOXES',
    '/NORESTART',
    '/CLOSEAPPLICATIONS',
    '/SP-',
    '/AUTOLAUNCH=1',
  ];
}

const ALLOWED_DOWNLOAD_PREFIX = 'https://github.com/cakemans81-source/talksync/releases/download/';

export function parseSemverTriplet(raw: string): [number, number, number] | null {
  const cleaned = String(raw ?? '').trim().replace(/^[vV]/, '');
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(cleaned);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) {
    return null;
  }
  return [major, minor, patch];
}

export function buildVersionedInstallerUrl(version: string): string {
  const parsed = parseSemverTriplet(version);
  if (!parsed) return DEFAULT_WINDOWS_INSTALLER_URL;
  const ver = parsed.join('.');
  return `https://github.com/cakemans81-source/talksync/releases/download/v${ver}/TalkSync-Setup-v${ver}.exe`;
}

export function isNewerSemver(currentVersion: string, candidateVersion: string): boolean {
  const cur = parseSemverTriplet(currentVersion);
  const cand = parseSemverTriplet(candidateVersion);
  if (!cur || !cand) return false;
  for (let i = 0; i < 3; i += 1) {
    if (cand[i] > cur[i]) return true;
    if (cand[i] < cur[i]) return false;
  }
  return false;
}

export function evaluateGitHubReleasePayload(
  currentVersion: string,
  payload: unknown
): AppUpdateCheckResult {
  const fallback: AppUpdateCheckResult = {
    hasUpdate: false,
    currentVersion,
    latestVersion: null,
    downloadUrl: DEFAULT_WINDOWS_INSTALLER_URL,
  };

  if (!payload || typeof payload !== 'object') {
    return fallback;
  }

  const release = payload as {
    tag_name?: unknown;
    draft?: unknown;
    prerelease?: unknown;
    assets?: unknown;
  };

  if (release.draft === true || release.prerelease === true) {
    return fallback;
  }

  const tagName = typeof release.tag_name === 'string' ? release.tag_name.trim() : '';
  const parsedLatest = parseSemverTriplet(tagName);
  if (!parsedLatest) {
    return fallback;
  }

  const latestVersion = parsedLatest.join('.');
  const hasUpdate = isNewerSemver(currentVersion, latestVersion);

  let downloadUrl = buildVersionedInstallerUrl(latestVersion);
  if (Array.isArray(release.assets)) {
    const validAssets: string[] = [];
    for (const asset of release.assets) {
      if (!asset || typeof asset !== 'object') continue;
      const url = (asset as { browser_download_url?: unknown }).browser_download_url;
      if (
        typeof url === 'string' &&
        url.startsWith(ALLOWED_DOWNLOAD_PREFIX) &&
        url.toLowerCase().endsWith('.exe')
      ) {
        validAssets.push(url);
      }
    }
    const versionedAsset = validAssets.find((url) =>
      /\/talksync-setup-v[^/]+\.exe$/i.test(url)
    );
    if (versionedAsset) {
      downloadUrl = versionedAsset;
    } else if (validAssets.length > 0) {
      downloadUrl = validAssets[0];
    }
  }

  return {
    hasUpdate,
    currentVersion,
    latestVersion,
    downloadUrl,
  };
}

/** Only install the exact, newer asset established by a main-process release check. */
export function isApprovedUpdate(current: string, release: AppUpdateCheckResult | null, requestedUrl?: string): boolean {
  return !!release?.hasUpdate && !!release.latestVersion &&
    isNewerSemver(current, release.latestVersion) &&
    release.downloadUrl === buildVersionedInstallerUrl(release.latestVersion) &&
    (requestedUrl === undefined || requestedUrl === release.downloadUrl);
}

/** PowerShell predicate shared by production Authenticode verification and its tests. */
export const INSTALLER_IDENTITY_FUNCTION = [
  'function Test-TalkSyncInstallerIdentity($targetStatus, $targetThumb, $selfStatus, $selfThumb, $actualVersion, $expectedVersion) {',
  "  if ($targetStatus -ne 'Valid' -or $selfStatus -ne 'Valid' -or [string]::IsNullOrWhiteSpace($targetThumb) -or [string]::IsNullOrWhiteSpace($selfThumb) -or $targetThumb -ne $selfThumb) { return $false }",
  "  if ($actualVersion -notmatch '^([0-9]+)\\.([0-9]+)\\.([0-9]+)(?:\\.0)?$') { return $false }",
  "  return ($Matches[1..3] -join '.') -eq $expectedVersion",
  '}',
].join('\n');
