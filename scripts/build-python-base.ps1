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
$buildEnvironment = Join-Path $projectRoot 'artifacts\runtime-build\base312'
$buildPython = Join-Path $buildEnvironment 'Scripts\python.exe'
if (-not (Test-Path -LiteralPath $buildPython)) {
    & $BasePython -m venv $buildEnvironment
    if ($LASTEXITCODE -ne 0) { throw 'Could not create Python build environment' }
}
$previousPipConfig = $env:PIP_CONFIG_FILE
try {
    $env:PIP_CONFIG_FILE = 'nul'
    & $buildPython -m pip --isolated uninstall -y onnxruntime onnxruntime-directml
    if ($LASTEXITCODE -ne 0) { throw 'Could not clear previous ONNX Runtime installations' }
    & $buildPython -m pip --isolated install --index-url 'https://pypi.org/simple' -r (Join-Path $projectRoot 'engine\requirements-base.txt')
    if ($LASTEXITCODE -ne 0) { throw 'Could not install base dependencies' }
    # GenAI depends on the CPU distribution name, but uses the DirectML runtime installed above.
    & $buildPython -m pip --isolated install --index-url 'https://pypi.org/simple' --no-deps onnxruntime-genai==0.17.1
    if ($LASTEXITCODE -ne 0) { throw 'Could not install ONNX Runtime GenAI' }
    & $buildPython -m pip --isolated install --no-deps 'https://files.pythonhosted.org/packages/12/9c/c736d1961cf9ce0655278731b9430df41892ca2ded7b09dabcb340612158/piper_tts-1.8.0-cp39-abi3-win_amd64.whl#sha256=5da9bfdb05dfe15da3536859d422e605483ffa6d2b3ec2c5b9593bae6b5aa6a4'
    if ($LASTEXITCODE -ne 0) { throw 'Could not install Piper ONNX runtime' }
    & $buildPython -m pip --isolated install --no-deps 'https://files.pythonhosted.org/packages/ea/cc/75f41633c75224ba820a4533163bc8b070b6bf25416014074c63284c2d4e/kokoro-0.9.4-py3-none-any.whl#sha256=a129dc6364a286bd6a92c396e9862459d3d3e45f2c15596ed5a94dcee5789efd'
    if ($LASTEXITCODE -ne 0) { throw 'Could not install Kokoro runtime' }
    & $buildPython -m pip --isolated install --no-deps 'https://files.pythonhosted.org/packages/31/01/95f3ae26f5b7eb2105f69ad2c15af5a28b9ebdd1258a0b27541f5ebd6225/qwen_tts-0.1.1-py3-none-any.whl#sha256=11a290d8dabc7ef91a90c54478c8ab19b3edb1d85c0882313721892bdc4af15d'
} finally { $env:PIP_CONFIG_FILE = $previousPipConfig }
if ($LASTEXITCODE -ne 0) { throw 'Could not install Qwen3-TTS runtime' }
# onnxruntime declares sympy as a dependency but never imports it at inference time;
# removing it and its mpmath dependency keeps ~79 MB out of the packaged runtime.
& $buildPython -m pip --isolated uninstall -y sympy mpmath
if ($LASTEXITCODE -ne 0) { throw 'Could not remove unused onnxruntime dependencies' }
& $buildPython (Join-Path $PSScriptRoot 'install-crispasr-vulkan.py')
if ($LASTEXITCODE -ne 0) { throw 'Could not install CrispASR Vulkan libraries' }
& $buildPython (Join-Path $PSScriptRoot 'build-python-runtime.py')
if ($LASTEXITCODE -ne 0) { throw 'Python runtime build failed' }
$privatePython = Join-Path $projectRoot 'engine\dist\NolaPythonEngine\python.exe'
& $privatePython -I -c "import sys,importlib.util; import onnxruntime,onnxruntime_genai,cv2,pypdfium2,piper,tokenizers; from importlib.metadata import version; from nola_translator_engine.synthesis.kokoro import KokoroPhonemizer; import nola_translator_engine.runtime; assert version('piper-tts') == '1.8.0' and version('kokoro') == '0.9.4' and version('qwen-tts') == '0.1.1' and version('tokenizers') == '0.23.1' and version('onnxruntime-genai') == '0.17.1'; assert KokoroPhonemizer().phonemize('Hello.', british=False); assert 'DmlExecutionProvider' in onnxruntime.get_available_providers(); assert sys.version_info[:2] == (3,12); assert importlib.util.find_spec('torch') is None; assert importlib.util.find_spec('sympy') is None and importlib.util.find_spec('mpmath') is None"
if ($LASTEXITCODE -ne 0) { throw 'Base runtime must work without Torch' }
& $privatePython -I -c "import sys; from PIL import ImageFont; font=ImageFont.truetype(sys.argv[1],24); assert font.getbbox('漫画')[2] > 0" (Join-Path $projectRoot 'src\renderer\assets\fonts\NotoSansCJK-SC-VF.otf')
if ($LASTEXITCODE -ne 0) { throw 'Comic runtime requires Pillow FreeType and the bundled CJK font' }
