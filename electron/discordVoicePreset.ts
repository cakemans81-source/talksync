import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { pickOsLocaleMessage as msg } from './localeUtil';

type VoiceSettings = { microphone: { display: string; option: string }; profile: string };
type Edition = 'discord' | 'discordptb' | 'discordcanary' | 'zoom' | 'teams' | 'ms-teams' | 'msteams';
export type MeetingVoiceMode = 'zoom' | 'teams';
type Journal = {
  version: 1;
  phase: 'prepared' | 'active' | 'restoring';
  edition: Edition;
  pid: number;
  captureName: string;
  original: VoiceSettings;
  applied: VoiceSettings;
  restoreMicrophone: boolean;
  restoreProfile: boolean;
  sessionId?: string;
  ownerPid?: number;
  ownerStartUtcTicks?: string;
  recoveryPid?: number;
  recoveryStartUtcTicks?: string;
  helperPid?: number;
  helperStartUtcTicks?: string;
};
export type DiscordVoicePresetStatus = { ok: boolean; active: boolean; pending: boolean; message?: string };
type HelperResult = {
  ok: boolean;
  failureStage?: string;
  original?: VoiceSettings;
  applied?: VoiceSettings;
  state?: VoiceSettings;
  attemptedMicrophone?: boolean;
  attemptedProfile?: boolean;
  microphoneRestored?: boolean;
  profileRestored?: boolean;
};

function label(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 512 && !Array.from(value).some(char => char.charCodeAt(0) < 32);
}

function settings(value: unknown): value is VoiceSettings {
  const candidate = value as Partial<VoiceSettings> | null;
  return Boolean(candidate && label(candidate.microphone?.display) && label(candidate.microphone?.option) && label(candidate.profile));
}

function sameMic(a: VoiceSettings, b: VoiceSettings) {
  // The selected option is the identity; the collapsed control can render
  // the same device using a different prefix, suffix, or word order.
  return a.microphone.option === b.microphone.option;
}

function sameSettings(a: VoiceSettings, b: VoiceSettings) {
  return sameMic(a, b) && a.profile === b.profile;
}

function edition(name: string, mode: 'discord' | MeetingVoiceMode): Edition | undefined {
  const base = name.trim().toLowerCase().replace(/\.exe$/, '');
  const allowed: Record<'discord' | MeetingVoiceMode, readonly string[]> = {
    discord: ['discord', 'discordptb', 'discordcanary'], zoom: ['zoom'], teams: ['teams', 'ms-teams', 'msteams'],
  };
  return allowed[mode].includes(base) ? base as Edition : undefined;
}

function validPid(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 0xffffffff;
}

const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const validTicks = (value: unknown): value is string => typeof value === 'string' && /^\d{1,19}$/.test(value);
const validSession = (value: unknown): value is string => typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);

function runPowerShell(args: string[], timeout: number, env = process.env): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(powershell, ['-NoProfile', '-NonInteractive', ...args],
      { windowsHide: true, encoding: 'utf8', maxBuffer: 32768, timeout, env },
      (error, stdout) => error ? reject(new Error('Discord recovery process unavailable.')) : resolve(stdout.trim()));
    child.stdin?.end();
  });
}

// A pinned start time distinguishes an earlier worker from an unrelated reused PID.
// WaitForExit observes the same process handle throughout the bounded wait.
async function processStart(pid: number, expected?: string, waitMs = 0): Promise<string | undefined> {
  const result = await runPowerShell(['-Command', `
    $ErrorActionPreference = 'Stop'
    try { $p = [Diagnostics.Process]::GetProcessById([int]$env:TS_DISCORD_PROBE_PID) }
    catch [ArgumentException] { [Console]::Write('gone'); exit 0 }
    try {
      if ($p.HasExited) { [Console]::Write('gone'); exit 0 }
      $ticks = $p.StartTime.ToUniversalTime().Ticks.ToString()
      if ($env:TS_DISCORD_PROBE_EXPECTED -eq $ticks -and [int]$env:TS_DISCORD_PROBE_WAIT -gt 0) {
        if ($p.WaitForExit([int]$env:TS_DISCORD_PROBE_WAIT)) { [Console]::Write('gone'); exit 0 }
      }
      [Console]::Write($ticks)
    } finally { $p.Dispose() }
  `], waitMs + 5000, { ...process.env, TS_DISCORD_PROBE_PID: String(pid),
    TS_DISCORD_PROBE_EXPECTED: expected || '', TS_DISCORD_PROBE_WAIT: String(waitMs) });
  if (result === 'gone') return undefined;
  if (!validTicks(result)) throw new Error('Discord recovery process identity unavailable.');
  return result;
}

