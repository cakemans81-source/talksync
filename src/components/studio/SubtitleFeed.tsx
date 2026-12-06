import type { Ref } from 'react';
import type { AutoAudioState } from '@/hooks/useAutoAudioSetup';
import { LiveStatusIndicator, type LivePhase } from './GeminiLivePanel';
import type { LiveSubtitle } from './constants';

function formatLangTag(code?: string): string | null {
  if (!code) return null;
  const cleaned = code.trim().split('-')[0];
  return cleaned ? cleaned.toUpperCase() : null;
}

function splitIntoReadableParagraphs(text: string): string[] {
  const normalized = text.trim();
  if (!normalized) return [];
  const sentences = normalized
    .split(/(?<=[.!?。！？])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length <= 3) return [normalized];

  const paragraphs: string[] = [];
  for (let i = 0; i < sentences.length; i += 3) {
    paragraphs.push(sentences.slice(i, i + 3).join(' '));
  }
  return paragraphs;
}

// ── V2 실시간 좌우 2단(원문 | 번역) 대본 ──
export function SubtitleFeed({
  subtitles,
  phase,
  endRef,
  onClear,
  onOpenSummary,
  onDownloadTranscript,
  onCopyTranscript,
}: {
  subtitles: LiveSubtitle[];
  phase: LivePhase;
  endRef: Ref<HTMLDivElement>;
  onClear?: () => void;
  onOpenSummary?: () => void;
  onDownloadTranscript?: () => void;
  onCopyTranscript?: () => void;
}) {
  if (subtitles.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-4">
        <LiveStatusIndicator phase={phase} />
        <p className="text-sm text-zinc-400">상대방 음성을 기다리는 중...</p>
      </div>
    );
  }

  return (
    <div className="space-y-3 py-1">
      {/* 상단 액션 바 */}
      <div className="flex items-center justify-between gap-2 px-1 flex-wrap">
        <div className="flex items-center gap-2">
          <LiveStatusIndicator phase={phase} />
          <span className="text-xs font-semibold text-zinc-700">실시간 통역 대본</span>
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-500">
            {subtitles.length}턴
          </span>
        </div>

        {(onClear || onOpenSummary || onDownloadTranscript || onCopyTranscript) && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {onOpenSummary && (
              <button
                type="button"
                onClick={onOpenSummary}
                className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition-colors"
              >
                ✨ AI 회의록 요약
              </button>
            )}
            {onCopyTranscript && (
              <button
                type="button"
                onClick={onCopyTranscript}
                className="text-[11px] text-zinc-600 hover:text-zinc-900 px-2 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 transition-colors"
              >
                📋 복사
              </button>
            )}
            {onDownloadTranscript && (
              <button
                type="button"
                onClick={onDownloadTranscript}
                className="text-[11px] text-zinc-600 hover:text-zinc-900 px-2 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 transition-colors"
              >
                📥 대본 저장
              </button>
            )}
            {onClear && (
              <button
                type="button"
                onClick={onClear}
                className="text-[11px] text-zinc-400 hover:text-zinc-700 px-2 py-1 rounded-lg hover:bg-zinc-100 transition-colors"
              >
                자막 지우기
              </button>
            )}
          </div>
        )}
      </div>

      {/* 좌우 2단 분할 대본 카드 */}
      <div className="rounded-2xl border border-zinc-200/90 bg-white shadow-xs overflow-hidden">
        {/* 2단 헤더 */}
        <div className="hidden md:grid md:grid-cols-2 border-b border-zinc-200/80 bg-zinc-50/90">
          <div className="px-5 py-2.5 border-r border-zinc-200/70 flex items-center justify-between">
            <span className="text-[11px] font-semibold text-zinc-600 tracking-wide">
              원문 · Input transcript
            </span>
            <span className="text-[10px] text-zinc-400">자동 언어 감지</span>
          </div>
          <div className="px-5 py-2.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold text-zinc-800 tracking-wide">
              번역 · Output transcript
            </span>
            <span className="text-[10px] text-emerald-600 font-medium">실시간 통역</span>
          </div>
        </div>

        {/* 턴별 수평 동기화 행 */}
        <div className="divide-y divide-zinc-100">
          {subtitles.map((s) => {
            const isFinal = s.isFinal !== false;
            const isTx = s.speaker === 'tx';
            const srcTag = formatLangTag(s.sourceLangCode);
            const tgtTag = formatLangTag(s.targetLangCode);
            const srcParagraphs = splitIntoReadableParagraphs(s.sourceText ?? '');
            const tgtParagraphs = splitIntoReadableParagraphs(s.text ?? '');

            return (
              <div
                key={s.id}
                className={`grid grid-cols-1 md:grid-cols-2 transition-colors ${
                  !isFinal
                    ? isTx
                      ? 'bg-violet-50/35'
                      : 'bg-emerald-50/35'
                    : 'hover:bg-zinc-50/50'
                }`}
              >
                {/* 좌측: 원문 */}
                <div className="px-4 py-3.5 md:px-5 md:py-4 md:border-r md:border-zinc-100">
                  <div className="flex items-center gap-1.5 mb-2 flex-wrap">
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                        isTx
                          ? 'bg-violet-50 text-violet-700 border border-violet-200/70'
                          : 'bg-zinc-100 text-zinc-600'
                      }`}
                    >
                      {isTx ? '🎙 내 발화' : '🎧 상대방'}
                    </span>
                    {srcTag && (
                      <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200/60">
                        {srcTag}
                      </span>
                    )}
                    <span className="text-[10px] text-zinc-300 tabular-nums ml-auto">
                      {new Date(s.timestamp).toLocaleTimeString()}
                    </span>
                  </div>

                  {srcParagraphs.length > 0 ? (
                    <div className="space-y-2">
                      {srcParagraphs.map((para, i) => (
                        <p key={i} className="text-[13.5px] leading-[1.75] text-zinc-600">
                          {para}
                        </p>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[13px] text-zinc-300 italic">음성 인식 중...</p>
                  )}
                </div>

                {/* 우측: 번역 */}
                <div className="px-4 pb-3.5 pt-1 md:px-5 md:py-4 border-t border-zinc-100/80 md:border-t-0">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-1.5">
                      {tgtTag && (
                        <span
                          className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border ${
                            isTx
                              ? 'bg-violet-50 text-violet-700 border-violet-200/70'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200/70'
                          }`}
                        >
                          {tgtTag}
                        </span>
                      )}
                      {s.speakerLabel && (
                        <span className="text-[10px] text-zinc-400">{s.speakerLabel}</span>
                      )}
                    </div>

                    <span
                      className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                        isFinal
                          ? 'text-zinc-400 bg-zinc-50 border border-zinc-100'
                          : 'text-amber-700 bg-amber-50 border border-amber-200/70'
                      }`}
                    >
                      {isFinal ? '완료' : '● 실시간 번역 중'}
                    </span>
                  </div>

                  {tgtParagraphs.length > 0 ? (
                    <div className="space-y-2">
                      {tgtParagraphs.map((para, i) => (
                        <p key={i} className="text-[14.5px] font-medium leading-[1.75] text-zinc-900">
                          {para}
                        </p>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[14px] text-zinc-400 italic">번역 생성 중...</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div ref={endRef} />
    </div>
  );
}

// ── 심플 빈 상태 가이드 ──
export function UsageGuide({
  apiKeyReady,
  isManagedMode = false,
  isElectron = true,
  balanceSeconds = 0,
  onOpenApiKey,
  onOpenBilling,
  onOpenGlossary,
  onOpenGuide,
}: {
  apiKeyReady: boolean;
  isManagedMode?: boolean;
  isElectron?: boolean;
  balanceSeconds?: number;
  autoAudioState?: AutoAudioState;
  cableDetected?: boolean;
  earphoneSelected?: boolean;
  onOpenApiKey: () => void;
  onOpenBilling?: () => void;
  onOpenGlossary?: () => void;
  onOpenGuide?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center h-full text-center px-6 py-10 gap-5">
      <div className="w-14 h-14 bg-white border border-zinc-200/80 rounded-2xl flex items-center justify-center shadow-xs">
        <span className="text-2xl">🎙</span>
      </div>

      <div className="space-y-1.5 max-w-md">
        <h2 className="text-base font-bold text-zinc-900">
          {isElectron
            ? '아래에서 회의 앱을 선택하고 [통역 시작]을 누르세요'
            : '아래에서 [탭 공유] 후 [통역 시작]을 누르세요'}
        </h2>
        <p className="text-xs text-zinc-400 leading-relaxed">
          {isElectron
            ? 'WeChat · Teams · Zoom 상대방 음성을 드라이버 없이 바로 번역하고, 필요 시 내 말 통역도 함께 켤 수 있습니다.'
            : 'Teams 웹 · Google Meet · YouTube 탭 음성을 실시간 번역하고, 통역 종료 후 AI 회의록으로 정리합니다.'}
        </p>
      </div>

      {!apiKeyReady && (
        isManagedMode && onOpenBilling ? (
          <button
            type="button"
            onClick={onOpenBilling}
            className="flex items-center gap-2 px-4 py-2 bg-indigo-50 border border-indigo-200 text-indigo-700 text-xs font-semibold rounded-xl hover:bg-indigo-100 transition"
          >
            ⏱ 통역 시간 충전 필요 ({Math.floor(balanceSeconds / 60)}분 보유)
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenApiKey}
            className="flex items-center gap-2 px-4 py-2 bg-amber-50 border border-amber-200 text-amber-700 text-xs font-semibold rounded-xl hover:bg-amber-100 transition"
          >
            ⚠ Gemini API 키 설정 필요
          </button>
        )
      )}

      {(onOpenGlossary || onOpenGuide) && (
        <div className="flex items-center justify-center gap-2 flex-wrap">
          {onOpenGlossary && (
            <button
              type="button"
              onClick={onOpenGlossary}
              className="text-xs px-3 py-1.5 rounded-xl bg-white hover:bg-zinc-100 text-zinc-600 border border-zinc-200 transition"
            >
              📖 단어장 설정
            </button>
          )}
          {onOpenGuide && (
            <button
              type="button"
              onClick={onOpenGuide}
              className="text-xs px-3 py-1.5 rounded-xl bg-white hover:bg-zinc-100 text-zinc-600 border border-zinc-200 transition"
            >
              ⚙ 오디오 · WeChat/Teams 세팅 가이드
            </button>
          )}
        </div>
      )}
    </div>
  );
}
