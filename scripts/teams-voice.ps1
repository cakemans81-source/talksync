#Requires -Version 5.1
# Teams desktop device settings via UI Automation.
. (Join-Path $PSScriptRoot 'meeting-voice-controls.ps1')
$script:meetingApp = 'Microsoft Teams'
$script:deviceLabels = @('Devices', '장치')
$script:noiseLabels = @('Noise suppression', '소음 감소', '소음 억제', '잡음 억제', '노이즈 억제')
$script:moreLabels = @('Settings and more', '설정 등', '설정 및 기타', '설정 및 기타 옵션')
$script:navigationLabels = @('Activity', 'Chat', 'Communities', 'Calendar', 'Calls',
    '활동', '채팅', '커뮤니티', '일정', '통화')
$script:openedCallGroups = @{}

# Call settings are two accordion sections, not the desktop Devices combos.
# Only a named audio-settings pane/heading and both device headers qualify.
# The toolbar's mute, device menu and volume controls are never candidates.
function Get-TeamsCallSections($Nodes) {
    $sections = @{}
    for ($index = 0; $index -lt $Nodes.Count; $index++) {
        $node = $Nodes[$index]
        $type = $node.Current.ControlType
        if ($type -notin @([Windows.Automation.ControlType]::Button, [Windows.Automation.ControlType]::Group,
            [Windows.Automation.ControlType]::Text, [Windows.Automation.ControlType]::Pane,
            [Windows.Automation.ControlType]::Custom)) { continue }
        $name = Normalize-Text $node.Current.Name
        if ($name -match '^(스피커|speakers?)(?:$|[,: ]\s*.+)') { $field = 'speaker' }
        elseif ($name -match '^(마이크|microphone)(?:$|[,: ]\s*.+)') { $field = 'microphone' }
        else { continue }
        if (Get-Pattern $node ([Windows.Automation.TogglePattern]::Pattern)) { continue }
        $expand = Get-Pattern $node ([Windows.Automation.ExpandCollapsePattern]::Pattern)
        if (-not $expand -and $name -notmatch '^(스피커|speakers?|마이크|microphone)$') { continue }
        # A Fluent header can also contain a child text label of the same name.
        $rank = if ($expand) { 4 } elseif ($type -eq [Windows.Automation.ControlType]::Group) { 3 }
            elseif ($type -eq [Windows.Automation.ControlType]::Button) { 2 } else { 1 }
        $previous = $sections[$field]
        if ($previous -and $previous.rank -eq $rank) { $previous.ambiguous = $true }
        if (-not $previous -or $previous.rank -lt $rank) {
            $sections[$field] = @{ index = $index; header = $node; expand = $expand; rank = $rank; ambiguous = $false }
        }
    }
    if ($sections.Count -ne 2 -or $sections.speaker.ambiguous -or $sections.microphone.ambiguous) { return }
    return $sections
}

function Find-TeamsCallPanel($Window) {
    if ($Window.Current.IsOffscreen) { return }
    $conditions = foreach ($name in @('오디오 설정', 'Audio settings')) {
        [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,
            $name, [Windows.Automation.PropertyConditionFlags]::IgnoreCase)
    }
    $titles = $Window.FindAll([Windows.Automation.TreeScope]::Descendants,
        [Windows.Automation.OrCondition]::new([Windows.Automation.Condition[]]$conditions))
    $walker = [Windows.Automation.TreeWalker]::ControlViewWalker
    $panels = @{}
    foreach ($title in $titles) {
        if ($title.Current.IsOffscreen -or $title.Current.ControlType -notin @(
            [Windows.Automation.ControlType]::Text, [Windows.Automation.ControlType]::Group,
            [Windows.Automation.ControlType]::Pane, [Windows.Automation.ControlType]::Custom,
            [Windows.Automation.ControlType]::Window)) { continue }
        $scope = $title
        for ($depth = 0; $scope -and $depth -lt 8; $depth++) {
            $id = Get-ElementId $scope
            if ($id -eq (Get-ElementId $Window) -or $scope.Current.ControlType -eq [Windows.Automation.ControlType]::Document) { break }
            $nodes = @(Get-Descendants $scope -IncludeOffscreen)
            $sections = Get-TeamsCallSections $nodes
            if ($sections) {
                # A pane and its nested heading may both expose "Audio settings".
                $pair = (Get-ElementId $sections.speaker.header) + '/' + (Get-ElementId $sections.microphone.header)
                if (-not $panels.ContainsKey($pair) -or $panels[$pair].size -gt $nodes.Count) {
                    $panels[$pair] = @{ root = $scope; title = $title; window = $Window; size = $nodes.Count }
                }
                break
            }
            $scope = $walker.GetParent($scope)
        }
    }
    if ($panels.Count -gt 1) { Fail 'settings' }
    if ($panels.Count -eq 1) { return @($panels.Values)[0] }
}

