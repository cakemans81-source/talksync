import {
  ACTIVE_LANDING_LOCALE_KEY,
  GEO_LANG_COOKIE_KEY,
  LOCALE_COOKIE_KEY,
  PREFERRED_LOCALE_STORAGE_KEY,
  readCookieValue,
} from './localeAutoDetect';
import { getDomainPreset, type DomainPresetId } from './domainPresets';
import { SUPPORTED_LANGUAGES, type SupportedLanguageItem } from './stt';

export type UiLang = 'ko' | 'en';

export const UI_LANG_STORAGE_KEY = 'talksync_ui_lang_v1';
export const UI_LANG_CHANGE_EVENT = 'talksync-ui-lang-change';

const LANGUAGE_LOOKUP = new Map<string, SupportedLanguageItem>(
  SUPPORTED_LANGUAGES.map((item) => [item.code, item])
);

function parseSavedUiLang(raw: string | null | undefined): UiLang | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'ko') return 'ko';
  if (trimmed === 'en') return 'en';
  return null;
}

function isKoreanLanguageTag(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const lower = raw.trim().toLowerCase();
  return lower === 'ko' || lower.startsWith('ko-') || lower.startsWith('ko_');
}

export function resolveInitialUiLang(signals: {
  savedUiLang?: string | null;
  preferredLocale?: string | null;
  cookieHeader?: string | null;
  activeLandingLocale?: string | null;
  navigatorLanguages?: readonly string[];
  timeZone?: string | null;
}): UiLang {
  // 1. User's explicit UI language override in Studio / Settings
  const saved = parseSavedUiLang(signals.savedUiLang);
  if (saved) return saved;

  // 2. Explicit landing locale choice (localStorage preferredLocale or talksync_locale cookie)
  const explicitRaw =
    signals.preferredLocale || readCookieValue(signals.cookieHeader, LOCALE_COOKIE_KEY);
  if (explicitRaw && explicitRaw.trim()) {
    return isKoreanLanguageTag(explicitRaw) ? 'ko' : 'en';
  }

  // 3. Vercel CDN Geo cookie (talksync_geo_lang)
  const geoRaw = readCookieValue(signals.cookieHeader, GEO_LANG_COOKIE_KEY);
  if (geoRaw && geoRaw.trim()) {
    return isKoreanLanguageTag(geoRaw) ? 'ko' : 'en';
  }

  // 4. Active landing page locale passed via sessionStorage
  if (signals.activeLandingLocale && signals.activeLandingLocale.trim()) {
    return isKoreanLanguageTag(signals.activeLandingLocale) ? 'ko' : 'en';
  }

  // 5. Browser / OS navigator languages (primary signal for Electron Desktop)
  if (Array.isArray(signals.navigatorLanguages)) {
    for (const candidate of signals.navigatorLanguages) {
      if (candidate && candidate.trim()) {
        return isKoreanLanguageTag(candidate) ? 'ko' : 'en';
      }
    }
  }

  // 6. IANA TimeZone fallback
  if (signals.timeZone && signals.timeZone.trim()) {
    return signals.timeZone === 'Asia/Seoul' ? 'ko' : 'en';
  }

  // 7. Default
  return 'ko';
}

export function loadInitialUiLang(): UiLang {
  if (typeof window === 'undefined') return 'ko';

  let savedUiLang: string | null = null;
  let preferredLocale: string | null = null;
  let activeLandingLocale: string | null = null;
  let timeZone: string | null = null;

  try {
    savedUiLang = window.localStorage.getItem(UI_LANG_STORAGE_KEY);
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

  return resolveInitialUiLang({
    savedUiLang,
    preferredLocale,
    cookieHeader: typeof document !== 'undefined' ? document.cookie : '',
    activeLandingLocale,
    navigatorLanguages,
    timeZone,
  });
}

export function getCurrentUiLang(): UiLang {
  return loadInitialUiLang();
}

export function isKoreanUi(): boolean {
  return loadInitialUiLang() === 'ko';
}

export function saveUiLang(lang: UiLang): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(UI_LANG_STORAGE_KEY, lang);
  } catch {
    /* ignore storage errors */
  }
  try {
    window.dispatchEvent(new CustomEvent<UiLang>(UI_LANG_CHANGE_EVENT, { detail: lang }));
  } catch {
    /* ignore custom event errors */
  }
}

export function getLanguageDisplayLabel(code: string, uiLang: UiLang): string {
  const item = LANGUAGE_LOOKUP.get(code);
  if (!item) return code;
  return uiLang === 'ko' ? item.label : item.englishName;
}

export function getLanguageOptionLabels(
  item: SupportedLanguageItem,
  uiLang: UiLang
): { primary: string; secondary: string } {
  if (uiLang === 'ko') {
    return {
      primary: item.label,
      secondary: item.nativeLabel,
    };
  }
  return {
    primary: item.englishName,
    secondary: item.nativeLabel === item.englishName ? item.code : item.nativeLabel,
  };
}

