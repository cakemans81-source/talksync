'use client';

import { useEffect, useRef, useState } from 'react';
import type { CaptureTargetApp } from '@/lib/appAudioCapture';
import { findMeetingPresetApp, type MeetingPreset } from '@/lib/meetingPreset';
import { findMeetingPresetVirtualInput } from '@/lib/audioDeviceBinding';
import { useStudioI18n } from './StudioI18nProvider';
import {
  BoltIcon,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  ExternalLinkIcon,
  HeadphonesWaveIcon,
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

async function playVirtualMicTestSignal(virtualOutputDeviceId: string, nativeMicName?: string): Promise<boolean> {
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') {
    return false;
  }
  let ctx: AudioContextWithSink | undefined;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const device = devices.find((item) => item.kind === 'audiooutput' && item.deviceId === virtualOutputDeviceId);
    if (!findMeetingPresetVirtualInput(device, devices, nativeMicName)) return false;
    const output = new AudioContext({ latencyHint: 'interactive' }) as AudioContextWithSink;
    ctx = output;
    if (!virtualOutputDeviceId || virtualOutputDeviceId === 'default' || typeof output.setSinkId !== 'function') {
      return false;
    }
    await output.setSinkId(virtualOutputDeviceId);
    if (output.state === 'suspended') {
      await output.resume();
    }

    const notes = [440, 554.37, 659.25];
    const now = output.currentTime + 0.05;
    notes.forEach((freq, idx) => {
      const osc = output.createOscillator();
      const gain = output.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = now + idx * 0.45;
      const end = start + 0.38;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      osc.connect(gain);
      gain.connect(output.destination);
      osc.start(start);
      osc.stop(end + 0.02);
    });

    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 1650);
    });
    return true;
  } catch {
    return false;
  } finally {
    await ctx?.close().catch(() => {});
  }
}

const presetGuidance = {
  discord: {
    name: 'Discord',
    path: ['사용자 설정 → 음성 및 비디오 → 입력 장치', 'User Settings → Voice & Video → Input Device'],
    advanced: ['음성이 끊기면 음성 처리 모드를 스튜디오로 설정하고 에코 제거와 자동 입력 감도를 확인하세요.', 'If audio cuts out, select Studio voice processing and check echo cancellation and automatic input sensitivity.'],
  },
  zoom: {
    name: 'Zoom',
    path: ['설정 → 오디오 → 마이크', 'Settings → Audio → Microphone'],
    advanced: ['번역 음성이 끊기면 마이크 테스트에서 입력을 확인하고 배경 소음 억제 수준을 조정하세요.', 'If translated audio cuts out, check the microphone test and adjust background noise suppression.'],
  },
  teams: {
    name: 'Microsoft Teams',
    path: ['설정 → 장치 → 마이크', 'Settings → Devices → Microphone'],
    advanced: ['번역 음성이 끊기면 노이즈 억제 수준을 낮춰 보세요.', 'If translated audio cuts out, try lowering noise suppression.'],
  },
} satisfies Record<MeetingPreset, { name: string; path: [string, string]; advanced: [string, string] }>;

const desktopPresets: MeetingPreset[] = ['discord', 'zoom', 'teams'];
const webPresets: MeetingPreset[] = ['teams', 'discord'];

export type DesktopPresetApplyResult = {
  ok: boolean;
  pending?: boolean;
  matchedAppName?: string;
  matchedPid?: number;
  virtualMicName?: string;
  outputDeviceId?: string;
  message?: string;
};

