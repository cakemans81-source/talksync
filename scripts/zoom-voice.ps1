#Requires -Version 5.1
. (Join-Path $PSScriptRoot 'meeting-voice-controls.ps1')
$script:meetingApp = 'Zoom'

function Find-ZoomSettings([switch]$Refresh) {
    $windows = @(Get-MeetingFamilyWindows -Refresh:$Refresh | Where-Object {
        $_.Current.Name -in @('Settings', 'Zoom Settings', 'Zoom Workplace Settings', '설정', 'Zoom 설정')
    })
    if ($windows.Count -gt 1) { Fail 'settings' }
    if ($windows.Count -eq 1) { return $windows[0] }
}

function Get-MeetingWindow([int]$ProcessId) {
    Initialize-MeetingFamily $ProcessId @('Zoom')
    $settings = Find-ZoomSettings
    if ($settings) { return Show-MeetingWindow $settings }
    $windows = @(Get-MeetingFamilyWindows | Where-Object { $_.Current.Name -in @('Zoom Workplace', 'Zoom') })
    if ($windows.Count -ne 1) { Fail 'settings' }
    return Show-MeetingWindow $windows[0]
}

# The Qt accessibility bridge exposes names and roles remotely. Cache those
# properties in one traversal, and always read live values and selection patterns.
function Get-ZoomNodes($Window) {
    $id = Get-ElementId $Window
    if ($script:zoomTreeId -ne $id -or -not $script:zoomTree) {
        $cache = [Windows.Automation.CacheRequest]::new()
        $cache.Add([Windows.Automation.AutomationElement]::NameProperty)
        $cache.Add([Windows.Automation.AutomationElement]::ControlTypeProperty)
        $cache.Push()
        try {
            $script:zoomTree = Wait-ForUi {
                $nodes = $Window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
                if ($nodes.Count -gt 0) { return ,$nodes }
            } 'settings'
            if ($script:zoomTree.Count -eq 0 -or $script:zoomTree.Count -gt 5000) { Fail 'settings' }
            $script:zoomTreeId = $id
        } finally { $cache.Pop() }
    }
    foreach ($element in $script:zoomTree) { $element }
}

function Find-ZoomAction($Window, [string[]]$Names, $Types) {
    $matches = @(Get-ZoomNodes $Window | Where-Object {
        $_.Cached.ControlType -in $Types -and
        (($_.Cached.Name -replace ', (?:목록 항목|list item), [0-9]+/[0-9]+$', '') -in $Names) -and $_.Current.IsEnabled -and
        ((Get-Pattern $_ ([Windows.Automation.SelectionItemPattern]::Pattern)) -or
         (Get-Pattern $_ ([Windows.Automation.InvokePattern]::Pattern)))
    })
    if ($matches.Count -eq 1) { return $matches[0] }
}

function Find-Microphone {
    if ($script:zoomCombo -and $script:zoomCombo.Current.Name -match '^(?:현재 마이크|Current microphone)[: ]+.+$') { return $script:zoomCombo }
    $matches = @(Get-ZoomNodes $script:window | Where-Object {
        $_.Cached.ControlType -eq [Windows.Automation.ControlType]::ComboBox -and
        $_.Cached.Name -match '^(?:현재 마이크|Current microphone)[: ]+.+$'
    })
    if ($matches.Count -eq 1) { $script:zoomCombo = $matches[0]; return $matches[0] }
}

function Open-MicrophoneMenu {
    $combo = Find-Microphone
    if (-not $combo -or $combo.Current.Name -notmatch '^(?:현재 마이크|Current microphone)[: ]+(.+)$') { Fail 'microphone' }
    $display = Read-Text $Matches[1]
    $options = @(Get-MicrophoneOptions $combo | Where-Object {
        $pattern = Get-Pattern $_ ([Windows.Automation.SelectionItemPattern]::Pattern)
        $owner = $pattern.Current.SelectionContainer
        $owner -and (Get-ElementId $owner) -ceq (Get-ElementId $combo)
    })
    $selected = @($options | Where-Object { $_.Current.Name -ceq $display })
    if ($selected.Count -ne 1) { Fail 'microphone' }
    return @{ current = @{ display = $display; option = $display }; options = $options }
}

