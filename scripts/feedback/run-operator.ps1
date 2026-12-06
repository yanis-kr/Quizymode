param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('export', 'apply', 'reconcile-thanks')]
    [string]$Operation,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$Arguments
)

$ErrorActionPreference = 'Stop'
$store = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.quizymode/feedback-operator.dpapi'
$secret = Get-Content -LiteralPath $store -Raw | ConvertTo-SecureString
$originalRefresh = [Environment]::GetEnvironmentVariable('QM_FEEDBACK_REFRESH_TOKEN', 'Process')
$originalId = [Environment]::GetEnvironmentVariable('QM_FEEDBACK_ADMIN_TOKEN', 'Process')
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try {
    $env:QM_FEEDBACK_REFRESH_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    Remove-Item Env:QM_FEEDBACK_ADMIN_TOKEN -ErrorAction SilentlyContinue
    & node (Join-Path $PSScriptRoot 'triage.mjs') $Operation @Arguments
    exit $LASTEXITCODE
}
finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $secret.Dispose()
    [Environment]::SetEnvironmentVariable('QM_FEEDBACK_REFRESH_TOKEN', $originalRefresh, 'Process')
    [Environment]::SetEnvironmentVariable('QM_FEEDBACK_ADMIN_TOKEN', $originalId, 'Process')
}
