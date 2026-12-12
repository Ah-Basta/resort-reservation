$ErrorActionPreference = 'Stop'
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
    [Environment]::GetEnvironmentVariable('Path', 'User')
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root

$phpExe = $null
if (-not $phpExe) {
    foreach ($xamppPhp in @('C:\xampp\php\php.exe', 'C:\xampp_new1\php\php.exe')) {
        if (Test-Path -LiteralPath $xamppPhp) {
            $phpExe = $xamppPhp
            break
        }
    }
}
if (-not $phpExe) {
    $phpCommand = Get-Command php -ErrorAction SilentlyContinue
    $phpExe = if ($phpCommand) { $phpCommand.Source } else { $null }
}
if (-not $phpExe) {
    $phpExe = Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages') -Filter php.exe -Recurse -ErrorAction SilentlyContinue |
        Select-Object -First 1 -ExpandProperty FullName
}
$npmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $phpExe) {
    throw 'PHP is not installed or is not accessible. Run .\scripts\install-prerequisites.ps1 first.'
}
if (-not $npmCommand) {
    throw 'npm is not installed or is not in PATH. Run .\scripts\install-prerequisites.ps1 first.'
}
if (-not (Test-Path (Join-Path $root '.env'))) {
    throw 'App setup is not complete. Run: .\scripts\setup-local.ps1'
}
if (-not (Test-Path (Join-Path $root 'node_modules'))) {
    throw 'JavaScript dependencies are missing. Run: .\scripts\setup-local.ps1'
}

& $phpExe scripts/check-local-database.php
if ($LASTEXITCODE -ne 0) {
    throw 'Database check failed. See the message above.'
}

$api = Start-Process -FilePath $phpExe `
    -ArgumentList '-d upload_max_filesize=5M -d post_max_size=6M -S 127.0.0.1:8000 api/router.php' `
    -WorkingDirectory $root -NoNewWindow -PassThru

try {
    Start-Sleep -Seconds 1
    if ($api.HasExited) {
        throw 'The API server stopped unexpectedly. Check whether port 8000 is already in use.'
    }

    Write-Host 'The website is starting. Open http://localhost:5173 when Vite is ready.'
    & $npmCommand.Source run dev -- --host 127.0.0.1
    if ($LASTEXITCODE -ne 0) {
        throw 'The website server stopped with an error.'
    }
} finally {
    if (-not $api.HasExited) {
        Stop-Process -Id $api.Id -Force
    }
}