function Get-Microphone {
    try { return (Open-MicrophoneMenu).current } catch {
        # The popup can replace the accessibility provider even though the
        # settings HWND stays alive. Rebind once, without sending any input.
        $script:zoomCombo = $null
        $script:zoomTree = $null
        try { return (Open-MicrophoneMenu).current } catch {
            if (-not $script:bridgeFailureStage) { $script:bridgeFailureStage = 'zoom-mic-current-option' }
            throw
        }
    }
}

function Select-ZoomItem($Item, [string]$Field) {
    Assert-Parent
    if (-not $Item.Current.IsEnabled) { Fail $Field }
    $pattern = Get-Pattern $Item ([Windows.Automation.SelectionItemPattern]::Pattern)
    if (-not $pattern) { Fail $Field }
    $script:attempted[$Field] = $true
    $pattern.Select()
}

# Zoom exposes a custom native popup only while its own combo is open. Messages
# below always address a verified HWND; no pointer movement or global input.
function Initialize-ZoomNative {
    if ('TalkSync.ZoomPopup' -as [type]) { return }
    Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
namespace TalkSync {
    public static class ZoomPopup {
        [StructLayout(LayoutKind.Sequential)] struct Point { public int X,Y; }
        [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left,Top,Right,Bottom; }
        delegate bool EnumWindow(IntPtr hwnd,IntPtr data);
        [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindow visit,IntPtr data);
        [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd,int command);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out int process);
        [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd,StringBuilder name,int capacity);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
        public static bool Hits(IntPtr target,int x,int y) { return WindowFromPoint(new Point { X=x,Y=y })==target; }
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
        [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
        [DllImport("user32.dll",SetLastError=true)] static extern bool AttachThreadInput(uint first,uint second,bool attach);
        [StructLayout(LayoutKind.Sequential)] struct Msg {
            public IntPtr hwnd; public uint message; public UIntPtr wParam; public IntPtr lParam;
            public uint time; public Point pt; public uint privateValue;
        }
        [DllImport("user32.dll")] static extern bool PeekMessage(out Msg msg,IntPtr hwnd,uint first,uint last,uint remove);
        public static bool WaitActive(IntPtr owner,int milliseconds) {
            var timer=System.Diagnostics.Stopwatch.StartNew();
            do {
                if (GetForegroundWindow()==owner) return true;
                System.Threading.Thread.Sleep(25);
            } while(timer.ElapsedMilliseconds<milliseconds);
            return GetForegroundWindow()==owner;
        }
        public static string Activate(IntPtr owner,int pid) {
            int p; uint targetThread=GetWindowThreadProcessId(owner,out p);
            if (p!=pid || targetThread==0 || !IsWindowVisible(owner)) return "zoom-focus-owner";
            if (GetForegroundWindow()==owner) return null;
            // A hidden STA helper can reach this path without a Win32 message queue.
            Msg unused; PeekMessage(out unused,IntPtr.Zero,0,0,0);
            SetForegroundWindow(owner);
            if (WaitActive(owner,350)) return null;
            IntPtr foreground=GetForegroundWindow();
            if (foreground==IntPtr.Zero) {
                // Closing TalkSync may temporarily leave the desktop with no active HWND.
                var timer=System.Diagnostics.Stopwatch.StartNew();
                do { System.Threading.Thread.Sleep(25); foreground=GetForegroundWindow(); }
                while(foreground==IntPtr.Zero && timer.ElapsedMilliseconds<500);
            }
            int other; uint from=GetCurrentThreadId(), to=GetWindowThreadProcessId(foreground,out other);
            if(to==0) return "zoom-focus-no-foreground";
            if(from==to) return "zoom-focus-same-thread";
            if(!AttachThreadInput(from,to,true)) return "zoom-focus-queue";
            try {
                if(GetForegroundWindow()!=foreground) return "zoom-focus-changed";
                SetForegroundWindow(owner);
            } finally { AttachThreadInput(from,to,false); }
            return WaitActive(owner,500) ? null : "zoom-focus-not-active";
        }
        [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point location);
        [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr hwnd,ref Point point);
        [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hwnd,out Rect rect);
        [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd,uint message,IntPtr key,IntPtr position);
        [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
        public static IntPtr Find(IntPtr owner,int pid) {
            var found=new List<IntPtr>();
            EnumWindows(delegate(IntPtr h,IntPtr unused) {
                int p; GetWindowThreadProcessId(h,out p);
                if (p==pid && GetWindow(h,4)==owner && IsWindowVisible(h)) {
                    var name=new StringBuilder(128); GetClassName(h,name,name.Capacity);
                    if (name.ToString()=="zoom_dui_combobox_droplist") found.Add(h);
                }
                return true;
            },IntPtr.Zero);
            return found.Count==1 ? found[0] : IntPtr.Zero;
        }
        public static bool Click(IntPtr owner,IntPtr target,int pid,int x,int y) {
            int p; GetWindowThreadProcessId(owner,out p);
            if (p!=pid || !IsWindowVisible(owner)) return false;
            // No global input: send only to the independently hit-tested HWND.
            // An unrelated foreground window cannot receive either message.
            if (target!=owner && Find(owner,pid)!=target) return false;
            var point=new Point { X=x,Y=y };
            if (WindowFromPoint(point)!=target || !ScreenToClient(target,ref point)) return false;
            Rect r;
            if (!GetClientRect(target,out r) || point.X<0 || point.Y<0 || point.X>=r.Right || point.Y>=r.Bottom) return false;
            IntPtr pos=new IntPtr((point.Y<<16)|(point.X&65535));
            return PostMessage(target,0x201,new IntPtr(1),pos) && PostMessage(target,0x202,IntPtr.Zero,pos);
        }
        public static void Dismiss(IntPtr owner,IntPtr menu,int pid) {
            if (menu!=IntPtr.Zero && Find(owner,pid)==menu) PostMessage(owner,0x1f,IntPtr.Zero,IntPtr.Zero);
        }
    }
}
"@
}

function Find-ZoomPopupItem([IntPtr]$Popup, [string]$Name) {
    $win = [Windows.Automation.AutomationElement]::FromHandle($Popup)
    if (-not $win -or $win.Current.ProcessId -ne $script:window.Current.ProcessId) { Fail 'microphone' }
    $items = @($win.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) | Where-Object {
        $_.Current.Name -ceq $Name -and $_.Current.ControlType -in @(
            [Windows.Automation.ControlType]::ListItem, [Windows.Automation.ControlType]::MenuItem) -and
        $_.Current.IsEnabled -and -not $_.Current.BoundingRectangle.IsEmpty
    })
    if ($items.Count -eq 1) { return $items[0] }
}

