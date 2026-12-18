#Requires -Version 5.1
# Shared Teams and Zoom accessibility operations. One JSON request per process.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

function Fail([string]$Code) { throw [InvalidOperationException]::new($Code) }

function Read-Text($Value) {
    if ($Value -isnot [string] -or $Value.Length -gt 300 -or $Value -match '[\x00-\x1f]') { Fail 'request' }
    return $Value.Trim()
}

function Normalize-Text([string]$Value) {
    return (($Value.Normalize([Text.NormalizationForm]::FormKC).ToLowerInvariant() -replace '[–—−]', '-' -replace '\s+', ' ').Trim())
}

function Normalize-Device([string]$Value) {
    return ((Normalize-Text $Value) -replace '[()]', ' ' -replace '\s+', ' ').Trim()
}

function Test-Default([string]$Name) {
    return (Normalize-Text $Name) -match '^(?:default(?: device)?|system default|기본값|기본(?: 장치)?|시스템 기본값?)(?:$|\s*[-:(]\s*.+)'
}

function Test-MicIdentity($First, $Second) {
    if (-not $First -or -not $Second) { return $false }
    return $First.option -ceq $Second.option
}

function Get-DeviceKeys([string]$Value) {
    Normalize-Device $Value
    if ($Value -match '^\s*([^()]+?)\s*\(([^()]+)\)\s*$') {
        Normalize-Device ($Matches[2] + ' ' + $Matches[1])
    }
}

function Get-ParentProcess($Value) {
    if ($Value -isnot [int] -and $Value -isnot [long]) { Fail 'request' }
    if ($Value -le 0 -or $Value -gt [int]::MaxValue) { Fail 'request' }
    try {
        $process = [Diagnostics.Process]::GetProcessById([int]$Value)
        $null = $process.Handle
        if ($process.HasExited) { Fail 'parent' }
        return $process
    } catch { Fail 'parent' }
}

function Assert-Parent {
    if ($script:parentProcess.HasExited) { Fail 'parent' }
}

function Get-Descendants($Element, [switch]$IncludeOffscreen) {
    $nodes = $Element.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
    if ($nodes.Count -gt 5000) { Fail 'settings' }
    foreach ($node in $nodes) { if ($IncludeOffscreen -or -not $node.Current.IsOffscreen) { $node } }
}

function Get-Pattern($Element, $Pattern) {
    $value = $null
    if ($Element.TryGetCurrentPattern($Pattern, [ref]$value)) { return $value }
}

function Get-ElementId($Element) {
    return ($Element.GetRuntimeId() -join '.')
}

function Wait-ForUi([scriptblock]$Find, [string]$Code, [int]$TimeoutMs = 2200) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        Assert-Parent
        try {
            $value = & $Find
            if ($null -ne $value) { return $value }
        } catch [Windows.Automation.ElementNotAvailableException] {}
        Start-Sleep -Milliseconds 100
    } while ($timer.ElapsedMilliseconds -lt $TimeoutMs)
    Fail $Code
}

