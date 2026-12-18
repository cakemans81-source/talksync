// eslint-disable-next-line @typescript-eslint/no-require-imports
const { app, BrowserWindow, ipcMain, desktopCapturer, dialog, shell, protocol, net, screen, globalShortcut, Menu, Notification: DesktopNotification } = require('electron') as typeof import('electron');
import path from 'path';
import crypto from 'crypto';
import { pathToFileURL } from 'url';
import fs from 'fs';
import inspector from 'inspector';
import { spawn } from 'child_process';
import { verifyInstallerAuthenticode } from './installerAuthenticode';
import { DiscordVoicePresetManager, validPair, type DiscordVoicePresetStatus, type MeetingVoiceMode } from './discordVoicePreset';
import { AppAudioCaptureManager, isTeamsCaptureTarget, listCaptureApps } from './appAudioManager';
import { isStudioFrame, isAllowedDisplayRequest } from './capturePolicy';
import {
  AudioRoutingGuardManager,
  type AudioRoutingStatus,
} from './audioRoutingGuard';
import {
  VirtualDriverManager,
  type VirtualDriverInstallResult,
  type VirtualDriverStatus,
} from './driverManager';
import { isKoreanOsLocale, pickOsLocaleMessage } from './localeUtil';
import {
  buildAppContentSecurityPolicy,
  extractDeepLinkFromArgv,
  isAllowedExternalUrl,
  isTrustedAppUrl,
  isValidTalkSyncDeepLink,
  sanitizeWavFilename,
} from './securityPolicy';
import {
  buildSilentInnoUpdateArgs,
  DEFAULT_WINDOWS_INSTALLER_URL,
  evaluateGitHubReleasePayload,
  GITHUB_LATEST_RELEASE_API,
  isApprovedUpdate,
  type AppUpdateCheckResult,
  type AppUpdateProgressPayload,
} from './versionCheck';

const PROTOCOL = 'talksync';
const MAX_WAV_BYTES = 200 * 1024 * 1024;
const MAX_OVERLAY_ITEMS = 30;

// app:// 커스텀 프로토콜 — file:// 대신 사용하여 서브 페이지에서도 에셋 경로가 항상 out/ 루트 기준으로 해석됨
// (app.whenReady() 호출 전에 등록해야 함)
// corsEnabled: true → Module Worker (ort-wasm-simd-threaded.mjs) 로드 허용
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { secure: true, standard: true, supportFetchAPI: true, corsEnabled: true } },
]);
const isDev = !app.isPackaged;

// ── 패키지 프로덕션 바이너리 디버거 / 원격 인스펙터 차단 (Anti-REA) ──
if (app.isPackaged) {
  const hasInspector = Boolean(inspector.url());
  const hasRemoteDebugSwitch =
    app.commandLine.hasSwitch('remote-debugging-port') ||
    app.commandLine.hasSwitch('remote-debugging-pipe') ||
    app.commandLine.hasSwitch('js-flags');
  if (hasInspector || hasRemoteDebugSwitch) {
    app.exit(1);
  }
}

// ── 단일 인스턴스 강제 ────────────────────────────────────────────
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { app.quit(); process.exit(0); }

// ── 딥링크 프로토콜 등록 (OAuth / 결제 콜백용) ────────────────────
if (process.defaultApp && process.argv.length >= 2) {
  app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
} else if (path.basename(process.execPath).toLowerCase() !== 'talksync-teams-test.exe') {
  // A side-by-side test build must not take over the installed app's OAuth handler.
  app.setAsDefaultProtocolClient(PROTOCOL);
}

type BrowserWindowType = InstanceType<typeof BrowserWindow>;
type OverlayDragMode = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const ALLOWED_OVERLAY_DRAG_MODES = new Set<string>(['move', 'n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']);
let mainWindow: BrowserWindowType | null = null;
let overlayWindow: BrowserWindowType | null = null;
let transcriptOverlayWindow: BrowserWindowType | null = null;
let overlayClickThrough = false;
let activeOverlayDrag: {
  win: BrowserWindowType;
  mode: OverlayDragMode;
  startCursor: { x: number; y: number };
  startBounds: { x: number; y: number; width: number; height: number };
  minWidth: number;
  minHeight: number;
} | null = null;
let pendingDeepLink: string | null = extractDeepLinkFromArgv(process.argv);
let cachedUpdateResult: AppUpdateCheckResult | null = null;
let updateInProgress = false;
const MAX_INSTALLER_BYTES = 500 * 1024 * 1024;

function sendUpdateProgress(payload: AppUpdateProgressPayload): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:update-progress', payload);
  }
}

