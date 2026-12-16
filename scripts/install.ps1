$ErrorActionPreference = 'Stop'

npm install --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw 'Node dependency installation failed' }

npm run build:audio
if ($LASTEXITCODE -ne 0) { throw 'Rust audio build failed' }
