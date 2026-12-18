import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import fs from 'fs';
import { pickOsLocaleMessage } from './localeUtil';

export type CaptureTargetApp = {
  pid: number;
  creationTime: string;
  name: string;
  title: string;
  hasActiveAudio: boolean;
};

export type AppAudioChunk = {
  pcmBase64: string;
  level: number;
  streamEnded?: boolean;
};

export type AppAudioEndedInfo = {
  pid: number;
  reason?: string;
};

const FRAME_BYTES = 3200; // 1600 samples * 2 bytes (100ms @ 16kHz PCM16)
const MAX_SILENT_FRAMES = 25; // 2.5s trailing silence after speech
const MIN_RMS = 0.0006;
const EMPTY_PCM: Buffer<ArrayBufferLike> = Buffer.alloc(0);
const MAX_STDERR_BUF_CHARS = 16384;

let inFlightListApps: Promise<{ ok: boolean; apps: CaptureTargetApp[]; reason?: string }> | null = null;

const PRIORITY_APP_KEYWORDS = [
  'discord',
  'zoom',
  'teams',
  'wechat',
  'weixin',
  'kakaotalk',
  'line',
  'slack',
  'chrome',
  'msedge',
  'whale',
  'firefox',
];

function isPriorityApp(app: CaptureTargetApp): boolean {
  const haystack = `${app.name} ${app.title}`.toLowerCase();
  return PRIORITY_APP_KEYWORDS.some((kw) => haystack.includes(kw));
}

function parseAndSortApps(rawJson: string): CaptureTargetApp[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const valid: CaptureTargetApp[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const pid = typeof obj.pid === 'number' ? obj.pid : Number(obj.pid);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    const creationTime = typeof obj.creationTime === 'string' ? obj.creationTime : '';
    if (!/^[1-9]\d{0,19}$/.test(creationTime)) continue;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    if (!name && !title) continue;
    valid.push({
      pid,
      creationTime,
      name: name || 'unknown.exe',
      title: title || name || `PID ${pid}`,
      hasActiveAudio: Boolean(obj.hasActiveAudio),
    });
  }

  return valid.sort((a, b) => {
    if (a.hasActiveAudio !== b.hasActiveAudio) return a.hasActiveAudio ? -1 : 1;
    const aPri = isPriorityApp(a);
    const bPri = isPriorityApp(b);
    if (aPri !== bPri) return aPri ? -1 : 1;
    return (a.title || a.name).toLowerCase().localeCompare((b.title || b.name).toLowerCase());
  });
}

function computePcm16Rms(frame: Buffer): number {
  const samples = Math.floor(frame.length / 2);
  if (samples === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const int16 = frame.readInt16LE(i * 2);
    const norm = int16 < 0 ? int16 / 32768 : int16 / 32767;
    sum += norm * norm;
  }
  return Math.sqrt(sum / samples);
}

export async function listCaptureApps(
  exePath: string,
  excludePid: number
): Promise<{ ok: boolean; apps: CaptureTargetApp[]; reason?: string }> {
  if (process.platform !== 'win32') {
    return {
      ok: false,
      apps: [],
      reason: pickOsLocaleMessage(
        '앱별 오디오 캡처는 Windows 환경에서만 지원됩니다.',
        'Per-app audio capture is only supported on Windows.'
      ),
    };
  }
  if (!fs.existsSync(exePath)) {
    return {
      ok: false,
      apps: [],
      reason: pickOsLocaleMessage(
        'Windows 앱 오디오 캡처 바이너리를 찾을 수 없습니다.',
        'Windows app audio capture helper binary was not found.'
      ),
    };
  }

  if (inFlightListApps) return inFlightListApps;

  inFlightListApps = new Promise<{ ok: boolean; apps: CaptureTargetApp[]; reason?: string }>((resolve) => {
    execFile(
      exePath,
      ['--list', '--exclude-pid', String(excludePid)],
      { encoding: 'utf8', timeout: 5000, windowsHide: true },
      (err, stdout) => {
        if (err) {
          resolve({ ok: false, apps: [], reason: err.message });
          return;
        }
        resolve({ ok: true, apps: parseAndSortApps(stdout) });
      }
    );
  }).finally(() => {
    inFlightListApps = null;
  });

  return inFlightListApps;
}

