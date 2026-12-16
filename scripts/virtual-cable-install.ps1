$ErrorActionPreference = 'Stop'
$zip = Join-Path $env:NOLA_CABLE_SETUP_DIR 'VBCABLE.zip'
$files = Join-Path $env:NOLA_CABLE_SETUP_DIR 'files'
Invoke-WebRequest -UseBasicParsing -TimeoutSec 90 -Uri 'https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack46.zip' -OutFile $zip
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne 'BC44E8974191A5A2427D6C979E2DAB08DBB09925F3F435DFA2F0BA3E45B6EB90') {
  throw 'The VB-CABLE package checksum changed.'
}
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
try {
  $process = [System.Diagnostics.Process]::Start($start)
} catch {
  for ($cause = $_.Exception; $cause; $cause = $cause.InnerException) {
    if ($cause -is [System.ComponentModel.Win32Exception] -and $cause.NativeErrorCode -eq 1223) {
      'cancelled'
      exit 0
    }
  }
  throw
}
$process.WaitForExit()
if ($process.ExitCode -notin 0, 3010) { exit $process.ExitCode }
'closed'
