import { SUPPORTED_LANGUAGES } from './stt';

export const STUDIO_LANG_PAIR_STORAGE_KEY = 'talksync_studio_lang_pair_v1';
export const PREFERRED_LOCALE_STORAGE_KEY = 'talksync_preferred_locale';
export const ACTIVE_LANDING_LOCALE_KEY = 'talksync_active_landing_locale';
export const LOCALE_COOKIE_KEY = 'talksync_locale';
export const GEO_LANG_COOKIE_KEY = 'talksync_geo_lang';

export type StudioLanguageResolutionSource =
  | 'saved'
  | 'explicit_locale'
  | 'geo_cookie'
  | 'landing_locale'
  | 'timezone'
  | 'browser_lang'
  | 'default';

export type ResolvedStudioLanguagePair = {
  micLang: string;
  sysLang: string;
  source: StudioLanguageResolutionSource;
};

const VALID_CODE_LOOKUP = new Map<string, string>(
  SUPPORTED_LANGUAGES.map((item) => [item.code.toLowerCase(), item.code])
);

const LANDING_LOCALE_TO_STT: Record<string, string> = {
  ko: 'ko-KR',
  en: 'en-US',
  ja: 'ja-JP',
  zh: 'zh-CN',
  'zh-tw': 'zh-TW',
  vi: 'vi-VN',
  th: 'th',
  id: 'id',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  pt: 'pt-BR',
  ru: 'ru',
};

const TIMEZONE_TO_LANG: Record<string, string> = {
  'Asia/Seoul': 'ko-KR',
  'Asia/Tokyo': 'ja-JP',
  'Asia/Shanghai': 'zh-CN',
  'Asia/Chongqing': 'zh-CN',
  'Asia/Harbin': 'zh-CN',
  'Asia/Urumqi': 'zh-CN',
  'Asia/Taipei': 'zh-TW',
  'Asia/Hong_Kong': 'zh-TW',
  'Asia/Macau': 'zh-TW',
  'Asia/Ho_Chi_Minh': 'vi-VN',
  'Asia/Saigon': 'vi-VN',
  'Asia/Bangkok': 'th',
  'Asia/Jakarta': 'id',
  'Asia/Makassar': 'id',
  'Asia/Jayapura': 'id',
  'Asia/Kuala_Lumpur': 'ms',
  'Asia/Kuching': 'ms',
  'Asia/Manila': 'fil',
  'Asia/Singapore': 'en-US',
  'Asia/Kolkata': 'hi',
  'Asia/Calcutta': 'hi',
  'Asia/Dhaka': 'bn',
  'Asia/Karachi': 'ur',
  'Asia/Ulaanbaatar': 'mn',
  'Asia/Tashkent': 'uz',
  'Asia/Phnom_Penh': 'km',
  'Asia/Vientiane': 'lo',
  'Asia/Yangon': 'my',
  'Asia/Riyadh': 'ar',
  'Asia/Dubai': 'ar',
  'Asia/Qatar': 'ar',
  'Asia/Kuwait': 'ar',
  'Asia/Amman': 'ar',
  'Asia/Jerusalem': 'he',
  'Asia/Tel_Aviv': 'he',
  'Asia/Almaty': 'kk',
  'Asia/Qyzylorda': 'kk',
  'Africa/Cairo': 'ar',
  'Africa/Casablanca': 'ar',
  'Europe/Berlin': 'de-DE',
  'Europe/Vienna': 'de-DE',
  'Europe/Zurich': 'de-DE',
  'Europe/Vaduz': 'de-DE',
  'Europe/Paris': 'fr-FR',
  'Europe/Monaco': 'fr-FR',
  'Europe/Luxembourg': 'fr-FR',
  'Europe/Madrid': 'es-ES',
  'Europe/Lisbon': 'pt-PT',
  'Europe/Rome': 'it',
  'Europe/Amsterdam': 'nl',
  'Europe/Warsaw': 'pl',
  'Europe/Istanbul': 'tr',
  'Europe/Moscow': 'ru',
  'Europe/Minsk': 'ru',
  'Europe/Kyiv': 'uk',
  'Europe/Kiev': 'uk',
  'Europe/Stockholm': 'sv',
  'Europe/Oslo': 'no',
  'Europe/Copenhagen': 'da',
  'Europe/Helsinki': 'fi',
  'Europe/Prague': 'cs',
  'Europe/Budapest': 'hu',
  'Europe/Bucharest': 'ro',
  'Europe/Athens': 'el',
  'Europe/London': 'en-US',
  'Europe/Dublin': 'en-US',
  'America/Sao_Paulo': 'pt-BR',
  'America/Mexico_City': 'es-ES',
  'America/Bogota': 'es-ES',
  'America/Lima': 'es-ES',
  'America/Santiago': 'es-ES',
  'America/Argentina/Buenos_Aires': 'es-ES',
  'America/New_York': 'en-US',
  'America/Chicago': 'en-US',
  'America/Denver': 'en-US',
  'America/Los_Angeles': 'en-US',
  'America/Toronto': 'en-US',
  'America/Vancouver': 'en-US',
  'Australia/Sydney': 'en-US',
  'Australia/Melbourne': 'en-US',
  'Pacific/Auckland': 'en-US',
};

