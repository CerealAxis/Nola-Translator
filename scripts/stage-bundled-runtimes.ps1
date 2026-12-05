param([Parameter(Mandatory = $true)][string]$InstallDirectory)
$ErrorActionPreference = 'Stop'

function Copy-RuntimeDirectory($Source, $Destination) {
    $entry = Get-Item -LiteralPath $Source
    if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Cannot copy a linked runtime directory: $Source"
    }
    & (Join-Path $env:SystemRoot 'System32\robocopy.exe') $Source $Destination /E /XJ /R:1 /W:1 /NFL /NDL /NJH /NJS /NP
    if ($LASTEXITCODE -ge 8) { throw "Could not preserve $Source (robocopy $LASTEXITCODE)" }
}

$root = [IO.Path]::GetFullPath($InstallDirectory).TrimEnd('\')
$snapshot = "$root.nola-runtime-migration"
$ready = Join-Path $snapshot 'ready'
$copy = "$snapshot-$([guid]::NewGuid().ToString('N'))"
try {
    if (Test-Path -LiteralPath $snapshot) {
        $existing = Get-Item -LiteralPath $snapshot
        if ($existing.Attributes -band [IO.FileAttributes]::ReparsePoint -or
            !(Test-Path -LiteralPath $ready -PathType Leaf)) {
            throw "Runtime migration destination is occupied: $snapshot"
        }
        exit 0
    }

    $llama = Join-Path $root 'resources\llama'
    $sitePackages = Join-Path $root 'resources\engine\Lib\site-packages'
    if (Test-Path -LiteralPath (Join-Path $llama 'llama-server.exe') -PathType Leaf) {
        Copy-RuntimeDirectory $llama (Join-Path $copy 'llama')
    }
    foreach ($component in @(
        @{ Kind = 'crisp'; Module = 'crispasr'; Metadata = 'crispasr-*.dist-info' },
        @{ Kind = 'onnx'; Module = 'onnxruntime'; Metadata = 'onnxruntime*.dist-info' }
    )) {
        $module = Join-Path $sitePackages $component.Module
        if (!(Test-Path -LiteralPath (Join-Path $module '__init__.py') -PathType Leaf)) { continue }
        $destination = Join-Path $copy $component.Kind
        Copy-RuntimeDirectory $module (Join-Path $destination $component.Module)
        Get-ChildItem -LiteralPath $sitePackages -Directory -Filter $component.Metadata | ForEach-Object {
            Copy-RuntimeDirectory $_.FullName (Join-Path $destination $_.Name)
        }
    }
    if (Test-Path -LiteralPath $copy -PathType Container) {
        [IO.File]::WriteAllText((Join-Path $copy 'ready'), '1')
        [IO.Directory]::Move($copy, $snapshot)
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    if (Test-Path -LiteralPath $copy -PathType Container) {
        Remove-Item -LiteralPath $copy -Recurse -Force -ErrorAction SilentlyContinue
    }
}
exit 0
