'use client';

import { useState } from 'react';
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
    setNotice(`${label} (현재 ${merged.length}/${MAX_GLOSSARY_ENTRIES}개)`);
  }

  function handleAddSingle(e: React.FormEvent) {
    e.preventDefault();
    const src = sanitizeGlossaryTerm(sourceInput);
    const tgt = sanitizeGlossaryTerm(targetInput);
    if (!src) {
      setNotice('고유명사 또는 원문 용어를 입력해 주세요.');
      return;
    }
    if (remainingSlots <= 0 && !items.some((x) => x.source.toLowerCase() === src.toLowerCase())) {
      setNotice(`단어장은 최대 ${MAX_GLOSSARY_ENTRIES}개까지 등록할 수 있습니다.`);
      return;
    }
    mergePairs([{ source: src, target: tgt || undefined }], `"${src}" 추가 완료`);
    setSourceInput('');
    setTargetInput('');
  }

  function handleApplyBulk() {
    const parsed = parseGlossaryBulkText(bulkText);
    if (parsed.length === 0) {
      setNotice('추가할 유효한 용어가 없습니다.');
      return;
    }
    mergePairs(parsed, `${parsed.length}개 용어 일괄 반영 완료`);
    setBulkText('');
    setBulkOpen(false);
  }

  function handleLoadSamples() {
    mergePairs(PARTSTREAM_SAMPLE_GLOSSARY, '견적온·제조 샘플 용어 추가 완료');
  }

  function handleRemove(id: string) {
    const next = items.filter((item) => item.id !== id);
    setItems(next);
    onSave(next);
  }

  function handleClearAll() {
    setItems([]);
    onSave([]);
    setNotice('단어장을 초기화했습니다.');
  }

  return (
    <div className="fixed inset-0 z-[170] bg-zinc-950/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl border border-zinc-200 shadow-2xl w-full max-w-xl max-h-[88vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-zinc-900">📖 나만의 고유명사 · 전문용어 단어장</h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              세션 시작 시 Gemini 4 Live Translate 지침에 자동 주입됩니다. ({items.length}/{MAX_GLOSSARY_ENTRIES})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-xs px-3 py-1.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-600 transition"
          >
            닫기
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto flex-1">
          <form onSubmit={handleAddSingle} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={sourceInput}
              onChange={(e) => setSourceInput(e.target.value)}
              placeholder="고유명사 / 원문 (예: AL6061, 초도품)"
              className="sm:col-span-5 h-10 px-3 text-xs bg-zinc-50 border border-zinc-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            <input
              type="text"
              value={targetInput}
              onChange={(e) => setTargetInput(e.target.value)}
              placeholder="고정 번역어 (비우면 원문 그대로 유지)"
              className="sm:col-span-5 h-10 px-3 text-xs bg-zinc-50 border border-zinc-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            <button
              type="submit"
              className="sm:col-span-2 h-10 px-3 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-xl transition"
            >
              + 추가
            </button>
          </form>

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleLoadSamples}
                className="text-[11px] font-medium px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition"
              >
                ⚙️ 견적온 제조·소싱 예시 추가
              </button>
              <button
                type="button"
                onClick={() => setBulkOpen((prev) => !prev)}
                className="text-[11px] font-medium px-3 py-1.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 transition"
              >
                {bulkOpen ? '일괄 입력 닫기' : '📋 여러 줄 일괄 입력'}
              </button>
            </div>
            {items.length > 0 && (
              <button
                type="button"
                onClick={handleClearAll}
                className="text-[11px] text-zinc-400 hover:text-red-600 transition"
              >
                전체 삭제
              </button>
            )}
          </div>

          {bulkOpen && (
            <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-3 space-y-2">
              <p className="text-[11px] text-zinc-500">
                한 줄에 하나씩 입력하세요. 예: <code className="font-mono">견적온 = Eston</code> 또는 <code className="font-mono">금형 수정 = Tooling Modification</code>
              </p>
              <textarea
                rows={4}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder={'견적온 = Eston\nSUS304\n금형 수정 = Tooling Modification'}
                className="w-full p-2.5 text-xs bg-white border border-zinc-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleApplyBulk}
                  className="px-3.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium transition"
                >
                  일괄 추가 적용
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
              아직 등록된 고유명사가 없습니다.<br />
              자사 브랜드·부품명·약어를 등록하면 오역 없이 정확하게 유지됩니다.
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
                        원문 그대로 유지
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemove(item.id)}
                    className="text-xs text-zinc-400 hover:text-red-600 px-2 py-1 rounded-lg hover:bg-red-50 transition shrink-0"
                  >
                    삭제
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