export function readCookieValue(cookieHeader: string | null | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    if (key === name) {
      const rawVal = trimmed.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }
  return null;
}

export function normalizeSupportedLanguageCode(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/_/g, '-');
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  const exact = VALID_CODE_LOOKUP.get(lower);
  if (exact) return exact;

  if (lower.startsWith('zh-tw') || lower.startsWith('zh-hk') || lower.startsWith('zh-mo') || lower.startsWith('zh-hant')) {
    return 'zh-TW';
  }
  if (lower === 'zh' || lower.startsWith('zh-')) {
    return 'zh-CN';
  }
  if (lower === 'ko' || lower.startsWith('ko-')) return 'ko-KR';
  if (lower === 'en' || lower.startsWith('en-')) return 'en-US';
  if (lower === 'ja' || lower.startsWith('ja-')) return 'ja-JP';
  if (lower === 'vi' || lower.startsWith('vi-')) return 'vi-VN';
  if (lower === 'es' || lower.startsWith('es-')) return 'es-ES';
  if (lower === 'fr' || lower.startsWith('fr-')) return 'fr-FR';
  if (lower === 'de' || lower.startsWith('de-')) return 'de-DE';
  if (lower === 'pt-pt' || lower.startsWith('pt-pt-')) return 'pt-PT';
  if (lower === 'pt' || lower.startsWith('pt-')) return 'pt-BR';
  if (lower === 'nb' || lower.startsWith('nb-') || lower === 'nn' || lower.startsWith('nn-')) return 'no';
  if (lower === 'tl' || lower.startsWith('tl-') || lower === 'fil' || lower.startsWith('fil-')) return 'fil';

  const primary = lower.split('-')[0];
  if (primary) {
    const byPrimary = VALID_CODE_LOOKUP.get(primary);
    if (byPrimary) return byPrimary;
  }

  return null;
}

function mapLandingLocaleToStt(rawLocale: string | null | undefined): string | null {
  if (!rawLocale || typeof rawLocale !== 'string') return null;
  const key = rawLocale.trim().toLowerCase();
  if (LANDING_LOCALE_TO_STT[key]) return LANDING_LOCALE_TO_STT[key];
  return normalizeSupportedLanguageCode(rawLocale);
}

function resolveCounterpartLanguage(micLang: string, timeZone?: string | null): string {
  if (micLang !== 'en-US') {
    return 'en-US';
  }
  if (timeZone && timeZone.startsWith('America/')) {
    return 'es-ES';
  }
  return 'zh-CN';
}

