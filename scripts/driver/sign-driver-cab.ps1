<#
.SYNOPSIS
  EV-sign TalkSync virtual audio driver (.sys -> Inf2Cat -> .cat -> makecab -> .cab).

.DESCRIPTION
  Builds and EV-signs the Microsoft Partner Center Hardware Dev Center attestation CAB
  from a staged driver folder containing INF + SYS + talksync.cat.
  Never reads or automates SafeNet PINs (SafeNet Authentication Client handles the USB prompt).

.PARAMETER StageDir
  Folder containing TalkSyncAudio.inf + TalkSyncAudio.sys (or legacy pair) and talksync.cat.

.PARAMETER OutCabDir
  Output folder where the driver copy and signed TalkSyncAudioDriver_Attestation.cab will be written.

.PARAMETER Thumbprint
  Optional 40-char SHA-1 certificate thumbprint. Auto-detects IRU code-signing cert in CurrentUser\My when omitted.

.PARAMETER TimestampUrl
  RFC 3161 timestamp server URL (default: http://timestamp.digicert.com).

.PARAMETER DryRun
  Print commands without modifying files or calling signtool.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$StageDir,

  [Parameter(Mandatory = $true)]
  [string]$OutCabDir,

  [Parameter(Mandatory = $false)]
  [string]$Thumbprint,

  [Parameter(Mandatory = $false)]
  [string]$TimestampUrl = "http://timestamp.digicert.com",

  [Parameter(Mandatory = $false)]
  [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Fail([string]$Message) {
  Write-Error $Message
  exit 1
}

function Find-WinKitTool([string]$ExeName) {
  $patterns = @()
  if (-not [string]::IsNullOrWhiteSpace(${env:ProgramFiles(x86)})) {
    $patterns += (Join-Path ${env:ProgramFiles(x86)} "Windows Kits\10\bin\*\x64\$ExeName")
    $patterns += (Join-Path ${env:ProgramFiles(x86)} "Windows Kits\10\bin\*\x86\$ExeName")
    $patterns += (Join-Path ${env:ProgramFiles(x86)} "Windows Kits\10\bin\x86\$ExeName")
  }
  $found = @()
  foreach ($pat in $patterns) {
    $found += @(Resolve-Path -Path $pat -ErrorAction SilentlyContinue | ForEach-Object { $_.Path })
  }
  $cmd = Get-Command $ExeName -ErrorAction SilentlyContinue
  if ($null -ne $cmd) {
    $found += $cmd.Source
  }
  $selected = $found |
    Where-Object { -not [string]::IsNullOrWhiteSpace($_) } |
    Sort-Object `
      @{ Expression = { if ($_ -match "\\x64\\") { 1 } else { 0 } }; Descending = $true },
      @{ Expression = { $_ }; Descending = $true } |
    Select-Object -First 1

  if ([string]::IsNullOrWhiteSpace($selected)) {
    if ($DryRun) {
      Write-Warning "$ExeName not found; dry-run will use placeholder <$ExeName>."
      return "<$ExeName>"
    }
    Fail "$ExeName was not found in Windows Kits 10 SDK/WDK."
  }
  return $selected
}

if (-not (Test-Path -LiteralPath $StageDir -PathType Container)) {
  Fail "StageDir not found: $StageDir"
}
$StageDir = (Resolve-Path -LiteralPath $StageDir).Path

$infName = if (Test-Path -LiteralPath (Join-Path $StageDir "TalkSyncAudio.inf")) {
  "TalkSyncAudio.inf"
} elseif (Test-Path -LiteralPath (Join-Path $StageDir "ComponentizedAudioSample.inf")) {
  "ComponentizedAudioSample.inf"
} else {
  Fail "No TalkSync driver INF found in $StageDir"
}

$sysName = if (Test-Path -LiteralPath (Join-Path $StageDir "TalkSyncAudio.sys")) {
  "TalkSyncAudio.sys"
} elseif (Test-Path -LiteralPath (Join-Path $StageDir "TabletAudioSample.sys")) {
  "TabletAudioSample.sys"
} else {
  Fail "No TalkSync driver SYS found in $StageDir"
}

$catName = "talksync.cat"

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
    Fail "No IRU EV code-signing certificate found in CurrentUser\My. Connect the SafeNet EV USB token or pass -Thumbprint."
  }
  $Thumbprint = $detectedCert.Thumbprint
  Write-Host "Detected EV certificate: $($detectedCert.Subject)"
}

$normalizedThumbprint = if ([string]::IsNullOrWhiteSpace($Thumbprint)) {
  "<THUMBPRINT>"
} else {
  ($Thumbprint -replace "\s", "").ToUpperInvariant()
}

$signTool = Find-WinKitTool "signtool.exe"
$inf2Cat = Find-WinKitTool "inf2cat.exe"

$driverSubDir = Join-Path $OutCabDir "TalkSyncAudioDriver"
$cabName = "TalkSyncAudioDriver_Attestation.cab"
$cabPath = Join-Path $OutCabDir $cabName

Write-Host "TalkSync Kernel Driver CAB Signing Pipeline"
Write-Host "StageDir : $StageDir"
Write-Host "OutCabDir: $OutCabDir"
Write-Host "INF / SYS: $infName / $sysName"

if ($DryRun) {
  Write-Host "[DRY-RUN] Copy $infName, $sysName into $driverSubDir"
  Write-Host "[DRY-RUN] $signTool sign /sha1 $normalizedThumbprint /fd SHA256 /tr $TimestampUrl /td SHA256 `"$driverSubDir\$sysName`""
  Write-Host "[DRY-RUN] $inf2Cat /driver:`"$driverSubDir`" /os:10_X64"
  Write-Host "[DRY-RUN] $signTool sign /sha1 $normalizedThumbprint /fd SHA256 /tr $TimestampUrl /td SHA256 `"$driverSubDir\$catName`""
  Write-Host "[DRY-RUN] makecab.exe -> `"$cabPath`""
  Write-Host "[DRY-RUN] $signTool sign /sha1 $normalizedThumbprint /fd SHA256 /tr $TimestampUrl /td SHA256 `"$cabPath`""
  Write-Host "DRY-RUN complete. No files were written or signed."
  exit 0
}

New-Item -ItemType Directory -Path $driverSubDir -Force | Out-Null
Get-ChildItem -LiteralPath $driverSubDir -File -ErrorAction SilentlyContinue | Remove-Item -Force
Copy-Item -LiteralPath (Join-Path $StageDir $infName) -Destination (Join-Path $driverSubDir $infName) -Force
Copy-Item -LiteralPath (Join-Path $StageDir $sysName) -Destination (Join-Path $driverSubDir $sysName) -Force

$targetSys = Join-Path $driverSubDir $sysName
$targetCat = Join-Path $driverSubDir $catName

& $signTool sign /sha1 $normalizedThumbprint /fd SHA256 /tr $TimestampUrl /td SHA256 /v $targetSys
if ($LASTEXITCODE -ne 0) { Fail "signtool failed for $targetSys" }

& $inf2Cat "/driver:$driverSubDir" "/os:10_X64"
if ($LASTEXITCODE -ne 0) { Fail "inf2cat failed for $driverSubDir" }
if (-not (Test-Path -LiteralPath $targetCat -PathType Leaf)) {
  Fail "inf2cat succeeded but $catName was not created in $driverSubDir"
}

& $signTool sign /sha1 $normalizedThumbprint /fd SHA256 /tr $TimestampUrl /td SHA256 /v $targetCat
if ($LASTEXITCODE -ne 0) { Fail "signtool failed for $targetCat" }

$ddfPath = Join-Path $OutCabDir "cabinet.ddf"
$ddfLines = @(
  ".OPTION EXPLICIT",
  ".Set CabinetNameTemplate=$cabName",
  ".Set DiskDirectoryTemplate=$OutCabDir",
  ".Set CompressionType=MSZIP",
  ".Set Cabinet=ON",
  ".Set Compress=ON",
  ".Set DestinationDir=TalkSyncAudioDriver",
  "`"$driverSubDir\$infName`"",
  "`"$targetSys`"",
  "`"$targetCat`""
)
$ddfLines | Set-Content -LiteralPath $ddfPath -Encoding ASCII

if (Test-Path -LiteralPath $cabPath -PathType Leaf) {
  Remove-Item -LiteralPath $cabPath -Force
}

& makecab.exe /F $ddfPath
if ($LASTEXITCODE -ne 0) { Fail "makecab.exe failed for $ddfPath" }
if (-not (Test-Path -LiteralPath $cabPath -PathType Leaf)) {
  Fail "CAB was not created: $cabPath"
}

& $signTool sign /sha1 $normalizedThumbprint /fd SHA256 /tr $TimestampUrl /td SHA256 /v $cabPath
if ($LASTEXITCODE -ne 0) { Fail "signtool failed for $cabPath" }

foreach ($verifyTarget in @($targetSys, $targetCat, $cabPath)) {
  $sig = Get-AuthenticodeSignature -LiteralPath $verifyTarget
  if ($sig.Status -ne "Valid") {
    Fail "Authenticode check failed for ${verifyTarget}: $($sig.Status)"
  }
  Write-Host "PASS Authenticode Valid: $verifyTarget ($($sig.SignerCertificate.Subject))"
}

Write-Host ""
Write-Host "Upload this signed CAB to Partner Center Hardware Dev Center (Attestation):"
Write-Host "  $cabPath"