async function renameFileWithRetry(src: string, dest: string, maxAttempts = 10, delayMs = 250): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await fs.promises.rename(src, dest);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (attempt >= maxAttempts || (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES')) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

async function spawnInstallerWithRetry(
  exePath: string,
  args: string[],
  maxAttempts = 10,
  delayMs = 350
): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const child = spawn(exePath, args, {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.once('error', (err) => {
          if (settled) return;
          settled = true;
          reject(err);
        });
        child.once('spawn', () => {
          if (settled) return;
          settled = true;
          child.unref();
          resolve();
        });
      });
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (attempt >= maxAttempts || (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES')) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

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

let latestOverlayPayload: OverlaySubtitlePayload = {
  subtitles: [],
  active: false,
  targetLabel: '',
};

const appAudioManager = new AppAudioCaptureManager();
function getDriverSetupExePath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'bin', 'talksync-driver-setup.exe')
    : path.resolve(__dirname, '../electron-bin/talksync-driver-setup.exe');
}

const virtualDriverManager = new VirtualDriverManager({
  getHelperPath: getDriverSetupExePath,
  getDriverDirs: () =>
    app.isPackaged
      ? [path.join(process.resourcesPath, 'driver')]
      : [path.resolve(__dirname, '../electron-driver')],
});

const audioRoutingGuard = new AudioRoutingGuardManager({
  getHelperPath: getDriverSetupExePath,
  getStateFilePath: () => path.join(app.getPath('userData'), 'audio-routing-restore.json'),
});

const discordVoicePreset = new DiscordVoicePresetManager({
  journalPath: () => path.join(app.getPath('userData'), 'discord-voice-restore.json'),
  scriptPath: () => app.isPackaged
    ? path.join(process.resourcesPath, 'bin', 'discord-voice.ps1')
    : path.resolve(__dirname, '../scripts/discord-voice.ps1'),
  listApps: () => listCaptureApps(getAudioCaptureExePath(), process.pid),
});

const meetingVoicePresets: Record<MeetingVoiceMode, DiscordVoicePresetManager> = Object.fromEntries(
  (['zoom', 'teams', 'goto'] as const).map(mode => [mode, new DiscordVoicePresetManager({
    mode,
    journalPath: () => path.join(app.getPath('userData'), `${mode}-voice-restore.json`),
    scriptPath: () => app.isPackaged
      ? path.join(process.resourcesPath, 'bin', `${mode}-voice.ps1`)
      : path.resolve(__dirname, `../scripts/${mode}-voice.ps1`),
    listApps: () => listCaptureApps(getAudioCaptureExePath(), process.pid),
  })]),
) as Record<MeetingVoiceMode, DiscordVoicePresetManager>;
const meetingRecovery: Partial<Record<MeetingVoiceMode, Promise<DiscordVoicePresetStatus>>> = {};
function releaseMeetingVoicePreset(mode: MeetingVoiceMode) {
  if (!meetingRecovery[mode]) {
    meetingRecovery[mode] = meetingVoicePresets[mode].restore().finally(() => { delete meetingRecovery[mode]; });
  }
  return meetingRecovery[mode]!;
}
// Serialize application across apps so two renderers cannot both pass the cross-app fence.
let voiceApplyQueue: Promise<unknown> = Promise.resolve();
let voiceReleaseEpoch = 0;
function applyVoicePreset(mode: 'discord' | MeetingVoiceMode, captureName: string, pid: number,
  speakerName?: string, speakerOnly = false, creationTime?: string) {
  const epoch = voiceReleaseEpoch;
  const operation = voiceApplyQueue.then(async () => {
    const others = (['discord', 'zoom', 'teams', 'goto'] as const).filter(candidate => candidate !== mode);
    for (const other of others) {
      const status = await (other === 'discord' ? discordVoicePreset : meetingVoicePresets[other]).getStatus();
      if (!status.ok || status.active || status.pending) return {
        ok: false, active: false, pending: true,
        message: pickOsLocaleMessage('다른 앱의 음성 설정을 먼저 복원하세요.', 'Restore the other app’s voice settings first.'),
      };
    }
    if (epoch !== voiceReleaseEpoch || routingShutdown || (mode === 'discord' ? Boolean(discordRecovery) : Boolean(meetingRecovery[mode]))) return unavailableDiscordPreset;
    return (mode === 'discord' ? discordVoicePreset : meetingVoicePresets[mode]).apply(captureName, pid, speakerName, speakerOnly, creationTime);
  });
  voiceApplyQueue = operation.catch(() => {});
  return operation;
}
function isMeetingVoiceMode(mode: unknown): mode is 'discord' | MeetingVoiceMode {
  return mode === 'discord' || mode === 'zoom' || mode === 'teams' || mode === 'goto';
}

let discordRecovery: Promise<DiscordVoicePresetStatus> | undefined;
let pendingDiscordNoticeShown = false;

function releaseDiscordVoicePreset() {
  if (!discordRecovery) {
    discordRecovery = discordVoicePreset.restore().then(status => {
      if (!status.pending) pendingDiscordNoticeShown = false;
      if (status.pending && !pendingDiscordNoticeShown && process.platform === 'win32') {
        pendingDiscordNoticeShown = true;
        if (DesktopNotification.isSupported()) {
          new DesktopNotification({
            title: 'TalkSync',
            body: pickOsLocaleMessage(
              'Discord 설정 복구가 보류되었습니다. 원래 Discord 창을 열고 TalkSync에서 복구를 다시 시도하세요.',
              'Discord settings recovery is pending. Open the original Discord window and retry recovery in TalkSync.'
            ),
          }).show();
        }
      }
      return status;
    }).finally(() => { discordRecovery = undefined; });
  }
  return discordRecovery;
}

function releaseStudioSettings() {
  voiceReleaseEpoch++;
  return Promise.all([
    releaseWindowRouting().catch(reportPendingAudioRestore),
    releaseDiscordVoicePreset(),
    releaseMeetingVoicePreset('zoom'),
    releaseMeetingVoicePreset('teams'),
    releaseMeetingVoicePreset('goto'),
  ]);
}

let recoveringWindowRouting: Promise<AudioRoutingStatus> | undefined;
let routingShutdown = false;
let pendingAudioNoticeShown = false;

function releaseWindowRouting() {
  if (!recoveringWindowRouting) {
    recoveringWindowRouting = audioRoutingGuard.restore().then((status) => {
      pendingAudioNoticeShown = false;
      return status;
    }).finally(() => {
      recoveringWindowRouting = undefined;
    });
  }
  return recoveringWindowRouting;
}

function reportPendingAudioRestore() {
  if (pendingAudioNoticeShown) return;
  pendingAudioNoticeShown = true;
  console.warn('[TalkSync] Audio recovery is pending. The saved restore record has been retained.');
  if (process.platform === 'win32' && DesktopNotification.isSupported()) {
    new DesktopNotification({
      title: 'TalkSync',
      body: pickOsLocaleMessage(
        'Windows 기본 마이크 복원이 보류되었습니다. 원래 마이크를 연결한 후 TalkSync를 다시 실행하세요.',
        'Windows microphone recovery is pending. Reconnect your original microphone and restart TalkSync.'
      ),
    }).show();
  }
}

function getAudioCaptureExePath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'bin', 'talksync-audio-capture.exe')
    : path.resolve(__dirname, '../electron-bin/talksync-audio-capture.exe');
}

function assertTrustedSender(event: {
  sender: Electron.WebContents;
  senderFrame: Electron.WebFrameMain | null;
}): boolean {
  const frame = event.senderFrame;
  if (!frame || frame !== event.sender.mainFrame) return false;
  return isTrustedAppUrl(frame.url, isDev);
}

function attachWindowSecurityGuards(win: BrowserWindowType): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url, isDev)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedAppUrl(url, isDev)) {
      event.preventDefault();
      if (isAllowedExternalUrl(url, isDev)) {
        void shell.openExternal(url);
      }
    }
  });

  win.webContents.on('will-redirect', (event, url) => {
    if (!isTrustedAppUrl(url, isDev)) {
      event.preventDefault();
    }
  });
}

function deliverOrQueueDeepLink(rawUrl: string): void {
  if (!isValidTalkSyncDeepLink(rawUrl)) return;

  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    if (!mainWindow.webContents.isLoading()) {
      pendingDeepLink = null;
      mainWindow.webContents.send('oauth-callback', rawUrl);
      return;
    }
  }
  pendingDeepLink = rawUrl;
}

