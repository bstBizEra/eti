# Reset the local demo database to the clean staged demo state.
# 1) backs up the current local DB to .local\backups, 2) restores the empty baseline, 3) reseeds the staged demo cases.
# Local synthetic database only (127.0.0.1:55438/etravel). Dev servers must be running for step 3.
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
$R = 'C:\Users\Administrator\.cache\codex-runtimes\codex-primary-runtime\dependencies'
$env:Path = "$R\node\bin;$env:Path"
$pg = if ($env:PG_BIN) { $env:PG_BIN } else { 'D:\bst_AgentsWorkspace\Tools\postgresql-17.11\bin' }
$u = [uri]((Select-String -Path .env -Pattern '^DATABASE_URL=').Line.Substring(13))
if ($u.Host -ne '127.0.0.1' -or $u.Port -ne 55438 -or $u.AbsolutePath -ne '/etravel') { throw 'Reset only runs against the local demo database.' }
$user = $u.UserInfo.Split(':')[0]
$env:PGPASSWORD = [uri]::UnescapeDataString($u.UserInfo.Split(':')[1])
$backup = ".local\backups\etravel-before-reset-$(Get-Date -Format yyyyMMdd-HHmmss).dump"
& "$pg\pg_dump.exe" -h 127.0.0.1 -p 55438 -U $user -d etravel -Fc -f $backup
if ($LASTEXITCODE) { throw 'Backup failed; nothing was changed.' }
Write-Host "Backup written: $backup"
& "$pg\pg_restore.exe" -h 127.0.0.1 -p 55438 -U $user -d etravel --clean --if-exists --no-owner .local\backups\demo-baseline-empty.dump
if ($LASTEXITCODE) { throw 'Restore of the empty baseline failed. Your backup is in ' + $backup }
node docs/demo/demo-seed.mjs