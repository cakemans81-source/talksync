param(
  [Parameter(Mandatory = $false)]
  [string]$Thumbprint,

  [Parameter(Mandatory = $false)]
  [string]$TimestampUrl = "http://timestamp.digicert.com",

  [Parameter(Mandatory = $false)]
  [string]$SignToolPath,

  [Parameter(Mandatory = $false)]
  [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$windowsPowerShellModulePaths = @(
  (Join-Path $HOME "Documents\WindowsPowerShell\Modules"),
  (Join-Path $env:ProgramFiles "WindowsPowerShell\Modules"),
  (Join-Path $env:SystemRoot "system32\WindowsPowerShell\v1.0\Modules")
)
$env:PSModulePath = ($windowsPowerShellModulePaths -join [System.IO.Path]::PathSeparator)

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$SignScript = Join-Path $PSScriptRoot "sign-win.ps1"
$VerifyScript = Join-Path $PSScriptRoot "verify-win-signatures.ps1"
$DistDir = Join-Path $RepoRoot "dist-electron"
$PrepackagedDir = Join-Path $DistDir "win-unpacked"

function Fail([string]$Message) {
  Write-Error $Message
  exit 1
}

function Invoke-External {
  param(
    [string]$FilePath,
    [string[]]$Arguments
  )

  if ($DryRun) {
    Write-Host "[DRY-RUN] $FilePath $($Arguments -join ' ')"
    return
  }

  & $FilePath @Arguments
  if ($LASTEXITCODE -ne 0) {
    Fail "Command failed with exit code $LASTEXITCODE`: $FilePath $($Arguments -join ' ')"
  }
}

function Assert-WorkspaceChildPath([string]$PathValue, [string]$ExpectedName) {
  $fullPath = [System.IO.Path]::GetFullPath($PathValue)
  $rootPath = [System.IO.Path]::GetFullPath($RepoRoot)
  if (-not $fullPath.StartsWith($rootPath, [System.StringComparison]::OrdinalIgnoreCase)) {
    Fail "Refusing to operate outside the repository: $fullPath"
  }

  if ([System.IO.Path]::GetFileName($fullPath) -ne $ExpectedName) {
    Fail "Refusing to clean unexpected path: $fullPath"
  }

  return $fullPath
}

function Clear-ReleaseOutput {
  $safeDistDir = Assert-WorkspaceChildPath $DistDir "dist-electron"
  if (Test-Path -LiteralPath $safeDistDir) {
    Write-Host "Cleaning release output: $safeDistDir"
    Remove-Item -LiteralPath $safeDistDir -Recurse -Force
  }
}

if (-not $DryRun -and [string]::IsNullOrWhiteSpace($Thumbprint)) {
  $store = [System.Security.Cryptography.X509Certificates.X509Store]::new(
    [System.Security.Cryptography.X509Certificates.StoreName]::My,
    [System.Security.Cryptography.X509Certificates.StoreLocation]::CurrentUser
  )
  try {
    $store.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadOnly)
    $detectedCert = $store.Certificates |
      Where-Object {
        $_.HasPrivateKey -and
        $_.Subject -match 'IRU' -and
        ($_.Extensions | Where-Object {
          $_ -is [System.Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension] -and
          ($_.EnhancedKeyUsages | Where-Object { $_.Value -eq '1.3.6.1.5.5.7.3.3' })
        })
      } |
      Sort-Object NotAfter -Descending |
      Select-Object -First 1
  } finally {
    $store.Close()
  }
  if ($null -eq $detectedCert) {
    Fail "No IRU code-signing certificate found in CurrentUser\My. Connect the EV USB token or pass -Thumbprint."
  }
  $Thumbprint = $detectedCert.Thumbprint
  Write-Host "Detected code-signing certificate in CurrentUser\My ($($detectedCert.Subject))."
}

if ([string]::IsNullOrWhiteSpace($TimestampUrl)) {
  Fail "Timestamp URL is required."
}

Write-Host "TalkSync Windows release build"
Write-Host "Repo: $RepoRoot"
Write-Host "Timestamp URL: $TimestampUrl"
Write-Host "Mode: $(if ($DryRun) { 'dry-run' } else { 'real build/sign/verify' })"
Write-Host ""
Write-Host "Important: electron-builder signs the unpacked Electron app & helpers, and"
Write-Host "Inno Setup 6 (ISCC.exe) builds & EV-signs the uninstaller and TalkSync-Setup-v<version>.exe."
Write-Host ""

Push-Location $RepoRoot
try {
  if ($DryRun) {
    Write-Host "[DRY-RUN] would clean release output: $DistDir"
  } else {
    Clear-ReleaseOutput
  }

  Invoke-External "npm" @("run", "build:app")

  if ($DryRun) {
    Write-Host "[DRY-RUN] would set TALKSYNC_WIN_CERT_THUMBPRINT for electron-builder & Inno Setup signing"
    Write-Host "[DRY-RUN] would set TALKSYNC_WIN_TIMESTAMP_URL=$TimestampUrl"
    Write-Host "[DRY-RUN] npx electron-builder --win dir --publish never"
    Invoke-External "node" @("scripts/build-inno.mjs", "--dry-run")
  } else {
    $env:TALKSYNC_WIN_CERT_THUMBPRINT = $Thumbprint
    $env:TALKSYNC_WIN_TIMESTAMP_URL = $TimestampUrl
    if (-not [string]::IsNullOrWhiteSpace($SignToolPath)) {
      $env:TALKSYNC_SIGNTOOL_PATH = $SignToolPath
    }

    Invoke-External "npx" @(
      "electron-builder",
      "--win",
      "dir",
      "--publish",
      "never"
    )

    Invoke-External "node" @("scripts/build-inno.mjs")
  }

  if ($DryRun) {
    Write-Host "[DRY-RUN] would run scripts/verify-win-signatures.ps1"
    Invoke-External "node" @("scripts/verify-updater-release.mjs")
    return
  }

  Invoke-External "powershell" @(
    "-ExecutionPolicy", "Bypass",
    "-File", $VerifyScript,
    "-DistDir", $DistDir
  )
  Invoke-External "node" @("scripts/verify-updater-release.mjs")
} finally {
  Pop-Location
}