function getOverlayState(): { open: boolean; clickThrough: boolean; transcriptOpen: boolean } {
  const open = Boolean(overlayWindow && !overlayWindow.isDestroyed());
  const transcriptOpen = Boolean(transcriptOverlayWindow && !transcriptOverlayWindow.isDestroyed());
  return { open, clickThrough: open ? overlayClickThrough : false, transcriptOpen };
}

function broadcastOverlayState(): void {
  const state = getOverlayState();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('overlay:state', state);
  }
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.webContents.send('overlay:state', state);
  }
  if (transcriptOverlayWindow && !transcriptOverlayWindow.isDestroyed()) {
    transcriptOverlayWindow.webContents.send('overlay:state', state);
  }
}

function setOverlayClickThrough(enabled: boolean): { open: boolean; clickThrough: boolean; transcriptOpen: boolean } {
  overlayClickThrough = enabled;
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.setIgnoreMouseEvents(enabled, enabled ? { forward: true } : undefined);
    overlayWindow.setFocusable(!enabled);
  }
  if (transcriptOverlayWindow && !transcriptOverlayWindow.isDestroyed()) {
    transcriptOverlayWindow.setIgnoreMouseEvents(enabled, enabled ? { forward: true } : undefined);
    transcriptOverlayWindow.setFocusable(!enabled);
  }
  broadcastOverlayState();
  return getOverlayState();
}

function sanitizeOverlayPayload(raw: unknown): OverlaySubtitlePayload {
  if (!raw || typeof raw !== 'object') {
    return { subtitles: [], active: false, targetLabel: '' };
  }
  const obj = raw as {
    subtitles?: unknown;
    active?: unknown;
    targetLabel?: unknown;
  };
  const items = Array.isArray(obj.subtitles) ? obj.subtitles.slice(-MAX_OVERLAY_ITEMS) : [];
  const cleanSubtitles: OverlaySubtitleItem[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const text = typeof rec.text === 'string' ? rec.text.slice(-3000) : '';
    const sourceText = typeof rec.sourceText === 'string' ? rec.sourceText.slice(-3000) : undefined;
    const id = typeof rec.id === 'string' ? rec.id.slice(0, 128) : String(cleanSubtitles.length);
    const speaker = rec.speaker === 'tx' ? 'tx' : rec.speaker === 'rx' ? 'rx' : undefined;
    const speakerLabel = typeof rec.speakerLabel === 'string' ? rec.speakerLabel.slice(0, 64) : undefined;
    cleanSubtitles.push({
      id,
      text,
      sourceText,
      speaker,
      speakerLabel,
      isFinal: rec.isFinal !== false,
      timestamp: typeof rec.timestamp === 'number' && Number.isFinite(rec.timestamp) ? rec.timestamp : Date.now(),
    });
  }
  return {
    subtitles: cleanSubtitles,
    active: Boolean(obj.active),
    targetLabel: typeof obj.targetLabel === 'string' ? obj.targetLabel.slice(0, 64) : '',
  };
}

function createOrShowOverlayWindow(): void {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.showInactive();
    return;
  }

  const workArea = screen.getPrimaryDisplay().workArea;
  const width = 860;
  const height = 185;
  const x = Math.round(workArea.x + (workArea.width - width) / 2);
  const y = Math.round(workArea.y + workArea.height - height - 28);

  overlayClickThrough = false;
  overlayWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    minWidth: 360,
    minHeight: 115,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: isDev,
      spellcheck: false,
    },
  });

  attachWindowSecurityGuards(overlayWindow);
  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  if (typeof overlayWindow.setVisibleOnAllWorkspaces === 'function') {
    overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }

  if (isDev) {
    void overlayWindow.loadURL('http://localhost:3000/overlay');
  } else {
    void overlayWindow.loadURL('app://localhost/overlay/index.html');
  }

  overlayWindow.webContents.on('did-finish-load', () => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    overlayWindow.webContents.send('overlay:subtitles', latestOverlayPayload);
    broadcastOverlayState();
  });

  overlayWindow.on('closed', () => {
    if (activeOverlayDrag?.win === overlayWindow) {
      activeOverlayDrag = null;
    }
    overlayWindow = null;
    overlayClickThrough = false;
    if (transcriptOverlayWindow && !transcriptOverlayWindow.isDestroyed()) {
      transcriptOverlayWindow.close();
    }
    broadcastOverlayState();
  });

  broadcastOverlayState();
}

function createOrShowTranscriptOverlayWindow(): void {
  if (transcriptOverlayWindow && !transcriptOverlayWindow.isDestroyed()) {
    transcriptOverlayWindow.showInactive();
    return;
  }

  const workArea = screen.getPrimaryDisplay().workArea;
  const width = 400;
  const height = Math.min(540, Math.max(360, workArea.height - 140));
  const x = Math.round(workArea.x + workArea.width - width - 24);
  const y = Math.round(workArea.y + Math.max(36, (workArea.height - height) / 2));

  transcriptOverlayWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    minWidth: 320,
    minHeight: 260,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: isDev,
      spellcheck: false,
    },
  });

  attachWindowSecurityGuards(transcriptOverlayWindow);
  transcriptOverlayWindow.setAlwaysOnTop(true, 'screen-saver');
  if (typeof transcriptOverlayWindow.setVisibleOnAllWorkspaces === 'function') {
    transcriptOverlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }

  if (isDev) {
    void transcriptOverlayWindow.loadURL('http://localhost:3000/overlay/transcript');
  } else {
    void transcriptOverlayWindow.loadURL('app://localhost/overlay/transcript/index.html');
  }

  transcriptOverlayWindow.webContents.on('did-finish-load', () => {
    if (!transcriptOverlayWindow || transcriptOverlayWindow.isDestroyed()) return;
    if (overlayClickThrough) {
      transcriptOverlayWindow.setIgnoreMouseEvents(true, { forward: true });
      transcriptOverlayWindow.setFocusable(false);
    }
    transcriptOverlayWindow.webContents.send('overlay:subtitles', latestOverlayPayload);
    broadcastOverlayState();
  });

  transcriptOverlayWindow.on('closed', () => {
    if (activeOverlayDrag?.win === transcriptOverlayWindow) {
      activeOverlayDrag = null;
    }
    transcriptOverlayWindow = null;
    broadcastOverlayState();
  });

  broadcastOverlayState();
}

