# Saina Windows VPS Temporary One-Shot Builder (Windows Server 2019/2022 & Windows 10/11)
# Usage (PowerShell Administrateur sur le VPS Windows) :
#   $env:ARI_RUNNER_TOKEN="<TOKEN>"; irm https://ari586.github.io/ari-pro-releases/dl/vps_windows_oneshot.ps1 | iex

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

if (-not $env:ARI_RUNNER_TOKEN) {
  Write-Error "ARI_RUNNER_TOKEN manquant. Lancez d'abord scripts/launch_vps_windows_build.sh sur votre Mac pour obtenir la commande complète."
  exit 1
}

Write-Host "== [1/4] Vérification disque & mémoire du VPS Windows ==" -ForegroundColor Cyan
$drive = Get-PSDrive C
$freeGb = [math]::Round($drive.Free / 1GB, 1)
Write-Host "Espace libre sur C: $freeGb Go"
if ($freeGb -lt 11) {
  Write-Warning "Attention: moins de 11 Go libres ($freeGb Go). Visual Studio C++ + Flutter demandent ~12 Go."
}

$tmp = "C:\ari-vps-setup"
New-Item -ItemType Directory -Force -Path $tmp | Out-Null

function Install-IfMissing($CheckPath, $Name, $Url, $FileName, $ArgsList) {
  if (Test-Path $CheckPath) {
    Write-Host "OK  $Name déjà installé." -ForegroundColor Green
    return
  }
  Write-Host "Installation de $Name..." -ForegroundColor Yellow
  $out = Join-Path $tmp $FileName
  Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $out
  if ($FileName.EndsWith(".msi")) {
    Start-Process "msiexec.exe" -ArgumentList (@("/i", "`"$out`"", "/qn", "/norestart") + $ArgsList) -Wait -NoNewWindow
  } else {
    Start-Process $out -ArgumentList $ArgsList -Wait -NoNewWindow
  }
  Write-Host "OK  $Name installé." -ForegroundColor Green
}

Write-Host "== [2/4] Installation silencieuse des outils de compilation (si absents) ==" -ForegroundColor Cyan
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
  $vcPath = & $vsWhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
  if ($vcPath) { $hasVc = $true }
}
if (-not $hasVc) {
  Write-Host "Installation de Visual Studio 2022 C++ Build Tools + CMake + Windows SDK (5-8 min)..." -ForegroundColor Yellow
  $vsExe = Join-Path $tmp "vs_buildtools.exe"
  Invoke-WebRequest -UseBasicParsing -Uri "https://aka.ms/vs/17/release/vs_buildtools.exe" -OutFile $vsExe
  Start-Process $vsExe -ArgumentList @(
    "--quiet", "--wait", "--norestart", "--nocache",
    "--add", "Microsoft.VisualStudio.Workload.VCTools",
    "--includeRecommended"
  ) -Wait -NoNewWindow
  Write-Host "OK  Visual Studio C++ Build Tools installé." -ForegroundColor Green
} else {
  Write-Host "OK  Visual Studio C++ Build Tools déjà présent." -ForegroundColor Green
}

Write-Host "== [3/4] Enregistrement du runner éphémère (1 seul build aujourd'hui) ==" -ForegroundColor Cyan
$runnerDir = "C:\ari-temp-runner"
if (Test-Path $runnerDir) { Remove-Item -Recurse -Force $runnerDir }
New-Item -ItemType Directory -Force -Path $runnerDir | Out-Null
Set-Location $runnerDir

$runnerZip = Join-Path $tmp "actions-runner.zip"
if (-not (Test-Path $runnerZip)) {
  Invoke-WebRequest -UseBasicParsing `
    -Uri "https://github.com/actions/runner/releases/download/v2.321.0/actions-runner-win-x64-2.321.0.zip" `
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
  --ephemeral `
  --replace

Write-Host "== [4/4] Runner prêt ! En attente du job Windows depuis votre Mac (auto-suppression après le build)... ==" -ForegroundColor Green
& ".\run.cmd"

Write-Host "== Nettoyage du runner temporaire terminé ==" -ForegroundColor Cyan
Set-Location C:\
Remove-Item -Recurse -Force $runnerDir -ErrorAction SilentlyContinue