function Get-TeamsCallMenu([string]$Field) {
    $script:step = "teams-call-$Field"
    $panel = $script:teamsCallPanel
    if (-not $panel -or $Field -notin @('speaker', 'microphone')) { Fail 'settings' }
    return Wait-ForUi {
        if ($panel.root.Current.IsOffscreen -or $panel.title.Current.IsOffscreen -or
            $panel.title.Current.Name -notin @('오디오 설정', 'Audio settings')) { Fail 'settings' }
        $nodes = @(Get-Descendants $panel.root -IncludeOffscreen)
        $sections = Get-TeamsCallSections $nodes
        if (-not $sections) { return }
        $section = $sections[$Field]
        $other = if ($Field -eq 'speaker') { $sections.microphone } else { $sections.speaker }
        if ($section.expand -and $section.expand.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Collapsed) {
            $id = Get-ElementId $section.header
            if ($script:openedCallGroups.ContainsKey($id)) { return }
            Show-Control $section.header $Field
            Assert-Parent
            if (-not $section.header.Current.IsEnabled) { Fail $Field }
            $script:openedCallGroups[$id] = $section.expand
            $section.expand.Expand()
            return
        }
        $end = if ($other.index -gt $section.index) { $other.index } else { $nodes.Count }
        $options = @()
        $selected = @()
        $containerId = $null
        for ($i = $section.index + 1; $i -lt $end; $i++) {
            $item = $nodes[$i]
            if ($item.Current.ControlType -ne [Windows.Automation.ControlType]::RadioButton) {
                if ($item.Current.Name -in $script:noiseLabels -or
                    (Get-Pattern $item ([Windows.Automation.ExpandCollapsePattern]::Pattern))) { break }
                continue
            }
            $selection = Get-Pattern $item ([Windows.Automation.SelectionItemPattern]::Pattern)
            if (-not $selection -or -not $item.Current.Name) { Fail $Field }
            $group = $selection.Current.SelectionContainer
            if ($group) {
                $id = Get-ElementId $group
                if ($containerId -and $containerId -cne $id) { Fail $Field }
                $containerId = $id
            }
            $options += $item
            if ($selection.Current.IsSelected) { $selected += $item }
        }
        if ($selected.Count -gt 1) { Fail $Field }
        if ($selected.Count -ne 1) { return }
        $name = Read-Text $selected[0].Current.Name
        if (-not $name -or @($options | Where-Object { (Normalize-Device $_.Current.Name) -eq (Normalize-Device $name) }).Count -ne 1) { Fail $Field }
        return @{ current = @{ display = $name; option = $name }; options = $options }
    } $Field
}

function Get-MeetingWindow([int]$ProcessId) {
    $script:deviceTabTypes = @([Windows.Automation.ControlType]::TabItem, [Windows.Automation.ControlType]::ListItem,
        [Windows.Automation.ControlType]::Button, [Windows.Automation.ControlType]::Hyperlink)
    Initialize-MeetingFamily $ProcessId @('ms-teams', 'Teams', 'MSTeams')
    # A call can be hosted in another process of the same pinned Teams family.
    # Keep the original single-process path when no related process exists.
    if ($script:familyMembers.Count -eq 1) {
        $peers = [Diagnostics.Process]::GetProcessesByName($script:familyEdition)
        try {
            if ($peers.Count -gt 1) {
                try { Update-MeetingFamily -IncludeRelated }
                catch [Microsoft.Management.Infrastructure.CimException] {
                    # An unavailable CIM service must not prevent use of the pinned window.
                    if ($script:familyAnchor.HasExited) { Fail 'settings' }
                }
            }
        } finally { foreach ($peer in $peers) { $peer.Dispose() } }
    }
    # A newly activated TeamsWebView exposes its window before WebView2
    # publishes the header. Wait for a unique, actionable settings surface.
    $ready = Wait-ForUi {
        $windows = @(Get-MeetingFamilyWindows)
        $calls = @(foreach ($candidate in $windows) {
            try { Find-TeamsCallPanel $candidate } catch [Windows.Automation.ElementNotAvailableException] { continue }
        })
        if ($calls.Count -gt 1) { Fail 'settings' }
        if ($calls.Count -eq 1) {
            $script:teamsCallPanel = $calls[0]
            return $calls[0].window
        }
        $settings = Find-TeamsSettingsWindow $windows
        if ($settings) { return $settings }
        $homes = @($windows | Where-Object { Find-TeamsMenu $_ -IncludeOffscreen })
        if ($homes.Count -gt 1) { Fail 'settings' }
        if ($homes.Count -eq 1) { return $homes[0] }
    } 'settings' 5500
    return Show-MeetingWindow $ready
}

