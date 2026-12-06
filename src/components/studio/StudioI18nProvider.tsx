'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  loadInitialUiLang,
  saveUiLang,
  UI_LANG_CHANGE_EVENT,
  UI_LANG_STORAGE_KEY,
  type UiLang,
} from '@/lib/studioI18n';

export type StudioI18nContextValue = {
  uiLang: UiLang;
  isKo: boolean;
  setUiLang: (lang: UiLang) => void;
  toggleUiLang: () => void;
};

const StudioI18nContext = createContext<StudioI18nContextValue>({
  uiLang: 'ko',
  isKo: true,
  setUiLang: () => {},
  toggleUiLang: () => {},
});

export function StudioI18nProvider({ children }: { children: ReactNode }) {
  const [uiLang, setUiLangState] = useState<UiLang>('ko');

  useEffect(() => {
    queueMicrotask(() => {
      setUiLangState(loadInitialUiLang());
    });

    const handleStorage = (e: StorageEvent) => {
      if (e.key === UI_LANG_STORAGE_KEY && (e.newValue === 'ko' || e.newValue === 'en')) {
        setUiLangState(e.newValue);
      }
    };

    const handleCustomChange = (e: Event) => {
      const next = (e as CustomEvent<UiLang>).detail;
      if (next === 'ko' || next === 'en') {
        setUiLangState(next);
      }
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener(UI_LANG_CHANGE_EVENT, handleCustomChange);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(UI_LANG_CHANGE_EVENT, handleCustomChange);
    };
  }, []);

  const setUiLang = useCallback((lang: UiLang) => {
    setUiLangState(lang);
    saveUiLang(lang);
  }, []);

  const toggleUiLang = useCallback(() => {
    setUiLangState((prev) => {
      const next: UiLang = prev === 'ko' ? 'en' : 'ko';
      saveUiLang(next);
      return next;
    });
  }, []);

  const value = useMemo<StudioI18nContextValue>(
    () => ({
      uiLang,
      isKo: uiLang === 'ko',
      setUiLang,
      toggleUiLang,
    }),
    [uiLang, setUiLang, toggleUiLang]
  );

  return <StudioI18nContext.Provider value={value}>{children}</StudioI18nContext.Provider>;
}

export function useStudioI18n(): StudioI18nContextValue {
  return useContext(StudioI18nContext);
}
