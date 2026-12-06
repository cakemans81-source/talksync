export function isKoreanOsLocale(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as typeof import('electron') | undefined;
    const app = electron?.app;
    if (app && typeof app.getLocale === 'function') {
      const appLocale = app.getLocale();
      if (typeof appLocale === 'string' && appLocale.trim()) {
        return appLocale.trim().toLowerCase().startsWith('ko');
      }
    }
  } catch {
    // Not running inside Electron main process
  }

  try {
    const intlLocale = Intl.DateTimeFormat().resolvedOptions().locale;
    if (typeof intlLocale === 'string' && intlLocale.trim()) {
      return intlLocale.trim().toLowerCase().startsWith('ko');
    }
  } catch {
    // Ignore Intl errors
  }

  return true;
}

export function pickOsLocaleMessage(ko: string, en: string): string {
  return isKoreanOsLocale() ? ko : en;
}
