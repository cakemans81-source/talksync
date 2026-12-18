// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron');
type IpcRendererEvent = import('electron').IpcRendererEvent;

type CaptureTargetApp = {
  pid: number;
  creationTime: string;
  name: string;
  title: string;
  hasActiveAudio: boolean;
};

type OverlaySubtitleItem = {
  id: string;
  text: string;
  sourceText?: string;
  speaker?: 'rx' | 'tx';
  speakerLabel?: string;
  isFinal?: boolean;
  timestamp: number;
};

type OverlaySubtitlePayload = {
  subtitles: OverlaySubtitleItem[];
  active: boolean;
  targetLabel: string;
};

// ── 렌더러(Next.js)에 안전하게 노출할 Electron API ──────────────
// window.electronAPI 로 접근 가능
contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true as const,

  // 시스템 오디오 소스 ID (desktopCapturer → main 프로세스)
  getSystemAudioSourceId: (): Promise<string | null> =>
    ipcRenderer.invoke('get-system-audio-source-id'),

  // Windows WASAPI 앱별(PID) 오디오 캡처
  listAudioApps: (): Promise<{ ok: boolean; apps: CaptureTargetApp[]; reason?: string }> =>
    ipcRenderer.invoke('app-audio:list'),

  startAppAudioCapture: (pid: number, creationTime: string): Promise<{ ok: boolean; reason?: string }> =>
    ipcRenderer.invoke('app-audio:start', pid, creationTime),

  stopAppAudioCapture: (): Promise<void> =>
    ipcRenderer.invoke('app-audio:stop'),

  setAppAudioDuckVolume: (percent: number): Promise<void> =>
    ipcRenderer.invoke('app-audio:set-duck', percent),

  onAppAudioChunk: (callback: (chunk: { pcmBase64: string; level: number; streamEnded?: boolean }) => void): (() => void) => {
    const handler = (_: IpcRendererEvent, chunk: { pcmBase64: string; level: number; streamEnded?: boolean }) => callback(chunk);
    ipcRenderer.on('app-audio:chunk', handler);
    return () => ipcRenderer.removeListener('app-audio:chunk', handler);
  },

  onAppAudioEnded: (callback: (info: { pid: number; reason?: string }) => void): (() => void) => {
    const handler = (_: IpcRendererEvent, info: { pid: number; reason?: string }) => callback(info);
    ipcRenderer.on('app-audio:ended', handler);
    return () => ipcRenderer.removeListener('app-audio:ended', handler);
  },

  // 항상 위 투명 자막 오버레이 창
  toggleOverlay: (): Promise<{ open: boolean; clickThrough: boolean; transcriptOpen?: boolean }> =>
    ipcRenderer.invoke('overlay:toggle'),

  toggleTranscriptOverlay: (): Promise<{ open: boolean; clickThrough: boolean; transcriptOpen?: boolean }> =>
    ipcRenderer.invoke('overlay:toggle-transcript'),

  getOverlayState: (): Promise<{ open: boolean; clickThrough: boolean; transcriptOpen?: boolean }> =>
    ipcRenderer.invoke('overlay:get-state'),

  setOverlayClickThrough: (enabled: boolean): Promise<{ open: boolean; clickThrough: boolean; transcriptOpen?: boolean }> =>
    ipcRenderer.invoke('overlay:set-click-through', enabled),

  setOverlayHoverControls: (hovering: boolean): void => {
    ipcRenderer.send('overlay:hover-controls', hovering);
  },

  startOverlayBoundsDrag: (mode: string): void => {
    ipcRenderer.send('overlay:drag-start', mode);
  },

  updateOverlayBoundsDrag: (): void => {
    ipcRenderer.send('overlay:drag-move');
  },

  endOverlayBoundsDrag: (): void => {
    ipcRenderer.send('overlay:drag-end');
  },

  pushOverlaySubtitles: (payload: OverlaySubtitlePayload): void => {
    ipcRenderer.send('overlay:push-subtitles', payload);
  },

  onOverlaySubtitles: (callback: (payload: OverlaySubtitlePayload) => void): (() => void) => {
    const handler = (_: IpcRendererEvent, payload: OverlaySubtitlePayload) => callback(payload);
    ipcRenderer.on('overlay:subtitles', handler);
    return () => ipcRenderer.removeListener('overlay:subtitles', handler);
  },

  onOverlayStateChange: (callback: (state: { open: boolean; clickThrough: boolean; transcriptOpen?: boolean }) => void): (() => void) => {
    const handler = (_: IpcRendererEvent, state: { open: boolean; clickThrough: boolean; transcriptOpen?: boolean }) => callback(state);
    ipcRenderer.on('overlay:state', handler);
    return () => ipcRenderer.removeListener('overlay:state', handler);
  },

  // Google OAuth URL을 외부 브라우저로 열기
  openExternal: (url: string): void => {
    ipcRenderer.send('open-external', url);
  },

  // OAuth 딥링크 콜백 수신 (talksync://auth/callback?code=...)
  onOAuthCallback: (callback: (url: string) => void): (() => void) => {
    const handler = (_: IpcRendererEvent, url: string) => callback(url);
    ipcRenderer.on('oauth-callback', handler);
    return () => ipcRenderer.removeListener('oauth-callback', handler);
  },

  // Cold-start 시 보류된 딥링크를 1회 소비
  consumePendingDeepLink: (): Promise<string | null> =>
    ipcRenderer.invoke('auth:consume-pending-deeplink'),

  // 데스크톱 앱 신규 버전 확인 및 원클릭 업데이트
  checkForAppUpdate: (): Promise<{
    hasUpdate: boolean;
    currentVersion: string;
    latestVersion: string | null;
    downloadUrl: string;
  }> => ipcRenderer.invoke('app:check-update'),

  installAppUpdate: (downloadUrl?: string): Promise<{ ok: boolean; reason?: string }> =>
    ipcRenderer.invoke('app:install-update', downloadUrl),

  onAppUpdateProgress: (
    callback: (progress: {
      stage: 'downloading' | 'verifying' | 'installing' | 'error';
      percent?: number;
      message?: string;
    }) => void
  ): (() => void) => {
    const handler = (
      _: IpcRendererEvent,
      progress: {
        stage: 'downloading' | 'verifying' | 'installing' | 'error';
        percent?: number;
        message?: string;
      }
    ) => callback(progress);
    ipcRenderer.on('app:update-progress', handler);
    return () => ipcRenderer.removeListener('app:update-progress', handler);
  },

  // WAV 파일 저장 (wavExporter.ts → main 프로세스 → Downloads/TalkSync/)
  saveWav: (buffer: ArrayBuffer, filename: string): Promise<{ ok: boolean; path?: string; reason?: string }> =>
    ipcRenderer.invoke('audio:save-wav', buffer, filename),

  // 가상 오디오 드라이버 상태 확인 & 원클릭 설치 (Windows)
  getVirtualDriverStatus: () => ipcRenderer.invoke('driver:get-status'),
  installVirtualDriver: () => ipcRenderer.invoke('driver:install'),

  // Windows 기본 스피커 자동 복구 & Tx 가상 마이크 자동 전환/원복
  applyDiscordVoicePreset: (captureName: string, pid: number) => ipcRenderer.invoke('discord-voice:apply', captureName, pid),
  restoreDiscordVoicePreset: () => ipcRenderer.invoke('discord-voice:restore'),
  getDiscordVoicePresetStatus: () => ipcRenderer.invoke('discord-voice:status'),
  applyMeetingVoicePreset: (mode: 'discord' | 'zoom' | 'teams', captureName: string, pid: number) => ipcRenderer.invoke('meeting-voice:apply', mode, captureName, pid),
  applyTeamsCable: (pid: number, creationTime: string, microphone: string, speaker: string, side: 'rx' | 'tx' | 'both', mode: 'teams' | 'goto' = 'teams') =>
    ipcRenderer.invoke('teams-cable:apply', pid, creationTime, microphone, speaker, side, mode),
  restoreTeamsCable: (side: 'rx' | 'tx', mode: 'teams' | 'goto' = 'teams') => ipcRenderer.invoke('teams-cable:restore', side, mode),
  restoreMeetingVoicePreset: (mode: 'discord' | 'zoom' | 'teams' | 'goto') => ipcRenderer.invoke('meeting-voice:restore', mode),
  getMeetingVoicePresetStatus: (mode: 'discord' | 'zoom' | 'teams' | 'goto') => ipcRenderer.invoke('meeting-voice:status', mode),
  getAudioRoutingStatus: () => ipcRenderer.invoke('audio-routing:get-status'),
  setAudioRoutingAutoManage: (enabled: boolean) =>
    ipcRenderer.invoke('audio-routing:set-auto-manage', enabled),
  activateTxAudioRouting: (preferredVirtualLabel?: string, expectedCaptureName?: string) =>
    ipcRenderer.invoke('audio-routing:activate-tx', preferredVirtualLabel, expectedCaptureName),
  restoreAudioRouting: () => ipcRenderer.invoke('audio-routing:restore'),
});