function Find-TeamsMenu($Window, [switch]$IncludeOffscreen) {
    $buttons = @(Get-Descendants $Window -IncludeOffscreen:$IncludeOffscreen | Where-Object {
        $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and
        ($_.Current.AutomationId -ceq 'more-options-header' -or $_.Current.Name -in $script:moreLabels) -and
        $_.Current.IsEnabled -and
        (Get-Pattern $_ ([Windows.Automation.ExpandCollapsePattern]::Pattern))
    })
    if ($buttons.Count -eq 1) { return $buttons[0] }
}

function Find-TeamsAction([string[]]$Names, $ControlTypes, $Window = $script:window, [switch]$IncludeOffscreen) {
    $actions = @(Get-Descendants $Window -IncludeOffscreen:$IncludeOffscreen | Where-Object {
        $_.Current.Name -in $Names -and $_.Current.ControlType -in $ControlTypes -and $_.Current.IsEnabled -and
        ((Get-Pattern $_ ([Windows.Automation.InvokePattern]::Pattern)) -or
         (Get-Pattern $_ ([Windows.Automation.SelectionItemPattern]::Pattern)))
    })
    if ($actions.Count -eq 1) { return $actions[0] }
}

function Find-TeamsSettingsWindow($Windows) {
    $settings = @($Windows | Where-Object {
        Find-TeamsAction $script:deviceLabels $script:deviceTabTypes $_ -IncludeOffscreen
    })
    if ($settings.Count -gt 1) { Fail 'settings' }
    if ($settings.Count -eq 1) { return $settings[0] }
}

function Test-DevicePage {
    # A Devices heading and the microphone combo distinguish global device settings from in-call controls.
    $heading = @(Get-Descendants $script:window | Where-Object {
        $_.Current.Name -in $script:deviceLabels -and
        $_.Current.ControlType -eq [Windows.Automation.ControlType]::Text
    })
    return ($heading.Count -ge 1 -and $null -ne (Find-Microphone))
}

function Find-TeamsNavigation([string]$Name, [switch]$Selected) {
    $buttons = @(Get-Descendants $script:window | Where-Object {
        $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and
        $_.Current.Name -in $script:navigationLabels -and (-not $Name -or $_.Current.Name -ceq $Name) -and
        $_.Current.IsEnabled
    } | Where-Object {
        $toggle = Get-Pattern $_ ([Windows.Automation.TogglePattern]::Pattern)
        $toggle -and (-not $Selected -or $toggle.Current.ToggleState -eq [Windows.Automation.ToggleState]::On)
    })
    if ($buttons.Count -eq 1) { return $buttons[0] }
}

function Get-TeamsSettingsMenuItems($Header) {
    $headerBounds = $Header.Current.BoundingRectangle
    if ($headerBounds.IsEmpty) { return }
    $walker = [Windows.Automation.TreeWalker]::ControlViewWalker
    Get-Descendants $script:window | Where-Object {
        $_.Current.Name -in @('Settings', '설정') -and
        $_.Current.ControlType -eq [Windows.Automation.ControlType]::MenuItem -and $_.Current.IsEnabled -and
        (Get-Pattern $_ ([Windows.Automation.InvokePattern]::Pattern))
    } | Where-Object {
        $container = $walker.GetParent($_)
        if (-not $container -or $container.Current.ControlType -ne [Windows.Automation.ControlType]::Menu) { return $false }
        $bounds = $container.Current.BoundingRectangle
        return (-not $bounds.IsEmpty -and $bounds.Left -lt $headerBounds.Right -and
            $bounds.Right -gt $headerBounds.Left -and
            [Math]::Abs($bounds.Top - $headerBounds.Bottom) -lt $headerBounds.Height)
    }
}

