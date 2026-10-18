<?php
declare(strict_types=1);

require __DIR__ . '/bootstrap.php';
require __DIR__ . '/login-risk.php';

header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$path = trim((string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH), '/');
$route = preg_replace('#^api/?#', '', $path);
enforce_transport();

if ($method === 'OPTIONS') {
    http_response_code(204);
    exit;
}

if ($method === 'GET' && $route === 'auth/session') {
    $user = current_user();
    respond(200, [
        'user' => $user === null ? null : public_user($user),
        'csrf_token' => csrf_token(),
        'sms_verification_configured' => false,
        'turnstile_site_key' => turnstile_site_key(),
    ]);
}

if ($method !== 'GET') {
    require_csrf();
}

try {
    if ($method === 'POST' && $route === 'auth/register') {
        request_data();
        respond(503, [
            'error' => 'Guest registration is unavailable until an SMS verification provider is configured. No account was created.',
            'code' => 'sms_not_configured',
        ]);
    }

    if ($method === 'POST' && $route === 'auth/login') {
        $input = request_data();
        $identityInput = $input['identity'] ?? null;
        $identity = is_string($identityInput)
            ? strtolower(trim($identityInput))
            : '';
        $password = $input['password'] ?? null;
        $expectedRole = $input['role'] ?? null;

        if (
            $identity === ''
            || !is_string($password)
            || strlen($password) > 72
            || !in_array($expectedRole, ['guest', 'staff', 'manager'], true)
        ) {
            respond(422, ['error' => 'Enter your email or phone, password, and account type.']);
        }

        $identityHash = secure_hash($identity);
        $ipHash = secure_hash((string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown'));
        $lookup = database()->prepare(
            'SELECT id, full_name, email, phone, password_hash, role,
                    account_status, must_change_password, phone_verified_at
             FROM users
             WHERE email = :email OR phone = :phone
             LIMIT 1'
        );
        $lookup->execute(['email' => $identity, 'phone' => $identity]);
        $user = $lookup->fetch();
        $deviceCookie = $_COOKIE['resort_device'] ?? '';
        $knownDevice = false;

        if (
            $user !== false
            && is_string($deviceCookie)
            && preg_match('/^[a-f0-9]{64}$/', $deviceCookie) === 1
        ) {
            $device = database()->prepare(
                'SELECT id FROM login_devices
                 WHERE user_id = :user_id
                   AND token_hash = :token_hash
                   AND revoked_at IS NULL
                   AND expires_at > CURRENT_TIMESTAMP
                 LIMIT 1'
            );
            $device->execute([
                'user_id' => $user['id'],
                'token_hash' => secure_hash($deviceCookie),
            ]);
            $knownDevice = $device->fetchColumn() !== false;
        }

        $ipHistory = database()->prepare(
            'SELECT COUNT(*) AS failures,
                    COUNT(DISTINCT identity_hash) AS identities
             FROM login_attempts
             WHERE ip_hash = :ip
               AND succeeded = 0
               AND attempted_at >= (CURRENT_TIMESTAMP - INTERVAL 15 MINUTE)'
        );
        $ipHistory->execute(['ip' => $ipHash]);
        $ipStats = $ipHistory->fetch();

        $identityHistory = database()->prepare(
            'SELECT COUNT(*) FROM login_attempts
             WHERE identity_hash = :identity
               AND succeeded = 0
               AND attempted_at >= (CURRENT_TIMESTAMP - INTERVAL 15 MINUTE)'
        );
        $identityHistory->execute(['identity' => $identityHash]);
        $identityFailures = (int) $identityHistory->fetchColumn();

        $userAgent = $_SERVER['HTTP_USER_AGENT'] ?? '';
        $suspiciousHeaders = (
            $userAgent === ''
            || strlen($userAgent) > 512
            || !isset($_SERVER['HTTP_ACCEPT'])
        ) ? 1 : 0;
        $risk = classify_login_risk(
            (int) ($ipStats['failures'] ?? 0),
            (int) ($ipStats['identities'] ?? 0),
            $identityFailures,
            $knownDevice,
            $suspiciousHeaders
        );

        if (
            $risk['decision'] === 'throttle'
            && $risk['alert']
        ) {
            $bucket = gmdate('YmdHi');
            $alertKey = secure_hash("login-spray:{$ipHash}:{$bucket}");
            $event = database()->prepare(
                "INSERT INTO security_events
                    (alert_key, severity, event_type, ip_hash, identity_hash, details)
                 VALUES
                    (:alert_key, 'high', 'credential_spray', :ip_hash,
                     :identity_hash, :details)
                 ON DUPLICATE KEY UPDATE
                    occurrences = occurrences + 1,
                    last_seen_at = CURRENT_TIMESTAMP"
            );
            $event->execute([
                'alert_key' => $alertKey,
                'ip_hash' => $ipHash,
                'identity_hash' => $identityHash,
                'details' => json_encode([
                    'failed_attempts' => (int) ($ipStats['failures'] ?? 0),
                    'distinct_identities' => (int) ($ipStats['identities'] ?? 0),
                    'identity_failures' => $identityFailures,
                    'risk_score' => $risk['score'],
                ], JSON_THROW_ON_ERROR),
            ]);
        }

        $captchaConfigured = turnstile_site_key() !== null;
        $captchaToken = $input['captcha_token'] ?? null;
        if (
            $risk['decision'] === 'throttle'
            && $captchaConfigured
            && is_string($captchaToken)
            && $captchaToken !== ''
        ) {
            try {
                if (verify_turnstile_token(
                    $captchaToken,
                    (string) ($_SERVER['REMOTE_ADDR'] ?? '')
                )) {
                    $risk['decision'] = 'allow';
                }
            } catch (RuntimeException $error) {
                error_log('Turnstile verification failed: ' . $error->getMessage());
                respond(503, [
                    'error' => 'The extra sign-in check is temporarily unavailable. Try again later.',
                ]);
            }
        }

        $record = database()->prepare(
            'INSERT INTO login_attempts
                (identity_hash, ip_hash, succeeded, decision, risk_score)
             VALUES (:identity, :ip, 0, :decision, :risk_score)'
        );

        if ($risk['decision'] !== 'allow') {
            $record->execute([
                'identity' => $identityHash,
                'ip' => $ipHash,
                'decision' => $risk['decision'],
                'risk_score' => $risk['score'],
            ]);

            if ($risk['decision'] === 'deny') {
                respond(401, ['error' => 'The sign-in details are not valid for that account type.']);
            }

            header('Retry-After: ' . $risk['retry_after']);
            respond(429, [
                'error' => $captchaConfigured
                    ? 'Complete the security check before trying to sign in again.'
                    : 'Sign-in is temporarily slowed while we check this request. Wait and try again.',
                'retry_after' => $risk['retry_after'],
                'extra_check_required' => $captchaConfigured,
            ]);
        }

        $passwordMatches = password_verify(
            $password,
            $user === false ? dummy_password_hash() : $user['password_hash']
        );
        $accepted = $passwordMatches
            && $user !== false
            && $user['account_status'] === 'active'
            && in_array($user['role'], ['guest', 'staff', 'manager'], true)
            && $user['role'] === $expectedRole;
        $accepted = $accepted
            && ($user['role'] !== 'guest' || $user['phone_verified_at'] !== null);

        $record->execute([
            'identity' => $identityHash,
            'ip' => $ipHash,
            'decision' => 'allow',
            'risk_score' => $risk['score'],
        ]);
        $attemptId = database()->lastInsertId();
        if ($accepted) {
            $markSuccess = database()->prepare(
                'UPDATE login_attempts SET succeeded = 1 WHERE id = :id'
            );
            $markSuccess->execute(['id' => $attemptId]);
        }

        if (!$accepted) {
            respond(401, ['error' => 'The sign-in details are not valid for that account type.']);
        }

        session_regenerate_id(true);
        unset($_SESSION['csrf_token']);
        $_SESSION['user'] = [
            'id' => (int) $user['id'],
            'full_name' => $user['full_name'],
            'email' => $user['email'],
            'role' => $user['role'],
            'must_change_password' => (bool) $user['must_change_password'],
        ];

        $lastLogin = database()->prepare(
            'UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = :id'
        );
        $lastLogin->execute(['id' => $user['id']]);

        if ($knownDevice && is_string($deviceCookie)) {
            $touchDevice = database()->prepare(
                'UPDATE login_devices
                 SET last_used_at = CURRENT_TIMESTAMP,
                     expires_at = DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 180 DAY)
                 WHERE user_id = :user_id AND token_hash = :token_hash'
            );
            $touchDevice->execute([
                'user_id' => $user['id'],
                'token_hash' => secure_hash($deviceCookie),
            ]);
        } else {
            $deviceCookie = bin2hex(random_bytes(32));
            $saveDevice = database()->prepare(
                'INSERT INTO login_devices (user_id, token_hash, expires_at)
                 VALUES (:user_id, :token_hash, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 180 DAY))'
            );
            $saveDevice->execute([
                'user_id' => $user['id'],
                'token_hash' => secure_hash($deviceCookie),
            ]);
        }
        setcookie('resort_device', $deviceCookie, [
            'expires' => time() + 180 * 24 * 60 * 60,
            'path' => '/',
            'secure' => getenv('RESORT_ENV') === 'production'
                || (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'),
            'httponly' => true,
            'samesite' => 'Lax',
        ]);

        respond(200, [
            'user' => public_user($_SESSION['user']),
            'csrf_token' => csrf_token(),
        ]);
    }

    if ($method === 'POST' && $route === 'auth/change-password') {
        $user = require_role('guest', 'staff', 'manager');
        $input = request_data();
        $currentPassword = $input['current_password'] ?? null;
        $newPassword = $input['new_password'] ?? null;

        if (
            !is_string($currentPassword)
            || strlen($currentPassword) > 72
            || !valid_password($newPassword)
        ) {
            respond(422, ['error' => 'Enter your current password and a new password of at least 12 characters.']);
        }

        $query = database()->prepare(
            'SELECT password_hash FROM users WHERE id = :id AND account_status = "active"'
        );
        $query->execute(['id' => $user['id']]);
        $storedHash = $query->fetchColumn();

        if (!is_string($storedHash) || !password_verify($currentPassword, $storedHash)) {
            respond(401, ['error' => 'The current password is incorrect.']);
        }

        $update = database()->prepare(
            'UPDATE users
             SET password_hash = :password_hash, must_change_password = 0
             WHERE id = :id'
        );
        $update->execute([
            'password_hash' => password_hash_bcrypt($newPassword),
            'id' => $user['id'],
        ]);
        $revokeDevices = database()->prepare(
            'UPDATE login_devices SET revoked_at = CURRENT_TIMESTAMP
             WHERE user_id = :user_id AND revoked_at IS NULL'
        );
        $revokeDevices->execute(['user_id' => $user['id']]);
        $_SESSION['user']['must_change_password'] = false;
        unset($_SESSION['csrf_token']);
        setcookie('resort_device', '', [
            'expires' => time() - 3600,
            'path' => '/',
            'secure' => getenv('RESORT_ENV') === 'production'
                || (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'),
            'httponly' => true,
            'samesite' => 'Lax',
        ]);

        respond(200, [
            'user' => public_user($_SESSION['user']),
            'csrf_token' => csrf_token(),
        ]);
    }

    if ($method === 'POST' && $route === 'auth/logout') {
        $_SESSION = [];
        if (ini_get('session.use_cookies')) {
            $parameters = session_get_cookie_params();
            setcookie(session_name(), '', [
                'expires' => time() - 42000,
                'path' => $parameters['path'],
                'domain' => $parameters['domain'],
                'secure' => $parameters['secure'],
                'httponly' => $parameters['httponly'],
                'samesite' => $parameters['samesite'],
            ]);
        }
        session_destroy();
        respond(200, ['ok' => true]);
    }

    if ($method === 'GET' && $route === 'manager/staff') {
        require_role('manager');
        $staff = database()->query(
            "SELECT id, full_name, email, phone, role, account_status, created_at
             FROM users WHERE role IN ('staff', 'manager') ORDER BY role, full_name"
        )->fetchAll();
        respond(200, ['staff' => $staff]);
    }

    if ($method === 'GET' && $route === 'manager/security-events') {
        require_role('manager');
        $events = database()->query(
            'SELECT severity, event_type, details, occurrences,
                    first_seen_at, last_seen_at
             FROM security_events
             WHERE last_seen_at >= (CURRENT_TIMESTAMP - INTERVAL 24 HOUR)
             ORDER BY last_seen_at DESC
             LIMIT 50'
        )->fetchAll();
        foreach ($events as &$event) {
            $event['details'] = json_decode($event['details'] ?? 'null', true);
        }
        unset($event);
        respond(200, ['events' => $events]);
    }

    if ($method === 'POST' && in_array($route, ['manager/staff', 'manager/managers'], true)) {
        $manager = require_role('manager');
        $newRole = $route === 'manager/managers' ? 'manager' : 'staff';
        $input = request_data();
        $nameInput = $input['full_name'] ?? null;
        $emailInput = $input['email'] ?? null;
        $phoneInput = $input['phone'] ?? null;

        if (
            !valid_text($nameInput, 150)
            || !is_string($emailInput)
            || !filter_var($emailInput, FILTER_VALIDATE_EMAIL)
            || strlen($emailInput) > 190
            || !valid_text($phoneInput, 30)
        ) {
            respond(422, ['error' => 'Enter a valid name, email address, and phone number.']);
        }

        $name = trim($nameInput);
        $email = strtolower(trim($emailInput));
        $phone = trim($phoneInput);
        $temporaryPassword = bin2hex(random_bytes(12));

        try {
            $insert = database()->prepare(
                "INSERT INTO users
                    (full_name, email, phone, password_hash, role,
                     account_status, must_change_password, created_by)
                 VALUES
                    (:name, :email, :phone, :password_hash, :role,
                     'active', 1, :created_by)"
            );
            $insert->execute([
                'name' => $name,
                'email' => $email,
                'phone' => $phone,
                'password_hash' => password_hash_bcrypt($temporaryPassword),
                'role' => $newRole,
                'created_by' => $manager['id'],
            ]);
        } catch (PDOException $error) {
            if ($error->getCode() === '23000') {
                respond(409, ['error' => 'An account already uses that email address or phone number.']);
            }
            throw $error;
        }

        respond(201, [
            'account' => [
                'id' => (int) database()->lastInsertId(),
                'full_name' => $name,
                'email' => $email,
                'phone' => $phone,
                'role' => $newRole,
                'account_status' => 'active',
            ],
            'temporary_password' => $temporaryPassword,
            'message' => 'Share this temporary password with the account holder using a secure channel. It is shown only once.',
        ]);
    }

    if ($method === 'POST' && preg_match('#^manager/staff/([1-9][0-9]*)/suspend$#', $route, $matches)) {
        $manager = require_role('manager');
        $input = request_data();
        if (($input['confirm'] ?? false) !== true) {
            respond(422, ['error' => 'Confirm the staff account suspension.']);
        }
        $suspend = database()->prepare(
            "UPDATE users SET account_status = 'suspended'
             WHERE id = :id AND role = 'staff'"
        );
        $suspend->execute(['id' => (int) $matches[1]]);

        if ($suspend->rowCount() !== 1) {
            respond(404, ['error' => 'Active staff account was not found.']);
        }

        respond(200, ['ok' => true, 'message' => 'Staff account suspended.']);
    }

    respond(404, ['error' => 'API endpoint not found.']);
} catch (Throwable $error) {
    error_log('Resort API request failed: ' . $error->getMessage());
    respond(500, ['error' => 'The request could not be completed. Check the server log.']);
}
