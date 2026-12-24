$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

foreach ($regPath in @(
  "HKLM:\SOFTWARE\Microsoft\.NETFramework\v4.0.30319",
  "HKLM:\SOFTWARE\Wow6432Node\Microsoft\.NETFramework\v4.0.30319"
)) {
  if (Test-Path $regPath) {
    Set-ItemProperty -Path $regPath -Name "SchUseStrongCrypto" -Value 1 -Type DWord -ErrorAction SilentlyContinue
    Set-ItemProperty -Path $regPath -Name "SystemDefaultTlsVersions" -Value 1 -Type DWord -ErrorAction SilentlyContinue
  }
}

if (-not $env:ARI_RUNNER_TOKEN) {
  Write-Error "ARI_RUNNER_TOKEN missing."
  exit 1
}

Write-Host "== [1/4] Checking Windows VPS disk space ==" -ForegroundColor Cyan
$drive = Get-PSDrive C
$freeGb = [math]::Round($drive.Free / 1GB, 1)
Write-Host "Free space on C: $freeGb GB"
if ($freeGb -lt 8) {
  Write-Warning "Low free space on C: ($freeGb GB)."
}

$tmp = "C:\ari-vps-setup"
New-Item -ItemType Directory -Force -Path $tmp | Out-Null

function Install-IfMissing($CheckPath, $Name, $Url, $FileName, $ArgsList) {
  if (Test-Path $CheckPath) {
    Write-Host "OK  $Name already installed." -ForegroundColor Green
    return
  }
  Write-Host "Installing $Name..." -ForegroundColor Yellow
  $out = Join-Path $tmp $FileName
  Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $out
  if ($FileName.EndsWith(".msi")) {
    Start-Process "msiexec.exe" -ArgumentList (@("/i", "`"$out`"", "/qn", "/norestart") + $ArgsList) -Wait -NoNewWindow
  } else {
    Start-Process $out -ArgumentList $ArgsList -Wait -NoNewWindow
  }
  Write-Host "OK  $Name installed." -ForegroundColor Green
}

Write-Host "== [2/4] Verifying build tools ==" -ForegroundColor Cyan
Install-IfMissing "C:\Program Files\7-Zip\7z.exe" "7-Zip" `
  "https://www.7-zip.org/a/7z2408-x64.exe" "7z.exe" @("/S")

Install-IfMissing "C:\Program Files\Git\cmd\git.exe" "Git for Windows" `
  "https://github.com/git-for-windows/git/releases/download/v2.47.1.windows.1/Git-2.47.1-64-bit.exe" "git-setup.exe" `
  @("/VERYSILENT", "/NORESTART", "/NOCANCEL", "/SP-")

Install-IfMissing "C:\Program Files\GitHub CLI\gh.exe" "GitHub CLI" `
  "https://github.com/cli/cli/releases/download/v2.63.2/gh_2.63.2_windows_amd64.msi" "gh.msi" @()

Install-IfMissing "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" "Inno Setup 6" `
  "https://github.com/jrsoftware/issrc/releases/download/is-6_7_4/innosetup-6.7.4.exe" "innosetup.exe" `
  @("/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/ALLUSERS")

$vsWhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$hasVc = $false
if (Test-Path $vsWhere) {
  $vcPath = & $vsWhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 Microsoft.VisualStudio.Component.VC.CMake.Project -property installationPath
  $hasSdk = Test-Path "${env:ProgramFiles(x86)}\Windows Kits\10\Include\10.*"
  if ($vcPath -and $hasSdk) { $hasVc = $true }
}
if (-not $hasVc) {
  Write-Host "Ensuring Visual Studio 2022 C++ Build Tools + CMake + Windows SDK..." -ForegroundColor Yellow
  $vsExe = Join-Path $tmp "vs_buildtools.exe"
  if (-not (Test-Path $vsExe)) {
    Invoke-WebRequest -UseBasicParsing -Uri "https://aka.ms/vs/17/release/vs_buildtools.exe" -OutFile $vsExe
  }
  Start-Process $vsExe -ArgumentList @(
    "--quiet", "--wait", "--norestart", "--nocache",
    "--add", "Microsoft.VisualStudio.Workload.VCTools",
    "--add", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
    "--add", "Microsoft.VisualStudio.Component.VC.CMake.Project",
    "--includeRecommended"
  ) -Wait -NoNewWindow
  Write-Host "OK  Visual Studio C++ Build Tools + CMake + Windows SDK ready." -ForegroundColor Green
} else {
  Write-Host "OK  Visual Studio C++ Build Tools + CMake + Windows SDK already installed." -ForegroundColor Green
}

Write-Host "== [3/4] Registering temporary GitHub runner ==" -ForegroundColor Cyan
$runnerDir = "C:\ari-temp-runner"
if (Test-Path $runnerDir) { Remove-Item -Recurse -Force $runnerDir -ErrorAction SilentlyContinue }
New-Item -ItemType Directory -Force -Path $runnerDir | Out-Null
Set-Location $runnerDir

$runnerZip = Join-Path $tmp "actions-runner-2.339.1.zip"
if (-not (Test-Path $runnerZip)) {
  Invoke-WebRequest -UseBasicParsing `
    -Uri "https://github.com/actions/runner/releases/download/v2.339.1/actions-runner-win-x64-2.339.1.zip" `
    -OutFile $runnerZip
}
if (Test-Path "C:\Program Files\7-Zip\7z.exe") {
  & "C:\Program Files\7-Zip\7z.exe" x $runnerZip "-o$runnerDir" -y | Out-Null
} else {
  Expand-Archive -Path $runnerZip -DestinationPath $runnerDir -Force
}

$runnerName = "vps-win-" + (Get-Random -Maximum 9999)
& ".\config.cmd" --unattended `
  --url "https://github.com/Ari586/AgenticAri" `
  --token $env:ARI_RUNNER_TOKEN `
  --name $runnerName `
  --labels "self-hosted,Windows,X64" `
  --work "_work" `
  --replace

Write-Host "== [4/4] Runner ONLINE ($runnerName)! Waiting for Mac build (Mac will auto-disconnect when done)... ==" -ForegroundColor Green
& ".\run.cmd"

Write-Host "== Temporary runner cleanup complete ==" -ForegroundColor Cyan
Set-Location C:\
Remove-Item -Recurse -Force $runnerDir -ErrorAction SilentlyContinue
