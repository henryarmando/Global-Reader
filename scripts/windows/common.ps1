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

# Runs a command line through cmd.exe in the repo, with no window, appending
# its output to the update log. Returns the exit code, or -1 on timeout.
function Invoke-Logged([string]$CommandLine, [int]$TimeoutSeconds) {
  $info = New-Object System.Diagnostics.ProcessStartInfo
  $info.FileName = Join-Path $env:SystemRoot 'System32\cmd.exe'
  $info.Arguments = "/d /s /c `"$CommandLine 1>>`"$UpdateLog`" 2>&1`""
  $info.WorkingDirectory = $RepoRoot
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.EnvironmentVariables['GIT_TERMINAL_PROMPT'] = '0'  # never wait for a typed password
  $process = [System.Diagnostics.Process]::Start($info)
  if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
    & (Join-Path $env:SystemRoot 'System32\taskkill.exe') /PID $process.Id /T /F | Out-Null
    Write-UpdateLog "Timed out after $TimeoutSeconds s: $CommandLine"
    return -1
  }
  return $process.ExitCode
}

function Install-AndBuild {
  if ((Invoke-Logged 'npm.cmd ci' 900) -ne 0) { return $false }
  return ((Invoke-Logged 'npm.cmd run build' 600) -eq 0)
}

# When the repo is a git clone, pulls the latest commits from GitHub and, if
# anything changed, reinstalls and rebuilds. Never stops Global Reader from
# starting: if the pull or the build fails, it goes back to the version that
# was there before. Returns $true when a new version was installed.
function Update-FromGitHub {
  if (-not (Test-Path (Join-Path $RepoRoot '.git'))) { return $false }
  if (Test-Path $NoAutoUpdateFile) { return $false }
  $git = Get-GitPath
  if (-not $git) { return $false }

  New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null
  Write-UpdateLog '--- checking GitHub for updates'
  # Trust this one folder even on drives where git can't check ownership (e.g. exFAT).
  $safe = "safe.directory=$($RepoRoot -replace '\\', '/')"
  $before = (& $git -c $safe -C $RepoRoot rev-parse HEAD)
  if ((Invoke-Logged "`"$git`" -c `"$safe`" pull --ff-only" 120) -ne 0) {
    Write-UpdateLog 'Could not pull; starting the version already here.'
    return $false
  }
  $after = (& $git -c $safe -C $RepoRoot rev-parse HEAD)
  if ($before -eq $after) {
    Write-UpdateLog 'Already up to date.'
    return $false
  }

  Write-UpdateLog "Updating $before -> $after"
  if (Install-AndBuild) {
    Write-UpdateLog 'Updated.'
    return $true
  }
  Write-UpdateLog "Install or build failed; going back to $before."
  [void](Invoke-Logged "`"$git`" -c `"$safe`" reset --hard $before" 60)
  if (-not (Install-AndBuild)) { Write-UpdateLog 'Going back also failed; run setup.cmd.' }
  return $false
}

function Show-Message([string]$Text, [string]$Title = 'Global Reader') {
  Add-Type -AssemblyName PresentationFramework
  [void][System.Windows.MessageBox]::Show($Text, $Title)
}
