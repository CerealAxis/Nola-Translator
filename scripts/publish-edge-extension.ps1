param(
  [Parameter(Mandatory)]
  [string]$PackagePath
)

$ErrorActionPreference = 'Stop'
if ($env:EDGE_ADDON_PRODUCT_ID -notmatch '^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$') {
  throw 'Set EDGE_ADDON_PRODUCT_ID to the Product ID GUID from Partner Center'
}
if (-not $env:EDGE_ADDON_API_KEY -or -not $env:EDGE_ADDON_CLIENT_ID) {
  throw 'Configure EDGE_ADDON_API_KEY and EDGE_ADDON_CLIENT_ID in GitHub Actions secrets'
}

$packageName = Split-Path -Leaf $PackagePath
if ($packageName -notmatch '^Nola-Edge-Extension-v(\d+\.\d+\.\d+)\.zip$') {
  throw 'Expected a stable Nola Edge extension ZIP'
}
$version = $Matches[1]
$submittedName = "Nola-Edge-Store-Submitted-v$version.zip"

# The public update feed covers manual releases. The artifact covers submissions still in review.
$edgeId = 'lacemoffnafcfdjgjgphilmpfdljldgb'
$updateQuery = [uri]::EscapeDataString("id=$edgeId&v=0.0.0.0&uc")
$updateUrl = "https://edge.microsoft.com/extensionwebstorebase/v1/crx?response=updatecheck&x=$updateQuery"
$update = Invoke-RestMethod -Uri $updateUrl -TimeoutSec 30 -MaximumRetryCount 2 -RetryIntervalSec 3
$liveVersion = $update.gupdate.app.updatecheck.version
if (-not $liveVersion) { throw 'Could not determine the current Edge Add-ons version' }
if ([version]$liveVersion -ge [version]"$version.0") {
  Write-Host "Edge Add-ons already serves $liveVersion, skipping submission of $version"
  return
}

$artifacts = gh api "repos/$env:GITHUB_REPOSITORY/actions/artifacts?name=$submittedName"
if ($LASTEXITCODE -ne 0) { throw 'Checking previous Edge submissions failed' }
$previous = ($artifacts | ConvertFrom-Json).artifacts | Where-Object {
  -not $_.expired -and $_.workflow_run.head_repository_id -eq $env:GITHUB_REPOSITORY_ID
}
if ($previous) {
  Write-Host "Edge Add-ons version $version was already submitted, skipping"
  return
}

$storePackage = Join-Path (Split-Path -Parent $PackagePath) $submittedName
Copy-Item -LiteralPath $PackagePath -Destination $storePackage -Force
$archive = [System.IO.Compression.ZipFile]::Open($storePackage, 'Update')
try {
  $entry = $archive.GetEntry('manifest.json')
  if (-not $entry) { throw 'Edge package is missing its root manifest.json' }
  $reader = [System.IO.StreamReader]::new($entry.Open())
  try { $manifest = $reader.ReadToEnd() | ConvertFrom-Json -AsHashtable }
  finally { $reader.Dispose() }

  if ($manifest.version -ne $version) { throw 'Edge manifest version does not match the ZIP name' }
  $manifest.Remove('key')
  $entry.Delete()
  $writer = [System.IO.StreamWriter]::new($archive.CreateEntry('manifest.json', 'Optimal').Open())
  try { $writer.Write(($manifest | ConvertTo-Json -Depth 100)) }
  finally { $writer.Dispose() }
} finally {
  $archive.Dispose()
}

function Wait-EdgeOperation($response, [string]$StatusUrl, [string]$Action) {
  $location = [string]($response.Headers['Location'] | Select-Object -First 1)
  $operationId = $location.TrimEnd('/').Split('/')[-1]
  if ($response.StatusCode -ne 202 -or -not [guid]::TryParse($operationId, [ref][guid]::Empty)) {
    throw "Edge $Action did not return an operation ID (HTTP $($response.StatusCode))"
  }

  Write-Host "Edge $Action operation $operationId"
  for ($attempt = 0; $attempt -lt 60; $attempt++) {
    $status = Invoke-RestMethod -Uri "$StatusUrl/$operationId" -Headers $headers -MaximumRedirection 0 `
      -TimeoutSec 30 -MaximumRetryCount 2 -RetryIntervalSec 3
    if ($status.status -eq 'Succeeded') { return }
    if ($status.status -ne 'InProgress') {
      throw "Edge $Action failed ($($status.status), $($status.errorCode)): $($status.message)"
    }
    Start-Sleep -Seconds 10
  }
  throw "Timed out waiting for Edge $Action operation $operationId"
}

$headers = @{
  Authorization = "ApiKey $env:EDGE_ADDON_API_KEY"
  'X-ClientID' = $env:EDGE_ADDON_CLIENT_ID
}
$submissionsUrl = "https://api.addons.microsoftedge.microsoft.com/v1/products/$($env:EDGE_ADDON_PRODUCT_ID)/submissions"
$uploadUrl = "$submissionsUrl/draft/package"
$upload = Invoke-WebRequest -Uri $uploadUrl -Method Post -Headers $headers -TimeoutSec 120 `
  -ContentType 'application/zip' -InFile $storePackage -MaximumRedirection 0
Wait-EdgeOperation $upload "$uploadUrl/operations" 'package upload'

$publish = Invoke-WebRequest -Uri $submissionsUrl -Method Post -Headers $headers -TimeoutSec 30 `
  -MaximumRedirection 0
Wait-EdgeOperation $publish "$submissionsUrl/operations" 'certification submission'

Write-Host "Submitted Edge Add-ons version $version for certification"
"package=$storePackage" >> $env:GITHUB_OUTPUT