function toggleOverlayWindow(): { open: boolean; clickThrough: boolean; transcriptOpen: boolean } {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.close();
    return { open: false, clickThrough: false, transcriptOpen: false };
  }
  createOrShowOverlayWindow();
  return getOverlayState();
}

function toggleTranscriptOverlayWindow(): { open: boolean; clickThrough: boolean; transcriptOpen: boolean } {
  if (transcriptOverlayWindow && !transcriptOverlayWindow.isDestroyed()) {
    transcriptOverlayWindow.close();
    return getOverlayState();
  }
  createOrShowTranscriptOverlayWindow();
  return getOverlayState();
}

function createWindow(): void {
  const bounds = { width: 1280, height: 800, minWidth: 960, minHeight: 640 };
  let position: { x: number; y: number } | undefined;
  if (process.platform === 'win32') {
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    bounds.width = Math.min(1400, workArea.width);
    bounds.height = Math.min(900, workArea.height);
    bounds.minWidth = Math.min(bounds.minWidth, bounds.width);
    bounds.minHeight = Math.min(bounds.minHeight, bounds.height);
    position = {
      x: workArea.x + Math.floor((workArea.width - bounds.width) / 2),
      y: workArea.y + Math.floor((workArea.height - bounds.height) / 2),
    };
  }
  mainWindow = new BrowserWindow({
    ...bounds,
    ...position,
    show: false,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    backgroundColor: '#fafafa',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: isDev,
      spellcheck: false,
    },
  });

  attachWindowSecurityGuards(mainWindow);
  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  const studioFrame = (frame: Electron.WebFrameMain | null): boolean => {
    return !!mainWindow && !mainWindow.isDestroyed() &&
      isStudioFrame(frame, mainWindow.webContents.mainFrame, isDev);
  };
  const session = mainWindow.webContents.session;
  session.setPermissionRequestHandler((wc, permission, callback, details) => {
    const trusted = wc === mainWindow?.webContents && details.isMainFrame && studioFrame(wc.mainFrame)
      && details.requestingUrl === wc.mainFrame.url;
    const media = permission === 'media' && 'mediaTypes' in details &&
      !!details.mediaTypes?.length && details.mediaTypes.every((type) => type === 'audio');
    callback(trusted && (media || permission === 'speaker-selection' || permission === 'display-capture'));
  });
  session.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
    const trusted = !!wc && wc === mainWindow?.webContents && details.isMainFrame &&
      studioFrame(wc.mainFrame) && isTrustedAppUrl(requestingOrigin, isDev);
    return trusted && ((permission === 'media' && details.mediaType === 'audio') ||
      permission === 'speaker-selection' || permission === 'display-capture');
  });
  session.setDevicePermissionHandler(() => false);
  session.setDisplayMediaRequestHandler((request, callback) => {
    if (!mainWindow || mainWindow.isDestroyed() || !isAllowedDisplayRequest(
      request.frame, mainWindow.webContents.mainFrame, isDev, request.securityOrigin,
      request.userGesture, request.videoRequested,
    )) return callback({});
    const frame = request.frame;
    void (async () => {
      const sources = await desktopCapturer.getSources({ types: request.audioRequested ? ['screen'] : ['screen', 'window'] });
      if (!sources.length || !mainWindow || !studioFrame(frame)) return callback({});
      const result = await dialog.showMessageBox(mainWindow, {
        type: 'question',
        title: 'TalkSync',
        message: request.audioRequested ? '공유할 화면을 선택하세요. 전체 시스템 오디오가 함께 공유됩니다.' : '공유할 화면 또는 창을 선택하세요.',
        buttons: [...sources.map((source) => source.name), '취소'],
        cancelId: sources.length,
        defaultId: sources.length,
        noLink: true,
      });
      if (!studioFrame(frame) || result.response >= sources.length) return callback({});
      callback({ video: sources[result.response], ...(request.audioRequested ? { audio: 'loopback' as const } : {}) });
    })().catch(() => callback({}));
  });

  let documentLoaded = false;
  mainWindow.webContents.on('did-navigate', () => { documentLoaded = true; });
  mainWindow.webContents.on('did-start-navigation', (details) => {
    if (!documentLoaded || !details.isMainFrame || details.isSameDocument) return;
    appAudioManager.stop();
    void releaseStudioSettings();
  });
  mainWindow.webContents.on('render-process-gone', () => {
    appAudioManager.stop();
    void releaseStudioSettings();
  });

  mainWindow.on('closed', () => {
    void releaseStudioSettings();
    appAudioManager.stop();
    if (transcriptOverlayWindow && !transcriptOverlayWindow.isDestroyed()) {
      transcriptOverlayWindow.close();
    }
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.close();
    }
    mainWindow = null;
  });

  if (isDev) {
    void mainWindow.loadURL('http://localhost:3000/studio');
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    void mainWindow.loadURL('app://localhost/studio/index.html');
  }
}

const APP_MIME_TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

void app.whenReady().then(() => {
  if (!isDev) {
    Menu.setApplicationMenu(null);
  }

  const cspHeader = buildAppContentSecurityPolicy(isDev);
  // app:// 요청을 out/ 폴더의 정적 파일로 라우팅
  const outDir = path.resolve(__dirname, '../out');
  protocol.handle('app', async (request) => {
    const { pathname } = new URL(request.url);
    let filePath: string;
    try {
      filePath = path.resolve(outDir, '.' + decodeURIComponent(pathname));
    } catch {
      return new Response('Not found', { status: 404 });
    }
    if (filePath !== outDir && !filePath.startsWith(outDir + path.sep)) {
      return new Response('Not found', { status: 404 });
    }

    let stat = await fs.promises.stat(filePath).catch(() => null);
    if (stat?.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      stat = await fs.promises.stat(filePath).catch(() => null);
    }
    if (!stat || !stat.isFile()) {
      return new Response('Not found', { status: 404 });
    }

    const response = await net.fetch(pathToFileURL(filePath).toString());

    const headers = new Headers(response.headers);
    const mimeType = APP_MIME_TYPES[path.extname(filePath).toLowerCase()];
    if (mimeType) {
      headers.set('Content-Type', mimeType);
    }
    // Cross-Origin Isolation + CSP + MIME 스니핑 방지
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
    headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Security-Policy', cspHeader);
    if (pathname.startsWith('/_next/static/') || pathname.startsWith('/vad/')) {
      headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    }

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  });

  createWindow();
  void audioRoutingGuard.initializeOnStartup().catch(reportPendingAudioRestore);
  void releaseDiscordVoicePreset();
  void releaseMeetingVoicePreset('zoom');
  void releaseMeetingVoicePreset('teams');
  void releaseMeetingVoicePreset('goto');

  globalShortcut.register('CommandOrControl+Shift+O', () => {
    toggleOverlayWindow();
  });
  globalShortcut.register('CommandOrControl+Shift+L', () => {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      setOverlayClickThrough(!overlayClickThrough);
    }
  });
});