function Update-MeetingFamily([switch]$IncludeRelated) {
    Assert-Parent
    # The desktop Teams shell owns both the header and the Devices page.
    # A pinned, live main window does not require a machine-wide CIM query.
    if (-not $IncludeRelated -and $script:meetingApp -ceq 'Microsoft Teams' -and $script:familyAnchor.MainWindowHandle -ne [IntPtr]::Zero) {
        if ($script:familyAnchor.HasExited) { Fail 'settings' }
        $script:familyMembers = @{ ([int]$script:familyAnchor.Id) = @{
            ProcessId = $script:familyAnchor.Id
            CreationDate = $script:familyAnchor.StartTime
        } }
        return
    }
    # Select metadata only. Requesting CommandLine would expose unrelated private arguments.
    $rows = @(Get-CimInstance -ClassName Win32_Process -Filter (
        "SessionId = {0} AND Name = '{1}.exe'" -f $script:familySession, $script:familyEdition
    ) -Property ProcessId, ParentProcessId, CreationDate -OperationTimeoutSec 2)
    if ($rows.Count -gt 256 -or $script:familyAnchor.HasExited) { Fail 'settings' }
    $table = @{}
    foreach ($row in $rows) { $table[[int]$row.ProcessId] = $row }
    $node = $table[$script:familyAnchor.Id]
    if (-not $node) { Fail 'settings' }
    for ($depth = 0; $depth -lt 16; $depth++) {
        $ancestor = $table[[int]$node.ParentProcessId]
        if (-not $ancestor -or $ancestor.ProcessId -eq $node.ProcessId -or $ancestor.CreationDate -gt $node.CreationDate) { break }
        $node = $ancestor
    }
    if ($depth -ge 16) { Fail 'settings' }
    $script:familyMembers = @{ ([int]$node.ProcessId) = $node }
    for ($depth = 0; $depth -lt 16; $depth++) {
        $previousCount = $script:familyMembers.Count
        foreach ($row in $rows) {
            $parentRow = $script:familyMembers[[int]$row.ParentProcessId]
            if ($parentRow -and $parentRow.CreationDate -le $row.CreationDate) {
                $script:familyMembers[[int]$row.ProcessId] = $row
            }
        }
        if ($script:familyMembers.Count -eq $previousCount) { break }
    }
}

function Initialize-MeetingFamily([int]$ProcessId, [string[]]$Editions) {
    $script:familyAnchor = [Diagnostics.Process]::GetProcessById($ProcessId)
    $null = $script:familyAnchor.Handle
    $script:familyEdition = $script:familyAnchor.ProcessName
    $script:familySession = $script:familyAnchor.SessionId
    if ($script:familyEdition -notin $Editions -or $script:familyEdition -notmatch '^[a-zA-Z-]+$' -or
        $script:familyAnchor.HasExited -or $script:familySession -ne [Diagnostics.Process]::GetCurrentProcess().SessionId) { Fail 'settings' }
    Update-MeetingFamily
}

function Get-MeetingFamilyWindows([switch]$Refresh) {
    if ($Refresh) { Update-MeetingFamily }
    if ($script:familyAnchor.HasExited) { Fail 'settings' }
    $root = [Windows.Automation.AutomationElement]::RootElement
    foreach ($member in $script:familyMembers.Values) {
        $memberId = [int]$member.ProcessId
        try { $process = [Diagnostics.Process]::GetProcessById($memberId) } catch [ArgumentException] { continue }
        try {
            $null = $process.Handle
            if ($process.HasExited -or $process.SessionId -ne $script:familySession -or $process.ProcessName -ne $script:familyEdition -or
                [Math]::Abs(($process.StartTime.ToUniversalTime() - $member.CreationDate.ToUniversalTime()).TotalMilliseconds) -gt 1) { continue }
            $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty, $memberId)
            foreach ($window in $root.FindAll([Windows.Automation.TreeScope]::Children, $condition)) {
                try {
                    $handle = [IntPtr]::new($window.Current.NativeWindowHandle)
                    if ($handle -eq [IntPtr]::Zero) { continue }
                    $owner = [Windows.Automation.AutomationElement]::FromHandle($handle)
                    if ($owner -and $owner.Current.ProcessId -eq $memberId -and (Get-ElementId $owner) -ceq (Get-ElementId $window)) { $window }
                } catch [Windows.Automation.ElementNotAvailableException] { continue }
            }
        } finally { $process.Dispose() }
    }
}

function Show-MeetingWindow($Window) {
    $pattern = Get-Pattern $Window ([Windows.Automation.WindowPattern]::Pattern)
    if ($pattern -and $pattern.Current.WindowVisualState -eq [Windows.Automation.WindowVisualState]::Minimized) {
        Assert-Parent
        $script:previouslyMinimized += @($pattern)
        $pattern.SetWindowVisualState([Windows.Automation.WindowVisualState]::Normal)
        $null = Wait-ForUi { if (-not $Window.Current.IsOffscreen) { $true } } 'settings'
    }
    if ($Window.Current.IsOffscreen) { Fail 'settings' }
    return $Window
}

