import { execFile } from 'child_process';
import { win32 } from 'path';
import { INSTALLER_IDENTITY_FUNCTION } from './versionCheck';

const failures = {
  powershell: ['Windows PowerShell을 실행할 수 없습니다.', 'Cannot run Windows PowerShell.'],
  module: ['Windows 서명 검증 모듈을 불러올 수 없습니다.', 'Cannot load the Windows signature verification module.'],
  signature: ['설치 파일 전자서명이 유효하지 않습니다.', 'The installer digital signature is invalid.'],
  appSignature: ['현재 앱의 전자서명이 유효하지 않습니다.', 'The current app digital signature is invalid.'],
  signer: ['설치 파일과 현재 앱의 서명자가 일치하지 않습니다.', 'The installer signer does not match the current app signer.'],
  version: ['설치 파일 버전이 확인된 릴리스 버전과 일치하지 않습니다.', 'The installer version does not match the verified release.'],
  verification: ['설치 파일의 전자서명과 버전을 확인할 수 없습니다.', 'Cannot verify the installer digital signature and version.'],
} as const;

type Failure = keyof typeof failures;
type VerificationResult = { ok: true } | { ok: false; code: Failure; reason: string };
const successMarker = 'TALKSYNC_INSTALLER_VERIFIED';

export async function verifyInstallerAuthenticode(
  installerPath: string,
  expectedVersion: string,
  selfExePath: string,
  ko: boolean,
): Promise<VerificationResult> {
  const fail = (code: Failure): VerificationResult => ({ ok: false, code, reason: failures[code][ko ? 0 : 1] });
  const systemRoot = process.env.SystemRoot;
  if (process.platform !== 'win32' || !systemRoot || !/^[A-Za-z]:[\\/]/.test(systemRoot)) {
    return fail('powershell');
  }

  const psHome = win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0');
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === 'psmodulepath') delete env[key];
  }
  env.PSModulePath = win32.join(psHome, 'Modules');
  const script = [
    "$ErrorActionPreference = 'Stop'",
    // Windows PowerShell can adjust the module search path on startup.
    "$env:PSModulePath = [System.IO.Path]::Combine($PSHOME, 'Modules')",
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "$OutputEncoding = [System.Text.Encoding]::UTF8",
    "try {",
    "  Import-Module ([System.IO.Path]::Combine($PSHOME, 'Modules', 'Microsoft.PowerShell.Security', 'Microsoft.PowerShell.Security.psd1'))",
    "} catch { exit 21 }",
    "$target = $env:TALKSYNC_VERIFY_TARGET",
    "$self = $env:TALKSYNC_SELF_EXE",
    "$sig = $null",
    "for ($attempt = 1; $attempt -le 15; $attempt++) {",
    "  try {",
    "    $sig = Get-AuthenticodeSignature -LiteralPath $target",
    "    break",
    "  } catch [System.IO.IOException], [System.UnauthorizedAccessException] {",
    "    if ($attempt -ge 15) { throw }",
    "    Start-Sleep -Milliseconds 350",
    "  }",
    "}",
    "if ($null -eq $sig -or $sig.Status -ne 'Valid' -or $null -eq $sig.SignerCertificate) {",
    "  exit 22",
    "}",
    INSTALLER_IDENTITY_FUNCTION,
    "$selfSig = Get-AuthenticodeSignature -LiteralPath $self",
    "if ($selfSig.Status -ne 'Valid' -or [string]::IsNullOrWhiteSpace($selfSig.SignerCertificate.Thumbprint)) { exit 25 }",
    "if ($sig.SignerCertificate.Thumbprint -ne $selfSig.SignerCertificate.Thumbprint) { exit 23 }",
    // Inno Setup pads its FileVersion resource with trailing spaces.
    "$actualVersion = ([string](Get-Item -LiteralPath $target).VersionInfo.FileVersion).TrimEnd([char]' ')",
    "if (-not (Test-TalkSyncInstallerIdentity $sig.Status $sig.SignerCertificate.Thumbprint $selfSig.Status $selfSig.SignerCertificate.Thumbprint $actualVersion $env:TALKSYNC_EXPECTED_VERSION)) {",
    "  exit 24",
    "}",
    `[Console]::WriteLine('${successMarker}')`,
  ].join('\n');

  return new Promise((resolve) => {
    execFile(
      win32.join(psHome, 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      {
        env: {
          ...env,
          TALKSYNC_VERIFY_TARGET: installerPath,
          TALKSYNC_SELF_EXE: selfExePath,
          TALKSYNC_EXPECTED_VERSION: expectedVersion,
        },
        timeout: 30000,
        windowsHide: true,
      },
      (error, stdout) => {
        switch (error?.code) {
          case 'ENOENT':
          case 'EACCES':
            resolve(fail('powershell'));
            return;
          case 21:
            resolve(fail('module'));
            return;
          case 22:
            resolve(fail('signature'));
            return;
          case 23:
            resolve(fail('signer'));
            return;
          case 24:
            resolve(fail('version'));
            return;
          case 25:
            resolve(fail('appSignature'));
            return;
        }
        resolve(!error && stdout.trim() === successMarker ? { ok: true } : fail('verification'));
      },
    );
  });
}
