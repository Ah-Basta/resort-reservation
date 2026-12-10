$ErrorActionPreference = 'Stop'
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
    [Environment]::GetEnvironmentVariable('Path', 'User')
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root

function Stop-Setup($message) {
    throw "Setup stopped: $message"
}

foreach ($commandName in @('php', 'composer', 'node', 'npm', 'mysql')) {
    if (-not (Get-Command $commandName -ErrorAction SilentlyContinue)) {
        Stop-Setup "$commandName is not installed or is not in PATH. Follow the Windows installation steps in README.md, then open a new PowerShell window."
    }
}

$phpVersion = & php -r 'exit(PHP_VERSION_ID >= 80000 ? 0 : 1);'
if ($LASTEXITCODE -ne 0) {
    Stop-Setup 'PHP 8 or newer is required.'
}

$phpCommand = Get-Command php -ErrorAction SilentlyContinue
. (Join-Path $PSScriptRoot 'enable-php-extension.ps1')
Enable-PHP-Extension 'pdo_mysql' $phpCommand.Source
Enable-PHP-Extension 'zip' $phpCommand.Source

$nodeVersionText = (& node --version).Trim().TrimStart('v')
$nodeMajorText = $nodeVersionText.Split('.')[0]
$nodeMajor = 0
if (-not [int]::TryParse($nodeMajorText, [ref]$nodeMajor) -or $nodeMajor -lt 18) {
    Stop-Setup 'Node.js 18+ is required. Install the current LTS version from https://nodejs.org/, then open a new PowerShell window.'
}

$mysqlServices = @(Get-Service -Name 'MySQL*' -ErrorAction SilentlyContinue)
if ($mysqlServices.Count -eq 0) {
    Stop-Setup 'The MySQL Windows service was not found. Install MySQL Server, then run setup again.'
}
$mysqlService = $mysqlServices | Where-Object { $_.Status -eq 'Running' } | Select-Object -First 1
if (-not $mysqlService) {
    $mysqlService = $mysqlServices | Select-Object -First 1
}

Write-Host 'Enter the first system administrator details.'
while ($true) {
    $adminName = (Read-Host 'Full name').Trim()
    $adminEmail = (Read-Host 'Email address').Trim()
    $adminPhone = (Read-Host 'Phone number, including country code (for example +639171234567)').Trim()
    $phoneDigits = $adminPhone -replace '[^0-9]', ''

    $validName = $adminName.Length -gt 0 -and $adminName.Length -le 150
    $validEmail = $adminEmail.Length -le 190 -and $adminEmail -match '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    $validPhone = $phoneDigits.Length -ge 7 -and $phoneDigits.Length -le 15

    if ($validName -and $validEmail -and $validPhone) {
        break
    }

    Write-Host 'Those details do not look valid. Please enter them again.' -ForegroundColor Yellow
}

Write-Host ''
Write-Host 'This setup will permanently delete and recreate the resort_reservation database.' -ForegroundColor Yellow
Write-Host 'All existing accounts, reservations, and other app data in that database will be lost.' -ForegroundColor Yellow
$confirmation = Read-Host 'Type RESET to continue'
if ($confirmation -cne 'RESET') {
    Stop-Setup 'No changes were made.'
}

Write-Host ''
Write-Host "Starting the MySQL service: $($mysqlService.Name)"
if ($mysqlService.Status -ne 'Running') {
    Start-Service -Name $mysqlService.Name
}
Set-Service -Name $mysqlService.Name -StartupType Automatic

Write-Host ''
Write-Host 'Installing project dependencies...'
& composer install --no-interaction
if ($LASTEXITCODE -ne 0) {
    Stop-Setup 'Composer could not install the PHP dependencies.'
}
& npm install
if ($LASTEXITCODE -ne 0) {
    Stop-Setup 'npm could not install the JavaScript dependencies.'
}

$dbPassword = (& php -r 'echo bin2hex(random_bytes(24));').Trim()
if ($LASTEXITCODE -ne 0 -or $dbPassword -notmatch '^[0-9a-f]{48}$') {
    Stop-Setup 'PHP could not generate the database password.'
}
$appKey = (& php -r 'echo bin2hex(random_bytes(32));').Trim()
if ($LASTEXITCODE -ne 0 -or $appKey -notmatch '^[0-9a-f]{64}$') {
    Stop-Setup 'PHP could not generate the app security key.'
}

