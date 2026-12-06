import type { Ref } from 'react';
import type { AutoAudioState } from '@/hooks/useAutoAudioSetup';
import { LiveStatusIndicator, type LivePhase } from './GeminiLivePanel';
import { VIRTUAL_AUDIO_DRIVER_URL, type LiveSubtitle } from './constants';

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

// ── 사용 가이드 ──
export function UsageGuide({
  apiKeyReady,
  isManagedMode = false,
  isElectron = true,
  balanceSeconds = 0,
  autoAudioState,
  cableDetected,
  earphoneSelected,
  onOpenApiKey,
  onOpenBilling,
}: {
  apiKeyReady: boolean;
  isManagedMode?: boolean;
  isElectron?: boolean;
  balanceSeconds?: number;
  autoAudioState: AutoAudioState;
  cableDetected: boolean;
  earphoneSelected: boolean;
  onOpenApiKey: () => void;
  onOpenBilling?: () => void;
}) {
  const steps: { icon: string; title: string; desc: string; done: boolean; action?: { label: string; href: string } }[] = isElectron
    ? [
        {
          icon: '🎧',
          title: '귀 (Rx) — WeChat · Teams · Zoom 무드라이버 실시간 더빙',
          desc: '하단 [Windows 앱별 실시간 통역]에서 대상 앱을 선택하고 바로 시작하세요. 드라이버 설치가 전혀 필요 없습니다.',
          done: true,
        },
        {
          icon: '🎙',
          title: '입 (Tx, 선택) — 내 말 복제 통역 송출용 가상 마이크',
          desc:
            autoAudioState === 'ready' || cableDetected
              ? '가상 오디오 장치가 감지되었습니다. 회의 앱 마이크를 가상 케이블로 선택하면 내 복제 목소리만 전달됩니다.'
              : '회의 앱 상대방에게 내 복제 목소리만 보내려면 VB-Cable을 1회 설치하세요. (이어폰 미리듣기는 무설치)',
          done: autoAudioState === 'ready' || cableDetected,
          action: !cableDetected ? { label: 'VB-Cable 설치 안내', href: VIRTUAL_AUDIO_DRIVER_URL } : undefined,
        },
        {
          icon: '🔊',
          title: '이어폰 출력 장치 확인',
          desc: earphoneSelected ? '이어폰/헤드셋 출력이 선택되었습니다.' : '하단 "이어폰 출력" 드롭다운에서 본인 헤드셋을 선택하세요.',
          done: earphoneSelected,
        },
        {
          icon: '✨',
          title: '고유명사 단어장 & AI 회의록 활용',
          desc: '상단 [📖 단어장]에 부품명·회사명을 등록하고, 통역 종료 후 [✨ AI 회의록 요약]으로 단가·납기를 정리하세요.',
          done: false,
        },
      ]
    : [
        {
          icon: '🌐',
          title: '웹 스튜디오 — 브라우저/탭 실시간 통역',
          desc: 'Chrome · Edge 환경에서 하단 [브라우저/탭 오디오 공유]를 눌러 Teams 웹, Google Meet, YouTube 음성을 즉시 통역하세요.',
          done: false,
        },
        {
          icon: '🎙',
          title: '내 말 통역 송출 / 대면 미팅 미리듣기',
          desc: '[🎙 내 말 통역 송출]을 켜면 Gemini 4가 내 목소리 톤 그대로 번역 음성을 출력합니다.',
          done: false,
        },
        {
          icon: '✨',
          title: '단어장 · AI 회의록 요약 지원',
          desc: '상단 [📖 단어장]에서 전문 용어를 고정하고 회의 종료 후 [✨ AI 회의록 요약]과 .md 저장을 바로 이용할 수 있습니다.',
          done: false,
        },
      ];

  return (
    <div className="flex flex-col items-center justify-center h-full gap-6 py-8">
      <div className="w-16 h-16 bg-white border border-zinc-100 rounded-3xl flex items-center justify-center shadow-sm">
        <span className="text-3xl">🎙</span>
      </div>

      {!apiKeyReady && (
        isManagedMode && onOpenBilling ? (
          <button
            onClick={onOpenBilling}
            className="flex items-center gap-2 px-4 py-2 bg-indigo-50 border border-indigo-200 text-indigo-700 text-sm rounded-xl hover:bg-indigo-100 transition"
          >
            ⏱ 통역 시간 충전 필요 ({Math.floor(balanceSeconds / 60)}분 보유)
          </button>
        ) : (
          <button
            onClick={onOpenApiKey}
            className="flex items-center gap-2 px-4 py-2 bg-amber-50 border border-amber-200 text-amber-700 text-sm rounded-xl hover:bg-amber-100 transition"
          >
            ⚠ Gemini API 키 설정 필요
          </button>
        )
      )}

      <div className="w-full max-w-xl space-y-2">
        {steps.map(({ icon, title, desc, done, action }) => (
          <div key={title} className={`flex items-start gap-3 p-4 rounded-2xl border transition-all ${
            done ? 'bg-green-50 border-green-100' : 'bg-white border-zinc-100'
          }`}>
            <span className="text-xl mt-0.5">{done ? '✅' : icon}</span>
            <div className="flex-1 min-w-0">
              <p className={`text-sm font-semibold ${done ? 'text-green-700' : 'text-zinc-800'}`}>{title}</p>
              <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">{desc}</p>
              {action && (
                <a href={action.href} target="_blank" rel="noopener noreferrer"
                  className="inline-block mt-2 text-xs font-medium text-blue-600 hover:underline">
                  {action.label} →
                </a>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
