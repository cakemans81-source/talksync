'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { DOMAIN_PRESETS, type DomainPresetId } from '@/lib/domainPresets';
import { type UserAuthProfile } from '@/lib/authSafeguards';
import { formatRemainingTime } from '@/lib/billing';
import { getDomainPresetText } from '@/lib/studioI18n';
import { openExternal } from './openExternal';
import { useStudioI18n } from './StudioI18nProvider';
import {
  BoltIcon,
  BookOpenIcon,
  CheckIcon,
  CloseIcon,
  ExternalLinkIcon,
  KeyIcon,
  ShieldCheckIcon,
} from './StudioIcons';

export type StudioSettingsTab = 'general' | 'audio' | 'guide';

const ESTON_URL = 'https://eston.co.kr';

export function StudioSettingsModal({
  initialTab = 'general',
  anySessionActive,
  domainPreset,
  glossaryCount,
  authMode,
  isManagedReady,
  balanceSeconds,
  apiKey,
  isAdmin,
  isElectron = false,
  appVersion,
  accountProfile = null,
  audioSetupContent,
  advancedContent,
  onDomainPresetChange,
  onOpenGlossary,
  onOpenBilling,
  onToggleAuthMode,
  onOpenApiKey,
  onLogout,
  onClose,
}: {
  initialTab?: StudioSettingsTab;
  anySessionActive: boolean;
  domainPreset: DomainPresetId;
  glossaryCount: number;
  authMode: 'managed' | 'byok';
  isManagedReady: boolean;
  balanceSeconds: number;
  apiKey: string;
  isAdmin: boolean;
  isElectron?: boolean;
  appVersion?: string;
  accountProfile?: UserAuthProfile | null;
  audioSetupContent: ReactNode;
  advancedContent?: ReactNode;
  onDomainPresetChange: (preset: DomainPresetId) => void;
  onOpenGlossary: () => void;
  onOpenBilling: () => void;
  onToggleAuthMode: () => void;
  onOpenApiKey: () => void;
  onLogout: () => void;
  onClose: () => void;
}) {
  const { uiLang, isKo, setUiLang } = useStudioI18n();
  const [tab, setTab] = useState<StudioSettingsTab>(initialTab);
  const [guideTab, setGuideTab] = useState<'wechat' | 'teams'>('wechat');
  const [showAdvanced, setShowAdvanced] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const tabClass = (active: boolean) =>
    `ts-segmented-item flex-1 py-2 px-3 rounded-lg text-xs font-semibold ${
      active ? 'ts-segmented-item-active' : ''
    }`;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="ts-modal-panel w-full max-w-2xl rounded-3xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-zinc-900">
                {isKo ? '스튜디오 설정' : 'Studio Settings'}
              </h2>
              {appVersion && (
                <span className="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-500 border border-zinc-200/80 text-[10px] font-semibold font-mono tabular-nums">
                  {isElectron ? 'Desktop' : 'Web'} v{appVersion}
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-400 mt-0.5">
              {isKo
                ? '인터페이스 언어, 전문 용어, 오디오 장치, 세팅 가이드를 관리합니다.'
                : 'Manage interface language, domain glossary, audio routing, and setup guides.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ts-btn ts-btn-surface w-8 h-8 rounded-xl text-zinc-500"
            aria-label={isKo ? '설정 닫기' : 'Close settings'}
          >
            <CloseIcon size={15} />
          </button>
        </div>

        <div className="px-6 pt-3 pb-2 bg-zinc-50/70 border-b border-zinc-100">
          <div className="ts-segmented w-full p-1 rounded-xl gap-1">
            <button type="button" onClick={() => setTab('general')} className={tabClass(tab === 'general')}>
              {isKo ? '일반 · 통역' : 'General'}
            </button>
            <button type="button" onClick={() => setTab('audio')} className={tabClass(tab === 'audio')}>
              {isKo ? '오디오 · 고급' : 'Audio & Advanced'}
            </button>
            <button type="button" onClick={() => setTab('guide')} className={tabClass(tab === 'guide')}>
              {isKo ? 'WeChat / Teams 가이드' : 'WeChat / Teams Guide'}
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {tab === 'general' && (
            <>
              <div className="rounded-2xl border border-zinc-200/90 p-4 flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-xs font-bold text-zinc-900">
                    {isKo ? '화면 언어 (Interface Language)' : 'Interface Language'}
                  </h3>
                  <p className="text-[11px] text-zinc-500 mt-0.5">
                    {isKo
                      ? '버튼·메뉴·자막창 표시 언어를 전환합니다. (통역 언어와 별개)'
                      : 'Switch Studio and overlay menu language (independent of translation pair).'}
                  </p>
                </div>
                <div className="ts-segmented p-0.5 rounded-xl gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setUiLang('ko')}
                    className={`ts-segmented-item px-3 py-1.5 rounded-[10px] text-xs font-semibold ${
                      uiLang === 'ko' ? 'ts-segmented-item-active' : ''
                    }`}
                  >
                    한국어
                  </button>
                  <button
                    type="button"
                    onClick={() => setUiLang('en')}
                    className={`ts-segmented-item px-3 py-1.5 rounded-[10px] text-xs font-semibold ${
                      uiLang === 'en' ? 'ts-segmented-item-active' : ''
                    }`}
                  >
                    English
                  </button>
                </div>
              </div>

              <div className="rounded-2xl border border-zinc-200/90 p-4 space-y-3">
                <div>
                  <h3 className="text-xs font-bold text-zinc-900">
                    {isKo ? '전문 용어 통역 프리셋' : 'Domain Terminology Preset'}
                  </h3>
                  <p className="text-[11px] text-zinc-500 mt-0.5">
                    {isKo
                      ? '도메인에 맞는 용어와 어조로 통역 정확도를 높입니다.'
                      : 'Boost accuracy with domain-specific vocabulary and tone.'}
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {DOMAIN_PRESETS.map((p) => {
                    const active = domainPreset === p.id;
                    const localized = getDomainPresetText(p.id, uiLang);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={anySessionActive}
                        onClick={() => onDomainPresetChange(p.id)}
                        className={`ts-btn flex-col items-start justify-start text-left p-3 rounded-xl border ${
                          active
                            ? 'bg-indigo-50/90 border-indigo-300 shadow-[0_1px_3px_rgba(79,51,214,0.12),inset_0_1px_0_rgba(255,255,255,0.9)] ring-1 ring-indigo-500/20'
                            : 'ts-btn-surface'
                        } disabled:opacity-55`}
                      >
                        <div className="w-full flex items-center justify-between gap-2">
                          <span className={`text-xs font-bold ${active ? 'text-indigo-900' : 'text-zinc-900'}`}>
                            {localized.shortLabel}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {localized.badge && (
                              <span
                                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border ${
                                  active
                                    ? 'bg-indigo-100 text-indigo-700 border-indigo-200'
                                    : 'bg-zinc-100 text-zinc-600 border-zinc-200/80'
                                }`}
                              >
                                {localized.badge}
                              </span>
                            )}
                            {active && <CheckIcon size={13} className="text-indigo-600" />}
                          </div>
                        </div>
                        <p className={`text-[11px] leading-relaxed font-normal ${active ? 'text-indigo-700/90' : 'text-zinc-500'}`}>
                          {localized.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-2xl border border-zinc-200/90 p-4 flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-xs font-bold text-zinc-900">
                    {isKo ? '고유명사 · 부품 단어장' : 'Custom Glossary'}
                  </h3>
                  <p className="text-[11px] text-zinc-500 mt-0.5">
                    {isKo
                      ? '회사명, 제품명, 도면 용어를 번역하지 않거나 지정 번역어로 고정합니다.'
                      : 'Lock brand names, part numbers, and CAD terms to fixed translations.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={anySessionActive}
                  onClick={() => {
                    onClose();
                    onOpenGlossary();
                  }}
                  className="ts-btn ts-btn-tinted-violet shrink-0 px-3.5 py-2 rounded-xl text-xs font-semibold"
                >
                  <BookOpenIcon size={13} />
                  <span>
                    {isKo ? `단어장 관리 (${glossaryCount})` : `Manage Glossary (${glossaryCount})`}
                  </span>
                </button>
              </div>

              <div className="rounded-2xl border border-zinc-200/90 p-4 space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <h3 className="text-xs font-bold text-zinc-900">
                      {isKo ? '이용권 및 API 키 모드' : 'Pass Balance & API Key Mode'}
                    </h3>
                    <p className="text-[11px] text-zinc-500 mt-0.5">
                      {authMode === 'managed' && isManagedReady
                        ? isKo
                          ? `시간 이용권 모드 사용 중 · 잔여 ${formatRemainingTime(balanceSeconds, 'ko')}`
                          : `Managed Time Pass · ${formatRemainingTime(balanceSeconds, uiLang)} remaining`
                        : apiKey
                          ? isKo
                            ? `개인 Gemini API 키(BYOK) 연결됨 (AIza···${apiKey.slice(-4)})`
                            : `Personal Gemini API Key (BYOK) connected (AIza···${apiKey.slice(-4)})`
                          : isKo
                            ? '개인 Gemini API 키(BYOK) 미설정'
                            : 'Personal Gemini API Key (BYOK) not configured'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {isManagedReady && (
                      <button
                        type="button"
                        onClick={onOpenBilling}
                        className="ts-btn ts-btn-primary px-3 py-1.5 rounded-xl text-xs font-semibold"
                      >
                        <BoltIcon size={13} />
                        <span>{isKo ? '시간 충전' : 'Top Up'}</span>
                      </button>
                    )}
                    {authMode === 'byok' && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenApiKey();
                        }}
                        className="ts-btn ts-btn-surface px-3 py-1.5 rounded-xl text-xs font-semibold"
                      >
                        <KeyIcon size={13} />
                        <span>{isKo ? 'API 키 변경' : 'Change API Key'}</span>
                      </button>
                    )}
                    {isManagedReady && (
                      <button
                        type="button"
                        disabled={anySessionActive}
                        onClick={onToggleAuthMode}
                        className="ts-btn ts-btn-surface px-3 py-1.5 rounded-xl text-xs font-medium"
                      >
                        {authMode === 'managed'
                          ? isKo
                            ? 'BYOK 모드로 전환'
                            : 'Switch to BYOK'
                          : isKo
                            ? '시간권 모드로 전환'
                            : 'Switch to Time Pass'}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {accountProfile && (
                <div className="rounded-2xl border border-zinc-200/90 bg-zinc-50/70 p-4 flex items-center justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <h3 className="text-xs font-bold text-zinc-900">
                      {isKo ? '현재 로그인 계정' : 'Signed-in Account'}
                    </h3>
                    <div className="flex items-center gap-2 mt-1 flex-wrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          accountProfile.primaryProvider === 'kakao'
                            ? 'bg-[#FEE500] text-[#191919]'
                            : 'bg-white border border-zinc-200 text-zinc-800'
                        }`}
                      >
                        {accountProfile.providerLabel} {isKo ? '로그인' : ''}
                      </span>
                      <span className="text-xs text-zinc-700 truncate">
                        {accountProfile.email || (isKo ? '(이메일 미제공 계정)' : '(No email provided)')}
                      </span>
                    </div>
                    {accountProfile.linkedProviders.length > 1 && (
                      <p className="text-[11px] text-zinc-500 mt-1">
                        {isKo ? '연결된 소셜 수단: ' : 'Linked sign-in methods: '}
                        {accountProfile.linkedProviders.join(' · ')}
                      </p>
                    )}
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-zinc-100 flex items-center justify-between gap-3">
                <div>
                  {isAdmin && (
                    <Link
                      href="/admin"
                      onClick={onClose}
                      className="ts-btn ts-btn-dark px-3.5 py-2 rounded-xl text-xs font-semibold"
                    >
                      <ShieldCheckIcon size={13} />
                      <span>{isKo ? '관리자 콘솔 열기' : 'Admin Console'}</span>
                    </Link>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onLogout();
                  }}
                  className="ts-btn ts-btn-surface px-3.5 py-2 rounded-xl text-xs font-medium"
                >
                  {isKo ? '로그아웃' : 'Sign Out'}
                </button>
              </div>
            </>
          )}

          {tab === 'audio' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-zinc-200/90 p-4 space-y-3">
                <div>
                  <h3 className="text-xs font-bold text-zinc-900">
                    {isKo ? '마이크 · 가상 오디오 · 이어폰 장치' : 'Mic · Virtual Audio · Earphone Devices'}
                  </h3>
                  <p className="text-[11px] text-zinc-500 mt-0.5">
                    {isKo
                      ? '자동 감지가 되지 않을 때 수동으로 장치를 선택하거나 재스캔합니다.'
                      : 'Rescan or manually override devices if automatic detection misses one.'}
                  </p>
                </div>
                {audioSetupContent}
              </div>

              {advancedContent && (
                <div className="rounded-2xl border border-zinc-200/90 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-xs font-bold text-zinc-900">
                        {isKo ? '고급 · 진단 모드' : 'Advanced & Diagnostics'}
                      </h3>
                      <p className="text-[11px] text-zinc-500 mt-0.5">
                        {isKo
                          ? '브라우저 탭 캡처 및 드라이버 격리 체크리스트를 엽니다.'
                          : 'Open browser tab capture and the P0 audio isolation checklist.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAdvanced((v) => !v)}
                      className="ts-btn ts-btn-surface px-3 py-1.5 rounded-xl text-xs font-semibold"
                    >
                      {showAdvanced ? (isKo ? '숨기기' : 'Hide') : isKo ? '펼치기' : 'Expand'}
                    </button>
                  </div>
                  {showAdvanced && <div className="pt-2 space-y-3">{advancedContent}</div>}
                </div>
              )}
            </div>
          )}

          {tab === 'guide' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-zinc-200/90 bg-zinc-50/70 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-zinc-900">
                    {isKo ? '앱별 30초 실전 세팅' : '30-Second App Setup'}
                  </h3>
                  <div className="ts-segmented rounded-lg text-[11px]">
                    <button
                      type="button"
                      onClick={() => setGuideTab('wechat')}
                      className={`ts-segmented-item px-2.5 py-1 rounded-md font-semibold ${
                        guideTab === 'wechat' ? 'ts-segmented-item-active' : ''
                      }`}
                    >
                      WeChat
                    </button>
                    <button
                      type="button"
                      onClick={() => setGuideTab('teams')}
                      className={`ts-segmented-item px-2.5 py-1 rounded-md font-semibold ${
                        guideTab === 'teams' ? 'ts-segmented-item-active' : ''
                      }`}
                    >
                      Teams
                    </button>
                  </div>
                </div>

                {guideTab === 'wechat' ? (
                  isKo ? (
                    <ol className="space-y-2 text-xs text-zinc-600 leading-relaxed">
                      <li>
                        <strong className="text-zinc-800">1. 상대방 중국어 듣기(Rx):</strong>{' '}
                        하단 왼쪽 <strong className="text-emerald-700">상대방 듣기</strong>에서{' '}
                        <code className="px-1 py-0.5 rounded bg-white border border-zinc-200">WeChat</code>을 고르고{' '}
                        <strong>통역 시작</strong>을 누르세요. (드라이버 없이 즉시 작동)
                      </li>
                      <li>
                        <strong className="text-zinc-800">2. 내 말 송출(Tx):</strong>{' '}
                        위챗 PC <strong className="text-zinc-800">설정 → 오디오 → 마이크</strong>를 가상 마이크 장치로 선택하고, 오른쪽 <strong className="text-violet-700">내 말 통역 시작</strong>을 누르세요.
                      </li>
                      <li>
                        <strong className="text-zinc-800">3. 소싱 팁:</strong> 일반·통역 탭에서 프리셋을{' '}
                        <button
                          type="button"
                          onClick={() => {
                            onDomainPresetChange('sourcing');
                            setTab('general');
                          }}
                          className="underline text-indigo-600 hover:text-indigo-800"
                        >
                          📦 위챗 해외소싱
                        </button>
                        으로 고르면 MOQ·FOB·단가 인식이 정확해집니다.
                      </li>
                    </ol>
                  ) : (
                    <ol className="space-y-2 text-xs text-zinc-600 leading-relaxed">
                      <li>
                        <strong className="text-zinc-800">1. Listen to Counterpart (Rx):</strong>{' '}
                        Under <strong className="text-emerald-700">Listen to App</strong> on the bottom left, select{' '}
                        <code className="px-1 py-0.5 rounded bg-white border border-zinc-200">WeChat</code> and press{' '}
                        <strong>Start</strong>. (Works with zero drivers)
                      </li>
                      <li>
                        <strong className="text-zinc-800">2. Send Your Translated Voice (Tx):</strong>{' '}
                        In WeChat Desktop <strong className="text-zinc-800">Settings → Audio → Microphone</strong>, select your virtual microphone device and click <strong className="text-violet-700">Start Mic</strong> on the right.
                      </li>
                      <li>
                        <strong className="text-zinc-800">3. Sourcing Tip:</strong> Select the{' '}
                        <button
                          type="button"
                          onClick={() => {
                            onDomainPresetChange('sourcing');
                            setTab('general');
                          }}
                          className="underline text-indigo-600 hover:text-indigo-800"
                        >
                          📦 Global Sourcing · Trade
                        </button>
                        {' '}preset for sharper MOQ, FOB, and unit-price recognition.
                      </li>
                    </ol>
                  )
                ) : isKo ? (
                  <ol className="space-y-2 text-xs text-zinc-600 leading-relaxed">
                    <li>
                      <strong className="text-zinc-800">1. 상대방 음성 듣기(Rx):</strong>{' '}
                      하단 왼쪽 <strong className="text-emerald-700">상대방 듣기</strong>에서{' '}
                      <code className="px-1 py-0.5 rounded bg-white border border-zinc-200">Microsoft Teams</code>를 선택하고 <strong>통역 시작</strong>을 누르세요.
                    </li>
                    <li>
                      <strong className="text-zinc-800">2. 내 말 송출(Tx):</strong>{' '}
                      Teams <strong className="text-zinc-800">설정 → 장치 → 마이크</strong>를 가상 마이크 장치로 지정하고, 오른쪽 <strong className="text-violet-700">내 말 통역 시작</strong>을 켜세요.
                    </li>
                    <li>
                      <strong className="text-zinc-800">3. Teams 필수 팁:</strong> Teams 오디오 설정에서{' '}
                      <strong>노이즈 억제 → 낮음(또는 끄기)</strong>으로 두면 AI 번역 음성이 끊기지 않습니다.
                    </li>
                  </ol>
                ) : (
                  <ol className="space-y-2 text-xs text-zinc-600 leading-relaxed">
                    <li>
                      <strong className="text-zinc-800">1. Listen to Counterpart (Rx):</strong>{' '}
                      Under <strong className="text-emerald-700">Listen to App</strong> on the bottom left, select{' '}
                      <code className="px-1 py-0.5 rounded bg-white border border-zinc-200">Microsoft Teams</code> and press <strong>Start</strong>.
                    </li>
                    <li>
                      <strong className="text-zinc-800">2. Send Your Translated Voice (Tx):</strong>{' '}
                      In Teams <strong className="text-zinc-800">Settings → Devices → Microphone</strong>, select your virtual mic device and click <strong className="text-violet-700">Start Mic</strong> on the right.
                    </li>
                    <li>
                      <strong className="text-zinc-800">3. Teams Audio Tip:</strong> Set{' '}
                      <strong>Noise Suppression → Low (or Off)</strong> in Teams so your translated AI voice is never clipped.
                    </li>
                  </ol>
                )}
              </div>

              <div className="rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50/80 to-white p-4 flex items-center justify-between gap-4 flex-wrap">
                <div>
                  <span className="text-[11px] font-bold text-indigo-700 bg-indigo-100/80 px-2.5 py-0.5 rounded-full">
                    {isKo ? 'TalkSync × 견적온' : 'TalkSync × Eston'}
                  </span>
                  <h3 className="text-sm font-bold text-zinc-900 mt-2">
                    {isKo ? '제조·도면·가공 B2B 통역 연동' : 'Manufacturing · CAD · RFQ B2B Integration'}
                  </h3>
                  <p className="text-xs text-zinc-600 mt-0.5">
                    {isKo
                      ? '3D 도면 자동 가견적 플랫폼 견적온과 함께 CNC·금형·MOQ 미팅 효율을 높이세요.'
                      : 'Pair TalkSync with Eston instant 3D CAD quoting to streamline CNC, tooling, and MOQ meetings.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openExternal(ESTON_URL)}
                  className="ts-btn ts-btn-dark shrink-0 py-2 px-3.5 rounded-xl text-xs font-semibold"
                >
                  <span>{isKo ? '견적온 열기' : 'Open Eston'}</span>
                  <ExternalLinkIcon size={12} />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
