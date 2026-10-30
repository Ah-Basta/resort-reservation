<?php
declare(strict_types=1);

require __DIR__ . '/bootstrap.php';
require __DIR__ . '/login-risk.php';
require __DIR__ . '/email.php';

function record_manager_audit(
    PDO $pdo,
    int $managerId,
    string $action,
    string $entityType,
    ?int $entityId,
    array $details = []
): void {
    $log = $pdo->prepare(
        'INSERT INTO manager_audit_log
            (manager_id, action, entity_type, entity_id, details)
         VALUES (:manager_id, :action, :entity_type, :entity_id, :details)'
    );
    $log->execute([
        'manager_id' => $managerId,
        'action' => $action,
        'entity_type' => $entityType,
        'entity_id' => $entityId,
        'details' => json_encode($details, JSON_THROW_ON_ERROR),
    ]);
}

function parse_reservation_date(mixed $value): ?DateTimeImmutable
{
    if (!is_string($value)) {
        return null;
    }

    $date = DateTimeImmutable::createFromFormat('!Y-m-d', $value);
    $errors = DateTimeImmutable::getLastErrors();
    if (
        $date === false
        || ($errors !== false && ($errors['warning_count'] > 0 || $errors['error_count'] > 0))
        || $date->format('Y-m-d') !== $value
    ) {
        return null;
    }

    return $date;
}

function reservation_conflicts(array $reservations, string $start, string $end): bool
{
    foreach ($reservations as $reservation) {
        if ($reservation['start'] < $end && $reservation['end'] > $start) {
            return true;
        }
    }

    return false;
}

function can_manage_target_role(array $actor, string $targetRole): bool
{
    return $targetRole !== 'system_admin' || $actor['role'] === 'system_admin';
}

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
        'email_verification_enabled' => email_verification_enabled(),
        'email_verification_configured' => email_delivery_configured(),
        'turnstile_site_key' => turnstile_site_key(),
    ]);
}

if ($method !== 'GET') {
    require_csrf();
}

