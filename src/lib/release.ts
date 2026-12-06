import pkg from '../../package.json';

export const PRODUCTION_WEB_URL = 'https://talksync-nu.vercel.app';

export const APP_VERSION = pkg.version;
export const WINDOWS_INSTALLER_FILENAME = `TalkSync-Setup-v${APP_VERSION}.exe`;

// GitHub Releases 버전 표기 인스톨러 링크 (package.json version과 자동 동기화)
export const WINDOWS_INSTALLER_URL =
  `https://github.com/cakemans81-source/talksync/releases/download/v${APP_VERSION}/${WINDOWS_INSTALLER_FILENAME}`;