function Set-Microphone($Current, $Target) {
    $stage = 'zoom-mic-selection'
    $popup = [IntPtr]::Zero
    $dpi = [IntPtr]::Zero
    try {
        $menu = Open-MicrophoneMenu
        if (-not (Test-MicIdentity $menu.current $Current)) { Fail 'changed' }
        if (Test-MicIdentity $menu.current $Target) { return }
        $matches = @($menu.options | Where-Object { $_.Current.Name -ceq $Target.option })
        if ($matches.Count -ne 1) { Fail 'microphone' }
        Initialize-ZoomNative
        $dpi = [TalkSync.ZoomPopup]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))
        $owner = [IntPtr]::new($script:window.Current.NativeWindowHandle)
        $processId = $script:window.Current.ProcessId
        $stage = 'zoom-mic-existing-popup'
        if ([TalkSync.ZoomPopup]::Find($owner,$processId) -ne [IntPtr]::Zero) { Fail 'microphone' }
        $stage = 'zoom-mic-combo-bounds'
        $combo = Find-Microphone
        $rect = $combo.Current.BoundingRectangle
        if (-not $combo.Current.IsEnabled -or $rect.IsEmpty -or $rect.Width -lt 24) { Fail 'microphone' }
        $x = [int]($rect.Right - 12)
        $y = [int]($rect.Top + $rect.Height / 2)
        Assert-Parent
        $stage = 'zoom-mic-activate'
        $focusFailure = [TalkSync.ZoomPopup]::Activate($owner,$processId)
        if ($focusFailure) {
            $stage = $focusFailure
            # UI Automation asks only the PID-verified settings provider to take focus.
            try { $script:window.SetFocus() } catch {}
            if (-not [TalkSync.ZoomPopup]::WaitActive($owner,500)) { Fail 'microphone' }
        }
        $stage = 'zoom-mic-combo-obscured'
        $null = Wait-ForUi { if ([TalkSync.ZoomPopup]::Hits($owner,$x,$y)) { $true } } 'microphone'
        $stage = 'zoom-mic-combo-dispatch'
        if ($combo.Current.Name -notmatch '^(?:현재 마이크|Current microphone)[: ]+(.+)$' -or $Matches[1] -cne $Current.option) { Fail 'changed' }
        if (-not $combo.Current.BoundingRectangle.Contains([double]$x,[double]$y)) { Fail 'microphone' }
        if (-not [TalkSync.ZoomPopup]::Click($owner,$owner,$processId,$x,$y)) { Fail 'microphone' }
        $stage = 'zoom-mic-popup-not-open'
        $popup = Wait-ForUi {
            $found = [TalkSync.ZoomPopup]::Find($owner,$processId)
            if ($found -ne [IntPtr]::Zero) { $found }
        } 'microphone'
        $stage = 'zoom-mic-popup-option'
        $item = Wait-ForUi { Find-ZoomPopupItem $popup $Target.option } 'microphone'
        $rect = $item.Current.BoundingRectangle
        if ($rect.IsEmpty -or $item.Current.Name -cne $Target.option) { Fail 'microphone' }
        $x = [int]($rect.Left + $rect.Width / 2)
        $y = [int]($rect.Top + $rect.Height / 2)
        $stage = 'zoom-mic-commit'
        Assert-Parent
        $script:attempted.microphone = $true
        if (-not [TalkSync.ZoomPopup]::Click($owner,$popup,$processId,$x,$y)) { Fail 'microphone' }
        $stage = 'zoom-mic-readback'
        $null = Wait-ForUi {
            if ([TalkSync.ZoomPopup]::Find($owner,$processId) -eq [IntPtr]::Zero) { $true }
        } 'microphone'
        # Closing the popup may replace the underlying settings provider.
        # Bind to the current combo and verify both its display and owned option.
        $script:zoomCombo = $null
        $script:zoomTree = $null
        $null = Wait-ForUi {
            try {
                $observed = (Open-MicrophoneMenu).current
                if (Test-MicIdentity $observed $Target) { return $true }
            } catch [Windows.Automation.ElementNotAvailableException] {
                $script:zoomCombo = $null
                $script:zoomTree = $null
            } catch [InvalidOperationException] {
                if ($_.Exception.Message -ne 'microphone') { throw }
                $script:zoomCombo = $null
                $script:zoomTree = $null
            }
        } 'microphone'
    } catch {
        if (-not $script:bridgeFailureStage) { $script:bridgeFailureStage = $stage }
        throw
    } finally {
        if ($popup -ne [IntPtr]::Zero) { [TalkSync.ZoomPopup]::Dismiss($owner,$popup,$processId) }
        if ($dpi -ne [IntPtr]::Zero) { $null = [TalkSync.ZoomPopup]::SetThreadDpiAwarenessContext($dpi) }
    }
}

