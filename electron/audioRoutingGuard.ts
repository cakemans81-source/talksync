import { execFile, execFileSync, spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';

export type AudioEndpointEntry = {
  id: string;
  name: string;
  isVirtual?: boolean;
};

export type AudioRoleSet = {
  console: AudioEndpointEntry;
  multimedia: AudioEndpointEntry;
  communications: AudioEndpointEntry;
};

export type AudioSnapshotPayload = {
  ok: boolean;
  render: AudioRoleSet;
  capture: AudioRoleSet;
  bestPhysicalRender: AudioEndpointEntry;
  bestPhysicalCapture: AudioEndpointEntry;
  preferredVirtualMic: AudioEndpointEntry;
};

export type AudioRoutingPersistedState = {
  version: 1;
  autoManageEnabled: boolean;
  txSwitchedActive: boolean;
  originalRender?: AudioRoleSet;
  originalCapture?: AudioRoleSet;
  updatedAt: number;
};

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

const EMPTY_ENDPOINT: AudioEndpointEntry = { id: '', name: '', isVirtual: false };

function emptyRoleSet(): AudioRoleSet {
  return {
    console: { ...EMPTY_ENDPOINT },
    multimedia: { ...EMPTY_ENDPOINT },
    communications: { ...EMPTY_ENDPOINT },
  };
}

function sanitizeEndpoint(raw: unknown): AudioEndpointEntry {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_ENDPOINT };
  const obj = raw as Record<string, unknown>;
  return {
    id: typeof obj.id === 'string' ? obj.id : '',
    name: typeof obj.name === 'string' ? obj.name : '',
    isVirtual: Boolean(obj.isVirtual),
  };
}

function sanitizeRoleSet(raw: unknown): AudioRoleSet | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  return {
    console: sanitizeEndpoint(obj.console),
    multimedia: sanitizeEndpoint(obj.multimedia),
    communications: sanitizeEndpoint(obj.communications),
  };
}

export function parseSnapshotJson(rawOutput: string): AudioSnapshotPayload | null {
  const trimmed = String(rawOutput ?? '').trim();
  if (!trimmed) return null;
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line.startsWith('{') || !line.endsWith('}')) continue;
    try {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      if (!parsed || parsed.ok !== true) continue;
      return {
        ok: true,
        render: sanitizeRoleSet(parsed.render) ?? emptyRoleSet(),
        capture: sanitizeRoleSet(parsed.capture) ?? emptyRoleSet(),
        bestPhysicalRender: sanitizeEndpoint(parsed.bestPhysicalRender),
        bestPhysicalCapture: sanitizeEndpoint(parsed.bestPhysicalCapture),
        preferredVirtualMic: sanitizeEndpoint(parsed.preferredVirtualMic),
      };
    } catch {
      /* keep scanning */
    }
  }
  return null;
}

/**
 * Resolve clean non-virtual endpoints across Console / Multimedia / Communications roles.
 * If any role currently points to a virtual cable (or is unset), falls back to the previously
 * saved physical endpoint or the active best physical endpoint.
 */
export function resolveCleanPhysicalRoles(
  current: AudioRoleSet,
  previousSaved: AudioRoleSet | undefined,
  bestPhysical: AudioEndpointEntry
): { roles: AudioRoleSet; needsHeal: boolean } {
  const rolesKeys: Array<keyof AudioRoleSet> = ['console', 'multimedia', 'communications'];
  const roles = emptyRoleSet();
  let needsHeal = false;

  const fallbackEntry =
    bestPhysical.id && !bestPhysical.isVirtual ? { ...bestPhysical, isVirtual: false } : undefined;

  for (const key of rolesKeys) {
    const cur = current[key];
    if (cur?.id && !cur.isVirtual) {
      roles[key] = { id: cur.id, name: cur.name, isVirtual: false };
      continue;
    }

    const prev = previousSaved?.[key];
    const replacement =
      prev?.id && !prev.isVirtual
        ? { id: prev.id, name: prev.name, isVirtual: false }
        : fallbackEntry;

    if (replacement?.id) {
      roles[key] = replacement;
      if (cur?.isVirtual || !cur?.id) {
        needsHeal = true;
      }
    } else {
      roles[key] = { ...EMPTY_ENDPOINT };
    }
  }

  return { roles, needsHeal };
}

function buildRoleArgs(render: AudioRoleSet, capture: AudioRoleSet): string[] {
  return [
    render.console.id || '-',
    render.multimedia.id || '-',
    render.communications.id || '-',
    capture.console.id || '-',
    capture.multimedia.id || '-',
    capture.communications.id || '-',
  ];
}

