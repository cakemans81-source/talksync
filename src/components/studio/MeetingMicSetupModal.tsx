'use client';

import { useEffect, useState } from 'react';
import type { CaptureTargetApp } from '@/lib/appAudioCapture';
import { mapVirtualOutputToMeetingMicLabel } from '@/lib/audioDeviceBinding';
import type { AudioRoutingStatus } from '@/types/electron';
import { useStudioI18n } from './StudioI18nProvider';
import {
  AlertIcon,
  BoltIcon,
  CheckCircleIcon,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  ExternalLinkIcon,
  HeadphonesWaveIcon,
  MicIcon,
  PlayIcon,
  SettingsGearIcon,
  VolumeUpIcon,
} from './StudioIcons';

const HIDE_POST_SHARE_MODAL_KEY = 'talksync_hide_post_share_modal_v1';

export function shouldAutoOpenPostShareModal(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(HIDE_POST_SHARE_MODAL_KEY) !== '1';
  } catch {
    return true;
  }
}

export function setAutoOpenPostShareModalHidden(hidden: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (hidden) {
      window.localStorage.setItem(HIDE_POST_SHARE_MODAL_KEY, '1');
    } else {
      window.localStorage.removeItem(HIDE_POST_SHARE_MODAL_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

type AudioContextWithSink = AudioContext & {
  setSinkId?: (id: string) => Promise<void>;
};

async function playVirtualMicTestSignal(virtualOutputDeviceId: string): Promise<{ ok: boolean; error?: string }> {
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') {
    return { ok: false, error: '이 환경에서는 테스트 신호 재생을 지원하지 않습니다.' };
  }
  const ctx = new AudioContext({ latencyHint: 'interactive' }) as AudioContextWithSink;
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (virtualOutputDeviceId && virtualOutputDeviceId !== 'default' && typeof ctx.setSinkId === 'function') {
      await ctx.setSinkId(virtualOutputDeviceId);
    }

    const notes = [440, 554.37, 659.25];
    const now = ctx.currentTime + 0.05;
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = now + idx * 0.45;
      const end = start + 0.38;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(end + 0.02);
    });

    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 1650);
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '테스트 신호 전송에 실패했습니다.' };
  } finally {
    await ctx.close().catch(() => {});
  }
}

export type DesktopPresetApplyResult = {
  ok: boolean;
  matchedAppName?: string;
  virtualMicName?: string;
  message?: string;
};

