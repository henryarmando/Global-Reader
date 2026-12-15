# Stops the Global Reader server. The "Stop Global Reader" desktop shortcut runs this.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

try {
  $owners = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique
  if (-not $owners) {
    Show-Message "Global Reader isn't running."
    exit 0
  }
  foreach ($id in $owners) {
    $process = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($process -and $process.ProcessName -eq 'node') { Stop-Process -Id $id -Force }
    else { Show-Message "Port $Port is used by another program ($($process.ProcessName)), so it was left running." }
  }
} catch {
  Show-Message "Couldn't stop Global Reader: $($_.Exception.Message)"
  exit 1
}