function Show-Control($Element, [string]$Code) {
    if (-not $Element.Current.IsOffscreen) { return }
    $walker = [Windows.Automation.TreeWalker]::ControlViewWalker
    $node = $Element
    for ($depth = 0; $node -and $depth -lt 4; $depth++) {
        $scroll = Get-Pattern $node ([Windows.Automation.ScrollItemPattern]::Pattern)
        if ($scroll) {
            $scroll.ScrollIntoView()
            $null = Wait-ForUi { if (-not $Element.Current.IsOffscreen) { $true } } $Code
            return
        }
        $node = $walker.GetParent($node)
    }
    Fail $Code
}

function Invoke-Control($Element, [string]$Code, [string]$Field) {
    Assert-Parent
    Show-Control $Element $Code
    Assert-Parent
    if (-not $Element.Current.IsEnabled) { Fail $Code }
    $invoke = Get-Pattern $Element ([Windows.Automation.InvokePattern]::Pattern)
    if ($invoke) {
        if ($Field) { $script:attempted[$Field] = $true }
        $invoke.Invoke()
        return
    }
    $selection = Get-Pattern $Element ([Windows.Automation.SelectionItemPattern]::Pattern)
    if ($selection) {
        if ($Field) { $script:attempted[$Field] = $true }
        $selection.Select()
        return
    }
    Fail $Code
}


function Find-Microphone([string]$Field = 'microphone') {
    $labels = @('Microphone', 'Select a microphone', 'Microphone device', '마이크', '마이크 선택', '마이크 장치')
    if ($Field -eq 'speaker') {
        $labels = @('Speaker', 'Speakers', 'Select a speaker', 'Speaker device', '스피커', '스피커 선택', '스피커 장치')
    }
    $items = @(Get-Descendants $script:window -IncludeOffscreen | Where-Object {
        $_.Current.ControlType -eq [Windows.Automation.ControlType]::ComboBox -and
        ($_.Current.Name -in $labels -or ($_.Current.LabeledBy -and $_.Current.LabeledBy.Current.Name -in $labels) -or
            ($Field -eq 'speaker' -and $_.Current.AutomationId -cin @('speaker-settings-dropdown','speakers-settings-dropdown'))) -and
        (Get-Pattern $_ ([Windows.Automation.ExpandCollapsePattern]::Pattern))
    })
    if ($items.Count -eq 1) { return $items[0] }
}

function Get-MicrophoneOptions($Combo) {
    Get-Descendants $Combo -IncludeOffscreen | Where-Object {
        $_.Current.ControlType -eq [Windows.Automation.ControlType]::ListItem -and
        $_.Current.Name -and (Get-Pattern $_ ([Windows.Automation.SelectionItemPattern]::Pattern))
    }
}

function Open-MicrophoneMenu([string]$Field = 'microphone') {
    if ($script:teamsCallPanel) { return Get-TeamsCallMenu $Field }
    $script:step = "$Field-find-combo"
    $combo = Find-Microphone $Field
    if (-not $combo) { Fail 'microphone' }
    Show-Control $combo 'microphone'
    $toggle = Get-Pattern $combo ([Windows.Automation.ExpandCollapsePattern]::Pattern)
    if ($toggle.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Collapsed) {
        if ($script:focusMicrophone) {
            & $script:focusMicrophone $combo
            $combo = Find-Microphone $Field
            if (-not $combo) { Fail 'microphone' }
            $toggle = Get-Pattern $combo ([Windows.Automation.ExpandCollapsePattern]::Pattern)
            if (-not $toggle) { Fail 'microphone' }
        }
        Assert-Parent
        $script:openedCombo = $toggle
        $script:step = "$Field-expand"
        if ($toggle.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Collapsed) {
            try { $toggle.Expand() } catch [InvalidOperationException] {
                if (-not $script:hasMicrophonePopup -or -not (& $script:hasMicrophonePopup $Field)) { throw }
            }
        }
    }
    $script:step = "$Field-read-options"
    return Wait-ForUi {
        $options = @(Get-MicrophoneOptions $combo $Field)
        $selected = @($options | Where-Object {
            (Get-Pattern $_ ([Windows.Automation.SelectionItemPattern]::Pattern)).Current.IsSelected
        })
        if ($selected.Count -eq 1) {
            $name = Read-Text $selected[0].Current.Name
            if (@($options | Where-Object { $_.Current.Name -ceq $name }).Count -ne 1) { Fail 'microphone' }
            return @{ current = @{ display = $name; option = $name }; options = $options }
        }
    } 'microphone'
}