function Open-VoiceSettings {
    if ($script:teamsCallPanel) { return }
    if (Test-DevicePage) { return }
    $deviceTab = Find-TeamsAction $script:deviceLabels $script:deviceTabTypes
    if (-not $deviceTab) {
        $previousNavigation = Find-TeamsNavigation -Selected
        if ($previousNavigation) { $script:previousNavigationName = $previousNavigation.Current.Name }
        $more = Find-TeamsMenu $script:window
        if (-not $more) { Fail 'settings' }
        $menu = Get-Pattern $more ([Windows.Automation.ExpandCollapsePattern]::Pattern)
        $items = @(Get-TeamsSettingsMenuItems $more)
        if ($items.Count -ne 0 -or $menu.Current.ExpandCollapseState -ne [Windows.Automation.ExpandCollapseState]::Collapsed) { Fail 'settings' }
        $openedMenu = $null
        try {
            Assert-Parent
            $openedMenu = $menu
            $menu.Expand()
            # Teams can report Collapsed on the previously queried pattern even after publishing its menu.
            $settings = Wait-ForUi {
                $items = @(Get-TeamsSettingsMenuItems $more)
                if ($items.Count -eq 1) { $items[0] }
            }
            Invoke-Control $settings 'settings'
            $script:openedSettings = $true
        } finally {
            try {
                if ($openedMenu -and @(Get-TeamsSettingsMenuItems $more).Count -eq 1) {
                    $openedMenu.Collapse()
                }
            } catch {}
        }
        $script:step = 'wait-settings-window'
        $settingsWindow = Wait-ForUi { Find-TeamsSettingsWindow @(Get-MeetingFamilyWindows -Refresh) } 'settings' 6500
        $script:window = Show-MeetingWindow $settingsWindow
        $script:openedTeamsSettingsId = Get-ElementId $script:window
        $deviceTab = Find-TeamsAction $script:deviceLabels $script:deviceTabTypes
    }
    $script:step = 'select-devices'
    if (-not $deviceTab) { Fail 'settings' }
    Invoke-Control $deviceTab 'settings'
    $script:step = 'wait-device-controls'
    $null = Wait-ForUi { if (Test-DevicePage) { $true } } 'settings' 5500
}

function Close-VoiceSettings {
    if (-not $script:openedTeamsSettingsId -or (Get-ElementId $script:window) -cne $script:openedTeamsSettingsId) { return }
    $owned = @(Get-MeetingFamilyWindows | Where-Object { (Get-ElementId $_) -ceq $script:openedTeamsSettingsId })
    if ($owned.Count -ne 1 -or -not (Test-DevicePage)) { return }
    $deviceTab = Find-TeamsAction $script:deviceLabels @([Windows.Automation.ControlType]::TabItem)
    if (-not $deviceTab) { return }
    $selection = Get-Pattern $deviceTab ([Windows.Automation.SelectionItemPattern]::Pattern)
    if (-not $selection -or -not $selection.Current.IsSelected) { return }
    $close = Find-TeamsAction @('Close settings', '설정 닫기') @([Windows.Automation.ControlType]::Button)
    if ($close) {
        Invoke-Control $close 'settings'
        return
    }
    if (-not $script:previousNavigationName) { return }
    $button = Find-TeamsNavigation $script:previousNavigationName
    if (-not $button) { return }
    $walker = [Windows.Automation.TreeWalker]::ControlViewWalker
    $group = $walker.GetParent($button)
    if ($group -and $group.Current.ControlType -eq [Windows.Automation.ControlType]::Group -and
        $group.Current.Name -ceq $script:previousNavigationName) {
        Invoke-Control $group 'settings'
    }
}

