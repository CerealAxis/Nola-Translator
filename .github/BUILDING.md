# Desktop builds

Use Node.js 24 and npm 11. Run `npm ci` in the desktop repository. Each build runs on
its target OS and CPU architecture. The packaged Python interpreter is private to the app.
Install inference runtimes and models from Settings after launch.

| Host | Command | Output |
| --- | --- | --- |
| Windows x64 | `npm run dist:win` | NSIS EXE |
| Ubuntu x64 | `npm run dist:linux` | DEB and RPM |
| Intel Mac | `npm run dist:mac` | x64 DMG |
| Apple Silicon Mac | `npm run dist:mac` | arm64 DMG |

Windows uses CPython 3.12, PyInstaller for the browser host, and the native game build
tools in `scripts/ci-build-windows.ps1`. Use a standard x64 Python installation.
The build script explicitly runs Electron's binary installer and checks its version before building. This supports clean runners where npm lifecycle policy does not run Electron's postinstall; a matching existing binary is reused.

The private runtime flattens nested dependency license files inside each `.dist-info/licenses` directory to avoid WiX legacy path limits. All notice contents are preserved, `original-paths.json` maps filenames to original paths, and package `RECORD` entries are updated. Installed dependency environments are not modified.


On Linux and macOS, use Python 3.12 or newer to prepare the pinned standalone CPython
archive, plus curl and a native compiler. Linux builds need the X11 headers and rpm.
macOS builds require Xcode command line tools. The DMGs use ad hoc signing and have no
Developer ID notarization. Test on a separate Mac before announcing general availability.

For development on a non-Windows host, run `npm run build:python`,
`npm run build:browser-host`, `npm run build:screen-target`, and
`node scripts/build-game-unity.mjs` before `npm run dev`.

## GitHub Actions

`build.yml` runs one matrix for Windows x64, Linux x64, Intel Mac and Apple Silicon.
Branch pushes, pull requests and manual runs produce development artifacts.
Each installer is a direct download named `Nola-Translator-<version>-<OS>-<arch>-Setup.<ext>`.
Linux offers separate DEB and RPM files. Each job lists its downloads and SHA-256
checksums. The source archive is named `Nola-Translator-<version>-Source.zip`.
`release.yml` calls the same matrix with the release tag as the package version.
After all four builds succeed, one publish job checks the Windows installer, source ZIP,
DEB, RPM and both DMGs before attaching them to the release. Only that job has write access.

Nola-Extension owns the extension ZIP files and Edge store submission. Nola-Docs owns
the VitePress build and Pages deployment. The desktop app keeps the native messaging
host and negotiates compatibility using the protocol version in `src/shared/browser.ts`.
