#Requires -Version 5.1
<#
  Recruiter Sim - inicia o servidor e abre o navegador
  Uso:  powershell -ExecutionPolicy Bypass -File .\start.ps1
#>
Set-Location -Path $PSScriptRoot
$venvPy = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $venvPy)) {
    Write-Host "Ambiente nao encontrado. Rode primeiro:" -ForegroundColor Yellow
    Write-Host "    powershell -ExecutionPolicy Bypass -File .\install.ps1"
    exit 1
}
if (-not (Test-Path (Join-Path $PSScriptRoot ".env"))) {
    Write-Host "Arquivo .env nao encontrado. Rode o instalador para configurar." -ForegroundColor Yellow
    exit 1
}
& $venvPy run.py