function Close-MicrophoneMenu([string]$Field = 'microphone') {
    if ($script:openedCombo) {
        try {
            if ($script:openedCombo.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Expanded) {
                try { $script:openedCombo.Collapse() } catch [InvalidOperationException] {
                    if (-not $script:hasMicrophonePopup -or (& $script:hasMicrophonePopup $Field)) { throw }
                }
            }
        } finally { $script:openedCombo = $null }
    }
}
function Find-TargetMicrophone($Menu, [string]$NativeName) {
    if (-not $NativeName -or (Test-Default $NativeName)) { Fail 'target' }
    $keys = @(Get-DeviceKeys $NativeName)
    $options = @($Menu.options | Where-Object { $keys -contains (Normalize-Device $_.Current.Name) })
    if ($options.Count -ne 1) { Fail 'target' }
    return $options[0]
}

function Get-Microphone {
    try { return (Open-MicrophoneMenu).current } finally { Close-MicrophoneMenu }
}

function Set-Microphone($Current, $Target) {
    try {
        $menu = Open-MicrophoneMenu
        if (-not (Test-MicIdentity $menu.current $Current)) { Fail 'changed' }
        if (Test-MicIdentity $menu.current $Target) { return }
        $items = @($menu.options | Where-Object { $_.Current.Name -ceq $Target.option })
        if ($items.Count -ne 1) { Fail 'microphone' }
        Invoke-Control $items[0] 'microphone' 'microphone'
    } finally { Close-MicrophoneMenu }
    if (-not (Test-MicIdentity (Get-Microphone) $Target)) { Fail 'microphone' }
}

function Test-ProfileIdentity([string]$First, [string]$Second) {
    return ($First -and $Second -and $First -ceq $Second)
}
function Read-State($Value, [bool]$Paired) {
    $mic = @{ display = (Read-Text $Value.microphone.display); option = (Read-Text $Value.microphone.option) }
    $profile = Read-Text $Value.profile
    if (-not $mic.display -or -not $mic.option -or -not $profile) { Fail 'request' }
    $state = @{ microphone = $mic; profile = $profile }
    if ($Paired) {
        $state.speaker = @{ display = (Read-Text $Value.speaker.display); option = (Read-Text $Value.speaker.option) }
        if (-not $state.speaker.display -or -not $state.speaker.option) { Fail 'request' }
    }
    return $state
}

function Get-Plan([string]$NativeName) {
    try {
        $menu = Open-MicrophoneMenu
        $script:step = 'plan-match-microphone'
        $originalMic = $menu.current
        $target = Find-TargetMicrophone $menu $NativeName
        $targetName = Read-Text $target.Current.Name
    } finally { Close-MicrophoneMenu }
    $script:step = 'plan-read-profile'
    $profile = Get-ProfileState
    if (-not $profile.target) { Fail 'profile' }
    return @{
        original = @{ microphone = $originalMic; profile = $profile.current }
        applied = @{ microphone = @{ display = $NativeName; option = $targetName }; profile = (Read-Text $profile.target) }
    }
}

function Get-State {
    return @{ microphone = (Get-Microphone); profile = (Get-ProfileState).current }
}

