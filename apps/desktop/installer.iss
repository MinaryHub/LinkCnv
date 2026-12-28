; Windows installer (Inno Setup 6):  iscc /DV=0.6.0 apps\desktop\installer.iss     -> out\LinkCnv-Setup-0.6.0.exe
; For the current user only, so no administrator rights are needed. Settings live in %LOCALAPPDATA%\LinkCnv
; and are kept on update and uninstall.
[Setup]
AppId={{8C0B6C5E-5B0B-4C0E-9E55-0E6D7C1B51C7}
AppName=LinkCnv
AppVersion={#V}
AppVerName=LinkCnv {#V}
AppPublisher=MinaryHub
AppPublisherURL=https://github.com/MinaryHub/LinkCnv
VersionInfoVersion={#V}
DefaultDirName={localappdata}\Programs\LinkCnv
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
MinVersion=10.0
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; never kill a running program (it may be moving a conveyor): ask to close it
AppMutex=LinkCnvDesktop
CloseApplications=no
SetupIconFile=apps\desktop\linkcnv.ico
UninstallDisplayIcon={app}\LinkCnv.exe
SourceDir=..\..
OutputDir=out
OutputBaseFilename=LinkCnv-Setup-{#V}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ShowLanguageDialog=auto

[Languages]
Name: "ko"; MessagesFile: "compiler:Languages\Korean.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[CustomMessages]
ko.Share=LinkCnv (휴대폰·태블릿 접속 허용)
en.Share=LinkCnv (let phones and tablets connect)

[InstallDelete]
Type: filesandordirs; Name: "{app}\_internal"

[Files]
Source: "dist\LinkCnv\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"

[Icons]
Name: "{autoprograms}\LinkCnv"; Filename: "{app}\LinkCnv.exe"
Name: "{autoprograms}\{cm:Share}"; Filename: "{app}\LinkCnv.exe"; Parameters: "--share"
Name: "{autodesktop}\LinkCnv"; Filename: "{app}\LinkCnv.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\LinkCnv.exe"; Description: "{cm:LaunchProgram,LinkCnv}"; Flags: nowait postinstall skipifsilent