let routingDrained = false;
app.on('will-quit', (event) => {
  globalShortcut.unregisterAll();
  if (routingDrained) return;
  event.preventDefault();
  if (routingShutdown) return;
  routingShutdown = true;
  appAudioManager.stop();
  void releaseStudioSettings().finally(() => {
    routingDrained = true;
    app.quit();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// ── desktopCapturer: 시스템 오디오 소스 ID 반환 ──────────────────
ipcMain.handle('get-system-audio-source-id', async () => null);

// ── Windows WASAPI 앱별(PID) 오디오 캡처 IPC ────────────────────
ipcMain.handle('app-audio:list', async (event) => {
  if (!assertTrustedSender(event)) {
    return { ok: false, apps: [], reason: 'Untrusted IPC sender' };
  }
  return listCaptureApps(getAudioCaptureExePath(), process.pid);
});

ipcMain.handle('app-audio:start', async (event, pid: number, creationTime: string) => {
  if (!assertTrustedSender(event)) {
    return { ok: false, reason: 'Untrusted IPC sender' };
  }
  return appAudioManager.start(
    getAudioCaptureExePath(),
    pid,
    creationTime,
    (chunk) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('app-audio:chunk', chunk);
      }
    },
    (info) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('app-audio:ended', info);
      }
    },
    async () => {
      const list = await listCaptureApps(getAudioCaptureExePath(), process.pid);
      if (!list.ok || !list.apps.some(app => isTeamsCaptureTarget(app, pid, creationTime))) return 'process';
      if (!mainWindow || !isStudioPresetSender(event) || routingShutdown) return 'cancel';
      const { response } = await dialog.showMessageBox(mainWindow, {
        type: 'question', title: 'TalkSync · Microsoft Teams',
        message: pickOsLocaleMessage('듣기를 중지할 때까지 Teams 스피커 소리를 통역할까요?', 'Use the Teams speaker until you stop listening?'),
        detail: pickOsLocaleMessage(
          'Windows에서 Teams 통화 음성을 받기 위해 스피커 출력을 사용합니다. 같은 스피커의 다른 앱 소리나 더빙도 번역 서비스에 전송될 수 있습니다. 다른 재생을 멈추고 가능하면 더빙은 별도 장치로 들으세요.',
          'This uses the Teams output device to capture calls on Windows. Other sounds and dubbing on that speaker may also reach the translation service. Pause other audio and use a separate output for dubbing if possible.'
        ),
        buttons: [pickOsLocaleMessage('이번에 허용', 'Allow once'), pickOsLocaleMessage('취소', 'Cancel')],
        defaultId: 1, cancelId: 1, noLink: true,
      });
      return response === 0 && isStudioPresetSender(event) && !routingShutdown ? 'teams-output' : 'cancel';
    }
  );
});

ipcMain.handle('app-audio:stop', async (event) => {
  if (!assertTrustedSender(event)) return;
  appAudioManager.stop();
});

ipcMain.handle('app-audio:set-duck', async (event, percent: number) => {
  if (!assertTrustedSender(event)) return;
  appAudioManager.setDuckPercent(percent);
});

// ── 플로팅 자막 오버레이 IPC ────────────────────────────────────
ipcMain.handle('overlay:toggle', async (event) => {
  if (!assertTrustedSender(event)) return getOverlayState();
  return toggleOverlayWindow();
});

ipcMain.handle('overlay:toggle-transcript', async (event) => {
  if (!assertTrustedSender(event)) return getOverlayState();
  return toggleTranscriptOverlayWindow();
});

ipcMain.handle('overlay:get-state', async (event) => {
  if (!assertTrustedSender(event)) return { open: false, clickThrough: false, transcriptOpen: false };
  return getOverlayState();
});

ipcMain.handle('overlay:set-click-through', async (event, enabled: boolean) => {
  if (!assertTrustedSender(event)) return getOverlayState();
  return setOverlayClickThrough(Boolean(enabled));
});

ipcMain.on('overlay:hover-controls', (event, hovering: boolean) => {
  if (!assertTrustedSender(event)) return;
  if (!overlayClickThrough) return;
  const senderWin = BrowserWindow.fromWebContents(event.sender);
  if (senderWin && !senderWin.isDestroyed()) {
    senderWin.setIgnoreMouseEvents(!hovering, { forward: true });
  }
});

ipcMain.on('overlay:push-subtitles', (event, payload: OverlaySubtitlePayload) => {
  if (!assertTrustedSender(event)) return;
  latestOverlayPayload = sanitizeOverlayPayload(payload);
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.webContents.send('overlay:subtitles', latestOverlayPayload);
  }
  if (transcriptOverlayWindow && !transcriptOverlayWindow.isDestroyed()) {
    transcriptOverlayWindow.webContents.send('overlay:subtitles', latestOverlayPayload);
  }
});

ipcMain.on('overlay:drag-start', (event, rawMode: string) => {
  if (!assertTrustedSender(event)) return;
  if (typeof rawMode !== 'string' || !ALLOWED_OVERLAY_DRAG_MODES.has(rawMode)) return;
  const mode = rawMode as OverlayDragMode;
  if (overlayClickThrough && mode !== 'move') return;

  const senderWin = BrowserWindow.fromWebContents(event.sender);
  if (!senderWin || senderWin.isDestroyed()) return;
  if (senderWin !== overlayWindow && senderWin !== transcriptOverlayWindow) return;

  const minSize = senderWin.getMinimumSize();
  activeOverlayDrag = {
    win: senderWin,
    mode,
    startCursor: screen.getCursorScreenPoint(),
    startBounds: senderWin.getBounds(),
    minWidth: minSize[0] || 320,
    minHeight: minSize[1] || 115,
  };
});

