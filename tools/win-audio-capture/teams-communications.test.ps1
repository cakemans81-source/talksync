# Run once from the worktree after building the Windows helper. Audio stays in memory.
param([switch] $SilenceOnly, [string] $Helper = "$PSScriptRoot\..\..\electron-bin\talksync-audio-capture.exe")
$ErrorActionPreference = 'Stop'
$Helper = (Resolve-Path -LiteralPath $Helper).Path
$vs = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'MSVC required' }
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('talksync-fixture-' + [guid]::NewGuid())
[void][IO.Directory]::CreateDirectory($tmp)
$children = [Collections.Generic.List[Diagnostics.Process]]::new()

function Start-FixtureProcess($exe, $arguments) {
    $si = [Diagnostics.ProcessStartInfo]::new($exe, [string]$arguments)
    $si.UseShellExecute = $false
    $si.CreateNoWindow = $true
    $si.RedirectStandardInput = $true
    $si.RedirectStandardOutput = $true
    $process = [Diagnostics.Process]::Start($si)
    $children.Add($process)
    return $process
}

function Start-FixtureTone($exe, $arguments) {
    $process = Start-FixtureProcess $exe $arguments
    $ready = $process.StandardOutput.ReadLineAsync()
    if (!$ready.Wait(4000) -or $ready.Result -ne 'READY') { throw 'Renderer not ready' }
    return $process
}

function Measure-FixtureTone($helperProcess, $label) {
    $stream = $helperProcess.StandardOutput.BaseStream
    $bytes = [byte[]]::new(48000) # 1.5s of mono PCM16 at 16kHz, skip the first second
    $clock = [Diagnostics.Stopwatch]::StartNew()
    for ($n = 0; $n -lt $bytes.Length; $n += $read.Result) {
        $read = $stream.ReadAsync($bytes, $n, $bytes.Length - $n)
        if (!$read.Wait(2000) -or !$read.Result -or $clock.ElapsedMilliseconds -gt 6500) { throw "$label missing PCM" }
    }
    $power = 0.0
    $crossings = 0
    $prev = 0
    for ($i = 32000; $i -lt $bytes.Length; $i += 2) {
        $v = [BitConverter]::ToInt16($bytes, $i) / 32768.0
        $power += $v * $v
        if ($v -gt 0 -and $prev -le 0) { $crossings++ }
        $prev = $v
    }
    $rms = [math]::Sqrt($power / 8000)
    $hz = 2 * $crossings
    Write-Host ('{0}: RMS={1:F7} frequency={2}Hz' -f $label, $rms, $hz)
    return @{ Level = $rms; Hz = $hz }
}

try {
    $compile = 'call "{0}\Common7\Tools\VsDevCmd.bat" -no_logo -arch=x64 && cl.exe /nologo /EHsc /std:c++17 /O2 /Fe:"{1}\ms-teams.exe" /Fo:"{1}\fixture.obj" "{2}\teams-communications.test.cpp"' -f $vs,$tmp,$PSScriptRoot
    & cmd.exe /d /c $compile
    if ($LASTEXITCODE) { throw 'Fixture compile failed' }
    Copy-Item -LiteralPath "$tmp\ms-teams.exe" -Destination "$tmp\unrelated.exe"
    $target = Start-FixtureTone "$tmp\ms-teams.exe" ''
    $other = Start-FixtureTone "$tmp\unrelated.exe" $target.Id
    $params = "--pid $($target.Id) --creation-time $($target.StartTime.ToFileTimeUtc()) --duck 100"
    if (!$SilenceOnly) {
        $baseline = Start-FixtureProcess $Helper $params
        $before = Measure-FixtureTone $baseline 'process loopback'
        $baseline.StandardInput.Close()
        if (!$baseline.WaitForExit(2000) -or $baseline.ExitCode) { throw 'Process helper did not exit cleanly' }
    }
    $endpoint = Start-FixtureProcess $Helper "$params --teams-output"
    if (!$SilenceOnly) {
        $after = Measure-FixtureTone $endpoint 'Teams output'
        if ($after.Level -lt 0.0006 -or [math]::Abs($after.Hz - 440) -gt 8) { throw 'Communications tone missing' }
    }
    foreach ($renderer in @($target,$other)) {
        $muting = $renderer.Id -eq $target.Id
        $expected = if ($muting) { 'SILENT' } else { 'AUDIBLE' }
        $renderer.StandardInput.BaseStream.WriteByte($(if ($muting) { 48 } else { 49 }))
        $renderer.StandardInput.BaseStream.Flush()
        $ack = $renderer.StandardOutput.ReadLineAsync()
        if (!$ack.Wait(3000) -or $ack.Result -ne $expected) { throw "Missing renderer meter confirmation: $expected" }
        Write-Host "Renderer meter confirmed $expected"
    }
    $control = Measure-FixtureTone $endpoint 'target silent + unrelated 880Hz'
    if ($control.Level -ge 0.0006) { throw 'Unexpected audio during target silence' }
    Write-Host 'PASS: unrelated-only silence'
} finally {
    foreach ($p in $children) {
        if (!$p.HasExited) { $p.StandardInput.Close(); if (!$p.WaitForExit(1500)) { $p.Kill(); $p.WaitForExit() } }
        $p.Dispose()
    }
    foreach ($file in 'fixture.obj','ms-teams.exe','unrelated.exe') {
        Remove-Item -LiteralPath (Join-Path $tmp $file) -ErrorAction SilentlyContinue
    }
    [IO.Directory]::Delete($tmp)
}