function Restore-Meeting($Original, $Applied, [bool]$RestoreMic, [bool]$RestoreProfile, [bool]$RestoreSpeaker) {
    $mic = -not $RestoreMic
    $profile = -not $RestoreProfile
    $speaker = -not $RestoreSpeaker
    $speakerExpected = $null
    $micExpected = $null
    $profileExpected = $null
    if ($RestoreMic) {
        try {
            $current = Get-Microphone
            $micExpected = $current
            if (Test-MicIdentity $current $Applied.microphone) {
                $micExpected = $Original.microphone
                Set-Microphone $current $micExpected
            }
        } catch {}
    }
    if ($RestoreSpeaker) {
        try {
            $current = Get-Microphone -Field speaker
            $speakerExpected = $current
            if (Test-MicIdentity $current $Applied.speaker) {
                $speakerExpected = $Original.speaker
                Set-Microphone $current $speakerExpected speaker
            }
        } catch {}
    }
    if ($RestoreProfile) {
        try {
            $current = (Get-ProfileState).current
            $profileExpected = $current
            if (Test-ProfileIdentity $current $Applied.profile) {
                $profileExpected = $Original.profile
                Set-Profile $current $profileExpected
            }
        } catch {}
    }
    if ($RestoreMic -and $micExpected) {
        try { $mic = Test-MicIdentity (Get-Microphone) $micExpected } catch {}
    }
    if ($RestoreProfile -and $profileExpected) {
        try { $profile = Test-ProfileIdentity (Get-ProfileState).current $profileExpected } catch {}
    }
    if ($RestoreSpeaker -and $speakerExpected) {
        try { $speaker = Test-MicIdentity (Get-Microphone -Field speaker) $speakerExpected } catch {}
    }
    $ok = $mic -and $profile -and $speaker
    return @{ ok = $ok; message = $(if (-not $ok) { $messages.restore });
        microphoneRestored = $mic; profileRestored = $profile; speakerRestored = $speaker }
}

function Read-Request {
    $line = [Text.StringBuilder]::new()
    while ($line.Length -le 12000) {
        $code = [Console]::Read()
        if ($code -eq -1 -or $code -eq 10) { break }
        $null = $line.Append([char]$code)
    }
    if ($line.Length -eq 0 -or $line.Length -gt 12000) { Fail 'request' }
    try { return ($line.ToString() | ConvertFrom-Json) } catch { Fail 'request' }
}

$script:attempted = @{ microphone = $false; profile = $false; speaker = $false }
$script:operation = $null

