'use client';

import { useState, type ReactNode } from 'react';
import type { AutoAudioResult } from '@/hooks/useAutoAudioSetup';
import { DeviceBadge } from './DeviceBadge';
import { useStudioI18n } from './StudioI18nProvider';
import {
  AlertIcon,
  CheckCircleIcon,
  HeadphonesIcon,
  RadioIcon,
  RefreshIcon,
  VolumeUpIcon,
} from './StudioIcons';

// ── 오디오 자동 설정 패널 (scanning / ready / manual-review / no-cable·error) ──
// manualSelectors: <ManualDeviceSelectors /> — ready 고급 설정과 manual-review에서 공용
export function AudioSetupPanel({
  autoAudio, manualSelectors,
}: {
  autoAudio: AutoAudioResult;
  manualSelectors: ReactNode;
}) {
  const { isKo } = useStudioI18n();
  const [showAdvancedDevices, setShowAdvancedDevices] = useState(false);

  return (
    <div className="flex-1">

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
              {isKo ? 'TalkSync 전용 오디오 라우팅 자동 설정 완료' : 'TalkSync Audio Routing Ready'}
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
      {(autoAudio.state === 'no-cable' || autoAudio.state === 'error') && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2.5 py-2.5 px-4 bg-amber-50 border border-amber-200 rounded-2xl">
            <AlertIcon size={16} className="text-amber-600" />
            <div className="flex-1">
              <p className="text-sm font-medium text-amber-800">
                {isKo ? '가상 오디오 드라이버 설치가 필요합니다' : 'Virtual Audio Driver Required for Outbound'}
              </p>
              <p className="text-[11px] text-amber-600 mt-0.5">
                {isKo
                  ? 'Discord/Teams로 번역 음성을 전달하려면 TalkSync 전용 가상 오디오 드라이버가 필요해요 (상대방 음성 통역 Rx는 드라이버 없이 바로 사용 가능)'
                  : 'Sending translated audio to Discord/Teams requires the TalkSync Virtual Driver. Receiving translation (Rx) works without any driver.'}
              </p>
            </div>
            <div className="flex gap-2 shrink-0">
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
