import { execFile } from 'node:child_process'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { HardwareInventory } from '../shared/compute'

const run = promisify(execFile)
async function posixInventory(result: HardwareInventory): Promise<void> {
  if (process.platform === 'darwin') {
    const { stdout } = await run('/usr/sbin/system_profiler', ['SPDisplaysDataType', '-json'], { timeout: 10_000 })
    for (const gpu of JSON.parse(stdout).SPDisplaysDataType) {
      const name = String(gpu.sppci_model ?? gpu._name ?? '').slice(0, 256)
      if (name) result.adapters.push({
        name, vendor: /amd|radeon/i.test(name) ? 'amd' : /intel/i.test(name) ? 'intel' : 'other',
        driver: String(gpu.spdisplays_metal ?? '').slice(0, 64),
        hardwareId: String(gpu.spdisplays_deviceid ?? name),
      })
    }
    return
  }
  const pci = '/sys/bus/pci/devices'
  for (const hardwareId of await readdir(pci)) {
    const device = pci + '/' + hardwareId
    const category = await readFile(device + '/class', 'utf8').catch(() => '')
    if (!category.startsWith('0x03')) continue
    const id = (await readFile(device + '/vendor', 'utf8')).trim()
    const vendor = id === '0x10de' ? 'nvidia' : id === '0x1002' ? 'amd' : id === '0x8086' ? 'intel' : 'other'
    const name = await run('lspci', ['-s', hardwareId], { timeout: 2000 })
      .then(({ stdout }) => stdout.trim().split(': ').slice(1).join(': ').slice(0, 256), () => '')
    result.adapters.push({ name: name || vendor.toUpperCase() + ' ' + hardwareId, vendor, driver: '', hardwareId })
  }
  if (result.adapters.some(gpu => gpu.vendor === 'nvidia')) {
    const { stdout } = await run('nvidia-smi', ['--query-gpu=driver_version', '--format=csv,noheader'], { timeout: 5000 })
    result.nvidiaDriver = stdout.trim().split(/\r?\n/).filter(v => /^\d+(?:\.\d+)+$/.test(v)).sort(compareDriverVersions)[0] ?? null
  }
}
export function compareDriverVersions(a: string, b: string): number {
  const left = a.split('.').map(Number), right = b.split('.').map(Number)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0)
    if (difference) return difference
  }
  return 0
}

/** Detect installation prerequisites without importing torch or starting the engine. */
export async function probeHardware(): Promise<HardwareInventory> {
  const result: HardwareInventory = { adapters: [], nvidiaDriver: null, notes: [] }
  if (process.platform !== 'win32') {
    await posixInventory(result).catch(() => result.notes.push('系统显卡信息暂时不可用；CPU 环境仍可使用'))
    return result
  }
  const reads = await Promise.allSettled([
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; @(Get-CimInstance Win32_VideoController | Select-Object Name,PNPDeviceID,DriverVersion) | ConvertTo-Json -Compress'],
    { windowsHide: true, timeout: 10_000, maxBuffer: 128 * 1024 }),
    run('nvidia-smi.exe', ['--query-gpu=driver_version', '--format=csv,noheader'],
      { windowsHide: true, timeout: 5000, maxBuffer: 64 * 1024 }),
  ])
  if (reads[0].status === 'fulfilled') {
    try {
      const parsed = JSON.parse(reads[0].value.stdout.replace(/^\uFEFF/, '').trim()) as unknown
      for (const raw of Array.isArray(parsed) ? parsed : [parsed]) {
        if (!raw || typeof raw !== 'object') continue
        const d = raw as Record<string, unknown>
        const hardwareId = String(d.PNPDeviceID ?? '').slice(0, 512)
        if (!/^PCI\\/i.test(hardwareId)) continue
        const vendor = /VEN_10DE/i.test(hardwareId) ? 'nvidia' : /VEN_1002/i.test(hardwareId) ? 'amd' : /VEN_8086/i.test(hardwareId) ? 'intel' : 'other'
        result.adapters.push({ name: String(d.Name ?? '').slice(0, 256), vendor,
          driver: String(d.DriverVersion ?? '').slice(0, 64), hardwareId })
      }
    } catch { result.notes.push('系统显卡信息无法解析') }
  } else result.notes.push('系统显卡信息暂时不可用；CPU 环境仍可使用')
  if (reads[1].status === 'fulfilled') {
    const versions = reads[1].value.stdout.trim().split(/\r?\n/).filter(v => /^\d+\.\d+$/.test(v))
    // Lowest driver across all GPUs, so auto-selection is gated by the
    // weakest card in the machine rather than the strongest.
    result.nvidiaDriver = versions.sort(compareDriverVersions)[0] ?? null
    if (result.nvidiaDriver) {
      // Unlike the llama.cpp and CrispASR bundles, the ONNX wheel needs system libraries.
      const paths = (process.env.PATH ?? '').split(';').filter(path => /^[a-z]:[\\/]/i.test(path))
      const libraries = ['cudart64_12', 'cublas64_12', 'cublasLt64_12', 'cufft64_11', 'cudnn64_9']
      result.onnxCuda12Available = (await Promise.all(libraries.map(async library => {
        for (const path of paths) {
          if (await stat(join(path, library + '.dll')).then(file => file.isFile(), () => false)) return true
        }
        return false
      }))).every(Boolean)
    }
  }
  return result
}
