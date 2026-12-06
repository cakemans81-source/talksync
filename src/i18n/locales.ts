export const LOCALES = [
  'ko',
  'en',
  'ja',
  'zh',
  'zh-TW',
  'vi',
  'th',
  'id',
  'es',
  'fr',
  'de',
  'pt',
  'ru',
] as const;
export type Locale = (typeof LOCALES)[number];
export const hasLocale = (l: string): l is Locale => (LOCALES as readonly string[]).includes(l);
