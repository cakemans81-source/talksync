import type { CaptureTargetApp } from '@/lib/appAudioCapture';
import { useStudioI18n } from './StudioI18nProvider';
import { HeadphonesWaveIcon, RefreshIcon } from './StudioIcons';

export function DesktopMeetingAppPicker({ apps, selectedPid, isScanning, isBusy, onSelect, onRefresh }: {
  apps: CaptureTargetApp[];
  selectedPid: number | null;
  isScanning: boolean;
  isBusy: boolean;
  onSelect: (pid: number | null) => void;
  onRefresh: () => void;
}) {
  const { isKo } = useStudioI18n();
  const refreshLabel = isKo ? '회의 앱 목록 새로고침' : 'Refresh meeting apps';

  return (
    <div className="flex shrink-0 flex-col gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-4 sm:px-4">
      <label htmlFor="desktop-meeting-app" className="flex shrink-0 items-center gap-2.5 text-base font-bold text-emerald-950">
        <span className="grid size-9 place-items-center rounded-xl bg-emerald-700 text-white">
          <HeadphonesWaveIcon size={20} />
        </span>
        {isKo ? '통역할 회의 앱' : 'Meeting app to interpret'}
      </label>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <select
          id="desktop-meeting-app"
          value={selectedPid ?? ''}
          onChange={(event) => onSelect(event.target.value ? Number(event.target.value) : null)}
          disabled={isBusy || apps.length === 0}
          className="ts-select h-12 min-w-0 flex-1 truncate rounded-xl pl-3.5 pr-9 text-base font-semibold text-zinc-900"
        >
          <option value="" disabled>
            {apps.length > 0
              ? isKo ? '소리를 들을 앱을 선택하세요' : 'Select an app to listen to'
              : isKo ? '실행 중인 회의 앱 없음' : 'No running meeting apps'}
          </option>
          {apps.map((app) => (
            <option key={app.pid} value={app.pid}>
              {app.hasActiveAudio ? '● ' : ''}{app.title} ({app.name})
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={onRefresh}
          disabled={isScanning || isBusy}
          aria-label={refreshLabel}
          title={refreshLabel}
          className="ts-btn ts-btn-surface h-12 min-w-12 shrink-0 rounded-xl px-3 text-sm font-semibold text-zinc-700"
        >
          <RefreshIcon size={16} className={isScanning ? 'animate-spin' : ''} />
          <span className="hidden sm:inline">{isKo ? '새로고침' : 'Refresh'}</span>
        </button>
      </div>
    </div>
  );
}
