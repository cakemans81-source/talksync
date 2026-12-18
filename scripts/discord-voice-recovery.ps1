#Requires -Version 5.1
[CmdletBinding()]
param(
    [switch]$Launch,
    [Parameter(Mandatory = $true)][string]$JournalPath,
    [Parameter(Mandatory = $true)][int]$OwnerPid,
    [Parameter(Mandatory = $true)][string]$SessionId
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$utf8 = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = $utf8

function Read-JournalFile {
    $stream = $null
    $reader = $null
    try {
        $share = [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete
        $stream = [IO.FileStream]::new($script:journal, [IO.FileMode]::Open, [IO.FileAccess]::Read, $share)
        if ($stream.Length -gt 80000) { return @{ status = 'unavailable' } }
        $reader = [IO.StreamReader]::new($stream, $script:utf8)
        $text = $reader.ReadToEnd()
        if ($text.Length -gt 20000) { return @{ status = 'unavailable' } }
        return @{ status = 'present'; text = $text; value = ($text | ConvertFrom-Json) }
    } catch [IO.FileNotFoundException] {
        return @{ status = 'missing' }
    } catch [IO.DirectoryNotFoundException] {
        return @{ status = 'missing' }
    } catch {
        return @{ status = 'unavailable' }
    } finally {
        if ($reader) { $reader.Dispose() }
        if ($stream) { $stream.Dispose() }
    }
}

function Test-SessionId([string]$Value) {
    $uuid = [Guid]::Empty
    return ([Guid]::TryParseExact($Value, 'D', [ref]$uuid) -and
        $uuid -ne [Guid]::Empty -and $Value -ceq $uuid.ToString('D'))
}

function Read-Journal {
    $snapshot = Read-JournalFile
    if ($snapshot.status -ne 'present') { return }
    $value = $snapshot.value
    if ($value.version -ne 1 -or $value.sessionId -cne $SessionId -or
        $value.ownerPid -ne $OwnerPid -or $value.ownerStartUtcTicks -cne $script:ownerTicks -or
        $value.phase -cnotin @('prepared', 'active', 'restoring') -or
        $value.edition -cnotin @('discord', 'discordptb', 'discordcanary', 'zoom', 'teams', 'ms-teams', 'msteams', 'chrome') -or
        ($script:fixedEdition -and $value.edition -cne $script:fixedEdition) -or
        ($null -ne $value.restoreSpeaker -and ($value.restoreSpeaker -isnot [bool] -or
          $value.edition -cnotin @('teams', 'ms-teams', 'msteams', 'chrome'))) -or
        $value.restoreMicrophone -isnot [bool] -or $value.restoreProfile -isnot [bool]) { return }
    if ($value.edition -ceq 'chrome') {
        if ($value.original.profile -isnot [string] -or $value.applied.profile -isnot [string] -or
            $value.original.profile -cnotmatch '^goto:[1-9][0-9]{0,19}:[1-9][0-9]{0,19}:[a-fA-F0-9]{64}\z' -or
            $value.applied.profile -cne $value.original.profile -or $value.restoreProfile -or
            ($script:fixedProfile -and ($script:fixedProfile -cne $value.original.profile -or
                                       $script:fixedPid -ne $value.pid))) { return }
    }
    return $snapshot
}

function Read-ArmedJournal {
    $snapshot = Read-Journal
    if ($snapshot -and $snapshot.value.recoveryPid -eq $PID -and
        $snapshot.value.recoveryStartUtcTicks -ceq $script:workerTicks) { return $snapshot }
}

function Get-StartTicks($Process) {
    return $Process.StartTime.ToUniversalTime().Ticks.ToString([Globalization.CultureInfo]::InvariantCulture)
}

function Open-Owner {
    $owner = [Diagnostics.Process]::GetProcessById($OwnerPid)
    try {
        # Accessing Handle retains the original process object across PID reuse.
        $null = $owner.Handle
        if ($owner.SessionId -ne $script:workerSession -or $owner.HasExited) { throw 'Owner not available.' }
        return $owner
    } catch {
        $owner.Dispose()
        throw
    }
}

function Quote-PathArgument([string]$Value) {
    if ($Value -match '[\x00-\x1f"]' -or $Value.EndsWith('\')) { throw 'Invalid path argument.' }
    return '"' + $Value + '"'
}

function Write-AtomicReady {
    $temporary = $script:readyPath + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
    $record = @{ pid = $PID; startUtcTicks = $script:workerTicks }
    try {
        [IO.File]::WriteAllText($temporary, ($record | ConvertTo-Json -Compress), $script:utf8)
        if (-not (Read-Journal)) { throw 'Journal changed before ready.' }
        [IO.File]::Move($temporary, $script:readyPath)
        $script:publishedReady = $true
    } finally { [IO.File]::Delete($temporary) }
}

function Remove-OwnedReady {
    if (-not $script:publishedReady) { return }
    try {
        $content = [IO.File]::ReadAllText($script:readyPath, $script:utf8) | ConvertFrom-Json
        if ($content.pid -eq $PID -and $content.startUtcTicks -ceq $script:workerTicks) {
            [IO.File]::Delete($script:readyPath)
        }
    } catch {}
}

function Confirm-ArmedJournal($Previous) {
    # The host waits for this owner-death worker before changing an armed session.
    $current = Read-ArmedJournal
    return ($current -and $current.text -ceq $Previous.text)
}

function Write-ArmedJournal($Previous) {
    $temporary = $script:journal + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
    try {
        $content = $Previous.value | ConvertTo-Json -Depth 8 -Compress
        [IO.File]::WriteAllText($temporary, $content, $script:utf8)
        if (-not (Confirm-ArmedJournal $Previous)) { return $false }
        [IO.File]::Replace($temporary, $script:journal, [NullString]::Value)
        return $true
    } finally { [IO.File]::Delete($temporary) }
}

function Remove-ArmedJournal($Previous) {
    if (Confirm-ArmedJournal $Previous) { [IO.File]::Delete($script:journal) }
}

function Wait-ForOldHelper($HelperPid, $StartUtcTicks) {
    if ($null -eq $HelperPid) { return $true }
    if (($HelperPid -isnot [int] -and $HelperPid -isnot [long]) -or
        $HelperPid -le 0 -or $HelperPid -gt [int]::MaxValue -or $HelperPid -eq $PID) { return $false }
    try {
        $process = [Diagnostics.Process]::GetProcessById([int]$HelperPid)
    } catch [ArgumentException] { return $true }
    try {
        $null = $process.Handle
        if ($process.HasExited) { return $true }
        if ($StartUtcTicks -isnot [string] -or $StartUtcTicks -notmatch '^[0-9]{1,19}$') { return $false }
        if ((Get-StartTicks $process) -cne $StartUtcTicks) { return $true }
        if ($process.SessionId -ne $script:workerSession) { return $false }
        return $process.WaitForExit(2500)
    } catch {
        try { return $process.HasExited } catch { return $false }
    } finally { $process.Dispose() }
}

function Find-DiscordProcess($Record) {
    # GoTo is bound to one browser instance, HWND and meeting digest. Never
    # recover onto the only other Chrome window or a reused process ID.
    if ($Record.edition -ceq 'chrome') {
        if (($Record.pid -isnot [int] -and $Record.pid -isnot [long]) -or
            $Record.pid -le 0 -or $Record.pid -gt [int]::MaxValue) { return }
        $browser = $null
        try {
            $browser = [Diagnostics.Process]::GetProcessById([int]$Record.pid)
            $null = $browser.Handle
            if ($browser.SessionId -eq $script:workerSession -and $browser.ProcessName -ieq 'chrome' -and
                $browser.StartTime.ToFileTimeUtc().ToString([Globalization.CultureInfo]::InvariantCulture) -ceq $Record.original.profile.Split(':')[1] -and
                -not $browser.HasExited) { return $browser.Id }
        } catch {} finally { if ($browser) { $browser.Dispose() } }
        return
    }
    # Discord keeps its existing exact-edition, window-bearing behavior.
    $isDiscord = $Record.edition -cin @('discord', 'discordptb', 'discordcanary')
    # Replacement processes must match the recorded edition, as in the host.
    $family = @([string]$Record.edition)
    $windows = [Collections.Generic.List[int]]::new()
    $original = $null
    foreach ($name in $family) {
        foreach ($process in [Diagnostics.Process]::GetProcessesByName($name)) {
            try {
                if ($process.HasExited -or $process.SessionId -ne $script:workerSession) { continue }
                if (($Record.pid -is [int] -or $Record.pid -is [long]) -and
                    $Record.pid -gt 0 -and $Record.pid -le [int]::MaxValue -and
                    $process.Id -eq [int]$Record.pid -and $name -ceq $Record.edition -and
                    (-not $isDiscord -or $process.MainWindowHandle -ne [IntPtr]::Zero)) {
                    $original = $process.Id
                }
                if ($process.MainWindowHandle -ne [IntPtr]::Zero) { $windows.Add($process.Id) }
            } catch {} finally { $process.Dispose() }
        }
    }
    if ($original) { return $original }
    # A replacement is accepted only when exactly one matching-edition window exists.
    if ($windows.Count -eq 1) { return $windows[0] }
}

function Start-VoiceRestore($Snapshot, [int]$DiscordProcessId) {
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $script:powershell
    $info.Arguments = '-NoProfile -NonInteractive -STA -ExecutionPolicy Bypass -File ' + (Quote-PathArgument $script:voiceHelper)
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.StandardOutputEncoding = $script:utf8
    $info.StandardErrorEncoding = $script:utf8
    $child = [Diagnostics.Process]::new()
    $child.StartInfo = $info
    $started = $false
    try {
        if (-not (Confirm-ArmedJournal $Snapshot)) { return }
        $started = $child.Start()
        if (-not $started) { return }
        $stdout = $child.StandardOutput.ReadToEndAsync()
        $stderr = $child.StandardError.ReadToEndAsync()
        $Snapshot.value.phase = 'restoring'
        $childStartTicks = Get-StartTicks $child
        $Snapshot.value | Add-Member -NotePropertyName helperPid -NotePropertyValue $child.Id -Force
        $Snapshot.value | Add-Member -NotePropertyName helperStartUtcTicks -NotePropertyValue $childStartTicks -Force
        if (-not (Write-ArmedJournal $Snapshot)) { return }
        $withChild = Read-ArmedJournal
        if (-not $withChild -or $withChild.value.helperPid -ne $child.Id -or
            $withChild.value.helperStartUtcTicks -cne $childStartTicks) { return }
        $request = @{
            op = 'restore'
            pid = $DiscordProcessId
            parentPid = $PID
            original = $withChild.value.original
            applied = $withChild.value.applied
            restoreMicrophone = $withChild.value.restoreMicrophone
            restoreProfile = $withChild.value.restoreProfile
        }
        if ($null -ne $withChild.value.restoreSpeaker) { $request.restoreSpeaker = $withChild.value.restoreSpeaker }
        if ($script:fixedEdition -ceq 'chrome') { $request.creationTime = $script:fixedProfile.Split(':')[1] }
        # A UTF-8 StreamWriter without BOM is needed for the helper's one-line JSON protocol.
        $writer = [IO.StreamWriter]::new($child.StandardInput.BaseStream, $script:utf8)
        try { $writer.WriteLine(($request | ConvertTo-Json -Depth 8 -Compress)) } finally { $writer.Dispose() }
        $restoreTimeoutMs = if ($script:fixedEdition -ceq 'zoom') { 60000 } else { 30000 }
        if (-not $child.WaitForExit($restoreTimeoutMs)) { return }
        $output = $stdout.GetAwaiter().GetResult()
        $null = $stderr.GetAwaiter().GetResult()
        if ($child.ExitCode -ne 0 -or -not $output -or $output.Length -gt 5000) { return }
        $reply = $output | ConvertFrom-Json
        if (-not (Confirm-ArmedJournal $withChild)) { return }
        if ($reply.microphoneRestored -is [bool] -and $reply.microphoneRestored) {
            $withChild.value.restoreMicrophone = $false
        }
        if ($reply.profileRestored -is [bool] -and $reply.profileRestored) {
            $withChild.value.restoreProfile = $false
        }
        if ($withChild.value.restoreSpeaker -and $reply.speakerRestored -is [bool] -and $reply.speakerRestored) {
            $withChild.value.restoreSpeaker = $false
        }
        if (-not $withChild.value.restoreMicrophone -and -not $withChild.value.restoreProfile -and -not $withChild.value.restoreSpeaker) {
            Remove-ArmedJournal $withChild
        } else {
            $withChild.value.PSObject.Properties.Remove('helperPid')
            $withChild.value.PSObject.Properties.Remove('helperStartUtcTicks')
            $null = Write-ArmedJournal $withChild
        }
    } finally {
        if ($started) {
            try {
                if (-not $child.HasExited) {
                    $child.Kill()
                    $null = $child.WaitForExit(1000)
                }
            } catch {}
        }
        $child.Dispose()
    }
}

function Run-Worker($Owner) {
    Write-AtomicReady
    $consecutiveMissing = 0
    while (-not $Owner.WaitForExit(1200)) {
        $observation = Read-JournalFile
        if ($observation.status -eq 'missing') {
            $consecutiveMissing++
            if ($consecutiveMissing -ge 2) { return }
        } else {
            $consecutiveMissing = 0
            if ($observation.status -eq 'present') {
                $observedSession = $observation.value.sessionId
                if ($observedSession -cne $SessionId -and (Test-SessionId $observedSession)) { return }
            }
        }
    }

    # Only the host that observed our READY can arm a recovery. An unarmed worker
    # must never write a journal, even when its owner dies before finishing startup.
    $snapshot = Read-ArmedJournal
    if (-not $snapshot) { return }
    if (-not (Wait-ForOldHelper $snapshot.value.helperPid $snapshot.value.helperStartUtcTicks)) { return }
    $snapshot = Read-ArmedJournal
    if (-not $snapshot) { return }
    if (-not $snapshot.value.restoreMicrophone -and -not $snapshot.value.restoreProfile -and -not $snapshot.value.restoreSpeaker) {
        Remove-ArmedJournal $snapshot
        return
    }
    $discordProcessId = Find-DiscordProcess $snapshot.value
    if ($discordProcessId) { Start-VoiceRestore $snapshot $discordProcessId }
}

$owner = $null
$process = $null
$exitCode = 0
try {
    if (-not (Test-SessionId $SessionId) -or
        $OwnerPid -le 0 -or $OwnerPid -eq $PID -or $JournalPath -notmatch '^[A-Za-z]:[\\/]') {
        throw 'Invalid recovery arguments.'
    }
    $journal = [IO.Path]::GetFullPath($JournalPath)
    $null = Quote-PathArgument $journal
    $readyPath = $journal + '.' + $SessionId + '.ready'
    $powershell = Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell\v1.0\powershell.exe'
    if (-not [IO.File]::Exists($powershell)) { throw 'Recovery helper missing.' }
    $process = [Diagnostics.Process]::GetCurrentProcess()
    $workerSession = $process.SessionId
    $workerTicks = Get-StartTicks $process
    $owner = Open-Owner
    $ownerTicks = Get-StartTicks $owner
    $initial = Read-Journal
    if (-not $initial) { throw 'Recovery session not available.' }
    # The validated edition selects only a fixed sibling helper; journal data never forms a path.
    $helperName = switch -CaseSensitive ($initial.value.edition) {
        { $_ -cin @('discord', 'discordptb', 'discordcanary') } { 'discord-voice.ps1'; break }
        'zoom' { 'zoom-voice.ps1'; break }
        'chrome' { 'goto-voice.ps1'; break }
        { $_ -cin @('teams', 'ms-teams', 'msteams') } { 'teams-voice.ps1'; break }
        default { throw 'Unsupported recovery edition.' }
    }
    $fixedEdition = $initial.value.edition
    if ($fixedEdition -ceq 'chrome') {
        $fixedProfile = $initial.value.original.profile
        $fixedPid = $initial.value.pid
    }
    $voiceHelper = Join-Path $PSScriptRoot $helperName
    if (-not [IO.File]::Exists($voiceHelper)) { throw 'Recovery helper missing.' }
    if ($Launch) {
        $arguments = @(
            '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass',
            '-File', (Quote-PathArgument $PSCommandPath), '-JournalPath', (Quote-PathArgument $journal),
            '-OwnerPid', ([string]$OwnerPid), '-SessionId', $SessionId
        )
        # No redirected streams belong to the launcher. The hidden worker has its own lifetime.
        $worker = Start-Process -FilePath $powershell -ArgumentList $arguments -WindowStyle Hidden -PassThru
        try { [Console]::WriteLine((@{ pid = $worker.Id } | ConvertTo-Json -Compress)) } finally { $worker.Dispose() }
    } else {
        Run-Worker $owner
    }
} catch {
    $exitCode = 1
} finally {
    Remove-OwnedReady
    if ($owner) { $owner.Dispose() }
    if ($process) { $process.Dispose() }
}
exit $exitCode
