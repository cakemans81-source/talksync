'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { SUPPORTED_LANGUAGES, type SupportedLanguageItem } from '@/lib/stt';
import { toGeminiLiveTranslateLanguageCode } from '@/lib/geminiModels';
import { getLanguageDisplayLabel, getLanguageOptionLabels } from '@/lib/studioI18n';
import { CheckIcon, ChevronDownIcon, CloseIcon } from './StudioIcons';
import { useStudioI18n } from './StudioI18nProvider';

interface LanguageSelectPopoverProps {
  value: string;
  onChange: (code: string) => void;
  disabled?: boolean;
  variant: 'rx' | 'tx';
  title?: string;
}

const POPULAR_ITEMS = SUPPORTED_LANGUAGES.filter((l) => l.popular);

export default function LanguageSelectPopover({
  value,
  onChange,
  disabled = false,
  variant,
  title,
}: LanguageSelectPopoverProps) {
  const { uiLang, isKo } = useStudioI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selected: SupportedLanguageItem = useMemo(() => {
    const exact = SUPPORTED_LANGUAGES.find((l) => l.code === value);
    if (exact) return exact;
    const mapped = toGeminiLiveTranslateLanguageCode(value);
    return (
      SUPPORTED_LANGUAGES.find((l) => toGeminiLiveTranslateLanguageCode(l.code) === mapped) ??
      SUPPORTED_LANGUAGES[0]
    );
  }, [value]);

  const trimmedQuery = query.trim().toLowerCase();

  const filteredLanguages = useMemo(() => {
    if (!trimmedQuery) return SUPPORTED_LANGUAGES;
    return SUPPORTED_LANGUAGES.filter((item) => {
      const apiCode = toGeminiLiveTranslateLanguageCode(item.code).toLowerCase();
      return (
        item.label.toLowerCase().includes(trimmedQuery) ||
        item.nativeLabel.toLowerCase().includes(trimmedQuery) ||
        item.englishName.toLowerCase().includes(trimmedQuery) ||
        item.code.toLowerCase().includes(trimmedQuery) ||
        apiCode.includes(trimmedQuery)
      );
    });
  }, [trimmedQuery]);

  useEffect(() => {
    if (!open) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleToggle = () => {
    if (disabled) return;
    setOpen((prev) => {
      const next = !prev;
      setQuery('');
      if (next) {
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
        });
      }
      return next;
    });
  };

  const handleSelect = (code: string) => {
    onChange(code);
    setOpen(false);
    setQuery('');
  };

  const isSelected = (item: SupportedLanguageItem) =>
    item.code === selected.code;

  const triggerAccent =
    variant === 'rx'
      ? 'hover:border-emerald-300/90 focus-visible:ring-emerald-400/50'
      : 'hover:border-violet-300/90 focus-visible:ring-violet-400/50';

  const activeItemAccent =
    variant === 'rx'
      ? 'bg-emerald-50 text-emerald-900 border-emerald-200/90 font-semibold shadow-xs'
      : 'bg-violet-50 text-violet-900 border-violet-200/90 font-semibold shadow-xs';

  const checkAccent = variant === 'rx' ? 'text-emerald-600' : 'text-violet-600';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleToggle}
        disabled={disabled}
        title={title}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`ts-btn ts-btn-surface text-xs font-semibold rounded-lg px-2.5 py-1 disabled:opacity-50 ${triggerAccent}`}
      >
        <span>{selected.flag}</span>
        <span className="max-w-[130px] truncate">{getLanguageDisplayLabel(selected.code, uiLang)}</span>
        <ChevronDownIcon
          size={13}
          className={`text-zinc-400 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className="ts-modal-panel absolute left-0 max-sm:left-auto max-sm:right-0 top-full mt-1.5 w-80 max-w-[calc(100vw-2rem)] rounded-2xl p-2.5 z-50"
        >
          <div className="relative mb-2">
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                isKo
                  ? '언어 검색 (예: 태국어, 아랍어, Hindi, pt-BR)'
                  : 'Search languages (e.g., Japanese, Spanish, Thai, pt-BR)'
              }
              className="w-full text-xs bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2 pr-8 text-zinc-800 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-indigo-300 focus:ring-2 focus:ring-indigo-500/15"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
                aria-label={isKo ? '검색어 지우기' : 'Clear search'}
                className="ts-btn absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md text-zinc-400 hover:text-zinc-700 hover:bg-zinc-200/60"
              >
                <CloseIcon size={12} />
              </button>
            )}
          </div>

          {!trimmedQuery && (
            <>
              <div className="px-1.5 pb-1 text-[10px] font-semibold text-zinc-400 tracking-wide">
                {isKo ? '자주 쓰는 언어' : 'Popular Languages'}
              </div>
              <div className="grid grid-cols-2 gap-1 mb-2">
                {POPULAR_ITEMS.map((item) => {
                  const active = isSelected(item);
                  const { primary } = getLanguageOptionLabels(item, uiLang);
                  return (
                    <button
                      key={`pop-${item.code}`}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => handleSelect(item.code)}
                      className={`ts-btn justify-between px-2 py-1.5 rounded-lg border text-left text-xs ${
                        active
                          ? activeItemAccent
                          : 'border-transparent hover:bg-zinc-100 text-zinc-700'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className="shrink-0">{item.flag}</span>
                        <span className="truncate">{primary}</span>
                      </span>
                      {active && <CheckIcon size={12} className={checkAccent} />}
                    </button>
                  );
                })}
              </div>
              <div className="border-t border-zinc-100 my-1.5" />
              <div className="px-1.5 pb-1 text-[10px] font-semibold text-zinc-400 tracking-wide">
                {isKo
                  ? `전체 지원 언어 (${SUPPORTED_LANGUAGES.length}개)`
                  : `All Supported Languages (${SUPPORTED_LANGUAGES.length})`}
              </div>
            </>
          )}

          <div className="max-h-60 overflow-y-auto space-y-0.5 pr-0.5">
            {filteredLanguages.length === 0 ? (
              <div className="py-6 text-center text-xs text-zinc-400">
                {isKo ? '검색 결과가 없습니다.' : 'No matching languages found.'}
              </div>
            ) : (
              filteredLanguages.map((item) => {
                const active = isSelected(item);
                const { primary, secondary } = getLanguageOptionLabels(item, uiLang);
                return (
                  <button
                    key={item.code}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => handleSelect(item.code)}
                    className={`ts-btn w-full justify-between px-2 py-1.5 rounded-lg border text-left text-xs ${
                      active
                        ? activeItemAccent
                        : 'border-transparent hover:bg-zinc-100 text-zinc-700'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="shrink-0">{item.flag}</span>
                      <span className="truncate font-medium">{primary}</span>
                      {secondary && secondary !== primary && (
                        <span className="text-[11px] text-zinc-400 truncate">
                          {secondary}
                        </span>
                      )}
                    </span>
                    {active && <CheckIcon size={12} className={checkAccent} />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
