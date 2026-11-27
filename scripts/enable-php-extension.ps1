function Enable-PHP-Extension([string]$name, [string]$phpPath) {
    & $phpPath -r "exit(extension_loaded('$name') ? 0 : 1);"
    if ($LASTEXITCODE -eq 0) {
        return
    }

    $phpDirectory = Split-Path -Parent $phpPath
    $extensionDll = Join-Path $phpDirectory "ext\php_$name.dll"
    if (-not (Test-Path -LiteralPath $extensionDll)) {
        throw "PHP extension $name was not found at $extensionDll."
    }

    $phpIni = Join-Path $phpDirectory 'php.ini'
    $phpIniOutput = (& $phpPath --ini) -join "`n"
    if ($phpIniOutput -match 'Loaded Configuration File:\s*(.+)') {
        $loadedIni = $Matches[1].Trim()
        if ($loadedIni -ne '(none)' -and (Test-Path -LiteralPath $loadedIni)) {
            $phpIni = $loadedIni
        }
    }
    if (-not (Test-Path -LiteralPath $phpIni)) {
        $productionIni = Join-Path $phpDirectory 'php.ini-production'
        if (-not (Test-Path -LiteralPath $productionIni)) {
            throw "Could not find php.ini-production beside $phpPath."
        }
        Copy-Item -LiteralPath $productionIni -Destination $phpIni
    }

    $iniLines = @(Get-Content -LiteralPath $phpIni)
    $updates = @()
    if (-not ($iniLines -match '^\s*extension_dir\s*=')) {
        $extensionDirectory = (Join-Path $phpDirectory 'ext').Replace('\', '/')
        $updates += "extension_dir = `"$extensionDirectory`""
    }

    $extensionPattern = '^\s*extension\s*=\s*["'']?(php_)?' +
        [regex]::Escape($name) + '(\.dll)?["'']?\s*(;.*)?$'
    if (-not ($iniLines -match $extensionPattern)) {
        $updates += "extension=$name"
    }
    if ($updates.Count -gt 0) {
        Add-Content -LiteralPath $phpIni -Value ($updates -join "`n")
    }

    & $phpPath -r "exit(extension_loaded('$name') ? 0 : 1);"
    if ($LASTEXITCODE -ne 0) {
        throw "Could not enable PHP extension $name in $phpIni."
    }
}
