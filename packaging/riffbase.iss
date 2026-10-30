; Riffbase Windows installer — Inno Setup 6
; Build: deploy/scripts/build-desktop.ps1 (Windows) or dev/lib/native-packaging/build-desktop-ci.sh (Docker, no Windows needed)

#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif

#define AppName "Riffbase"
#define AppPublisher "Andrea Osma Rafael"
#define AppExeName "Riffbase.exe"
#define BundleDir "..\backend\dist\Riffbase"
#define OutputDir "out"

[Setup]
AppId={{63094C94-5D81-4847-9362-C5CC5E34F7F2}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#AppPublisher}
DefaultDirName={localappdata}\Programs\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
OutputDir={#OutputDir}
OutputBaseFilename=RiffbaseSetup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\{#AppExeName}

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Crear acceso directo en el escritorio"; GroupDescription: "Accesos directos:"; Flags: unchecked

[Files]
Source: "{#BundleDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExeName}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExeName}"; Description: "Abrir {#AppName}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; Never delete user data — only app binaries under {app}

[Code]
function InitializeUninstall(): Boolean;
var
  Msg: String;
begin
  Msg := 'Se desinstalará Riffbase de este equipo.' + #13#10 + #13#10 +
         'Tu repertorio en %LOCALAPPDATA%\Riffbase\data NO se borrará.' + #13#10 +
         '¿Continuar?';
  Result := MsgBox(Msg, mbConfirmation, MB_YESNO) = IDYES;
end;
