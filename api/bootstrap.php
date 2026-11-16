<?php
declare(strict_types=1);

function load_local_environment(): void
{
    if (getenv('RESORT_ENV') === 'production') {
        return;
    }

    $environmentFile = dirname(__DIR__) . '/.env';
    if (!is_file($environmentFile) || !is_readable($environmentFile)) {
        return;
    }

    foreach (file($environmentFile, FILE_IGNORE_NEW_LINES) ?: [] as $line) {
        $line = trim($line);
        if ($line === '' || str_starts_with($line, '#')) {
            continue;
        }

        if (preg_match('/^([A-Z][A-Z0-9_]*)=(.*)$/', $line, $matches) !== 1) {
            continue;
        }

        $key = $matches[1];
        if (getenv($key) !== false) {
            continue;
        }

        $value = trim($matches[2]);
        if (
            strlen($value) >= 2
            && (($value[0] === '"' && str_ends_with($value, '"'))
                || ($value[0] === "'" && str_ends_with($value, "'")))
        ) {
            $value = substr($value, 1, -1);
        }

        putenv("{$key}={$value}");
    }
}

load_local_environment();

ini_set('session.use_strict_mode', '1');
ini_set('session.use_only_cookies', '1');
ini_set('session.cookie_httponly', '1');
ini_set('session.cookie_samesite', 'Lax');
ini_set('session.cookie_secure', getenv('RESORT_ENV') === 'production' ? '1' : '0');
ini_set('session.gc_maxlifetime', '1800');
session_set_cookie_params([
    'httponly' => true,
    'secure' => getenv('RESORT_ENV') === 'production'
        || (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'),
    'samesite' => 'Lax',
    'path' => '/',
]);
session_start();

function respond(int $status, array $payload): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    echo json_encode($payload, JSON_UNESCAPED_SLASHES);
    exit;
}

function request_data(): array
{
    $contentLength = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
    if ($contentLength > 16_384) {
        respond(413, ['error' => 'Request body is too large.']);
    }

    $contentType = strtolower(trim(explode(
        ';',
        $_SERVER['CONTENT_TYPE'] ?? ''
    )[0]));
    if ($contentType !== 'application/json') {
        respond(415, ['error' => 'Requests must use application/json.']);
    }

    $body = file_get_contents('php://input');
    $data = json_decode($body === false ? '' : $body);

    if (!$data instanceof stdClass) {
        respond(400, ['error' => 'Request body must be a JSON object.']);
    }

    return get_object_vars($data);
}

