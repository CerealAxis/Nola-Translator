import { execFileSync } from 'node:child_process'

const stdio = 'inherit'
if (process.platform === 'win32') {
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    'scripts/build-python-base.ps1', ...process.argv.slice(2)], { stdio })
} else {
  execFileSync('python3', ['scripts/build-python-runtime.py'], { stdio })
}