export function MeetingMicSetupModal({
  isElectron,
  hasVirtualMic,
  virtualMicOutputId,
  virtualMicOutputLabel,
  sharedSourceLabel,
  runningApps,
  routingStatus,
  onSelectListenOnly,
  onApplyDesktopPreset,
  onStartSimultaneous,
  onLaunchDesktopApp,
  onOpenAudioSettings,
  onClose,
}: {
  isElectron: boolean;
  hasVirtualMic: boolean;
  virtualMicOutputId: string;
  virtualMicOutputLabel: string;
  sharedSourceLabel?: string;
  runningApps?: CaptureTargetApp[];
  routingStatus?: AudioRoutingStatus | null;
  onSelectListenOnly: () => void;
  onApplyDesktopPreset?: (targetApp: 'teams' | 'discord') => Promise<DesktopPresetApplyResult>;
  onStartSimultaneous: () => void;
  onLaunchDesktopApp?: () => void;
  onOpenAudioSettings: () => void;
  onClose: () => void;
}) {
  const { isKo } = useStudioI18n();
  const [selectedMode, setSelectedMode] = useState<'teams' | 'discord' | null>(null);
  const [applying, setApplying] = useState(false);
  const [presetResult, setPresetResult] = useState<DesktopPresetApplyResult | null>(null);
  const [testingSignal, setTestingSignal] = useState(false);
  const [testSignalNotice, setTestSignalNotice] = useState<string | null>(null);
  const [copiedMicName, setCopiedMicName] = useState(false);
  const [dontAutoOpen, setDontAutoOpen] = useState(() => !shouldAutoOpenPostShareModal());

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const meetingMicName = hasVirtualMic
    ? mapVirtualOutputToMeetingMicLabel(virtualMicOutputLabel || routingStatus?.virtualMicName || '')
    : 'TalkSync Virtual Microphone (Tx) / CABLE Output';

  const handleChooseMeetingApp = async (target: 'teams' | 'discord') => {
    setSelectedMode(target);
    setPresetResult(null);
    setTestSignalNotice(null);

    if (isElectron && onApplyDesktopPreset) {
      setApplying(true);
      try {
        const res = await onApplyDesktopPreset(target);
        setPresetResult(res);
      } finally {
        setApplying(false);
      }
    }
  };

  const handleSendTestTone = async () => {
    if (!hasVirtualMic || testingSignal) return;
    setTestingSignal(true);
    setTestSignalNotice(null);
    const res = await playVirtualMicTestSignal(virtualMicOutputId);
    setTestingSignal(false);
    if (res.ok) {
      setTestSignalNotice(
        isKo
          ? `✓ '${meetingMicName}'로 테스트 신호를 보냈습니다. ${selectedMode === 'discord' ? 'Discord' : 'Teams'} 마이크 바가 움직이는지 확인하세요.`
          : `✓ Sent test tone to '${meetingMicName}'. Check if the mic bar moves in ${selectedMode === 'discord' ? 'Discord' : 'Teams'}.`
      );
    } else {
      setTestSignalNotice(res.error || (isKo ? '신호 전송 실패' : 'Test tone failed'));
    }
  };

  const handleCopyMicName = async () => {
    try {
      await navigator.clipboard.writeText(meetingMicName);
      setCopiedMicName(true);
      window.setTimeout(() => setCopiedMicName(false), 1800);
    } catch {
      /* ignore */
    }
  };

  const matchingAppsCount = (runningApps ?? []).filter((a) =>
    selectedMode === 'teams'
      ? /teams|ms-teams/i.test(`${a.name} ${a.title}`)
      : selectedMode === 'discord'
        ? /discord/i.test(`${a.name} ${a.title}`)
        : false
  ).length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="meeting-mic-setup-title"
    >
      <div
        className="ts-modal-panel w-full max-w-xl rounded-3xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 헤더 */}
        <div className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/80">
                <MicIcon size={11} />
                <span>{isKo ? '원클릭 회의 연결 가이드' : 'One-Click Meeting Audio Setup'}</span>
              </span>
              {sharedSourceLabel && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80 truncate max-w-[200px]">
                  <CheckCircleIcon size={10} />
                  <span className="truncate">{sharedSourceLabel}</span>
                </span>
              )}
            </div>
            <h2 id="meeting-mic-setup-title" className="text-base font-bold text-zinc-900 mt-1">
              {isKo ? '어떤 방식으로 통역할까요?' : 'How will you use TalkSync right now?'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ts-btn ts-btn-surface w-8 h-8 rounded-xl text-zinc-500"
            aria-label={isKo ? '닫기' : 'Close'}
          >
            <CloseIcon size={15} />
          </button>
        </div>

        {/* 본문 */}
        <div className="p-6 overflow-y-auto space-y-4">
          {/* 3가지 빠른 선택 */}
          <div className="grid grid-cols-1 gap-2.5">
            {/* 옵션 1: 듣기만 */}
            <button
              type="button"
              onClick={() => {
                onClose();
                onSelectListenOnly();
              }}
              className="ts-btn ts-btn-surface justify-between w-full p-3.5 rounded-2xl border border-emerald-200/90 bg-emerald-50/40 hover:bg-emerald-50/80 text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                  <HeadphonesWaveIcon size={18} />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-zinc-900">
                    {isKo
                      ? '듣기만 사용할게요 (YouTube · 영상 · 강의 · 회의 청취)'
                      : 'Listen Only (YouTube · Videos · Lectures)'}
                  </p>
                  <p className="text-[11px] text-zinc-500 mt-0.5">
                    {isKo
                      ? '마이크 설정 없이 지금 바로 상대방 음성 번역 + 자막 시작'
                      : 'Zero microphone setup — start listening & translating right now'}
                  </p>
                </div>
              </div>
              <span className="ts-btn ts-btn-emerald px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0">
                <PlayIcon size={11} />
                <span>{isKo ? '바로 시작' : 'Start'}</span>
              </span>
            </button>

            {/* 옵션 2 & 3: Teams / Discord 양방향 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => void handleChooseMeetingApp('teams')}
                className={`ts-btn flex-col items-start text-left p-3.5 rounded-2xl border transition ${
                  selectedMode === 'teams'
                    ? 'bg-indigo-50/90 border-indigo-400 ring-1 ring-indigo-500/25'
                    : 'ts-btn-surface hover:border-indigo-300'
                }`}
              >
                <div className="w-full flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-zinc-900">
                    {isKo ? '💼 Teams 마이크 자동 설정' : '💼 Microsoft Teams Setup'}
                  </span>
                  {selectedMode === 'teams' && <CheckCircleIcon size={15} className="text-indigo-600" />}
                </div>
                <p className="text-[11px] text-zinc-500 mt-1 leading-relaxed font-normal">
                  {isElectron
                    ? isKo
                      ? 'Windows 기본 마이크를 가상 마이크로 자동 전환 + Teams 캡처 선택'
                      : 'Switch Windows default mic to virtual mic & pick Teams capture'
                    : isKo
                      ? 'Teams 웹에서 내 번역 음성을 상대에게 전달하는 최적 설정'
                      : 'Best microphone settings to send your translated voice in Teams Web'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => void handleChooseMeetingApp('discord')}
                className={`ts-btn flex-col items-start text-left p-3.5 rounded-2xl border transition ${
                  selectedMode === 'discord'
                    ? 'bg-violet-50/90 border-violet-400 ring-1 ring-violet-500/25'
                    : 'ts-btn-surface hover:border-violet-300'
                }`}
              >
                <div className="w-full flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-zinc-900">
                    {isKo ? '🎮 Discord 마이크 자동 설정' : '🎮 Discord Setup'}
                  </span>
                  {selectedMode === 'discord' && <CheckCircleIcon size={15} className="text-violet-600" />}
                </div>
                <p className="text-[11px] text-zinc-500 mt-1 leading-relaxed font-normal">
                  {isElectron
                    ? isKo
                      ? 'Windows 기본 마이크 전환 + Discord 음성방 최적 감도 안내'
                      : 'Switch Windows default mic & configure Discord voice sensitivity'
                    : isKo
                      ? 'Discord에서 내 번역 음성을 들려주는 최적 마이크 설정'
                      : 'Best microphone settings to send your translated voice in Discord'}
                </p>
              </button>
            </div>
          </div>

          {/* Teams / Discord 상세 결과 및 원클릭 테스트 */}
          {selectedMode && (
            <div className="rounded-2xl border border-zinc-200/90 bg-zinc-50/80 p-4 space-y-3">
              {applying && (
                <div className="flex items-center gap-2 text-xs text-indigo-700 font-medium">
                  <span className="w-3.5 h-3.5 border-2 border-indigo-300 border-t-indigo-600 rounded-full animate-spin" />
                  <span>
                    {isKo
                      ? `${selectedMode === 'teams' ? 'Teams' : 'Discord'}에 맞게 Windows 오디오 장치를 자동 설정하는 중...`
                      : `Configuring Windows audio devices for ${selectedMode === 'teams' ? 'Teams' : 'Discord'}...`}
                  </span>
                </div>
              )}

              {!applying && presetResult && (
                <div
                  className={`p-3 rounded-xl border text-xs space-y-1 ${
                    presetResult.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-semibold">
                    {presetResult.ok ? (
                      <CheckCircleIcon size={14} className="text-emerald-600" />
                    ) : (
                      <AlertIcon size={14} className="text-amber-600" />
                    )}
                    <span>{presetResult.message}</span>
                  </div>
                  {presetResult.matchedAppName && (
                    <p className="text-[11px] text-emerald-800">
                      {isKo
                        ? `• 듣기 앱 자동 선택됨: ${presetResult.matchedAppName}`
                        : `• Auto-selected RX app: ${presetResult.matchedAppName}`}
                    </p>
                  )}
                </div>
              )}

              {/* 가상 마이크 장치 안내 + 복사 */}
              <div className="rounded-xl bg-white border border-zinc-200/90 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-bold text-zinc-700">
                    {selectedMode === 'teams'
                      ? isKo
                        ? 'Teams에서 선택할 마이크 장치명'
                        : 'Select this Microphone in Teams'
                      : isKo
                        ? 'Discord에서 선택할 입력 장치명'
                        : 'Select this Input Device in Discord'}
                  </span>
                  {hasVirtualMic ? (
                    <button
                      type="button"
                      onClick={() => void handleCopyMicName()}
                      className="ts-btn ts-btn-surface px-2 py-0.5 rounded-lg text-[10px] font-semibold"
                    >
                      {copiedMicName ? <CheckIcon size={11} className="text-emerald-600" /> : <CopyIcon size={11} />}
                      <span>{copiedMicName ? (isKo ? '복사됨' : 'Copied') : isKo ? '이름 복사' : 'Copy'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAudioSettings();
                      }}
                      className="ts-btn ts-btn-tinted-amber px-2.5 py-0.5 rounded-lg text-[10px] font-semibold"
                    >
                      <SettingsGearIcon size={11} />
                      <span>{isKo ? '가상 마이크 설치/확인' : 'Setup Virtual Mic'}</span>
                    </button>
                  )}
                </div>

                <code className="block w-full px-2.5 py-1.5 rounded-lg bg-zinc-50 border border-zinc-200 text-[11px] font-mono text-zinc-800 select-all">
                  {hasVirtualMic
                    ? meetingMicName
                    : isKo
                      ? '가상 오디오 드라이버(VB-Cable 또는 TalkSync 가상 마이크)가 아직 감지되지 않았습니다.'
                      : 'Virtual microphone driver not detected yet.'}
                </code>

                {selectedMode === 'teams' ? (
                  <ol className="text-[11px] text-zinc-600 space-y-1 leading-relaxed list-decimal pl-4">
                    <li>
                      {isKo ? (
                        <>
                          Teams <strong className="text-zinc-800">설정(···) → 장치 → 마이크</strong>를{' '}
                          <strong className="text-zinc-800">기본 장치</strong> 또는 위 장치명으로 선택해 주세요.
                          {isElectron && routingStatus?.supported && ' (Windows 기본 마이크는 방금 자동 전환 완료!)'}
                        </>
                      ) : (
                        <>
                          In Teams <strong className="text-zinc-800">Settings → Devices → Microphone</strong>, keep{' '}
                          <strong className="text-zinc-800">Default</strong> or select the device above.
                        </>
                      )}
                    </li>
                    <li>
                      {isKo ? (
                        <>
                          <strong className="text-zinc-800">노이즈 억제 → 낮음(또는 끄기)</strong>으로 두면 AI 번역 음성이 끊기지 않습니다.
                        </>
                      ) : (
                        <>
                          Set <strong className="text-zinc-800">Noise Suppression → Low (or Off)</strong> so AI speech is never clipped.
                        </>
                      )}
                    </li>
                  </ol>
                ) : (
                  <ol className="text-[11px] text-zinc-600 space-y-1 leading-relaxed list-decimal pl-4">
                    <li>
                      {isKo ? (
                        <>
                          Discord <strong className="text-zinc-800">톱니바퀴(사용자 설정) → 음성 및 비디오 → 녹음 장치</strong>를{' '}
                          <strong className="text-zinc-800">Default</strong> 또는 위 장치명으로 선택해 주세요.
                        </>
                      ) : (
                        <>
                          In Discord <strong className="text-zinc-800">User Settings → Voice &amp; Video → Input Device</strong>, choose{' '}
                          <strong className="text-zinc-800">Default</strong> or the device above.
                        </>
                      )}
                    </li>
                    <li>
                      {isKo ? (
                        <>
                          <strong className="text-zinc-800">음성 처리 모드 → 스튜디오</strong>(음성 격리 끄기)로 두고,{' '}
                          <strong className="text-zinc-800">에코 제거 → OFF</strong>로 두어야 AI 음성이 기계음처럼 뭉개지지 않습니다. (자동 입력 감도도 해제 권장)
                        </>
                      ) : (
                        <>
                          Set <strong className="text-zinc-800">Voice Processing → Studio</strong> (turn off Voice Isolation) and{' '}
                          <strong className="text-zinc-800">Echo Cancellation → OFF</strong> so AI speech never sounds robotic or gated.
                        </>
                      )}
                    </li>
                  </ol>
                )}

                {isElectron && matchingAppsCount === 0 && !presetResult?.matchedAppName && (
                  <p className="text-[11px] text-zinc-500">
                    {isKo
                      ? `※ 현재 실행 중인 ${selectedMode === 'teams' ? 'Teams' : 'Discord'} 오디오 창이 아직 안 보이면 회의방에 먼저 입장해 주세요.`
                      : `※ Join your ${selectedMode === 'teams' ? 'Teams' : 'Discord'} call first if it is not listed yet.`}
                  </p>
                )}
              </div>

              {/* 2초 신호 테스트 + 동시 통역 바로 시작 */}
              <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                <div className="flex items-center gap-2 flex-wrap">
                  {hasVirtualMic && (
                    <button
                      type="button"
                      disabled={testingSignal}
                      onClick={() => void handleSendTestTone()}
                      className="ts-btn ts-btn-surface px-3 py-2 rounded-xl text-xs font-semibold text-zinc-700"
                    >
                      <VolumeUpIcon size={13} className="text-violet-600" />
                      <span>
                        {testingSignal
                          ? isKo
                            ? '테스트 신호 송출 중...'
                            : 'Sending test tone...'
                          : isKo
                            ? '2초 테스트 신호 보내기'
                            : 'Send 2s Test Tone'}
                      </span>
                    </button>
                  )}

                  {!isElectron && onLaunchDesktopApp && (
                    <button
                      type="button"
                      onClick={onLaunchDesktopApp}
                      className="ts-btn ts-btn-tinted-indigo px-3 py-2 rounded-xl text-xs font-semibold"
                    >
                      <ExternalLinkIcon size={12} />
                      <span>{isKo ? '앱에서 자동 설정 열기' : 'Auto-Setup in Desktop App'}</span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onStartSimultaneous();
                  }}
                  className="ts-btn ts-btn-primary px-4 py-2 rounded-xl text-xs font-semibold"
                >
                  <BoltIcon size={13} />
                  <span>{isKo ? '듣기 + 말하기 동시 시작' : 'Start Listen + Speak'}</span>
                </button>
              </div>

              {testSignalNotice && (
                <p className="text-[11px] font-medium text-indigo-700 bg-indigo-50/90 border border-indigo-200/80 rounded-xl px-3 py-2">
                  {testSignalNotice}
                </p>
              )}
            </div>
          )}
        </div>

        {/* 푸터 */}
        <div className="px-6 py-3 border-t border-zinc-100 bg-zinc-50/70 flex items-center justify-between gap-3 flex-wrap">
          <label className="inline-flex items-center gap-2 text-[11px] text-zinc-500 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={dontAutoOpen}
              onChange={(e) => {
                const checked = e.target.checked;
                setDontAutoOpen(checked);
                setAutoOpenPostShareModalHidden(checked);
              }}
              className="rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>{isKo ? '다음부터 탭 공유 후 자동으로 열지 않기' : 'Do not auto-open after tab sharing'}</span>
          </label>
          <button
            type="button"
            onClick={onClose}
            className="ts-btn ts-btn-surface px-3.5 py-1.5 rounded-xl text-xs font-medium"
          >
            {isKo ? '닫기' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
}
