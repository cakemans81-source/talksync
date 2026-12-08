import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'child_process';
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
  switchedCaptureId?: string;
  watchdogPid?: number;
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

type WatchdogHandle = {
  cancel: () => void | Promise<void>;
  pid?: number;
  onLost?: (handler: () => void) => void;
};

async function defaultSpawnWatchdog(exePath: string, args: string[]): Promise<WatchdogHandle | null> {
  const child: ChildProcessWithoutNullStreams = spawn(exePath, args, {
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: true,
  });
  let cancelled = false;
  let lost = false;
  let lostHandler: (() => void) | undefined;
  const closed = new Promise<void>(resolve => child.once('close', () => resolve()));
  child.once('exit', () => {
    lost = true;
    if (!cancelled) lostHandler?.();
  });
  child.stdin.on('error', () => {});
  child.stderr.resume();
  // READY means the helper holds an actual parent process handle.
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish(false), 4000);
    let settled = false;
    let line = '';
    function cancel() {
      cancelled = true;
      if (child.stdin.writable) child.stdin.end('CANCEL\n');
      return new Promise<void>((done, reject) => {
        const deadline = setTimeout(() => reject(new Error('Audio watchdog did not exit.')), 3000);
        void closed.then(() => { clearTimeout(deadline); done(); });
      });
    }
    function finish(ready: boolean) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!ready) void cancel().catch(() => {});
      resolve(ready ? {
        cancel,
        pid: child.pid,
        onLost(handler) {
          lostHandler = handler;
          if (lost && !cancelled) handler();
        },
      } : null);
    }
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (settled) return;
      line += chunk;
      if (line.includes('\n')) finish(line.trim() === 'READY');
    });
    child.once('error', () => finish(false));
    child.once('exit', () => finish(false));
    child.unref();
  });
}