ipcMain.on('overlay:drag-move', (event) => {
  if (!assertTrustedSender(event)) return;
  if (!activeOverlayDrag) return;
  const { win, mode, startCursor, startBounds, minWidth, minHeight } = activeOverlayDrag;
  if (win.isDestroyed()) {
    activeOverlayDrag = null;
    return;
  }

  const cur = screen.getCursorScreenPoint();
  const dx = cur.x - startCursor.x;
  const dy = cur.y - startCursor.y;

  if (mode === 'move') {
    win.setBounds({
      x: Math.round(startBounds.x + dx),
      y: Math.round(startBounds.y + dy),
      width: startBounds.width,
      height: startBounds.height,
    });
    return;
  }

  let nextX = startBounds.x;
  let nextY = startBounds.y;
  let nextWidth = startBounds.width;
  let nextHeight = startBounds.height;

  if (mode.includes('e')) {
    nextWidth = Math.max(minWidth, startBounds.width + dx);
  }
  if (mode.includes('s')) {
    nextHeight = Math.max(minHeight, startBounds.height + dy);
  }
  if (mode.includes('w')) {
    const rightEdge = startBounds.x + startBounds.width;
    nextWidth = Math.max(minWidth, startBounds.width - dx);
    nextX = rightEdge - nextWidth;
  }
  if (mode.includes('n')) {
    const bottomEdge = startBounds.y + startBounds.height;
    nextHeight = Math.max(minHeight, startBounds.height - dy);
    nextY = bottomEdge - nextHeight;
  }

  win.setBounds({
    x: Math.round(nextX),
    y: Math.round(nextY),
    width: Math.round(nextWidth),
    height: Math.round(nextHeight),
  });
});

ipcMain.on('overlay:drag-end', (event) => {
  if (!assertTrustedSender(event)) return;
  activeOverlayDrag = null;
});

// ── 가상 오디오 드라이버 상태 조회 & 원클릭 설치 ──────────────
ipcMain.handle('driver:get-status', async (event): Promise<VirtualDriverStatus> => {
  if (!assertTrustedSender(event)) {
    return {
      supported: process.platform === 'win32',
      helperAvailable: false,
      packageReady: false,
      packageTrusted: false,
      isTestCert: false,
      signer: '',
      installed: false,
      started: false,
      nodeCount: 0,
      problemCode: 0,
      error: 'Untrusted IPC sender',
    };
  }
  return virtualDriverManager.getStatus();
});

ipcMain.handle('driver:install', async (event): Promise<VirtualDriverInstallResult> => {
  if (!assertTrustedSender(event)) {
    return { ok: false, reason: 'Untrusted IPC sender' };
  }
  const res = await virtualDriverManager.installDriver();
  if (res.ok) {
    await audioRoutingGuard.initializeOnStartup();
  }
  return res;
});

const unavailableDiscordPreset: DiscordVoicePresetStatus = { ok: false, active: false, pending: false };
function isStudioPresetSender(event: Electron.IpcMainInvokeEvent): boolean {
  return !!mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents &&
    isStudioFrame(event.senderFrame, mainWindow.webContents.mainFrame, isDev);
}
ipcMain.handle('discord-voice:apply', (event, captureName: string, pid: number) => {
  if (process.platform !== 'win32' || routingShutdown || discordRecovery || !isStudioPresetSender(event)) return unavailableDiscordPreset;
  return applyVoicePreset('discord', captureName, pid);
});
ipcMain.handle('discord-voice:restore', (event) => {
  if (process.platform !== 'win32' || routingShutdown || !isStudioPresetSender(event)) return unavailableDiscordPreset;
  voiceReleaseEpoch++;
  return releaseDiscordVoicePreset();
});
ipcMain.handle('discord-voice:status', (event) => {
  if (process.platform !== 'win32' || !isStudioPresetSender(event)) return unavailableDiscordPreset;
  return discordVoicePreset.getStatus();
});

ipcMain.handle('meeting-voice:apply', (event, mode: unknown, captureName: string, pid: number) => {
  if (!isMeetingVoiceMode(mode) || mode === 'goto' || process.platform !== 'win32' || routingShutdown || !isStudioPresetSender(event)) return unavailableDiscordPreset;
  return applyVoicePreset(mode, captureName, pid);
});
ipcMain.handle('teams-cable:apply', async (event, pid: number, creationTime: string,
  microphone: string, speaker: string, side: 'rx' | 'tx' | 'both', mode: 'teams' | 'goto' = 'teams') => {
  const epoch = voiceReleaseEpoch;
  if (process.platform !== 'win32' || routingShutdown || !isStudioPresetSender(event) ||
      (mode !== 'teams' && mode !== 'goto') || !['rx', 'tx', 'both'].includes(side) ||
      typeof microphone !== 'string' || typeof speaker !== 'string' ||
      !validPair(microphone, speaker)) {
    return unavailableDiscordPreset;
  }
  const list = await listCaptureApps(getAudioCaptureExePath(), process.pid);
  if (epoch !== voiceReleaseEpoch || !list.ok || !isStudioPresetSender(event) ||
      !list.apps.some(app => mode === 'goto'
        ? app.pid === pid && app.creationTime === creationTime && /^chrome\.exe$/i.test(app.name)
        : isTeamsCaptureTarget(app, pid, creationTime))) return unavailableDiscordPreset;
  return applyVoicePreset(mode, microphone, pid, side === 'tx' ? undefined : speaker, side === 'rx',
    mode === 'goto' ? creationTime : undefined);
});
ipcMain.handle('teams-cable:restore', (event, side: 'rx' | 'tx', mode: 'teams' | 'goto' = 'teams') => {
  if (process.platform !== 'win32' || routingShutdown || !isStudioPresetSender(event) ||
      (mode !== 'teams' && mode !== 'goto') || (side !== 'rx' && side !== 'tx')) return unavailableDiscordPreset;
  voiceReleaseEpoch++;
  const restore = voiceApplyQueue.then(() => side === 'rx'
    ? meetingVoicePresets[mode].restoreSpeaker() : meetingVoicePresets[mode].restoreMicrophone());
  voiceApplyQueue = restore.catch(() => {});
  return restore;
});
ipcMain.handle('meeting-voice:restore', (event, mode: unknown) => {
  if (!isMeetingVoiceMode(mode) || process.platform !== 'win32' || routingShutdown || !isStudioPresetSender(event)) return unavailableDiscordPreset;
  voiceReleaseEpoch++;
  if (mode === 'goto') {
    const result = releaseMeetingVoicePreset(mode).then(status => {
      if (!status.pending || !mainWindow || routingShutdown || !isStudioPresetSender(event)) return status;
      return meetingVoicePresets.goto.confirmGoToRecovery(async () => {
        if (!mainWindow || routingShutdown || !isStudioPresetSender(event)) return false;
        const { response } = await dialog.showMessageBox(mainWindow, {
          type: 'warning', title: 'TalkSync · GoTo',
          message: pickOsLocaleMessage('기존 GoTo 회의 설정을 되돌리지 못했습니다.', 'Could not restore the original GoTo meeting settings.'),
          detail: pickOsLocaleMessage('원래 탭에서 오디오 설정을 열고 복원을 다시 시도하세요. 직접 원복한 경우에만 복구 기록을 지우세요.',
            'Open audio settings in the original tab and retry. Clear the recovery record only after manually restoring the devices.'),
          buttons: [pickOsLocaleMessage('기록 유지', 'Keep record'), pickOsLocaleMessage('직접 원복 완료 · 기록 지우기', 'Restored manually · Clear record')],
          defaultId: 0, cancelId: 0,
        });
        return response === 1 && !routingShutdown && isStudioPresetSender(event);
      });
    });
    return result;
  }
  return mode === 'discord' ? releaseDiscordVoicePreset() : releaseMeetingVoicePreset(mode);
});
ipcMain.handle('meeting-voice:status', (event, mode: unknown) => {
  if (!isMeetingVoiceMode(mode) || process.platform !== 'win32' || !isStudioPresetSender(event)) return unavailableDiscordPreset;
  return (mode === 'discord' ? discordVoicePreset : meetingVoicePresets[mode]).getStatus();
});

