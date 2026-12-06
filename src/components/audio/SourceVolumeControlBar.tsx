'use client';

export function SourceVolumeControlBar({
  volumePercent,
  muted,
  accent,
  unsupportedHint,
  onToggleMute,
  onChangeVolume,
}: {
  volumePercent: number;
  muted: boolean;
  accent: 'blue' | 'emerald';
  unsupportedHint?: string;
  onToggleMute: () => void;
  onChangeVolume: (percent: number) => void;
}) {
  if (unsupportedHint) {
    return (
      <div className="px-3 py-1.5 rounded-xl bg-zinc-50 border border-zinc-200/80 text-[11px] text-zinc-500">
        💡 {unsupportedHint}
      </div>
    );
  }

  const effectivePercent = muted ? 0 : volumePercent;
  const isMuted = effectivePercent === 0;
  const sliderAccent = accent === 'blue' ? 'accent-blue-600' : 'accent-emerald-600';
  const muteActiveCls =
    accent === 'blue'
      ? 'bg-blue-600 text-white border-blue-600'
      : 'bg-emerald-600 text-white border-emerald-600';

  return (
    <div className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl bg-zinc-50/90 border border-zinc-200/80">
      <button
        type="button"
        onClick={onToggleMute}
        title={isMuted ? '원본 음성 다시 켜기' : '원본 음성을 음소거하고 번역 음성만 듣기'}
        className={`shrink-0 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
          isMuted
            ? muteActiveCls
            : 'bg-white hover:bg-zinc-100 text-zinc-700 border-zinc-200'
        }`}
      >
        {isMuted ? '🔇 원본 음소거됨 (번역음성만)' : '🔉 원본 음소거'}
      </button>

      <div className="flex-1 flex items-center gap-2 min-w-0">
        <span className="text-[11px] font-medium text-zinc-500 whitespace-nowrap">
          원본 볼륨
        </span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={effectivePercent}
          onChange={(e) => onChangeVolume(Number(e.target.value))}
          aria-label="원본 음성 볼륨 조절"
          className={`flex-1 min-w-[72px] h-1.5 rounded-lg cursor-pointer ${sliderAccent}`}
        />
        <span className="text-[11px] font-semibold tabular-nums text-zinc-700 w-9 text-right shrink-0">
          {effectivePercent}%
        </span>
      </div>
    </div>
  );
}