export function MeetingMicSetupModal({
  isElectron,
  hasVirtualMic,
  virtualMicOutputId,
  pairedMicName,
  sharedSourceLabel,
  runningApps,
  onSelectListenOnly,
  onApplyDesktopPreset,
  onRestoreDiscordPreset,
  onStartSimultaneous,
  onLaunchDesktopApp,
  onOpenAudioSettings,
  onClose,
}: {
  isElectron: boolean;
  hasVirtualMic: boolean;
  virtualMicOutputId: string;
  pairedMicName?: string;
  sharedSourceLabel?: string;
  runningApps?: CaptureTargetApp[];
  onSelectListenOnly: () => void;
  onApplyDesktopPreset?: (targetApp: MeetingPreset) => Promise<DesktopPresetApplyResult>;
  onRestoreDiscordPreset?: () => Promise<DesktopPresetApplyResult>;
  onStartSimultaneous: (preset?: MeetingPreset, matchedPid?: number) => void;
  onLaunchDesktopApp?: () => void;
  onOpenAudioSettings: () => void;
  onClose: () => Promise<boolean>;
}) {
  const { isKo } = useStudioI18n();
  const [selectedMode, setSelectedMode] = useState<MeetingPreset | null>(null);
  const [applying, setApplying] = useState(false);
  const [presetResult, setPresetResult] = useState<DesktopPresetApplyResult | null>(null);
  const [testingSignal, setTestingSignal] = useState(false);
  const [testSignalNotice, setTestSignalNotice] = useState('');
  const [copiedMicName, setCopiedMicName] = useState(false);
  const [dontAutoOpen, setDontAutoOpen] = useState(() => !shouldAutoOpenPostShareModal());
  const dialogRef = useRef<HTMLDialogElement>(null);
  const applyingRef = useRef(false);
  const testingRef = useRef(false);
  const selectionRef = useRef(0);
  const leavingRef = useRef(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    if (!isElectron || !window.electronAPI?.getDiscordVoicePresetStatus) return;
    let cancelled = false;
    void window.electronAPI.getDiscordVoicePresetStatus().then((result) => {
      if (!cancelled && selectionRef.current === 0 && result.pending) {
        setSelectedMode('discord');
        setPresetResult({ ok: false, pending: true, message: isKo
          ? 'Discord 설정 복원이 대기 중입니다. Discord를 열고 복원을 다시 시도해 주세요.'
          : 'Discord settings restoration is pending. Open Discord and retry restoration.' });
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [isElectron, isKo]);

  const preset = selectedMode ? presetGuidance[selectedMode] : null;
  const localeIndex = isKo ? 0 : 1;
  const resolvedOutputId = presetResult?.ok ? presetResult.outputDeviceId || virtualMicOutputId : virtualMicOutputId;
  const ready = Boolean(presetResult?.ok && presetResult.matchedAppName && presetResult.matchedPid && resolvedOutputId);
  const canStart = !applying && !testingSignal && (!isElectron || ready);
  const meetingMicName = (ready && presetResult?.virtualMicName) || pairedMicName || '';
  const isDiscordDesktop = isElectron && selectedMode === 'discord';
  const canTest = Boolean(resolvedOutputId) && (hasVirtualMic || ready) && (!isElectron || ready);
  const matchingAppVisible = selectedMode && findMeetingPresetApp(selectedMode, runningApps ?? []);
  const busy = applying || testingSignal || leaving;

  const leaveSetup = async (next?: () => void) => {
    if (applyingRef.current || testingRef.current || leavingRef.current) return;
    leavingRef.current = true;
    setLeaving(true);
    const restored = await onClose();
    if (restored) {
      next?.();
    } else {
      setPresetResult({
        ok: false,
        message: isKo
          ? '원래 마이크를 복원하지 못했습니다. 장치 연결을 확인한 뒤 다시 닫아 주세요.'
          : 'Could not restore your microphone. Check the device connection, then close setup again.',
      });
      leavingRef.current = false;
      setLeaving(false);
    }
  };
  const requestClose = () => { void leaveSetup(); };

  const handleChooseMeetingApp = async (target: MeetingPreset) => {
    if (applyingRef.current || testingRef.current || leavingRef.current) return;
    selectionRef.current += 1;
    setSelectedMode(target);
    setPresetResult(null);
    setTestSignalNotice('');
    setCopiedMicName(false);
    if (!isElectron || !onApplyDesktopPreset) return;

    applyingRef.current = true;
    setApplying(true);
    try {
      setPresetResult(await onApplyDesktopPreset(target));
    } catch {
      setPresetResult({
        ok: false,
        message: isKo ? '회의 오디오를 준비하지 못했습니다. 장치를 확인하고 다시 선택하세요.' : 'Could not prepare meeting audio. Check your devices and select the preset again.',
      });
    } finally {
      applyingRef.current = false;
      setApplying(false);
    }
  };

  const handleSendTestTone = async () => {
    if (!canTest || applyingRef.current || testingRef.current || leavingRef.current) return;
    testingRef.current = true;
    setTestingSignal(true);
    setTestSignalNotice('');
    try {
      const sent = await playVirtualMicTestSignal(resolvedOutputId, isElectron ? presetResult?.virtualMicName : undefined);
      setTestSignalNotice(sent
        ? (isKo ? '회의 앱의 마이크 입력 표시가 움직이는지 확인하세요.' : 'Check that the microphone meter moves in your meeting app.')
        : (isKo ? '가상 마이크에 테스트 신호를 보내지 못했습니다.' : 'Could not send a test tone to the virtual microphone.'));
    } finally {
      testingRef.current = false;
      setTestingSignal(false);
    }
  };

  const handleCopyMicName = async () => {
    const selection = selectionRef.current;
    try {
      await navigator.clipboard.writeText(meetingMicName);
      if (selectionRef.current === selection) setCopiedMicName(true);
    } catch {
      // The selectable device name remains available for manual copy.
    }
  };

  const handleStart = () => {
    if (!canStart) return;
    if (isElectron && selectedMode && presetResult?.matchedPid) {
      const pid = presetResult.matchedPid;
      void leaveSetup(() => onStartSimultaneous(selectedMode, pid));
    } else if (!isElectron) {
      void leaveSetup(() => onStartSimultaneous());
    }
  };

  const status = preset && isElectron
    ? applying
      ? (isKo ? `${preset.name} 오디오 준비 중…` : `Preparing ${preset.name} audio…`)
      : ready
        ? isDiscordDesktop
          ? (isKo ? 'Discord 입력 장치와 스튜디오 설정을 적용했습니다. 설정창을 닫아도 유지되며 TalkSync 종료 시 복원을 시도합니다.' : 'Discord input and Studio settings are applied. They remain active after closing setup; TalkSync attempts restoration on exit.')
          : (isKo ? `선택한 앱 · ${presetResult?.matchedAppName}. 이 설정창을 닫으면 Windows 기본 마이크를 복원합니다.` : `Selected app · ${presetResult?.matchedAppName}. Closing setup restores your Windows default microphone.`)
        : (presetResult?.ok === false && presetResult.message) || (isKo
          ? '회의 앱과 가상 마이크를 확인한 뒤 프리셋을 다시 선택하세요.'
          : 'Check your meeting app and virtual microphone, then select the preset again.')
    : '';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="meeting-mic-setup-title"
      className="ts-modal-panel m-auto w-[calc(100%_-_2rem)] max-w-xl max-h-[90vh] rounded-3xl p-0 backdrop:bg-black/45 backdrop:backdrop-blur-xs"
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div className="flex max-h-[90vh] flex-col">
        <header className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 id="meeting-mic-setup-title" className="text-base font-bold text-zinc-900">
              {isKo ? '회의 통역 설정' : 'Meeting Interpretation Setup'}
            </h2>
            {sharedSourceLabel && (
              <p className="truncate text-xs text-zinc-600 mt-1">{sharedSourceLabel}</p>
            )}
          </div>
          <button
            type="button"
            onClick={requestClose}
            disabled={busy}
            className="ts-btn ts-btn-surface w-8 h-8 rounded-xl text-zinc-500"
            aria-label={isKo ? '닫기' : 'Close'}
          >
            <CloseIcon size={15} />
          </button>
        </header>
        <div className="px-6 py-4 overflow-y-auto space-y-4">
          <button
            type="button"
            disabled={busy}
            onClick={() => void leaveSetup(onSelectListenOnly)}
            className="ts-btn ts-btn-surface justify-between w-full p-3.5 rounded-2xl border border-emerald-200/90 bg-emerald-50/40 hover:bg-emerald-50/80 text-left"
          >
            <span className="flex items-center gap-2 text-xs font-semibold">
              <HeadphonesWaveIcon size={18} />
              {isKo ? '듣기만 시작 · 마이크 설정 없이' : 'Start Listening Only · No microphone setup'}
            </span>
            <PlayIcon size={12} />
          </button>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(isElectron ? desktopPresets : webPresets).map((mode) => (
              <button
                key={mode}
                type="button"
                disabled={testingSignal}
                aria-disabled={applying || undefined}
                aria-pressed={selectedMode === mode}
                onClick={() => void handleChooseMeetingApp(mode)}
                className={`ts-btn justify-center px-3 py-2.5 rounded-xl border text-xs font-semibold ${
                  selectedMode === mode ? 'bg-indigo-50 border-indigo-400 text-indigo-800' : 'ts-btn-surface'
                }`}
              >
                {presetGuidance[mode].name}
              </button>
            ))}
          </div>

          <p role="status" aria-live="polite" aria-atomic="true" className={`text-xs empty:sr-only ${ready ? 'text-emerald-800' : 'text-zinc-700'}`}>
            {status}
          </p>

          {preset && (
            <section className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4 space-y-3">
              {isElectron && !applying && !ready && !matchingAppVisible && (
                <p className="text-xs text-zinc-700">
                  {isKo
                    ? `${preset.name} 데스크톱 앱을 연 뒤 프리셋을 다시 선택하세요.`
                    : `Open the ${preset.name} desktop app, then select the preset again.`}
                </p>
              )}
              <div className="space-y-1.5">
                <p className="text-xs text-zinc-700">
                  {isDiscordDesktop
                    ? (ready
                      ? (isKo ? 'Discord에서 입력 표시가 움직이는지 확인하세요.' : 'Check the input meter in Discord.')
                      : (isKo ? '자동 설정을 완료하지 못하면 Discord 음성 설정에서 입력 장치와 스튜디오를 확인하세요.' : 'If automatic setup fails, check the input device and Studio profile in Discord voice settings.'))
                    : isElectron
                      ? (isKo
                        ? `${preset.name}이 시스템 기본 마이크를 사용하면 자동으로 전환됩니다. ${preset.path[localeIndex]}에서 입력 표시를 확인하세요.`
                        : `When ${preset.name} uses the system default microphone, it follows the switch automatically. Check the meter in ${preset.path[localeIndex]}.`)
                      : (isKo
                        ? '웹에서는 Windows 기본 마이크를 그대로 사용합니다. 마이크 자동 전환과 복원은 데스크톱 앱에서 이용하세요.'
                        : 'The web app leaves your Windows default microphone in place. Use the desktop app for automatic switching and restoration.')}
                </p>
                {isDiscordDesktop && !ready && meetingMicName && (hasVirtualMic || ready) && (
                  <p className="text-xs text-zinc-700">
                    {isKo
                      ? '입력 장치에서 아래 가상 마이크를 선택하세요. 시스템 기본값이 이미 이 마이크를 사용 중이면 기본값을 유지해도 됩니다.'
                      : 'Under Input Device, select the virtual microphone below. If System Default already uses this microphone, you can keep it selected.'}
                  </p>
                )}
                {meetingMicName && (hasVirtualMic || ready) ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-2">
                    <span className="select-all break-words min-w-0 text-xs font-semibold text-zinc-900">{meetingMicName}</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyMicName()}
                      className="ts-btn ts-btn-surface shrink-0 px-2 py-1 rounded-lg text-[11px]"
                    >
                      {copiedMicName ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                      {copiedMicName ? (isKo ? '복사됨' : 'Copied') : (isKo ? '이름 복사' : 'Copy name')}
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-zinc-600">
                    {isDiscordDesktop
                      ? (isKo
                        ? '선택할 가상 마이크가 확인되지 않았습니다. TalkSync 오디오 설정에서 가상 장치를 확인한 뒤 Discord 프리셋을 다시 선택하세요.'
                        : 'No virtual microphone is available to select. Check the virtual device in TalkSync Audio Settings, then select the Discord preset again.')
                      : (isKo ? '감지된 가상 마이크가 없습니다.' : 'No virtual microphone detected.')}
                  </p>
                )}
              </div>

              {presetResult?.pending && onRestoreDiscordPreset && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    if (applyingRef.current || testingRef.current || leavingRef.current) return;
                    applyingRef.current = true;
                    setApplying(true);
                    try {
                      const result = await onRestoreDiscordPreset();
                      setPresetResult(result.ok
                        ? { ok: false, message: isKo ? 'Discord 설정을 복원했습니다. 프리셋을 다시 선택할 수 있습니다.' : 'Discord settings restored. You can select a preset again.' }
                        : result);
                    } finally {
                      applyingRef.current = false;
                      setApplying(false);
                    }
                  }}
                  className="ts-btn ts-btn-surface px-3 py-1.5 rounded-lg text-xs font-semibold"
                >
                  {isKo ? 'Discord 설정 복원 다시 시도' : 'Retry Discord settings restoration'}
                </button>
              )}

              <details key={selectedMode} className="rounded-lg border border-zinc-200 bg-white px-3 py-2">
                <summary className="cursor-pointer text-xs font-semibold text-zinc-700">
                  {isKo ? '수동·고급 설정' : 'Manual and Advanced Settings'}
                </summary>
                <div className="mt-2 space-y-2">
                  {!isDiscordDesktop && (
                    <>
                      <p className="text-xs text-zinc-600">
                        {isKo
                          ? `${preset.name}에서 장치나 음성 처리를 직접 변경하면 그 선택은 종료 후에도 유지됩니다. 변경 전 선택을 확인하고 회의가 끝나면 같은 설정에서 되돌리세요.`
                          : `Changes you make to devices or voice processing inside ${preset.name} persist after closing TalkSync. Note the current settings so you can select them again after the call.`}
                      </p>
                      <p className="text-xs text-zinc-600">{preset.advanced[localeIndex]}</p>
                    </>
                  )}
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void leaveSetup(onOpenAudioSettings)}
                      className="ts-btn ts-btn-surface px-2.5 py-1.5 rounded-lg text-xs"
                    >
                      <SettingsGearIcon size={12} />
                      {isKo ? '오디오 설정 열기' : 'Open Audio Settings'}
                    </button>
                    {canTest && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSendTestTone()}
                        className="ts-btn ts-btn-surface px-2.5 py-1.5 rounded-lg text-xs"
                      >
                        <VolumeUpIcon size={12} />
                        {testingSignal ? (isKo ? '신호 전송 중…' : 'Sending tone…') : (isKo ? '테스트 신호 보내기' : 'Send Test Tone')}
                      </button>
                    )}
                  </div>
                  <p role="status" aria-live="polite" className="text-xs text-zinc-700">{testSignalNotice}</p>
                </div>
              </details>

              <div className="flex justify-end gap-2 flex-wrap">
                {!isElectron && onLaunchDesktopApp && (
                  <button
                    type="button"
                    onClick={onLaunchDesktopApp}
                    className="ts-btn ts-btn-tinted-indigo px-3 py-2 rounded-xl text-xs font-semibold"
                  >
                    <ExternalLinkIcon size={12} />
                    {isKo ? '데스크톱 앱에서 설정' : 'Set Up in Desktop App'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={!canStart || leaving}
                  onClick={handleStart}
                  className="ts-btn ts-btn-primary px-4 py-2 rounded-xl text-xs font-semibold"
                >
                  <BoltIcon size={13} />
                  {isKo ? '듣기 + 말하기 시작' : 'Start Listen + Speak'}
                </button>
              </div>
            </section>
          )}
        </div>
        <footer className="px-6 py-3 border-t border-zinc-100 bg-zinc-50/70">
          <label className="inline-flex items-center gap-2 text-xs text-zinc-600 cursor-pointer">
            <input
              type="checkbox"
              checked={dontAutoOpen}
              onChange={(event) => {
                setDontAutoOpen(event.target.checked);
                setAutoOpenPostShareModalHidden(event.target.checked);
              }}
              className="rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500"
            />
            {isKo ? '다음부터 탭 공유 후 자동으로 열지 않기' : 'Do not auto-open after tab sharing'}
          </label>
        </footer>
      </div>
    </dialog>
  );
}
