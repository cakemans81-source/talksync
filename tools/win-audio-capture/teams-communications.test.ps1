# Run once from the worktree after building the Windows helper. Audio stays in memory.
param([switch] $SilenceOnly, [switch] $Overlap, [switch] $ExpectLeak,
      [string] $Helper = "$PSScriptRoot\..\..\electron-bin\talksync-audio-capture.exe")
$ErrorActionPreference = 'Stop'
if (($SilenceOnly -and $Overlap) -or ($ExpectLeak -and !$Overlap)) { throw 'Invalid fixture mode' }
$otherName = if ($Overlap) { 'TalkSync.exe' } else { 'unrelated.exe' }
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

function Set-FixtureTone($renderer, [bool]$audible) {
    $expected = if ($audible) { 'AUDIBLE' } else { 'SILENT' }
    $renderer.StandardInput.BaseStream.WriteByte($(if ($audible) { 49 } else { 48 }))
    $renderer.StandardInput.BaseStream.Flush()
    $ack = $renderer.StandardOutput.ReadLineAsync()
    if (!$ack.Wait(3000) -or $ack.Result -ne $expected) { throw "Missing renderer meter confirmation: $expected" }
    Write-Host "Renderer meter confirmed $expected"
}

function Measure-FixtureTone($helperProcess, $label, $skipSeconds = 1) {
    $stream = $helperProcess.StandardOutput.BaseStream
    $offset = 32000 * $skipSeconds
    $bytes = [byte[]]::new($offset + 16000) # 0.5s of mono PCM16 at 16kHz after settling
    $clock = [Diagnostics.Stopwatch]::StartNew()
    for ($n = 0; $n -lt $bytes.Length; $n += $read.Result) {
        $read = $stream.ReadAsync($bytes, $n, $bytes.Length - $n)
        if (!$read.Wait(2000) -or !$read.Result -or $clock.ElapsedMilliseconds -gt 6500) { throw "$label missing PCM" }
    }
    $power = 0.0
    $crossings = 0
    $prev = 0
    $cos = $sin = $peak880 = 0.0
    for ($i = $offset; $i -lt $bytes.Length; $i += 2) {
        $v = [BitConverter]::ToInt16($bytes, $i) / 32768.0
        $power += $v * $v
        if ($Overlap) {
            # 50 ms windows contain 22 target cycles and 44 unrelated cycles.
            $phase = [math]::PI * 880 * $i / 16000
            $cos += $v * [math]::Cos($phase)
            $sin += $v * [math]::Sin($phase)
            if (($i + 2) % 1600 -eq 0) {
                $peak880 = [math]::Max($peak880, [math]::Sqrt(2 * ($sin*$sin + $cos*$cos)) / 800)
                $cos = $sin = 0.0
            }
        }
        if ($v -gt 0 -and $prev -le 0) { $crossings++ }
        $prev = $v
    }
    $rms = [math]::Sqrt($power / 8000)
    $hz = 2 * $crossings
    Write-Host ('{0}: RMS={1:F7} frequency={2}Hz' -f $label, $rms, $hz)
    if ($Overlap) { Write-Host ('Peak 880Hz window RMS={0:F7}' -f $peak880) }
    return @{ Level = $rms; Hz = $hz; Leak = $peak880 }
}

try {
    $compile = 'call "{0}\Common7\Tools\VsDevCmd.bat" -no_logo -arch=x64 && cl.exe /nologo /EHsc /std:c++17 /O2 /Fe:"{1}\ms-teams.exe" /Fo:"{1}\fixture.obj" "{2}\teams-communications.test.cpp"' -f $vs,$tmp,$PSScriptRoot
    & cmd.exe /d /c $compile
    if ($LASTEXITCODE) { throw 'Fixture compile failed' }
    Copy-Item -LiteralPath "$tmp\ms-teams.exe" -Destination "$tmp\$otherName"
    $target = Start-FixtureTone "$tmp\ms-teams.exe" ''
    $other = Start-FixtureTone "$tmp\$otherName" $target.Id
    $params = "--pid $($target.Id) --creation-time $($target.StartTime.ToFileTimeUtc())"
    if ($Overlap) {
        $endpoint = Start-FixtureProcess $Helper "$params --duck 0 --teams-output"
        Set-FixtureTone $other $true
        $mixed = Measure-FixtureTone $endpoint 'Teams 440Hz + TalkSync 880Hz, original 0%'
        Set-FixtureTone $other $false
        $restored = Measure-FixtureTone $endpoint 'Teams only, original 0%' 3
        if ($restored.Level -le 0.0006 -or [math]::Abs($restored.Hz - 440) -gt 8) { throw 'Teams audio did not recover' }
        if ($ExpectLeak) {
            if ($mixed.Leak -lt 0.0006) { throw 'Baseline leak not reproduced' }
            Write-Host 'REPRODUCED: TalkSync playback leaked into Teams capture'
        } else {
            if ($mixed.Leak -ge 0.0006) { throw 'TalkSync playback leaked into Teams capture' }
            Write-Host 'PASS: overlapping TalkSync playback suppressed and Teams audio recovered'
        }
        return
    }
    $params += ' --duck 100'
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
    Set-FixtureTone $target $false
    Set-FixtureTone $other $true
    $control = Measure-FixtureTone $endpoint 'target silent + unrelated 880Hz'
    if ($control.Level -ge 0.0006) { throw 'Unexpected audio during target silence' }
    Write-Host 'PASS: unrelated-only silence'
} finally {
    # Stop the helper first so the target remains alive for volume restoration.
    $children.Reverse()
    foreach ($p in $children) {
        if (!$p.HasExited) { $p.StandardInput.Close(); if (!$p.WaitForExit(1500)) { $p.Kill(); $p.WaitForExit() } }
        $p.Dispose()
    }
    foreach ($file in 'fixture.obj','ms-teams.exe',$otherName) {
        Remove-Item -LiteralPath (Join-Path $tmp $file) -ErrorAction SilentlyContinue
    }
    [IO.Directory]::Delete($tmp)
}
