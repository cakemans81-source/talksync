'use client';

import { useState } from 'react';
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
  const [copied, setCopied] = useState<'summary' | 'all' | null>(null);

  const fullMarkdown = formatTranscriptMarkdown(turns, {
    domainLabel,
    myLangLabel,
    peerLangLabel,
    summaryMarkdown: summary || undefined,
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
      <div className="bg-white rounded-3xl border border-zinc-200 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-zinc-900">✨ AI 회의록 · 단가/납기 요약</h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              기록된 대본 {turns.length}건 기준 ({myLangLabel} ⇄ {peerLangLabel}) · 서버 미보관(`store: false`)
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
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={onGenerate}
                disabled={loading || turns.length === 0}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-zinc-300 text-white text-xs font-semibold transition"
              >
                {loading ? 'AI 회의록 생성 중...' : summary ? '✨ AI 요약 다시 생성' : '✨ AI 회의록 생성'}
              </button>
              {summary && (
                <button
                  type="button"
                  onClick={() => void handleCopy('summary')}
                  className="px-3 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-xs font-medium transition"
                >
                  {copied === 'summary' ? '✓ 요약 복사됨' : '📋 요약 복사'}
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleCopy('all')}
                className="px-3 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-xs font-medium transition"
              >
                {copied === 'all' ? '✓ 전체 복사됨' : '📄 전체 대본 복사'}
              </button>
            </div>
            <button
              type="button"
              onClick={handleDownloadMd}
              className="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium transition"
            >
              📥 .md 파일 저장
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
              <p className="text-xs text-zinc-500">Gemini 3.8 Flash가 핵심 논의·단가·납기·액션아이템을 정리 중입니다...</p>
            </div>
          ) : summary ? (
            <div className="bg-indigo-50/40 border border-indigo-200/80 rounded-2xl p-5 space-y-2">
              {summaryModel && (
                <div className="text-[10px] font-medium text-indigo-600">
                  생성 모델: {summaryModel} ({summaryVia === 'byok' ? 'BYOK' : 'Managed'})
                </div>
              )}
              <pre className="whitespace-pre-wrap font-sans text-xs text-zinc-800 leading-relaxed">
                {summary}
              </pre>
            </div>
          ) : (
            <div className="py-8 text-center bg-zinc-50 border border-dashed border-zinc-200 rounded-2xl text-xs text-zinc-500">
              상단 <strong>[✨ AI 회의록 생성]</strong> 버튼을 누르면 대화 내용에서 핵심 요약, 단가/MOQ/납기, 후속 조치를 정리해 드립니다.
            </div>
          )}

          <details className="bg-zinc-50 border border-zinc-200 rounded-2xl p-4">
            <summary className="text-xs font-semibold text-zinc-700 cursor-pointer select-none">
              전체 원문 · 통역 대본 미리보기 ({turns.length}건)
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
