import type { CaptureTargetApp } from './appAudioCapture';

export type MeetingPreset = 'discord' | 'zoom' | 'teams';

const processNames: Record<MeetingPreset, readonly string[]> = {
  discord: ['discord', 'discordptb', 'discordcanary'],
  zoom: ['zoom'],
  teams: ['ms-teams', 'teams'],
};

export function findMeetingPresetApp(
  mode: MeetingPreset,
  apps: readonly CaptureTargetApp[],
): CaptureTargetApp | undefined {
  // The Windows helper uses the executable basename for name and the window caption for title.
  // Keep the helper's active-audio ordering when multiple editions are running.
  return apps.find((app) => processNames[mode].includes(
    app.name.trim().toLowerCase().replace(/\.exe$/, ''),
  ));
}
