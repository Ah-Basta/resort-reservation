<?php
declare(strict_types=1);

require dirname(__DIR__) . '/api/bootstrap.php';

if (PHP_SAPI !== 'cli') {
    fwrite(STDERR, "This command can only run frpm the command line.\n");
    exit(1);
}

if (getenv('RESORT_ENV') !== 'development') {
    fwrite(
        STDERR,
        "Demo accounts can only be created when RESORT_ENV=development.\n"
    );
    exit(1);
    
}

$accounts = [
    [
        'full_name' => 'Demo Guest',
        'email' => 'demo.guest@example.test',
        'phone' => '+15550001001',
        'role' => 'guest',
        'email_verified' => true,
    ],
    [
        'full_name' => 'Demo Staff',
        'email' => 'demo.staff@example.test',
        'phone' => '+15550001002',
        'role' => 'staff',
        'email_verified' => false,
    ],
    [
        'full_name' => 'Demo Manager',
        'email' => 'demo.manager@example.test',
        'phone' => '+15550001003',
        'role' => 'manager',
        'email_verified' => false,
    ],
];

$pdo = database();
$check = $pdo->prepare(
    'SELECT id FROM users WHERE email = :email OR phone = :phone LIMIT 1'
);

foreach ($accounts as $account) {
    $check->execute([
        'email' => $account['email'],
        'phone' => $account['phone'],
    ]);
    if ($check->fetchColumn() !== false) {
        fwrite(
            STDERR,
            "A demo account email or phone is already in use. No accounts were created.\n"
        );
        exit(1);
    }
}

$passwords = [];
$insert = $pdo->prepare(
    'INSERT INTO users
        (full_name, email, phone, password_hash, role, email_verified_at,
         account_status, must_change_password)
     VALUES
        (:full_name, :email, :phone, :password_hash, :role,
         :email_verified_at, \'active\', 1)'
);

try {
    $pdo->beginTransaction();
    foreach ($accounts as $account) {
        $temporaryPassword = bin2hex(random_bytes(18));
        $passwords[$account['role']] = $temporaryPassword;
        $insert->execute([
            'full_name' => $account['full_name'],
            'email' => $account['email'],
            'phone' => $account['phone'],
            'password_hash' => password_hash_bcrypt($temporaryPassword),
            'role' => $account['role'],
            'email_verified_at' => $account['email_verified']
                ? date('Y-m-d H:i:s')
                : null,
        ]);
    }
    $pdo->commit();
} catch (Throwable $error) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $error;
}

fwrite(STDOUT, "Created local-only demo accounts. Change each password after first sign-in.\n");
foreach ($accounts as $account) {
    fwrite(
        STDOUT,
        strtoupper($account['role']) . "\n"
            . "  Email: {$account['email']}\n"
            . "  Temporary password (shown once): {$passwords[$account['role']]}\n"
    );
}
fwrite(STDOUT, "Demo guest is locally marked email-verified; no verification email was sent.\n");
