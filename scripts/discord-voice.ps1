#Requires -Version 5.1
# Local Discord accessibility bridge. One JSON request per process.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

$messages = @{
    request = 'Invalid Discord audio settings request.'
    parent = 'TalkSync closed before the Discord settings operation finished.'
    discord = 'Open the Discord desktop window and try again.'
    settings = 'Open Discord User Settings > Voice & Video and try again.'
    microphone = 'The Discord microphone control or its selected option could not be verified.'
    target = 'Discord did not show exactly one option for the selected virtual microphone.'
    profile = 'Discord''s Input Profile control or its selected profile could not be verified.'
    changed = 'Discord audio settings changed since setup was prepared. Prepare the preset again.'
    apply = 'Discord audio settings could not be fully applied and verified.'
    restore = 'Some Discord audio settings still need to be restored.'
}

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
    if ($First.option -ceq $Second.option) { return $true }
    return ((Test-Default $First.option) -and (Test-Default $Second.option))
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

function Wait-ForUi([scriptblock]$Find, [string]$Code) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        Assert-Parent
        try {
            $value = & $Find
            if ($null -ne $value) { return $value }
        } catch [Windows.Automation.ElementNotAvailableException] {}
        Start-Sleep -Milliseconds 100
    } while ($timer.ElapsedMilliseconds -lt 2200)
    Fail $Code
}

function Get-DiscordWindow($DiscordProcessId) {
    if ($DiscordProcessId -isnot [int] -and $DiscordProcessId -isnot [long]) { Fail 'request' }
    if ($DiscordProcessId -le 0 -or $DiscordProcessId -gt [int]::MaxValue) { Fail 'request' }
    try { $process = [Diagnostics.Process]::GetProcessById([int]$DiscordProcessId) } catch { Fail 'discord' }
    if ($process.ProcessName -notin @('Discord', 'DiscordPTB', 'DiscordCanary')) { Fail 'discord' }
    $handle = $process.MainWindowHandle
    if ($handle -eq [IntPtr]::Zero) { Fail 'discord' }
    $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
    if (-not $window -or $window.Current.ProcessId -ne $DiscordProcessId) { Fail 'discord' }
    $pattern = Get-Pattern $window ([Windows.Automation.WindowPattern]::Pattern)
    if ($pattern -and $pattern.Current.WindowVisualState -eq [Windows.Automation.WindowVisualState]::Minimized) {
        Assert-Parent
        $script:minimizedWindow = $pattern
        $pattern.SetWindowVisualState([Windows.Automation.WindowVisualState]::Normal)
        $null = Wait-ForUi { if (-not $window.Current.IsOffscreen) { $true } } 'discord'
    }
    if ($window.Current.IsOffscreen) { Fail 'discord' }
    return $window
}

