# One-click release: saves any changes, pushes them to GitHub and starts the
# "Release JESTA" workflow, which tests, builds and publishes a new version.
# Installed copies of JESTA then update themselves.
param([ValidateSet('patch', 'minor', 'major')][string]$Bump = 'patch')
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

function Fail($msg) { Write-Host ""; Write-Host $msg -ForegroundColor Red; exit 1 }

if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Fail 'Git is not installed.' }
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { Fail 'The GitHub CLI is not installed. Install it with: winget install GitHub.cli' }
gh auth status *> $null
if ($LASTEXITCODE -ne 0) { Fail 'You are not signed in to GitHub. Run: gh auth login' }

Write-Host 'Saving changes...' -ForegroundColor Cyan
git add -A
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) { git commit -m 'Update JESTA' | Out-Null }

Write-Host 'Syncing with GitHub...' -ForegroundColor Cyan
git pull --rebase --quiet
if ($LASTEXITCODE -ne 0) { Fail 'Could not sync with GitHub. Resolve the conflict, then run this again.' }
git push --quiet
if ($LASTEXITCODE -ne 0) { Fail 'Could not push to GitHub.' }

Write-Host "Starting the release ($Bump)..." -ForegroundColor Cyan
gh workflow run release.yml -f bump=$Bump
if ($LASTEXITCODE -ne 0) { Fail 'Could not start the release workflow.' }

Start-Sleep -Seconds 4
$url = gh run list --workflow release.yml --limit 1 --json url --jq '.[0].url'
Write-Host ""
Write-Host 'Release started. It takes about 10 minutes; installed copies of JESTA update on their own afterwards.' -ForegroundColor Green
if ($url) { Write-Host "Progress: $url"; Start-Process $url }
