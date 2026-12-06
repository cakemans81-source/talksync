import 'server-only';

import ko from '../../../messages/ko.json';
import en from '../../../messages/en.json';
import ja from '../../../messages/ja.json';
import zh from '../../../messages/zh.json';
import zhTW from '../../../messages/zh-TW.json';
import vi from '../../../messages/vi.json';
import th from '../../../messages/th.json';
import id from '../../../messages/id.json';
import es from '../../../messages/es.json';
import fr from '../../../messages/fr.json';
import de from '../../../messages/de.json';
import pt from '../../../messages/pt.json';
import ru from '../../../messages/ru.json';
import type { Locale } from '@/i18n/locales';

export type { Locale } from '@/i18n/locales';
export { LOCALES, hasLocale } from '@/i18n/locales';

export type Dict = typeof ko;

const dictionaries: Record<Locale, Dict> = {
  ko,
  en,
  ja,
  zh,
  'zh-TW': zhTW,
  vi,
  th,
  id,
  es,
  fr,
  de,
  pt,
  ru,
};

export const getDictionary = (locale: string): Dict => {
  const key = locale as Locale;
  return dictionaries[key] ?? dictionaries.ko;
};