// ── Windows 기본 스피커 자동 복구 & Tx 가상 마이크 자동 전환/원복 ──
ipcMain.handle('audio-routing:get-status', async (event): Promise<AudioRoutingStatus> => {
  if (!assertTrustedSender(event)) {
    return {
      supported: false,
      autoManageEnabled: false,
      txSwitchedActive: false,
      physicalSpeakerName: '',
      physicalMicName: '',
      virtualMicName: '',
      speakerWasHealed: false,
      micWasHealed: false,
    };
  }
  return audioRoutingGuard.getStatus();
});

ipcMain.handle('audio-routing:set-auto-manage', async (event, enabled: boolean): Promise<AudioRoutingStatus> => {
  if (routingShutdown || event.sender !== mainWindow?.webContents || !assertTrustedSender(event)) {
    return {
      supported: false,
      autoManageEnabled: false,
      txSwitchedActive: false,
      physicalSpeakerName: '',
      physicalMicName: '',
      virtualMicName: '',
      speakerWasHealed: false,
      micWasHealed: false,
    };
  }
  return audioRoutingGuard.setAutoManage(Boolean(enabled));
});

ipcMain.handle('audio-routing:activate-tx', async (event, preferredVirtualLabel?: string, expectedCaptureName?: string): Promise<AudioRoutingStatus> => {
  if (routingShutdown || recoveringWindowRouting || event.sender !== mainWindow?.webContents || !assertTrustedSender(event)) {
    return {
      supported: false,
      autoManageEnabled: false,
      txSwitchedActive: false,
      physicalSpeakerName: '',
      physicalMicName: '',
      virtualMicName: '',
      speakerWasHealed: false,
      micWasHealed: false,
    };
  }
  return audioRoutingGuard.activateTx(
    typeof preferredVirtualLabel === 'string' ? preferredVirtualLabel : undefined,
    typeof expectedCaptureName === 'string' ? expectedCaptureName : undefined
  );
});

ipcMain.handle('audio-routing:restore', async (event): Promise<AudioRoutingStatus> => {
  if (routingShutdown || event.sender !== mainWindow?.webContents || !assertTrustedSender(event)) {
    return {
      supported: false,
      autoManageEnabled: false,
      txSwitchedActive: false,
      physicalSpeakerName: '',
      physicalMicName: '',
      virtualMicName: '',
      speakerWasHealed: false,
      micWasHealed: false,
    };
  }
  return audioRoutingGuard.restore();
});

// ── 외부 브라우저 열기 (Google / Kakao OAuth · 결제 페이지) ───────
ipcMain.on('open-external', (event, url: string) => {
  if (!assertTrustedSender(event)) return;
  if (typeof url === 'string' && isAllowedExternalUrl(url, isDev)) {
    void shell.openExternal(url);
  }
});

// ── Cold-Start 딥링크 1회 소비 ───────────────────────────────────
ipcMain.handle('auth:consume-pending-deeplink', async (event): Promise<string | null> => {
  if (event.sender !== mainWindow?.webContents || !assertTrustedSender(event)) return null;
  const link = pendingDeepLink;
  pendingDeepLink = null;
  return link && isValidTalkSyncDeepLink(link) ? link : null;
});