$script:focusMicrophone = {
    param($Combo)
    try {
        Initialize-TeamsPointer
        $root = [IntPtr]::new($script:window.Current.NativeWindowHandle)
        if ($root -eq [IntPtr]::Zero) { Fail 'microphone' }
        $foreground = [TalkSync.TeamsPointer]::GetForegroundWindow()
        if ($foreground -eq $root -and $Combo.Current.HasKeyboardFocus) { return }
        if (-not $Combo.Current.IsKeyboardFocusable) { Fail 'microphone' }
        if (-not $script:capturedFocus) {
            $script:capturedFocus = $true
            $script:previousFocus = [Windows.Automation.AutomationElement]::FocusedElement
            $script:previousForeground = $foreground
        }
        Assert-Parent
        if ($foreground -ne $root) {
            $script:teamsActivatedWindow = $root
            $null = [TalkSync.TeamsPointer]::SetForegroundWindow($root)
        }
        $Combo.SetFocus()
        $script:teamsFocusId = Get-ElementId $Combo
        $null = Wait-ForUi {
            if ($Combo.Current.HasKeyboardFocus -and [TalkSync.TeamsPointer]::GetForegroundWindow() -eq $root) { $true }
        } 'microphone'
    } catch {
        if (-not $script:bridgeFailureStage) { $script:bridgeFailureStage = 'teams-microphone-focus' }
        throw
    }
}

$script:restoreFocus = {
    foreach ($group in $script:openedCallGroups.Values) {
        try {
            if ($group.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Expanded) {
                $group.Collapse()
            }
        } catch {}
    }
    if (-not $script:teamsFocusId) { return }
    $focused = [Windows.Automation.AutomationElement]::FocusedElement
    if (-not $focused -or (Get-ElementId $focused) -cne $script:teamsFocusId) { return }
    if ($script:teamsActivatedWindow -and $script:previousForeground) {
        if ([TalkSync.TeamsPointer]::GetForegroundWindow() -ne $script:teamsActivatedWindow) { return }
        if (-not [TalkSync.TeamsPointer]::SetForegroundWindow($script:previousForeground)) { return }
    }
    if ($script:previousFocus -and $script:previousFocus.Current.IsKeyboardFocusable -and
        $script:previousFocus.Current.IsEnabled) { $script:previousFocus.SetFocus() }
}

function Find-TeamsMicrophoneList([string]$Field = 'microphone') {
    # Teams renders the microphone list alongside its combo box in the accessibility tree.
    $lists = @(Get-Descendants $script:window | Where-Object {
        $_.Current.ControlType -eq [Windows.Automation.ControlType]::List -and
        ($_.Current.AutomationId -ceq "$Field-settings-dropdown-listbox" -or
         ($Field -eq 'speaker' -and $_.Current.AutomationId -ceq 'speakers-settings-dropdown-listbox'))
    })
    if ($lists.Count -eq 1) { return $lists[0] }
}

$script:hasMicrophonePopup = { param($Field) return $null -ne (Find-TeamsMicrophoneList $Field) }

function Get-MicrophoneOptions($Combo, [string]$Field = 'microphone') {
    $script:step = "teams-$Field-listbox"
    $list = Find-TeamsMicrophoneList $Field
    if (-not $list) { return }
    $options = @(Get-Descendants $list -IncludeOffscreen | Where-Object {
        $_.Current.ControlType -eq [Windows.Automation.ControlType]::ListItem -and
        $_.Current.Name -and (Get-Pattern $_ ([Windows.Automation.SelectionItemPattern]::Pattern))
    })
    $selected = @($options | Where-Object {
        (Get-Pattern $_ ([Windows.Automation.SelectionItemPattern]::Pattern)).Current.IsSelected
    })
    $script:step = "teams-$Field-selected"
    if ($selected.Count -ne 1) { return }
    $script:step = "teams-$Field-listbox-value"
    if ((Read-Text $selected[0].Current.Name) -ceq (Get-Microphone -Field $Field -AllowMissing).option) {
        $options
    }
}

function Get-Microphone([switch]$AllowMissing, [string]$Field = 'microphone') {
    if ($script:teamsCallPanel) { return (Get-TeamsCallMenu $Field).current }
    $combo = Find-Microphone $Field
    if ($combo) {
        $value = Get-Pattern $combo ([Windows.Automation.ValuePattern]::Pattern)
        if ($value -and $value.Current.Value) {
            $name = Read-Text $value.Current.Value
            if ($name) { return @{ display = $name; option = $name } }
        }
    }
    if (-not $AllowMissing) { Fail $Field }
}

