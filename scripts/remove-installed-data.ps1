param([Parameter(Mandatory)][string]$ProgramDirectory)

$ErrorActionPreference = 'Stop'
$program = [IO.Path]::GetFullPath($ProgramDirectory)
if ([IO.Path]::GetFileName($program) -ne 'App') { return }

$data = [IO.Path]::Combine([IO.Path]::GetDirectoryName($program), 'Data')
$parent = [IO.Path]::GetDirectoryName($data)
while ($parent) {
    if (([IO.File]::GetAttributes($parent)) -band [IO.FileAttributes]::ReparsePoint) { return }
    $parent = [IO.Path]::GetDirectoryName($parent)
}
$directory = Get-Item -LiteralPath $data -Force
if (!$directory.PSIsContainer -or ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return }

$marker = Get-Item -LiteralPath (Join-Path $data '.nola-translator-install-data') -Force
if ($marker.PSIsContainer -or ($marker.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    [IO.File]::ReadAllText($marker.FullName) -cne 'com.nola-translator.app') { return }

$pending = [Collections.Generic.Stack[string]]::new()
$pending.Push($data)
while ($pending.Count) {
    foreach ($entry in Get-ChildItem -LiteralPath $pending.Pop() -Force) {
        if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            Write-Output 'Keeping Data because it contains a filesystem link.'
            return
        }
        if ($entry.PSIsContainer) { $pending.Push($entry.FullName) }
    }
}
[IO.Directory]::Delete($data, $true)
