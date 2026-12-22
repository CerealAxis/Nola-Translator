param(
  [string]$MonoManaged,
  [string]$Il2CppInterop
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
. (Join-Path $PSScriptRoot 'sha256.ps1')
Add-Type -AssemblyName System.IO.Compression.FileSystem
$repo = Split-Path $PSScriptRoot -Parent
$cache = Join-Path $repo '.cache/game-unity-dependencies'
$build = Join-Path $repo 'build'
$output = Join-Path $build 'game-unity'
$stage = Join-Path $build "game-unity-stage-$([guid]::NewGuid().ToString('N'))"
$source = Join-Path $repo 'native/game-unity/NolaUnityTranslation.cs'
$compile = $MonoManaged -or $Il2CppInterop
if ($compile) {
  if (-not ($MonoManaged -and $Il2CppInterop)) { throw 'Pass both -MonoManaged and -Il2CppInterop to compile the Unity plugin' }
  $MonoManaged = (Resolve-Path -LiteralPath $MonoManaged).Path
  $Il2CppInterop = (Resolve-Path -LiteralPath $Il2CppInterop).Path
} else {
  # CI can redistribute the compiled Nola plugin without the game assemblies used to compile it.
  $prebuiltSource = Get-Content -LiteralPath (Join-Path $repo 'native/game-unity/prebuilt/source.git-blob') -Raw
  $sourceHash = & git -C $repo hash-object --path=native/game-unity/NolaUnityTranslation.cs $source
  if ($LASTEXITCODE -ne 0 -or $sourceHash -ne $prebuiltSource.Trim()) {
    throw 'Recompile the Unity plugin and refresh native/game-unity/prebuilt for the updated source'
  }
}
New-Item -ItemType Directory -Path $cache, $stage -Force | Out-Null

function Get-ReleaseFile([string]$Name, [string]$Url, [string]$Digest) {
  $file = Join-Path $cache $Name
  if (-not (Test-Path -LiteralPath $file)) {
    $download = "$file.download-$([guid]::NewGuid().ToString('N'))"
    try {
      & curl.exe --fail --location --silent --show-error --retry 2 --connect-timeout 20 --max-time 300 --output $download $Url
      if ($LASTEXITCODE -ne 0) { throw "Download failed for $Name (exit $LASTEXITCODE)" }
      if ((Get-Sha256Hex $download) -ne $Digest) { throw "Unexpected checksum for $Name" }
      Move-Item -LiteralPath $download -Destination $file
    } finally {
      if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download }
    }
  }
  if ((Get-Sha256Hex $file) -ne $Digest) { throw "Unexpected checksum for $Name" }
  return $file
}

function Get-References([string]$Directory, [string[]]$Names) {
  foreach ($name in $Names) {
    $file = (Resolve-Path -LiteralPath (Join-Path $Directory $name)).Path
    "/reference:$file"
  }
}

$upstream = 'https://github.com/BepInEx/BepInEx/releases/download'
$variants = [ordered]@{
  'mono-x64' = @('mono-x64.zip', "$upstream/v5.4.23.3/BepInEx_win_x64_5.4.23.3.zip", '41A089E5B1B1F0713B331346BAF6677B1184C69EABEBF51101097954E854C749')
  'mono-x86' = @('mono-x86.zip', "$upstream/v5.4.23.3/BepInEx_win_x86_5.4.23.3.zip", '275BC94FA582BA0DDEB5DCA1241FD657D5F101563C3A8DD3A4A6C27CA28E2376')
  'il2cpp-x64' = @('il2cpp-be793.zip', 'https://builds.bepinex.dev/projects/bepinex_be/793/BepInEx-Unity.IL2CPP-win-x64-6.0.0-be.793%2Bdbc82f0.zip', '5B63D7D0E92A2448CCD13B738FF95FF1CC1026C6D718555D4DF8E6C824953AC4')
}
$licenseRoot = 'https://raw.githubusercontent.com/BepInEx/BepInEx'
$monoLicense = Get-ReleaseFile 'bepinex-v5.4.23.3-license.txt' "$licenseRoot/v5.4.23.3/LICENSE" 'E6E534EF6F4347B6449407EE046A3D09CB0174C6F688C996AD0BED94B74B3933'
$il2cppLicense = Get-ReleaseFile 'bepinex-dbc82f0-license.txt' "$licenseRoot/dbc82f0/LICENSE" 'F2CECA48AF033D8ADF337A8F9453E633CFAD10A1F8C9FEC2E5AE55A2D8FFE952'
$compiler = Join-Path $cache 'roslyn-4.8.0/tasks/net472/csc.exe'
if ($compile) {
  $roslyn = Get-ReleaseFile 'roslyn-4.8.0.zip' 'https://api.nuget.org/v3-flatcontainer/microsoft.net.compilers.toolset/4.8.0/microsoft.net.compilers.toolset.4.8.0.nupkg' '37333F4F1E2CE55E621355D6DA651DC23D4CB5F94A8F76B9478816E87F110AD9'
  if (-not (Test-Path -LiteralPath $compiler)) {
    [IO.Compression.ZipFile]::ExtractToDirectory($roslyn, (Join-Path $cache 'roslyn-4.8.0'))
  }
}

