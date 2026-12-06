'use client';

import { useState } from 'react';
import {
  CheckIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  SparklesIcon,
  TranscriptDocIcon,
} from './StudioIcons';
import { useStudioI18n } from './StudioI18nProvider';
import { formatTranscriptMarkdown, type TranscriptTurnInput } from '@/lib/meetingMinutes';

export function MeetingSummaryModal({
  turns,
  domainLabel,
  myLangLabel,
  peerLangLabel,
  summary,
  summaryModel,
  summaryVia,
  loading,
  error,
  onGenerate,
  onClose,
}: {
  turns: readonly TranscriptTurnInput[];
  domainLabel?: string;
  myLangLabel: string;
  peerLangLabel: string;
  summary: string;
  summaryModel: string | null;
  summaryVia: 'managed' | 'byok' | null;
  loading: boolean;
  error: string | null;
  onGenerate: () => void;
  onClose: () => void;
}) {
  const { uiLang, isKo } = useStudioI18n();
  const [copied, setCopied] = useState<'summary' | 'all' | null>(null);

  const fullMarkdown = formatTranscriptMarkdown(turns, {
    domainLabel,
    myLangLabel,
    peerLangLabel,
    summaryMarkdown: summary || undefined,
    uiLang,
  });

  async function handleCopy(mode: 'summary' | 'all') {
    const content = mode === 'summary' && summary ? summary : fullMarkdown;
    try {
      await navigator.clipboard.writeText(content);
      setCopied(mode);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      // 클립보드 권한 실패 시 무시
    }
  }

  function handleDownloadMd() {
    const blob = new Blob([fullMarkdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    a.href = url;
    a.download = `talksync-meeting-${dateStamp}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="fixed inset-0 z-[170] bg-zinc-950/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="ts-modal-panel rounded-3xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-200/80 text-indigo-600 flex items-center justify-center shrink-0">
              <SparklesIcon size={16} />
            </div>
            <div>
              <h2 className="text-base font-bold text-zinc-900">
                {isKo ? 'AI 핵심 요약 정리' : 'AI Meeting Summary'}
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                {isKo
                  ? `기록된 대본 ${turns.length}건 기준 (${myLangLabel} ⇄ ${peerLangLabel}) · 서버 미보관(store: false)`
                  : `Based on ${turns.length} recorded turns (${myLangLabel} ⇄ ${peerLangLabel}) · Zero server retention (store: false)`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isKo ? '요약 창 닫기' : 'Close summary modal'}
            className="ts-btn ts-btn-surface w-8 h-8 rounded-xl text-zinc-500"
          >
            <CloseIcon size={15} />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto flex-1">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={onGenerate}
                disabled={loading || turns.length === 0}
                className="ts-btn ts-btn-primary px-4 py-2 rounded-xl text-xs font-semibold"
              >
                <SparklesIcon size={13} />
                <span>
                  {loading
                    ? isKo
                      ? 'AI 요약 정리 중...'
                      : 'Generating summary...'
                    : summary
                      ? isKo
                        ? 'AI 요약 다시 생성'
                        : 'Regenerate Summary'
                      : isKo
                        ? 'AI 요약 생성'
                        : 'Generate AI Summary'}
                </span>
              </button>
              {summary && (
                <button
                  type="button"
                  onClick={() => void handleCopy('summary')}
                  className="ts-btn ts-btn-surface px-3 py-2 rounded-xl text-xs font-semibold"
                >
                  {copied === 'summary' ? <CheckIcon size={13} className="text-emerald-600" /> : <CopyIcon size={13} />}
                  <span>
                    {copied === 'summary'
                      ? isKo
                        ? '요약 복사됨'
                        : 'Summary Copied'
                      : isKo
                        ? '요약 복사'
                        : 'Copy Summary'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleCopy('all')}
                className="ts-btn ts-btn-surface px-3 py-2 rounded-xl text-xs font-semibold"
              >
                {copied === 'all' ? <CheckIcon size={13} className="text-emerald-600" /> : <TranscriptDocIcon size={13} />}
                <span>
                  {copied === 'all'
                    ? isKo
                      ? '전체 복사됨'
                      : 'Transcript Copied'
                    : isKo
                      ? '전체 대본 복사'
                      : 'Copy Full Transcript'}
                </span>
              </button>
            </div>
            <button
              type="button"
              onClick={handleDownloadMd}
              className="ts-btn ts-btn-dark px-3.5 py-2 rounded-xl text-xs font-semibold"
            >
              <DownloadIcon size={13} />
              <span>{isKo ? '.md 파일 저장' : 'Download .md'}</span>
            </button>
          </div>

          {error && (
            <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 bg-zinc-50 border border-zinc-200 rounded-2xl">
              <span className="w-7 h-7 border-2 border-zinc-300 border-t-indigo-600 rounded-full animate-spin" />
              <p className="text-xs text-zinc-500">
                {isKo
                  ? 'Gemini 3.8 Flash가 대화 핵심 내용을 깔끔하게 요약·정리 중입니다...'
                  : 'Gemini 3.8 Flash is organizing key highlights and action items...'}
              </p>
            </div>
          ) : summary ? (
            <div className="bg-indigo-50/40 border border-indigo-200/80 rounded-2xl p-5 space-y-2">
              {summaryModel && (
                <div className="text-[10px] font-medium text-indigo-600">
                  {isKo ? '생성 모델:' : 'Model:'} {summaryModel} ({summaryVia === 'byok' ? 'BYOK' : 'Managed'})
                </div>
              )}
              <pre className="whitespace-pre-wrap font-sans text-xs text-zinc-800 leading-relaxed">
                {summary}
              </pre>
            </div>
          ) : (
            <div className="py-8 text-center bg-zinc-50 border border-dashed border-zinc-200 rounded-2xl text-xs text-zinc-500">
              {isKo ? (
                <>
                  상단 <strong>[AI 요약 생성]</strong> 버튼을 누르면 대화나 영상의 핵심 내용을 보기 쉽게 요약·정리해 드립니다.
                </>
              ) : (
                <>
                  Click <strong>[Generate AI Summary]</strong> above to distill key decisions and action items from your transcript.
                </>
              )}
            </div>
          )}

          <details className="bg-zinc-50 border border-zinc-200 rounded-2xl p-4">
            <summary className="text-xs font-semibold text-zinc-700 cursor-pointer select-none">
              {isKo
                ? `전체 원문 · 통역 대본 미리보기 (${turns.length}건)`
                : `Preview Full Source & Translated Transcript (${turns.length} turns)`}
            </summary>
            <pre className="mt-3 whitespace-pre-wrap font-sans text-[11px] text-zinc-600 leading-relaxed max-h-56 overflow-y-auto">
              {fullMarkdown}
            </pre>
          </details>
        </div>
      </div>
    </div>
  );
}