function defaultExecHelper(
  exePath: string,
  args: string[]
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      exePath,
      args,
      { encoding: 'utf8', timeout: 8000, windowsHide: true },
      (err, stdout, stderr) => {
        const code =
          err && typeof (err as { code?: unknown }).code === 'number'
            ? (err as { code: number }).code
            : err
              ? 1
              : 0;
        resolve({ code, stdout: stdout || '', stderr: stderr || '' });
      }
    );
  });
}

function defaultExecHelperSync(exePath: string, args: string[]): void {
  execFileSync(exePath, args, { timeout: 3000, windowsHide: true });
}

type WatchdogHandle = {
  cancel: () => void;
};

function defaultSpawnWatchdog(exePath: string, args: string[]): WatchdogHandle | null {
  try {
    const child: ChildProcess = spawn(exePath, args, {
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true,
      detached: true,
    });
    child.unref();
    let cancelled = false;
    return {
      cancel: () => {
        if (cancelled) return;
        cancelled = true;
        try {
          if (child.stdin && child.stdin.writable) {
            child.stdin.write('CANCEL\n');
            child.stdin.end();
          }
        } catch {
          /* ignore */
        }
        setTimeout(() => {
          try {
            if (child.exitCode === null) {
              child.kill();
            }
          } catch {
            /* ignore */
          }
        }, 250).unref();
      },
    };
  } catch {
    return null;
  }
}

export class AudioRoutingGuardManager {
  private readonly getHelperPath: () => string;
  private readonly getStateFilePath: () => string;
  private readonly platform: string;
  private readonly helperExistsFn: (p: string) => boolean;
  private readonly execAsync: (exe: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;
  private readonly execSync: (exe: string, args: string[]) => void;
  private readonly spawnWatchdogFn: (exe: string, args: string[]) => WatchdogHandle | null;
  private readonly parentPid: number;

  private watchdog: WatchdogHandle | null = null;
  private initialized = false;
  private speakerWasHealed = false;
  private micWasHealed = false;
  private activeVirtualMicName = '';
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: {
    getHelperPath: () => string;
    getStateFilePath: () => string;
    platform?: string;
    helperExistsFn?: (p: string) => boolean;
    execAsync?: (exe: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;
    execSync?: (exe: string, args: string[]) => void;
    spawnWatchdogFn?: (exe: string, args: string[]) => WatchdogHandle | null;
    parentPid?: number;
  }) {
    this.getHelperPath = options.getHelperPath;
    this.getStateFilePath = options.getStateFilePath;
    this.platform = options.platform ?? process.platform;
    this.helperExistsFn = options.helperExistsFn ?? ((p) => fs.existsSync(p));
    this.execAsync = options.execAsync ?? defaultExecHelper;
    this.execSync = options.execSync ?? defaultExecHelperSync;
    this.spawnWatchdogFn = options.spawnWatchdogFn ?? defaultSpawnWatchdog;
    this.parentPid = options.parentPid ?? process.pid;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => {});
    return next;
  }

