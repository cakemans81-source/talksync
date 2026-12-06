'use client';

import { useEffect } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { LOCALES, type Locale } from '@/i18n/locales';

const LOCALE_LABELS: Record<Locale, string> = {
  ko: '한국어',
  en: 'English',
  ja: '日本語',
  zh: '中文 (简体)',
  'zh-TW': '中文 (繁體)',
  vi: 'Tiếng Việt',
  th: 'ไทย',
  id: 'Bahasa Indonesia',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  pt: 'Português',
  ru: 'Русский',
};

export function LanguageSwitcher({ current }: { current: Locale }) {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    try {
      sessionStorage.setItem('talksync_active_landing_locale', current);
    } catch {
      /* ignore */
    }
  }, [current]);

  function handleChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const next = e.target.value as Locale;

    try {
      document.cookie = `talksync_locale=${encodeURIComponent(next)}; path=/; max-age=31536000; SameSite=Lax`;
      localStorage.setItem('talksync_preferred_locale', next);
      sessionStorage.setItem('talksync_active_landing_locale', next);
    } catch {
      /* ignore */
    }

    const segments = pathname.split('/');
    segments[1] = next;
    router.push(segments.join('/') || `/${next}`);
  }

  return (
    <div className="flex items-center gap-1.5 font-headline font-medium tracking-tight text-sm text-zinc-700">
      {/* Globe icon */}
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="10" />
        <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
      </svg>
      <select
        value={current}
        onChange={handleChange}
        className="bg-transparent border-none outline-none text-sm font-headline font-medium text-zinc-700 hover:text-zinc-950 transition-colors cursor-pointer appearance-none pr-1"
        aria-label="Select language"
      >
        {LOCALES.map((loc) => (
          <option key={loc} value={loc}>
            {LOCALE_LABELS[loc]}
          </option>
        ))}
      </select>
    </div>
  );
}
