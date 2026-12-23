param([string]$BasePython)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
if (-not $BasePython) {
    $BasePython = Join-Path $projectRoot 'artifacts\python312\tools\python.exe'
    if (-not (Test-Path -LiteralPath $BasePython)) { $BasePython = Join-Path $projectRoot '.venv\Scripts\python.exe' }
}
if (-not (Test-Path -LiteralPath $BasePython)) { throw 'Specify a Windows x64 Python 3.12 interpreter with -BasePython' }
& $BasePython -c "import sys,struct; assert sys.version_info[:2] == (3,12) and struct.calcsize('P') == 8, 'Windows x64 Python 3.12 is required'"
if ($LASTEXITCODE -ne 0) { throw 'Python base version mismatch' }
$requirements = Join-Path $projectRoot 'engine\requirements-base.txt'
. (Join-Path $PSScriptRoot 'sha256.ps1')
$revision = (Get-Sha256Hex $requirements).Substring(0, 12)
$buildEnvironment = Join-Path $projectRoot "artifacts\runtime-build\base312-$revision"
$buildPython = Join-Path $buildEnvironment 'Scripts\python.exe'
if (-not (Test-Path -LiteralPath $buildPython)) {
    & $BasePython -m venv $buildEnvironment
    if ($LASTEXITCODE -ne 0) { throw 'Could not create Python build environment' }
}
$previousPipConfig = $env:PIP_CONFIG_FILE
try {
    $env:PIP_CONFIG_FILE = 'nul'
    & $buildPython -m pip --isolated install --no-compile --index-url 'https://pypi.org/simple' -r $requirements
    if ($LASTEXITCODE -ne 0) { throw 'Could not install base dependencies' }
} finally { $env:PIP_CONFIG_FILE = $previousPipConfig }
& $buildPython (Join-Path $PSScriptRoot 'build-python-runtime.py')
if ($LASTEXITCODE -ne 0) { throw 'Python runtime build failed' }
$engineOutput = if ($env:NOLA_PACKAGE_ENGINE_OUTPUT) { $env:NOLA_PACKAGE_ENGINE_OUTPUT } else { 'artifacts\tauri-base\engine\dist' }
$privatePython = Join-Path (Join-Path $projectRoot $engineOutput) 'NolaPythonEngine\python.exe'
& $privatePython -I -B -c "import sys,pypdfium2; from importlib.util import find_spec; from sentence_stream import stream_to_sentences; assert sys.version_info[:2] == (3,12); assert all(find_spec(name) is None for name in ('torch', 'sympy', 'mpmath', 'cv2', 'piper', 'g2pw', 'pyopenjtalk', 'sudachipy', 'sudachidict_core'))"
if ($LASTEXITCODE -ne 0) { throw 'Base Python dependencies are incomplete' }
& $privatePython -I -B -c "from nola_translator_engine.backend.comics.layout import Fonts; fonts=Fonts(); family=fonts.automatic('Nola', 'en'); assert fonts.load(family,24).getlength('Nola') > 0"
if ($LASTEXITCODE -ne 0) { throw 'Comic runtime requires Pillow FreeType and system font access' }
