// window.electronAPI 전역 타입 선언
// electron/preload.ts의 contextBridge.exposeInMainWorld 와 일치해야 함

import type { CaptureTargetApp } from '@/lib/appAudioCapture';

export type OverlaySubtitleItem = {
  id: string;
  text: string;
  sourceText?: string;
  speaker?: 'rx' | 'tx';
  speakerLabel?: string;
  isFinal?: boolean;
  timestamp: number;
};

export type OverlaySubtitlePayload = {
  subtitles: OverlaySubtitleItem[];
  active: boolean;
  targetLabel: string;
};

export type OverlayWindowState = {
  open: boolean;
  clickThrough: boolean;
  transcriptOpen?: boolean;
};

export type OverlayDragMode = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export type AppUpdateCheckResult = {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string | null;
  downloadUrl: string;
};

export type AppUpdateProgressPayload = {
  stage: 'downloading' | 'verifying' | 'installing' | 'error';
  percent?: number;
  message?: string;
};

export type VirtualDriverStatus = {
  supported: boolean;
  helperAvailable: boolean;
  packageReady: boolean;
  packageTrusted: boolean;
  isTestCert: boolean;
  signer: string;
  installed: boolean;
  started: boolean;
  nodeCount: number;
  problemCode: number;
  infPath?: string;
  error?: string;
};

export type VirtualDriverInstallResult = {
  ok: boolean;
  cancelled?: boolean;
  needReboot?: boolean;
  problemCode?: number;
  reason?: string;
  status?: VirtualDriverStatus;
};

export type DiscordVoicePresetStatus = { ok: boolean; active: boolean; pending: boolean; message?: string };

export type AudioRoutingStatus = {
  supported: boolean;
  autoManageEnabled: boolean;
  txSwitchedActive: boolean;
  physicalSpeakerName: string;
  physicalMicName: string;
  virtualMicName: string;
  speakerWasHealed: boolean;
  micWasHealed: boolean;
};

interface ElectronAPI {
  isElectron: true;
  getSystemAudioSourceId: () => Promise<string | null>;
  listAudioApps: () => Promise<{ ok: boolean; apps: CaptureTargetApp[]; reason?: string }>;
  startAppAudioCapture: (pid: number, creationTime: string) => Promise<{ ok: boolean; reason?: string }>;
  stopAppAudioCapture: () => Promise<void>;
  setAppAudioDuckVolume: (percent: number) => Promise<void>;
  onAppAudioChunk: (callback: (chunk: { pcmBase64: string; level: number; streamEnded?: boolean }) => void) => () => void;
  onAppAudioEnded: (callback: (info: { pid: number; reason?: string }) => void) => () => void;
  toggleOverlay: () => Promise<OverlayWindowState>;
  toggleTranscriptOverlay: () => Promise<OverlayWindowState>;
  getOverlayState: () => Promise<OverlayWindowState>;
  setOverlayClickThrough: (enabled: boolean) => Promise<OverlayWindowState>;
  setOverlayHoverControls: (hovering: boolean) => void;
  startOverlayBoundsDrag: (mode: OverlayDragMode) => void;
  updateOverlayBoundsDrag: () => void;
  endOverlayBoundsDrag: () => void;
  pushOverlaySubtitles: (payload: OverlaySubtitlePayload) => void;
  onOverlaySubtitles: (callback: (payload: OverlaySubtitlePayload) => void) => () => void;
  onOverlayStateChange: (callback: (state: OverlayWindowState) => void) => () => void;
  openExternal: (url: string) => void;
  onOAuthCallback: (callback: (url: string) => void) => () => void;
  consumePendingDeepLink: () => Promise<string | null>;
  checkForAppUpdate: () => Promise<AppUpdateCheckResult>;
  installAppUpdate: (downloadUrl?: string) => Promise<{ ok: boolean; reason?: string }>;
  onAppUpdateProgress: (callback: (progress: AppUpdateProgressPayload) => void) => () => void;
  /** WAV 파일을 Downloads/TalkSync/ 에 저장 (main 프로세스) */
  saveWav: (buffer: ArrayBuffer, filename: string) => Promise<{ ok: boolean; path?: string; reason?: string }>;
  getVirtualDriverStatus?: () => Promise<VirtualDriverStatus>;
  installVirtualDriver?: () => Promise<VirtualDriverInstallResult>;
  applyDiscordVoicePreset?: (captureName: string, pid: number) => Promise<DiscordVoicePresetStatus>;
  restoreDiscordVoicePreset?: () => Promise<DiscordVoicePresetStatus>;
  getDiscordVoicePresetStatus?: () => Promise<DiscordVoicePresetStatus>;
  applyMeetingVoicePreset?: (mode: 'discord' | 'zoom' | 'teams', captureName: string, pid: number) => Promise<DiscordVoicePresetStatus>;
  applyTeamsCable?: (pid: number, creationTime: string, microphone: string, speaker: string, side: 'rx' | 'tx' | 'both', mode?: 'teams' | 'goto') => Promise<DiscordVoicePresetStatus>;
  restoreTeamsCable?: (side: 'rx' | 'tx', mode?: 'teams' | 'goto') => Promise<DiscordVoicePresetStatus>;
  restoreMeetingVoicePreset?: (mode: 'discord' | 'zoom' | 'teams' | 'goto') => Promise<DiscordVoicePresetStatus>;
  getMeetingVoicePresetStatus?: (mode: 'discord' | 'zoom' | 'teams' | 'goto') => Promise<DiscordVoicePresetStatus>;
  getAudioRoutingStatus?: () => Promise<AudioRoutingStatus>;
  setAudioRoutingAutoManage?: (enabled: boolean) => Promise<AudioRoutingStatus>;
  activateTxAudioRouting?: (preferredVirtualLabel?: string, expectedCaptureName?: string) => Promise<AudioRoutingStatus>;
  restoreAudioRouting?: () => Promise<AudioRoutingStatus>;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export {};