  private unsupportedStatus(): AudioRoutingStatus {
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

  private readState(): AudioRoutingPersistedState {
    const fallback: AudioRoutingPersistedState = {
      version: 1,
      autoManageEnabled: true,
      txSwitchedActive: false,
      updatedAt: Date.now(),
    };
    try {
      const filePath = this.getStateFilePath();
      if (!fs.existsSync(filePath)) return fallback;
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
      if (!raw || typeof raw !== 'object') return fallback;
      return {
        version: 1,
        autoManageEnabled: raw.autoManageEnabled !== false,
        txSwitchedActive: Boolean(raw.txSwitchedActive),
        originalRender: sanitizeRoleSet(raw.originalRender),
        originalCapture: sanitizeRoleSet(raw.originalCapture),
        updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
      };
    } catch {
      return fallback;
    }
  }

  private writeState(state: AudioRoutingPersistedState): void {
    try {
      const filePath = this.getStateFilePath();
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
    } catch {
      /* non-fatal */
    }
  }

  private cancelWatchdog(): void {
    if (this.watchdog) {
      this.watchdog.cancel();
      this.watchdog = null;
    }
  }

  private async takeSnapshot(preferredVirtualHint?: string): Promise<AudioSnapshotPayload | null> {
    const exePath = this.getHelperPath();
    if (!this.helperExistsFn(exePath)) return null;
    const args = ['--audio-snapshot'];
    if (preferredVirtualHint && preferredVirtualHint.trim()) {
      args.push('--preferred-virtual', preferredVirtualHint.trim());
    }
    const { stdout } = await this.execAsync(exePath, args);
    return parseSnapshotJson(stdout);
  }

  private async ensureCleanBaselineInternal(): Promise<AudioRoutingStatus> {
    if (this.platform !== 'win32') return this.unsupportedStatus();

    const exePath = this.getHelperPath();
    if (!this.helperExistsFn(exePath)) {
      const st = this.readState();
      return {
        supported: false,
        autoManageEnabled: st.autoManageEnabled,
        txSwitchedActive: false,
        physicalSpeakerName: st.originalRender?.console.name ?? '',
        physicalMicName: st.originalCapture?.console.name ?? '',
        virtualMicName: '',
        speakerWasHealed: false,
        micWasHealed: false,
      };
    }

    const state = this.readState();
    const snapshot = await this.takeSnapshot();
    if (!snapshot) {
      return {
        supported: true,
        autoManageEnabled: state.autoManageEnabled,
        txSwitchedActive: state.txSwitchedActive,
        physicalSpeakerName: state.originalRender?.console.name ?? '',
        physicalMicName: state.originalCapture?.console.name ?? '',
        virtualMicName: this.activeVirtualMicName,
        speakerWasHealed: this.speakerWasHealed,
        micWasHealed: this.micWasHealed,
      };
    }

    const renderPlan = resolveCleanPhysicalRoles(
      snapshot.render,
      state.originalRender,
      snapshot.bestPhysicalRender
    );
    const capturePlan = resolveCleanPhysicalRoles(
      snapshot.capture,
      state.originalCapture,
      snapshot.bestPhysicalCapture
    );

    const crashedWithActiveTx = state.txSwitchedActive;
    const shouldHealRender = state.autoManageEnabled && (renderPlan.needsHeal || crashedWithActiveTx);
    const shouldHealCapture = state.autoManageEnabled && (capturePlan.needsHeal || crashedWithActiveTx);

    if (shouldHealRender || shouldHealCapture) {
      const rArgs = shouldHealRender
        ? [renderPlan.roles.console.id || '-', renderPlan.roles.multimedia.id || '-', renderPlan.roles.communications.id || '-']
        : ['-', '-', '-'];
      const cArgs = shouldHealCapture
        ? [capturePlan.roles.console.id || '-', capturePlan.roles.multimedia.id || '-', capturePlan.roles.communications.id || '-']
        : ['-', '-', '-'];
      await this.execAsync(exePath, ['--audio-set-defaults', ...rArgs, ...cArgs]);
      if (renderPlan.needsHeal) this.speakerWasHealed = true;
      if (capturePlan.needsHeal || crashedWithActiveTx) this.micWasHealed = true;
    }

    const nextState: AudioRoutingPersistedState = {
      version: 1,
      autoManageEnabled: state.autoManageEnabled,
      txSwitchedActive: false,
      originalRender: renderPlan.roles,
      originalCapture: capturePlan.roles,
      updatedAt: Date.now(),
    };
    this.writeState(nextState);
    this.initialized = true;

    return {
      supported: true,
      autoManageEnabled: nextState.autoManageEnabled,
      txSwitchedActive: false,
      physicalSpeakerName:
        renderPlan.roles.console.name ||
        renderPlan.roles.multimedia.name ||
        snapshot.bestPhysicalRender.name,
      physicalMicName:
        capturePlan.roles.console.name ||
        capturePlan.roles.multimedia.name ||
        snapshot.bestPhysicalCapture.name,
      virtualMicName: this.activeVirtualMicName || snapshot.preferredVirtualMic.name,
      speakerWasHealed: this.speakerWasHealed,
      micWasHealed: this.micWasHealed,
    };
  }

  async initializeOnStartup(): Promise<AudioRoutingStatus> {
    return this.enqueue(() => this.ensureCleanBaselineInternal());
  }

  async getStatus(): Promise<AudioRoutingStatus> {
    return this.enqueue(async () => {
      if (this.platform !== 'win32') return this.unsupportedStatus();
      const state = this.readState();
      if (!this.initialized || (!state.txSwitchedActive && state.autoManageEnabled)) {
        return this.ensureCleanBaselineInternal();
      }
      return {
        supported: this.helperExistsFn(this.getHelperPath()),
        autoManageEnabled: state.autoManageEnabled,
        txSwitchedActive: state.txSwitchedActive,
        physicalSpeakerName: state.originalRender?.console.name ?? '',
        physicalMicName: state.originalCapture?.console.name ?? '',
        virtualMicName: this.activeVirtualMicName,
        speakerWasHealed: this.speakerWasHealed,
        micWasHealed: this.micWasHealed,
      };
    });
  }

  async setAutoManage(enabled: boolean): Promise<AudioRoutingStatus> {
    return this.enqueue(async () => {
      if (this.platform !== 'win32') return this.unsupportedStatus();
      const state = this.readState();
      const nextState: AudioRoutingPersistedState = {
        ...state,
        autoManageEnabled: Boolean(enabled),
        updatedAt: Date.now(),
      };
      this.writeState(nextState);

      if (!enabled) {
        this.cancelWatchdog();
        if (state.txSwitchedActive) {
          await this.restoreInternal();
        }
        const after = this.readState();
        return {
          supported: this.helperExistsFn(this.getHelperPath()),
          autoManageEnabled: false,
          txSwitchedActive: after.txSwitchedActive,
          physicalSpeakerName: after.originalRender?.console.name ?? '',
          physicalMicName: after.originalCapture?.console.name ?? '',
          virtualMicName: this.activeVirtualMicName,
          speakerWasHealed: this.speakerWasHealed,
          micWasHealed: this.micWasHealed,
        };
      }

      this.initialized = false;
      return this.ensureCleanBaselineInternal();
    });
  }

  async activateTx(preferredVirtualHint?: string): Promise<AudioRoutingStatus> {
    return this.enqueue(async () => {
      if (this.platform !== 'win32') return this.unsupportedStatus();
      const exePath = this.getHelperPath();
      const state = this.readState();
      if (!state.autoManageEnabled || !this.helperExistsFn(exePath)) {
        return {
          supported: this.helperExistsFn(exePath),
          autoManageEnabled: state.autoManageEnabled,
          txSwitchedActive: false,
          physicalSpeakerName: state.originalRender?.console.name ?? '',
          physicalMicName: state.originalCapture?.console.name ?? '',
          virtualMicName: '',
          speakerWasHealed: this.speakerWasHealed,
          micWasHealed: this.micWasHealed,
        };
      }

      const snapshot = await this.takeSnapshot(preferredVirtualHint);
      if (!snapshot) {
        return {
          supported: true,
          autoManageEnabled: state.autoManageEnabled,
          txSwitchedActive: false,
          physicalSpeakerName: state.originalRender?.console.name ?? '',
          physicalMicName: state.originalCapture?.console.name ?? '',
          virtualMicName: '',
          speakerWasHealed: this.speakerWasHealed,
          micWasHealed: this.micWasHealed,
        };
      }

      const renderPlan = resolveCleanPhysicalRoles(
        snapshot.render,
        state.originalRender,
        snapshot.bestPhysicalRender
      );
      const capturePlan = resolveCleanPhysicalRoles(
        snapshot.capture,
        state.originalCapture,
        snapshot.bestPhysicalCapture
      );

      const virtualMic = snapshot.preferredVirtualMic;
      if (!virtualMic.id) {
        if (renderPlan.needsHeal) {
          await this.execAsync(exePath, [
            '--audio-set-defaults',
            renderPlan.roles.console.id || '-',
            renderPlan.roles.multimedia.id || '-',
            renderPlan.roles.communications.id || '-',
            '-',
            '-',
            '-',
          ]);
          this.speakerWasHealed = true;
        }
        return {
          supported: true,
          autoManageEnabled: true,
          txSwitchedActive: false,
          physicalSpeakerName: renderPlan.roles.console.name || snapshot.bestPhysicalRender.name,
          physicalMicName: capturePlan.roles.console.name || snapshot.bestPhysicalCapture.name,
          virtualMicName: '',
          speakerWasHealed: this.speakerWasHealed,
          micWasHealed: this.micWasHealed,
        };
      }

      // Persist clean physical restore targets BEFORE modifying Windows default devices.
      const nextState: AudioRoutingPersistedState = {
        version: 1,
        autoManageEnabled: true,
        txSwitchedActive: true,
        originalRender: renderPlan.roles,
        originalCapture: capturePlan.roles,
        updatedAt: Date.now(),
      };
      this.writeState(nextState);

      this.cancelWatchdog();
      const restoreArgs = buildRoleArgs(renderPlan.roles, capturePlan.roles);
      this.watchdog = this.spawnWatchdogFn(exePath, [
        '--audio-watchdog',
        String(this.parentPid),
        ...restoreArgs,
      ]);

      await this.execAsync(exePath, [
        '--audio-set-defaults',
        renderPlan.needsHeal ? (renderPlan.roles.console.id || '-') : '-',
        renderPlan.needsHeal ? (renderPlan.roles.multimedia.id || '-') : '-',
        renderPlan.needsHeal ? (renderPlan.roles.communications.id || '-') : '-',
        virtualMic.id,
        virtualMic.id,
        virtualMic.id,
      ]);

      this.activeVirtualMicName = virtualMic.name;
      if (renderPlan.needsHeal) this.speakerWasHealed = true;
      this.initialized = true;

      return {
        supported: true,
        autoManageEnabled: true,
        txSwitchedActive: true,
        physicalSpeakerName: renderPlan.roles.console.name || snapshot.bestPhysicalRender.name,
        physicalMicName: capturePlan.roles.console.name || snapshot.bestPhysicalCapture.name,
        virtualMicName: virtualMic.name,
        speakerWasHealed: this.speakerWasHealed,
        micWasHealed: this.micWasHealed,
      };
    });
  }

  private async restoreInternal(): Promise<AudioRoutingStatus> {
    if (this.platform !== 'win32') return this.unsupportedStatus();
    this.cancelWatchdog();

    const exePath = this.getHelperPath();
    const state = this.readState();
    if (!this.helperExistsFn(exePath)) {
      this.writeState({ ...state, txSwitchedActive: false, updatedAt: Date.now() });
      return this.unsupportedStatus();
    }

    if (!state.txSwitchedActive) {
      if (state.autoManageEnabled) {
        return this.ensureCleanBaselineInternal();
      }
      this.activeVirtualMicName = '';
      return {
        supported: true,
        autoManageEnabled: state.autoManageEnabled,
        txSwitchedActive: false,
        physicalSpeakerName: state.originalRender?.console.name ?? '',
        physicalMicName: state.originalCapture?.console.name ?? '',
        virtualMicName: '',
        speakerWasHealed: this.speakerWasHealed,
        micWasHealed: this.micWasHealed,
      };
    }

    let renderRoles = state.originalRender;
    let captureRoles = state.originalCapture;

    if (!renderRoles || !captureRoles) {
      const snapshot = await this.takeSnapshot();
      if (snapshot) {
        renderRoles = resolveCleanPhysicalRoles(
          snapshot.render,
          state.originalRender,
          snapshot.bestPhysicalRender
        ).roles;
        captureRoles = resolveCleanPhysicalRoles(
          snapshot.capture,
          state.originalCapture,
          snapshot.bestPhysicalCapture
        ).roles;
      }
    }

    if (renderRoles && captureRoles) {
      await this.execAsync(exePath, ['--audio-set-defaults', ...buildRoleArgs(renderRoles, captureRoles)]);
    }

    this.activeVirtualMicName = '';
    this.writeState({
      version: 1,
      autoManageEnabled: state.autoManageEnabled,
      txSwitchedActive: false,
      originalRender: renderRoles,
      originalCapture: captureRoles,
      updatedAt: Date.now(),
    });

    return {
      supported: true,
      autoManageEnabled: state.autoManageEnabled,
      txSwitchedActive: false,
      physicalSpeakerName: renderRoles?.console.name ?? '',
      physicalMicName: captureRoles?.console.name ?? '',
      virtualMicName: '',
      speakerWasHealed: this.speakerWasHealed,
      micWasHealed: this.micWasHealed,
    };
  }

  async restore(): Promise<AudioRoutingStatus> {
    return this.enqueue(() => this.restoreInternal());
  }

  restoreSyncOnQuit(): void {
    this.cancelWatchdog();
    if (this.platform !== 'win32') return;
    const exePath = this.getHelperPath();
    if (!this.helperExistsFn(exePath)) return;

    const state = this.readState();
    if (!state.txSwitchedActive) return;
    if (!state.originalRender && !state.originalCapture) return;

    const renderRoles = state.originalRender ?? emptyRoleSet();
    const captureRoles = state.originalCapture ?? emptyRoleSet();
    try {
      this.execSync(exePath, ['--audio-set-defaults', ...buildRoleArgs(renderRoles, captureRoles)]);
    } catch {
      /* best effort on exit */
    }
    this.activeVirtualMicName = '';
    this.writeState({
      ...state,
      txSwitchedActive: false,
      updatedAt: Date.now(),
    });
  }
}
