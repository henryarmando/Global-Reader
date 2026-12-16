# Starts the Global Reader server if it isn't running, then opens the app in
# its own window. The "Global Reader" desktop shortcut runs this.
# The server is the prebuilt bundle (packages\server\dist\main.mjs), so
# nothing is compiled at start. Updates are fetched in the background after
# the app is open and applied at the next start (see common.ps1).
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

try {
  if (-not (Test-ServerUp)) {
    $bundle = Join-Path $RepoRoot 'packages\server\dist\main.mjs'
    $built = (Test-Path (Join-Path $RepoRoot 'packages\app\dist\index.html')) -and (Test-Path $bundle)
    if (-not (Test-Path $PassphraseFile) -or -not $built) {
      Show-Message "Global Reader isn't set up (or built) yet. Run setup.cmd in $PSScriptRoot first."
      exit 1
    }
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) {
      Update-PathFromRegistry
      $node = Get-Command node -ErrorAction SilentlyContinue
    }
    if (-not $node) {
      Show-Message 'Node.js was not found. Run setup.cmd again.'
      exit 1
    }

    # Only while the server is stopped, so a running server is never swapped out underneath you.
    [void](Install-FetchedUpdate $node.Source)

    $secure = Get-Content -Path $PassphraseFile | ConvertTo-SecureString
    $passphrase = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))

    # cmd.exe runs node with its output appended to the log; /s keeps the quoting intact.
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = Join-Path $env:SystemRoot 'System32\cmd.exe'
    $info.Arguments = "/d /s /c `"`"$($node.Source)`" --enable-source-maps `"$bundle`" 1>>`"$LogFile`" 2>&1`""
    $info.WorkingDirectory = Join-Path $RepoRoot 'packages\server'  # as `npm start` does
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.EnvironmentVariables['GLOBAL_READER_PASSPHRASE'] = $passphrase
    $info.EnvironmentVariables['GLOBAL_READER_DATA_DIR'] = $DataDir
    $info.EnvironmentVariables['GLOBAL_READER_STAND_IN'] = '0'  # no made-up test Source
    $info.EnvironmentVariables['PORT'] = "$Port"
    Add-Content -Path $LogFile -Value "--- started $(Get-Date -Format s) ---"
    [void][System.Diagnostics.Process]::Start($info)

    $deadline = (Get-Date).AddSeconds(60)
    while (-not (Test-ServerUp)) {
      if ((Get-Date) -gt $deadline) {
        Show-Message "The server didn't start within a minute. Details are in $LogFile"
        exit 1
      }
      Start-Sleep -Milliseconds 500
    }
  }

  # Open as an app window in Edge or Chrome, otherwise in the default browser.
  $browsers = @(
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
  )
  $browser = $browsers | Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($browser) { Start-Process -FilePath $browser -ArgumentList "--app=$AppUrl" }
  else { Start-Process $AppUrl }
} catch {
  Show-Message "Global Reader couldn't start: $($_.Exception.Message)"
  exit 1
}

# Only now, with the app open: fetch updates in the background for the next
# start. A failed check never spoils a start; it is only logged.
try {
  Start-UpdateFetch
} catch {
  try { Write-UpdateLog "Could not check for updates: $($_.Exception.Message)" } catch { }
}
