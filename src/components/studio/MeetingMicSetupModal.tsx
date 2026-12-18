'use client';

import { useEffect, useRef, useState } from 'react';
import type { CaptureTargetApp } from '@/lib/appAudioCapture';
import { findMeetingPresetApp, meetingPresets, type MeetingPreset } from '@/lib/meetingPreset';
import { findMeetingPresetVirtualInput } from '@/lib/audioDeviceBinding';
import { useStudioI18n } from './StudioI18nProvider';
import { MeetingAppIcon } from './DesktopMeetingAppPicker';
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
    profile: ['스튜디오', 'Studio'],
    path: ['사용자 설정 → 음성 및 비디오 → 입력 장치', 'User Settings → Voice & Video → Input Device'],
    advanced: ['음성이 끊기면 음성 처리 모드를 스튜디오로 설정하고 에코 제거와 자동 입력 감도를 확인하세요.', 'If audio cuts out, select Studio voice processing and check echo cancellation and automatic input sensitivity.'],
  },
  zoom: {
    name: 'Zoom',
    profile: ['뮤지션용 원음', 'Original sound for musicians'],
    path: ['설정 → 오디오 → 마이크', 'Settings → Audio → Microphone'],
    advanced: ['번역 음성이 끊기면 마이크 테스트에서 입력을 확인하고 배경 소음 억제 수준을 조정하세요.', 'If translated audio cuts out, check the microphone test and adjust background noise suppression.'],
  },
  teams: {
    name: 'Microsoft Teams',
    profile: ['소음 억제 끔', 'Noise suppression off'],
    path: ['설정 → 장치 → 마이크', 'Settings → Devices → Microphone'],
    advanced: ['말하기는 CABLE-A 또는 기본 CABLE을 사용합니다. B가 설치되어 있으면 듣기 시작 시 Teams 스피커가 CABLE-B로 바뀝니다.', 'Speaking uses CABLE-A or CABLE. Listening switches the Teams speaker to CABLE-B if installed.'],
  },
} satisfies Record<MeetingPreset, { name: string; profile: [string, string]; path: [string, string]; advanced: [string, string] }>;

export type DesktopPresetApplyResult = {
  ok: boolean;
  pending?: boolean;
  recoveryMode?: MeetingPreset;
  matchedAppName?: string;
  matchedPid?: number;
  matchedCreationTime?: string;
  virtualMicName?: string;
  outputDeviceId?: string;
  message?: string;
};