function Handle-Request($Request) {
    $script:operation = $Request.op
    $script:restoringProfile = $Request.op -ceq 'restore' -and $Request.restoreProfile -eq $true
    if ($Request.op -cnotin @('snapshot', 'plan', 'apply', 'restore')) { Fail 'request' }
    $paired = $null -ne $Request.targetSpeakerName -or $null -ne $Request.restoreSpeaker
    if ($paired -and $script:meetingApp -cne 'Microsoft Teams') { Fail 'request' }
    if ($Request.op -ceq 'restore') {
        if ($paired -and $Request.restoreSpeaker -isnot [bool]) { Fail 'request' }
    } elseif ($paired) {
        $speakerName = Read-Text $Request.targetSpeakerName
        if ($speakerName -notmatch '^(?:\d+\s*-\s*)?CABLE-B\s+Input\s*\((?:\d+\s*-\s*)?VB-Audio\s+Virtual\s+Cable\s+B\)$') { Fail 'target' }
        if ($Request.op -cne 'snapshot') {
            $micName = Read-Text $Request.targetMicName
            if ($Request.speakerOnly -isnot [bool] -or
                $micName -notmatch '^(?:\d+\s*-\s*)?(?:CABLE-A\s+Output\s*\((?:\d+\s*-\s*)?VB-Audio\s+Virtual\s+Cable\s+A\)|CABLE\s+Output\s*\((?:\d+\s*-\s*)?VB-Audio\s+Virtual\s+Cable\))$') { Fail 'target' }
        }
    } elseif ($Request.speakerOnly) { Fail 'request' }
    $script:parentProcess = Get-ParentProcess $Request.parentPid
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    if ($Request.pid -isnot [int] -and $Request.pid -isnot [long]) { Fail 'request' }
    if ($Request.pid -le 0 -or $Request.pid -gt [int]::MaxValue) { Fail 'request' }
    $script:step = 'find-window'
    $script:window = Get-MeetingWindow $Request.pid
    $script:step = 'open-settings'
    Open-VoiceSettings
    if ($Request.op -ceq 'snapshot') {
        $snapshot = Get-State
        if ($paired) { $snapshot.speaker = Get-Microphone -Field speaker }
        return @{ ok = $true; state = $snapshot }
    }
    if ($paired -and $Request.op -cin @('plan', 'apply')) {
        # Re-resolve the exact output before any write, even when already selected.
        try {
            $speakerMenu = Open-MicrophoneMenu speaker
            $speakerOriginal = $speakerMenu.current
            $speakerTarget = Find-TargetMicrophone $speakerMenu $speakerName
            $speakerApplied = @{ display = $speakerName; option = (Read-Text $speakerTarget.Current.Name) }
            if (-not $speakerTarget.Current.IsEnabled -and
                (-not $script:teamsCallPanel -or -not (Test-MicIdentity $speakerOriginal $speakerApplied))) { Fail 'speaker' }
        } finally { Close-MicrophoneMenu speaker }
    }
    if ($Request.op -ceq 'plan') {
        $script:step = 'plan-settings'
        if ($Request.speakerOnly) {
            $snapshot = Get-State
            $plan = @{ original = $snapshot; applied = $snapshot.Clone() }
        } else {
            $plan = Get-Plan (Read-Text $Request.targetMicName)
        }
        if ($paired) {
            $plan.original.speaker = $speakerOriginal
            $plan.applied.speaker = $speakerApplied
        }
        return @{ ok = $true; original = $plan.original; applied = $plan.applied }
    }
    $original = Read-State $Request.original $paired
    $applied = Read-State $Request.applied $paired
    if ($Request.op -ceq 'restore') {
        if ($Request.restoreMicrophone -isnot [bool] -or $Request.restoreProfile -isnot [bool]) { Fail 'request' }
        return Restore-Meeting $original $applied $Request.restoreMicrophone $Request.restoreProfile ([bool]$Request.restoreSpeaker)
    }

    # Verify the snapshot without opening and immediately reopening a native popup.
    # Set-Microphone resolves the unique planned option again immediately before selecting it.
    $script:step = 'read-current-profile'
    $profileState = Get-ProfileState
    $keys = @(Get-DeviceKeys (Read-Text $Request.targetMicName))
    $script:step = 'verify-plan'
    if ($paired -and (-not (Test-MicIdentity $speakerOriginal $original.speaker) -or
        -not (Test-MicIdentity $speakerApplied $applied.speaker))) { Fail 'changed' }
    if (-not (Test-MicIdentity (Get-Microphone) $original.microphone) -or
        -not (Test-ProfileIdentity $profileState.current $original.profile)) { Fail 'changed' }
    if ($Request.speakerOnly) {
        if (-not (Test-MicIdentity $original.microphone $applied.microphone) -or
            -not (Test-ProfileIdentity $original.profile $applied.profile)) { Fail 'changed' }
    } elseif ((Normalize-Device $applied.microphone.option) -notin $keys -or
        -not (Test-ProfileIdentity $profileState.target $applied.profile)) { Fail 'changed' }
    $writesCompleted = $false
    try {
        if (-not $Request.speakerOnly) {
            $script:step = 'apply-microphone'
            Set-Microphone $original.microphone $applied.microphone
            $script:step = 'apply-profile'
            Set-Profile $original.profile $applied.profile
        }
        if ($paired) {
            $script:step = 'apply-speaker'
            Set-Microphone $original.speaker $applied.speaker speaker
        }
        $writesCompleted = $true
    } catch {
        if (-not $script:bridgeFailureStage) { $script:bridgeFailureStage = $script:step }
    }
    $actualMic = $null
    $actualProfile = $null
    $actualSpeaker = $null
    try { $actualMic = Get-Microphone } catch {}
    try { $actualProfile = (Get-ProfileState).current } catch {}
    $ok = $writesCompleted -and (Test-MicIdentity $actualMic $applied.microphone) -and (Test-ProfileIdentity $actualProfile $applied.profile)
    if ($paired) {
        try { $actualSpeaker = Get-Microphone -Field speaker } catch {}
        if (-not (Test-MicIdentity $actualSpeaker $applied.speaker)) {
            $ok = $false
            if (-not $script:bridgeFailureStage) { $script:bridgeFailureStage = 'verify-speaker' }
        }
    }
    if (-not $ok -and -not $script:bridgeFailureStage) {
        $script:bridgeFailureStage = if (-not (Test-MicIdentity $actualMic $applied.microphone)) { 'verify-microphone' } else { 'verify-profile' }
    }
    $state = if ($actualMic -and $actualProfile) { @{ microphone = $actualMic; profile = $actualProfile } }
    if ($paired -and $state) { $state.speaker = $actualSpeaker }
    return @{ ok = $ok; state = $state; applied = $applied; message = $(if (-not $ok) { $messages.apply }) }
}