export function isTeamsCaptureTarget(app: CaptureTargetApp, pid: number, creationTime: string): boolean {
  return app.pid === pid && app.creationTime === creationTime &&
    /^(?:ms-teams|teams|msteams)\.exe$/i.test(app.name);
}

export class AppAudioCaptureManager {
  private child: ChildProcessWithoutNullStreams | null = null;
  private stopping = false;
  private duckPercent = 100;
  private generation = 0;
  private retiring: Promise<boolean> | null = null;

  constructor(
    private readonly spawnHelper: typeof spawn = spawn,
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly helperExists: (path: string) => boolean = fs.existsSync,
  ) {}

  setDuckPercent(percent: number): void {
    const clamped = Math.max(0, Math.min(100, Math.round(Number.isFinite(percent) ? percent : 100)));
    this.duckPercent = clamped;
    if (this.child && !this.stopping && this.child.stdin.writable) {
      try {
        this.child.stdin.write(`VOL ${clamped}\n`);
      } catch {
        // ignore pipe write race during teardown
      }
    }
  }

  stop(): void {
    this.generation++;
    const proc = this.child;
    if (!proc) return;
    this.stopping = true;
    this.child = null;
    const retiring = new Promise<boolean>((resolve) => {
      if (proc.exitCode !== null || proc.signalCode !== null) return resolve(true);
      const timer = setTimeout(() => resolve(false), 2000);
      proc.once('exit', () => { clearTimeout(timer); resolve(true); });
    });
    this.retiring = retiring;
    void retiring.then((exited) => { if (exited && this.retiring === retiring) this.retiring = null; });
    try {
      if (proc.stdin.writable) {
        proc.stdin.write('VOL 100\n');
      }
      proc.stdin.end();
    } catch {
      // ignore
    }
    setTimeout(() => {
      try {
        if (proc.exitCode === null) {
          proc.kill();
        }
      } catch {
        // ignore
      }
    }, 400).unref();
  }

  async start(
    exePath: string,
    pid: number,
    creationTime: string,
    onChunk: (chunk: AppAudioChunk) => void,
    onEnded: (info: AppAudioEndedInfo) => void,
    authorize?: () => Promise<'process' | 'teams-output' | 'cancel'>
  ): Promise<{ ok: boolean; reason?: string }> {
    this.stop();
    const generation = this.generation;
    if (this.retiring && !(await this.retiring)) {
      return { ok: false, reason: 'Previous capture has not stopped.' };
    }
    if (this.generation !== generation) return { ok: false, reason: 'Capture was replaced.' };

    if (this.platform !== 'win32') {
      return {
        ok: false,
        reason: pickOsLocaleMessage(
          '앱별 오디오 캡처는 Windows 환경에서만 지원됩니다.',
          'Per-app audio capture is only supported on Windows.'
        ),
      };
    }
    if (!this.helperExists(exePath)) {
      return {
        ok: false,
        reason: pickOsLocaleMessage(
          'Windows 앱 오디오 캡처 바이너리를 찾을 수 없습니다.',
          'Windows app audio capture helper binary was not found.'
        ),
      };
    }
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || typeof creationTime !== 'string' || !/^[1-9]\d{0,19}$/.test(creationTime)) {
      return {
        ok: false,
        reason: pickOsLocaleMessage('유효하지 않은 프로세스 ID입니다.', 'Invalid target process ID.'),
      };
    }