function Show-Control($Element, [string]$Code) {
    if (-not $Element.Current.IsOffscreen) { return }
    # Discord can mark controls in a background window offscreen even when
    # scrolling cannot move them. Focus only the PID-verified Discord window.
    Assert-Parent
    try { $script:window.SetFocus() } catch {}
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

function Find-Action([string[]]$Names, [switch]$IncludeOffscreen) {
    $items = @(Get-Descendants $script:window -IncludeOffscreen:$IncludeOffscreen | Where-Object {
        $_.Current.Name -in $Names -and
        (-not $_.Current.IsOffscreen -or $_.Current.ControlType -eq [Windows.Automation.ControlType]::Hyperlink) -and
        ((Get-Pattern $_ ([Windows.Automation.InvokePattern]::Pattern)) -or
         (Get-Pattern $_ ([Windows.Automation.SelectionItemPattern]::Pattern)))
    })
    if ($items.Count -eq 1) { return $items[0] }
}

function Find-Microphone {
    $inputNames = @('Microphone', 'Input Device', '마이크', '입력 장치')
    $outputNames = @('Speaker', 'Output Device', '스피커', '출력 장치')
    $nodes = @(Get-Descendants $script:window -IncludeOffscreen)
    $walker = [Windows.Automation.TreeWalker]::ControlViewWalker
    $matches = @{}
    foreach ($label in ($nodes | Where-Object {
        $_.Current.Name -in $inputNames -and $_.Current.ControlType -in @(
            [Windows.Automation.ControlType]::Text, [Windows.Automation.ControlType]::Group,
            [Windows.Automation.ControlType]::Pane, [Windows.Automation.ControlType]::Custom)
    })) {
        $scope = $label
        for ($depth = 0; $scope -and $depth -lt 5; $depth++) {
            $children = @(Get-Descendants $scope -IncludeOffscreen)
            if (@($children | Where-Object { $_.Current.Name -in $outputNames }).Count) { break }
            $selectors = @($children | Where-Object {
                $_.Current.Name -and
                (Get-Pattern $_ ([Windows.Automation.ExpandCollapsePattern]::Pattern))
            })
            if ($selectors.Count -eq 1) {
                $matches[(Get-ElementId $selectors[0])] = $selectors[0]
                break
            }
            if ($selectors.Count -gt 1) { break }
            $scope = $walker.GetParent($scope)
            if ($scope -and $scope.Current.ProcessId -ne $script:window.Current.ProcessId) { break }
        }
    }
    if ($matches.Count -eq 1) { return @($matches.Values)[0] }
}

function Find-ProfileRadios {
    $groups = @(Get-Descendants $script:window -IncludeOffscreen | Where-Object { $_.Current.Name -in @('Input Profile', '입력 프로필') })
    $matches = @{}
    foreach ($group in $groups) {
        foreach ($item in (Get-Descendants $group -IncludeOffscreen)) {
            if ($item.Current.ControlType -eq [Windows.Automation.ControlType]::RadioButton -and
                (Get-Pattern $item ([Windows.Automation.SelectionItemPattern]::Pattern))) {
                $matches[(Get-ElementId $item)] = $item
            }
        }
    }
    foreach ($item in $matches.Values) { $item }
}

function Open-VoiceSettings {
    if ((Find-Microphone) -or @(Find-ProfileRadios).Count) { return }
    $voiceNames = @('Voice & Video', 'Voice and Video', '음성 및 비디오')
    $voice = Find-Action $voiceNames -IncludeOffscreen
    if (-not $voice) {
        $settings = Find-Action @('User Settings', '사용자 설정')
        if (-not $settings) { Fail 'settings' }
        Invoke-Control $settings 'settings'
        $script:openedSettings = $true
        $voice = Wait-ForUi { Find-Action $voiceNames -IncludeOffscreen } 'settings'
    }
    Invoke-Control $voice 'settings'
    $null = Wait-ForUi { if ((Find-Microphone) -or @(Find-ProfileRadios).Count) { $true } } 'settings'
}

function Close-VoiceSettings {
    $anchor = Find-Microphone
    if (-not $anchor) { $anchor = @(Find-ProfileRadios | Select-Object -First 1)[0] }
    if (-not $anchor) { return }
    $walker = [Windows.Automation.TreeWalker]::ControlViewWalker
    $rootId = Get-ElementId $script:window
    $dialog = $walker.GetParent($anchor)
    while ($dialog -and $dialog.Current.ProcessId -eq $script:window.Current.ProcessId) {
        if ((Get-ElementId $dialog) -eq $rootId) { return }
        if ($dialog.Current.ControlType -eq [Windows.Automation.ControlType]::Window) { break }
        $dialog = $walker.GetParent($dialog)
    }
    if (-not $dialog -or $dialog.Current.ProcessId -ne $script:window.Current.ProcessId) { return }
    $actions = @(for ($child = $walker.GetFirstChild($dialog); $child; $child = $walker.GetNextSibling($child)) {
        if ($child.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and
            $child.Current.Name -in @('닫기', 'Close', 'ESC', 'Close Settings', '설정 닫기') -and
            -not $child.Current.IsOffscreen -and (Get-Pattern $child ([Windows.Automation.InvokePattern]::Pattern))) {
            $child
        }
    })
    if ($actions.Count -eq 1) { Invoke-Control $actions[0] 'settings' }
}

function Get-MenuItems {
    $nodes = Get-Descendants $script:window
    foreach ($node in $nodes) {
        if ($node.Current.Name -and $node.Current.ControlType -in @(
            [Windows.Automation.ControlType]::ListItem, [Windows.Automation.ControlType]::MenuItem,
            [Windows.Automation.ControlType]::RadioButton)) { $node }
    }
}

function Get-MicrophoneOptionGroup($Current, $Items) {
    $walker = [Windows.Automation.TreeWalker]::ControlViewWalker
    $selectedPattern = Get-Pattern $Current ([Windows.Automation.SelectionItemPattern]::Pattern)
    $container = if ($selectedPattern) { $selectedPattern.Current.SelectionContainer }
    if (-not $container) { $container = $walker.GetParent($Current) }
    if (-not $container) { Fail 'microphone' }
    $containerId = Get-ElementId $container
    foreach ($item in $Items) {
        $pattern = Get-Pattern $item ([Windows.Automation.SelectionItemPattern]::Pattern)
        $candidate = if ($pattern) { $pattern.Current.SelectionContainer }
        if (-not $candidate) { $candidate = $walker.GetParent($item) }
        if ($candidate -and (Get-ElementId $candidate) -eq $containerId) { $item }
    }
}

function Find-MicrophonePopup($Items, $Display, $DisplayKeys) {
    $currentMatches = @($Items | Where-Object {
        $DisplayKeys -contains (Normalize-Device $_.Current.Name) -or
        ((Test-Default $Display) -and (Test-Default $_.Current.Name))
    })
    if ($currentMatches.Count -eq 1) {
        return @{ current = $currentMatches[0]; options = @(Get-MicrophoneOptionGroup $currentMatches[0] $Items) }
    }
}

function Collapse-MicrophoneMenu($Toggle, [string[]]$OptionIds) {
    if ($Toggle.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Expanded) {
        $Toggle.Collapse()
    }
    # The accessibility tree can still contain the old popup after Collapse
    # returns. Those IDs must not enter the baseline for the next expansion.
    $null = Wait-ForUi {
        if ($Toggle.Current.ExpandCollapseState -ne [Windows.Automation.ExpandCollapseState]::Collapsed) { return }
        if ($OptionIds.Count -and @(Get-MenuItems | Where-Object { (Get-ElementId $_) -in $OptionIds }).Count) { return }
        $true
    } 'microphone'
}

function Open-MicrophoneMenu {
    $control = Wait-ForUi { Find-Microphone } 'microphone'
    Show-Control $control 'microphone'
    $display = Read-Text $control.Current.Name
    if (-not $display) { Fail 'microphone' }
    $displayKeys = @(Get-DeviceKeys $display)
    $toggle = Get-Pattern $control ([Windows.Automation.ExpandCollapsePattern]::Pattern)
    if ($toggle.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Expanded) {
        # Reopen so the options can be scoped to this selector's popup.
        $script:keepMenuOpen = $true
        $oldPopup = Wait-ForUi { Find-MicrophonePopup @(Get-MenuItems) $display $displayKeys } 'microphone'
        $oldOptions = @($oldPopup.options | ForEach-Object { Get-ElementId $_ })
        Collapse-MicrophoneMenu $toggle $oldOptions
    }
    $before = @{}
    foreach ($item in (Get-MenuItems)) { $before[(Get-ElementId $item)] = $true }
    $toggle.Expand()
    $script:menuOpened = $true
    $popup = Wait-ForUi {
        $items = @(Get-MenuItems | Where-Object { -not $before.ContainsKey((Get-ElementId $_)) })
        Find-MicrophonePopup $items $display $displayKeys
    } 'microphone'
    $current = $popup.current
    $options = $popup.options
    $script:microphoneOptionIds = @($options | ForEach-Object { Get-ElementId $_ })
    return @{
        current = @{ display = $display; option = (Read-Text $current.Current.Name) }
        options = $options
    }
}

function Close-MicrophoneMenu {
    if (-not $script:menuOpened) { return }
    try {
        $control = Find-Microphone
        if ($control) {
            $toggle = Get-Pattern $control ([Windows.Automation.ExpandCollapsePattern]::Pattern)
            if ($toggle) {
                Collapse-MicrophoneMenu $toggle $script:microphoneOptionIds
            }
        }
    } finally {
        $script:menuOpened = $false
        $script:microphoneOptionIds = @()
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
        if ($items.Count -eq 0 -and (Test-Default $Target.option)) {
            $items = @($menu.options | Where-Object { Test-Default $_.Current.Name })
        }
        if ($items.Count -ne 1) { Fail 'microphone' }
        Invoke-Control $items[0] 'microphone' 'microphone'
        $expected = @(Get-DeviceKeys $Target.display) + @(Get-DeviceKeys $Target.option)
        $null = Wait-ForUi {
            $control = Find-Microphone
            if ($control -and ((@(Get-DeviceKeys $control.Current.Name) | Where-Object { $_ -in $expected }).Count -or
                  ((Test-Default $Target.option) -and (Test-Default $control.Current.Name)))) { $true }
        } 'microphone'
    } finally { Close-MicrophoneMenu }
    if (-not (Test-MicIdentity (Get-Microphone) $Target)) { Fail 'microphone' }
}

function Get-ProfileState {
    $radios = @(Find-ProfileRadios)
    $selected = @($radios | Where-Object {
        (Get-Pattern $_ ([Windows.Automation.SelectionItemPattern]::Pattern)).Current.IsSelected
    })
    if ($selected.Count -ne 1) { Fail 'profile' }
    return @{ current = (Read-Text $selected[0].Current.Name); radios = $radios }
}

function Get-ProfileKey([string]$Name) {
    $key = Normalize-Text $Name
    switch ($key) {
        '음성 격리' { return 'voice isolation' }
        '스튜디오' { return 'studio' }
        '사용자 지정' { return 'custom' }
        '표준' { return 'standard' }
        default { return $key }
    }
}

function Test-ProfileIdentity([string]$First, [string]$Second) {
    return ($First -and $Second -and (Get-ProfileKey $First) -ceq (Get-ProfileKey $Second))
}

function Set-Profile([string]$Current, [string]$Target) {
    $profile = Get-ProfileState
    if (-not (Test-ProfileIdentity $profile.current $Current)) { Fail 'changed' }
    if (Test-ProfileIdentity $profile.current $Target) { return }
    $items = @($profile.radios | Where-Object { Test-ProfileIdentity $_.Current.Name $Target })
    if ($items.Count -ne 1) { Fail 'profile' }
    Invoke-Control $items[0] 'profile' 'profile'
    $null = Wait-ForUi {
        try { if (Test-ProfileIdentity (Get-ProfileState).current $Target) { $true } } catch {}
    } 'profile'
}

function Read-State($Value) {
    $mic = @{ display = (Read-Text $Value.microphone.display); option = (Read-Text $Value.microphone.option) }
    $profile = Read-Text $Value.profile
    if (-not $mic.display -or -not $mic.option -or -not $profile) { Fail 'request' }
    return @{ microphone = $mic; profile = $profile }
}

function Get-Plan([string]$NativeName) {
    try {
        $menu = Open-MicrophoneMenu
        $originalMic = $menu.current
        $target = Find-TargetMicrophone $menu $NativeName
        $targetName = Read-Text $target.Current.Name
    } finally { Close-MicrophoneMenu }
    $profile = Get-ProfileState
    $studio = @($profile.radios | Where-Object { $_.Current.Name -in @('스튜디오', 'Studio') })
    if ($studio.Count -ne 1) { Fail 'profile' }
    return @{
        original = @{ microphone = $originalMic; profile = $profile.current }
        applied = @{ microphone = @{ display = $NativeName; option = $targetName }; profile = (Read-Text $studio[0].Current.Name) }
    }
}

function Get-State {
    return @{ microphone = (Get-Microphone); profile = (Get-ProfileState).current }
}

function Restore-Discord($Original, $Applied, [bool]$RestoreMic, [bool]$RestoreProfile) {
    $mic = -not $RestoreMic
    $profile = -not $RestoreProfile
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
    return @{ ok = ($mic -and $profile); message = $(if (-not ($mic -and $profile)) { $messages.restore });
        microphoneRestored = $mic; profileRestored = $profile }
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

$script:attempted = @{ microphone = $false; profile = $false }
$script:operation = $null

function Handle-Request($Request) {
    $script:operation = $Request.op
    if ($Request.op -cnotin @('snapshot', 'plan', 'apply', 'restore')) { Fail 'request' }
    $script:parentProcess = Get-ParentProcess $Request.parentPid
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $script:window = Get-DiscordWindow $Request.pid
    Open-VoiceSettings
    if ($Request.op -ceq 'snapshot') { return @{ ok = $true; state = (Get-State) } }
    if ($Request.op -ceq 'plan') {
        $plan = Get-Plan (Read-Text $Request.targetMicName)
        return @{ ok = $true; original = $plan.original; applied = $plan.applied }
    }
    $original = Read-State $Request.original
    $applied = Read-State $Request.applied
    if ($Request.op -ceq 'restore') {
        if ($Request.restoreMicrophone -isnot [bool] -or $Request.restoreProfile -isnot [bool]) { Fail 'request' }
        return Restore-Discord $original $applied $Request.restoreMicrophone $Request.restoreProfile
    }

    $plan = Get-Plan (Read-Text $Request.targetMicName)
    if (-not (Test-MicIdentity $plan.original.microphone $original.microphone) -or
        -not (Test-ProfileIdentity $plan.original.profile $original.profile) -or
        -not (Test-MicIdentity $plan.applied.microphone $applied.microphone) -or
        -not (Test-ProfileIdentity $plan.applied.profile $applied.profile)) { Fail 'changed' }
    try {
        Set-Microphone $original.microphone $plan.applied.microphone
        Set-Profile $original.profile $plan.applied.profile
    } catch {
        # Read back both after a partial failure. The caller already holds the pre-write plan.
    }
    $actualMic = $null
    $actualProfile = $null
    try { $actualMic = Get-Microphone } catch {}
    try { $actualProfile = (Get-ProfileState).current } catch {}
    $ok = (Test-MicIdentity $actualMic $plan.applied.microphone) -and (Test-ProfileIdentity $actualProfile $plan.applied.profile)
    $state = if ($actualMic -and $actualProfile) { @{ microphone = $actualMic; profile = $actualProfile } }
    return @{ ok = $ok; state = $state; applied = $plan.applied; message = $(if (-not $ok) { $messages.apply }) }
}

try {
    $result = Handle-Request (Read-Request)
} catch {
    $message = $messages.settings
    if ($messages.ContainsKey($_.Exception.Message)) { $message = $messages[$_.Exception.Message] }
    $result = @{ ok = $false; message = $message }
} finally {
    try { Close-MicrophoneMenu } catch {}
    if ($script:keepMenuOpen -and -not $script:openedSettings) {
        try {
            $control = Find-Microphone
            if ($control) {
                $toggle = Get-Pattern $control ([Windows.Automation.ExpandCollapsePattern]::Pattern)
                if ($toggle -and $toggle.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Collapsed) {
                    $toggle.Expand()
                }
            }
        } catch {}
    }
    if ($script:openedSettings) {
        try { Close-VoiceSettings } catch {}
    }
    if ($script:minimizedWindow) {
        try { $script:minimizedWindow.SetWindowVisualState([Windows.Automation.WindowVisualState]::Minimized) } catch {}
    }
    if ($script:parentProcess) { $script:parentProcess.Dispose() }
}
if ($script:operation -ceq 'apply') {
    $result.attemptedMicrophone = $script:attempted.microphone
    $result.attemptedProfile = $script:attempted.profile
}
[Console]::WriteLine(($result | ConvertTo-Json -Depth 6 -Compress))
