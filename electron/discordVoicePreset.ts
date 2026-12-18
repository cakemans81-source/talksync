import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { pickOsLocaleMessage as msg } from './localeUtil';

type Device = { display: string; option: string };
type VoiceSettings = { microphone: Device; profile: string; speaker?: Device };
type Edition = 'discord' | 'discordptb' | 'discordcanary' | 'zoom' | 'teams' | 'ms-teams' | 'msteams' | 'chrome';
export type MeetingVoiceMode = 'zoom' | 'teams' | 'goto';
type Journal = {
  version: 1;
  phase: 'prepared' | 'active' | 'restoring';
  edition: Edition;
  pid: number;
  captureName: string;
  speakerName?: string;
  speakerOnly?: boolean;
  restoreSpeaker?: boolean;
  partialRestore?: 'speaker' | 'microphone';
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
  attemptedSpeaker?: boolean;
  speakerRestored?: boolean;
  microphoneRestored?: boolean;
  profileRestored?: boolean;
};

function label(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 512 && !Array.from(value).some(char => char.charCodeAt(0) < 32);
}

function validMicrophone(mic: string) {
  return label(mic) &&
    /^(?:\d+\s*-\s*)?(?:CABLE-A\s+Output\s*\((?:\d+\s*-\s*)?VB-Audio\s+Virtual\s+Cable\s+A\)|CABLE\s+Output\s*\((?:\d+\s*-\s*)?VB-Audio\s+Virtual\s+Cable\))$/i.test(mic.trim());
}

export function validPair(mic: string, speaker: string) {
  return validMicrophone(mic) && label(speaker) &&
    /^(?:\d+\s*-\s*)?CABLE-B\s+Input\s*\((?:\d+\s*-\s*)?VB-Audio\s+Virtual\s+Cable\s+B\)$/i.test(speaker.trim());
}

// A Chrome PID may host several meetings. Keep only the process start time,
// window handle and a digest of the verified meeting path, never its URL.
function gotoCreation(profile: string): string | undefined {
  return /^goto:([1-9]\d{0,19}):[1-9]\d{0,19}:[a-fA-F0-9]{64}$/.exec(profile)?.[1];
}

function settings(value: unknown, speaker = false): value is VoiceSettings {
  const candidate = value as Partial<VoiceSettings> | null;
  return Boolean(candidate && label(candidate.microphone?.display) && label(candidate.microphone?.option) && label(candidate.profile) &&
    (speaker ? label(candidate.speaker?.display) && label(candidate.speaker?.option) : candidate.speaker === undefined));
}

function sameMic(a: VoiceSettings, b: VoiceSettings) {
  // The selected option is the identity; the collapsed control can render
  // the same device using a different prefix, suffix, or word order.
  return a.microphone.option === b.microphone.option;
}

function sameSettings(a: VoiceSettings, b: VoiceSettings) {
  return sameMic(a, b) && a.profile === b.profile && a.speaker?.option === b.speaker?.option;
}

