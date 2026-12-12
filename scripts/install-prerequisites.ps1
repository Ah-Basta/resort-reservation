$ErrorActionPreference = 'Stop'

function Stop-Install([string]$message) {
    throw "Installation stopped: $message"
}

function Install-WinGetPackage([string]$id, [switch]$interactive) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        Stop-Install 'WinGet is unavailable. Install or update App Installer from the Microsoft Store, then try again.'
    }

    Write-Host "Installing $id..."
    $arguments = @(
        'install', '--id', $id, '--exact', '--source', 'winget',
        '--accept-source-agreements', '--accept-package-agreements', '--force'
    )
    if ($interactive) {
        $arguments += '--interactive'
    }
    & winget @arguments
    if ($LASTEXITCODE -ne 0) {
        Stop-Install "WinGet could not install $id (exit code $LASTEXITCODE). Resolve the installer issue shown above and run this script again."
    }
}

function Get-MySqlBinDirectory {
    $mysqlCommand = Get-Command mysql -ErrorAction SilentlyContinue
    if ($mysqlCommand -and $mysqlCommand.Source) {
        return (Split-Path -Parent $mysqlCommand.Source)
    }

    $registryRoot = 'HKLM:\SOFTWARE\MySQL AB'
    if (Test-Path -LiteralPath $registryRoot) {
        foreach ($serverKey in (Get-ChildItem -LiteralPath $registryRoot | Where-Object { $_.PSChildName -like 'MySQL Server *' })) {
            $installRoot = (Get-ItemProperty -LiteralPath $serverKey.PSPath -Name Location -ErrorAction SilentlyContinue).Location
            if ($installRoot) {
                $binDirectory = Join-Path $installRoot 'bin'
                if (Test-Path -LiteralPath (Join-Path $binDirectory 'mysql.exe')) {
                    return $binDirectory
                }
            }
        }
    }

    $defaultBinDirectory = Join-Path $env:ProgramFiles 'MySQL\MySQL Server 8.4\bin'
    if (Test-Path -LiteralPath (Join-Path $defaultBinDirectory 'mysql.exe')) {
        return $defaultBinDirectory
    }

    return $null
}

$phpCommand = Get-Command php -ErrorAction SilentlyContinue
if (-not $phpCommand) {
    $installedPhp = Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages') -Filter php.exe -Recurse -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($installedPhp) {
        $phpCommand = $installedPhp
    }
}
if (-not $phpCommand) {
    $installedPhp = Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages') -Filter php.exe -Recurse -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($installedPhp) {
        $phpCommand = $installedPhp
        $env:Path = "$($installedPhp.DirectoryName);$env:Path"
    }
}
$phpExe = if ($phpCommand) {
    if ($phpCommand.PSObject.Properties['Source']) { $phpCommand.Source } else { $phpCommand.FullName }
} else { $null }
$phpReady = $false
if ($phpCommand) {
    & $phpExe -r 'exit(PHP_VERSION_ID >= 80000 ? 0 : 1);'
    $phpReady = $LASTEXITCODE -eq 0
}
if (-not $phpReady) {
    Install-WinGetPackage 'PHP.PHP.8.4'
}

$nodeReady = $false
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCommand) {
    $nodeVersion = (& node --version).Trim().TrimStart('v')
    $nodeMajor = 0
    $nodeReady = [int]::TryParse($nodeVersion.Split('.')[0], [ref]$nodeMajor) -and
        $nodeMajor -ge 18 -and (Get-Command npm -ErrorAction SilentlyContinue)
}
if (-not $nodeReady) {
    Install-WinGetPackage 'OpenJS.NodeJS.LTS'
}

$mysqlServices = @(Get-Service -Name 'MySQL*' -ErrorAction SilentlyContinue)
if ($mysqlServices.Count -eq 0 -and -not (Get-MySqlBinDirectory)) {
    Install-WinGetPackage 'Oracle.MySQL' -interactive
}

