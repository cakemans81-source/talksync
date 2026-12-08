import type { CaptureTargetApp } from './appAudioCapture';

export const meetingPresets = ['discord', 'zoom', 'teams'] as const;
export type MeetingPreset = typeof meetingPresets[number];

export const meetingAppNames: Record<MeetingPreset, string> = {
  discord: 'Discord',
  zoom: 'Zoom',
  teams: 'Microsoft Teams',
};

const processNames: Record<MeetingPreset, readonly string[]> = {
  discord: ['discord', 'discordptb', 'discordcanary'],
  zoom: ['zoom'],
  teams: ['ms-teams', 'teams', 'msteams'],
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
