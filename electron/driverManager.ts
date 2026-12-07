import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { pickOsLocaleMessage } from './localeUtil';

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

const DRIVER_INF_CANDIDATES = ['TalkSyncAudio.inf', 'ComponentizedAudioSample.inf'] as const;

export function resolveBundledInfPath(driverDirs: readonly string[]): string | null {
  for (const dir of driverDirs) {
    if (!dir) continue;
    for (const infName of DRIVER_INF_CANDIDATES) {
      const candidate = path.join(dir, infName);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

export function parseDriverHelperJson(rawOutput: string): Record<string, unknown> | null {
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
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      /* keep scanning */
    }
  }
  return null;
}

export function evaluateDriverReadiness(params: {
  platform: string;
  helperExists: boolean;
  infPath: string | null;
  helperPayload: Record<string, unknown> | null;
  helperError?: string;
}): VirtualDriverStatus {
  const supported = params.platform === 'win32';
  const payload = params.helperPayload;

  const packageValid = Boolean(payload?.packageValid);
  const catTrusted = Boolean(payload?.catTrusted);
  const isTestCert = Boolean(payload?.isTestCert);
  const signer = typeof payload?.signer === 'string' ? payload.signer : '';
  const installed = Boolean(payload?.installed);
  const started = Boolean(payload?.started);
  const nodeCount = typeof payload?.nodeCount === 'number' ? payload.nodeCount : 0;
  const problemCode = typeof payload?.problemCode === 'number' ? payload.problemCode : 0;
  const payloadError = typeof payload?.error === 'string' ? payload.error : undefined;

  return {
    supported,
    helperAvailable: params.helperExists,
    packageReady: Boolean(params.infPath) && (payload ? packageValid : false),
    packageTrusted: catTrusted && !isTestCert,
    isTestCert,
    signer,
    installed,
    started,
    nodeCount,
    problemCode,
    ...(params.infPath ? { infPath: params.infPath } : {}),
    ...(params.helperError || payloadError ? { error: params.helperError || payloadError } : {}),
  };
}

function execHelper(exePath: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      exePath,
      args,
      { encoding: 'utf8', timeout: 15000, windowsHide: true },
      (err, stdout, stderr) => {
        const code = err && typeof (err as { code?: unknown }).code === 'number'
          ? ((err as { code: number }).code)
          : err
            ? 1
            : 0;
        resolve({ code, stdout: stdout || '', stderr: stderr || '' });
      }
    );
  });
}

function runElevatedInstall(exePath: string, infPath: string): Promise<number> {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "$OutputEncoding = [System.Text.Encoding]::UTF8",
    "$exe = $env:TALKSYNC_DRIVER_HELPER",
    "$inf = $env:TALKSYNC_DRIVER_INF",
    "$proc = Start-Process -FilePath $exe -ArgumentList @('--install', $inf) -Verb RunAs -Wait -PassThru -WindowStyle Hidden",
    'exit $proc.ExitCode',
  ].join('\n');

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      {
        env: {
          ...process.env,
          TALKSYNC_DRIVER_HELPER: exePath,
          TALKSYNC_DRIVER_INF: infPath,
        },
        timeout: 120000,
        windowsHide: true,
      },
      (err) => {
        if (!err) {
          resolve(0);
          return;
        }
        const msg = err.message || '';
        // UAC cancelled by user typically throws Win32 1223 ("The operation was canceled by the user")
        if (/1223|canceled by the user|사용자가 작업을 취소했습니다/i.test(msg)) {
          resolve(1223);
          return;
        }
        const numericCode = (err as { code?: unknown }).code;
        resolve(typeof numericCode === 'number' ? numericCode : 1);
      }
    );
  });
}

export class VirtualDriverManager {
  private readonly getHelperPath: () => string;
  private readonly getDriverDirs: () => string[];

  constructor(options: { getHelperPath: () => string; getDriverDirs: () => string[] }) {
    this.getHelperPath = options.getHelperPath;
    this.getDriverDirs = options.getDriverDirs;
  }