function Open-VoiceSettings {
    $settings = Find-ZoomSettings
    if (-not $settings) {
        $button = Find-ZoomAction $script:window @('Settings', '설정') @([Windows.Automation.ControlType]::Button)
        if (-not $button) { Fail 'settings' }
        Invoke-Control $button 'settings'
        $settings = Wait-ForUi { Find-ZoomSettings -Refresh } 'settings'
        $script:openedSettings = $true
    }
    $script:window = Show-MeetingWindow $settings
    if (Find-Microphone) { return }
    $audio = Find-ZoomAction $settings @('Audio', '오디오') @(
        [Windows.Automation.ControlType]::TabItem, [Windows.Automation.ControlType]::ListItem,
        [Windows.Automation.ControlType]::Button, [Windows.Automation.ControlType]::TreeItem)
    if (-not $audio) { Fail 'settings' }
    $tabPattern = Get-Pattern $audio ([Windows.Automation.SelectionItemPattern]::Pattern)
    if (-not $script:openedSettings -and $tabPattern -and $tabPattern.Current.SelectionContainer) {
        $selection = Get-Pattern $tabPattern.Current.SelectionContainer ([Windows.Automation.SelectionPattern]::Pattern)
        if ($selection) {
            $previous = @($selection.Current.GetSelection())
            if ($previous.Count -eq 1 -and (Get-ElementId $previous[0]) -cne (Get-ElementId $audio)) {
                $script:priorAudioTab = $previous[0]
                $script:openedAudioTab = $audio
            }
        }
    }
    Invoke-Control $audio 'settings'
    $script:zoomTree = $null
    $null = Wait-ForUi {
        $mic = Find-Microphone
        if ($mic) { return $mic }
        $script:zoomTree = $null
    } 'microphone'
}

