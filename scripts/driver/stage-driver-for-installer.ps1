<#
.SYNOPSIS
  Copy an attested TalkSync driver package (INF + SYS + CAT) into electron-driver/ for Electron installer bundling.

.DESCRIPTION
  Verifies package membership and Authenticode signatures before copying into <repo>\electron-driver\.
  Refuses WDKTestCert packages unless -AllowTestSigned is explicitly provided.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$SourceDir,

  [Parameter(Mandatory = $false)]
  [switch]$AllowTestSigned
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$DestDir = Join-Path $RepoRoot "electron-driver"

if (-not (Test-Path -LiteralPath $SourceDir -PathType Container)) {
  throw "SourceDir not found: $SourceDir"
}
$SourceDir = (Resolve-Path -LiteralPath $SourceDir).Path

$infName = if (Test-Path -LiteralPath (Join-Path $SourceDir "TalkSyncAudio.inf")) {
  "TalkSyncAudio.inf"
} elseif (Test-Path -LiteralPath (Join-Path $SourceDir "ComponentizedAudioSample.inf")) {
  "ComponentizedAudioSample.inf"
} else {
  throw "Missing TalkSyncAudio.inf (or ComponentizedAudioSample.inf) in $SourceDir"
}

$sysName = if (Test-Path -LiteralPath (Join-Path $SourceDir "TalkSyncAudio.sys")) {
  "TalkSyncAudio.sys"
} elseif (Test-Path -LiteralPath (Join-Path $SourceDir "TabletAudioSample.sys")) {
  "TabletAudioSample.sys"
} else {
  throw "Missing TalkSyncAudio.sys (or TabletAudioSample.sys) in $SourceDir"
}

$catName = "talksync.cat"
$catPath = Join-Path $SourceDir $catName
$sysPath = Join-Path $SourceDir $sysName
$infPath = Join-Path $SourceDir $infName

if (-not (Test-Path -LiteralPath $catPath -PathType Leaf)) {
  throw "Missing $catName in $SourceDir"
}

foreach ($bin in @($sysPath, $catPath)) {
  $sig = Get-AuthenticodeSignature -LiteralPath $bin
  if ($sig.Status -ne "Valid" -or $null -eq $sig.SignerCertificate) {
    throw "Driver file is not validly signed: $bin (Status=$($sig.Status))"
  }
  if (-not $AllowTestSigned -and $sig.SignerCertificate.Subject -match "WDKTestCert") {
    throw "Refusing to bundle WDKTestCert-signed driver into production installer: $bin. Run MS Attestation signing first (or pass -AllowTestSigned for local dev testing)."
  }
  Write-Host "Verified $bin ($($sig.SignerCertificate.Subject))"
}

New-Item -ItemType Directory -Path $DestDir -Force | Out-Null
Get-ChildItem -LiteralPath $DestDir -File | Where-Object { $_.Name -ne ".gitkeep" } | Remove-Item -Force

Copy-Item -LiteralPath $infPath -Destination (Join-Path $DestDir $infName) -Force
Copy-Item -LiteralPath $sysPath -Destination (Join-Path $DestDir $sysName) -Force
Copy-Item -LiteralPath $catPath -Destination (Join-Path $DestDir $catName) -Force

Write-Host "Staged TalkSync driver triple into $DestDir ($infName, $sysName, $catName)"