export class AudioRoutingGuardManager {
  private readonly getHelperPath: () => string;
  private readonly getStateFilePath: () => string;
  private readonly platform: string;
  private readonly helperExistsFn: (p: string) => boolean;
  private readonly execAsync: (exe: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;
  private readonly spawnWatchdogFn: (exe: string, args: string[]) => WatchdogHandle | null | Promise<WatchdogHandle | null>;
  private readonly parentPid: number;

  private watchdog: WatchdogHandle | null = null;
  private activeVerified = false;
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
    spawnWatchdogFn?: (exe: string, args: string[]) => WatchdogHandle | null | Promise<WatchdogHandle | null>;
    parentPid?: number;
  }) {
    this.getHelperPath = options.getHelperPath;
    this.getStateFilePath = options.getStateFilePath;
    this.platform = options.platform ?? process.platform;
    this.helperExistsFn = options.helperExistsFn ?? ((p) => fs.existsSync(p));
    this.execAsync = options.execAsync ?? defaultExecHelper;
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
    let contents: string;
    try {
      contents = fs.readFileSync(this.getStateFilePath(), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
      throw error;
    }
    const raw = JSON.parse(contents) as AudioRoutingPersistedState;
    if (raw?.version !== 1 || typeof raw.txSwitchedActive !== 'boolean' ||
        typeof raw.autoManageEnabled !== 'boolean' ||
        (raw.watchdogPid !== undefined && (!Number.isSafeInteger(raw.watchdogPid) || raw.watchdogPid < 1)) ||
        (raw.switchedCaptureId !== undefined && (typeof raw.switchedCaptureId !== 'string' || !raw.switchedCaptureId))) {
      throw new Error('Invalid audio recovery record.');
    }
    return { ...raw, originalRender: sanitizeRoleSet(raw.originalRender), originalCapture: sanitizeRoleSet(raw.originalCapture) };
  }

  private writeState(state: AudioRoutingPersistedState): void {
    const filePath = this.getStateFilePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const temporary = filePath + '.tmp';
    const fd = fs.openSync(temporary, 'w');
    try {
      fs.writeFileSync(fd, JSON.stringify(state), 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporary, filePath);
  }

  private async cancelWatchdog(): Promise<void> {
    if (this.watchdog) {
      await this.watchdog.cancel();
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
    const result = await this.execAsync(exePath, args);
    return result.code === 0 ? parseSnapshotJson(result.stdout) : null;
  }

  private status(state: AudioRoutingPersistedState, snapshot?: AudioSnapshotPayload | null): AudioRoutingStatus {
    return {
      supported: this.helperExistsFn(this.getHelperPath()),
      autoManageEnabled: state.autoManageEnabled,
      txSwitchedActive: state.txSwitchedActive,
      physicalSpeakerName: snapshot?.bestPhysicalRender.name || state.originalRender?.console.name || '',
      physicalMicName: snapshot?.bestPhysicalCapture.name || state.originalCapture?.console.name || '',
      virtualMicName: this.activeVirtualMicName || snapshot?.preferredVirtualMic.name || '',
      speakerWasHealed: this.speakerWasHealed,
      micWasHealed: this.micWasHealed,
    };
  }

  async initializeOnStartup(): Promise<AudioRoutingStatus> {
    return this.enqueue(async () => {
      if (this.platform !== 'win32') return this.unsupportedStatus();
      const state = this.readState();
      if (state.txSwitchedActive && !this.activeVerified) return this.restoreInternal();
      return this.status(state, await this.takeSnapshot());
    });
  }

  async getStatus(): Promise<AudioRoutingStatus> {
    return this.enqueue(async () => {
      if (this.platform !== 'win32') return this.unsupportedStatus();
      return this.status(this.readState(), await this.takeSnapshot());
    });
  }

  async setAutoManage(enabled: boolean): Promise<AudioRoutingStatus> {
    return this.enqueue(async () => {
      if (this.platform !== 'win32') return this.unsupportedStatus();
      const state = { ...this.readState(), autoManageEnabled: enabled, updatedAt: Date.now() };
      this.writeState(state);
      return !enabled && state.txSwitchedActive ? this.restoreInternal() : this.status(state);
    });
  }

  private async runHelper(args: string[]): Promise<void> {
    const result = await this.execAsync(this.getHelperPath(), args);
    if (result.code !== 0) throw new Error('Windows audio endpoint operation failed.');
  }

  private captureRestoreArgs(state: AudioRoutingPersistedState): string[] {
    const capture = state.originalCapture;
    if (!state.switchedCaptureId || !capture || !Object.values(capture).every(role => role.id)) {
      throw new Error('The saved microphone roles are incomplete.');
    }
    // Include even a role that was already on the virtual mic: a sibling
    // CoreAudio write can move it; the helper verifies unchanged roles too.
    return ['-', '-', '-', ...Object.values(capture).map(role => role.id),
      '--if-current', state.switchedCaptureId];
  }

  async activateTx(preferredVirtualHint?: string, expectedCaptureName?: string): Promise<AudioRoutingStatus> {
    return this.enqueue(async () => {
      if (this.platform !== 'win32') return this.unsupportedStatus();
      const state = this.readState();
      if (!state.autoManageEnabled || !this.helperExistsFn(this.getHelperPath())) return this.status(state);
      const snapshot = await this.takeSnapshot(preferredVirtualHint);
      const virtualMic = snapshot?.preferredVirtualMic;
      if (expectedCaptureName !== undefined && (!expectedCaptureName.trim() ||
          virtualMic?.name.trim().toLowerCase() !== expectedCaptureName.trim().toLowerCase())) {
        throw new Error('The selected virtual microphone does not match the Windows endpoint.');
      }
      if (state.txSwitchedActive) {
        if (this.activeVerified && virtualMic?.id === state.switchedCaptureId && snapshot &&
            Object.values(snapshot.capture).every(role => role.id === state.switchedCaptureId)) {
          return this.status(state, snapshot);
        }
        throw new Error('Restore the existing audio routing before switching again.');
      }
      if (!snapshot || !virtualMic?.isVirtual || !virtualMic.id ||
          !Object.values(snapshot.capture).every(role => role.id)) return this.status(state);
      const next = { ...state, originalRender: snapshot.render, originalCapture: snapshot.capture,
        switchedCaptureId: virtualMic.id, txSwitchedActive: true, updatedAt: Date.now() };
      this.writeState(next);
      try {
        this.watchdog = await this.spawnWatchdogFn(this.getHelperPath(), [
          '--audio-watchdog', String(this.parentPid), ...this.captureRestoreArgs(next),
        ]);
        if (!this.watchdog) throw new Error('Could not arm the Windows audio recovery watchdog.');
        if (this.watchdog.pid) this.writeState({ ...next, watchdogPid: this.watchdog.pid });
        const armed = this.watchdog;
        armed.onLost?.(() => {
          void this.enqueue(async () => {
            if (this.watchdog !== armed) return;
            this.watchdog = null;
            await this.restoreInternal();
          }).catch(() => { /* keep the durable recovery record */ });
        });
        const targetRoles = Object.values(snapshot.capture).map(role => role.id === virtualMic.id ? '-' : virtualMic.id);
        await this.runHelper(['--audio-set-defaults', '-', '-', '-', ...targetRoles, '--parent-pid', String(this.parentPid)]);
      } catch (error) {
        await this.restoreInternal();
        throw error;
      }
      this.activeVerified = true;
      this.activeVirtualMicName = virtualMic.name;
      return this.status(next, snapshot);
    });
  }

  private async restoreInternal(): Promise<AudioRoutingStatus> {
    if (this.platform !== 'win32') return this.unsupportedStatus();
    const state = this.readState();
    if (!state.txSwitchedActive) return this.status(state);
    this.activeVerified = false;
    if (!this.helperExistsFn(this.getHelperPath())) throw new Error('Audio recovery helper unavailable.');
    if (state.watchdogPid && !this.watchdog) {
      // A watchdog from the previous instance may still be restoring under
      // the native mutex. Do not release the journal to a new transaction yet.
      const deadline = Date.now() + 5000;
      for (;;) {
        try {
          process.kill(state.watchdogPid, 0);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ESRCH') break;
          throw error;
        }
        if (Date.now() >= deadline) throw new Error('The previous audio watchdog has not exited.');
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
    if (state.switchedCaptureId) {
      await this.runHelper(['--audio-restore', ...this.captureRestoreArgs(state)]);
    } else {
      // Older versions switched only capture toward a virtual device. Leave
      // unrelated render roles and any different manual capture choice intact.
      const snapshot = await this.takeSnapshot();
      if (!snapshot || !state.originalCapture) throw new Error('Cannot recover legacy audio roles.');
      const current = Object.values(snapshot.capture);
      const original = Object.values(state.originalCapture);
      const expected = snapshot.preferredVirtualMic;
      if (!current.every(role => role.id) || !original.every(role => role.id)) throw new Error('Incomplete legacy capture roles.');
      if (!expected.id && current.some(role => role.isVirtual)) throw new Error('Unknown legacy virtual capture endpoint.');
      const targets = current.map((role, index) =>
        role.isVirtual && role.id === expected.id && role.id !== original[index].id ? original[index].id : '-'
      );
      if (targets.some(id => id !== '-')) {
        await this.runHelper(['--audio-restore', '-', '-', '-', ...targets, '--if-current', expected.id]);
        this.micWasHealed = true;
      }
    }
    const next = { ...state, watchdogPid: undefined, switchedCaptureId: undefined, txSwitchedActive: false, updatedAt: Date.now() };
    await this.cancelWatchdog();
    this.writeState(next);
    this.activeVirtualMicName = '';
    return this.status(next);
  }

  async restore(): Promise<AudioRoutingStatus> {
    return this.enqueue(() => this.restoreInternal());
  }
}
