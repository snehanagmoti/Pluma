# Creates or updates Pluma's free cloud setup (Render, MongoDB Atlas, Grafana Cloud).
#
# Run from this folder in your own PowerShell window:
#   powershell -ExecutionPolicy Bypass -File .\apply.ps1
#
# Each key is typed at a hidden prompt (nothing shows on screen). Keys live only
# in this PowerShell process while Terraform runs: they are never written to a
# file, the repo or your shell history, and they are cleared when it finishes.
# Non-secret settings come from terraform.tfvars (git-ignored).
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

if (-not (Test-Path ".\terraform.tfvars")) {
  Write-Host "terraform.tfvars is missing. Copy terraform.tfvars.example to terraform.tfvars and fill it in first." -ForegroundColor Red
  exit 1
}
if (-not (Get-Command terraform -ErrorAction SilentlyContinue)) {
  Write-Host "Terraform isn't installed. Run: winget install Hashicorp.Terraform" -ForegroundColor Red
  exit 1
}

$secrets = [ordered]@{
  "RENDER_API_KEY"                   = "Render API key (Account settings > API Keys)"
  "MONGODB_ATLAS_CLIENT_ID"          = "Atlas service account client ID"
  "MONGODB_ATLAS_CLIENT_SECRET"      = "Atlas service account client secret"
  "TF_VAR_grafana_auth"              = "Grafana stack service account token (glsa_...)"
  "TF_VAR_grafana_connections_token" = "Grafana Cloud access policy token (glc_...)"
  "TF_VAR_grafana_sm_token"          = "Grafana Synthetic Monitoring access token"
}

function Read-Secret([string]$Label) {
  while ($true) {
    $secure = Read-Host -Prompt $Label -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    if ($plain.Trim()) { return $plain.Trim() }
    Write-Host "  Nothing was entered, try again." -ForegroundColor Yellow
  }
}

Write-Host "Paste each key and press Enter. Nothing will show while you type or paste." -ForegroundColor Cyan
foreach ($name in $secrets.Keys) {
  if ([Environment]::GetEnvironmentVariable($name, "Process")) {
    Write-Host "  $name is already set in this window, skipping."
    continue
  }
  [Environment]::SetEnvironmentVariable($name, (Read-Secret $secrets[$name]), "Process")
}

try {
  terraform init -input=false
  if ($LASTEXITCODE -ne 0) { throw "terraform init failed" }
  # Shows the plan and asks you to type "yes" before creating anything.
  terraform apply
  if ($LASTEXITCODE -ne 0) { throw "terraform apply failed" }
  Write-Host ""
  Write-Host "Done. Public address:" -ForegroundColor Green
  terraform output url
} finally {
  foreach ($name in $secrets.Keys) { [Environment]::SetEnvironmentVariable($name, $null, "Process") }
  Write-Host "Keys cleared from this window."
}