export function resolveStudioLanguagePair(signals: {
  savedPairJson?: string | null;
  preferredLocale?: string | null;
  cookieHeader?: string | null;
  activeLandingLocale?: string | null;
  timeZone?: string | null;
  navigatorLanguages?: readonly string[];
}): ResolvedStudioLanguagePair {
  // 1. Saved Studio pair
  if (signals.savedPairJson) {
    try {
      const parsed = JSON.parse(signals.savedPairJson) as { micLang?: unknown; sysLang?: unknown };
      const mic = normalizeSupportedLanguageCode(typeof parsed?.micLang === 'string' ? parsed.micLang : null);
      const sys = normalizeSupportedLanguageCode(typeof parsed?.sysLang === 'string' ? parsed.sysLang : null);
      if (mic && sys && mic !== sys) {
        return { micLang: mic, sysLang: sys, source: 'saved' };
      }
    } catch {
      /* ignore malformed storage */
    }
  }

  // 2. Explicit landing locale selection (localStorage preferredLocale or talksync_locale cookie)
  const explicitRaw =
    signals.preferredLocale || readCookieValue(signals.cookieHeader, LOCALE_COOKIE_KEY);
  const explicitMic = mapLandingLocaleToStt(explicitRaw);
  if (explicitMic) {
    return {
      micLang: explicitMic,
      sysLang: resolveCounterpartLanguage(explicitMic, signals.timeZone),
      source: 'explicit_locale',
    };
  }

  // 3. Vercel CDN Geo cookie (talksync_geo_lang)
  const geoRaw = readCookieValue(signals.cookieHeader, GEO_LANG_COOKIE_KEY);
  const geoMic = normalizeSupportedLanguageCode(geoRaw);
  if (geoMic) {
    return {
      micLang: geoMic,
      sysLang: resolveCounterpartLanguage(geoMic, signals.timeZone),
      source: 'geo_cookie',
    };
  }

  // 4. Active landing page locale passed in sessionStorage
  const activeLandingMic = mapLandingLocaleToStt(signals.activeLandingLocale);
  if (activeLandingMic) {
    return {
      micLang: activeLandingMic,
      sysLang: resolveCounterpartLanguage(activeLandingMic, signals.timeZone),
      source: 'landing_locale',
    };
  }

  // 5. IANA TimeZone fallback (essential for offline / Electron desktop)
  if (signals.timeZone && TIMEZONE_TO_LANG[signals.timeZone]) {
    const tzMic = TIMEZONE_TO_LANG[signals.timeZone];
    return {
      micLang: tzMic,
      sysLang: resolveCounterpartLanguage(tzMic, signals.timeZone),
      source: 'timezone',
    };
  }

  // 6. Browser navigator.languages across all 78 supported Gemini Live languages
  if (Array.isArray(signals.navigatorLanguages)) {
    for (const candidate of signals.navigatorLanguages) {
      const navMic = normalizeSupportedLanguageCode(candidate);
      if (navMic) {
        return {
          micLang: navMic,
          sysLang: resolveCounterpartLanguage(navMic, signals.timeZone),
          source: 'browser_lang',
        };
      }
    }
  }

  // 7. Default fallback
  return {
    micLang: 'ko-KR',
    sysLang: 'en-US',
    source: 'default',
  };
}

export function loadInitialStudioLanguagePair(): ResolvedStudioLanguagePair {
  if (typeof window === 'undefined') {
    return { micLang: 'ko-KR', sysLang: 'en-US', source: 'default' };
  }

  let savedPairJson: string | null = null;
  let preferredLocale: string | null = null;
  let activeLandingLocale: string | null = null;
  let timeZone: string | null = null;

  try {
    savedPairJson = window.localStorage.getItem(STUDIO_LANG_PAIR_STORAGE_KEY);
    preferredLocale = window.localStorage.getItem(PREFERRED_LOCALE_STORAGE_KEY);
    activeLandingLocale = window.sessionStorage.getItem(ACTIVE_LANDING_LOCALE_KEY);
  } catch {
    /* ignore storage errors */
  }

  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    timeZone = null;
  }

  const navigatorLanguages =
    typeof navigator !== 'undefined'
      ? navigator.languages && navigator.languages.length > 0
        ? navigator.languages
        : navigator.language
          ? [navigator.language]
          : []
      : [];

  return resolveStudioLanguagePair({
    savedPairJson,
    preferredLocale,
    cookieHeader: typeof document !== 'undefined' ? document.cookie : '',
    activeLandingLocale,
    timeZone,
    navigatorLanguages,
  });
}

export function saveStudioLanguagePair(micLang: string, sysLang: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      STUDIO_LANG_PAIR_STORAGE_KEY,
      JSON.stringify({ micLang, sysLang })
    );
  } catch {
    /* ignore storage errors */
  }
}
