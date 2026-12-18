#Requires -Version 5.1
# Windows UI Automation on the visible GoTo meeting document only.
. (Join-Path $PSScriptRoot 'meeting-voice-controls.ps1')
$script:meetingApp = 'GoTo Meeting'
$script:labels = @{
    microphone = @('Microphone','Microphones','Select microphone','Select a microphone','Microphone device','Mic','마이크','마이크 선택','마이크 장치')
    speaker = @('Speaker','Speakers','Select speaker','Select speakers','Select a speaker','Speaker device','Audio output','스피커','스피커 선택','스피커 장치')
}
function Get-GoToProfile([string]$Url, [string]$Created, [long]$Handle) {
    # Ignore the query/fragment. Do not persist or return the URL.
    if ($Handle -le 0 -or $Created -cnotmatch '^[1-9]\d{0,19}$' -or
        $Url -cnotmatch '^https://app\.goto\.com(/meeting/[A-Za-z0-9_-]{1,128})/?(?:[?#].*)?$') { return }
    $hash = [Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes($Matches[1])
        $digest = [BitConverter]::ToString($hash.ComputeHash($bytes)).Replace('-','')
        return "goto:$Created$([char]58)$Handle$([char]58)$digest"
    } finally { $hash.Dispose() }
}

function Get-GoToPage($Window) {
    if ($Window.Current.IsOffscreen -or $Window.Current.ProcessId -ne $script:familyAnchor.Id -or
        $Window.Current.ClassName -ne 'Chrome_WidgetWin_1') { return }
    $handle = [long]$Window.Current.NativeWindowHandle
    $condition = [Windows.Automation.PropertyCondition]::new(
        [Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Document)
    # Only the outer document can identify the site. Never trust a nested frame.
    $doc = $Window.FindFirst([Windows.Automation.TreeScope]::Descendants, $condition)
    if (-not $doc -or $doc.Current.IsOffscreen) { return }
    $value = Get-Pattern $doc ([Windows.Automation.ValuePattern]::Pattern)
    if (-not $value) { return }
    $id = Get-GoToProfile $value.Current.Value $script:created $handle
    if ($id) { return @{ document=$doc; profile=$id; window=$Window } }
}

function Find-GoToPage([string]$Expected) {
    Assert-Parent
    if ($script:familyAnchor.HasExited) { Fail 'changed' }
    $root = [Windows.Automation.AutomationElement]::RootElement
    $condition = [Windows.Automation.PropertyCondition]::new(
        [Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$script:familyAnchor.Id)
    $found = @(foreach ($w in $root.FindAll([Windows.Automation.TreeScope]::Children, $condition)) {
        $page = Get-GoToPage $w
        if ($page -and (-not $Expected -or $page.profile -ceq $Expected)) { $page }
    })
    if ($found.Count -gt 1) { Fail 'settings' }
    if ($found.Count -eq 1) { return $found[0] }
}
function Assert-GoToPage {
    Assert-Parent
    if ($script:familyAnchor.HasExited) { Fail 'changed' }
    $now = Get-GoToPage $script:page.window
    if (-not $now -or $now.profile -cne $script:page.profile -or
        (Get-ElementId $now.document) -cne (Get-ElementId $script:page.document)) { Fail 'changed' }
}
function Get-GoToControls {
    Assert-GoToPage
    $condition = [Windows.Automation.PropertyCondition]::new(
        [Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::ComboBox)
    $nodes = @($script:page.document.FindAll([Windows.Automation.TreeScope]::Descendants, $condition))
    $controls = @{}
    foreach ($field in @('microphone','speaker')) {
        $names = $script:labels[$field]
        $choices = @()
        for ($i=0; $i -lt $nodes.Count; $i++) {
            $node = $nodes[$i]
            $c = $node.Current
            if ($c.IsOffscreen -or -not $c.IsEnabled) { continue }
            $name = $c.Name.Trim()
            $expand = Get-Pattern $node ([Windows.Automation.ExpandCollapsePattern]::Pattern)
            if (-not $expand) { continue }
            if (Get-Pattern $node ([Windows.Automation.TogglePattern]::Pattern)) { continue }
            $match = $name -in $names -or ($c.LabeledBy -and $c.LabeledBy.Current.Name -in $names)
            if (-not $match) {
                foreach ($label in $names) {
                    if ($name -match ('^'+[regex]::Escape($label)+'\s*[:,]\s+')) { $match=$true; break }
                }
            }
            if ($match) { $choices += $node }
        }
        if ($choices.Count -ne 1) { return }
        $controls[$field] = $choices[0]
    }
    if ((Get-ElementId $controls.microphone) -ceq (Get-ElementId $controls.speaker)) { Fail 'settings' }
    return $controls
}

function Open-GoToPanel {
    if (Get-GoToControls) { return }
    # Accept an exact settings button only, never a mute, permission or join control.
    $buttons = @(Get-Descendants $script:page.document | Where-Object {
        $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and
        $_.Current.Name -in @('Audio settings','Audio Settings','오디오 설정','Settings','설정') -and
        $_.Current.IsEnabled -and (Get-Pattern $_ ([Windows.Automation.InvokePattern]::Pattern))
    })
    if ($buttons.Count -ne 1) { Fail 'settings' }
    Assert-GoToPage
    Invoke-Control $buttons[0] 'settings'
    $null = Wait-ForUi { Get-GoToControls } 'settings' 4000
}
function Close-MicrophoneMenu {
    if ($script:openedCombo) {
        try {
            Assert-GoToPage
            if ($script:openedCombo.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Expanded) {
                $script:openedCombo.Collapse()
            }
        } finally { $script:openedCombo = $null }
    }
}

function Get-GoToMenu([string]$Field) {
    $script:step = "goto-$Field-menu"
    $controls = Get-GoToControls
    if (-not $controls) { Fail 'settings' }
    $combo = $controls[$Field]
    $currentValue = (Get-Pattern $combo ([Windows.Automation.ValuePattern]::Pattern)).Current.Value
    if (-not $currentValue) { Fail $Field }
    $toggle = Get-Pattern $combo ([Windows.Automation.ExpandCollapsePattern]::Pattern)
    if (-not $toggle -or $toggle.Current.ExpandCollapseState -ne [Windows.Automation.ExpandCollapseState]::Collapsed) { Fail $Field }
    Assert-GoToPage
    $script:openedCombo = $toggle
    $toggle.Expand()
    return Wait-ForUi {
        Assert-GoToPage
        $condition = [Windows.Automation.PropertyCondition]::new(
            [Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::ListItem)
        $options = @($script:page.document.FindAll([Windows.Automation.TreeScope]::Descendants, $condition))
        $selected = @($options | Where-Object {
            $_.Current.Name -ceq $currentValue -and -not $_.Current.IsOffscreen -and
                (Get-Pattern $_ ([Windows.Automation.SelectionItemPattern]::Pattern)).Current.IsSelected
        })
        if ($selected.Count -ne 1) { return }
        $container = (Get-Pattern $selected[0] ([Windows.Automation.SelectionItemPattern]::Pattern)).Current.SelectionContainer
        if (-not $container) { return }
        $key = Get-ElementId $container
        $items = @($options | Where-Object {
            $parent = (Get-Pattern $_ ([Windows.Automation.SelectionItemPattern]::Pattern)).Current.SelectionContainer
            $parent -and (Get-ElementId $parent) -ceq $key
        })
        $name = Read-Text $selected[0].Current.Name
        if (-not $name -or @($items | Where-Object { $_.Current.Name -ceq $name }).Count -ne 1) { Fail $Field }
        return @{ options=$items; current=@{ option=$name; display=$name } }
    } $Field
}

function Read-GoToDevice([string]$Field) {
    $controls = Get-GoToControls
    if (-not $controls) { Fail 'settings' }
    $value = Get-Pattern $controls[$Field] ([Windows.Automation.ValuePattern]::Pattern)
    if (-not $value) { Fail $Field }
    $name = Read-Text $value.Current.Value
    if (-not $name -or $name -match '^(?:Microphone|Speaker|마이크|스피커)-\d+$') { Fail $Field }
    return @{ option=$name; display=$name }
}
function Get-GoToState([bool]$Paired) {
    $result = @{ microphone=(Read-GoToDevice microphone); profile=$script:page.profile }
    if ($Paired) { $result.speaker = Read-GoToDevice speaker }
    return $result
}

function Resolve-GoToDevice([string]$Field, $Current, [string]$Target, [switch]$Write) {
    if ((Normalize-Device $Current.option) -in @(Get-DeviceKeys $Target)) { return $Current }
    try {
        $menu = Get-GoToMenu $Field
        if (-not (Test-MicIdentity $menu.current $Current)) { Fail 'changed' }
        $script:step = "goto-$Field-target"
        $keys = @(Get-DeviceKeys $Target)
        $items = @($menu.options | Where-Object { (Normalize-Device $_.Current.Name) -in $keys })
        if ($items.Count -ne 1 -or -not $items[0].Current.IsEnabled) { Fail 'target' }
        $option = Read-Text $items[0].Current.Name
        $result = @{ option=$option; display=$option }
        if ($Write) {
            if ($option -cne $Target) { Fail 'changed' }
            $script:step = "goto-$Field-write"
            $pattern = Get-Pattern $items[0] ([Windows.Automation.InvokePattern]::Pattern)
            if (-not $pattern) { Fail $Field }
            Assert-GoToPage
            $script:attempted[$Field] = $true
            $pattern.Invoke()
        }
    } finally {
        try { Close-MicrophoneMenu } catch [Windows.Automation.ElementNotAvailableException] {}
    }
    if ($Write) {
        $script:step = "goto-$Field-verify"
        $null = Wait-ForUi { if (Test-MicIdentity (Read-GoToDevice $Field) $result) { $true } } $Field 3500
    }
    return $result
}
function Start-GoToPage($Request) {
    $script:step = 'goto-window'
    if (($Request.pid -isnot [int] -and $Request.pid -isnot [long]) -or $Request.pid -le 0 -or
        $Request.pid -gt [int]::MaxValue -or $Request.creationTime -isnot [string] -or
        $Request.creationTime -cnotmatch '^[1-9]\d{0,19}$') { Fail 'request' }
    $script:familyAnchor = [Diagnostics.Process]::GetProcessById($Request.pid)
    $null = $script:familyAnchor.Handle
    $script:created = $script:familyAnchor.StartTime.ToFileTimeUtc().ToString([Globalization.CultureInfo]::InvariantCulture)
    if ($script:familyAnchor.ProcessName -ine 'chrome' -or $script:created -cne $Request.creationTime -or
        $script:familyAnchor.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId) { Fail 'settings' }
    $expected = $Request.expectedProfile
    if ($Request.op -in @('restore','apply')) {
        $expected = $Request.original.profile
        if (-not $expected -or $expected -cne $Request.applied.profile) { Fail 'request' }
    }
    $script:page = Wait-ForUi { Find-GoToPage $expected } 'settings' 4500
    $script:step = 'goto-controls'
    Open-GoToPanel
}

function Handle-Request($Request) {
    $script:operation = $Request.op
    if ($Request.op -cnotin @('snapshot','plan','apply','restore')) { Fail 'request' }
    $script:parentProcess = Get-ParentProcess $Request.parentPid
    Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
    $restore = $Request.op -ceq 'restore'
    $paired = if ($restore) { $null -ne $Request.restoreSpeaker } else { $null -ne $Request.targetSpeakerName }
    if ($restore) {
        if ($Request.restoreProfile -isnot [bool] -or $Request.restoreProfile -or
            $Request.restoreMicrophone -isnot [bool] -or ($paired -and $Request.restoreSpeaker -isnot [bool])) { Fail 'request' }
    } elseif ($Request.op -ne 'snapshot') {
        if ($Request.targetMicName -notmatch '^(?:\d+\s*-\s*)?(?:CABLE-A\s+Output\s*\((?:\d+\s*-\s*)?VB-Audio\s+Virtual\s+Cable\s+A\)|CABLE\s+Output\s*\((?:\d+\s*-\s*)?VB-Audio\s+Virtual\s+Cable\))$' -or
            ($paired -and ($Request.speakerOnly -isnot [bool] -or $Request.targetSpeakerName -notmatch '^(?:\d+\s*-\s*)?CABLE-B\s+Input\s*\((?:\d+\s*-\s*)?VB-Audio\s+Virtual\s+Cable\s+B\)$')) -or
            (-not $paired -and $Request.speakerOnly)) { Fail 'target' }
    }
    Start-GoToPage $Request
    $script:step = 'goto-read'
    $state = Get-GoToState $paired
    if ($Request.op -ceq 'snapshot') { return @{ ok=$true; state=$state } }
    $targets = [ordered]@{}
    if (-not $Request.speakerOnly) { $targets.microphone = $Request.targetMicName }
    if ($paired) { $targets.speaker = $Request.targetSpeakerName }
    if ($Request.op -ceq 'plan') {
        $applied = $state.Clone()
        foreach ($field in $targets.Keys) {
            $applied[$field] = Resolve-GoToDevice $field $state[$field] $targets[$field]
        }
        return @{ ok=$true; original=$state; applied=$applied }
    }
    $original = Read-State $Request.original $paired
    $applied = Read-State $Request.applied $paired
    if ($original.profile -cne $state.profile -or $applied.profile -cne $state.profile) { Fail 'changed' }
    if ($restore) {
        $restored = @{ microphone=(-not $Request.restoreMicrophone); speaker=(-not $Request.restoreSpeaker) }
        foreach ($field in @('microphone','speaker')) {
            if ($restored[$field]) { continue }
            try {
                $actual = Read-GoToDevice $field
                if (Test-MicIdentity $actual $applied[$field]) {
                    $null = Resolve-GoToDevice $field $actual $original[$field].option -Write
                }
                # A different current selection is owned by the user.
                $restored[$field] = $true
            } catch {}
        }
        return @{ ok=($restored.microphone -and $restored.speaker); microphoneRestored=$restored.microphone
            speakerRestored=$restored.speaker; profileRestored=$true }
    }
    if (-not (Test-MicIdentity $state.microphone $original.microphone) -or
        ($paired -and -not (Test-MicIdentity $state.speaker $original.speaker)) -or
        ($Request.speakerOnly -and -not (Test-MicIdentity $state.microphone $applied.microphone))) { Fail 'changed' }
    foreach ($field in $targets.Keys) {
        if ((Normalize-Device $applied[$field].option) -notin @(Get-DeviceKeys $targets[$field])) { Fail 'target' }
    }
    foreach ($field in $targets.Keys) {
        $actual = Read-GoToDevice $field
        if (-not (Test-MicIdentity $actual $original[$field])) { Fail 'changed' }
        $null = Resolve-GoToDevice $field $actual $applied[$field].option -Write
    }
    $state = Get-GoToState $paired
    return @{ ok=((Test-MicIdentity $state.microphone $applied.microphone) -and
        (-not $paired -or (Test-MicIdentity $state.speaker $applied.speaker))); state=$state }
}

if ($MyInvocation.InvocationName -ne '.') { Invoke-MeetingRequest }
