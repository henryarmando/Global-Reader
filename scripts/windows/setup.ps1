# One-time setup on Windows: installs and builds Global Reader, stores your
# passphrase (encrypted for your Windows account), and puts "Global Reader"
# and "Stop Global Reader" shortcuts on the desktop.
# Run it through setup.cmd. Run again with -ResetPassphrase to change the passphrase.
param([switch]$ResetPassphrase)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

function Step([string]$Text) { Write-Host ''; Write-Host "== $Text" -ForegroundColor Cyan }

# Files from a downloaded ZIP are marked as coming from the internet.
Get-ChildItem -Path $PSScriptRoot -File | Unblock-File

# 1. Node.js
Step 'Checking Node.js'
$version = Get-NodeVersion
if (-not $version -or $version -lt $MinimumNode) {
  if ($version) { Write-Host "Node.js $version is installed, but Global Reader needs $MinimumNode or newer." }
  else { Write-Host 'Node.js is not installed.' }
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    throw "Install Node.js LTS from https://nodejs.org, then run setup again."
  }
  $answer = Read-Host 'Install the current Node.js LTS with winget now? [Y/n]'
  if ($answer -and $answer -notmatch '^[Yy]') {
    throw "Install Node.js LTS from https://nodejs.org, then run setup again."
  }
  & winget install --id OpenJS.NodeJS.LTS --exact --accept-source-agreements --accept-package-agreements
  Update-PathFromRegistry
  $version = Get-NodeVersion
  if (-not $version -or $version -lt $MinimumNode) {
    throw "Node.js still isn't available. Close this window, open a new one and run setup again."
  }
}
Write-Host "Node.js $version"

# 2. Install and build
Push-Location $RepoRoot
try {
  Step 'Installing packages (a few minutes the first time)'
  & npm.cmd ci
  if ($LASTEXITCODE -ne 0) { throw 'npm ci failed; see the messages above.' }

  Step 'Building the app and server'
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw 'The build failed; see the messages above.' }
} finally {
  Pop-Location
}

# 3. Passphrase
New-Item -ItemType Directory -Force -Path $ConfigDir, $DataDir | Out-Null
if ($ResetPassphrase -or -not (Test-Path $PassphraseFile)) {
  Step 'Choosing a passphrase'
  Write-Host 'Each device asks for this once. It is stored encrypted for your Windows account.'
  while ($true) {
    $first = Read-Host 'Passphrase' -AsSecureString
    $second = Read-Host 'Type it again' -AsSecureString
    $a = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($first))
    $b = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($second))
    if (-not $a) { Write-Host 'The passphrase cannot be empty.' -ForegroundColor Yellow; continue }
    if ($a -ne $b) { Write-Host "Those don't match. Try again." -ForegroundColor Yellow; continue }
    break
  }
  ConvertFrom-SecureString $first | Set-Content -Path $PassphraseFile
} else {
  Write-Host ''
  Write-Host 'Keeping your existing passphrase (run setup with -ResetPassphrase to change it).'
}

# 4. Icon: an .ico file that wraps the app's PNG icon
$png = [IO.File]::ReadAllBytes((Join-Path $RepoRoot 'packages\app\public\icons\icon-192.png'))
$stream = [IO.File]::Create($IconFile)
$writer = New-Object IO.BinaryWriter $stream
try {
  $writer.Write([UInt16]0); $writer.Write([UInt16]1); $writer.Write([UInt16]1)  # header: icon, 1 image
  $writer.Write([Byte]192); $writer.Write([Byte]192)                            # width, height
  $writer.Write([Byte]0); $writer.Write([Byte]0)                                # palette, reserved
  $writer.Write([UInt16]1); $writer.Write([UInt16]32)                           # planes, bits per pixel
  $writer.Write([UInt32]$png.Length); $writer.Write([UInt32]22)                 # size, offset
  $writer.Write($png)
} finally {
  $writer.Close()
}

# 5. Desktop shortcuts
Step 'Adding desktop shortcuts'
$desktop = [Environment]::GetFolderPath('Desktop')
$powershell = (Get-Process -Id $PID).Path  # whichever PowerShell setup.cmd found
$shell = New-Object -ComObject WScript.Shell

function New-Shortcut([string]$Name, [string]$Script, [string]$Description, [string]$Icon) {
  $link = $shell.CreateShortcut((Join-Path $desktop "$Name.lnk"))
  $link.TargetPath = $powershell
  $link.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $PSScriptRoot $Script)`""
  $link.WorkingDirectory = $RepoRoot
  $link.IconLocation = $Icon
  $link.WindowStyle = 7  # start minimized, so no console window flashes up
  $link.Description = $Description
  $link.Save()
}

New-Shortcut 'Global Reader' 'start.ps1' 'Start Global Reader and open it' "$IconFile,0"
# Stop gets PowerShell's own icon, so it can't be mistaken for the book icon.
New-Shortcut 'Stop Global Reader' 'stop.ps1' 'Stop the Global Reader server' "$powershell,0"

Step 'Done'
Write-Host "Double-click 'Global Reader' on your desktop. Your data is in $ConfigDir"
Write-Host ''
if ((Test-Path (Join-Path $RepoRoot '.git')) -and (Get-GitPath)) {
  Write-Host 'Automatic updates are on: the Global Reader shortcut checks GitHub in the background after it opens the app, and installs a new version the next time it starts the server.'
} else {
  Write-Host 'Automatic updates are off, because this folder is not a git clone. See "Automatic updates" in README.md to turn them on.'
}
