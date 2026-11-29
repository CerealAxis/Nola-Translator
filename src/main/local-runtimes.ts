import { execFile } from 'node:child_process'
import { access, readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { LocalRuntime } from '../shared/compute'
import { pythonRuntimePaths } from './python-runtime-paths'
import { logDiagnostic, processFailure } from './session-log'

const run = promisify(execFile)
export function missingLocalRuntime(path = ''): LocalRuntime {
  return { path, status: 'missing', backend: '', version: '', gpuAvailable: false, reason: '' }
}

// Probe and inference insert the same directory into the built-in interpreter's search path.
export async function probeLocalEngine(python: string, directory: string): Promise<LocalRuntime> {
  const result = missingLocalRuntime(directory)
  if (!await access(join(directory, 'torch')).then(() => true, () => false)) return result
  const extensions = await readdir(join(directory, 'torch')).catch(() => [] as string[])
  const abi = extensions.find(name => /^_C\.cp\d+-win_amd64\.pyd$/i.test(name))?.match(/cp\d+/)?.[0]
  if (abi && abi !== 'cp312') return { ...result, status: 'incompatible', reason: `已有 PyTorch 使用 ${abi}，无法由内置 Python 3.12 加载；请在设置中选择 Python 3.12 组合安装。` }
  try {
    const setup = pythonRuntimePaths([join(dirname(python), 'Lib', 'site-packages'), directory], dirname(python), directory)
    const script = `${setup}; import json,importlib,importlib.util; import torch; xpu=getattr(getattr(torch,'xpu',None),'_is_compiled',lambda:False)(); dml=importlib.util.find_spec('torch_directml') is not None; importlib.import_module('torch_directml') if dml else None; backend='directml' if dml else 'rocm' if torch.version.hip else 'cuda' if torch.version.cuda else 'xpu' if xpu else 'cpu'; xf=importlib.util.find_spec('xformers'); from importlib.metadata import version; transformers=importlib.import_module('transformers') if importlib.util.find_spec('transformers') else None; qwen_tts=transformers is not None and all(importlib.util.find_spec(name) is not None for name in ('qwen_tts','accelerate','librosa','soundfile')) and importlib.util.find_spec('transformers.masking_utils') is not None and importlib.util.find_spec('transformers.modeling_rope_utils') is not None; qwen_asr=transformers is not None and hasattr(transformers,'Qwen3ASRForConditionalGeneration'); vibevoice=transformers is not None and hasattr(transformers,'VibeVoiceAsrForConditionalGeneration'); qwen35_text=transformers is not None and hasattr(transformers,'Qwen3_5ForCausalLM'); index_translate=transformers is not None and hasattr(transformers,'AutoModelForMultimodalLM'); pp_ocr=transformers is not None and hasattr(transformers,'AutoModelForTextRecognition'); hy_mt_dense=transformers is not None and hasattr(transformers,'HunYuanDenseV1ForCausalLM'); hy_v3=transformers is not None and hasattr(transformers,'HYV3ForCausalLM'); bnb=importlib.util.find_spec('bitsandbytes') is not None; compressed=importlib.util.find_spec('compressed_tensors') is not None; print(json.dumps(dict(torch=str(torch.__version__),backend=backend,path=str(__import__('pathlib').Path(torch.__file__).parent.parent),xformersVersion=version('xformers') if xf else '',qwenTtsCompatible=qwen_tts,qwenAsrCompatible=qwen_asr,vibeVoiceCompatible=vibevoice,qwen35TextCompatible=qwen35_text,bitsAndBytesCompatible=bnb,compressedTensorsCompatible=compressed,indexTranslateCompatible=index_translate,ppOcrCompatible=pp_ocr,hyMtDenseCompatible=hy_mt_dense,hyV3Compatible=hy_v3)))`
    const probe = await run(python, ['-I', '-c', script], { windowsHide: true, timeout: 60_000, maxBuffer: 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: '1' } })
    const actual = JSON.parse(probe.stdout.trim()) as { torch: string; backend: string; path: string; xformersVersion: string; qwenTtsCompatible: boolean; qwenAsrCompatible: boolean; vibeVoiceCompatible: boolean; qwen35TextCompatible: boolean; bitsAndBytesCompatible: boolean; compressedTensorsCompatible: boolean; indexTranslateCompatible: boolean; ppOcrCompatible: boolean; hyMtDenseCompatible: boolean; hyV3Compatible: boolean }
    return { ...result, path: actual.path, status: 'ready', backend: actual.backend, version: actual.torch,
      gpuAvailable: actual.backend !== 'cpu', xformersVersion: actual.xformersVersion,
      qwenTtsCompatible: actual.qwenTtsCompatible,
      qwenAsrCompatible: actual.qwenAsrCompatible,
      vibeVoiceCompatible: actual.vibeVoiceCompatible,
      qwen35TextCompatible: actual.qwen35TextCompatible,
      bitsAndBytesCompatible: actual.bitsAndBytesCompatible,
      compressedTensorsCompatible: actual.compressedTensorsCompatible,
      indexTranslateCompatible: actual.indexTranslateCompatible,
      ppOcrCompatible: actual.ppOcrCompatible,
      hyMtDenseCompatible: actual.hyMtDenseCompatible,
      hyV3Compatible: actual.hyV3Compatible }
  } catch (error) {
    logDiagnostic('runtime.python-probe.failed', { directory, ...processFailure(error) })
    const failure = error as Error & { stderr?: string }
    const reason = (failure.stderr?.trim() || failure.message).slice(-2048)
    const incompatible = /python3(?!12)\d*\.dll|cp31[013]|Python version|not a valid Win32/i.test(reason)
    return { ...result, status: incompatible ? 'incompatible' : 'failed', reason }
  }
}