$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
    [Environment]::GetEnvironmentVariable('Path', 'User')

if (-not (Get-Command composer -ErrorAction SilentlyContinue)) {
    $composerSetup = Join-Path $env:TEMP 'Composer-Setup.exe'
    try {
        Write-Host 'Downloading the official Composer installer...'
        Invoke-WebRequest -Uri 'https://getcomposer.org/Composer-Setup.exe' -OutFile $composerSetup
        Write-Host 'Complete the Composer installer when it opens.'
        Start-Process -FilePath $composerSetup -Wait
    } finally {
        if (Test-Path -LiteralPath $composerSetup) {
            Remove-Item -LiteralPath $composerSetup
        }
    }
}

$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
    [Environment]::GetEnvironmentVariable('Path', 'User')
$phpCommand = Get-Command php -ErrorAction SilentlyContinue
if (-not $phpCommand) {
    Stop-Install 'PHP was installed, but this PowerShell window cannot find it. Close and reopen PowerShell, then run this script again.'
}

$phpExe = if ($phpCommand.Source) { $phpCommand.Source } else { $phpCommand.FullName }
& $phpExe -r 'exit(PHP_VERSION_ID >= 80000 ? 0 : 1);'
if ($LASTEXITCODE -ne 0) {
    Stop-Install 'PHP 8 or newer is required. Check which PHP installation is on PATH, then run this script again.'
}

. (Join-Path $PSScriptRoot 'enable-php-extension.ps1')
Enable-PHP-Extension 'pdo_mysql' $phpExe
Enable-PHP-Extension 'zip' $phpExe

$mysqlBinDirectory = Get-MySqlBinDirectory
if ($mysqlBinDirectory) {
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $userPathEntries = @($userPath -split ';' | Where-Object { $_ })
    $pathAlreadyContainsMysql = @($userPathEntries | Where-Object {
        $_.TrimEnd('\') -ieq $mysqlBinDirectory.TrimEnd('\')
    }).Count -gt 0
    if (-not $pathAlreadyContainsMysql) {
        [Environment]::SetEnvironmentVariable('Path', (($userPathEntries + $mysqlBinDirectory) -join ';'), 'User')
    }
    if (($env:Path -split ';' | Where-Object { $_.TrimEnd('\') -ieq $mysqlBinDirectory.TrimEnd('\') }).Count -eq 0) {
        $env:Path = "$env:Path;$mysqlBinDirectory"
    }
}

if (@(Get-Service -Name 'MySQL*' -ErrorAction SilentlyContinue).Count -eq 0 -and $mysqlBinDirectory) {
    $mysqlConfigurator = Join-Path $mysqlBinDirectory 'mysql_configurator.exe'
    if (Test-Path -LiteralPath $mysqlConfigurator) {
        Write-Host 'Complete MySQL Configurator to create the MySQL service and set the root password.'
        Start-Process -FilePath $mysqlConfigurator -Wait
    }
}

foreach ($commandName in @('composer', 'node', 'npm.cmd', 'mysql')) {
    if (-not (Get-Command $commandName -ErrorAction SilentlyContinue)) {
        Stop-Install "$commandName is not available in PATH. Close and reopen PowerShell, then run this script again."
    }
}

$installedNodeVersion = (& node --version).Trim().TrimStart('v')
$installedNodeMajor = 0
if (-not [int]::TryParse($installedNodeVersion.Split('.')[0], [ref]$installedNodeMajor) -or $installedNodeMajor -lt 18) {
    Stop-Install 'Node.js 18 or newer is required. Close and reopen PowerShell, then run this script again.'
}

if (@(Get-Service -Name 'MySQL*' -ErrorAction SilentlyContinue).Count -eq 0) {
    Stop-Install 'The MySQL Windows service was not found. Complete the MySQL Server installer, then run this script again.'
}

Write-Host ''
Write-Host 'Prerequisites are ready. Close and reopen PowerShell, then run .\scripts\setup-local.ps1.' -ForegroundColor Green