  async getStatus(): Promise<VirtualDriverStatus> {
    if (process.platform !== 'win32') {
      return evaluateDriverReadiness({
        platform: process.platform,
        helperExists: false,
        infPath: null,
        helperPayload: null,
      });
    }

    const exePath = this.getHelperPath();
    const helperExists = fs.existsSync(exePath);
    const infPath = resolveBundledInfPath(this.getDriverDirs());

    if (!helperExists) {
      return evaluateDriverReadiness({
        platform: process.platform,
        helperExists: false,
        infPath,
        helperPayload: null,
        helperError: pickOsLocaleMessage(
          '드라이버 설치 도우미(talksync-driver-setup.exe)를 찾을 수 없습니다.',
          'Driver setup helper (talksync-driver-setup.exe) was not found.'
        ),
      });
    }

    const args = infPath ? ['--dry-run', infPath] : ['--status'];
    const { stdout, stderr } = await execHelper(exePath, args);
    const parsed = parseDriverHelperJson(stdout);

    return evaluateDriverReadiness({
      platform: process.platform,
      helperExists: true,
      infPath,
      helperPayload: parsed,
      helperError: parsed ? undefined : stderr.trim() || undefined,
    });
  }

  async installDriver(): Promise<VirtualDriverInstallResult> {
    if (process.platform !== 'win32') {
      return {
        ok: false,
        reason: pickOsLocaleMessage(
          '가상 오디오 드라이버 설치는 Windows 환경에서만 지원됩니다.',
          'Virtual audio driver installation is only supported on Windows.'
        ),
      };
    }

    const currentStatus = await this.getStatus();
    if (!currentStatus.helperAvailable) {
      return { ok: false, reason: currentStatus.error, status: currentStatus };
    }
    if (!currentStatus.infPath || !currentStatus.packageReady) {
      return {
        ok: false,
        reason: pickOsLocaleMessage(
          '설치 앱에 포함된 TalkSync 가상 드라이버 파일(.inf/.sys/.cat)이 없습니다.',
          'No TalkSync virtual driver package (.inf/.sys/.cat) is bundled in this build.'
        ),
        status: currentStatus,
      };
    }
    if (!currentStatus.packageTrusted) {
      return {
        ok: false,
        reason: pickOsLocaleMessage(
          '드라이버 카탈로그 서명이 신뢰되지 않았습니다(Microsoft Attestation 서명 필요).',
          'Driver catalog signature is not trusted (Microsoft Attestation signature required).'
        ),
        status: currentStatus,
      };
    }

    const exitCode = await runElevatedInstall(this.getHelperPath(), currentStatus.infPath);
    const afterStatus = await this.getStatus();

    if (exitCode === 1223) {
      return {
        ok: false,
        cancelled: true,
        reason: pickOsLocaleMessage(
          '관리자 권한(UAC) 승인이 취소되었습니다.',
          'Administrator permission (UAC) prompt was cancelled.'
        ),
        status: afterStatus,
      };
    }

    if (exitCode === 52 || afterStatus.problemCode === 52) {
      return {
        ok: false,
        problemCode: 52,
        reason: pickOsLocaleMessage(
          'Windows가 드라이버 서명을 거부했습니다(오류 코드 52). Microsoft Attestation 서명본이 필요합니다.',
          'Windows rejected the driver signature (Code 52). Microsoft Attestation signing is required.'
        ),
        status: afterStatus,
      };
    }

    if (exitCode !== 0 && !afterStatus.started) {
      return {
        ok: false,
        problemCode: afterStatus.problemCode || undefined,
        reason:
          afterStatus.error ||
          pickOsLocaleMessage(
            `가상 오디오 드라이버 설치에 실패했습니다(코드 ${exitCode}).`,
            `Virtual audio driver installation failed (exit code ${exitCode}).`
          ),
        status: afterStatus,
      };
    }

    return {
      ok: true,
      needReboot: !afterStatus.started,
      status: afterStatus,
    };
  }
}