export async function probeLocalLlama(directory: string): Promise<LocalRuntime> {
  const executable = join(directory, 'llama-server.exe')
  const result = missingLocalRuntime(directory)
  if (!await access(executable).then(() => true, () => false)) return result
  try {
    logDiagnostic('runtime.llama-probe.start', { executable })
    const version = await run(executable, ['--version'], { cwd: directory, windowsHide: true, timeout: 15_000, maxBuffer: 1024 * 1024 })
    const files = (await readdir(directory)).join(' ').toLowerCase()
    logDiagnostic('runtime.llama-probe.ready', { directory, files, stdout: version.stdout, stderr: version.stderr })
    const backend = ['cuda', 'vulkan', 'sycl', 'openvino', 'hip', 'rocm'].find(b => files.includes(`ggml-${b}`)) ?? 'cpu'
    const output = version.stdout + version.stderr
    const cudaVersion = /cudart64_(\d+)\.dll/.exec(files)?.[1]
    const build = /\bbuild\s+(\d+)/i.exec(output)?.[1] ?? /version:\s*(\d+)(?:\s|$)/i.exec(output)?.[1]
    return { ...result, status: 'ready', cudaVersion, backend: backend === 'hip' ? 'rocm' : backend, gpuAvailable: backend !== 'cpu',
      version: build ? `b${build}` : /version:\s*([^\r\n]+)/i.exec(output)?.[1]?.slice(0, 128) ?? output.trim().slice(0, 128) }
  } catch (error) {
    logDiagnostic('runtime.llama-probe.failed', { executable, files: await readdir(directory).catch(() => []), ...processFailure(error) })
    const failure = error as Error & { stderr?: string }
    return { ...result, status: 'failed', reason: (failure.stderr?.trim() || failure.message).slice(-2048) }
  }
}

