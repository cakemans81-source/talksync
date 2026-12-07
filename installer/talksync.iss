; TalkSync Inno Setup 6 Installer Script
; Built by scripts/build-inno.mjs after `electron-builder --win dir`

#ifndef MyAppName
  #define MyAppName "TalkSync"
#endif
#ifndef MyAppVersion
  #define MyAppVersion "0.2.14"
#endif
#ifndef MyAppPublisher
  #define MyAppPublisher "IRU Inc."
#endif
#ifndef MyAppURL
  #define MyAppURL "https://talksync-nu.vercel.app"
#endif
#ifndef MyAppExeName
  #define MyAppExeName "TalkSync.exe"
#endif
#ifndef SourceDir
  #define SourceDir "..\dist-electron\win-unpacked"
#endif
#ifndef OutputDir
  #define OutputDir "..\dist-electron"
#endif

[Setup]
AppId={{D9A6B4E2-7C31-4F88-9B45-2E8A10C65F31}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
VersionInfoVersion={#MyAppVersion}.0
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL=https://github.com/cakemans81-source/talksync/releases
DefaultDirName={localappdata}\Programs\TalkSync
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename=TalkSync-Setup-v{#MyAppVersion}
SetupIconFile=..\build\icon.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName}
Compression=lzma2/fast
SolidCompression=no
WizardStyle=modern
CloseApplications=force
CloseApplicationsFilter=*.exe,*.dll,*.asar
RestartApplications=no
#ifdef UseSignTool
SignTool=evsign
SignedUninstaller=yes
#else
SignedUninstaller=no
#endif

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "korean"; MessagesFile: "compiler:Languages\Korean.isl"
Name: "japanese"; MessagesFile: "compiler:Languages\Japanese.isl"
Name: "german"; MessagesFile: "compiler:Languages\German.isl"
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"
Name: "french"; MessagesFile: "compiler:Languages\French.isl"
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"
Name: "portuguese"; MessagesFile: "compiler:Languages\Portuguese.isl"
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "thai"; MessagesFile: "compiler:Languages\Thai.isl"
Name: "italian"; MessagesFile: "compiler:Languages\Italian.isl"
Name: "dutch"; MessagesFile: "compiler:Languages\Dutch.isl"
Name: "polish"; MessagesFile: "compiler:Languages\Polish.isl"
Name: "turkish"; MessagesFile: "compiler:Languages\Turkish.isl"
Name: "ukrainian"; MessagesFile: "compiler:Languages\Ukrainian.isl"
Name: "arabic"; MessagesFile: "compiler:Languages\Arabic.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[InstallDelete]
Type: files; Name: "{app}\Uninstall TalkSync.exe"
Type: files; Name: "{app}\uninstallerIcon.ico"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Classes\talksync"; ValueType: string; ValueName: ""; ValueData: "URL:TalkSync OAuth Protocol"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\talksync"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\talksync\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\{#MyAppExeName},0"
Root: HKCU; Subkey: "Software\Classes\talksync\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#MyAppExeName}"" ""%1"""

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\{#MyAppExeName}"; Flags: nowait; Check: ShouldAutoLaunch

[Code]
function CreateFileW(
  lpFileName: string;
  dwDesiredAccess, dwShareMode, lpSecurityAttributes,
  dwCreationDisposition, dwFlagsAndAttributes, hTemplateFile: Cardinal
): Cardinal;
  external 'CreateFileW@kernel32.dll stdcall';

function CloseHandle(hObject: Cardinal): Integer;
  external 'CloseHandle@kernel32.dll stdcall';

function ShouldAutoLaunch(): Boolean;
begin
  Result := ExpandConstant('{param:AUTOLAUNCH|0}') = '1';
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  AppExe: string;
  Attempts: Integer;
  H: Cardinal;
begin
  Result := '';
  if not ShouldAutoLaunch() then
    Exit;

  AppExe := ExpandConstant('{app}\{#MyAppExeName}');
  if not FileExists(AppExe) then
    Exit;

  for Attempts := 1 to 40 do
  begin
    { GENERIC_WRITE ($40000000) | share READ+DELETE (5) | OPEN_EXISTING (3) }
    H := CreateFileW(AppExe, $40000000, 5, 0, 3, $80, 0);
    if (H <> 0) and (H <> $FFFFFFFF) then
    begin
      CloseHandle(H);
      Exit;
    end;
    Sleep(250);
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
  begin
    { Remove legacy NSIS ARP entry from v0.1.0-v0.2.2 upgrades }
    RegDeleteKeyIncludingSubkeys(
      HKCU,
      'Software\Microsoft\Windows\CurrentVersion\Uninstall\85877a3a-c36e-5e53-ba84-fa4e18845eaf'
    );
  end;
end;
