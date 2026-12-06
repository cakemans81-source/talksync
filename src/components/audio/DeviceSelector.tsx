'use client';

import { type AudioDevice } from '@/hooks/useAudioRouter';
import { isVirtualAudioDevice } from '@/lib/audioDeviceBinding';
import { AlertIcon } from '@/components/studio/StudioIcons';
import { useStudioI18n } from '@/components/studio/StudioI18nProvider';

type Props = {
  label: string;
  devices: AudioDevice[];
  value: string;
  onChange: (deviceId: string) => void;
  hint?: string;
  requiresCable?: boolean;
};

export function DeviceSelector({ label, devices, value, onChange, hint, requiresCable }: Props) {
  const { isKo } = useStudioI18n();
  const cableDetected = devices.some(isVirtualAudioDevice);
  const showCableGuide = requiresCable && !cableDetected;

  return (
    <div className="flex flex-col gap-1">
      <label className="text-xs font-medium text-zinc-500">{label}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="ts-select text-sm rounded-xl px-3 py-2 text-zinc-800 font-medium"
      >
        <option value="default">{isKo ? '기본 장치' : 'Default Device'}</option>
        {devices.map((d) => (
          <option key={d.deviceId} value={d.deviceId}>
            {d.label}
          </option>
        ))}
      </select>
      {hint && <p className="text-xs text-zinc-400">{hint}</p>}
      {showCableGuide && (
        <div className="mt-1 flex items-start gap-2 px-3 py-2.5 bg-amber-50 border border-amber-200 rounded-xl">
          <AlertIcon size={15} className="text-amber-600 mt-0.5" />
          <div className="text-xs text-amber-700 leading-relaxed">
            <p className="font-medium mb-0.5">
              {isKo ? '가상 오디오 드라이버 미설치' : 'Virtual audio driver not installed'}
            </p>
            <p>
              {isKo
                ? 'Discord/Teams 마이크 송출에는 TalkSync 전용 가상 오디오 드라이버(출시 예정)가 필요해요. 상대방 음성 수신 통역(Rx)은 드라이버 없이 바로 사용할 수 있습니다.'
                : 'Sending translated voice directly into Discord/Teams requires the TalkSync Virtual Audio Driver (coming soon). Listening/receiving translation (Rx) works immediately without a driver.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
