# Desktop builds

Use Node.js 24, npm 11 and stable Rust. Run `npm ci` in the desktop repository. Each build runs on
its target OS and CPU architecture. The packaged Python interpreter is private to the app.
Install inference runtimes and models from Settings after launch.

| Host | Command | Output |
| --- | --- | --- |
| Windows x64 | `npm run dist:tauri` | NSIS EXE |
| Ubuntu x64 | `npm run dist:tauri` | DEB and RPM |
| Intel Mac | `npm run dist:tauri` | x64 DMG |
| Apple Silicon Mac | `npm run dist:tauri` | arm64 DMG |

Windows needs the Visual Studio C++ build tools, CMake and x64 CPython 3.12.
Create `.venv` and install the PyInstaller version from `engine/pyproject.toml` there for the browser host.
The Tauri CLI writes installers to `src-tauri/target/release/bundle`.

The private runtime flattens nested dependency license files inside each `.dist-info/licenses` directory to avoid installer path limits. All notice contents are preserved, `original-paths.json` maps filenames to original paths, and package `RECORD` entries are updated. Installed dependency environments are not modified.


On Linux and macOS, use Python 3.12 or newer to prepare the pinned standalone CPython
archive, plus curl and a native compiler. Linux needs WebKitGTK 4.1, PipeWire and the
other development packages listed in `workflows/build.yml`.
macOS builds require Xcode command line tools. The DMGs use ad hoc signing and have no
Developer ID notarization. Test on a separate Mac before announcing general availability.

For development on a non-Windows host, run `npm run build:python`,
`npm run build:browser-host`, `npm run build:screen-target`, and
`node scripts/build-game-unity.mjs` before `npm run dev:tauri`.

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