const DOMAIN_PRESET_EN: Record<
  DomainPresetId,
  { label: string; shortLabel: string; badge: string | null; description: string }
> = {
  manufacturing: {
    label: '⚙️ Manufacturing · CAD · RFQ (Eston)',
    shortLabel: 'Manufacturing & CAD',
    badge: 'Eston Focus',
    description:
      'Precision terms for CNC machining, sheet metal, tooling, GD&T tolerances, surface finishes, MOQ, and lead time',
  },
  sourcing: {
    label: '📦 Global Sourcing · Trade',
    shortLabel: 'Sourcing & Trade',
    badge: 'WeChat Pick',
    description:
      'Supplier negotiation, sample QC, packaging, Incoterms (FOB/CIF), customs clearance, and delivery schedules',
  },
  general: {
    label: '🌐 General Business Meeting',
    shortLabel: 'General Meeting',
    badge: null,
    description: 'General video meetings, team standups, and everyday conversations',
  },
  tech: {
    label: '💻 IT & Software Engineering',
    shortLabel: 'IT & Engineering',
    badge: null,
    description: 'Software architecture, API specs, cloud infrastructure, and sprint reviews',
  },
};

export function getDomainPresetText(
  id: DomainPresetId | string | null | undefined,
  uiLang: UiLang
): { id: DomainPresetId; label: string; shortLabel: string; badge: string | null; description: string } {
  const ko = getDomainPreset(id);
  if (uiLang === 'ko') {
    return {
      id: ko.id,
      label: ko.label,
      shortLabel: ko.shortLabel,
      badge: ko.badge,
      description: ko.description,
    };
  }
  const en = DOMAIN_PRESET_EN[ko.id];
  return {
    id: ko.id,
    label: en.label,
    shortLabel: en.shortLabel,
    badge: en.badge,
    description: en.description,
  };
}

export const DEFAULT_LIVE_RX_VOICE = 'Aoede';
export const DEFAULT_LIVE_TX_VOICE = 'Kore';

export function getLiveVoiceOptions(
  uiLang: UiLang
): ReadonlyArray<{ name: string; label: string }> {
  if (uiLang === 'ko') {
    return [
      { name: 'Kore', label: 'Kore · 선명한 여성 (Studio HD 추천)' },
      { name: 'Aoede', label: 'Aoede · 자연스러운 여성 (Studio HD)' },
      { name: 'Sulafat', label: 'Sulafat · 따뜻한 여성 (Studio HD)' },
      { name: 'Despina', label: 'Despina · 매끄러운 여성 (Studio HD)' },
      { name: 'Leda', label: 'Leda · 부드러운 여성 (Studio HD)' },
      { name: 'Zephyr', label: 'Zephyr · 밝은 여성 (Studio HD)' },
      { name: 'Puck', label: 'Puck · 또렷한 남성 (Studio HD 추천)' },
      { name: 'Achird', label: 'Achird · 친근한 남성 (Studio HD)' },
      { name: 'Charon', label: 'Charon · 깊은 남성 (Studio HD)' },
      { name: 'Orus', label: 'Orus · 단단한 남성 (Studio HD)' },
      { name: 'Schedar', label: 'Schedar · 균형 잡힌 남성 (Studio HD)' },
      { name: 'Fenrir', label: 'Fenrir · 차분한 남성 (Studio HD)' },
      { name: 'auto', label: '자동 복제 (화자 톤 모사 · 음질 흔들림 가능)' },
    ];
  }
  return [
    { name: 'Kore', label: 'Kore · Clear Female (Studio HD Recommended)' },
    { name: 'Aoede', label: 'Aoede · Natural Female (Studio HD)' },
    { name: 'Sulafat', label: 'Sulafat · Warm Female (Studio HD)' },
    { name: 'Despina', label: 'Despina · Smooth Female (Studio HD)' },
    { name: 'Leda', label: 'Leda · Warm Youthful Female (Studio HD)' },
    { name: 'Zephyr', label: 'Zephyr · Bright Female (Studio HD)' },
    { name: 'Puck', label: 'Puck · Crisp Male (Studio HD Recommended)' },
    { name: 'Achird', label: 'Achird · Friendly Male (Studio HD)' },
    { name: 'Charon', label: 'Charon · Deep Male (Studio HD)' },
    { name: 'Orus', label: 'Orus · Firm Male (Studio HD)' },
    { name: 'Schedar', label: 'Schedar · Even Male (Studio HD)' },
    { name: 'Fenrir', label: 'Fenrir · Calm Male (Studio HD)' },
    { name: 'auto', label: 'Auto Clone (Match speaker · Tone may vary)' },
  ];
}