function Invoke-MeetingRequest {
    $bridgeTimer = [Diagnostics.Stopwatch]::StartNew()
    $messages = @{
        request = 'Invalid audio settings request.'
        parent = 'TalkSync closed before the settings operation finished.'
        settings = "Open $script:meetingApp audio settings and try again."
        microphone = "Could not verify the microphone in $script:meetingApp audio settings."
        speaker = "Could not verify the speaker in $script:meetingApp audio settings."
        target = "Could not uniquely match the selected virtual microphone in $script:meetingApp."
        profile = "Could not verify the audio processing setting in $script:meetingApp."
        changed = "$script:meetingApp audio settings changed. Prepare the preset again."
        apply = "Could not verify all $script:meetingApp audio settings."
        restore = "Some $script:meetingApp audio settings still need to be restored."
    }
    try {
        $result = Handle-Request (Read-Request)
    } catch {
        $message = $messages.settings
        if (-not $script:bridgeFailureStage) { $script:bridgeFailureStage = $script:step }
        if ($messages.ContainsKey($_.Exception.Message)) {
            $message = $messages[$_.Exception.Message]
            if (-not $script:bridgeFailureStage) { $script:bridgeFailureStage = $_.Exception.Message }
        }
        $result = @{ ok = $false; message = $message }
    } finally {
        try { Close-MicrophoneMenu } catch {}
        if ($script:restoreFocus) {
            try { & $script:restoreFocus } catch {}
        }
        if ($script:openedSettings) {
            try { Close-VoiceSettings } catch {}
        }
        if ($script:priorAudioTab -and -not $script:openedSettings) {
            try { Restore-MeetingPage } catch {}
        }
        foreach ($pattern in $script:previouslyMinimized) {
            try { $pattern.SetWindowVisualState([Windows.Automation.WindowVisualState]::Minimized) } catch {}
        }
        if ($script:familyAnchor) { $script:familyAnchor.Dispose() }
        if ($script:minimizedWindow) {
            try { $script:minimizedWindow.SetWindowVisualState([Windows.Automation.WindowVisualState]::Minimized) } catch {}
        }
        if ($script:parentProcess) { $script:parentProcess.Dispose() }
    }
    if ($script:operation -ceq 'apply') {
        $result.attemptedMicrophone = $script:attempted.microphone
        $result.attemptedSpeaker = $script:attempted.speaker
        $result.attemptedProfile = $script:attempted.profile
    }
    if (-not $result.ok -and $script:bridgeFailureStage) {
        $result.failureStage = $script:bridgeFailureStage
        $result.elapsedMs = [Math]::Min(120000, $bridgeTimer.ElapsedMilliseconds)
    }
    [Console]::WriteLine(($result | ConvertTo-Json -Depth 6 -Compress))
}