try {
  $downloads = [ordered]@{}
  $libraries = Get-Content -LiteralPath (Join-Path $repo 'native/game-unity/libraries.json') -Raw | ConvertFrom-Json
  $libraryDir = New-Item -ItemType Directory -Path (Join-Path $stage 'unity-libs')
  foreach ($library in $libraries.PSObject.Properties) {
    $name = "$($library.Name).zip"
    $url = "https://unity.bepinex.dev/libraries/$name"
    $zip = Get-ReleaseFile "unity-$name" $url $library.Value
    Copy-Item -LiteralPath $zip -Destination (Join-Path $libraryDir.FullName $name)
    $downloads["unity-libs/$name"] = @{
      url = $url; sha256 = $library.Value.ToLowerInvariant(); bytes = (Get-Item -LiteralPath $zip).Length
    }
  }
  foreach ($variant in $variants.Keys) {
    $release = $variants[$variant]
    $zip = Get-ReleaseFile $release[0] $release[1] $release[2]
    $downloads[$variant] = @{
      url = $release[1]; sha256 = $release[2].ToLowerInvariant(); bytes = (Get-Item -LiteralPath $zip).Length
    }
    $target = Join-Path $stage $variant
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $target)
    $releaseNotes = Join-Path $target 'changelog.txt'
    if (Test-Path -LiteralPath $releaseNotes) { Remove-Item -LiteralPath $releaseNotes }
    $plugins = Join-Path $target 'BepInEx/plugins'
    New-Item -ItemType Directory -Path $plugins -Force | Out-Null
    $common = @('/noconfig', '/nologo', '/target:library', '/langversion:5', '/nostdlib', '/optimize+', '/nowarn:0649,SYSLIB0014', "/out:$plugins/Nola.GameUnity.dll")
    $core = Join-Path $target 'BepInEx/core'
    $license = if ($variant -eq 'il2cpp-x64') { $il2cppLicense } else { $monoLicense }
    if (-not $compile) {
      Copy-Item -LiteralPath (Join-Path $repo "native/game-unity/prebuilt/$variant/Nola.GameUnity.dll") -Destination $plugins
    } elseif ($variant -eq 'il2cpp-x64') {
      $references = Get-References (Join-Path $target 'dotnet') @(
        'netstandard.dll', 'System.Private.CoreLib.dll', 'System.Runtime.dll', 'System.Collections.dll',
        'System.Collections.Specialized.dll', 'System.Private.Uri.dll', 'System.Net.Primitives.dll',
        'System.Net.Requests.dll', 'System.Net.WebHeaderCollection.dll', 'System.Runtime.Serialization.Json.dll',
        'System.Runtime.Serialization.Primitives.dll', 'System.Private.DataContractSerialization.dll',
        'System.Threading.dll', 'System.IO.FileSystem.dll', 'System.Linq.dll', 'System.Xml.ReaderWriter.dll',
        'System.Private.Xml.dll', 'System.Net.WebClient.dll'
      )
      $references += Get-References $core @('BepInEx.Core.dll', 'BepInEx.Unity.IL2CPP.dll', 'Il2CppInterop.Runtime.dll')
      $references += Get-References $Il2CppInterop @('UnityEngine.CoreModule.dll', 'Il2Cppmscorlib.dll')
      $common += '/define:IL2CPP'
    } else {
      $references = Get-References $MonoManaged @(
        'mscorlib.dll', 'System.dll', 'System.Core.dll', 'System.Xml.dll', 'System.Runtime.Serialization.dll',
        'netstandard.dll', 'UnityEngine.dll', 'UnityEngine.CoreModule.dll'
      )
      $references += Get-References $core @('BepInEx.dll')
    }
    if ($compile) {
      & $compiler @common @references $source
      if ($LASTEXITCODE -ne 0) { throw "Unity component compilation failed for $variant" }
    }
    Copy-Item -LiteralPath $license -Destination (Join-Path $target 'BepInEx/Nola-BepInEx-LICENSE.txt')
    $files = @(Get-ChildItem -LiteralPath $target -File -Recurse -Force | Sort-Object FullName | ForEach-Object {
      @{
        path = $_.FullName.Substring($target.Length + 1).Replace('\', '/')
        sha256 = Get-Sha256Hex $_.FullName
      }
    })
    $manifest = @{ version = 1; variant = $variant; files = $files } | ConvertTo-Json -Depth 4
    [IO.File]::WriteAllText((Join-Path $target 'manifest.json'), $manifest)
  }
  [IO.File]::WriteAllText((Join-Path $stage 'downloads.json'), ($downloads | ConvertTo-Json -Depth 3))
  if (Test-Path -LiteralPath $output) {
    if ((Resolve-Path -LiteralPath $output).Path -ne $output -or (Get-Item -LiteralPath $output).Attributes -band [IO.FileAttributes]::ReparsePoint) {
      throw 'Unexpected Unity bundle output path'
    }
    Remove-Item -LiteralPath $output -Recurse
  }
  Move-Item -LiteralPath $stage -Destination $output
  Write-Output $output
} finally {
  if (Test-Path -LiteralPath $stage) {
    if ((Resolve-Path -LiteralPath $stage).Path -eq $stage -and -not ((Get-Item -LiteralPath $stage).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      Remove-Item -LiteralPath $stage -Recurse
    }
  }
}