export async function probeLocalCrisp(python: string, directory: string): Promise<LocalRuntime> {
  const result = missingLocalRuntime(directory)
  if (!await access(join(directory, 'crispasr', '__init__.py')).then(() => true, () => false)) return result
  try {
    const setup = pythonRuntimePaths([directory], dirname(python), directory)
    const script = `${setup}; import json,crispasr; from importlib.metadata import version; from pathlib import Path; p=Path(crispasr.__file__).parent; session=crispasr.Session; print(json.dumps(dict(version=version('crispasr'),backend=next((b for b in ('cuda','vulkan') if (p/b/'crispasr.dll').is_file()), 'cpu'),path=str(p.parent),translation=callable(getattr(session,'translate_text',None)),tts=callable(getattr(session,'synthesize',None)))))`
    const probe = await run(python, ['-I', '-c', script], { windowsHide: true, timeout: 30_000, maxBuffer: 1024 * 1024 })
    const actual = JSON.parse(probe.stdout.trim()) as { version: string; backend: 'cuda' | 'vulkan' | 'cpu'; path: string; translation: boolean; tts: boolean }
    return { ...result, path: actual.path, status: 'ready', version: actual.version, backend: actual.backend,
      gpuAvailable: actual.backend !== 'cpu', crispTranslationCompatible: actual.translation,
      crispTtsCompatible: actual.tts }
  } catch (error) {
    logDiagnostic('runtime.crisp-probe.failed', { directory, ...processFailure(error) })
    return { ...result, status: 'failed', reason: String(error).slice(-2048) }
  }
}

export async function probeLocalSherpa(python: string, directory: string): Promise<LocalRuntime> {
  const result = missingLocalRuntime(directory)
  if (!await access(join(directory, 'sherpa_onnx', '__init__.py')).then(() => true, () => false)) return result
  try {
    const setup = pythonRuntimePaths([directory], dirname(python), directory)
    const script = `${setup}; import json,sherpa_onnx; from importlib.metadata import version; from pathlib import Path; print(json.dumps(dict(version=version('sherpa-onnx'),core=version('sherpa-onnx-core'),path=str(Path(sherpa_onnx.__file__).parent.parent),funAsrCompatible=callable(getattr(sherpa_onnx.OfflineRecognizer,'from_funasr_nano',None)))))`
    const probe = await run(python, ['-I', '-c', script], { windowsHide: true, timeout: 30_000, maxBuffer: 1024 * 1024 })
    const actual = JSON.parse(probe.stdout.trim()) as { version: string; core: string; path: string; funAsrCompatible: boolean }
    return { ...result, path: actual.path, status: 'ready', backend: 'cpu', version: actual.version,
      gpuAvailable: false, bundled: true, funAsrCompatible: actual.funAsrCompatible }
  } catch (error) {
    logDiagnostic('runtime.sherpa-probe.failed', { directory, ...processFailure(error) })
    const failure = error as Error & { stderr?: string }
    return { ...result, status: 'failed', backend: 'cpu', reason: (failure.stderr?.trim() || failure.message).slice(-2048) }
  }
}

/** Read registered installations, PATH and known legacy directories; never run their Python. */
export async function localCandidates(base: string, runtimes: string, legacyLlama?: string): Promise<{ torch: string[]; llama: string[] }> {
  const torch = [join(base, 'Lib', 'site-packages')]
  const llama = legacyLlama ? [legacyLlama] : []
  for (const entry of (process.env.PATH ?? '').split(';').filter(Boolean)) {
    llama.push(entry)
    torch.push(join(entry, 'Lib', 'site-packages'), join(dirname(entry), 'Lib', 'site-packages'))
  }
  torch.push(...(process.env.PYTHONPATH ?? '').split(';').filter(Boolean))
  const names = await readdir(runtimes).catch(() => [] as string[])
  for (const name of names.filter(n => !/^(staging-|backup-|wheel-cache)/.test(n))) {
    torch.push(join(runtimes, name), join(runtimes, name, 'Lib', 'site-packages'))
    llama.push(join(runtimes, name))
  }
  try {
    const registry = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-ChildItem -LiteralPath 'HKCU:\\Software\\Python\\PythonCore','HKLM:\\Software\\Python\\PythonCore' -ErrorAction SilentlyContinue | ForEach-Object { (Get-ItemProperty -LiteralPath ($_.PSPath + '\\InstallPath') -ErrorAction SilentlyContinue).'(default)' }"],
    { windowsHide: true, timeout: 5000 })
    for (const directory of registry.stdout.split(/\r?\n/).map(p => p.trim()).filter(Boolean)) torch.push(join(directory, 'Lib', 'site-packages'))
  } catch { /* Registry entries are optional discovery hints. */ }
  const unique = (paths: string[]) => [...new Map(paths.map(p => [resolve(p).toLowerCase(), resolve(p)])).values()]
  return { torch: unique(torch), llama: unique(llama) }
}
