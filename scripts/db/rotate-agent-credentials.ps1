<#
.SYNOPSIS
  Local side of rotating Quizymode DB passwords. Never prints a password or connection string.

.DESCRIPTION
  prepare   Generate a new password, keep it in a user-private temp file, and put the matching
            "alter role <name> with password $$...$$;" statement on the clipboard. Paste it into the
            Supabase SQL editor and run it (the qm-rotate-db-credentials skill does this).
  finish    Build the connection string from the new password, verify it with a read-only psql
            connection, and only then persist it: agent role -> QM_AGENT_SUPADB_CS (User scope);
            prod role -> SSM /quizymode/prod/ConnectionStrings/PostgreSQL, then QM_AGENT_PROD_PG_CS.
            Clears the temp file and the clipboard.
  sync-prod Copy the current SSM prod connection string into QM_AGENT_PROD_PG_CS (no rotation).

  Roles: agent = qm_agent (read/write DML, no DDL); prod = postgres (the app's own login).
  Rotating prod breaks the running API until SSM is updated AND the API is redeployed.
#>
param(
  [Parameter(Mandatory)][ValidateSet('prepare', 'finish', 'sync-prod')][string]$Action,
  [ValidateSet('agent', 'prod')][string]$Role = 'agent'
)
$ErrorActionPreference = 'Stop'
$ssmName = '/quizymode/prod/ConnectionStrings/PostgreSQL'
$tmp = Join-Path $env:LOCALAPPDATA "Temp\qm-rotate-$Role.pw"

function ConvertTo-CsParts([string]$cs) {
  $p = [ordered]@{}
  $cs -split ';' | Where-Object { $_ } | ForEach-Object { $k, $v = $_ -split '=', 2; $p[$k.Trim()] = $v }
  $p
}
function ConvertFrom-CsParts($p) { ($p.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ';' }

function Test-ReadOnlyConnect($p) {
  if (-not (Get-Command psql -ErrorAction SilentlyContinue)) { throw 'psql not found on PATH' }
  $env:PGPASSWORD = $p['Password']; $env:PGSSLMODE = 'require'
  try {
    $out = psql -h $p['Server'] -p $p['Port'] -U $p['User Id'] -d $p['Database'] -tAc "set transaction read only; select 'connected'" 2>&1
    return ($LASTEXITCODE -eq 0 -and ($out -join ' ') -match 'connected')
  } finally { Remove-Item Env:PGPASSWORD, Env:PGSSLMODE -ErrorAction SilentlyContinue }
}

function Get-ProdParts {
  $v = aws ssm get-parameter --name $ssmName --with-decryption --query Parameter.Value --output text
  if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($v)) { throw 'could not read the SSM parameter' }
  ConvertTo-CsParts $v
}

switch ($Action) {
  'prepare' {
    $chars = [char[]](48..57 + 65..90 + 97..122)
    $bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
    $pw = -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
    Set-Content -Path $tmp -Value $pw -NoNewline
    $roleName = if ($Role -eq 'agent') { 'qm_agent' } else { 'postgres' }
    Set-Clipboard -Value "alter role $roleName with password `$`$$pw`$`$;"
    "prepared: role=$roleName, password length=$($pw.Length). The ALTER ROLE statement is on the clipboard; run it in the Supabase SQL editor, then run -Action finish -Role $Role."
  }
  'finish' {
    if (-not (Test-Path $tmp)) { throw "no prepared password for role '$Role'; run -Action prepare first" }
    $pw = Get-Content $tmp -Raw
    if ($Role -eq 'agent') {
      $cur = [Environment]::GetEnvironmentVariable('QM_AGENT_SUPADB_CS', 'User')
      if (-not $cur) { throw 'QM_AGENT_SUPADB_CS is not set; cannot derive host, port and user' }
      $parts = ConvertTo-CsParts $cur
    } else {
      $parts = Get-ProdParts
    }
    $parts['Password'] = $pw
    if (-not (Test-ReadOnlyConnect $parts)) {
      "FAILED: the new password does not connect. Nothing was persisted. Check that the ALTER ROLE ran, then retry -Action finish."
      return
    }
    $cs = ConvertFrom-CsParts $parts
    if ($Role -eq 'agent') {
      [Environment]::SetEnvironmentVariable('QM_AGENT_SUPADB_CS', $cs, 'User')
      $env:QM_AGENT_SUPADB_CS = $cs
      $target = 'QM_AGENT_SUPADB_CS'
    } else {
      aws ssm put-parameter --name $ssmName --type SecureString --overwrite --value $cs --output text | Out-Null
      if ($LASTEXITCODE -ne 0) { throw 'SSM put-parameter failed; the DB password is already changed. Fix SSM now, then redeploy the API.' }
      [Environment]::SetEnvironmentVariable('QM_AGENT_PROD_PG_CS', $cs, 'User')
      $env:QM_AGENT_PROD_PG_CS = $cs
      $target = "SSM $ssmName and QM_AGENT_PROD_PG_CS"
    }
    Remove-Item $tmp -Force
    Set-Clipboard -Value 'cleared'
    "OK: connected with the new password; updated $target. Restart shells to pick up the new User-scope value." +
      $(if ($Role -eq 'prod') { ' NEXT: redeploy the API so it reloads SSM (it keeps the old password until it restarts).' } else { '' })
  }
  'sync-prod' {
    $parts = Get-ProdParts
    if (-not (Test-ReadOnlyConnect $parts)) { "FAILED: the SSM value does not connect; nothing changed."; return }
    $cs = ConvertFrom-CsParts $parts
    [Environment]::SetEnvironmentVariable('QM_AGENT_PROD_PG_CS', $cs, 'User')
    $env:QM_AGENT_PROD_PG_CS = $cs
    "OK: QM_AGENT_PROD_PG_CS updated from SSM (length $($cs.Length))."
  }
}
