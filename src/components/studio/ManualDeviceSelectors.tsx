'use client';

import type { AudioDevice } from '@/hooks/useAudioRouter';
import { DeviceSelector } from '@/components/audio/DeviceSelector';
import { useStudioI18n } from './StudioI18nProvider';

// ── 수동 장치 선택 (마이크 입력 / 가상 마이크 출력 / 이어폰 출력) ──
// 'ready' 고급 설정과 'manual-review' 양쪽에서 공용
export function ManualDeviceSelectors({
  inputs, outputs,
  micDeviceId, virtualMicDeviceId, earphoneDeviceId,
  onMicChange, onVirtualMicChange, onEarphoneChange,
}: {
  inputs: AudioDevice[];
  outputs: AudioDevice[];
  micDeviceId: string;
  virtualMicDeviceId: string;
  earphoneDeviceId: string;
  onMicChange: (id: string) => void;
  onVirtualMicChange: (id: string) => void;
  onEarphoneChange: (id: string) => void;
}) {
  const { isKo } = useStudioI18n();
  return (
    <div className="flex gap-3 flex-wrap pt-1 pl-1">
      <DeviceSelector
        label={isKo ? '마이크 입력' : 'Microphone Input'}
        devices={inputs}
        value={micDeviceId}
        onChange={onMicChange}
      />
      <DeviceSelector
        label={isKo ? '가상 마이크 출력' : 'Virtual Mic Output'}
        devices={outputs}
        value={virtualMicDeviceId}
        onChange={onVirtualMicChange}
        requiresCable
      />
      <DeviceSelector
        label={isKo ? '이어폰 출력' : 'Earphone Output'}
        devices={outputs}
        value={earphoneDeviceId}
        onChange={onEarphoneChange}
      />
    </div>
  );
}