function Initialize-TeamsPointer {
    if ('TalkSync.TeamsPointer' -as [type]) { return }
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

namespace TalkSync {
    public static class TeamsPointer {
        [StructLayout(LayoutKind.Sequential)]
        private struct Point {
            public int X;
            public int Y;
            public Point(int x, int y) { X = x; Y = y; }
        }

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr window);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr window, StringBuilder name, int length);
        [DllImport("user32.dll")]
        private static extern IntPtr WindowFromPoint(Point point);
        [DllImport("user32.dll")]
        private static extern IntPtr GetAncestor(IntPtr window, uint flags);
        [DllImport("user32.dll")]
        private static extern bool ScreenToClient(IntPtr window, ref Point point);
        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

        public static IntPtr HitWindow(IntPtr root, int x, int y) {
            if (root == IntPtr.Zero || GetForegroundWindow() != root) return IntPtr.Zero;
            IntPtr hit = WindowFromPoint(new Point(x, y));
            if (hit == IntPtr.Zero || GetAncestor(hit, 2) != root) return IntPtr.Zero;
            var name = new StringBuilder(64);
            return GetClassName(hit, name, name.Capacity) > 0 && name.ToString() == "Chrome_RenderWidgetHostHWND"
                ? hit : IntPtr.Zero;
        }

        public static bool Click(IntPtr root, IntPtr hit, int x, int y) {
            if (hit == IntPtr.Zero || HitWindow(root, x, y) != hit) return false;
            var client = new Point(x, y);
            if (!ScreenToClient(hit, ref client) ||
                client.X < 0 || client.X > short.MaxValue || client.Y < 0 || client.Y > short.MaxValue) return false;
            var coordinates = new IntPtr((client.Y << 16) | client.X);
            if (!PostMessage(hit, 0x0201, new IntPtr(1), coordinates)) return false;
            return PostMessage(hit, 0x0202, IntPtr.Zero, coordinates);
        }
    }
}
'@
}

function Invoke-TeamsPointer($Element, [string]$Field, [string]$Code) {
    Initialize-TeamsPointer
    Show-Control $Element $Code
    if (-not $Element.Current.IsEnabled -or $Element.Current.IsOffscreen) { Fail $Code }
    $bounds = $Element.Current.BoundingRectangle
    if ($bounds.IsEmpty) { Fail $Code }
    $point = [Windows.Point]::new(0, 0)
    if (-not $Element.TryGetClickablePoint([ref]$point)) {
        $point = [Windows.Point]::new($bounds.X + $bounds.Width / 2, $bounds.Y + $bounds.Height / 2)
    }
    $x = [int][Math]::Round($point.X)
    $y = [int][Math]::Round($point.Y)
    if (-not $bounds.Contains([Windows.Point]::new($x, $y))) { Fail $Code }
    $root = [IntPtr]::new($script:window.Current.NativeWindowHandle)
    $hitWindow = [TalkSync.TeamsPointer]::HitWindow($root, $x, $y)
    if ($hitWindow -eq [IntPtr]::Zero) { Fail $Code }

    $elementId = Get-ElementId $Element
    $node = [Windows.Automation.AutomationElement]::FromPoint([Windows.Point]::new($x, $y))
    $walker = [Windows.Automation.TreeWalker]::RawViewWalker
    for ($depth = 0; $node -and $depth -lt 12; $depth++) {
        if ((Get-ElementId $node) -ceq $elementId) {
            Assert-Parent
            $script:attempted[$Field] = $true
            if (-not [TalkSync.TeamsPointer]::Click($root, $hitWindow, $x, $y)) { Fail $Code }
            return
        }
        $node = $walker.GetParent($node)
    }
    Fail $Code
}

function Set-Microphone($Current, $Target, [string]$Field = 'microphone') {
    $stage = "teams-$Field-preflight"
    try {
        $actual = Get-Microphone -Field $Field
        if (-not (Test-MicIdentity $actual $Current)) { Fail 'changed' }
        if (Test-MicIdentity $actual $Target) { return }
        try {
            $menu = Open-MicrophoneMenu $Field
            if (-not (Test-MicIdentity $menu.current $Current)) { Fail 'changed' }
            if (Test-MicIdentity $menu.current $Target) { return }
            $matches = @($menu.options | Where-Object { $_.Current.Name -ceq $Target.option })
            if ($matches.Count -ne 1) { Fail $Field }
            $option = $matches[0]
            if ($script:teamsCallPanel) {
                $stage = "teams-call-$Field-select"
                Show-Control $option $Field
                $selection = Get-Pattern $option ([Windows.Automation.SelectionItemPattern]::Pattern)
                if (-not $selection -or -not $option.Current.IsEnabled -or
                    $option.Current.ControlType -ne [Windows.Automation.ControlType]::RadioButton -or
                    $option.Current.Name -cne $Target.option) { Fail $Field }
                Assert-Parent
                $script:attempted[$Field] = $true
                $selection.Select()
            } else {
                $stage = "teams-$Field-click"
                Invoke-TeamsPointer $option $Field $Field
            }
            # Fluent can rerender the combo and list after selection. Verify the fresh combo value without reopening its popup.
            $stage = "teams-$Field-value"
            $null = Wait-ForUi {
                if (Test-MicIdentity (Get-Microphone -Field $Field -AllowMissing) $Target) { $true }
            } $Field
            $stage = "teams-$Field-collapse"
        } finally {
            try { Close-MicrophoneMenu $Field } catch { }
        }
        $stage = "teams-$Field-readback"
        if (-not (Test-MicIdentity (Get-Microphone -Field $Field) $Target)) { Fail $Field }
    } catch {
        if (-not $script:bridgeFailureStage) { $script:bridgeFailureStage = $stage }
        throw
    }
}