export class DiscordVoicePresetManager {
  private queue: Promise<unknown> = Promise.resolve();
  private ownedSession?: string;

  constructor(private readonly options: {
    mode?: 'discord' | MeetingVoiceMode;
    journalPath: () => string;
    scriptPath: () => string;
    listApps: () => Promise<{ ok: boolean; apps: { pid: number; name: string }[] }>;
  }) {}

  private serial(task: () => Promise<DiscordVoicePresetStatus>): Promise<DiscordVoicePresetStatus> {
    const next = this.queue.then(task).catch(() => this.failure());
    this.queue = next;
    return next;
  }

  private read(): Journal | undefined {
    let raw: string;
    try {
      raw = fs.readFileSync(this.options.journalPath(), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    const entry = JSON.parse(raw) as Journal;
    if (!entry || entry.version !== 1 || !['prepared', 'active', 'restoring'].includes(entry.phase) ||
        !validPid(entry.pid) || !label(entry.edition) || edition(entry.edition, this.options.mode ?? 'discord') !== entry.edition ||
        !label(entry.captureName) || !settings(entry.original) || !settings(entry.applied) ||
        typeof entry.restoreMicrophone !== 'boolean' || typeof entry.restoreProfile !== 'boolean' ||
        (entry.sessionId !== undefined && (!validSession(entry.sessionId) || !validPid(entry.ownerPid) || !validTicks(entry.ownerStartUtcTicks))) ||
        (entry.recoveryPid !== undefined && (!validPid(entry.recoveryPid) || !validTicks(entry.recoveryStartUtcTicks))) ||
        (entry.helperStartUtcTicks !== undefined && !validTicks(entry.helperStartUtcTicks)) ||
        (entry.helperPid !== undefined && !validPid(entry.helperPid))) throw new Error('Invalid Discord recovery record.');
    return entry;
  }

  private save(entry: Journal): void {
    const dest = this.options.journalPath();
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const temp = dest + '.' + process.pid + '.tmp';
    const fd = fs.openSync(temp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(entry));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, dest);
  }

  private async waitReady(session: string, duration: number) {
    const readyPath = this.options.journalPath() + '.' + session + '.ready';
    const deadline = Date.now() + duration;
    do {
      try {
        const ready = JSON.parse(fs.readFileSync(readyPath, 'utf8')) as { pid: unknown; startUtcTicks: unknown };
        if (!validPid(ready.pid) || !validTicks(ready.startUtcTicks)) throw new Error('Invalid Discord watchdog readiness.');
        return { pid: ready.pid, ticks: ready.startUtcTicks };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      if (Date.now() >= deadline) return undefined;
      await pause(75);
    } while (true);
  }

  private async arm(entry: Journal): Promise<Journal> {
    const launcher = path.join(path.dirname(this.options.scriptPath()), 'discord-voice-recovery.ps1');
    const launched = JSON.parse(await runPowerShell(['-ExecutionPolicy', 'Bypass', '-File', launcher, '-Launch',
      '-JournalPath', this.options.journalPath(), '-OwnerPid', String(process.pid), '-SessionId', entry.sessionId!], 10000)) as { pid?: number };
    const ready = await this.waitReady(entry.sessionId!, 6500);
    if (!ready || ready.pid !== launched.pid || await processStart(ready.pid) !== ready.ticks) {
      throw new Error('The Discord recovery watchdog is not ready.');
    }
    const armed = { ...entry, recoveryPid: ready.pid, recoveryStartUtcTicks: ready.ticks };
    this.save(armed);
    return armed;
  }

  private async guardAlive(entry: Journal) {
    return Boolean(entry.recoveryPid && entry.recoveryStartUtcTicks &&
      await processStart(entry.recoveryPid) === entry.recoveryStartUtcTicks);
  }

  // Before takeover, wait for a previous instance's worker to finish. The worker
  // may update each field independently or delete the journal, so always reread it.
  private async previousRecovery(entry: Journal): Promise<Journal | undefined> {
    if (!entry.sessionId || this.ownedSession === entry.sessionId) return entry;
    if (await processStart(entry.ownerPid!) === entry.ownerStartUtcTicks) {
      throw new Error('Another TalkSync instance owns the Discord settings.');
    }
    const guard = entry.recoveryPid ? { pid: entry.recoveryPid, ticks: entry.recoveryStartUtcTicks! }
      : await this.waitReady(entry.sessionId, 2000);
    if (guard && await processStart(guard.pid, guard.ticks, 6000) === guard.ticks) {
      throw new Error('The previous Discord recovery watchdog is still running.');
    }
    const latest = this.read();
    if (latest && latest.sessionId !== entry.sessionId) throw new Error('Discord recovery session changed.');
    return latest;
  }

  private failure(message = msg('Discord 설정을 확인하지 못했습니다. Discord 창을 열고 다시 시도하세요.', 'Could not confirm Discord settings. Open the Discord window and try again.')): DiscordVoicePresetStatus {
    if (this.options.mode && this.options.mode !== 'discord') message = msg(
      `${this.options.mode === 'zoom' ? 'Zoom' : 'Teams'} 설정을 확인하지 못했습니다. 앱 창과 복구 상태를 확인하세요.`,
      `Could not confirm ${this.options.mode === 'zoom' ? 'Zoom' : 'Teams'} settings. Check the app window and recovery status.`);
    try {
      const entry = this.read();
      return { ok: false, active: Boolean(entry), pending: Boolean(entry && (entry.phase !== 'active' || this.ownedSession !== entry.sessionId || !entry.sessionId)), message };
    } catch {
      return { ok: false, active: true, pending: true, message };
    }
  }

  private run(request: Record<string, unknown>, beforeSend?: (pid: number) => Promise<void>): Promise<HelperResult> {
    if (process.platform !== 'win32') throw new Error('Windows required.');
    const script = this.options.scriptPath();
    if (!fs.existsSync(script)) throw new Error('Discord UI Automation helper unavailable.');
    return new Promise((resolve, reject) => {
      const child = execFile(powershell, ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script],
        { encoding: 'utf8', windowsHide: true, timeout: this.options.mode === 'zoom' ? 60000 : 30000, maxBuffer: 32768 }, (error, stdout) => {
          try {
            // Only a completed helper may report per-field results. A timeout or
            // signal can leave the UI between two writes.
            if (error && (error.killed || error.signal || typeof error.code !== 'number')) throw error;
            const result = JSON.parse(stdout.trim()) as HelperResult;
            if (typeof result?.ok !== 'boolean' || (error && result.ok)) throw new Error();
            if (!result.ok && process.env.TALKSYNC_PRESET_DIAGNOSTICS === '1') {
              const stage = /^[a-z-]{1,48}$/.test(result.failureStage ?? '') ? result.failureStage : 'unconfirmed';
              console.warn('[meeting-voice]', this.options.mode, request.op, stage, {
                attemptedMicrophone: result.attemptedMicrophone, attemptedProfile: result.attemptedProfile,
              });
            }
            resolve(result);
          } catch {
            if (process.env.TALKSYNC_PRESET_DIAGNOSTICS === '1') {
              console.warn('[meeting-voice]', this.options.mode, request.op, error?.killed ? 'timed-out' : 'invalid-reply');
            }
            reject(new Error('Discord UI operation did not complete.'));
          }
        });
      child.stdin?.on('error', () => {});
      void (async () => {
        if (!child.pid || !child.stdin) throw new Error();
        await beforeSend?.(child.pid);
        child.stdin.end(JSON.stringify({ ...request, parentPid: process.pid }) + '\n', 'utf8');
      })().catch(() => {
        child.stdin?.end();
        child.kill();
        reject(new Error('Discord recovery state could not be prepared.'));
      });
    });
  }

  private async target(pid: number, variant?: Edition) {
    const result = await this.options.listApps();
    if (!result.ok) return undefined;
    const candidates = result.apps.filter(app => {
      const name = edition(app.name, this.options.mode ?? 'discord');
      return name && (!variant || name === variant);
    });
    return candidates.find(app => app.pid === pid) ?? (variant && candidates.length === 1 ? candidates[0] : undefined);
  }

  private async recordHelper(entry: Journal, helperPid: number) {
    const helperStartUtcTicks = await processStart(helperPid);
    if (!helperStartUtcTicks) throw new Error('Discord settings helper exited.');
    this.save({ ...entry, helperPid, helperStartUtcTicks });
  }

  private async restoreEntry(entry: Journal): Promise<DiscordVoicePresetStatus> {
    const previous = await this.previousRecovery(entry);
    if (!previous) return { ok: true, active: false, pending: false };
    entry = previous;
    if (entry.helperPid && entry.helperStartUtcTicks) {
      if (await processStart(entry.helperPid, entry.helperStartUtcTicks, 2000) === entry.helperStartUtcTicks) {
        throw new Error('The previous Discord settings helper is still running.');
      }
    } else if (entry.helperPid) {
      try {
        process.kill(entry.helperPid, 0);
        return this.failure(msg('이전 Discord 설정 작업이 끝난 후 다시 시도하세요.', 'Wait for the previous Discord operation to finish, then retry.'));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      }
    }
    entry = { ...entry, phase: 'restoring', helperPid: undefined, helperStartUtcTicks: undefined };
    this.save(entry);
    if (entry.restoreMicrophone || entry.restoreProfile) {
      const app = await this.target(entry.pid, entry.edition);
      if (!app) return this.failure(msg('원래 Discord 앱 창을 연 뒤 설정 복구를 다시 시도하세요.', 'Open the original Discord app window and retry recovery.'));
      const result = await this.run({
        op: 'restore', pid: app.pid, original: entry.original, applied: entry.applied,
        restoreMicrophone: entry.restoreMicrophone, restoreProfile: entry.restoreProfile,
      }, helperPid => this.recordHelper(entry, helperPid));
      entry = { ...entry,
        restoreMicrophone: entry.restoreMicrophone && result.microphoneRestored !== true,
        restoreProfile: entry.restoreProfile && result.profileRestored !== true,
      };
      this.save(entry);
      if (entry.restoreMicrophone || entry.restoreProfile) return this.failure();
    }
    fs.unlinkSync(this.options.journalPath());
    this.ownedSession = undefined;
    return { ok: true, active: false, pending: false };
  }

  getStatus() {
    return this.serial(async () => {
      const entry = this.read();
      return { ok: true, active: Boolean(entry), pending: Boolean(entry && (entry.phase !== 'active' || this.ownedSession !== entry.sessionId || !entry.sessionId)) };
    });
  }

  restore() {
    return this.serial(async () => {
      const entry = this.read();
      return entry ? this.restoreEntry(entry) : { ok: true, active: false, pending: false };
    });
  }

  apply(captureName: string, pid: number) {
    return this.serial(async () => {
      if (process.platform !== 'win32' || !label(captureName) || !validPid(pid)) return this.failure();
      const existing = this.read();
      if (existing) {
        if (!existing.sessionId || this.ownedSession !== existing.sessionId || existing.phase !== 'active' || existing.captureName !== captureName || existing.pid !== pid) {
          return this.failure(msg('기존 Discord 설정을 먼저 복원하세요.', 'Restore the previous Discord settings first.'));
        }
        const current = await this.run({ op: 'snapshot', pid });
        if (!await this.guardAlive(existing)) {
          await this.restoreEntry(existing);
          return this.failure();
        }
        if (current.ok && settings(current.state) && sameSettings(current.state, existing.applied)) {
          return { ok: true, active: true, pending: false };
        }
        return this.failure();
      }

      const app = await this.target(pid);
      const variant = app && edition(app.name, this.options.mode ?? 'discord');
      if (!variant) return this.failure();
      const plan = await this.run({ op: 'plan', pid, targetMicName: captureName });
      if (!plan.ok || !settings(plan.original) || !settings(plan.applied)) return this.failure();
      const ownerStartUtcTicks = await processStart(process.pid);
      if (!ownerStartUtcTicks) return this.failure();
      const sessionId = randomUUID();
      let entry: Journal = {
        version: 1, phase: 'prepared', edition: variant, pid, captureName,
        original: plan.original, applied: plan.applied, sessionId, ownerPid: process.pid, ownerStartUtcTicks,
        restoreMicrophone: false, restoreProfile: false,
      };
      this.save(entry);
      this.ownedSession = sessionId;
      try {
        entry = await this.arm(entry);
        const result = await this.run({
          op: 'apply', pid, targetMicName: captureName, original: entry.original, applied: entry.applied,
        }, async helperPid => {
          if (!await this.guardAlive(entry)) {
            throw new Error('Discord recovery watchdog exited before apply.');
          }
          entry = { ...entry, restoreMicrophone: !sameMic(entry.original, entry.applied),
            restoreProfile: entry.original.profile !== entry.applied.profile };
          await this.recordHelper(entry, helperPid);
        });
        if (!result.ok || !settings(result.state) || !sameSettings(result.state, entry.applied)) {
          this.save({ ...entry,
            restoreMicrophone: entry.restoreMicrophone && result.attemptedMicrophone !== false,
            restoreProfile: entry.restoreProfile && result.attemptedProfile !== false,
          });
          throw new Error('Discord settings did not match the requested values.');
        }
        entry = {
          ...entry, applied: result.state,
          restoreMicrophone: entry.restoreMicrophone && result.attemptedMicrophone === true,
          restoreProfile: entry.restoreProfile && result.attemptedProfile === true,
        };
        this.save(entry);
        if (!await this.guardAlive(entry)) throw new Error('Discord recovery watchdog exited during apply.');
        this.save({ ...entry, phase: 'active' });
        return { ok: true, active: true, pending: false };
      } catch {
        const durable = this.read();
        if (durable) await this.restoreEntry(durable);
        return this.failure(msg('Discord 설정 적용이 완료되지 않았습니다. 복구 상태를 확인하세요.', 'Discord setup did not complete. Check the recovery status.'));
      }
    });
  }
}
