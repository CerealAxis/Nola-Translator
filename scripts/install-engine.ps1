param(
    [ValidateSet('cpu', 'cuda')][string]$Backend = 'cuda',
    [string]$EnvironmentPath,
    [switch]$RuntimeOnly
)
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
if (-not $EnvironmentPath) { $EnvironmentPath = Join-Path $projectRoot '.venv' }
$venvPython = Join-Path $EnvironmentPath 'Scripts\python.exe'

if (-not (Test-Path $venvPython)) {
    python -m venv $EnvironmentPath
    if ($LASTEXITCODE -ne 0) { throw '创建 Python 环境失败' }
}

# Each build environment contains exactly one selected torch backend.
$torchIndex = if ($Backend -eq 'cpu') { 'https://download.pytorch.org/whl/cpu' } else { 'https://download.pytorch.org/whl/cu126' }
& $venvPython -m pip install `
    --index-url $torchIndex `
    --force-reinstall `
    'torch==2.13.0' `
    'torchvision==0.28.0'
if ($LASTEXITCODE -ne 0) { throw '安装 PyTorch 失败' }

$engineRequirement = if ($RuntimeOnly) { "$projectRoot\engine" } else { "$projectRoot\engine[dev]" }
if ($RuntimeOnly) {
    & $venvPython -m pip install $engineRequirement
} else {
    & $venvPython -m pip install --editable $engineRequirement
}
if ($LASTEXITCODE -ne 0) { throw '安装引擎依赖失败' }

# Piper's wheel requires the generic onnxruntime distribution. Nola already ships the
# API-compatible DirectML build on Windows, so install Piper itself without replacing it.
& $venvPython -m pip install --no-deps `
    'https://files.pythonhosted.org/packages/12/9c/c736d1961cf9ce0655278731b9430df41892ca2ded7b09dabcb340612158/piper_tts-1.8.0-cp39-abi3-win_amd64.whl#sha256=5da9bfdb05dfe15da3536859d422e605483ffa6d2b3ec2c5b9593bae6b5aa6a4' `
    'https://files.pythonhosted.org/packages/6c/9b/36aa8e799bc0834acc18f73f11c1740ec17b75b532743a3d83f06f4e6885/g2pw-0.1.2-py3-none-any.whl#sha256=88e1252efbdc56fe7efef6368266129628926afac2797f87cb5a059ce4b3ff65' `
    'https://files.pythonhosted.org/packages/ea/cc/75f41633c75224ba820a4533163bc8b070b6bf25416014074c63284c2d4e/kokoro-0.9.4-py3-none-any.whl#sha256=a129dc6364a286bd6a92c396e9862459d3d3e45f2c15596ed5a94dcee5789efd' `
    'https://files.pythonhosted.org/packages/31/01/95f3ae26f5b7eb2105f69ad2c15af5a28b9ebdd1258a0b27541f5ebd6225/qwen_tts-0.1.1-py3-none-any.whl#sha256=11a290d8dabc7ef91a90c54478c8ab19b3edb1d85c0882313721892bdc4af15d'
if ($LASTEXITCODE -ne 0) { throw '安装 Piper / Kokoro / Qwen3-TTS 运行组件失败' }
