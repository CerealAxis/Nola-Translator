import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'

if (process.platform === 'win32') {
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    'scripts/build-browser-host.ps1', ...process.argv.slice(2)], { stdio: 'inherit' })
} else {
  const directory = 'artifacts/browser-host'
  mkdirSync(directory, { recursive: true })
  copyFileSync('native/browser-host/host.py', directory + '/host.py')
  writeFileSync(directory + '/NolaBrowserHost', `#!/bin/sh
base=$(CDPATH= cd "$(dirname "$0")" && pwd -P) || exit 1
python="$base/../engine/bin/python3"
if [ ! -x "$python" ]; then python="$base/../tauri-base/engine/dist/NolaPythonEngine/bin/python3"; fi
exec "$python" -I "$base/host.py" "$@"
`, { mode: 0o755 })
}
