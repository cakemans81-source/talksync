#Requires -Version 5.1
# powershell.exe -NoProfile -NonInteractive -STA -ExecutionPolicy Bypass -File scripts/teams-call-panel.test.ps1
# In-memory UI Automation doubles. Never enumerate, focus or click a real window.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
. (Join-Path $PSScriptRoot 'teams-voice.ps1')

function Assert-Parent {}
function Get-ParentProcess($Value) { return $null }
function Get-MeetingWindow($ProcessId) { return $script:teamsCallPanel.root }
function Get-Descendants($Element, [switch]$IncludeOffscreen) { return $script:nodes }
function Show-Control($Element, $Code) { if ($Element.Current.IsOffscreen) { throw $Code } }
function Get-Pattern($Element, $Pattern) {
    if ($Pattern -eq [Windows.Automation.SelectionItemPattern]::Pattern) { return $Element.selection }
    if ($Pattern -eq [Windows.Automation.TogglePattern]::Pattern) { return $Element.toggle }
}
function New-FakeNode($Type, $Name) {
    return @{ Current = @{ ControlType = $Type; Name = $Name; IsEnabled = $true; IsOffscreen = $false } }
}
function New-FakeRadio([string]$Group, [string]$Name, [bool]$Selected) {
    $node = New-FakeNode ([Windows.Automation.ControlType]::RadioButton) $Name
    $node.selection = [pscustomobject]@{ Group = $Group; Current = @{ IsSelected = $Selected } }
    $node.selection | Add-Member -MemberType ScriptMethod -Name Select -Value {
        $script:writes++
        foreach ($item in $script:nodes) {
            if ($item.selection.Group -eq $this.Group) { $item.selection.Current.IsSelected = $false }
        }
        $this.Current.IsSelected = $true
    }
    return $node
}
function Assert-Result([bool]$Condition, [string]$Reason) {
    if (-not $Condition) { throw $Reason }
}

$script:writes = 0
$script:teamsCallPanel = @{
    root = (New-FakeNode ([Windows.Automation.ControlType]::Pane) '오디오 설정')
    title = (New-FakeNode ([Windows.Automation.ControlType]::Text) '오디오 설정')
}
$mic = 'CABLE-A Output(VB-Audio Virtual Cable A)'
$speaker = 'CABLE-B Input(VB-Audio Virtual Cable B)'
$speaker16 = 'CABLE-B In 16ch(VB-Audio Virtual Cable B)'
$mute = New-FakeNode ([Windows.Automation.ControlType]::Button) '마이크'
$mute.toggle = @{ Current = @{ ToggleState = [Windows.Automation.ToggleState]::Off } }
$noise = New-FakeNode ([Windows.Automation.ControlType]::CheckBox) '소음 감소'
$noise.toggle = @{ Current = @{ ToggleState = [Windows.Automation.ToggleState]::On } }
$b = New-FakeRadio 'speaker' $speaker $true
$headset = New-FakeRadio 'speaker' 'Headphones' $false
$a = New-FakeRadio 'microphone' $mic $true
$script:nodes = @(
    (New-FakeNode ([Windows.Automation.ControlType]::Button) '스피커')
    $headset
    (New-FakeRadio 'speaker' $speaker16 $false)
    $b
    $mute
    (New-FakeNode ([Windows.Automation.ControlType]::Button) '마이크')
    (New-FakeRadio 'microphone' 'Headset mic' $false)
    $a
    $noise
)
function Invoke-FakePreset {
    $request = @{ op = 'plan'; pid = 123; targetMicName = $mic; targetSpeakerName = $speaker; speakerOnly = $false }
    $plan = Handle-Request $request
    $request.op = 'apply'
    $request.original = $plan.original
    $request.applied = $plan.applied
    $result = Handle-Request $request
    Assert-Result ($result.ok -and $result.state.microphone.option -ceq $mic -and
        $result.state.speaker.option -ceq $speaker) 'Wrong A/B readback'
    return $plan
}
$b.Current.IsEnabled = $false
$plan = Invoke-FakePreset
$b.Current.IsEnabled = $true
Assert-Result ($script:writes -eq 0 -and $plan.applied.profile -ceq 'On') 'Manual settings must not be changed'
$headset.selection.Current.IsSelected = $true
$b.selection.Current.IsSelected = $false
$plan = Invoke-FakePreset
Assert-Result ($script:writes -eq 1 -and $b.selection.Current.IsSelected) 'Expected one B selection'
$result = Restore-Meeting $plan.original $plan.applied $false $false $true
Assert-Result ($result.ok -and $script:writes -eq 2 -and $headset.selection.Current.IsSelected) 'Speaker restore failed'
Assert-Result ($a.selection.Current.IsSelected -and -not $script:attempted.profile -and
    -not $script:attempted.microphone) 'Mic or noise settings changed'
$script:nodes = @($script:nodes | Where-Object { $_ -ne $noise })
Assert-Result ((Get-ProfileState).current -ceq 'TeamsCallUnmanaged') 'Missing profile was not left unmanaged'
$b.selection.Current.IsSelected = $true
$rejected = $false
try { $null = Get-TeamsCallMenu speaker } catch { $rejected = $_.Exception.Message -eq 'speaker' }
Assert-Result ($rejected -and $script:writes -eq 2) 'Ambiguous selection accepted'
Write-Host 'PASS Teams call-panel routing, verification and restore'
