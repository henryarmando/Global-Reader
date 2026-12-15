# Starts the Global Reader server if it isn't running, then opens the app in
# its own window. The "Global Reader" desktop shortcut runs this.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

try {
  if (-not (Test-ServerUp)) {
    if (-not (Test-Path $PassphraseFile) -or -not (Test-Path (Join-Path $RepoRoot 'packages\app\dist\index.html'))) {
      Show-Message "Global Reader isn't set up yet. Run setup.cmd in $PSScriptRoot first."
      exit 1
    }
    # Only while the server is stopped, so a running server is never swapped out underneath you.
    [void](Update-FromGitHub)
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) {
      Update-PathFromRegistry
      $node = Get-Command node -ErrorAction SilentlyContinue
    }
    if (-not $node) {
      Show-Message 'Node.js was not found. Run setup.cmd again.'
      exit 1
    }

    $secure = Get-Content -Path $PassphraseFile | ConvertTo-SecureString
    $passphrase = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))

    $tsx = Join-Path $RepoRoot 'node_modules\tsx\dist\cli.mjs'
    $main = Join-Path $RepoRoot 'packages\server\src\main.ts'

    # cmd.exe runs node with its output appended to the log; /s keeps the quoting intact.
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = Join-Path $env:SystemRoot 'System32\cmd.exe'
    $info.Arguments = "/d /s /c `"`"$($node.Source)`" `"$tsx`" `"$main`" 1>>`"$LogFile`" 2>&1`""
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