function edition(name: string, mode: 'discord' | MeetingVoiceMode): Edition | undefined {
  const base = name.trim().toLowerCase().replace(/\.exe$/, '');
  const allowed: Record<'discord' | MeetingVoiceMode, readonly string[]> = {
    discord: ['discord', 'discordptb', 'discordcanary'], zoom: ['zoom'], teams: ['teams', 'ms-teams', 'msteams'], goto: ['chrome'],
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
    listApps: () => Promise<{ ok: boolean; apps: { pid: number; name: string; creationTime?: string }[] }>;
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
        !label(entry.captureName) || !settings(entry.original, entry.speakerName !== undefined) ||
        !settings(entry.applied, entry.speakerName !== undefined) ||
        (entry.edition === 'chrome' && (!gotoCreation(entry.original.profile) || entry.original.profile !== entry.applied.profile ||
          entry.restoreProfile || !validMicrophone(entry.captureName))) ||
        (entry.speakerName !== undefined
          ? (this.options.mode !== 'teams' && this.options.mode !== 'goto') || !validPair(entry.captureName, entry.speakerName) ||
            typeof entry.restoreSpeaker !== 'boolean' || typeof entry.speakerOnly !== 'boolean' ||
            (entry.speakerOnly && (entry.restoreMicrophone || entry.restoreProfile))
          : entry.restoreSpeaker !== undefined || entry.speakerOnly !== undefined) ||
        typeof entry.restoreMicrophone !== 'boolean' || typeof entry.restoreProfile !== 'boolean' ||
        (entry.partialRestore !== undefined && (!entry.speakerName || entry.speakerOnly ||
          entry.phase !== 'restoring' || !['speaker', 'microphone'].includes(entry.partialRestore))) ||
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
    if (this.options.mode === 'goto') message = msg(
      'Chrome에서 원래 GoTo 회의 탭을 열고 오디오 설정을 확인하세요.',
      'Open the original GoTo meeting tab in Chrome and check its audio settings.');
    else if (this.options.mode && this.options.mode !== 'discord') message = msg(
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

  private async target(pid: number, variant?: Edition, creationTime?: string) {
    const result = await this.options.listApps();
    if (!result.ok) return undefined;
    if (this.options.mode === 'goto') {
      return creationTime ? result.apps.find(app => app.pid === pid && app.creationTime === creationTime &&
        /^chrome\.exe$/i.test(app.name)) : undefined;
    }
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

  private async restoreEntry(entry: Journal, part?: 'speaker' | 'microphone'): Promise<DiscordVoicePresetStatus> {
    const previous = await this.previousRecovery(entry);
    if (!previous) return { ok: true, active: false, pending: false };
    entry = previous;
    // If the other direction failed to release, still release this direction
    // on Stop All. Keep the failed fields pending for explicit recovery.
    const finishingBoth = Boolean(part && entry.partialRestore && entry.partialRestore !== part);
    if (part) {
      if ((this.options.mode !== 'teams' && this.options.mode !== 'goto') || !entry.sessionId || this.ownedSession !== entry.sessionId ||
          (entry.phase !== 'active' && !entry.partialRestore)) return this.failure();
      if ((part === 'speaker' && !entry.speakerName) || (part === 'microphone' && entry.speakerOnly)) {
        return { ok: true, active: true, pending: false };
      }
      if (!entry.speakerName || entry.speakerOnly) part = undefined;
    }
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
    entry = { ...entry, phase: 'restoring', partialRestore: finishingBoth ? undefined : part,
      helperPid: undefined, helperStartUtcTicks: undefined };
    this.save(entry);
    const restoreMicrophone = part !== 'speaker' && entry.restoreMicrophone;
    const restoreProfile = part !== 'speaker' && entry.restoreProfile;
    const restoreSpeaker = part !== 'microphone' && entry.restoreSpeaker;
    if (restoreMicrophone || restoreProfile || restoreSpeaker) {
      const creationTime = entry.edition === 'chrome' ? gotoCreation(entry.original.profile) : undefined;
      const app = await this.target(entry.pid, entry.edition, creationTime);
      if (!app) return this.failure(msg('원래 Discord 앱 창을 연 뒤 설정 복구를 다시 시도하세요.', 'Open the original Discord app window and retry recovery.'));
      const result = await this.run({
        op: 'restore', pid: app.pid, creationTime, original: entry.original, applied: entry.applied,
        restoreMicrophone, restoreProfile, restoreSpeaker,
      }, helperPid => this.recordHelper(entry, helperPid));
      entry = { ...entry,
        restoreMicrophone: restoreMicrophone ? result.microphoneRestored !== true : entry.restoreMicrophone,
        restoreProfile: restoreProfile ? result.profileRestored !== true : entry.restoreProfile,
        restoreSpeaker: restoreSpeaker ? result.speakerRestored !== true : entry.restoreSpeaker,
      };
      this.save(entry);
      if ((restoreMicrophone && entry.restoreMicrophone) || (restoreProfile && entry.restoreProfile) ||
          (restoreSpeaker && entry.restoreSpeaker)) return this.failure();
    }
    if (finishingBoth) {
      if (entry.restoreMicrophone || entry.restoreProfile || entry.restoreSpeaker) return this.failure();
      part = undefined;
    }
    if (part) {
      if (!await this.guardAlive(entry)) return this.failure();
      if (part === 'speaker') {
        delete entry.original.speaker;
        delete entry.applied.speaker;
        delete entry.speakerName;
        delete entry.restoreSpeaker;
        delete entry.speakerOnly;
      } else {
        entry.speakerOnly = true;
      }
      this.save({ ...entry, phase: 'active', partialRestore: undefined });
      return { ok: true, active: true, pending: false };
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

  // The original Chrome tab may no longer exist. Only retire a failed full
  // restore after the user explicitly confirms they recovered it by hand.
  confirmGoToRecovery(confirm: () => Promise<boolean>) {
    return this.serial(async () => {
      const initial = this.read();
      if (this.options.mode !== 'goto' || !initial?.sessionId || initial.phase !== 'restoring' ||
          initial.partialRestore) return this.failure();
      const entry = await this.previousRecovery(initial);
      if (!entry) return { ok: true, active: false, pending: false };
      if (entry.helperPid && (!entry.helperStartUtcTicks ||
          await processStart(entry.helperPid) === entry.helperStartUtcTicks)) return this.failure();
      if (!(await confirm())) return this.failure();
      const current = this.read();
      if (current?.sessionId !== initial.sessionId || current.phase !== 'restoring' ||
          current.partialRestore || current.helperPid !== entry.helperPid) return this.failure();
      fs.unlinkSync(this.options.journalPath());
      this.ownedSession = undefined;
      return { ok: true, active: false, pending: false };
    });
  }

  restore() { return this.release(); }
  restoreSpeaker() { return this.release('speaker'); }
  restoreMicrophone() { return this.release('microphone'); }

  private release(part?: 'speaker' | 'microphone') {
    return this.serial(async () => {
      const entry = this.read();
      return entry ? this.restoreEntry(entry, part) : { ok: true, active: false, pending: false };
    });
  }

  apply(captureName: string, pid: number, speakerName?: string, speakerOnly = false, creationTime?: string) {
    return this.serial(async () => {
      if (process.platform !== 'win32' || !label(captureName) || !validPid(pid)) return this.failure();
      const paired = speakerName !== undefined;
      const goto = this.options.mode === 'goto';
      if (goto && (!validMicrophone(captureName) || typeof creationTime !== 'string' ||
          !/^[1-9]\d{0,19}$/.test(creationTime))) return this.failure();
      if (typeof speakerOnly !== 'boolean' || (speakerOnly && !paired) ||
          (paired && ((this.options.mode !== 'teams' && !goto) || !validPair(captureName, speakerName)))) return this.failure();
      let existing = this.read();
      if (goto && existing && (gotoCreation(existing.original.profile) !== creationTime ||
          existing.captureName !== captureName)) return this.failure();
      let upgrade: 'speaker' | 'microphone' | undefined;
      if (existing) {
        if (!existing.sessionId || this.ownedSession !== existing.sessionId || existing.phase !== 'active' ||
            existing.pid !== pid || (paired && existing.speakerName && existing.speakerName !== speakerName) ||
            (!paired && existing.speakerOnly)) {
          return this.failure(msg('기존 Discord 설정을 먼저 복원하세요.', 'Restore the previous Discord settings first.'));
        }
        if (!await this.guardAlive(existing)) {
          await this.restoreEntry(existing);
          return this.failure();
        }
        if (!existing.speakerOnly && existing.captureName !== captureName) {
          if (!paired || existing.speakerName || speakerOnly || !(await this.restoreEntry(existing)).ok) return this.failure();
          existing = undefined;
        } else if (paired && !existing.speakerName) {
          upgrade = 'speaker';
          speakerOnly = false; // The microphone is already owned by TX.
        } else if (existing.speakerOnly && !speakerOnly) {
          upgrade = 'microphone';
        } else {
          if (goto && !await this.target(pid, existing.edition, creationTime)) return this.failure();
          const current = await this.run({ op: 'snapshot', pid, targetSpeakerName: existing.speakerName,
            ...(goto && { creationTime, expectedProfile: existing.original.profile }) });
          if (current.ok && settings(current.state, Boolean(existing.speakerName)) &&
              (!goto || current.state.profile === existing.original.profile) && (existing.speakerOnly
            ? current.state.speaker?.option === existing.applied.speaker?.option
            : sameSettings(current.state, existing.applied))) {
            return { ok: true, active: true, pending: false };
          }
          return this.failure();
        }
      }

      const app = await this.target(pid, existing?.edition, creationTime);
      const variant = app && edition(app.name, this.options.mode ?? 'discord');
      if (!variant || app?.pid !== pid) return this.failure();
      const addTeamsSpeaker = this.options.mode === 'teams' && upgrade === 'speaker';
      const targets = { targetMicName: captureName, targetSpeakerName: speakerName, speakerOnly: paired ? (speakerOnly || addTeamsSpeaker) : undefined,
        ...(goto && { creationTime, expectedProfile: existing?.original.profile }) };
      const plan = await this.run({ op: 'plan', pid, ...targets });
      if (!plan.ok || !settings(plan.original, paired) || !settings(plan.applied, paired)) return this.failure();
      if (goto && (gotoCreation(plan.original.profile) !== creationTime || plan.applied.profile !== plan.original.profile ||
          (existing && plan.original.profile !== existing.original.profile))) return this.failure();
      const unchangedMic = sameMic(plan.original, plan.applied) && plan.original.profile === plan.applied.profile;
      if (speakerOnly && !unchangedMic) return this.failure();
      // Add the second direction in place. Do not release a running call or lose
      // its pre-call snapshot. Refuse to claim an intervening manual change.
      const original = { ...plan.original };
      if (existing && upgrade === 'speaker') {
        if (!unchangedMic || !sameMic(plan.original, existing.applied) ||
            (!addTeamsSpeaker && plan.original.profile !== existing.applied.profile)) return this.failure();
        original.microphone = existing.original.microphone;
        original.profile = existing.original.profile;
      } else if (existing && upgrade === 'microphone') {
        if (plan.original.speaker?.option !== existing.applied.speaker?.option ||
            plan.applied.speaker?.option !== existing.applied.speaker?.option) return this.failure();
        original.speaker = existing.original.speaker;
      }
      const ownerStartUtcTicks = existing?.ownerStartUtcTicks ?? await processStart(process.pid);
      if (!ownerStartUtcTicks) return this.failure();
      const sessionId = existing?.sessionId ?? randomUUID();
      let entry: Journal = {
        ...existing,
        version: 1, phase: 'prepared', edition: variant, pid, captureName,
        // A call panel can report a different noise profile than the main
        // settings page. Preserve the original TX recovery record unchanged.
        original, applied: addTeamsSpeaker && existing ? { ...plan.applied, profile: existing.applied.profile } : plan.applied,
        sessionId, ownerPid: process.pid, ownerStartUtcTicks,
        restoreMicrophone: existing?.restoreMicrophone ?? false, restoreProfile: existing?.restoreProfile ?? false,
        ...(paired && { speakerName, speakerOnly, restoreSpeaker: existing?.restoreSpeaker ?? false }),
      };
      if (!existing) {
        this.save(entry);
        this.ownedSession = sessionId;
      }
      try {
        if (!existing) entry = await this.arm(entry);
        const result = await this.run({
          op: 'apply', pid, ...targets, original: plan.original, applied: plan.applied,
        }, async helperPid => {
          if (!await this.guardAlive(entry)) {
            throw new Error('Discord recovery watchdog exited before apply.');
          }
          if (upgrade !== 'speaker') {
            entry.restoreMicrophone = !sameMic(entry.original, entry.applied);
            entry.restoreProfile = entry.original.profile !== entry.applied.profile;
          }
          if (paired && upgrade !== 'microphone') entry.restoreSpeaker = entry.original.speaker?.option !== entry.applied.speaker?.option;
          await this.recordHelper(entry, helperPid);
        });
        if (upgrade !== 'speaker') {
          entry.restoreMicrophone &&= result.attemptedMicrophone !== false;
          entry.restoreProfile &&= result.attemptedProfile !== false;
        }
        if (entry.restoreSpeaker && upgrade !== 'microphone') entry.restoreSpeaker = result.attemptedSpeaker !== false;
        if (!result.ok || !settings(result.state, paired) || !sameSettings(result.state, plan.applied)) {
          this.save(entry);
          throw new Error('Discord settings did not match the requested values.');
        }
        if (upgrade !== 'speaker') {
          entry.restoreMicrophone &&= result.attemptedMicrophone === true;
          entry.restoreProfile &&= result.attemptedProfile === true;
        }
        if (entry.restoreSpeaker && upgrade !== 'microphone') entry.restoreSpeaker = result.attemptedSpeaker === true;
        entry = { ...entry, applied: { ...result.state, profile: entry.applied.profile } };
        this.save(entry);
        if (!await this.guardAlive(entry)) throw new Error('Discord recovery watchdog exited during apply.');
        this.save({ ...entry, phase: 'active' });
        return { ok: true, active: true, pending: false };
      } catch {
        const durable = this.read();
        if (durable && (!upgrade || durable.phase !== 'active')) {
          if (upgrade && await this.guardAlive(durable)) {
            this.save({ ...durable, phase: 'restoring', partialRestore: upgrade });
            await this.restoreEntry(this.read()!, upgrade);
          } else {
            await this.restoreEntry(durable);
          }
        }
        return this.failure(msg('Discord 설정 적용이 완료되지 않았습니다. 복구 상태를 확인하세요.', 'Discord setup did not complete. Check the recovery status.'));
      }
    });
  }
}
