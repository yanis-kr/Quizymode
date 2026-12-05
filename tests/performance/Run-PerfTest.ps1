<#
.SYNOPSIS
  Thin PowerShell wrapper for the k6 performance launcher (tests/performance/Run-PerfTest.mjs). All logic lives in the Node
  launcher so PowerShell and GitHub Actions run the same code. Arguments pass through unchanged, for example:
    ./tests/performance/Run-PerfTest.ps1 --profile smoke --target https://localhost:8082
  The exit code is the launcher's (the k6 exit code when k6 fails).
#>
$ErrorActionPreference = 'Stop'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Error 'Node.js 22+ is required.'; exit 3 }
& node (Join-Path $PSScriptRoot 'Run-PerfTest.mjs') @args
exit $LASTEXITCODE