function Restore-MeetingPage {
    $current = Get-Pattern $script:openedAudioTab ([Windows.Automation.SelectionItemPattern]::Pattern)
    if ($current -and $current.Current.IsSelected) { Invoke-Control $script:priorAudioTab 'settings' }
}

function Close-VoiceSettings {
    $settings = Find-ZoomSettings
    if ($settings -and (Get-ElementId $settings) -ceq (Get-ElementId $script:window)) {
        $pattern = Get-Pattern $settings ([Windows.Automation.WindowPattern]::Pattern)
        if ($pattern) { $pattern.Close() }
    }
}

function Get-ProfileState {
    $targets = @('Original sound for musicians', '뮤지션을 위한 원음', '음악가용 원음', '음악가를 위한 원음', '뮤지션용 원음', '음악가를 위한 오리지널 사운드')
    $modes = @('Noise removal (default)', 'Noise removal', 'Zoom background noise removal', '소음 제거(기본값)',
        '소음 제거', 'Personalized audio isolation', '개인화된 오디오 분리') + $targets
    $items = @(Get-ZoomNodes $script:window | Where-Object {
        $_.Cached.ControlType -eq [Windows.Automation.ControlType]::RadioButton -and
        ($_.Cached.Name -replace ' [1-3]/3$', '') -in $modes
    })
    $radios = @($items | Where-Object { ($_.Current.Name -replace ' [1-3]/3$', '') -in $targets })
    if ($items.Count -lt 2 -or $items.Count -gt 3 -or $radios.Count -ne 1) { Fail 'profile' }
    $selected = @($items | Where-Object {
        (Get-Pattern $_ ([Windows.Automation.SelectionItemPattern]::Pattern)).Current.IsSelected
    })
    if ($selected.Count -ne 1 -or -not $selected[0].Current.Name) { Fail 'profile' }
    $mode = Read-Text $selected[0].Current.Name
    if (@($items | Where-Object { $_.Current.Name -ceq $mode }).Count -ne 1) { Fail 'profile' }
    return @{ current = $mode; target = $(if ($radios[0].Current.IsEnabled) { Read-Text $radios[0].Current.Name }); items = $items }
}

function Set-Profile([string]$Current, [string]$Target) {
    $stage = 'zoom-mode-selection'
    try {
        $state = Get-ProfileState
        if ($state.current -cne $Current) { Fail 'changed' }
        if ($Current -ceq $Target) { return }
        $matches = @($state.items | Where-Object { $_.Current.Name -ceq $Target })
        if ($matches.Count -ne 1) { Fail 'profile' }
        $stage = 'zoom-mode-select'
        Select-ZoomItem $matches[0] 'profile'
        $stage = 'zoom-mode-readback'
        $null = Wait-ForUi { if ((Get-ProfileState).current -ceq $Target) { $true } } 'profile'
    } catch {
        if (-not $script:bridgeFailureStage) { $script:bridgeFailureStage = $stage }
        throw
    }
}

Invoke-MeetingRequest