export function MeetingMicSetupModal({
  isElectron,
  audioDevicesLoading,
  hasVirtualMic,
  virtualMicOutputId,
  pairedMicName,
  sharedSourceLabel,
  runningApps,
  selectedApp,
  onSelectListenOnly,
  onApplyDesktopPreset,
  onRestoreMeetingPreset,
  onStartSimultaneous,
  onLaunchDesktopApp,
  onOpenAudioSettings,
  onClose,
}: {
  isElectron: boolean;
  audioDevicesLoading: boolean;
  hasVirtualMic: boolean;
  virtualMicOutputId: string;
  pairedMicName?: string;
  sharedSourceLabel?: string;
  runningApps?: CaptureTargetApp[];
  selectedApp?: CaptureTargetApp | null;
  onSelectListenOnly: () => void;
  onApplyDesktopPreset?: (targetApp: MeetingPreset) => Promise<DesktopPresetApplyResult>;
  onRestoreMeetingPreset?: (mode: MeetingPreset) => Promise<DesktopPresetApplyResult>;
  onStartSimultaneous: (preset?: MeetingPreset, matchedApp?: { pid: number; creationTime: string }) => void;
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
    const getStatus = window.electronAPI?.getMeetingVoicePresetStatus;
    if (!isElectron || !getStatus) return;
    let cancelled = false;
    void Promise.all(meetingPresets.map(async (mode) => {
      const status = await getStatus(mode);
      return status.pending ? mode : null;
    })).then((modes) => {
      const mode = modes.find((candidate) => candidate !== null);
      if (!mode || cancelled || selectionRef.current !== 0) return;
      setSelectedMode(mode);
      const name = presetGuidance[mode].name;
      setPresetResult({ ok: false, pending: true, recoveryMode: mode, message: isKo
        ? `${name}을 열고 원래 설정 복원을 다시 시도해 주세요.`
        : `Open ${name} and retry settings restoration.` });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [isElectron, isKo]);

  const preset = selectedMode ? presetGuidance[selectedMode] : null;
  const localeIndex = isKo ? 0 : 1;
  const resolvedOutputId = presetResult?.ok ? presetResult.outputDeviceId || virtualMicOutputId : virtualMicOutputId;
  const ready = Boolean(presetResult?.ok && presetResult.matchedAppName && presetResult.matchedPid && resolvedOutputId);
  const sourceMatchesPreset = selectedApp !== null && selectedApp !== undefined &&
    selectedApp.pid === presetResult?.matchedPid && selectedApp.creationTime === presetResult?.matchedCreationTime;
  const canStart = !applying && !testingSignal && (!isElectron || (ready && sourceMatchesPreset));
  const meetingMicName = (ready && presetResult?.virtualMicName) || pairedMicName || '';
  const recoveryMode = presetResult?.recoveryMode ?? selectedMode;
  const canTest = Boolean(resolvedOutputId) && (hasVirtualMic || ready) && (!isElectron || ready);
  const matchingAppVisible = selectedMode && findMeetingPresetApp(selectedMode, runningApps ?? []);
  const busy = applying || testingSignal || leaving;
  const checkingPresetAudio = isElectron && audioDevicesLoading;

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
    if (checkingPresetAudio || applyingRef.current || testingRef.current || leavingRef.current) return;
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
        message: isKo ? '앱 오디오를 준비하지 못했습니다. 장치를 확인하고 다시 선택하세요.' : 'Could not prepare app audio. Check your devices and select the preset again.',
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
        ? (isKo ? '선택한 앱에서 마이크 입력 표시가 움직이는지 확인하세요.' : 'Check that the microphone meter moves in the selected app.')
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
    if (isElectron && selectedMode && presetResult?.matchedPid && presetResult.matchedCreationTime) {
      const matchedApp = { pid: presetResult.matchedPid, creationTime: presetResult.matchedCreationTime };
      void leaveSetup(() => onStartSimultaneous(selectedMode, matchedApp));
    } else if (!isElectron) {
      void leaveSetup(() => onStartSimultaneous());
    }
  };

  const status = checkingPresetAudio && !applying && !presetResult
    ? (isKo ? '오디오 장치를 확인하는 중입니다. 잠시 기다려 주세요.' : 'Checking audio devices. Please wait.')
    : preset && isElectron
    ? applying
      ? (isKo ? `${preset.name} 오디오 준비 중…` : `Preparing ${preset.name} audio…`)
      : ready
        ? (isKo
          ? `${preset.name}에 가상 마이크와 ‘${preset.profile[0]}’ 설정을 적용했습니다. TalkSync를 종료하면 원래 설정으로 복원합니다.`
          : `Applied the virtual microphone and ${preset.profile[1]} in ${preset.name}. TalkSync restores the previous settings on exit.`)
        : (presetResult?.ok === false && presetResult.message) || (isKo
          ? '선택한 앱과 가상 마이크를 확인한 뒤 프리셋을 다시 선택하세요.'
          : 'Check the selected app and virtual microphone, then select the preset again.')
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
              {isKo ? '앱 음성 설정' : 'App audio settings'}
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

          <div className="grid grid-cols-3 gap-2">
            {meetingPresets.map((mode) => (
              <button
                key={mode}
                type="button"
                disabled={testingSignal || checkingPresetAudio}
                aria-disabled={applying || undefined}
                aria-pressed={selectedMode === mode}
                onClick={() => void handleChooseMeetingApp(mode)}
                className={`ts-btn min-w-0 flex-col justify-center gap-1.5 px-1.5 py-3 rounded-xl border text-xs font-semibold ${
                  selectedMode === mode ? 'bg-indigo-50 border-indigo-400 text-indigo-800' : 'ts-btn-surface'
                }`}
              >
                <MeetingAppIcon icon={mode} />
                <span>{mode === 'teams' ? 'Teams' : presetGuidance[mode].name}</span>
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
                  {isElectron
                      ? (isKo ? `${preset.path[0]}에서 입력 표시를 확인하세요.` : `Check the input meter in ${preset.path[1]}.`)
                      : (isKo
                        ? '웹에서는 Windows 기본 마이크를 그대로 사용합니다. 마이크 자동 전환과 복원은 데스크톱 앱에서 이용하세요.'
                        : 'The web app leaves your Windows default microphone in place. Use the desktop app for automatic switching and restoration.')}
                </p>
                {isElectron && !ready && meetingMicName && hasVirtualMic && (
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
                    {isElectron
                      ? (isKo ? 'TalkSync 오디오 설정에서 송출 장치를 확인한 뒤 다시 선택하세요.' : 'Check the output device in TalkSync Audio Settings and try again.')
                      : (isKo ? '감지된 가상 마이크가 없습니다.' : 'No virtual microphone detected.')}
                  </p>
                )}
              </div>

              {presetResult?.pending && recoveryMode && onRestoreMeetingPreset && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    if (applyingRef.current || testingRef.current || leavingRef.current) return;
                    applyingRef.current = true;
                    setApplying(true);
                    try {
                      const result = await onRestoreMeetingPreset(recoveryMode);
                      setPresetResult(result.ok
                        ? { ok: false, message: isKo ? '원래 설정을 복원했습니다. 프리셋을 다시 선택할 수 있습니다.' : 'Settings restored. You can select a preset again.' }
                        : result);
                    } finally {
                      applyingRef.current = false;
                      setApplying(false);
                    }
                  }}
                  className="ts-btn ts-btn-surface px-3 py-1.5 rounded-lg text-xs font-semibold"
                >
                  {isKo ? `${presetGuidance[recoveryMode].name} 설정 복원 다시 시도` : `Retry ${presetGuidance[recoveryMode].name} settings restoration`}
                </button>
              )}

              <details key={selectedMode} className="rounded-lg border border-zinc-200 bg-white px-3 py-2">
                <summary className="cursor-pointer text-xs font-semibold text-zinc-700">
                  {isKo ? '수동·고급 설정' : 'Manual and Advanced Settings'}
                </summary>
                <div className="mt-2 space-y-2">
                  {!isElectron && (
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

              {isElectron && ready && !sourceMatchesPreset && (
                <p className="text-xs text-zinc-700">
                  {isKo
                    ? `스튜디오의 ‘통역할 앱’에서 ${preset.name}을 선택해 주세요.`
                    : `Select ${preset.name} under ‘App to interpret’ in the studio.`}
                </p>
              )}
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
        <footer className="px-6 py-3 border-t border-zinc-100 bg-zinc-50/70 flex justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={requestClose}
            className="ts-btn ts-btn-surface px-3.5 py-1.5 rounded-xl text-xs font-medium"
          >
            {isKo ? '닫기' : 'Close'}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