try {
    if ($method === 'GET' && $route === 'guest/accommodations') {
        $arrival = parse_reservation_date($_GET['arrival'] ?? null);
        $departure = parse_reservation_date($_GET['departure'] ?? null);
        $guestCount = filter_var(
            $_GET['guests'] ?? '1',
            FILTER_VALIDATE_INT,
            ['options' => ['min_range' => 1, 'max_range' => 100]]
        );
        if (
            $arrival === null
            || $departure === null
            || $arrival->format('Y-m-d') < date('Y-m-d')
            || $guestCount === false
            || $departure <= $arrival
        ) {
            respond(422, ['error' => 'Choose valid future dates and a valid guest count.']);
        }

        $start = $arrival->format('Y-m-d');
        $end = $departure->format('Y-m-d');
        $lookaheadEnd = $arrival->modify('+91 days')->format('Y-m-d');
        $accommodations = database()->query(
            "            SELECT a.id, a.name, a.description, a.capacity, a.price,
                   a.pricing_unit, t.name AS category,
                   image.image_path AS image
            FROM accommodations AS a
            JOIN accommodation_types AS t ON t.id = a.type_id AND t.active = 1
            LEFT JOIN accommodation_images AS image ON image.id = (
                SELECT first_image.id FROM accommodation_images AS first_image
                WHERE first_image.accommodation_id = a.id
                ORDER BY first_image.sort_order, first_image.id LIMIT 1
            )
             WHERE a.operational_status = 'active'
               AND a.is_public = 1
               AND a.capacity >= " . (int) $guestCount . "
             ORDER BY a.id"
        )->fetchAll();
        $reservations = database()->prepare(
            "SELECT accommodation_id,
                    DATE(starts_at) AS starts_on,
                    DATE(ends_at) AS ends_on
             FROM reservations
             WHERE status IN ('pending', 'confirmed')
               AND starts_at < :range_end
               AND ends_at > :range_start"
        );
        $reservations->execute([
            'range_end' => $lookaheadEnd . ' 00:00:00',
            'range_start' => $start . ' 00:00:00',
        ]);
        $busyByAccommodation = [];
        foreach ($reservations->fetchAll() as $reservation) {
            $busyByAccommodation[(int) $reservation['accommodation_id']][] = [
                'start' => $reservation['starts_on'],
                'end' => $reservation['ends_on'],
            ];
        }

        foreach ($accommodations as &$accommodation) {
            $accommodation['id'] = (int) $accommodation['id'];
            $accommodation['capacity'] = (int) $accommodation['capacity'];
            $accommodation['rate'] = (float) $accommodation['price'];
            unset($accommodation['price']);
            $accommodation['type'] = $accommodation['category'] === 'Lounge room'
                ? 'Spot'
                : 'Room';
            $accommodation['image'] = $accommodation['image'] ?: null;
            $busy = $busyByAccommodation[$accommodation['id']] ?? [];
            $stayEnd = $accommodation['type'] === 'Spot'
                ? $arrival->modify('+1 day')->format('Y-m-d')
                : $end;
            $accommodation['available'] = !reservation_conflicts($busy, $start, $stayEnd);
            $accommodation['next_opening'] = null;
            if (!$accommodation['available']) {
                for ($offset = 1; $offset <= 90; $offset++) {
                    $candidate = $arrival->modify("+{$offset} days");
                    $candidateStart = $candidate->format('Y-m-d');
                    $candidateEnd = $accommodation['type'] === 'Spot'
                        ? $candidate->modify('+1 day')->format('Y-m-d')
                        : $candidate->modify('+' . $arrival->diff($departure)->days . ' days')->format('Y-m-d');
                    $candidateBusy = reservation_conflicts(
                        $busy,
                        $candidateStart,
                        $candidateEnd
                    );
                    if (!$candidateBusy) {
                        $accommodation['next_opening'] = $candidateStart;
                        break;
                    }
                }
            }
        }
        unset($accommodation);

        respond(200, ['accommodations' => $accommodations]);
    }

    if ($method === 'GET' && $route === 'guest/reservations') {
        $guest = require_role('guest');
        $query = database()->prepare(
            'SELECT r.reference_code, r.starts_at, r.ends_at, r.guest_count,
                    r.total_price, r.status, a.name AS accommodation_name
             FROM reservations AS r
             JOIN accommodations AS a ON a.id = r.accommodation_id
             WHERE r.guest_id = :guest_id
             ORDER BY r.created_at DESC'
        );
        $query->execute(['guest_id' => $guest['id']]);
        respond(200, ['reservations' => $query->fetchAll()]);
    }

    if ($method === 'POST' && $route === 'guest/reservations') {
        $guest = require_role('guest');
        $input = request_data();
        $accommodationId = filter_var(
            $input['accommodation_id'] ?? null,
            FILTER_VALIDATE_INT,
            ['options' => ['min_range' => 1]]
        );
        $arrival = parse_reservation_date($input['arrival'] ?? null);
        $departure = parse_reservation_date($input['departure'] ?? null);
        $guestCount = filter_var(
            $input['guests'] ?? null,
            FILTER_VALIDATE_INT,
            ['options' => ['min_range' => 1, 'max_range' => 100]]
        );
        if (
            $accommodationId === false
            || $arrival === null
            || $departure === null
            || $guestCount === false
            || $arrival->format('Y-m-d') < date('Y-m-d')
            || $departure < $arrival
        ) {
            respond(422, ['error' => 'Choose valid dates, accommodation, and guest count.']);
        }

        $pdo = database();
        $pdo->beginTransaction();
        try {
            $lookup = $pdo->prepare(
                'SELECT a.id, a.name, a.capacity, a.price, a.pricing_unit
                 FROM accommodations AS a
                 WHERE a.id = :id
                   AND a.operational_status = \'active\'
                   AND a.is_public = 1
                 FOR UPDATE'
            );
            $lookup->execute(['id' => $accommodationId]);
            $accommodation = $lookup->fetch();
            if ($accommodation === false) {
                $pdo->rollBack();
                respond(404, ['error' => 'This accommodation is no longer available for booking.']);
            }
            if ((int) $guestCount > (int) $accommodation['capacity']) {
                $pdo->rollBack();
                respond(422, ['error' => 'The guest count exceeds this accommodation’s capacity.']);
            }

            $start = $arrival->format('Y-m-d');
            $end = $departure->format('Y-m-d');
            if (
                $accommodation['pricing_unit'] === 'day'
                && $departure->format('Y-m-d') === $arrival->format('Y-m-d')
            ) {
                $end = $arrival->modify('+1 day')->format('Y-m-d');
            }
            if ($end <= $start) {
                $pdo->rollBack();
                respond(422, ['error' => 'Check-out must be after check-in.']);
            }
            if (!in_array($accommodation['pricing_unit'], ['day', 'night'], true)) {
                $pdo->rollBack();
                respond(409, ['error' => 'This accommodation is not configured for online booking.']);
            }

            $conflict = $pdo->prepare(
                "SELECT id FROM reservations
                 WHERE accommodation_id = :accommodation_id
                   AND status IN ('pending', 'confirmed')
                   AND starts_at < :ends_at
                   AND ends_at > :starts_at
                 LIMIT 1"
            );
            $conflict->execute([
                'accommodation_id' => $accommodationId,
                'starts_at' => $start . ' 00:00:00',
                'ends_at' => $end . ' 00:00:00',
            ]);
            if ($conflict->fetchColumn() !== false) {
                $pdo->rollBack();
                respond(409, ['error' => 'This accommodation was just booked for those dates. Choose different dates.']);
            }

            $units = $arrival->diff(new DateTimeImmutable($end))->days;
            $unitPrice = (float) $accommodation['price'];
            $totalPrice = number_format($unitPrice * $units, 2, '.', '');
            $reference = 'RR' . strtoupper(bin2hex(random_bytes(6)));
            $create = $pdo->prepare(
                "INSERT INTO reservations
                    (reference_code, guest_id, accommodation_id, starts_at, ends_at,
                     guest_count, unit_price, pricing_unit, total_price, status)
                 VALUES
                    (:reference, :guest_id, :accommodation_id, :starts_at, :ends_at,
                     :guest_count, :unit_price, :pricing_unit, :total_price, 'confirmed')"
            );
            $create->execute([
                'reference' => $reference,
                'guest_id' => $guest['id'],
                'accommodation_id' => $accommodationId,
                'starts_at' => $start . ' 00:00:00',
                'ends_at' => $end . ' 00:00:00',
                'guest_count' => $guestCount,
                'unit_price' => $unitPrice,
                'pricing_unit' => $accommodation['pricing_unit'],
                'total_price' => $totalPrice,
            ]);
            $reservationId = (int) $pdo->lastInsertId();
            $history = $pdo->prepare(
                "INSERT INTO reservation_history
                    (reservation_id, performed_by, action, new_values)
                 VALUES (:reservation_id, :guest_id, 'created', :new_values)"
            );
            $history->execute([
                'reservation_id' => $reservationId,
                'guest_id' => $guest['id'],
                'new_values' => json_encode([
                    'reference_code' => $reference,
                    'status' => 'confirmed',
                ], JSON_THROW_ON_ERROR),
            ]);
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }

        respond(201, [
            'reservation' => [
                'reference_code' => $reference,
                'accommodation_name' => $accommodation['name'],
                'starts_at' => $start,
                'ends_at' => $end,
                'guest_count' => (int) $guestCount,
                'total_price' => $totalPrice,
                'status' => 'confirmed',
            ],
            'message' => 'Your reservation is confirmed. No payment has been collected.',
        ]);
    }

    if ($method === 'POST' && $route === 'auth/register') {
        $input = request_data();
        $firstNameInput = $input['first_name'] ?? null;
        $lastNameInput = $input['last_name'] ?? null;
        $firstName = is_string($firstNameInput) ? trim($firstNameInput) : '';
        $lastName = is_string($lastNameInput) ? trim($lastNameInput) : '';
        $name = trim($firstName . ' ' . $lastName);
        $email = strtolower(trim(is_string($input['email'] ?? null) ? $input['email'] : ''));
        $phoneInput = trim(is_string($input['phone'] ?? null) ? $input['phone'] : '');
        $phone = normalize_phone_identifier($phoneInput);
        $password = $input['password'] ?? null;

        if (
            !valid_text($firstName, 75)
            || !valid_text($lastName, 75)
            || !is_string($email)
            || !filter_var($email, FILTER_VALIDATE_EMAIL)
            || strlen($email) > 190
            || !valid_text($phoneInput, 30)
            || $phone === null
            || !valid_password($password)
        ) {
            respond(422, [
                'error' => 'Enter your name, a valid email address, contact phone, and a password of at least 12 characters.',
            ]);
        }

        $verificationEnabled = email_verification_enabled();
        if ($verificationEnabled && !email_delivery_configured()) {
            respond(503, [
                'error' => 'Email verification is not configured. No account was created.',
                'code' => 'email_not_configured',
            ]);
        }

        $pdo = database();
        $requestIpHash = $verificationEnabled
            ? enforce_email_verification_ip_limit($pdo)
            : secure_hash((string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown'));
        $registrationLimit = $pdo->prepare(
            'SELECT COUNT(*) FROM guest_registration_attempts
             WHERE ip_hash = :ip_hash
               AND created_at >= (CURRENT_TIMESTAMP - INTERVAL 1 HOUR)'
        );
        $registrationLimit->execute(['ip_hash' => $requestIpHash]);
        if ((int) $registrationLimit->fetchColumn() >= 10) {
            header('Retry-After: 3600');
            respond(429, ['error' => 'Too many sign-up attempts. Try again later.']);
        }
        $recordRegistrationAttempt = $pdo->prepare(
            'INSERT INTO guest_registration_attempts (ip_hash) VALUES (:ip_hash)'
        );
        $recordRegistrationAttempt->execute(['ip_hash' => $requestIpHash]);
        $existing = $pdo->prepare(
            'SELECT id FROM users WHERE email = :email OR phone = :phone LIMIT 1'
        );
        $existing->execute(['email' => $email, 'phone' => $phone]);
        $blocked = $pdo->prepare(
            'SELECT id FROM account_identifier_blocks
             WHERE (identifier_type = \'email\' AND identifier_value = :email)
                OR (identifier_type = \'phone\' AND identifier_value = :phone)
             LIMIT 1'
        );
        $blocked->execute(['email' => $email, 'phone' => $phone]);
        if ($existing->fetchColumn() !== false || $blocked->fetchColumn() !== false) {
            respond(409, [
                'error' => 'An account cannot be created with those details. Check the email and phone or contact the resort.',
            ]);
        }

        $code = $verificationEnabled ? generate_email_verification_code() : null;
        try {
            $pdo->beginTransaction();
            $createUser = $pdo->prepare(
                "INSERT INTO users
                    (full_name, email, phone, password_hash, role,
                     email_verified_at, account_status)
                 VALUES
                    (:name, :email, :phone, :password_hash, 'guest', NULL,
                     :account_status)"
            );
            $createUser->execute([
                'name' => $name,
                'email' => $email,
                'phone' => $phone,
                'password_hash' => password_hash_bcrypt($password),
                'account_status' => $verificationEnabled
                    ? 'pending_verification'
                    : 'active',
            ]);
            $userId = (int) $pdo->lastInsertId();
            if ($verificationEnabled && $code !== null) {
                $createCode = $pdo->prepare(
                    'INSERT INTO email_verifications
                        (user_id, verification_hash, request_ip_hash, expires_at)
                     VALUES
                        (:user_id, :verification_hash, :request_ip_hash,
                         DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 15 MINUTE))'
                );
                $createCode->execute([
                    'user_id' => $userId,
                    'verification_hash' => password_hash($code, PASSWORD_DEFAULT),
                    'request_ip_hash' => $requestIpHash,
                ]);
            }
            $pdo->commit();
        } catch (PDOException $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            if ($error->getCode() === '23000') {
                respond(409, [
                    'error' => 'An account already uses that email address or phone. Sign in or request a verification code.',
                ]);
            }
            throw $error;
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }

        if ($verificationEnabled && $code !== null) {
            try {
                send_email_verification($email, $name, $code);
            } catch (Throwable $error) {
                error_log('Guest verification email delivery failed: ' . $error->getMessage());
                respond(503, [
                    'error' => 'Your account was saved, but the verification email could not be sent. Check the email settings and request a new code.',
                    'code' => 'email_delivery_failed',
                ]);
            }

            respond(201, [
                'verification_required' => true,
                'message' => 'A six-digit verification code was sent to your email address. It expires in 15 minutes.',
            ]);
        }

        respond(201, [
            'verification_required' => false,
            'message' => 'Your guest account was created. You can now sign in.',
        ]);
    }

    if ($method === 'POST' && $route === 'auth/resend-verification') {
        if (!email_verification_enabled()) {
            respond(409, ['error' => 'Email verification is currently disabled. You can sign in without a verification code.']);
        }
        $input = request_data();
        $emailInput = $input['email'] ?? null;
        if (
            !is_string($emailInput)
            || !filter_var(trim($emailInput), FILTER_VALIDATE_EMAIL)
            || strlen(trim($emailInput)) > 190
        ) {
            respond(422, ['error' => 'Enter a valid email address.']);
        }
        if (!email_delivery_configured()) {
            respond(503, ['error' => 'Email verification is not configured.']);
        }

        $pdo = database();
        $requestIpHash = enforce_email_verification_ip_limit($pdo);
        $email = strtolower(trim($emailInput));
        $lookup = database()->prepare(
            "SELECT id, full_name, email FROM users
             WHERE email = :email
               AND role = 'guest'
               AND email_verified_at IS NULL
               AND account_status IN ('active', 'pending_verification')
             LIMIT 1"
        );
        $lookup->execute(['email' => $email]);
        $user = $lookup->fetch();
        if ($user === false) {
            respond(200, [
                'message' => 'If an unverified guest account uses that email, a new code has been sent.',
            ]);
        }

        $rateLimit = $pdo->prepare(
            'SELECT COUNT(*) AS sent_last_hour,
                    SUM(created_at >= (CURRENT_TIMESTAMP - INTERVAL 1 MINUTE)) AS sent_last_minute
             FROM email_verifications
             WHERE user_id = :user_id
               AND created_at >= (CURRENT_TIMESTAMP - INTERVAL 1 HOUR)'
        );
        $rateLimit->execute(['user_id' => $user['id']]);
        $usage = $rateLimit->fetch();
        if ((int) ($usage['sent_last_minute'] ?? 0) > 0) {
            header('Retry-After: 60');
            respond(429, ['error' => 'Wait one minute before requesting another verification code.']);
        }
        if ((int) ($usage['sent_last_hour'] ?? 0) >= 5) {
            header('Retry-After: 3600');
            respond(429, ['error' => 'Too many verification emails were requested. Try again later.']);
        }

        $code = generate_email_verification_code();
        $pdo->beginTransaction();
        try {
            $expireOldCodes = $pdo->prepare(
                'UPDATE email_verifications
                 SET expires_at = CURRENT_TIMESTAMP
                 WHERE user_id = :user_id AND verified_at IS NULL'
            );
            $expireOldCodes->execute(['user_id' => $user['id']]);
            $createCode = $pdo->prepare(
                'INSERT INTO email_verifications
                    (user_id, verification_hash, request_ip_hash, expires_at)
                 VALUES
                    (:user_id, :verification_hash, :request_ip_hash,
                     DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 15 MINUTE))'
            );
            $createCode->execute([
                'user_id' => $user['id'],
                'verification_hash' => password_hash($code, PASSWORD_DEFAULT),
                'request_ip_hash' => $requestIpHash,
            ]);
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }

        try {
            send_email_verification($user['email'], $user['full_name'], $code);
        } catch (Throwable $error) {
            error_log('Guest verification email delivery failed: ' . $error->getMessage());
            respond(503, [
                'error' => 'The verification email could not be sent. Check the email settings and try again later.',
                'code' => 'email_delivery_failed',
            ]);
        }
        respond(200, [
            'message' => 'If an unverified guest account uses that email, a new code has been sent.',
        ]);
    }

    if ($method === 'POST' && $route === 'auth/verify-email') {
        if (!email_verification_enabled()) {
            respond(409, ['error' => 'Email verification is currently disabled. You can sign in without a verification code.']);
        }
        $input = request_data();
        $emailInput = $input['email'] ?? null;
        $code = $input['code'] ?? null;
        if (
            !is_string($emailInput)
            || !filter_var(trim($emailInput), FILTER_VALIDATE_EMAIL)
            || !is_string($code)
            || preg_match('/^[0-9]{6}$/', $code) !== 1
        ) {
            respond(422, ['error' => 'Enter your email address and the six-digit verification code.']);
        }

        $userLookup = database()->prepare(
            "SELECT id FROM users
             WHERE email = :email
               AND role = 'guest'
               AND email_verified_at IS NULL
               AND account_status IN ('active', 'pending_verification')
             LIMIT 1"
        );
        $userLookup->execute(['email' => strtolower(trim($emailInput))]);
        $userId = $userLookup->fetchColumn();
        if ($userId === false) {
            respond(422, ['error' => 'That verification code is invalid or expired.']);
        }

        $pdo = database();
        $pdo->beginTransaction();
        try {
            $codeLookup = $pdo->prepare(
                'SELECT id, verification_hash, attempts
                 FROM email_verifications
                 WHERE user_id = :user_id
                   AND verified_at IS NULL
                   AND expires_at > CURRENT_TIMESTAMP
                   AND attempts < 5
                 ORDER BY created_at DESC
                 LIMIT 1
                 FOR UPDATE'
            );
            $codeLookup->execute(['user_id' => $userId]);
            $verification = $codeLookup->fetch();
            if (
                $verification === false
                || !password_verify($code, $verification['verification_hash'])
            ) {
                if ($verification !== false) {
                    $recordAttempt = $pdo->prepare(
                        'UPDATE email_verifications SET attempts = attempts + 1 WHERE id = :id'
                    );
                    $recordAttempt->execute(['id' => $verification['id']]);
                }
                $pdo->commit();
                respond(422, ['error' => 'That verification code is invalid or expired.']);
            }

            $markVerified = $pdo->prepare(
                "UPDATE users
                 SET email_verified_at = CURRENT_TIMESTAMP,
                     account_status = 'active'
                 WHERE id = :id
                   AND role = 'guest'
                   AND email_verified_at IS NULL
                   AND account_status IN ('active', 'pending_verification')"
            );
            $markVerified->execute(['id' => $userId]);
            if ($markVerified->rowCount() !== 1) {
                $pdo->rollBack();
                respond(422, ['error' => 'That verification code is invalid or expired.']);
            }
            $markCodeUsed = $pdo->prepare(
                'UPDATE email_verifications
                 SET verified_at = CURRENT_TIMESTAMP
                 WHERE id = :id AND verified_at IS NULL'
            );
            $markCodeUsed->execute(['id' => $verification['id']]);
            if ($markCodeUsed->rowCount() !== 1) {
                $pdo->rollBack();
                respond(422, ['error' => 'That verification code is invalid or expired.']);
            }
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }

        respond(200, [
            'message' => 'Your email is verified. You can now sign in to your guest account.',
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
            || !in_array($expectedRole, ['any', 'guest', 'staff', 'manager', 'system_admin'], true)
        ) {
            respond(422, ['error' => 'Enter your email or phone and password.']);
        }

        $identityHash = secure_hash($identity);
        $ipHash = secure_hash((string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown'));
        $lookup = database()->prepare(
            'SELECT id, full_name, email, phone, password_hash, role,
                    account_status, must_change_password, email_verified_at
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
                respond(401, ['error' => 'The sign-in details are not valid.']);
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
            && in_array($user['role'], ['guest', 'staff', 'manager', 'system_admin'], true)
            && ($expectedRole === 'any' || $user['role'] === $expectedRole);
        $accepted = $accepted
            && (
                $user['role'] !== 'guest'
                || !email_verification_enabled()
                || $user['email_verified_at'] !== null
            );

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
            respond(401, ['error' => 'The sign-in details are not valid.']);
        }

        session_regenerate_id(true);
        unset($_SESSION['csrf_token']);
        $_SESSION['user'] = [
            'id' => (int) $user['id'],
            'full_name' => $user['full_name'],
            'email' => $user['email'],
            'phone' => $user['phone'],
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

    if ($method === 'POST' && $route === 'auth/update-profile') {
        $user = require_role('guest');
        $input = request_data();
        $firstNameInput = $input['first_name'] ?? null;
        $lastNameInput = $input['last_name'] ?? '';
        $phoneInput = $input['phone'] ?? null;
        $firstName = is_string($firstNameInput) ? trim($firstNameInput) : '';
        $lastName = is_string($lastNameInput) ? trim($lastNameInput) : '';
        $phoneInput = is_string($phoneInput) ? trim($phoneInput) : '';
        $phone = normalize_phone_identifier($phoneInput);
        $name = trim($firstName . ' ' . $lastName);

        if (
            !valid_text($firstName, 75)
            || ($lastName !== '' && !valid_text($lastName, 75))
            || mb_strlen($name) > 150
            || !valid_text($phoneInput, 30)
            || $phone === null
        ) {
            respond(422, ['error' => 'Enter a valid first name, optional last name, and phone number.']);
        }

        $pdo = database();
        $blocked = $pdo->prepare(
            'SELECT id FROM account_identifier_blocks
             WHERE identifier_type = \'phone\' AND identifier_value = :phone
             LIMIT 1'
        );
        $blocked->execute(['phone' => $phone]);
        if ($blocked->fetchColumn() !== false) {
            respond(409, ['error' => 'That phone number is blocked from use.']);
        }

        try {
            $update = $pdo->prepare(
                'UPDATE users
                 SET full_name = :name, phone = :phone
                 WHERE id = :id AND role = \'guest\' AND account_status = \'active\''
            );
            $update->execute([
                'name' => $name,
                'phone' => $phone,
                'id' => $user['id'],
            ]);
        } catch (PDOException $error) {
            if ($error->getCode() === '23000') {
                respond(409, ['error' => 'That phone number is already used by another account.']);
            }
            throw $error;
        }

        $_SESSION['user']['full_name'] = $name;
        $_SESSION['user']['phone'] = $phone;
        respond(200, [
            'user' => public_user($_SESSION['user']),
            'message' => 'Your personal information has been updated.',
        ]);
    }

    if ($method === 'POST' && $route === 'auth/change-password') {
        $user = require_role('guest', 'staff', 'manager', 'system_admin');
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

    if ($method === 'GET' && $route === 'manager/accounts') {
        require_role('manager', 'system_admin');
        $accounts = database()->query(
            'SELECT id, full_name, email, phone, role, account_status,
                    created_at, last_login_at
             FROM users
             WHERE account_status != \'deleted\'
             ORDER BY role, full_name'
        )->fetchAll();
        respond(200, ['accounts' => $accounts]);
    }

    if ($method === 'GET' && $route === 'manager/dashboard') {
        require_role('manager', 'system_admin');
        $reservations = database()->query(
            'SELECT r.reference_code, guest.full_name AS guest_name,
                    accommodation.id AS accommodation_id,
                    accommodation.name AS accommodation_name,
                    r.starts_at, r.ends_at, r.guest_count, r.status,
                    r.created_at, r.cancelled_at
             FROM reservations AS r
             JOIN users AS guest ON guest.id = r.guest_id
             JOIN accommodations AS accommodation
               ON accommodation.id = r.accommodation_id
             ORDER BY r.created_at DESC'
        )->fetchAll();
        $accommodations = database()->query(
            'SELECT accommodation.id, accommodation.type_id,
                    accommodation.name, accommodation.description,
                    accommodation.capacity, accommodation.price,
                    accommodation.pricing_unit, accommodation.is_public,
                    accommodation.operational_status, type.name AS category,
                    image.image_path AS image
             FROM accommodations AS accommodation
             JOIN accommodation_types AS type
               ON type.id = accommodation.type_id
             LEFT JOIN accommodation_images AS image ON image.id = (
                SELECT first_image.id
                FROM accommodation_images AS first_image
                WHERE first_image.accommodation_id = accommodation.id
                ORDER BY first_image.sort_order, first_image.id
                LIMIT 1
             )
             ORDER BY accommodation.name'
        )->fetchAll();
        $categories = database()->query(
            'SELECT id, name
             FROM accommodation_types
             WHERE active = 1
             ORDER BY name'
        )->fetchAll();
        respond(200, [
            'reservations' => $reservations,
            'accommodations' => $accommodations,
            'categories' => $categories,
        ]);
    }

    if ($method === 'POST' && $route === 'manager/accommodations') {
        $manager = require_role('manager', 'system_admin');
        $input = request_data();
        if (($input['confirm'] ?? false) !== true) {
            respond(422, ['error' => 'Confirm creation of this accommodation.']);
        }

        $nameInput = $input['name'] ?? null;
        $descriptionInput = $input['description'] ?? '';
        $capacity = filter_var(
            $input['capacity'] ?? null,
            FILTER_VALIDATE_INT,
            ['options' => ['min_range' => 1, 'max_range' => 100]]
        );
        $typeId = filter_var(
            $input['type_id'] ?? null,
            FILTER_VALIDATE_INT,
            ['options' => ['min_range' => 1]]
        );
        $priceInput = $input['price'] ?? null;
        $pricingUnit = $input['pricing_unit'] ?? null;
        $isPublic = $input['is_public'] ?? null;

        if (
            !valid_text($nameInput, 150)
            || !is_string($descriptionInput)
            || mb_strlen(trim($descriptionInput)) > 5000
            || $capacity === false
            || $typeId === false
            || !is_numeric($priceInput)
            || !is_finite((float) $priceInput)
            || (float) $priceInput < 0
            || (float) $priceInput > 99999999.99
            || !in_array($pricingUnit, ['day', 'night'], true)
            || !is_bool($isPublic)
        ) {
            respond(422, ['error' => 'Enter a name, category, capacity from 1 to 100, valid price, billing unit, and visibility.']);
        }

        $pdo = database();
        $category = $pdo->prepare(
            'SELECT id, name FROM accommodation_types
             WHERE id = :id AND active = 1'
        );
        $category->execute(['id' => $typeId]);
        $categoryRow = $category->fetch();
        if ($categoryRow === false) {
            respond(422, ['error' => 'Choose an active accommodation category.']);
        }

        $name = trim($nameInput);
        $description = trim($descriptionInput);
        $price = number_format((float) $priceInput, 2, '.', '');
        $pdo->beginTransaction();
        try {
            $duplicate = $pdo->prepare(
                'SELECT id FROM accommodations WHERE name = :name LIMIT 1 FOR UPDATE'
            );
            $duplicate->execute(['name' => $name]);
            if ($duplicate->fetchColumn() !== false) {
                $pdo->rollBack();
                respond(409, ['error' => 'An accommodation already uses that name.']);
            }
            $create = $pdo->prepare(
                "INSERT INTO accommodations
                    (type_id, name, description, capacity, price, pricing_unit,
                     operational_status, is_public)
                 VALUES
                    (:type_id, :name, :description, :capacity, :price, :pricing_unit,
                     'active', :is_public)"
            );
            $create->execute([
                'type_id' => $typeId,
                'name' => $name,
                'description' => $description === '' ? null : $description,
                'capacity' => $capacity,
                'price' => $price,
                'pricing_unit' => $pricingUnit,
                'is_public' => (int) $isPublic,
            ]);
            $accommodationId = (int) $pdo->lastInsertId();
            record_manager_audit(
                $pdo,
                (int) $manager['id'],
                'accommodation_created',
                'accommodation',
                $accommodationId,
                [
                    'name' => $name,
                    'category' => $categoryRow['name'],
                    'capacity' => $capacity,
                    'is_public' => $isPublic,
                ]
            );
            $pdo->commit();
        } catch (PDOException $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            if ($error->getCode() === '23000') {
                respond(409, ['error' => 'An accommodation already uses that name.']);
            }
            throw $error;
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }

        respond(201, [
            'ok' => true,
            'message' => 'Accommodation added.',
        ]);
    }

    if (
        $method === 'POST'
        && preg_match('#^manager/accommodations/([1-9][0-9]*)/update$#', $route, $matches)
    ) {
        $manager = require_role('manager', 'system_admin');
        $contentType = strtolower(trim(explode(
            ';',
            $_SERVER['CONTENT_TYPE'] ?? ''
        )[0]));
        if ($contentType !== 'multipart/form-data') {
            respond(415, ['error' => 'Accommodation edits must use multipart form data.']);
        }

        $input = $_POST;
        if (($input['confirm'] ?? null) !== '1') {
            respond(422, ['error' => 'Confirm the accommodation changes.']);
        }
        $id = (int) $matches[1];
        $nameInput = $input['name'] ?? null;
        $descriptionInput = $input['description'] ?? '';
        $capacity = filter_var(
            $input['capacity'] ?? null,
            FILTER_VALIDATE_INT,
            ['options' => ['min_range' => 1, 'max_range' => 100]]
        );
        $typeId = filter_var(
            $input['type_id'] ?? null,
            FILTER_VALIDATE_INT,
            ['options' => ['min_range' => 1]]
        );
        $priceInput = $input['price'] ?? null;
        $pricingUnit = $input['pricing_unit'] ?? null;
        $isPublicInput = $input['is_public'] ?? null;
        if (
            !valid_text($nameInput, 150)
            || !is_string($descriptionInput)
            || mb_strlen(trim($descriptionInput)) > 5000
            || $capacity === false
            || $typeId === false
            || !is_numeric($priceInput)
            || !is_finite((float) $priceInput)
            || (float) $priceInput < 0
            || (float) $priceInput > 99999999.99
            || !in_array($pricingUnit, ['day', 'night'], true)
            || !in_array($isPublicInput, ['0', '1'], true)
        ) {
            respond(422, ['error' => 'Enter valid accommodation details, category, capacity, price, pricing unit, and visibility.']);
        }

        $imageUpload = $_FILES['image'] ?? null;
        if (
            $imageUpload !== null
            && (!is_array($imageUpload) || !isset($imageUpload['error']))
        ) {
            respond(422, ['error' => 'The uploaded image was not received correctly.']);
        }
        if (
            $imageUpload !== null
            && $imageUpload['error'] !== UPLOAD_ERR_OK
            && $imageUpload['error'] !== UPLOAD_ERR_NO_FILE
        ) {
            respond(422, ['error' => 'The image upload failed. Choose an image under 5 MB and try again.']);
        }
        $hasImageUpload = $imageUpload !== null
            && $imageUpload['error'] === UPLOAD_ERR_OK;
        $imageExtension = null;
        if ($hasImageUpload) {
            if (
                !is_int($imageUpload['size'] ?? null)
                || $imageUpload['size'] <= 0
                || $imageUpload['size'] > 5 * 1024 * 1024
                || !is_string($imageUpload['tmp_name'] ?? null)
                || !is_uploaded_file($imageUpload['tmp_name'])
                || !function_exists('finfo_open')
            ) {
                respond(422, ['error' => 'Choose a valid image under 5 MB.']);
            }
            $fileInfo = new finfo(FILEINFO_MIME_TYPE);
            $mimeType = $fileInfo->file($imageUpload['tmp_name']);
            $imageInfo = getimagesize($imageUpload['tmp_name']);
            $allowedImages = [
                'image/jpeg' => ['jpg', IMAGETYPE_JPEG],
                'image/png' => ['png', IMAGETYPE_PNG],
                'image/webp' => ['webp', IMAGETYPE_WEBP],
            ];
            if (
                !is_string($mimeType)
                || !isset($allowedImages[$mimeType])
                || $imageInfo === false
                || $imageInfo[2] !== $allowedImages[$mimeType][1]
            ) {
                respond(422, ['error' => 'Use a JPEG, PNG, or WebP image.']);
            }
            $imageExtension = $allowedImages[$mimeType][0];
        }

        $pdo = database();
        $category = $pdo->prepare(
            'SELECT id FROM accommodation_types WHERE id = :id AND active = 1'
        );
        $category->execute(['id' => $typeId]);
        if ($category->fetchColumn() === false) {
            respond(422, ['error' => 'Choose an active accommodation category.']);
        }

        $name = trim($nameInput);
        $description = trim($descriptionInput);
        $price = number_format((float) $priceInput, 2, '.', '');
        $imageDirectory = dirname(__DIR__) . '/images';
        $uploadedImagePath = null;
        $pdo->beginTransaction();
        try {
            $lookup = $pdo->prepare(
                'SELECT accommodation.id, accommodation.name,
                        accommodation.operational_status
                 FROM accommodations AS accommodation
                 WHERE accommodation.id = :id
                 FOR UPDATE'
            );
            $lookup->execute(['id' => $id]);
            $accommodation = $lookup->fetch();
            if ($accommodation === false || $accommodation['operational_status'] === 'inactive') {
                $pdo->rollBack();
                respond(404, ['error' => 'Active accommodation was not found.']);
            }

            $duplicate = $pdo->prepare(
                'SELECT id FROM accommodations
                 WHERE name = :name AND id != :id LIMIT 1'
            );
            $duplicate->execute(['name' => $name, 'id' => $id]);
            if ($duplicate->fetchColumn() !== false) {
                $pdo->rollBack();
                respond(409, ['error' => 'An accommodation already uses that name. Choose a different name.']);
            }

            $update = $pdo->prepare(
                'UPDATE accommodations
                 SET type_id = :type_id,
                     name = :name,
                     description = :description,
                     capacity = :capacity,
                     price = :price,
                     pricing_unit = :pricing_unit,
                     is_public = :is_public
                 WHERE id = :id'
            );
            $update->execute([
                'type_id' => $typeId,
                'name' => $name,
                'description' => $description === '' ? null : $description,
                'capacity' => $capacity,
                'price' => $price,
                'pricing_unit' => $pricingUnit,
                'is_public' => (int) $isPublicInput,
                'id' => $id,
            ]);

            if ($hasImageUpload) {
                if (!is_dir($imageDirectory) && !mkdir($imageDirectory, 0755, true) && !is_dir($imageDirectory)) {
                    throw new RuntimeException('The image folder could not be created.');
                }
                if (!is_writable($imageDirectory)) {
                    throw new RuntimeException('The image folder is not writable by the web server.');
                }
                $safeBaseName = preg_replace('/[^\p{L}\p{N} _.-]/u', '', $name);
                $safeBaseName = trim((string) preg_replace('/\s+/', ' ', $safeBaseName), " .-_");
                if ($safeBaseName === '') {
                    $safeBaseName = 'Accommodation-' . $id;
                }
                $safeBaseName = trim(mb_strcut($safeBaseName, 0, 180, 'UTF-8'), " .-_");
                $fileName = $safeBaseName . '.' . $imageExtension;
                $suffix = 2;
                while (
                    file_exists($imageDirectory . '/' . $fileName)
                    || is_link($imageDirectory . '/' . $fileName)
                ) {
                    $fileName = $safeBaseName . '-' . $suffix . '.' . $imageExtension;
                    $suffix++;
                }
                $uploadedImagePath = $imageDirectory . '/' . $fileName;
                if (!move_uploaded_file($imageUpload['tmp_name'], $uploadedImagePath)) {
                    $uploadedImagePath = null;
                    throw new RuntimeException('The uploaded image could not be saved to the images folder.');
                }
                $storedImagePath = '/images/' . rawurlencode($fileName);
                $existingImage = $pdo->prepare(
                    'SELECT id FROM accommodation_images
                     WHERE accommodation_id = :id
                     ORDER BY sort_order, id LIMIT 1 FOR UPDATE'
                );
                $existingImage->execute(['id' => $id]);
                $imageId = $existingImage->fetchColumn();
                if ($imageId === false) {
                    $saveImage = $pdo->prepare(
                        'INSERT INTO accommodation_images
                            (accommodation_id, image_path, alt_text, sort_order)
                         VALUES (:id, :path, :alt, 0)'
                    );
                    $saveImage->execute([
                        'id' => $id,
                        'path' => $storedImagePath,
                        'alt' => $name,
                    ]);
                } else {
                    $saveImage = $pdo->prepare(
                        'UPDATE accommodation_images
                         SET image_path = :path, alt_text = :alt
                         WHERE id = :image_id'
                    );
                    $saveImage->execute([
                        'path' => $storedImagePath,
                        'alt' => $name,
                        'image_id' => $imageId,
                    ]);
                }
            }

            record_manager_audit(
                $pdo,
                (int) $manager['id'],
                'accommodation_updated',
                'accommodation',
                $id,
                ['name' => $name, 'image_changed' => $hasImageUpload]
            );
            $pdo->commit();
        } catch (PDOException $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            if ($uploadedImagePath !== null && is_file($uploadedImagePath)) {
                if (!unlink($uploadedImagePath)) {
                    error_log('Unable to remove an unreferenced accommodation image after a failed update.');
                }
            }
            if ($error->getCode() === '23000') {
                respond(409, ['error' => 'An accommodation already uses that name. Choose a different name.']);
            }
            throw $error;
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            if ($uploadedImagePath !== null && is_file($uploadedImagePath)) {
                if (!unlink($uploadedImagePath)) {
                    error_log('Unable to remove an unreferenced accommodation image after a failed update.');
                }
            }
            throw $error;
        }

        respond(200, [
            'ok' => true,
            'message' => $hasImageUpload
                ? 'Accommodation details and image updated.'
                : 'Accommodation details updated.',
        ]);
    }

    if (
        $method === 'POST'
        && preg_match('#^manager/accommodations/([1-9][0-9]*)/visibility$#', $route, $matches)
    ) {
        $manager = require_role('manager', 'system_admin');
        $input = request_data();
        if (($input['confirm'] ?? false) !== true) {
            respond(422, ['error' => 'Confirm this visibility change.']);
        }
        if (!is_bool($input['is_public'] ?? null)) {
            respond(422, ['error' => 'Choose whether this accommodation is public.']);
        }

        $pdo = database();
        $id = (int) $matches[1];
        $pdo->beginTransaction();
        try {
            $lookup = $pdo->prepare(
                'SELECT name, operational_status, is_public
                 FROM accommodations WHERE id = :id FOR UPDATE'
            );
            $lookup->execute(['id' => $id]);
            $accommodation = $lookup->fetch();
            if ($accommodation === false || $accommodation['operational_status'] === 'inactive') {
                $pdo->rollBack();
                respond(404, ['error' => 'Active accommodation was not found.']);
            }

            $update = $pdo->prepare(
                'UPDATE accommodations SET is_public = :is_public WHERE id = :id'
            );
            $update->execute([
                'is_public' => (int) $input['is_public'],
                'id' => $id,
            ]);
            record_manager_audit(
                $pdo,
                (int) $manager['id'],
                $input['is_public'] ? 'accommodation_published' : 'accommodation_hidden',
                'accommodation',
                $id,
                ['name' => $accommodation['name']]
            );
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }

        respond(200, [
            'ok' => true,
            'message' => $input['is_public']
                ? 'Accommodation is now public.'
                : 'Accommodation is now private.',
        ]);
    }

    if (
        $method === 'POST'
        && preg_match('#^manager/accommodations/([1-9][0-9]*)/remove$#', $route, $matches)
    ) {
        $manager = require_role('manager', 'system_admin');
        $input = request_data();
        if (($input['confirm'] ?? false) !== true) {
            respond(422, ['error' => 'Confirm removal of this accommodation.']);
        }

        $pdo = database();
        $id = (int) $matches[1];
        $pdo->beginTransaction();
        try {
            $lookup = $pdo->prepare(
                'SELECT name, operational_status
                 FROM accommodations WHERE id = :id FOR UPDATE'
            );
            $lookup->execute(['id' => $id]);
            $accommodation = $lookup->fetch();
            if ($accommodation === false || $accommodation['operational_status'] === 'inactive') {
                $pdo->rollBack();
                respond(404, ['error' => 'Active accommodation was not found.']);
            }

            $remove = $pdo->prepare(
                "UPDATE accommodations
                 SET operational_status = 'inactive', is_public = 0
                 WHERE id = :id"
            );
            $remove->execute(['id' => $id]);
            record_manager_audit(
                $pdo,
                (int) $manager['id'],
                'accommodation_removed',
                'accommodation',
                $id,
                ['name' => $accommodation['name']]
            );
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }

        respond(200, [
            'ok' => true,
            'message' => 'Accommodation removed from the public booking list. Existing reservation history is preserved.',
        ]);
    }

    if ($method === 'GET' && $route === 'manager/blocked-identifiers') {
        require_role('manager', 'system_admin');
        $blocks = database()->query(
            'SELECT id, identifier_type, identifier_value, reason,
                    source_user_id, created_at
             FROM account_identifier_blocks
             ORDER BY created_at DESC, identifier_type, identifier_value'
        )->fetchAll();
        respond(200, ['blocks' => $blocks]);
    }

    if ($method === 'GET' && $route === 'manager/audit-log') {
        require_role('manager', 'system_admin');
        $entries = database()->query(
            'SELECT log.action, log.entity_type, log.entity_id,
                    log.created_at, manager.full_name AS manager_name
             FROM manager_audit_log AS log
             LEFT JOIN users AS manager ON manager.id = log.manager_id
             ORDER BY log.created_at DESC
             LIMIT 50'
        )->fetchAll();
        respond(200, ['entries' => $entries]);
    }

    if ($method === 'GET' && $route === 'manager/staff') {
        require_role('manager', 'system_admin');
        $staff = database()->query(
            "SELECT id, full_name, email, phone, role, account_status, created_at
             FROM users
             WHERE role IN ('staff', 'manager', 'system_admin')
             ORDER BY role, full_name"
        )->fetchAll();
        respond(200, ['staff' => $staff]);
    }

    if ($method === 'GET' && $route === 'manager/security-events') {
        require_role('manager', 'system_admin');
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
        $manager = require_role('manager', 'system_admin');
        $input = request_data();
        if (($input['confirm'] ?? false) !== true) {
            respond(422, ['error' => 'Confirm creation of this account.']);
        }
        $newRole = $route === 'manager/managers' ? 'manager' : 'staff';
        $firstNameInput = $input['first_name'] ?? null;
        $lastNameInput = $input['last_name'] ?? null;
        $firstName = is_string($firstNameInput) ? trim($firstNameInput) : '';
        $lastName = is_string($lastNameInput) ? trim($lastNameInput) : '';
        $name = trim($firstName . ' ' . $lastName);
        $emailInput = $input['email'] ?? null;
        $phoneInput = $input['phone'] ?? null;
        $phone = is_string($phoneInput)
            ? normalize_phone_identifier($phoneInput)
            : null;

        if (
            !valid_text($firstName, 75)
            || !valid_text($lastName, 75)
            || mb_strlen($name) > 150
            || !is_string($emailInput)
            || !filter_var($emailInput, FILTER_VALIDATE_EMAIL)
            || strlen($emailInput) > 190
            || !valid_text($phoneInput, 30)
            || $phone === null
        ) {
            respond(422, ['error' => 'Enter a valid name, email address, and phone number.']);
        }

        $email = strtolower(trim($emailInput));
        $blocked = database()->prepare(
            'SELECT id FROM account_identifier_blocks
             WHERE (identifier_type = \'email\' AND identifier_value = :email)
                OR (identifier_type = \'phone\' AND identifier_value = :phone)
             LIMIT 1'
        );
        $blocked->execute(['email' => $email, 'phone' => $phone]);
        if ($blocked->fetchColumn() !== false) {
            respond(409, ['error' => 'The email address or phone number is blocked.']);
        }
        $temporaryPassword = bin2hex(random_bytes(12));

        try {
            $pdo = database();
            $pdo->beginTransaction();
            $insert = $pdo->prepare(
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
            $accountId = (int) $pdo->lastInsertId();
            record_manager_audit(
                $pdo,
                (int) $manager['id'],
                'account_created',
                'user',
                $accountId,
                ['role' => $newRole]
            );
            $pdo->commit();
        } catch (PDOException $error) {
            if (isset($pdo) && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
            if ($error->getCode() === '23000') {
                respond(409, ['error' => 'An account already uses that email address or phone number.']);
            }
            throw $error;
        } catch (Throwable $error) {
            if (isset($pdo) && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }

        respond(201, [
            'account' => [
                'id' => $accountId,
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

    if (
        $method === 'POST'
        && preg_match('#^manager/accounts/([1-9][0-9]*)/update$#', $route, $matches)
    ) {
        $manager = require_role('manager', 'system_admin');
        $input = request_data();
        if (($input['confirm'] ?? false) !== true) {
            respond(422, ['error' => 'Confirm the account changes.']);
        }
        $firstNameInput = $input['first_name'] ?? null;
        $lastNameInput = $input['last_name'] ?? null;
        $firstName = is_string($firstNameInput) ? trim($firstNameInput) : '';
        $lastName = is_string($lastNameInput) ? trim($lastNameInput) : '';
        $name = trim($firstName . ' ' . $lastName);
        $emailInput = $input['email'] ?? null;
        $phoneInput = $input['phone'] ?? null;
        $phone = is_string($phoneInput)
            ? normalize_phone_identifier($phoneInput)
            : null;
        if (
            !valid_text($firstName, 75)
            || !valid_text($lastName, 75)
            || mb_strlen($name) > 150
            || !is_string($emailInput)
            || !filter_var(trim($emailInput), FILTER_VALIDATE_EMAIL)
            || strlen(trim($emailInput)) > 190
            || !valid_text($phoneInput, 30)
            || $phone === null
        ) {
            respond(422, ['error' => 'Enter a valid name, email address, and phone number.']);
        }

        $id = (int) $matches[1];
        $email = strtolower(trim($emailInput));
        $pdo = database();
        $lookup = $pdo->prepare(
            "SELECT id, full_name, email, phone, role, account_status,
                    email_verified_at
             FROM users WHERE id = :id LIMIT 1"
        );
        $lookup->execute(['id' => $id]);
        $old = $lookup->fetch();
        if ($old === false || $old['account_status'] === 'deleted') {
            respond(404, ['error' => 'Account was not found.']);
        }
        if (!can_manage_target_role($manager, $old['role'])) {
            respond(403, ['error' => 'Only a system administrator can change a system administrator account.']);
        }

        $blocked = $pdo->prepare(
            'SELECT id FROM account_identifier_blocks
             WHERE (identifier_type = \'email\' AND identifier_value = :email
                    AND identifier_value != :old_email)
                OR (identifier_type = \'phone\' AND identifier_value = :phone
                    AND identifier_value != :old_phone)
             LIMIT 1'
        );
        $blocked->execute([
            'email' => $email,
            'phone' => $phone,
            'old_email' => $old['email'],
            'old_phone' => $old['phone'],
        ]);
        if ($blocked->fetchColumn() !== false) {
            respond(409, ['error' => 'The email address or phone number is blocked.']);
        }

        $pdo->beginTransaction();
        try {
            $update = $pdo->prepare(
                'UPDATE users
                 SET full_name = :name,
                     email = :email,
                     phone = :phone,
                     email_verified_at = :email_verified_at
                 WHERE id = :id AND account_status != \'deleted\''
            );
            $emailVerifiedAt = $email === $old['email']
                ? $old['email_verified_at']
                : null;
            $update->execute([
                'name' => $name,
                'email' => $email,
                'phone' => $phone,
                'email_verified_at' => $emailVerifiedAt,
                'id' => $id,
            ]);
            record_manager_audit(
                $pdo,
                (int) $manager['id'],
                'account_updated',
                'user',
                $id,
                [
                    'before' => [
                        'fields' => array_values(array_filter([
                            $old['full_name'] !== $name ? 'full_name' : null,
                            $old['email'] !== $email ? 'email' : null,
                            $old['phone'] !== $phone ? 'phone' : null,
                        ])),
                    ],
                ]
            );
            $pdo->commit();
        } catch (PDOException $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            if ($error->getCode() === '23000') {
                respond(409, ['error' => 'An account already uses that email address or phone number.']);
            }
            throw $error;
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }

        respond(200, [
            'ok' => true,
            'message' => 'Account details updated.',
        ]);
    }

    if (
        $method === 'POST'
        && preg_match('#^manager/accounts/([1-9][0-9]*)/remove$#', $route, $matches)
    ) {
        $manager = require_role('manager', 'system_admin');
        $input = request_data();
        if (($input['confirm'] ?? false) !== true) {
            respond(422, ['error' => 'Confirm account removal.']);
        }
        $blockIdentifiers = ($input['block_identifiers'] ?? false) === true;
        $reasonInput = $input['reason'] ?? '';
        $reason = is_string($reasonInput) ? trim($reasonInput) : '';
        if ($blockIdentifiers && !valid_text($reason, 500)) {
            respond(422, ['error' => 'Enter a reason when blocking removed account identifiers.']);
        }

        $id = (int) $matches[1];
        if ($id === (int) $manager['id']) {
            respond(409, ['error' => 'You cannot remove your own manager account.']);
        }
        $pdo = database();
        $pdo->beginTransaction();
        try {
            $lookup = $pdo->prepare(
                'SELECT id, email, phone, role, account_status
                 FROM users WHERE id = :id LIMIT 1 FOR UPDATE'
            );
            $lookup->execute(['id' => $id]);
            $account = $lookup->fetch();
            if ($account === false || $account['account_status'] === 'deleted') {
                $pdo->rollBack();
                respond(404, ['error' => 'Account was not found.']);
            }
            if (!can_manage_target_role($manager, $account['role'])) {
                $pdo->rollBack();
                respond(403, ['error' => 'Only a system administrator can remove a system administrator account.']);
            }
            if (
                $account['role'] === 'manager'
                && $account['account_status'] === 'active'
            ) {
                $managerCount = $pdo->query(
                    "SELECT COUNT(*) FROM users
                     WHERE role = 'manager' AND account_status = 'active'"
                )->fetchColumn();
                if ((int) $managerCount <= 1) {
                    $pdo->rollBack();
                    respond(409, ['error' => 'The last active manager account cannot be removed.']);
                }
            }

            if ($blockIdentifiers) {
                $block = $pdo->prepare(
                    'INSERT INTO account_identifier_blocks
                        (identifier_type, identifier_value, reason,
                         blocked_by, source_user_id)
                     VALUES (:type, :value, :reason, :manager_id, :user_id)
                     ON DUPLICATE KEY UPDATE
                        reason = VALUES(reason),
                        blocked_by = VALUES(blocked_by),
                        source_user_id = VALUES(source_user_id)'
                );
                foreach ([
                    ['email', $account['email']],
                    ['phone', normalize_phone_identifier($account['phone'])],
                ] as [$type, $value]) {
                    if ($value !== null && $value !== '') {
                        $block->execute([
                            'type' => $type,
                            'value' => $value,
                            'reason' => $reason,
                            'manager_id' => $manager['id'],
                            'user_id' => $id,
                        ]);
                    }
                }
            }

            $remove = $pdo->prepare(
                "UPDATE users
                 SET account_status = 'deleted',
                     full_name = 'Removed account',
                     email = CONCAT('removed+', id, '@invalid.local'),
                     phone = CONCAT('removed:', id),
                     email_verified_at = NULL,
                     password_hash = :password_hash
                 WHERE id = :id AND account_status != 'deleted'"
            );
            $remove->execute([
                'password_hash' => password_hash_bcrypt(bin2hex(random_bytes(32))),
                'id' => $id,
            ]);
            $revokeDevices = $pdo->prepare(
                'UPDATE login_devices SET revoked_at = CURRENT_TIMESTAMP
                 WHERE user_id = :user_id AND revoked_at IS NULL'
            );
            $revokeDevices->execute(['user_id' => $id]);
            record_manager_audit(
                $pdo,
                (int) $manager['id'],
                'account_removed',
                'user',
                $id,
                [
                    'role' => $account['role'],
                    'identifiers_blocked' => $blockIdentifiers,
                    'reason' => $blockIdentifiers ? $reason : null,
                ]
            );
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }

        respond(200, [
            'ok' => true,
            'message' => $blockIdentifiers
                ? 'Account removed and its email and phone blocked from future sign-ups.'
                : 'Account removed. Historical reservation records are preserved.',
        ]);
    }

    if ($method === 'POST' && $route === 'manager/blocked-identifiers') {
        $manager = require_role('manager', 'system_admin');
        $input = request_data();
        if (($input['confirm'] ?? false) !== true) {
            respond(422, ['error' => 'Confirm blocking this identifier.']);
        }
        $type = $input['identifier_type'] ?? null;
        $valueInput = $input['identifier_value'] ?? null;
        $reasonInput = $input['reason'] ?? null;
        if (!in_array($type, ['email', 'phone'], true) || !is_string($valueInput)) {
            respond(422, ['error' => 'Choose an email or phone identifier and enter its value.']);
        }
        $value = $type === 'email'
            ? strtolower(trim($valueInput))
            : normalize_phone_identifier($valueInput);
        if (
            $value === null
            || ($type === 'email' && (
                filter_var($value, FILTER_VALIDATE_EMAIL) === false
                || strlen($value) > 190
            ))
            || ($type === 'phone' && strlen($value) > 30)
            || !valid_text($reasonInput, 500)
        ) {
            respond(422, ['error' => 'Enter a valid identifier and a reason for blocking it.']);
        }

        $pdo = database();
        $pdo->beginTransaction();
        try {
            $matchedAccountQuery = $pdo->prepare(
                'SELECT id, role FROM users
                 WHERE account_status = \'active\'
                   AND ((:type_email = \'email\' AND email = :email_value)
                     OR (:type_phone = \'phone\' AND
                         REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(phone, \' \', \'\'), \'-\', \'\'), \'(\', \'\'), \')\', \'\'), \'.\', \'\')
                            = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(:phone_value, \' \', \'\'), \'-\', \'\'), \'(\', \'\'), \')\', \'\'), \'.\', \'\')))
                 LIMIT 1 FOR UPDATE'
            );
            $matchedAccountQuery->execute([
                'type_email' => $type,
                'email_value' => $value,
                'type_phone' => $type,
                'phone_value' => $value,
            ]);
            $matchedAccount = $matchedAccountQuery->fetch();
            if (
                $matchedAccount !== false
                && !can_manage_target_role($manager, $matchedAccount['role'])
            ) {
                $pdo->rollBack();
                respond(403, ['error' => 'Only a system administrator can block a system administrator identifier.']);
            }
            if ($matchedAccount !== false && $matchedAccount['role'] === 'manager') {
                $managerCount = $pdo->query(
                    "SELECT COUNT(*) FROM users
                     WHERE role = 'manager' AND account_status = 'active'"
                )->fetchColumn();
                if ((int) $managerCount <= 1) {
                    $pdo->rollBack();
                    respond(409, ['error' => 'The last active manager identifier cannot be blocked.']);
                }
            }
            $insert = $pdo->prepare(
                'INSERT INTO account_identifier_blocks
                    (identifier_type, identifier_value, reason, blocked_by,
                     source_user_id)
                 VALUES (:type, :value, :reason, :manager_id, :source_user_id)'
            );
            $insert->execute([
                'type' => $type,
                'value' => $value,
                'reason' => trim($reasonInput),
                'manager_id' => $manager['id'],
                'source_user_id' => $matchedAccount['id'] ?? null,
            ]);
            $blockId = (int) $pdo->lastInsertId();
            if ($matchedAccount !== false) {
                $suspendMatched = $pdo->prepare(
                    "UPDATE users SET account_status = 'suspended'
                     WHERE id = :id AND account_status = 'active'"
                );
                $suspendMatched->execute(['id' => $matchedAccount['id']]);
                record_manager_audit(
                    $pdo,
                    (int) $manager['id'],
                    'account_suspended',
                    'user',
                    (int) $matchedAccount['id'],
                    ['reason' => trim($reasonInput), 'identifier_block_id' => $blockId]
                );
            }
            record_manager_audit(
                $pdo,
                (int) $manager['id'],
                'identifier_blocked',
                'identifier',
                $blockId,
                ['type' => $type, 'value' => $value, 'reason' => trim($reasonInput)]
            );
            $pdo->commit();
        } catch (PDOException $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            if ($error->getCode() === '23000') {
                respond(409, ['error' => 'That identifier is already blocked.']);
            }
            throw $error;
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }
        respond(201, [
            'ok' => true,
            'message' => $matchedAccount === false
                ? 'Identifier blocked from future sign-ups.'
                : 'Identifier blocked from future sign-ups and the matching active account suspended.',
        ]);
    }

    if (
        $method === 'POST'
        && preg_match('#^manager/blocked-identifiers/([1-9][0-9]*)/remove$#', $route, $matches)
    ) {
        $manager = require_role('manager', 'system_admin');
        $input = request_data();
        if (($input['confirm'] ?? false) !== true) {
            respond(422, ['error' => 'Confirm removal of this block.']);
        }
        $pdo = database();
        $id = (int) $matches[1];
        $lookup = $pdo->prepare(
            'SELECT identifier_type, identifier_value
             FROM account_identifier_blocks WHERE id = :id'
        );
        $lookup->execute(['id' => $id]);
        $blockedIdentifier = $lookup->fetch();
        if ($blockedIdentifier === false) {
            respond(404, ['error' => 'Blocked identifier was not found.']);
        }
        $pdo->beginTransaction();
        try {
            $remove = $pdo->prepare('DELETE FROM account_identifier_blocks WHERE id = :id');
            $remove->execute(['id' => $id]);
            record_manager_audit(
                $pdo,
                (int) $manager['id'],
                'identifier_unblocked',
                'identifier',
                $id,
                [
                    'type' => $blockedIdentifier['identifier_type'],
                    'value' => $blockedIdentifier['identifier_value'],
                ]
            );
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }
        respond(200, ['ok' => true, 'message' => 'Identifier block removed.']);
    }

    if ($method === 'POST' && preg_match('#^manager/accounts/([1-9][0-9]*)/suspend$#', $route, $matches)) {
        $manager = require_role('manager', 'system_admin');
        $input = request_data();
        if (($input['confirm'] ?? false) !== true) {
            respond(422, ['error' => 'Confirm the account suspension.']);
        }
        $id = (int) $matches[1];
        if ($id === (int) $manager['id']) {
            respond(409, ['error' => 'You cannot suspend your own manager account.']);
        }
        $pdo = database();
        $pdo->beginTransaction();
        try {
            $lookup = $pdo->prepare(
                'SELECT role, account_status FROM users WHERE id = :id FOR UPDATE'
            );
            $lookup->execute(['id' => $id]);
            $target = $lookup->fetch();
            if ($target === false || $target['account_status'] !== 'active') {
                $pdo->rollBack();
                respond(404, ['error' => 'Active account was not found.']);
            }
            if (!can_manage_target_role($manager, $target['role'])) {
                $pdo->rollBack();
                respond(403, ['error' => 'Only a system administrator can suspend a system administrator account.']);
            }
            if ($target['role'] === 'manager') {
                $managerCount = $pdo->query(
                    "SELECT COUNT(*) FROM users
                     WHERE role = 'manager' AND account_status = 'active'"
                )->fetchColumn();
                if ((int) $managerCount <= 1) {
                    $pdo->rollBack();
                    respond(409, ['error' => 'The last active manager account cannot be suspended.']);
                }
            }
            $suspend = $pdo->prepare(
                "UPDATE users SET account_status = 'suspended' WHERE id = :id"
            );
            $suspend->execute(['id' => $id]);
            record_manager_audit(
                $pdo,
                (int) $manager['id'],
                'account_suspended',
                'user',
                $id
            );
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }
        respond(200, ['ok' => true, 'message' => 'Account access has been suspended.']);
    }

    if (
        $method === 'POST'
        && preg_match('#^manager/accounts/([1-9][0-9]*)/activate$#', $route, $matches)
    ) {
        $manager = require_role('manager', 'system_admin');
        $input = request_data();
        if (($input['confirm'] ?? false) !== true) {
            respond(422, ['error' => 'Confirm reactivation of this account.']);
        }
        $id = (int) $matches[1];
        $pdo = database();
        $lookup = $pdo->prepare(
            "SELECT email_verified_at, role, account_status
             FROM users WHERE id = :id"
        );
        $lookup->execute(['id' => $id]);
        $account = $lookup->fetch();
        if (
            $account === false
            || $account['account_status'] !== 'suspended'
            || (
                $account['role'] === 'guest'
                && email_verification_enabled()
                && $account['email_verified_at'] === null
            )
        ) {
            respond(409, ['error' => 'Account was not found or does not meet the requirements for reactivation.']);
        }
        if (!can_manage_target_role($manager, $account['role'])) {
            respond(403, ['error' => 'Only a system administrator can reactivate a system administrator account.']);
        }
        $pdo->beginTransaction();
        try {
            $activate = $pdo->prepare(
                "UPDATE users SET account_status = 'active'
                 WHERE id = :id AND account_status = 'suspended'"
            );
            $activate->execute(['id' => $id]);
            if ($activate->rowCount() !== 1) {
                $pdo->rollBack();
                respond(409, ['error' => 'Account could not be reactivated.']);
            }
            record_manager_audit(
                $pdo,
                (int) $manager['id'],
                'account_activated',
                'user',
                $id
            );
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }
        respond(200, ['ok' => true, 'message' => 'Account access has been restored.']);
    }

    if (
        $method === 'POST'
        && preg_match('#^manager/accounts/([1-9][0-9]*)/reset-password$#', $route, $matches)
    ) {
        $manager = require_role('manager', 'system_admin');
        $input = request_data();
        if (($input['confirm'] ?? false) !== true) {
            respond(422, ['error' => 'Confirm the password reset.']);
        }
        $id = (int) $matches[1];
        if ($id === (int) $manager['id']) {
            respond(409, ['error' => 'You cannot reset the password for the account currently in use.']);
        }

        $pdo = database();
        $pdo->beginTransaction();
        try {
            $lookup = $pdo->prepare(
                'SELECT role, account_status, email_verified_at
                 FROM users WHERE id = :id FOR UPDATE'
            );
            $lookup->execute(['id' => $id]);
            $account = $lookup->fetch();
            if ($account === false || $account['account_status'] === 'deleted') {
                $pdo->rollBack();
                respond(404, ['error' => 'Account was not found.']);
            }
            if (!can_manage_target_role($manager, $account['role'])) {
                $pdo->rollBack();
                respond(403, ['error' => 'Only a system administrator can reset a system administrator account.']);
            }
            if (
                $account['role'] === 'guest'
                && email_verification_enabled()
                && $account['email_verified_at'] === null
            ) {
                $pdo->rollBack();
                respond(409, ['error' => 'This guest account must verify its email before it can be restored.']);
            }

            $temporaryPassword = bin2hex(random_bytes(12));
            $reset = $pdo->prepare(
                "UPDATE users
                 SET password_hash = :password_hash,
                     must_change_password = 1,
                     account_status = 'active'
                 WHERE id = :id AND account_status != 'deleted'"
            );
            $reset->execute([
                'password_hash' => password_hash_bcrypt($temporaryPassword),
                'id' => $id,
            ]);
            $revokeDevices = $pdo->prepare(
                'UPDATE login_devices SET revoked_at = CURRENT_TIMESTAMP
                 WHERE user_id = :user_id AND revoked_at IS NULL'
            );
            $revokeDevices->execute(['user_id' => $id]);
            record_manager_audit(
                $pdo,
                (int) $manager['id'],
                'account_password_reset',
                'user',
                $id,
                ['previous_status' => $account['account_status']]
            );
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }

        respond(200, [
            'temporary_password' => $temporaryPassword,
            'message' => 'A temporary password was generated. The account holder must change it after signing in.',
        ]);
    }

    respond(404, ['error' => 'API endpoint not found.']);
} catch (Throwable $error) {
    error_log('Resort API request failed: ' . $error->getMessage());
    if (
        $error instanceof PDOException
        && in_array($error->getCode(), ['42S02', '42S22'], true)
    ) {
        respond(503, [
            'error' => 'The database schema is incomplete. Ask the database administrator to apply the existing-database migrations in README.md.',
        ]);
    }
    respond(500, ['error' => 'The request could not be completed. Check the server log.']);
}