$envPath = Join-Path $root '.env'
if (Test-Path $envPath) {
    $backupPath = "$envPath.backup.$(Get-Date -Format 'yyyyMMdd-HHmmss')"
    Copy-Item -LiteralPath $envPath -Destination $backupPath
    Write-Host "Saved your previous configuration as $([System.IO.Path]::GetFileName($backupPath))"
} else {
    Copy-Item -LiteralPath (Join-Path $root '.env.example') -Destination $envPath
}

function Set-EnvValue([string]$name, [string]$value) {
    $lines = @(Get-Content -LiteralPath $envPath)
    $pattern = '^' + [regex]::Escape($name) + '='
    $found = $false
    $updated = foreach ($line in $lines) {
        if ($line -match $pattern) {
            $found = $true
            "$name=$value"
        } else {
            $line
        }
    }
    if (-not $found) {
        $updated += "$name=$value"
    }
    [System.IO.File]::WriteAllLines(
        $envPath,
        [string[]]$updated,
        [System.Text.UTF8Encoding]::new($false)
    )
}

Set-EnvValue 'RESORT_ENV' 'development'
Set-EnvValue 'RESORT_DB_DSN' 'mysql:host=localhost;dbname=resort_reservation;charset=utf8mb4'
Set-EnvValue 'RESORT_DB_USER' 'resort_app'
Set-EnvValue 'RESORT_DB_PASSWORD' $dbPassword
Set-EnvValue 'RESORT_APP_KEY' $appKey

$env:RESORT_ENV = 'development'
$env:RESORT_DB_DSN = 'mysql:host=localhost;dbname=resort_reservation;charset=utf8mb4'
$env:RESORT_DB_USER = 'resort_app'
$env:RESORT_DB_PASSWORD = $dbPassword
$env:RESORT_APP_KEY = $appKey

$schema = [System.IO.File]::ReadAllText((Join-Path $root 'database/schema.sql'))
$seed = [System.IO.File]::ReadAllText((Join-Path $root 'database/seed.sql'))
$sql = @"
DROP DATABASE IF EXISTS resort_reservation;
CREATE DATABASE resort_reservation
    CHARACTER SET utf8mb4
    COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'resort_app'@'localhost' IDENTIFIED BY '$dbPassword';
ALTER USER 'resort_app'@'localhost' IDENTIFIED BY '$dbPassword';
GRANT SELECT, INSERT, UPDATE ON resort_reservation.* TO 'resort_app'@'localhost';
DROP USER IF EXISTS 'resort_app'@'127.0.0.1';
$schema
GRANT DELETE ON resort_reservation.account_identifier_blocks TO 'resort_app'@'localhost';
GRANT DELETE ON resort_reservation.accommodation_addons TO 'resort_app'@'localhost';
$seed
"@

Write-Host ''
Write-Host 'Creating the database. MySQL will ask for the MySQL administrator (root) password.'
$sql | & mysql --user=root --password
if ($LASTEXITCODE -ne 0) {
    Stop-Setup 'MySQL could not create the database. Review the MySQL error above, verify the administrator password, and try setup again.'
}

Write-Host ''
Write-Host 'Checking the app database connection...'
& php -r "require 'api/bootstrap.php'; echo 'Connected as ', database()->query('SELECT CURRENT_USER()')->fetchColumn(), PHP_EOL;"
if ($LASTEXITCODE -ne 0) {
    Stop-Setup 'The app could not log in to the database. Run this setup again; it will generate and save matching credentials.'
}

Write-Host ''
Write-Host 'Creating the system administrator...'
& php scripts/create-system-admin.php $adminName $adminEmail $adminPhone
if ($LASTEXITCODE -ne 0) {
    Stop-Setup 'The database is ready, but the system administrator could not be created. Check the details above and run setup again if needed.'
}

Write-Host ''
Write-Host 'Setup is complete. Start the website with: .\scripts\start-local.ps1' -ForegroundColor Green
