<?php
declare(strict_types=1);

$root = dirname(__DIR__);
require $root . '/api/bootstrap.php';
require $root . '/api/email.php';

if (PHP_SAPI !== 'cli') {
    fwrite(STDERR, "This command can only run from the command line.\n");
    exit(1);
}

if ($argc !== 4) {
    fwrite(STDERR, "Usage: php scripts/create-system-admin.php \"Full Name\" email phone\n");
    exit(1);
}

$name = trim($argv[1]);
$email = strtolower(trim($argv[2]));
$phone = normalize_phone_identifier($argv[3]);

if (
    !valid_text($name, 150)
    || !filter_var($email, FILTER_VALIDATE_EMAIL)
    || strlen($email) > 190
    || $phone === null
) {
    fwrite(STDERR, "Provide a valid name, email address, and phone number.\n");
    exit(1);
}

$pdo = database();
$adminCount = (int) $pdo
    ->query("SELECT COUNT(*) FROM users WHERE role = 'system_admin'")
    ->fetchColumn();

if ($adminCount !== 0) {
    fwrite(STDERR, "A system administrator already exists. No account was created.\n");
    exit(1);
}

$temporaryPassword = bin2hex(random_bytes(18));
$insert = $pdo->prepare(
    "INSERT INTO users
        (full_name, email, phone, password_hash, role, account_status,
         must_change_password)
     VALUES
        (:name, :email, :phone, :password_hash, 'system_admin', 'active', 1)"
);
$insert->execute([
    'name' => $name,
    'email' => $email,
    'phone' => $phone,
    'password_hash' => password_hash_bcrypt($temporaryPassword),
]);

fwrite(STDOUT, "System administrator created. Sign in at #/system-admin and change this temporary password immediately.\n");
fwrite(STDOUT, "Temporary password (shown only once): {$temporaryPassword}\n");
