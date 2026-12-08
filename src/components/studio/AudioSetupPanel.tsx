'use client';

import { useEffect, useState, type ReactNode } from 'react';
import type { AutoAudioResult } from '@/hooks/useAutoAudioSetup';
import type { VirtualDriverStatus } from '@/types/electron';
import { DeviceBadge } from './DeviceBadge';
import { useStudioI18n } from './StudioI18nProvider';
import {
  AlertIcon,
  CheckCircleIcon,
  HeadphonesIcon,
  RadioIcon,
  RefreshIcon,
  TactileSwitch,
  VolumeUpIcon,
} from './StudioIcons';

// ── 오디오 자동 설정 패널 (scanning / ready / manual-review / no-cable·error) ──
// manualSelectors: <ManualDeviceSelectors /> — ready 고급 설정과 manual-review에서 공용
export function AudioSetupPanel({
  autoAudio, manualSelectors, onRequestMicDeviceLabels,
}: {
  autoAudio: AutoAudioResult;
  manualSelectors: ReactNode;
  onRequestMicDeviceLabels?: () => void;
}) {
  const { isKo } = useStudioI18n();
  const [showAdvancedDevices, setShowAdvancedDevices] = useState(false);
  const [driverStatus, setDriverStatus] = useState<VirtualDriverStatus | null>(null);
  const [installingDriver, setInstallingDriver] = useState(false);
  const [installMessage, setInstallMessage] = useState<string | null>(null);

  const missingCable = autoAudio.state === 'no-cable' || autoAudio.state === 'error';

  useEffect(() => {
    if (!missingCable) return;
    const getStatus = window.electronAPI?.getVirtualDriverStatus;
    if (!getStatus) return;

    let cancelled = false;
    void getStatus()
      .then((status) => {
        if (!cancelled) {
          setDriverStatus(status);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [missingCable]);

  const handleInstallDriver = async () => {
    const installFn = window.electronAPI?.installVirtualDriver;
    if (!installFn || installingDriver) return;
    setInstallingDriver(true);
    setInstallMessage(null);
    try {
      const res = await installFn();
      if (res.status) {
        setDriverStatus(res.status);
      }
      if (res.ok) {
        setInstallMessage(
          res.needReboot
            ? isKo
              ? '드라이버를 설치했습니다. 장치가 보이지 않으면 Windows를 다시 시작해 주세요.'
              : 'Driver installed. Please reboot Windows if the virtual mic does not appear yet.'
            : isKo
              ? 'TalkSync 가상 마이크 설치가 완료되었습니다. 장치를 다시 스캔합니다.'
              : 'TalkSync Virtual Microphone installed. Rescanning devices...'
        );
        window.setTimeout(() => {
          autoAudio.rescan();
        }, 600);
      } else {
        setInstallMessage(
          res.reason ||
            (isKo ? '드라이버 설치에 실패했습니다.' : 'Driver installation failed.')
        );
      }
    } catch (err) {
      setInstallMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setInstallingDriver(false);
    }
  };

  return (
    <div className="flex-1">
      {onRequestMicDeviceLabels && !autoAudio.hasNamedMic && (
        <button
          type="button"
          onClick={onRequestMicDeviceLabels}
          disabled={autoAudio.state === 'scanning'}
          className="ts-btn ts-btn-surface mb-2 rounded-lg px-3 py-1.5 text-xs font-semibold"
        >
          {isKo ? '마이크 권한으로 장치 이름 확인' : 'Allow microphone access to see device names'}
        </button>
      )}

      {/* 스캔 중 */}
      {autoAudio.state === 'scanning' && (
        <div className="flex items-center gap-2.5 py-2.5 px-4 bg-zinc-50 border border-zinc-200 rounded-2xl">
          <svg className="animate-spin w-4 h-4 text-zinc-400" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
          </svg>
          <span className="text-sm text-zinc-500">
            {isKo ? '오디오 장치 스캔 중...' : 'Scanning audio devices...'}
          </span>
        </div>
      )}

      {/* 자동 설정 완료 */}
      {autoAudio.state === 'ready' && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2.5 py-2.5 px-4 bg-emerald-50 border border-emerald-200 rounded-2xl">
            <CheckCircleIcon size={16} className="text-emerald-600" />
            <span className="text-sm font-medium text-emerald-700">
              {autoAudio.bindingMode === 'verified-vbcable'
                ? isKo
                  ? '가상 오디오(VB-Cable) 자동 인식 및 스피커·마이크 자동 설정 완료'
                  : 'VB-Cable Auto-Detected & Speaker/Mic Routing Ready'
                : isKo
                  ? 'TalkSync 전용 오디오 라우팅 자동 설정 완료'
                  : 'TalkSync Audio Routing Ready'}
            </span>
            <button
              type="button"
              onClick={() => setShowAdvancedDevices((v) => !v)}
              className="ts-btn ts-btn-surface ml-auto px-2.5 py-1 rounded-lg text-[11px] font-semibold"
            >
              {showAdvancedDevices ? (isKo ? '접기' : 'Collapse') : isKo ? '고급 설정' : 'Advanced'}
            </button>
          </div>

          {/* 장치 뱃지 */}
          <div className="flex gap-2 flex-wrap px-1">
            <DeviceBadge icon={<HeadphonesIcon size={12} />} label={isKo ? '입력' : 'Input'} value={autoAudio.labels.mic} />
            <DeviceBadge icon={<RadioIcon size={12} />} label={isKo ? '송출' : 'Output'} value={autoAudio.labels.virtualMic} />
            <DeviceBadge icon={<VolumeUpIcon size={12} />} label={isKo ? '이어폰' : 'Earphone'} value={autoAudio.labels.earphone} />
          </div>

          {/* Windows 기본 스피커·마이크 자동 복구/전환 가드 */}
          {autoAudio.routingStatus?.supported && (
            <div className="flex items-start justify-between gap-3 px-3 py-2 rounded-xl bg-zinc-50 border border-zinc-200/80 flex-wrap">
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-[11px] font-medium text-zinc-700 leading-relaxed">
                  {isKo
                    ? '스피커 설정을 바꿀 필요 없이 통역 중에는 원본음+번역음이 위 이어폰/스피커로 함께 출력되며, 중지·종료 시 원래 스피커·마이크로 자동 복구됩니다.'
                    : 'No manual speaker changes needed — original and translated audio play together on your speaker/earphone and automatically revert when stopped or closed.'}
                </p>
                {autoAudio.routingStatus.speakerWasHealed && (
                  <p className="text-[11px] text-emerald-700 font-medium">
                    {isKo
                      ? `✓ 가상 케이블에 빼앗긴 기본 스피커를 '${autoAudio.labels.earphone}'(으)로 자동 복구했습니다.`
                      : `✓ Restored hijacked Windows default speaker to '${autoAudio.labels.earphone}'.`}
                  </p>
                )}
              </div>
              <TactileSwitch
                checked={autoAudio.routingStatus.autoManageEnabled}
                onChange={(enabled) => void autoAudio.setAutoManageRouting(enabled)}
                label={isKo ? '종료 시 원래 스피커·마이크 자동 원복' : 'Auto-restore Speaker & Mic on Stop/Exit'}
                accent="emerald"
              />
            </div>
          )}

          {/* 고급 설정 (수동 오버라이드) */}
          {showAdvancedDevices && manualSelectors}
        </div>
      )}

      {/* fallback 감지 — 자동 바인딩 금지 */}
      {autoAudio.state === 'manual-review' && (
        <div className="flex flex-col gap-2">
          <div className="flex items-start gap-2.5 py-2.5 px-4 bg-amber-50 border border-amber-200 rounded-2xl">
            <AlertIcon size={16} className="text-amber-600 mt-0.5" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-amber-800">
                {isKo ? '가상 오디오 장치 수동 확인 필요' : 'Manual Virtual Audio Check Required'}
              </p>
              <p className="text-[11px] text-amber-600 mt-0.5 leading-relaxed">
                {autoAudio.bindingMode === 'legacy-talksync'
                  ? isKo
                    ? 'TalkSync legacy label은 감지됐지만 Speaker(Rx) / Microphone(Tx) 방향이 명확하지 않아요.'
                    : 'A legacy TalkSync label was detected, but Speaker (Rx) / Microphone (Tx) directions are ambiguous.'
                  : isKo
                    ? '일반 virtual/cable 장치는 자동 선택하지 않습니다. 아래 장치를 직접 확인해 주세요.'
                    : 'Generic virtual/cable devices are not auto-selected. Please verify the devices below.'}
              </p>
              {autoAudio.warnings.map((warning) => (
                <p key={warning} className="text-[11px] text-amber-700 mt-1 leading-relaxed">
                  {warning}
                </p>
              ))}
            </div>
            <button
              type="button"
              onClick={autoAudio.rescan}
              className="ts-btn ts-btn-surface text-xs px-3 py-1.5 rounded-lg font-semibold shrink-0"
            >
              <RefreshIcon size={12} />
              <span>{isKo ? '재검사' : 'Rescan'}</span>
            </button>
          </div>

          <div className="flex gap-2 flex-wrap px-1">
            <DeviceBadge icon={<HeadphonesIcon size={12} />} label={isKo ? '입력' : 'Input'} value={autoAudio.labels.mic} />
            <DeviceBadge icon={<RadioIcon size={12} />} label={isKo ? '송출 후보' : 'Candidate Out'} value={autoAudio.labels.virtualMic} />
            <DeviceBadge icon={<VolumeUpIcon size={12} />} label={isKo ? '이어폰' : 'Earphone'} value={autoAudio.labels.earphone} />
          </div>

          {manualSelectors}
        </div>
      )}

      {/* 가상 케이블 없음 */}
      {missingCable && (
        <div className="flex flex-col gap-2">
          <div className="flex items-start gap-2.5 py-2.5 px-4 bg-amber-50 border border-amber-200 rounded-2xl flex-wrap">
            <AlertIcon size={16} className="text-amber-600 mt-0.5" />
            <div className="flex-1 min-w-[200px]">
              <p className="text-sm font-medium text-amber-800">
                {driverStatus?.problemCode === 52
                  ? isKo
                    ? '가상 오디오 드라이버 서명 차단(코드 52)'
                    : 'Virtual Driver Signature Blocked (Code 52)'
                  : isKo
                    ? '가상 오디오 드라이버 설치가 필요합니다'
                    : 'Virtual Audio Driver Required for Outbound'}
              </p>
              <p className="text-[11px] text-amber-600 mt-0.5 leading-relaxed">
                {driverStatus?.problemCode === 52
                  ? isKo
                    ? 'Windows가 서명을 신뢰하지 않아 장치가 중지되었습니다. Microsoft Attestation 서명 드라이버로 업데이트해야 합니다.'
                    : 'Windows stopped the device due to signature trust (Code 52). Please update with a Microsoft Attestation-signed driver.'
                  : isKo
                    ? 'Discord/Teams로 번역 음성을 전달하려면 TalkSync 전용 가상 오디오 드라이버가 필요해요 (상대방 음성 통역 Rx는 드라이버 없이 바로 사용 가능)'
                    : 'Sending translated audio to Discord/Teams requires the TalkSync Virtual Driver. Receiving translation (Rx) works without any driver.'}
              </p>
              {driverStatus && !driverStatus.packageReady && (
                <p className="text-[11px] text-amber-700/90 mt-1">
                  {isKo
                    ? '이 앱 빌드에 동봉된 서명 드라이버가 아직 없습니다. 서명 완료 패키지를 설치한 뒤 재검사해 주세요.'
                    : 'Signed virtual driver package is not bundled in this build yet. Install the signed driver package and click Rescan.'}
                </p>
              )}
              {installMessage && (
                <p className="text-[11px] font-medium text-amber-900 mt-1">
                  {installMessage}
                </p>
              )}
            </div>
            <div className="flex gap-2 shrink-0">
              {driverStatus?.packageReady && driverStatus?.packageTrusted && (
                <button
                  type="button"
                  disabled={installingDriver}
                  onClick={() => void handleInstallDriver()}
                  className="ts-btn ts-btn-violet text-xs px-3 py-1.5 rounded-lg font-semibold disabled:opacity-60"
                >
                  {installingDriver ? (
                    <span className="w-3 h-3 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                  ) : (
                    <RadioIcon size={12} />
                  )}
                  <span>
                    {installingDriver
                      ? isKo
                        ? '설치 중...'
                        : 'Installing...'
                      : isKo
                        ? '가상 마이크 원클릭 설치'
                        : 'Install Virtual Mic'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={autoAudio.rescan}
                className="ts-btn ts-btn-surface text-xs px-3 py-1.5 rounded-lg font-semibold"
              >
                <RefreshIcon size={12} />
                <span>{isKo ? '재검사' : 'Rescan'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