    const mode = authorize ? await authorize() : 'process';
    if (this.generation !== generation || mode === 'cancel') {
      return { ok: false, reason: pickOsLocaleMessage('듣기를 취소했습니다.', 'Listening cancelled.') };
    }
    const args = ['--pid', String(pid), '--creation-time', creationTime, '--duck', String(this.duckPercent)];
    if (mode === 'teams-output') args.push('--teams-output');
    return new Promise((resolve) => {
      const proc = this.spawnHelper(exePath, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });

      this.child = proc;
      this.stopping = false;

      let settled = false;
      let pendingPcm: Buffer<ArrayBufferLike> = Buffer.alloc(0);
      let stderrBuf = '';
      let trailingSilent = MAX_SILENT_FRAMES;
      let exitReason: string | undefined;

      const finishStart = (res: { ok: boolean; reason?: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(readyTimer);
        resolve(res);
      };

      const readyTimer = setTimeout(() => {
        if (!settled) {
          if (this.child === proc) this.stop();
          finishStart({
            ok: false,
            reason: pickOsLocaleMessage(
              '앱 오디오 캡처 초기화 시간이 초과되었습니다.',
              'App audio capture initialization timed out.'
            ),
          });
        }
      }, 4500);

      proc.stdout.on('data', (chunk: Buffer) => {
        if (this.child !== proc || this.stopping) return;
        pendingPcm = pendingPcm.length === 0 ? chunk : Buffer.concat([pendingPcm, chunk]);

        let offset = 0;
        while (offset + FRAME_BYTES <= pendingPcm.length) {
          const frame = pendingPcm.subarray(offset, offset + FRAME_BYTES);
          offset += FRAME_BYTES;

          const rms = computePcm16Rms(frame);
          let forward = false;
          let streamEnded = false;
          if (rms >= MIN_RMS) {
            trailingSilent = 0;
            forward = true;
          } else if (trailingSilent < MAX_SILENT_FRAMES) {
            trailingSilent += 1;
            forward = true;
            if (trailingSilent === MAX_SILENT_FRAMES) {
              streamEnded = true;
            }
          }

          if (forward) {
            const level = Math.round(Math.min(1, rms * 6) * 100) / 100;
            onChunk({
              pcmBase64: frame.toString('base64'),
              level,
              ...(streamEnded && { streamEnded: true }),
            });
          }
        }
        pendingPcm =
          offset === 0
            ? pendingPcm
            : offset >= pendingPcm.length
              ? EMPTY_PCM
              : Buffer.from(pendingPcm.subarray(offset));
      });

      proc.stderr.on('data', (chunk: Buffer) => {
        stderrBuf += chunk.toString('utf8');
        if (stderrBuf.length > MAX_STDERR_BUF_CHARS) {
          stderrBuf = stderrBuf.slice(-8192);
        }
        let idx = stderrBuf.indexOf('\n');
        while (idx >= 0) {
          const line = stderrBuf.slice(0, idx).trim();
          stderrBuf = stderrBuf.slice(idx + 1);
          if (line) {
            try {
              const ev = JSON.parse(line) as { event?: string; message?: string };
              if (ev.event === 'ready') {
                finishStart(this.child === proc && !this.stopping ? { ok: true } : { ok: false, reason: 'Capture was replaced' });
              } else if (ev.event === 'teams-output-unavailable') {
                exitReason = pickOsLocaleMessage(
                  'Teams 통화 스피커를 확인할 수 없습니다. 통화에 입장한 뒤 스피커 하나를 선택하고 듣기를 시작하세요.',
                  'Cannot identify the Teams speaker. Join the call, select one speaker, then start listening.'
                );
                finishStart({ ok: false, reason: exitReason });
              } else if (ev.event === 'error') {
                const reason =
                  ev.message ||
                  pickOsLocaleMessage(
                    'WASAPI 앱 오디오 캡처에 실패했습니다.',
                    'WASAPI app audio capture failed.'
                  );
                exitReason = reason;
                finishStart({ ok: false, reason });
              } else if (ev.event === 'target-exited') {
                exitReason = pickOsLocaleMessage(
                  '선택한 앱이 종료되어 오디오 캡처를 중지했습니다.',
                  'Audio capture stopped because the selected app closed.'
                );
              }
            } catch {
              // ignore non-JSON stderr line
            }
          }
          idx = stderrBuf.indexOf('\n');
        }
      });

      proc.on('error', (err) => {
        const isCurrent = this.child === proc;
        if (isCurrent) this.child = null;
        const reason =
          err.message ||
          pickOsLocaleMessage(
            '앱 오디오 캡처 프로세스 실행 실패',
            'Failed to launch app audio capture helper.'
          );
        finishStart({ ok: false, reason });
        if (isCurrent && !this.stopping && settled) {
          onEnded({ pid, reason });
        }
      });

      proc.on('exit', (code) => {
        const isCurrent = this.child === proc;
        const wasStopping = this.stopping || !isCurrent;
        if (isCurrent) this.child = null;
        if (!settled) {
          finishStart({
            ok: false,
            reason:
              exitReason ||
              pickOsLocaleMessage(
                `앱 오디오 캡처가 시작 중 종료되었습니다 (code ${code ?? -1})`,
                `App audio capture exited during startup (code ${code ?? -1})`
              ),
          });
        } else if (!wasStopping) {
          onEnded({ pid, reason: exitReason });
        }
      });
    });
  }
}
