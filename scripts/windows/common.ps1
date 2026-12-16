# Shared settings for the Windows setup, start and stop scripts.
# Written for Windows PowerShell 5.1, which ships with Windows.

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path

# Some PCs have a PATH without the Windows system folders; programs started
# from these scripts (npm, the build, the server) need them.
function Add-SystemFoldersToPath {
  $folders = @(
    (Join-Path $env:SystemRoot 'System32'),
    $env:SystemRoot,
    (Join-Path $env:SystemRoot 'System32\Wbem'),
    (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0')
  )
  $current = $env:Path -split ';'
  foreach ($folder in $folders) {
    if ($current -notcontains $folder) { $env:Path = "$folder;$env:Path" }
  }
}
Add-SystemFoldersToPath

# Everything personal lives outside the repo, so a fresh download of the
# repo keeps your Library, Reading Positions and passphrase.
$ConfigDir = Join-Path $env:LOCALAPPDATA 'GlobalReader'
$PassphraseFile = Join-Path $ConfigDir 'passphrase.dat'
$DataDir = Join-Path $ConfigDir 'data'
$LogFile = Join-Path $ConfigDir 'server.log'
$IconFile = Join-Path $ConfigDir 'global-reader.ico'
$UpdateLog = Join-Path $ConfigDir 'update.log'
# Create this (empty) file to stop the start shortcut from updating.
$NoAutoUpdateFile = Join-Path $ConfigDir 'no-auto-update'
# Decides whether an update needs npm ci and npm run build (see the file).
$UpdateStepsScript = Join-Path $RepoRoot 'scripts\windows\update-steps.mjs'
# Trust this one folder even on drives where git can't check ownership (e.g. exFAT).
$SafeDirectory = "safe.directory=$($RepoRoot -replace '\\', '/')"

$Port = 8787
$AppUrl = "http://127.0.0.1:$Port"
$MinimumNode = [version]'22.13.0'

function Test-ServerUp {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $attempt = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
    if (-not $attempt.AsyncWaitHandle.WaitOne(300)) { return $false }
    $client.EndConnect($attempt)
    return $true
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}

function Get-NodeVersion {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { return $null }
  $text = & $node.Source --version
  if ($text -match '^v(\d+)\.(\d+)\.(\d+)') {
    return [version]"$($Matches[1]).$($Matches[2]).$($Matches[3])"
  }
  return $null
}

function Update-PathFromRegistry {
  $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $user = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = "$machine;$user"
  Add-SystemFoldersToPath
}

function Get-GitPath {
  $git = Get-Command git -ErrorAction SilentlyContinue
  if ($git) { return $git.Source }
  $candidates = @(
    (Join-Path $env:ProgramFiles 'Git\cmd\git.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Git\cmd\git.exe')
  )
  foreach ($candidate in $candidates) { if (Test-Path $candidate) { return $candidate } }
  return $null
}

function Write-UpdateLog([string]$Text) {
  Add-Content -Path $UpdateLog -Value "$(Get-Date -Format s) $Text"
}

# Starts a command line through cmd.exe in the repo, with no window, appending
# its output to the update log. Returns the process without waiting for it.
function Start-Logged([string]$CommandLine) {
  $info = New-Object System.Diagnostics.ProcessStartInfo
  $info.FileName = Join-Path $env:SystemRoot 'System32\cmd.exe'
  $info.Arguments = "/d /s /c `"$CommandLine 1>>`"$UpdateLog`" 2>&1`""
  $info.WorkingDirectory = $RepoRoot
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.EnvironmentVariables['GIT_TERMINAL_PROMPT'] = '0'  # never wait for a typed password
  return [System.Diagnostics.Process]::Start($info)
}

# Runs a command line as Start-Logged does and waits for it. Returns the exit
# code, or -1 on timeout.
function Invoke-Logged([string]$CommandLine, [int]$TimeoutSeconds) {
  $process = Start-Logged $CommandLine
  if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
    & (Join-Path $env:SystemRoot 'System32\taskkill.exe') /PID $process.Id /T /F | Out-Null
    Write-UpdateLog "Timed out after $TimeoutSeconds s: $CommandLine"
    return -1
  }
  return $process.ExitCode
}

