'use client';

import { useState } from 'react';
import {
  BookOpenIcon,
  CloseIcon,
  PlusIcon,
  SlidersIcon,
  TranscriptDocIcon,
  TrashIcon,
} from './StudioIcons';
import { useStudioI18n } from './StudioI18nProvider';
import {
  MAX_GLOSSARY_ENTRIES,
  PARTSTREAM_SAMPLE_GLOSSARY,
  parseGlossaryBulkText,
  sanitizeGlossaryEntries,
  sanitizeGlossaryTerm,
  type GlossaryEntry,
} from '@/lib/customGlossary';

export function GlossaryModal({
  entries,
  onSave,
  onClose,
}: {
  entries: GlossaryEntry[];
  onSave: (nextEntries: GlossaryEntry[]) => void;
  onClose: () => void;
}) {
  const { isKo } = useStudioI18n();
  const [items, setItems] = useState<GlossaryEntry[]>(() => sanitizeGlossaryEntries(entries));
  const [sourceInput, setSourceInput] = useState('');
  const [targetInput, setTargetInput] = useState('');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const remainingSlots = Math.max(0, MAX_GLOSSARY_ENTRIES - items.length);

  function mergePairs(pairs: readonly { source: string; target?: string }[], label: string) {
    const merged = sanitizeGlossaryEntries([
      ...items,
      ...pairs.map((p, idx) => ({
        id: `gl-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        source: p.source,
        target: p.target,
      })),
    ]);
    setItems(merged);
    onSave(merged);
    setNotice(
      isKo
        ? `${label} (현재 ${merged.length}/${MAX_GLOSSARY_ENTRIES}개)`
        : `${label} (${merged.length}/${MAX_GLOSSARY_ENTRIES} total)`
    );
  }

  function handleAddSingle(e: React.FormEvent) {
    e.preventDefault();
    const src = sanitizeGlossaryTerm(sourceInput);
    const tgt = sanitizeGlossaryTerm(targetInput);
    if (!src) {
      setNotice(
        isKo
          ? '고유명사 또는 원문 용어를 입력해 주세요.'
          : 'Please enter a source term or proper noun.'
      );
      return;
    }
    if (remainingSlots <= 0 && !items.some((x) => x.source.toLowerCase() === src.toLowerCase())) {
      setNotice(
        isKo
          ? `단어장은 최대 ${MAX_GLOSSARY_ENTRIES}개까지 등록할 수 있습니다.`
          : `Glossary supports up to ${MAX_GLOSSARY_ENTRIES} entries.`
      );
      return;
    }
    mergePairs([{ source: src, target: tgt || undefined }], isKo ? `"${src}" 추가 완료` : `Added "${src}"`);
    setSourceInput('');
    setTargetInput('');
  }

  function handleApplyBulk() {
    const parsed = parseGlossaryBulkText(bulkText);
    if (parsed.length === 0) {
      setNotice(isKo ? '추가할 유효한 용어가 없습니다.' : 'No valid terms found to add.');
      return;
    }
    mergePairs(
      parsed,
      isKo ? `${parsed.length}개 용어 일괄 반영 완료` : `Imported ${parsed.length} terms`
    );
    setBulkText('');
    setBulkOpen(false);
  }

  function handleLoadSamples() {
    mergePairs(
      PARTSTREAM_SAMPLE_GLOSSARY,
      isKo ? '견적온·제조 샘플 용어 추가 완료' : 'Added manufacturing & sourcing sample terms'
    );
  }

  function handleRemove(id: string) {
    const next = items.filter((item) => item.id !== id);
    setItems(next);
    onSave(next);
  }

  function handleClearAll() {
    setItems([]);
    onSave([]);
    setNotice(isKo ? '단어장을 초기화했습니다.' : 'Glossary cleared.');
  }

  return (
    <div className="fixed inset-0 z-[170] bg-zinc-950/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="ts-modal-panel rounded-3xl w-full max-w-xl max-h-[88vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-violet-50 border border-violet-200/80 text-violet-700 flex items-center justify-center shrink-0">
              <BookOpenIcon size={16} />
            </div>
            <div>
              <h2 className="text-base font-bold text-zinc-900">
                {isKo ? '나만의 고유명사 · 전문용어 단어장' : 'Custom Glossary & Terminology'}
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                {isKo
                  ? `세션 시작 시 Gemini 4 Live Translate 지침에 자동 주입됩니다. (${items.length}/${MAX_GLOSSARY_ENTRIES})`
                  : `Automatically injected into Gemini 4 Live Translate instructions. (${items.length}/${MAX_GLOSSARY_ENTRIES})`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isKo ? '단어장 닫기' : 'Close glossary'}
            className="ts-btn ts-btn-surface w-8 h-8 rounded-xl text-zinc-500"
          >
            <CloseIcon size={15} />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto flex-1">
          <form onSubmit={handleAddSingle} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={sourceInput}
              onChange={(e) => setSourceInput(e.target.value)}
              placeholder={
                isKo ? '고유명사 / 원문 (예: AL6061, 초도품)' : 'Source term / proper noun (e.g., AL6061, MOQ)'
              }
              className="sm:col-span-5 h-10 px-3 text-xs bg-zinc-50 border border-zinc-200 rounded-xl focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20"
            />
            <input
              type="text"
              value={targetInput}
              onChange={(e) => setTargetInput(e.target.value)}
              placeholder={
                isKo ? '고정 번역어 (비우면 원문 그대로 유지)' : 'Pinned translation (optional; keeps original)'
              }
              className="sm:col-span-5 h-10 px-3 text-xs bg-zinc-50 border border-zinc-200 rounded-xl focus:outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20"
            />
            <button
              type="submit"
              className="ts-btn ts-btn-primary sm:col-span-2 h-10 px-3 text-xs font-semibold rounded-xl"
            >
              <PlusIcon size={13} />
              <span>{isKo ? '추가' : 'Add'}</span>
            </button>
          </form>

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleLoadSamples}
                className="ts-btn ts-btn-tinted-indigo text-[11px] font-semibold px-3 py-1.5 rounded-xl"
              >
                <SlidersIcon size={12} />
                <span>{isKo ? '견적온 제조·소싱 예시 추가' : 'Add Manufacturing & Sourcing Samples'}</span>
              </button>
              <button
                type="button"
                onClick={() => setBulkOpen((prev) => !prev)}
                className="ts-btn ts-btn-surface text-[11px] font-semibold px-3 py-1.5 rounded-xl"
              >
                <TranscriptDocIcon size={12} />
                <span>
                  {bulkOpen
                    ? isKo
                      ? '일괄 입력 닫기'
                      : 'Hide Bulk Import'
                    : isKo
                      ? '여러 줄 일괄 입력'
                      : 'Bulk Import'}
                </span>
              </button>
            </div>
            {items.length > 0 && (
              <button
                type="button"
                onClick={handleClearAll}
                className="ts-btn text-[11px] text-zinc-400 hover:text-red-600 px-2 py-1 rounded-lg hover:bg-red-50"
              >
                <TrashIcon size={12} />
                <span>{isKo ? '전체 삭제' : 'Clear All'}</span>
              </button>
            )}
          </div>

          {bulkOpen && (
            <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-3 space-y-2">
              <p className="text-[11px] text-zinc-500">
                {isKo ? (
                  <>
                    한 줄에 하나씩 입력하세요. 예: <code className="font-mono">견적온 = Eston</code> 또는{' '}
                    <code className="font-mono">금형 수정 = Tooling Modification</code>
                  </>
                ) : (
                  <>
                    One entry per line. Example: <code className="font-mono">AL6061 = AL6061</code> or{' '}
                    <code className="font-mono">Tooling Modification</code>
                  </>
                )}
              </p>
              <textarea
                rows={4}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder={
                  isKo
                    ? '견적온 = Eston\nSUS304\n금형 수정 = Tooling Modification'
                    : 'Eston = Eston\nSUS304\nTooling Modification = 금형 수정'
                }
                className="w-full p-2.5 text-xs bg-white border border-zinc-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleApplyBulk}
                  className="ts-btn ts-btn-dark px-3.5 py-1.5 rounded-xl text-xs font-semibold"
                >
                  {isKo ? '일괄 추가 적용' : 'Apply Bulk Import'}
                </button>
              </div>
            </div>
          )}

          {notice && (
            <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
              {notice}
            </div>
          )}

          {items.length === 0 ? (
            <div className="py-10 text-center border border-dashed border-zinc-200 rounded-2xl text-xs text-zinc-400">
              {isKo ? (
                <>
                  아직 등록된 고유명사가 없습니다.<br />
                  자사 브랜드·부품명·약어를 등록하면 오역 없이 정확하게 유지됩니다.
                </>
              ) : (
                <>
                  No glossary terms added yet.<br />
                  Register brand names, part codes, or acronyms to preserve accurate spelling and translation.
                </>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-zinc-100 border border-zinc-200 rounded-2xl overflow-hidden">
              {items.map((item) => (
                <li key={item.id} className="px-4 py-2.5 flex items-center justify-between gap-3 bg-white">
                  <div className="min-w-0 flex items-center gap-2 flex-wrap text-xs">
                    <span className="font-semibold text-zinc-900">{item.source}</span>
                    {item.target ? (
                      <>
                        <span className="text-zinc-400">→</span>
                        <span className="text-indigo-700 font-medium">{item.target}</span>
                      </>
                    ) : (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-500">
                        {isKo ? '원문 그대로 유지' : 'Keep as-is'}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemove(item.id)}
                    className="ts-btn text-xs text-zinc-400 hover:text-red-600 px-2 py-1 rounded-lg hover:bg-red-50 shrink-0"
                  >
                    {isKo ? '삭제' : 'Remove'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
