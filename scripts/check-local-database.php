<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    fwrite(STDERR, "This command can only run from the command line.\n");
    exit(1);
}

require dirname(__DIR__) . '/api/bootstrap.php';

$setupCommand = PHP_OS_FAMILY === 'Windows'
    ? '.\\scripts\\setup-local.ps1'
    : 'bash scripts/setup-local.sh';
$migrationCommand = PHP_OS_FAMILY === 'Windows'
    ? 'Get-Content .\\database\\login-security-activity-migration.sql | mysql --user=root --password'
    : 'sudo mysql --protocol=socket < database/login-security-activity-migration.sql';
$addonMigrationCommand = PHP_OS_FAMILY === 'Windows'
    ? 'Get-Content .\\database\\accommodation-addons-migration.sql | mysql --user=root --password'
    : 'sudo mysql --protocol=socket < database/accommodation-addons-migration.sql';
$teamMessageMigrationCommand = PHP_OS_FAMILY === 'Windows'
    ? 'Get-Content .\\database\\team-messages-migration.sql | mysql --user=root --password'
    : 'sudo mysql --protocol=socket < database/team-messages-migration.sql';

foreach (['RESORT_DB_DSN', 'RESORT_DB_USER', 'RESORT_DB_PASSWORD', 'RESORT_APP_KEY'] as $key) {
    $value = getenv($key);
    if (
        $value === false
        || trim($value) === ''
        || str_starts_with($value, 'replace-with-')
    ) {
        fwrite(
            STDERR,
            "Local app configuration is incomplete ({$key}). Run: {$setupCommand}\n"
        );
        exit(1);
    }
}

if (!extension_loaded('pdo_mysql')) {
    $installHint = PHP_OS_FAMILY === 'Windows'
        ? 'Enable pdo_mysql in php.ini.'
        : 'Install it with: sudo apt install php-mysql';
    fwrite(STDERR, "The PDO MySQL extension is missing. {$installHint}\n");
    exit(1);
}

try {
    $pdo = new PDO(
        (string) getenv('RESORT_DB_DSN'),
        (string) getenv('RESORT_DB_USER'),
        (string) getenv('RESORT_DB_PASSWORD'),
        [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]
    );
} catch (PDOException $error) {
    $driverErrorCode = (int) ($error->errorInfo[1] ?? 0);

    if ($driverErrorCode === 1049) {
        fwrite(
            STDERR,
            "The configured MySQL database does not exist. Create it with: {$setupCommand}\n"
                . "Setup replaces the database, so only run it if you intend to create or recreate it.\n"
        );
    } elseif ($driverErrorCode === 1045) {
        fwrite(
            STDERR,
            "MySQL rejected the app credentials. Check RESORT_DB_USER and RESORT_DB_PASSWORD in .env. "
                . "The database cannot be checked until the credentials are corrected. "
                . "For a new installation, run: {$setupCommand}\n"
        );
    } else {
        fwrite(STDERR, "Could not connect to MySQL: {$error->getMessage()}\n");
    }

    exit(1);
}

$usersTable = $pdo->query("SHOW TABLES LIKE 'users'")->fetchColumn();
if ($usersTable === false) {
    fwrite(
        STDERR,
        "The configured database exists, but its app tables are missing. "
            . "Create the app database with: {$setupCommand}\n"
            . "Setup replaces the database, so only run it if you intend to create or recreate it.\n"
    );
    exit(1);
}

$missingSignupSchema = [];
foreach ([
    'guest_registration_attempts',
    'account_identifier_blocks',
    'email_verifications',
] as $table) {
    if ($pdo->query("SHOW TABLES LIKE '{$table}'")->fetchColumn() === false) {
        $missingSignupSchema[] = "table {$table}";
    }
}
foreach (['email_verified_at', 'account_status'] as $column) {
    $definition = $pdo->query("SHOW COLUMNS FROM users LIKE '{$column}'")->fetch(PDO::FETCH_ASSOC);
    if ($definition === false) {
        $missingSignupSchema[] = "users.{$column}";
    } elseif (
        $column === 'account_status'
        && !str_contains((string) ($definition['Type'] ?? ''), 'pending_verification')
    ) {
        $missingSignupSchema[] = "users.account_status pending_verification value";
    }
}
if ($missingSignupSchema !== []) {
    fwrite(
        STDERR,
        "The configured database is missing sign-up schema: "
            . implode(', ', $missingSignupSchema) . ".\n"
            . "For a new installation, run: {$setupCommand}\n"
            . "Setup replaces the database. To keep existing data, back it up and apply only the "
            . "relevant migration(s): manager-account-controls-migration.sql updates account_status and adds "
            . "account_identifier_blocks; guest-registration-attempts-migration.sql adds "
            . "guest_registration_attempts; email-verification-migration.sql adds "
            . "users.email_verified_at and email_verifications. "
            . "Do not apply a migration that has already been applied.\n"
    );
    exit(1);
}

$securityTables = ['login_ip_lockouts'];
foreach ($securityTables as $table) {
    if ($pdo->query("SHOW TABLES LIKE '{$table}'")->fetchColumn() === false) {
        fwrite(
            STDERR,
            "The database needs the login activity and cooldown migration. "
                . "Apply it once with: {$migrationCommand}\n"
        );
        exit(1);
    }
}

foreach (['accommodation_addons', 'reservation_addons'] as $table) {
    if ($pdo->query("SHOW TABLES LIKE '{$table}'")->fetchColumn() === false) {
        fwrite(
            STDERR,
            "The database needs the accommodation add-ons migration. "
                . "Apply it once with: {$addonMigrationCommand}\n"
        );
        exit(1);
    }
}

foreach ([
    'discount_percent',
    'discount_amount',
    'refund_percent',
    'refund_amount',
    'refund_reason',
] as $column) {
    if ($pdo->query("SHOW COLUMNS FROM reservations LIKE '{$column}'")->fetchColumn() === false) {
        $adjustmentMigrationCommand = PHP_OS_FAMILY === 'Windows'
            ? 'Get-Content .\\database\\reservation-adjustments-migration.sql | mysql --user=root --password'
            : 'sudo mysql --protocol=socket < database/reservation-adjustments-migration.sql';
        fwrite(
            STDERR,
            "The database needs reservation discount and refund-calculation columns. "
                . "Apply the migration with: {$adjustmentMigrationCommand}\\n"
        );
        exit(1);
    }
}

if ($pdo->query("SHOW TABLES LIKE 'team_messages'")->fetchColumn() === false) {
    fwrite(
        STDERR,
        "The database needs the internal team-message migration. "
            . "Apply it once with: {$teamMessageMigrationCommand}\n"
    );
    exit(1);
}

foreach ([
    'login_attempts' => ['identity_label', 'ip_address', 'user_id'],
    'security_events' => ['ip_address'],
] as $table => $columns) {
    foreach ($columns as $column) {
        if ($pdo->query("SHOW COLUMNS FROM `{$table}` LIKE '{$column}'")->fetchColumn() === false) {
            fwrite(
                STDERR,
                "The database needs the login activity and cooldown migration. "
                    . "Apply it once with: {$migrationCommand}\n"
            );
            exit(1);
        }
    }
}
