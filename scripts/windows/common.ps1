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

function Show-Message([string]$Text, [string]$Title = 'Global Reader') {
  Add-Type -AssemblyName PresentationFramework
  [void][System.Windows.MessageBox]::Show($Text, $Title)
}
