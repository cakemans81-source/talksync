import type { Ref } from 'react';
import type { AutoAudioState } from '@/hooks/useAutoAudioSetup';
import { LiveStatusIndicator, type LivePhase } from './GeminiLivePanel';
import type { LiveSubtitle } from './constants';

// ── V2 실시간 자막 ──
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
    <div className="space-y-3 py-2">
      {(onClear || onOpenSummary || onDownloadTranscript || onCopyTranscript) && (
        <div className="flex items-center justify-between gap-2 px-1 flex-wrap">
          <span className="text-xs font-medium text-zinc-400">실시간 자막 ({subtitles.length})</span>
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
        </div>
      )}
      {subtitles.map((s) => {
        const isFinal = s.isFinal !== false;
        const isTx = s.speaker === 'tx';
        return (
          <div
            key={s.id}
            className={`rounded-2xl p-4 bg-white border shadow-sm ${
              isTx ? 'border-indigo-100' : 'border-zinc-100'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <span
                  className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${
                    isTx
                      ? 'bg-indigo-50 text-indigo-700 border border-indigo-100'
                      : 'bg-zinc-100 text-zinc-700'
                  }`}
                >
                  {isTx ? '🎙 내 발화 송출' : '🎧 상대방 통역'}
                </span>
                {s.speakerLabel && (
                  <span className="text-[10px] text-zinc-400">{s.speakerLabel}</span>
                )}
                <span className="text-[10px] text-zinc-300">
                  {new Date(s.timestamp).toLocaleTimeString()}
                </span>
              </div>
              <span
                className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                  isFinal
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-100'
                    : 'bg-amber-50 text-amber-700 border border-amber-100'
                }`}
              >
                {isFinal ? '통역 완료' : '실시간 인식 중...'}
              </span>
            </div>
            {s.sourceText && (
              <p className="text-xs text-zinc-500 mb-1 leading-relaxed">{s.sourceText}</p>
            )}
            {s.text ? (
              <p className="text-sm font-medium leading-relaxed text-zinc-900">{s.text}</p>
            ) : (
              <p className="text-sm leading-relaxed text-zinc-400 italic">번역 중...</p>
            )}
          </div>
        );
      })}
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