function database(): PDO
{
    static $pdo = null;

    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $dsn = getenv('RESORT_DB_DSN');
    $username = getenv('RESORT_DB_USER');
    $password = getenv('RESORT_DB_PASSWORD');

    if ($dsn === false || $username === false || $password === false) {
        if (PHP_SAPI === 'cli') {
            fwrite(
                STDERR,
                "Database connection is not configured. Set RESORT_DB_DSN, "
                    . "RESORT_DB_USER, and RESORT_DB_PASSWORD in .env or the environment.\n"
            );
            exit(1);
        }
        respond(503, ['error' => 'Database connection is not configured.']);
    }

    try {
        $pdo = new PDO($dsn, $username, $password, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
    } catch (PDOException $error) {
        error_log('Resort database connection failed: ' . $error->getMessage());
        respond(503, ['error' => 'Database is temporarily unavailable.']);
    }

    return $pdo;
}

function app_key(): string
{
    $key = getenv('RESORT_APP_KEY');

    if ($key === false || strlen($key) < 32) {
        respond(503, ['error' => 'Application security key is not configured.']);
    }

    return $key;
}

function csrf_token(): string
{
    if (!isset($_SESSION['csrf_token'])) {
        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    }

    return $_SESSION['csrf_token'];
}

function enforce_origin(): void
{
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';

    if ($origin === '') {
        return;
    }

    $allowed = array_filter(array_map(
        'trim',
        explode(',', getenv('RESORT_ALLOWED_ORIGINS') ?: 'http://localhost:5173,http://127.0.0.1:5173')
    ));

    if (in_array($origin, $allowed, true)) {
        return;
    }

    if (
        getenv('RESORT_ENV') === 'development'
        && $origin === 'https://postbox-unwrapped-impish.ngrok-free.dev'
    ) {
        return;
    }

    $originParts = parse_url($origin);
    $isLocalDevelopmentOrigin = getenv('RESORT_ENV') === 'development'
        && is_array($originParts)
        && ($originParts['scheme'] ?? null) === 'http'
        && in_array(
            strtolower($originParts['host'] ?? ''),
            ['localhost', '127.0.0.1', '::1'],
            true
        )
        && !isset($originParts['user'])
        && !isset($originParts['pass'])
        && !isset($originParts['path'])
        && !isset($originParts['query'])
        && !isset($originParts['fragment']);

    if (!$isLocalDevelopmentOrigin) {
        respond(403, ['error' => 'Request origin is not allowed.']);
    }
}

function enforce_transport(): void
{
    if (
        getenv('RESORT_ENV') === 'production'
        && (empty($_SERVER['HTTPS']) || $_SERVER['HTTPS'] === 'off')
    ) {
        respond(400, ['error' => 'HTTPS is required for this service.']);
    }
}

function require_csrf(): void
{
    enforce_transport();
    enforce_origin();
    $provided = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    $expected = $_SESSION['csrf_token'] ?? '';

    if ($provided === '' || $expected === '' || !hash_equals($expected, $provided)) {
        respond(403, ['error' => 'Security token expired. Refresh and try again.']);
    }
}

function current_user(): ?array
{
    return isset($_SESSION['user']) && is_array($_SESSION['user'])
        ? $_SESSION['user']
        : null;
}

function require_role(string ...$roles): array
{
    $user = current_user();

    if ($user === null || !in_array($user['role'], $roles, true)) {
        respond(401, ['error' => 'Sign in with an authorized account to continue.']);
    }

    $query = database()->prepare(
        "SELECT id, full_name, email, phone, role, account_status, must_change_password
         FROM users WHERE id = :id"
    );
    $query->execute(['id' => $user['id']]);
    $account = $query->fetch();

    if (
        $account === false
        || $account['account_status'] !== 'active'
        || !in_array($account['role'], $roles, true)
    ) {
        unset($_SESSION['user']);
        respond(401, ['error' => 'This account is no longer authorized. Sign in again.']);
    }

    $_SESSION['user'] = [
        'id' => (int) $account['id'],
        'full_name' => $account['full_name'],
        'email' => $account['email'],
        'phone' => $account['phone'],
        'role' => $account['role'],
        'must_change_password' => (bool) $account['must_change_password'],
    ];

    if ($account['must_change_password'] && !str_ends_with(
        parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/',
        '/auth/change-password'
    )) {
        respond(403, ['error' => 'Change your temporary password before continuing.']);
    }

    return $_SESSION['user'];
}

function public_user(array $user): array
{
    return [
        'id' => (int) $user['id'],
        'full_name' => $user['full_name'],
        'email' => $user['email'],
        'phone' => $user['phone'] ?? '',
        'role' => $user['role'],
        'must_change_password' => (bool) $user['must_change_password'],
    ];
}

function secure_hash(string $value): string
{
    return hash_hmac('sha256', $value, app_key());
}

function password_hash_bcrypt(string $password): string
{
    return password_hash($password, PASSWORD_BCRYPT, ['cost' => 12]);
}

function dummy_password_hash(): string
{
    return '$2y$12$MWapPvrLmDCwvALHQTmR1u7g2m9zrIK04TLyxNfUPl23J0nh/i5CW';
}

function valid_password(mixed $password): bool
{
    return is_string($password)
        && strlen($password) <= 72
        && mb_strlen($password) >= 12;
}

function valid_text(mixed $value, int $maxLength): bool
{
    return is_string($value)
        && trim($value) !== ''
        && mb_strlen(trim($value)) <= $maxLength;
}

function turnstile_site_key(): ?string
{
    $siteKey = getenv('TURNSTILE_SITE_KEY');
    $secretKey = getenv('TURNSTILE_SECRET_KEY');

    $hasSiteKey = $siteKey !== false && $siteKey !== '';
    $hasSecretKey = $secretKey !== false && $secretKey !== '';

    if ($hasSiteKey !== $hasSecretKey) {
        respond(503, ['error' => 'Turnstile configuration is incomplete. Configure both keys or neither.']);
    }

    return $hasSiteKey ? $siteKey : null;
}

function verify_turnstile_token(string $token, string $remoteIp): bool
{
    $secretKey = getenv('TURNSTILE_SECRET_KEY');
    if ($secretKey === false || $secretKey === '') {
        return false;
    }

    $payload = http_build_query([
        'secret' => $secretKey,
        'response' => $token,
        'remoteip' => $remoteIp,
    ]);
    $context = stream_context_create([
        'http' => [
            'method' => 'POST',
            'header' => "Content-Type: application/x-www-form-urlencoded\r\n",
            'content' => $payload,
            'timeout' => 5,
            'ignore_errors' => true,
        ],
    ]);

    set_error_handler(
        static function (int $severity, string $message): never {
            throw new ErrorException($message, 0, $severity);
        }
    );
    try {
        $response = file_get_contents(
            'https://challenges.cloudflare.com/turnstile/v0/siteverify',
            false,
            $context
        );
    } catch (ErrorException $error) {
        throw new RuntimeException('Turnstile verification service is unavailable.', 0, $error);
    } finally {
        restore_error_handler();
    }

    if (!is_string($response)) {
        throw new RuntimeException('Turnstile verification service returned no response.');
    }

    $verification = json_decode($response, true);
    if (!is_array($verification) || !array_key_exists('success', $verification)) {
        throw new RuntimeException('Turnstile verification service returned an invalid response.');
    }

    return $verification['success'] === true;
}