function Find-NoiseToggle {
    if (-not $script:teamsCallPanel -and -not (Test-DevicePage)) { Fail 'settings' }
    $scope = if ($script:teamsCallPanel) { $script:teamsCallPanel.root } else { $script:window }
    $matches = @(Get-Descendants $scope -IncludeOffscreen | Where-Object {
        ($_.Current.AutomationId -ceq 'background-suppression-switch' -or $_.Current.Name -in $script:noiseLabels -or
         ($_.Current.LabeledBy -and $_.Current.LabeledBy.Current.Name -in $script:noiseLabels)) -and
        (Get-Pattern $_ ([Windows.Automation.TogglePattern]::Pattern))
    })
    if ($matches.Count -eq 1) { return $matches[0] }
}

function Read-NoiseToggle($Control) {
    $pattern = Get-Pattern $Control ([Windows.Automation.TogglePattern]::Pattern)
    if (-not $pattern) { Fail 'profile' }
    switch ($pattern.Current.ToggleState) {
        ([Windows.Automation.ToggleState]::On) { return 'On' }
        ([Windows.Automation.ToggleState]::Off) { return 'Off' }
        default { Fail 'profile' }
    }
}

function Get-ProfileState {
    if ($script:teamsCallPanel) {
        $current = 'TeamsCallUnmanaged'
        $control = Find-NoiseToggle
        if ($control) {
            try { $current = Read-NoiseToggle $control } catch { $current = 'TeamsCallUnmanaged' }
        }
        # An unreadable control cannot prove a pending desktop restoration.
        if ($script:restoringProfile -and $current -eq 'TeamsCallUnmanaged') { Fail 'profile' }
        return @{ current = $current; target = $current }
    }
    $control = Find-NoiseToggle
    if (-not $control) { Fail 'profile' }
    $current = Read-NoiseToggle $control
    $target = if ($current -ceq 'Off' -or $control.Current.IsEnabled) { 'Off' }
    return @{ current = $current; target = $target }
}

function Set-Profile([string]$Current, [string]$Target) {
    if ($script:teamsCallPanel) {
        if ($Current -cne $Target -or (Get-ProfileState).current -cne $Current) { Fail 'profile' }
        return
    }
    try { Set-TeamsNoiseSuppression $Current $Target } catch {
        if (-not $script:bridgeFailureStage) { $script:bridgeFailureStage = 'teams-noise-suppression' }
        throw
    }
}

function Set-TeamsNoiseSuppression([string]$Current, [string]$Target) {
    if ($Target -cnotin @('On', 'Off')) { Fail 'profile' }
    $control = Find-NoiseToggle
    if (-not $control) { Fail 'profile' }
    $actual = Read-NoiseToggle $control
    if ($actual -cne $Current) { Fail 'changed' }
    if ($actual -ceq $Target) { return }
    Show-Control $control 'profile'
    Assert-Parent
    if (-not $control.Current.IsEnabled) { Fail 'profile' }
    $pattern = Get-Pattern $control ([Windows.Automation.TogglePattern]::Pattern)
    if (-not $pattern -or (Read-NoiseToggle $control) -cne $Current) { Fail 'changed' }
    $script:attempted.profile = $true
    try { $pattern.Toggle() } catch { }
    $null = Wait-ForUi {
        $selected = Find-NoiseToggle
        if ($selected -and (Read-NoiseToggle $selected) -ceq $Target) { $true }
    } 'profile'
}

if ($MyInvocation.InvocationName -ne '.') { Invoke-MeetingRequest }