# Automatic updates are on when the repo is a git clone, git is installed and
# there is no no-auto-update file. Returns git's path, or $null when they are off.
function Get-UpdateGit {
  if (-not (Test-Path (Join-Path $RepoRoot '.git'))) { return $null }
  if (Test-Path $NoAutoUpdateFile) { return $null }
  return Get-GitPath
}

# Runs only the steps an update needs: 'install' (npm ci) and 'build'
# (npm run build). Returns $true when they all worked.
function Install-AndBuild([string[]]$Steps) {
  if ($Steps -contains 'install') {
    if ((Invoke-Logged 'npm.cmd ci' 900) -ne 0) { return $false }
  }
  if ($Steps -contains 'build') {
    if ((Invoke-Logged 'npm.cmd run build' 600) -ne 0) { return $false }
  }
  return $true
}

# Asks update-steps.mjs which steps going from one version to another needs:
# npm ci only when the lockfile changed, a build only when sources changed.
# When it can't tell, does both.
function Get-UpdateSteps([string]$Git, [string]$Node, [string]$From, [string]$To) {
  $both = @('install', 'build')
  $changed = & $Git -c $SafeDirectory -C $RepoRoot diff --name-only $From $To
  if ($LASTEXITCODE -ne 0) { return $both }
  $steps = @($changed | & $Node $UpdateStepsScript)
  if ($LASTEXITCODE -ne 0) { return $both }
  if ($steps.Count -eq 0) { Write-UpdateLog 'Nothing to install or build.' }
  else { Write-UpdateLog "Steps: $($steps -join ', ')" }
  return $steps
}

# Fetches the latest commits from GitHub in the background and returns at
# once; the next start applies them (Install-FetchedUpdate). The shortcut calls
# this after the app is open, so checking for updates never delays a start.
function Start-UpdateFetch {
  $git = Get-UpdateGit
  if (-not $git) { return }
  New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null
  Write-UpdateLog '--- fetching updates from GitHub in the background'
  [void](Start-Logged "`"$git`" -c `"$SafeDirectory`" fetch --quiet")
}

# Moves to the newer version an earlier start fetched, if there is one, and
# runs only the steps it needs (Get-UpdateSteps). With nothing fetched this is
# two quick local git calls. Never stops Global Reader from starting: if
# anything fails, it goes back to the version that was there before. Returns
# $true when a new version was installed.
function Install-FetchedUpdate([string]$Node) {
  $git = Get-UpdateGit
  if (-not $git) { return $false }
  $before = (& $git -c $SafeDirectory -C $RepoRoot rev-parse HEAD)
  $after = (& $git -c $SafeDirectory -C $RepoRoot rev-parse --verify --quiet '@{upstream}')
  if (-not $after -or $before -eq $after) { return $false }
  # Only move forward: commits made here, or a diverged branch, are left alone.
  & $git -c $SafeDirectory -C $RepoRoot merge-base --is-ancestor $before $after
  if ($LASTEXITCODE -ne 0) { return $false }

  New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null
  Write-UpdateLog "--- updating $before -> $after"
  $steps = Get-UpdateSteps $git $Node $before $after
  if ((Invoke-Logged "`"$git`" -c `"$SafeDirectory`" merge --ff-only $after" 120) -ne 0) {
    Write-UpdateLog 'Could not move to the new version; starting the version already here.'
    return $false
  }
  if (Install-AndBuild $steps) {
    Write-UpdateLog 'Updated.'
    return $true
  }
  Write-UpdateLog "Install or build failed; going back to $before."
  [void](Invoke-Logged "`"$git`" -c `"$SafeDirectory`" reset --hard $before" 60)
  if (-not (Install-AndBuild $steps)) { Write-UpdateLog 'Going back also failed; run setup.cmd.' }
  return $false
}

function Show-Message([string]$Text, [string]$Title = 'Global Reader') {
  Add-Type -AssemblyName PresentationFramework
  [void][System.Windows.MessageBox]::Show($Text, $Title)
}
