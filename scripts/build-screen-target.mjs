import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

if (process.platform === 'darwin' || process.platform === 'linux') {
  const root = resolve(import.meta.dirname, '..');
  const out = resolve(root, 'build/screen-target');
  mkdirSync(out, { recursive: true });
  const args = process.platform === 'darwin'
    ? ['native/screen-target/mac.m', '-fobjc-arc', '-framework', 'AppKit', '-framework', 'CoreGraphics']
    : ['native/screen-target/x11.c', '-lX11'];
  execFileSync('cc', ['-O2', ...args, '-o', resolve(out, 'nola-screen-target')], {
    cwd: root, stdio: 'inherit',
  });
}
