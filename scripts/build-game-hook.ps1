param([string]$CMake = '')
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
$buildRoot = Join-Path $repoRoot 'build/game-hook-build'
$outputRoot = Join-Path $repoRoot 'build/game-hook'
$prebuilt = Join-Path $repoRoot 'native/game-hook/prebuilt'
. (Join-Path $PSScriptRoot 'sha256.ps1')
$pinned = Get-Content -LiteralPath (Join-Path $prebuilt 'manifest.json') -Raw | ConvertFrom-Json
$libraries = @('LunaHost32.dll', 'LunaHook32.dll', 'LunaHost64.dll', 'LunaHook64.dll')
$assets = @($pinned.files.PSObject.Properties)
foreach ($library in $libraries) {
  if ($library -notin $assets.Name) { throw "Missing prebuilt Hook library: $library" }
}
foreach ($asset in $assets) {
  $hash = Get-Sha256Hex (Join-Path $prebuilt $asset.Name)
  if ($hash -ne $asset.Value) { throw "Prebuilt Hook file checksum mismatch: $($asset.Name)" }
}
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$visualStudio = (& $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -format json | ConvertFrom-Json)[0]
if (-not $visualStudio) { throw 'Visual Studio C++ build tools are required' }
$major = ([version]$visualStudio.installationVersion).Major
$generator = switch ($major) { 17 { 'Visual Studio 17 2022' } 18 { 'Visual Studio 18 2026' } default { throw "Unsupported Visual Studio generator version $major" } }
if (-not $CMake) {
  $command = Get-Command cmake -ErrorAction SilentlyContinue
  if ($command) { $CMake = $command.Source }
  else {
    $CMake = Join-Path $visualStudio.installationPath 'Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe'
  }
}
function Invoke-Checked([string]$Program, [string[]]$Arguments) {
  & $Program @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Program failed with exit code $LASTEXITCODE" }
}
foreach ($asset in $assets) {
  $destination = Join-Path $outputRoot $asset.Name
  New-Item -ItemType Directory -Path (Split-Path $destination -Parent) -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $prebuilt $asset.Name) -Destination $destination -Force
}
$executables = @()
foreach ($arch in @('x64', 'Win32')) {
  $bits = if ($arch -eq 'x64') { '64' } else { '32' }
  $helperBuild = Join-Path $buildRoot "helper-$bits"
  Invoke-Checked $CMake @('-S', (Join-Path $repoRoot 'native/game-hook'), '-B', $helperBuild, '-G', $generator, '-A', $arch)
  Invoke-Checked $CMake @('--build', $helperBuild, '--config', 'Release', '-j', '4')
  $name = "nola-game-hook$bits.exe"
  $exe = Join-Path $outputRoot $name
  Copy-Item -LiteralPath (Join-Path $helperBuild 'Release/nola-game-hook.exe') -Destination $exe -Force
  Invoke-Checked $exe @('--self-test')
  $executables += $name
}
$helperSources = Join-Path $outputRoot 'sources/nola-game-hook'
New-Item -ItemType Directory -Path $helperSources -Force | Out-Null
Get-ChildItem -LiteralPath (Join-Path $repoRoot 'native/game-hook') -File | Copy-Item -Destination $helperSources -Force
@"
LunaTranslator/LunaHook by HIllya51: GPL-3.0, revision $($pinned.revision)
$($pinned.source)/tree/$($pinned.revision)
Nola's Windows Hook mode ships LunaHost and LunaHook DLLs for x86 and x64.
MinHook: BSD-2-Clause, revision $($pinned.minhookRevision)
uchardet: source retains MPL-1.1/GPL-2.0-or-later/LGPL-2.1-or-later notices.
uchardet revision: $($pinned.uchardetRevision)
The included uchardet source contains LunaHook's libuchardet.cmake build-time patches.
The corresponding source archives and the original DLL build recipe are in sources/.
The license texts are in licenses/. The Nola helper source is in sources/nola-game-hook/.
Build LunaHook with CMake, BUILD_GUI=OFF, WIN10ABOVE=ON, and architectures x64/Win32.
To build offline, extract the archives and pass FETCHCONTENT_SOURCE_DIR_MINHOOK and
FETCHCONTENT_SOURCE_DIR_UCHARDET to those extracted dependency directories.
Build the helper with CMake from sources/nola-game-hook for each matching architecture.
No model weights or fonts are distributed by this Hook package.
"@ | Set-Content -LiteralPath (Join-Path $outputRoot 'SOURCE.txt') -Encoding utf8
$manifest = @{
  protocolVersion = 4
  source = $pinned.source; revision = $pinned.revision
  uchardetRevision = $pinned.uchardetRevision; minhookRevision = $pinned.minhookRevision
  files = @(($libraries + $executables) | ForEach-Object {
    @{ name = $_; sha256 = Get-Sha256Hex (Join-Path $outputRoot $_) }
  })
}
$manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $outputRoot 'manifest.json') -Encoding utf8
