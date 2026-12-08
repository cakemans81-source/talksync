'use client';

import {
  AlertIcon,
  VolumeLowIcon,
  VolumeOffIcon,
} from '@/components/studio/StudioIcons';
import { useStudioI18n } from '@/components/studio/StudioI18nProvider';

export function SourceVolumeControlBar({
  volumePercent,
  muted,
  accent,
  embedded = false,
  disabled = false,
  unsupportedHint,
  onToggleMute,
  onChangeVolume,
}: {
  volumePercent: number;
  muted: boolean;
  accent: 'blue' | 'emerald';
  embedded?: boolean;
  disabled?: boolean;
  unsupportedHint?: string;
  onToggleMute: () => void;
  onChangeVolume: (percent: number) => void;
}) {
  const { isKo } = useStudioI18n();
  if (unsupportedHint) {
    return (
      <div
        className={
          embedded
            ? 'flex items-center gap-1.5 text-[11px] text-zinc-500 pt-1 border-t border-zinc-200/70'
            : 'ts-well px-3 py-1.5 rounded-xl flex items-center gap-2 text-[11px] text-zinc-500'
        }
      >
        <AlertIcon size={13} className="text-zinc-400" />
        <span>{unsupportedHint}</span>
      </div>
    );
  }

  const effectivePercent = muted ? 0 : volumePercent;
  const isMuted = effectivePercent === 0;
  const sliderAccent = accent === 'blue' ? 'accent-blue-600' : 'accent-emerald-600';
  const muteActiveCls = accent === 'blue' ? 'ts-btn-blue' : 'ts-btn-emerald';

  return (
    <div
      className={
        embedded
          ? 'flex items-center gap-2.5 pt-1.5 border-t border-zinc-200/70'
          : 'ts-well flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl'
      }
    >
      <button
        type="button"
        disabled={disabled}
        onClick={onToggleMute}
        title={
          isMuted
            ? isKo
              ? '원본 음성 다시 켜기'
              : 'Unmute original audio'
            : isKo
              ? '원본 음성을 음소거하고 번역 음성만 듣기'
              : 'Mute original audio and hear only AI dubbing'
        }
        className={`ts-btn shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
          isMuted ? muteActiveCls : 'ts-btn-surface'
        }`}
      >
        {isMuted ? <VolumeOffIcon size={12} /> : <VolumeLowIcon size={12} />}
        <span>
          {isMuted
            ? isKo
              ? '원본 음소거됨'
              : 'Original Muted'
            : isKo
              ? '원본 음소거'
              : 'Mute Original'}
        </span>
      </button>

      <div className="flex-1 flex items-center gap-2 min-w-0">
        <span className="text-[11px] font-medium text-zinc-500 whitespace-nowrap">
          {isKo ? '원본 볼륨' : 'Source Vol'}
        </span>
        <input
          type="range"
          disabled={disabled}
          min={0}
          max={100}
          step={5}
          value={effectivePercent}
          onChange={(e) => onChangeVolume(Number(e.target.value))}
          aria-label={isKo ? '원본 음성 볼륨 조절' : 'Adjust original audio volume'}
          className={`flex-1 min-w-0 h-1.5 rounded-lg cursor-pointer disabled:cursor-default disabled:opacity-50 ${sliderAccent}`}
        />
        <span className="text-[11px] font-semibold tabular-nums text-zinc-700 w-9 text-right shrink-0">
          {effectivePercent}%
        </span>
      </div>
    </div>
  );
}
