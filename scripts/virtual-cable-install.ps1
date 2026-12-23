param([string]$Archive, [switch]$Unattended)
$ErrorActionPreference = 'Stop'
function Find-CableDevice {
  Get-PnpDevice -PresentOnly -Class MEDIA -ErrorAction SilentlyContinue |
    Where-Object { $_.FriendlyName -eq 'VB-Audio Virtual Cable' } |
    Select-Object -First 1
}
if ($Unattended) {
  if (Find-CableDevice) { exit 0 }
  $env:NOLA_CABLE_SETUP_DIR = (New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) "NolaVBCable-$([guid]::NewGuid())")).FullName
}
try {
$zip = if ($Archive) { $Archive } else { Join-Path $env:NOLA_CABLE_SETUP_DIR 'VBCABLE.zip' }
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne 'BC44E8974191A5A2427D6C979E2DAB08DBB09925F3F435DFA2F0BA3E45B6EB90') {
  throw 'The VB-CABLE package checksum changed.'
}
$files = Join-Path $env:NOLA_CABLE_SETUP_DIR 'files'
Expand-Archive -LiteralPath $zip -DestinationPath $files
$setup = Join-Path $files 'VBCABLE_Setup_x64.exe'
$signature = Get-AuthenticodeSignature -LiteralPath $setup
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '^CN=BUREL VINCENT Entrepreneur individuel,') {
  throw 'The VB-CABLE installer signature is invalid.'
}
$start = New-Object System.Diagnostics.ProcessStartInfo
$start.FileName = $setup
$start.WorkingDirectory = $files
$start.Verb = 'runas'
$start.UseShellExecute = $true
if ($Unattended) { $start.Arguments = '-i -h' }
try {
  $process = [System.Diagnostics.Process]::Start($start)
} catch {
  for ($cause = $_.Exception; $cause; $cause = $cause.InnerException) {
    if ($cause -is [System.ComponentModel.Win32Exception] -and $cause.NativeErrorCode -eq 1223) {
      'cancelled'
      if ($Unattended) { exit 1223 } else { exit 0 }
    }
  }
  throw
}
$process.WaitForExit()
if ($process.ExitCode -notin 0, 3010) { exit $process.ExitCode }
if ($process.ExitCode -eq 3010 -and $Unattended) { exit 3010 }
if ($Unattended -and !(Find-CableDevice)) { exit 1 }
'closed'
} finally {
  if ($Unattended -and $env:NOLA_CABLE_SETUP_DIR) {
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
    $work = [IO.Path]::GetFullPath($env:NOLA_CABLE_SETUP_DIR)
    if ([IO.Path]::GetDirectoryName($work) -eq $tempRoot -and [IO.Path]::GetFileName($work) -like 'NolaVBCable-*') {
      Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}