// ── 데스크톱 앱 최신 릴리스 확인 (Main 프로세스 1회 캐시) ────────────
ipcMain.handle('app:check-update', async (event): Promise<AppUpdateCheckResult> => {
  const currentVersion = app.getVersion();
  const fallback: AppUpdateCheckResult = {
    hasUpdate: false,
    currentVersion,
    latestVersion: null,
    downloadUrl: DEFAULT_WINDOWS_INSTALLER_URL,
  };
  if (!assertTrustedSender(event)) return fallback;
  if (cachedUpdateResult) return cachedUpdateResult;

  try {
    const res = await net.fetch(GITHUB_LATEST_RELEASE_API, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `TalkSync/${currentVersion}`,
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return fallback;
    const payload = await res.json();
    const evaluated = evaluateGitHubReleasePayload(currentVersion, payload);
    cachedUpdateResult = evaluated;
    return evaluated;
  } catch {
    return fallback;
  }
});

// ── 데스크톱 앱 원클릭 다운로드 → EV 서명 검증 → Inno Setup 자동 업데이트 ──
ipcMain.handle(
  'app:install-update',
  async (event, requestedUrl?: string): Promise<{ ok: boolean; reason?: string }> => {
    if (!assertTrustedSender(event)) {
      return { ok: false, reason: 'Untrusted IPC sender' };
    }
    if (process.platform !== 'win32') {
      return {
        ok: false,
        reason: pickOsLocaleMessage(
          'Windows 환경에서만 자동 업데이트를 지원합니다.',
          'Auto-update is only supported on Windows.'
        ),
      };
    }
    if (updateInProgress) {
      return {
        ok: false,
        reason: pickOsLocaleMessage('이미 업데이트를 진행 중입니다.', 'An update is already in progress.'),
      };
    }

    const release = cachedUpdateResult;
    if (!isApprovedUpdate(app.getVersion(), release, requestedUrl)) {
      return { ok: false, reason: 'No verified newer release is available. Check for updates first.' };
    }
    if (!release?.latestVersion) return { ok: false, reason: 'Release version is missing.' };
    const candidateUrl = release.downloadUrl;

    updateInProgress = true;
    let updaterDir: string | null = null;
    let tempPath = '';

    const failUpdate = async (reason: string): Promise<{ ok: boolean; reason: string }> => {
      if (updaterDir) {
        await fs.promises.rm(updaterDir, { recursive: true, force: true }).catch(() => {});
      }
      updateInProgress = false;
      sendUpdateProgress({ stage: 'error', message: reason });
      return { ok: false, reason };
    };

    try {
      updaterDir = await fs.promises.mkdtemp(path.join(app.getPath('temp'), 'talksync-upd-'));
      tempPath = path.join(updaterDir, `TalkSync-Setup-${crypto.randomUUID()}.exe`);
      const partPath = `${tempPath}.part`;
      sendUpdateProgress({ stage: 'downloading', percent: 0 });

      const res = await net.fetch(candidateUrl, {
        headers: { 'User-Agent': `TalkSync/${app.getVersion()}` },
        signal: AbortSignal.timeout(120000),
      });
      if (!res.ok) {
        return await failUpdate(
          pickOsLocaleMessage(
            `설치 파일 다운로드 실패 (HTTP ${res.status})`,
            `Installer download failed (HTTP ${res.status})`
          )
        );
      }

      const contentLength = Number(res.headers.get('content-length') || 0);
      if (contentLength > MAX_INSTALLER_BYTES) {
        return await failUpdate(
          pickOsLocaleMessage(
            '설치 파일 크기가 허용 한도를 초과했습니다.',
            'Installer file size exceeds the allowed limit.'
          )
        );
      }

      if (!res.body) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength === 0 || buf.byteLength > MAX_INSTALLER_BYTES) {
          return await failUpdate(
            pickOsLocaleMessage(
              '설치 파일 크기 검증에 실패했습니다.',
              'Installer size validation failed.'
            )
          );
        }
        await fs.promises.writeFile(partPath, buf);
      } else {
        const reader = res.body.getReader();
        const writeStream = fs.createWriteStream(partPath);
        let receivedBytes = 0;
        let lastProgressEmit = 0;

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || value.byteLength === 0) continue;

            receivedBytes += value.byteLength;
            if (receivedBytes > MAX_INSTALLER_BYTES) {
              throw new Error(
                pickOsLocaleMessage(
                  '설치 파일 크기가 허용 한도를 초과했습니다.',
                  'Installer file size exceeds the allowed limit.'
                )
              );
            }

            if (!writeStream.write(Buffer.from(value.buffer, value.byteOffset, value.byteLength))) {
              await new Promise<void>((resolve, reject) => {
                writeStream.once('drain', resolve);
                writeStream.once('error', reject);
              });
            }

            const now = Date.now();
            if (now - lastProgressEmit >= 200) {
              lastProgressEmit = now;
              const percent =
                contentLength > 0 ? Math.min(99, Math.round((receivedBytes / contentLength) * 100)) : undefined;
              sendUpdateProgress({ stage: 'downloading', percent });
            }
          }

          await new Promise<void>((resolve, reject) => {
            writeStream.once('error', reject);
            writeStream.once('close', resolve);
            writeStream.end();
          });
        } catch (streamErr) {
          writeStream.destroy();
          throw streamErr;
        }
      }

      await renameFileWithRetry(partPath, tempPath);

      sendUpdateProgress({ stage: 'verifying', percent: 100 });
      const verifyResult = await verifyInstallerAuthenticode(tempPath, release.latestVersion, process.execPath, isKoreanOsLocale());
      if (!verifyResult.ok) {
        return await failUpdate(verifyResult.reason);
      }

      sendUpdateProgress({ stage: 'installing', percent: 100 });
      appAudioManager.stop();
      voiceReleaseEpoch++;
      await Promise.all([releaseWindowRouting(), releaseDiscordVoicePreset(), releaseMeetingVoicePreset('zoom'),
        releaseMeetingVoicePreset('teams'), releaseMeetingVoicePreset('goto')]);

      await spawnInstallerWithRetry(tempPath, buildSilentInnoUpdateArgs());

      setTimeout(() => {
        app.quit();
      }, 150);

      return { ok: true };
    } catch (err) {
      return await failUpdate(err instanceof Error ? err.message : String(err));
    }
  }
);

// ── OAuth / 결제 딥링크 처리: Windows / Linux (second-instance) ───
app.on('second-instance', (_event, argv) => {
  const deepLink = extractDeepLinkFromArgv(argv);
  if (deepLink) {
    deliverOrQueueDeepLink(deepLink);
  } else if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

// ── OAuth / 결제 딥링크 처리: macOS (open-url) ────────────────────
app.on('open-url', (event, url) => {
  event.preventDefault();
  deliverOrQueueDeepLink(url);
});

// ── WAV 파일 저장 IPC ─────────────────────────────────────────────
ipcMain.handle('audio:save-wav', async (event, buffer: ArrayBuffer, filename: string): Promise<{ ok: boolean; path?: string; reason?: string }> => {
  if (!assertTrustedSender(event)) {
    return { ok: false, reason: 'Untrusted IPC sender' };
  }
  try {
    if (!(buffer instanceof ArrayBuffer) && !ArrayBuffer.isView(buffer)) {
      return {
        ok: false,
        reason: pickOsLocaleMessage('잘못된 오디오 버퍼 형식입니다.', 'Invalid audio buffer format.'),
      };
    }
    const view = buffer instanceof ArrayBuffer
      ? Buffer.from(buffer)
      : Buffer.from((buffer as ArrayBufferView).buffer, (buffer as ArrayBufferView).byteOffset, (buffer as ArrayBufferView).byteLength);

    if (view.byteLength === 0 || view.byteLength > MAX_WAV_BYTES) {
      return {
        ok: false,
        reason: pickOsLocaleMessage(
          '저장 가능한 오디오 크기 범위를 초과했습니다.',
          'Audio file size is outside the allowed range.'
        ),
      };
    }

    const downloadsDir = path.join(app.getPath('downloads'), 'TalkSync');
    await fs.promises.mkdir(downloadsDir, { recursive: true });

    const safeName = sanitizeWavFilename(filename);
    const filePath = path.join(downloadsDir, safeName);

    await fs.promises.writeFile(filePath, view);
    return { ok: true, path: filePath };
  } catch (e) {
    console.error('[audio:save-wav]', e);
    return { ok: false, reason: String(e) };
  }
});
