'use client';

import { useState } from 'react';
import type { DomainPresetId } from '@/lib/domainPresets';
import { openExternal } from './openExternal';

const PARTSTREAM_URL = 'https://eston.co.kr';

export function PartnerSidebar({
  domainPreset,
  onSelectPreset,
}: {
  domainPreset: DomainPresetId;
  onSelectPreset: (preset: DomainPresetId) => void;
}) {
  const [guideTab, setGuideTab] = useState<'wechat' | 'teams'>('wechat');

  return (
    <aside className="w-80 border-l border-zinc-100 bg-white p-4 hidden lg:flex flex-col gap-4 overflow-y-auto">
      {/* ── 견적온 (PartStream) 자매 서비스 카드 ── */}
      <div className="rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50/80 to-white p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-indigo-700 bg-indigo-100/80 px-2.5 py-0.5 rounded-full">
            TalkSync × 견적온
          </span>
          <span className="text-[10px] text-zinc-400">PartStream 자매 서비스</span>
        </div>

        <div>
          <h3 className="text-sm font-bold text-zinc-900 leading-snug">
            제조·도면·가공 B2B 통역 연동
          </h3>
          <p className="text-[11px] text-zinc-600 mt-1 leading-relaxed">
            중국·해외 가공처와 위챗·팀즈 미팅 시 CNC·판금·금형·공차(GD&amp;T)·MOQ 전문 용어 정확도를 높여보세요.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => onSelectPreset('manufacturing')}
            className={`w-full py-2 px-3 rounded-xl text-xs font-semibold transition border ${
              domainPreset === 'manufacturing'
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                : 'bg-white hover:bg-indigo-50 text-indigo-700 border-indigo-200'
            }`}
          >
            {domainPreset === 'manufacturing'
              ? '✓ 제조·도면·견적 프리셋 적용됨'
              : '⚙️ 제조·도면·견적 프리셋 적용'}
          </button>

          <button
            type="button"
            onClick={() => openExternal(PARTSTREAM_URL)}
            className="w-full py-2 px-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium transition flex items-center justify-center gap-1.5"
          >
            <span>3D 도면 자동 가견적 · 견적온 열기</span>
            <span aria-hidden="true">↗</span>
          </button>
        </div>
      </div>

      {/* ── 위챗 / Microsoft Teams 30초 세팅 가이드 ── */}
      <div className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-zinc-900">앱별 30초 실전 세팅</h3>
          <div className="flex rounded-lg bg-zinc-200/70 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setGuideTab('wechat')}
              className={`px-2 py-0.5 rounded-md font-medium transition ${
                guideTab === 'wechat' ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500'
              }`}
            >
              WeChat
            </button>
            <button
              type="button"
              onClick={() => setGuideTab('teams')}
              className={`px-2 py-0.5 rounded-md font-medium transition ${
                guideTab === 'teams' ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500'
              }`}
            >
              Teams
            </button>
          </div>
        </div>

        {guideTab === 'wechat' ? (
          <ol className="space-y-2 text-[11px] text-zinc-600 leading-relaxed">
            <li>
              <strong className="text-zinc-800">1. 귀(상대방 중국어 듣기 · 더빙):</strong>{' '}
              왼쪽 아래 <strong className="text-emerald-700">데스크톱 앱별</strong> 목록에서{' '}
              <code className="px-1 py-0.5 rounded bg-white border border-zinc-200">WeChat</code>을 고르고 통역 시작을 누르세요. (가상 드라이버 없이 즉시 작동)
            </li>
            <li>
              <strong className="text-zinc-800">2. 입(내 한국어 → 중국어 송출):</strong>{' '}
              위챗 PC <strong className="text-zinc-800">설정 → 오디오 → 마이크</strong>를{' '}
              <code className="px-1 py-0.5 rounded bg-white border border-zinc-200">TalkSync Virtual Microphone</code>으로 바꾼 뒤{' '}
              <strong className="text-violet-700">내 말 통역 송출 시작</strong>을 누르세요.
            </li>
            <li>
              <strong className="text-zinc-800">3. 소싱 팁:</strong> 상단 프리셋을{' '}
              <button
                type="button"
                onClick={() => onSelectPreset('sourcing')}
                className="underline text-indigo-600 hover:text-indigo-800"
              >
                📦 위챗 해외소싱
              </button>
              으로 선택하면 MOQ·FOB·단가 인식이 정확해집니다.
            </li>
          </ol>
        ) : (
          <ol className="space-y-2 text-[11px] text-zinc-600 leading-relaxed">
            <li>
              <strong className="text-zinc-800">1. 귀(상대방 음성 더빙 &amp; 자막):</strong>{' '}
              Teams 데스크톱 앱은 <strong className="text-emerald-700">데스크톱 앱별</strong>에서{' '}
              <code className="px-1 py-0.5 rounded bg-white border border-zinc-200">Microsoft Teams</code>를 선택하세요. (신형 WebView2 오디오 포함 · Teams 웹은 브라우저 탭 공유 사용)
            </li>
            <li>
              <strong className="text-zinc-800">2. 입(내 말 통역 송출):</strong>{' '}
              Teams <strong className="text-zinc-800">설정 → 장치 → 마이크</strong>를{' '}
              <code className="px-1 py-0.5 rounded bg-white border border-zinc-200">TalkSync Virtual Microphone</code>으로 지정하고{' '}
              <strong className="text-violet-700">내 말 통역 송출 시작</strong>을 켜세요.
            </li>
            <li>
              <strong className="text-zinc-800">3. Teams 필수 팁:</strong> Teams 오디오 설정에서{' '}
              <strong>노이즈 억제 → 낮음(또는 끄기)</strong>으로 두면 AI 번역 음성이 끊기지 않습니다.
            </li>
          </ol>
        )}
      </div>
    </aside>
  );
}
