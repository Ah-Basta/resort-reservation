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

function mask_login_identity(string $identity): string
{
    if (str_contains($identity, '@')) {
        [$localPart, $domain] = explode('@', $identity, 2);
        return substr($localPart, 0, 1) . '***@' . substr($domain, 0, 180);
    }

    $suffix = substr($identity, -4);
    return str_repeat(
        '*',
        min(186, max(4, strlen($identity) - strlen($suffix)))
    ) . $suffix;
}

function validate_accommodation_image_upload(mixed $imageUpload): ?array
{
    if ($imageUpload === null) {
        return null;
    }
    if (!is_array($imageUpload) || !isset($imageUpload['error'])) {
        respond(422, ['error' => 'The uploaded image was not received correctly.']);
    }
    if ($imageUpload['error'] === UPLOAD_ERR_NO_FILE) {
        return null;
    }
    if ($imageUpload['error'] !== UPLOAD_ERR_OK) {
        respond(422, ['error' => 'The image upload failed. Choose an image under 5 MB and try again.']);
    }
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

    return [
        'extension' => $allowedImages[$mimeType][0],
        'tmp_name' => $imageUpload['tmp_name'],
    ];
}

function validate_accommodation_image_uploads(mixed $imageUploads): array
{
    if ($imageUploads === null) {
        return [];
    }
    if (!is_array($imageUploads)) {
        respond(422, ['error' => 'The uploaded images were not received correctly.']);
    }

    if (is_array($imageUploads['name'] ?? null)) {
        $count = count($imageUploads['name']);
        if ($count > 10) {
            respond(422, ['error' => 'Upload no more than 10 images at a time.']);
        }
        $validatedImages = [];
        for ($index = 0; $index < $count; $index++) {
            $validated = validate_accommodation_image_upload([
                'name' => $imageUploads['name'][$index] ?? null,
                'type' => $imageUploads['type'][$index] ?? null,
                'tmp_name' => $imageUploads['tmp_name'][$index] ?? null,
                'error' => $imageUploads['error'][$index] ?? UPLOAD_ERR_NO_FILE,
                'size' => $imageUploads['size'][$index] ?? null,
            ]);
            if ($validated !== null) {
                $validatedImages[] = $validated;
            }
        }
        return $validatedImages;
    }

    $validated = validate_accommodation_image_upload($imageUploads);
    return $validated === null ? [] : [$validated];
}

function save_accommodation_image(
    PDO $pdo,
    int $accommodationId,
    string $name,
    array $image
): array {
    $imageDirectory = dirname(__DIR__) . '/images';
    if (!is_dir($imageDirectory) && !mkdir($imageDirectory, 0755, true) && !is_dir($imageDirectory)) {
        throw new RuntimeException('The image folder could not be created.');
    }
    if (!is_writable($imageDirectory)) {
        throw new RuntimeException('The image folder is not writable by the web server.');
    }

    $safeBaseName = preg_replace('/[^\p{L}\p{N} _.-]/u', '', $name);
    $safeBaseName = trim((string) preg_replace('/\s+/', ' ', $safeBaseName), " .-_");
    if ($safeBaseName === '') {
        $safeBaseName = 'Accommodation-' . $accommodationId;
    }
    $safeBaseName = trim(mb_strcut($safeBaseName, 0, 180, 'UTF-8'), " .-_");
    $fileName = $safeBaseName . '.' . $image['extension'];
    $suffix = 2;
    while (
        file_exists($imageDirectory . '/' . $fileName)
        || is_link($imageDirectory . '/' . $fileName)
    ) {
        $fileName = $safeBaseName . '-' . $suffix . '.' . $image['extension'];
        $suffix++;
    }

    $filesystemPath = $imageDirectory . '/' . $fileName;
    if (!move_uploaded_file($image['tmp_name'], $filesystemPath)) {
        throw new RuntimeException('The uploaded image could not be saved to the images folder.');
    }

    $imagePath = '/images/' . rawurlencode($fileName);
    try {
            $nextSortOrder = $pdo->prepare(
                'SELECT COALESCE(MAX(sort_order), -1) + 1
                 FROM accommodation_images
                 WHERE accommodation_id = :id'
            );
            $nextSortOrder->execute(['id' => $accommodationId]);
            $saveImage = $pdo->prepare(
                'INSERT INTO accommodation_images
                    (accommodation_id, image_path, alt_text, sort_order)
                 VALUES (:id, :path, :alt, :sort_order)'
            );
            $saveImage->execute([
                'id' => $accommodationId,
                'path' => $imagePath,
                'alt' => $name,
                'sort_order' => (int) $nextSortOrder->fetchColumn(),
            ]);
    } catch (Throwable $error) {
        if (is_file($filesystemPath) && !unlink($filesystemPath)) {
            throw new RuntimeException('The failed accommodation image could not be removed.', 0, $error);
        }
        throw $error;
    }

    return ['filesystem_path' => $filesystemPath, 'image_path' => $imagePath];
}

function attach_accommodation_images(PDO $pdo, array $accommodations): array
{
    if ($accommodations === []) {
        return $accommodations;
    }

    $ids = array_map(
        static fn (array $accommodation): int => (int) $accommodation['id'],
        $accommodations
    );
    $placeholders = implode(', ', array_fill(0, count($ids), '?'));
    $imageQuery = $pdo->prepare(
        'SELECT accommodation_id, image_path
         FROM accommodation_images
         WHERE accommodation_id IN (' . $placeholders . ')
         ORDER BY accommodation_id, sort_order, id'
    );
    $imageQuery->execute($ids);
    $imagesByAccommodation = [];
    foreach ($imageQuery->fetchAll() as $image) {
        $imagesByAccommodation[(int) $image['accommodation_id']][] = $image['image_path'];
    }

    foreach ($accommodations as &$accommodation) {
        $accommodation['images'] = $imagesByAccommodation[(int) $accommodation['id']] ?? [];
        if ($accommodation['images'] !== []) {
            $accommodation['image'] = $accommodation['images'][0];
        }
    }
    unset($accommodation);

    return $accommodations;
}

function validate_accommodation_addons(mixed $rawAddons): array
{
    if (!is_string($rawAddons)) {
        respond(422, ['error' => 'The add-on list is invalid.']);
    }
    try {
        $addons = json_decode($rawAddons, true, 512, JSON_THROW_ON_ERROR);
    } catch (JsonException) {
        respond(422, ['error' => 'The add-on list is invalid.']);
    }
    if (!is_array($addons) || count($addons) > 20) {
        respond(422, ['error' => 'Configure no more than 20 add-ons per area.']);
    }

    $cleanAddons = [];
    $names = [];
    foreach ($addons as $addon) {
        if (!is_array($addon)) {
            respond(422, ['error' => 'Enter a name and a valid non-negative price for each add-on.']);
        }
        $name = $addon['name'] ?? null;
        $description = $addon['description'] ?? '';
        $price = $addon['price'] ?? null;
        if (
            !valid_text($name, 120)
            || !is_string($description)
            || mb_strlen(trim($description)) > 300
            || !is_numeric($price)
            || !is_finite((float) $price)
            || (float) $price < 0
            || (float) $price > 99999999.99
        ) {
            respond(422, ['error' => 'Enter a name and a valid non-negative price for each add-on.']);
        }
        $name = trim($name);
        $nameKey = mb_strtolower($name);
        if (isset($names[$nameKey])) {
            respond(422, ['error' => 'Add-on names must be unique within an area.']);
        }
        $names[$nameKey] = true;
        $cleanAddons[] = [
            'name' => $name,
            'description' => trim($description) === '' ? null : trim($description),
            'price' => number_format((float) $price, 2, '.', ''),
        ];
    }

    return $cleanAddons;
}

function replace_accommodation_addons(
    PDO $pdo,
    int $accommodationId,
    array $addons,
    bool $replaceExisting = true
): void
{
    if ($replaceExisting) {
        $delete = $pdo->prepare(
            'DELETE FROM accommodation_addons WHERE accommodation_id = :id'
        );
        $delete->execute(['id' => $accommodationId]);
    }
    if ($addons === []) {
        return;
    }

    $insert = $pdo->prepare(
        'INSERT INTO accommodation_addons
            (accommodation_id, name, description, price)
         VALUES (:accommodation_id, :name, :description, :price)'
    );
    foreach ($addons as $addon) {
        $insert->execute([
            'accommodation_id' => $accommodationId,
            'name' => $addon['name'],
            'description' => $addon['description'],
            'price' => $addon['price'],
        ]);
    }
}

function attach_accommodation_addons(PDO $pdo, array $accommodations): array
{
    if ($accommodations === []) {
        return $accommodations;
    }

    $ids = array_map(
        static fn (array $accommodation): int => (int) $accommodation['id'],
        $accommodations
    );
    $placeholders = implode(', ', array_fill(0, count($ids), '?'));
    $query = $pdo->prepare(
        'SELECT id, accommodation_id, name, description, price
         FROM accommodation_addons
         WHERE accommodation_id IN (' . $placeholders . ')
         ORDER BY accommodation_id, name, id'
    );
    $query->execute($ids);
    $addonsByAccommodation = [];
    foreach ($query->fetchAll() as $addon) {
        $addonsByAccommodation[(int) $addon['accommodation_id']][] = [
            'id' => (int) $addon['id'],
            'name' => $addon['name'],
            'description' => $addon['description'],
            'price' => (float) $addon['price'],
        ];
    }

    foreach ($accommodations as &$accommodation) {
        $accommodation['add_ons'] = $addonsByAccommodation[(int) $accommodation['id']] ?? [];
    }
    unset($accommodation);

    return $accommodations;
}

function validate_requested_addons(mixed $rawAddons): array
{
    if (!is_array($rawAddons) || count($rawAddons) > 20) {
        respond(422, ['error' => 'Choose valid add-ons and quantities.']);
    }

    $selections = [];
    foreach ($rawAddons as $selection) {
        if ($selection instanceof stdClass) {
            $selection = get_object_vars($selection);
        }
        if (!is_array($selection)) {
            respond(422, ['error' => 'Choose valid add-ons and quantities.']);
        }
        $id = filter_var(
            $selection['id'] ?? null,
            FILTER_VALIDATE_INT,
            ['options' => ['min_range' => 1]]
        );
        $quantity = filter_var(
            $selection['quantity'] ?? null,
            FILTER_VALIDATE_INT,
            ['options' => ['min_range' => 1, 'max_range' => 20]]
        );
        if ($id === false || $quantity === false) {
            respond(422, ['error' => 'Choose valid add-ons and quantities.']);
        }
        if (isset($selections[$id])) {
            respond(422, ['error' => 'Each add-on can only be selected once.']);
        }
        $selections[$id] = $quantity;
    }

    return $selections;
}

function attach_reservation_addons(PDO $pdo, array $reservations): array
{
    if ($reservations === []) {
        return $reservations;
    }

    $ids = array_map(
        static fn (array $reservation): int => (int) $reservation['id'],
        $reservations
    );
    $placeholders = implode(', ', array_fill(0, count($ids), '?'));
    $query = $pdo->prepare(
        'SELECT reservation_id, addon_name, unit_price, quantity, line_total
         FROM reservation_addons
         WHERE reservation_id IN (' . $placeholders . ')
         ORDER BY reservation_id, id'
    );
    $query->execute($ids);
    $addonsByReservation = [];
    foreach ($query->fetchAll() as $addon) {
        $addonsByReservation[(int) $addon['reservation_id']][] = [
            'name' => $addon['addon_name'],
            'unit_price' => (float) $addon['unit_price'],
            'quantity' => (int) $addon['quantity'],
            'line_total' => (float) $addon['line_total'],
        ];
    }

    foreach ($reservations as &$reservation) {
        $reservation['add_ons'] = $addonsByReservation[(int) $reservation['id']] ?? [];
    }
    unset($reservation);

    return $reservations;
}

function record_login_attempt(
    PDO $pdo,
    string $identityHash,
    string $identityLabel,
    string $ipHash,
    string $ipAddress,
    ?int $userId,
    string $decision,
    int $riskScore
): int {
    $record = $pdo->prepare(
        'INSERT INTO login_attempts
            (identity_hash, identity_label, ip_hash, ip_address, user_id,
             succeeded, decision, risk_score)
         VALUES (:identity, :identity_label, :ip, :ip_address, :user_id,
                 0, :decision, :risk_score)'
    );
    $record->execute([
        'identity' => $identityHash,
        'identity_label' => $identityLabel,
        'ip' => $ipHash,
        'ip_address' => $ipAddress,
        'user_id' => $userId,
        'decision' => $decision,
        'risk_score' => $riskScore,
    ]);

    return (int) $pdo->lastInsertId();
}

function record_login_security_event(
    PDO $pdo,
    string $alertKey,
    string $severity,
    string $eventType,
    string $ipHash,
    string $ipAddress,
    string $identityHash,
    array $details
): void {
    $event = $pdo->prepare(
        "INSERT INTO security_events
            (alert_key, severity, event_type, ip_hash, ip_address,
             identity_hash, details)
         VALUES
            (:alert_key, :severity, :event_type, :ip_hash, :ip_address,
             :identity_hash, :details)
         ON DUPLICATE KEY UPDATE
            occurrences = occurrences + 1,
            last_seen_at = CURRENT_TIMESTAMP"
    );
    $event->execute([
        'alert_key' => $alertKey,
        'severity' => $severity,
        'event_type' => $eventType,
        'ip_hash' => $ipHash,
        'ip_address' => $ipAddress,
        'identity_hash' => $identityHash,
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

function add_one_calendar_month_clamped(DateTimeImmutable $date): DateTimeImmutable
{
    $firstOfNextMonth = $date->modify('first day of next month');

    return $firstOfNextMonth->setDate(
        (int) $firstOfNextMonth->format('Y'),
        (int) $firstOfNextMonth->format('n'),
        min((int) $date->format('j'), (int) $firstOfNextMonth->format('t'))
    );
}

function parse_reservation_time(mixed $value): ?string
{
    if (!is_string($value) || preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d$/', $value) !== 1) {
        return null;
    }

    return $value;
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
                $accommodations = attach_accommodation_images(database(), $accommodations);
        $accommodations = attach_accommodation_addons(database(), $accommodations);
        $reservations = database()->prepare(
            "SELECT accommodation_id,
                    DATE(starts_at) AS starts_on,
                    DATE(ends_at) AS ends_on
             FROM reservations
             WHERE status = 'confirmed'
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
                        'SELECT r.id, r.reference_code, accommodation.name AS accommodation_name,
                                        r.starts_at, r.ends_at, r.status, r.total_price,
                                        r.discount_percent, r.discount_amount,
                                        r.refund_percent, r.refund_amount,
                                        r.refund_reason, r.cancellation_fee,
                                        (SELECT COALESCE(SUM(payment.amount), 0)
                                         FROM payments AS payment
                                         WHERE payment.reservation_id = r.id
                                             AND payment.payment_type <> \'refund\'
                                             AND payment.status = \'verified\') AS paid_amount,
                                        (SELECT GROUP_CONCAT(DISTINCT payment.method ORDER BY payment.method SEPARATOR \', \')
                                         FROM payments AS payment
                                         WHERE payment.reservation_id = r.id
                                             AND payment.payment_type <> \'refund\'
                                             AND payment.status = \'verified\') AS paid_methods,
                                        (SELECT COALESCE(SUM(payment.amount), 0)
                                         FROM payments AS payment
                                         WHERE payment.reservation_id = r.id
                                             AND payment.payment_type = \'refund\'
                                             AND payment.status = \'pending\') AS refund_pending,
                                        (SELECT COALESCE(SUM(payment.amount), 0)
                                         FROM payments AS payment
                                         WHERE payment.reservation_id = r.id
                                             AND payment.payment_type = \'refund\'
                                             AND payment.status = \'refunded\') AS refund_paid
                         FROM reservations AS r
                         JOIN accommodations AS accommodation
                             ON accommodation.id = r.accommodation_id
                         WHERE r.guest_id = :guest_id
                         ORDER BY r.created_at DESC'
                );
                $query->execute(['guest_id' => $guest['id']]);
                respond(200, ['reservations' => $query->fetchAll()]);
        }

    if (
        $method === 'GET'
        && preg_match('#^reservations/([A-Z0-9]+)/payments$#', $route, $paymentsRoute) === 1
    ) {
        require_role('staff', 'manager', 'system_admin');
        $reservationQuery = database()->prepare(
            'SELECT id FROM reservations WHERE reference_code = :reference'
        );
        $reservationQuery->execute(['reference' => $paymentsRoute[1]]);
        $reservationId = $reservationQuery->fetchColumn();
        if ($reservationId === false) {
            respond(404, ['error' => 'Reservation was not found.']);
        }

        $paymentsQuery = database()->prepare(
            'SELECT id, amount, payment_type, method, status, provider_reference
             FROM payments
             WHERE reservation_id = :reservation_id
             ORDER BY created_at, id'
        );
        $paymentsQuery->execute(['reservation_id' => $reservationId]);
        respond(200, ['payments' => $paymentsQuery->fetchAll()]);
    }

    if ($method === 'POST' && preg_match('#^reservations/([A-Z0-9]+)/payments$#', $route, $paymentsRoute)) {
        $actor = require_role('staff', 'manager', 'system_admin');
        $input = request_data();
        $amountInput = $input['amount'] ?? null;
        $paymentType = $input['payment_type'] ?? null;
        $methodName = $input['method'] ?? null;
        $providerReference = $input['provider_reference'] ?? '';
        if (
            !is_numeric($amountInput)
            || !is_finite((float) $amountInput)
            || (float) $amountInput <= 0
            || (float) $amountInput > 99999999.99
            || !in_array($paymentType, ['deposit', 'balance', 'full_payment'], true)
            || !is_string($methodName)
            || trim($methodName) === ''
            || mb_strlen(trim($methodName)) > 50
            || !is_string($providerReference)
            || mb_strlen(trim($providerReference)) > 150
        ) {
            respond(422, ['error' => 'Enter a valid payment amount, type, and method.']);
        }

        $pdo = database();
        $pdo->beginTransaction();
        try {
            $bookingQuery = $pdo->prepare(
                'SELECT id, status, total_price FROM reservations
                 WHERE reference_code = :reference FOR UPDATE'
            );
            $bookingQuery->execute(['reference' => $paymentsRoute[1]]);
            $booking = $bookingQuery->fetch();
            if ($booking === false || $booking['status'] === 'cancelled') {
                $pdo->rollBack();
                respond(404, ['error' => 'An active reservation was not found.']);
            }

            $receivedQuery = $pdo->prepare(
                "SELECT COALESCE(SUM(CASE
                    WHEN payment_type = 'refund' AND status = 'refunded' THEN -amount
                    WHEN payment_type <> 'refund' AND status = 'verified' THEN amount
                    ELSE 0 END), 0)
                 FROM payments WHERE reservation_id = :reservation_id"
            );
            $receivedQuery->execute(['reservation_id' => $booking['id']]);
            $netReceived = (float) $receivedQuery->fetchColumn();
            if ((float) $amountInput > max(0, (float) $booking['total_price'] - $netReceived) + 0.001) {
                $pdo->rollBack();
                respond(422, ['error' => 'The recorded payment exceeds the remaining reservation balance.']);
            }

            $insert = $pdo->prepare(
                "INSERT INTO payments
                    (reservation_id, amount, payment_type, method, status,
                     provider_reference, verified_by, verified_at)
                 VALUES
                    (:reservation_id, :amount, :payment_type, :method, 'verified',
                     :provider_reference, :verified_by, CURRENT_TIMESTAMP)"
            );
            $insert->execute([
                'reservation_id' => $booking['id'],
                'amount' => number_format((float) $amountInput, 2, '.', ''),
                'payment_type' => $paymentType,
                'method' => trim($methodName),
                'provider_reference' => trim($providerReference) === '' ? null : trim($providerReference),
                'verified_by' => $actor['id'],
            ]);
            $netReceivedAfter = $pdo->prepare(
                "SELECT COALESCE(SUM(CASE
                    WHEN payment_type = 'refund' AND status = 'refunded' THEN -amount
                    WHEN payment_type <> 'refund' AND status = 'verified' THEN amount
                    ELSE 0 END), 0)
                 FROM payments WHERE reservation_id = :reservation_id"
            );
            $netReceivedAfter->execute(['reservation_id' => $booking['id']]);
            $reservationConfirmed = $booking['status'] === 'pending'
                && (float) $netReceivedAfter->fetchColumn() + 0.001 >= (float) $booking['total_price'];
            if ($reservationConfirmed) {
                $confirm = $pdo->prepare(
                    "UPDATE reservations SET status = 'confirmed'
                     WHERE id = :id AND status = 'pending'"
                );
                $confirm->execute(['id' => $booking['id']]);
            }
            $history = $pdo->prepare(
                "INSERT INTO reservation_history
                    (reservation_id, performed_by, action, new_values)
                 VALUES (:reservation_id, :performed_by, 'payment_recorded', :new_values)"
            );
            $history->execute([
                'reservation_id' => $booking['id'],
                'performed_by' => $actor['id'],
                'new_values' => json_encode([
                    'amount' => number_format((float) $amountInput, 2, '.', ''),
                    'payment_type' => $paymentType,
                    'method' => trim($methodName),
                    'provider_reference' => trim($providerReference),
                ], JSON_THROW_ON_ERROR),
            ]);
            if ($reservationConfirmed) {
                $statusHistory = $pdo->prepare(
                    "INSERT INTO reservation_history
                        (reservation_id, performed_by, action, new_values)
                     VALUES (:reservation_id, :performed_by, 'status_changed', :new_values)"
                );
                $statusHistory->execute([
                    'reservation_id' => $booking['id'],
                    'performed_by' => $actor['id'],
                    'new_values' => json_encode([
                        'status' => 'confirmed',
                        'reason' => 'verified payments cover the reservation total',
                    ], JSON_THROW_ON_ERROR),
                ]);
            }
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }

        respond(201, [
            'message' => $reservationConfirmed
                ? 'Received payment recorded and reservation confirmed.'
                : 'Received payment recorded.',
            'payment_id' => (int) $pdo->lastInsertId(),
            'reservation_status' => $reservationConfirmed ? 'confirmed' : $booking['status'],
        ]);
    }

    if ($method === 'POST' && preg_match('#^payments/([1-9][0-9]*)/mark-refunded$#', $route, $refundRoute)) {
        $actor = require_role('staff', 'manager', 'system_admin');
        $input = request_data();
        $providerReference = $input['provider_reference'] ?? null;
        $methodName = $input['method'] ?? null;
        if (
            !is_string($providerReference)
            || trim($providerReference) === ''
            || mb_strlen(trim($providerReference)) > 150
            || !in_array($methodName, ['GCash', 'Maya', 'Bank transfer'], true)
        ) {
            respond(422, ['error' => 'Enter the transfer reference for the refund.']);
        }
        $pdo = database();
        $pdo->beginTransaction();
        $pendingRefundQuery = $pdo->prepare(
            "SELECT id, reservation_id, amount FROM payments
             WHERE id = :id AND payment_type = 'refund' AND status = 'pending'
             FOR UPDATE"
        );
        $pendingRefundQuery->execute(['id' => $refundRoute[1]]);
        $pendingRefund = $pendingRefundQuery->fetch();
        if ($pendingRefund === false) {
            $pdo->rollBack();
            respond(404, ['error' => 'Pending refund was not found.']);
        }
        $update = $pdo->prepare(
                "UPDATE payments SET status = 'refunded', provider_reference = :provider_reference,
                    method = :method,
                    verified_by = :verified_by, verified_at = CURRENT_TIMESTAMP
             WHERE id = :id AND payment_type = 'refund' AND status = 'pending'"
        );
        $update->execute([
            'provider_reference' => trim($providerReference),
            'method' => $methodName,
            'verified_by' => $actor['id'],
            'id' => $refundRoute[1],
        ]);
        if ($update->rowCount() !== 1) {
            $pdo->rollBack();
            respond(404, ['error' => 'Pending refund was not found.']);
        }
        $history = $pdo->prepare(
            "INSERT INTO reservation_history
                (reservation_id, performed_by, action, new_values)
             VALUES (:reservation_id, :performed_by, 'refund_sent', :new_values)"
        );
        $history->execute([
            'reservation_id' => $pendingRefund['reservation_id'],
            'performed_by' => $actor['id'],
            'new_values' => json_encode([
                'amount' => $pendingRefund['amount'],
                'method' => $methodName,
                'provider_reference' => trim($providerReference),
            ], JSON_THROW_ON_ERROR),
        ]);
        $pdo->commit();
        respond(200, ['message' => 'Refund marked sent with the recorded transfer reference.']);
    }

    if ($method === 'GET' && $route === 'staff/reservations') {
        require_role('staff', 'manager', 'system_admin');
        $reservations = database()->query(
            'SELECT r.id, r.reference_code, guest.full_name AS guest_name,
                    guest.email AS guest_email, guest.phone AS guest_phone,
                    accommodation.id AS accommodation_id,
                    accommodation.name AS accommodation_name,
                    accommodation.pricing_unit,
                    r.starts_at, r.ends_at, r.guest_count, r.status,
                                        r.total_price, r.discount_percent, r.discount_amount,
                                        r.refund_percent, r.refund_amount, r.refund_reason,
                                        r.created_at, r.cancelled_at,
                                        (SELECT COALESCE(SUM(payment.amount), 0)
                                         FROM payments AS payment
                                         WHERE payment.reservation_id = r.id
                                             AND payment.payment_type <> \'refund\'
                                             AND payment.status = \'verified\') AS paid_amount,
                                        (SELECT COALESCE(SUM(payment.amount), 0)
                                         FROM payments AS payment
                                         WHERE payment.reservation_id = r.id
                                             AND payment.payment_type = \'refund\'
                                             AND payment.status = \'pending\') AS refund_pending,
                                        (SELECT COALESCE(SUM(payment.amount), 0)
                                         FROM payments AS payment
                                         WHERE payment.reservation_id = r.id
                                             AND payment.payment_type = \'refund\'
                                             AND payment.status = \'refunded\') AS refund_paid
             FROM reservations AS r
             JOIN users AS guest ON guest.id = r.guest_id
             JOIN accommodations AS accommodation
               ON accommodation.id = r.accommodation_id
             ORDER BY r.created_at DESC'
        )->fetchAll();
           $reservations = attach_reservation_addons(database(), $reservations);
        respond(200, ['reservations' => $reservations]);
    }

    if ($method === 'GET' && $route === 'staff/room-readiness') {
        require_role('staff', 'manager', 'system_admin');
        $pdo = database();
        $now = (string) $pdo->query('SELECT CURRENT_TIMESTAMP')->fetchColumn();
        $rooms = $pdo->query(
            "SELECT id, name, operational_status
             FROM accommodations
             WHERE operational_status <> 'inactive'
             ORDER BY name"
        )->fetchAll();
        $reservations = $pdo->query(
                        "SELECT accommodation_id, starts_at, ends_at, status
             FROM reservations
                         WHERE status IN ('pending', 'confirmed')
               AND ends_at > CURRENT_TIMESTAMP
             ORDER BY accommodation_id, starts_at"
        )->fetchAll();
        $currentByRoom = [];
        $nextByRoom = [];
        foreach ($reservations as $reservation) {
            $roomId = (int) $reservation['accommodation_id'];
            if (
                $reservation['status'] === 'confirmed'
                && $reservation['starts_at'] <= $now
                && $reservation['ends_at'] > $now
            ) {
                $currentByRoom[$roomId] ??= $reservation;
            } elseif ($reservation['starts_at'] > $now) {
                $nextByRoom[$roomId] ??= $reservation;
            }
        }

        foreach ($rooms as &$room) {
            $roomId = (int) $room['id'];
            $current = $currentByRoom[$roomId] ?? null;
            $schedule = $current ?? $nextByRoom[$roomId] ?? null;
            $room['id'] = $roomId;
            $room['readiness_status'] = $room['operational_status'] !== 'active'
                ? 'maintenance'
                : ($current === null ? 'available' : 'in_use');
            $room['schedule_label'] = $current !== null
                ? 'Current use'
                : ($schedule === null ? null : 'Next booking');
            $room['schedule_status'] = $schedule['status'] ?? null;
            $room['starts_at'] = $schedule['starts_at'] ?? null;
            $room['ends_at'] = $schedule['ends_at'] ?? null;
        }
        unset($room);

        respond(200, ['rooms' => $rooms]);
    }

    if ($method === 'GET' && $route === 'team/members') {
        $user = require_role('staff', 'manager', 'system_admin');
        $query = database()->prepare(
            "SELECT member.id, member.full_name, member.role,
                    (SELECT COUNT(*) FROM team_messages AS message
                     WHERE message.sender_id = member.id
                       AND message.recipient_id = :unread_viewer
                       AND message.read_at IS NULL) AS unread_count,
                    (SELECT message.body FROM team_messages AS message
                     WHERE (message.sender_id = :latest_viewer_sent
                            AND message.recipient_id = member.id)
                        OR (message.sender_id = member.id
                            AND message.recipient_id = :latest_viewer_received)
                     ORDER BY message.id DESC LIMIT 1) AS last_message
             FROM users AS member
             WHERE member.id <> :viewer_id
               AND member.role IN ('staff', 'manager', 'system_admin')
               AND member.account_status = 'active'
             ORDER BY FIELD(member.role, 'system_admin', 'manager', 'staff'),
                      member.full_name"
        );
        $query->execute([
            'unread_viewer' => $user['id'],
            'latest_viewer_sent' => $user['id'],
            'latest_viewer_received' => $user['id'],
            'viewer_id' => $user['id'],
        ]);
        $members = $query->fetchAll();
        foreach ($members as &$member) {
            $member['id'] = (int) $member['id'];
            $member['unread_count'] = (int) $member['unread_count'];
        }
        unset($member);
        respond(200, ['members' => $members]);
    }

    if ($method === 'GET' && $route === 'team/messages') {
        $user = require_role('staff', 'manager', 'system_admin');
        $peerId = filter_var(
            $_GET['peer_id'] ?? null,
            FILTER_VALIDATE_INT,
            ['options' => ['min_range' => 1]]
        );
        if ($peerId === false || $peerId === null || $peerId === (int) $user['id']) {
            respond(422, ['error' => 'Choose another team account to open a conversation.']);
        }

        $peerQuery = database()->prepare(
            "SELECT id FROM users WHERE id = :id
             AND role IN ('staff', 'manager', 'system_admin')
             AND account_status = 'active'"
        );
        $peerQuery->execute(['id' => $peerId]);
        if ($peerQuery->fetchColumn() === false) {
            respond(404, ['error' => 'That team account is not available.']);
        }

        $pdo = database();
        $markRead = $pdo->prepare(
            'UPDATE team_messages SET read_at = CURRENT_TIMESTAMP
             WHERE sender_id = :sender_id AND recipient_id = :recipient_id
               AND read_at IS NULL'
        );
        $markRead->execute([
            'sender_id' => $peerId,
            'recipient_id' => $user['id'],
        ]);
        $query = $pdo->prepare(
            'SELECT id, sender_id, recipient_id, body, created_at, read_at
             FROM team_messages
             WHERE (sender_id = :viewer_sent AND recipient_id = :peer_received)
                OR (sender_id = :peer_sent AND recipient_id = :viewer_received)
             ORDER BY id DESC LIMIT 100'
        );
        $query->execute([
            'viewer_sent' => $user['id'],
            'peer_received' => $peerId,
            'peer_sent' => $peerId,
            'viewer_received' => $user['id'],
        ]);
        $messages = array_reverse($query->fetchAll());
        foreach ($messages as &$message) {
            $message['id'] = (int) $message['id'];
            $message['sender_id'] = (int) $message['sender_id'];
            $message['recipient_id'] = (int) $message['recipient_id'];
            $message['is_mine'] = $message['sender_id'] === (int) $user['id'];
        }
        unset($message);
        respond(200, ['messages' => $messages]);
    }

    if ($method === 'POST' && $route === 'team/messages') {
        $user = require_role('staff', 'manager', 'system_admin');
        $input = request_data();
        $recipientId = filter_var(
            $input['recipient_id'] ?? null,
            FILTER_VALIDATE_INT,
            ['options' => ['min_range' => 1]]
        );
        $body = is_string($input['body'] ?? null) ? trim($input['body']) : '';
        if (
            $recipientId === false
            || $recipientId === null
            || $recipientId === (int) $user['id']
            || !valid_text($body, 2000)
        ) {
            respond(422, ['error' => 'Choose a team member and enter a message of up to 2,000 characters.']);
        }

        $peerQuery = database()->prepare(
            "SELECT id FROM users WHERE id = :id
             AND role IN ('staff', 'manager', 'system_admin')
             AND account_status = 'active'"
        );
        $peerQuery->execute(['id' => $recipientId]);
        if ($peerQuery->fetchColumn() === false) {
            respond(404, ['error' => 'That team account is not available.']);
        }

        $pdo = database();
        $insert = $pdo->prepare(
            'INSERT INTO team_messages (sender_id, recipient_id, body)
             VALUES (:sender_id, :recipient_id, :body)'
        );
        $insert->execute([
            'sender_id' => $user['id'],
            'recipient_id' => $recipientId,
            'body' => $body,
        ]);
        $query = $pdo->prepare(
            'SELECT id, sender_id, recipient_id, body, created_at, read_at
             FROM team_messages WHERE id = :id'
        );
        $query->execute(['id' => $pdo->lastInsertId()]);
        $message = $query->fetch();
        $message['id'] = (int) $message['id'];
        $message['sender_id'] = (int) $message['sender_id'];
        $message['recipient_id'] = (int) $message['recipient_id'];
        $message['is_mine'] = true;
        respond(201, ['message' => $message]);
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
        $arrivalTime = parse_reservation_time($input['arrival_time'] ?? '15:00');
        $departureTime = parse_reservation_time($input['departure_time'] ?? '11:00');
        $guestCount = filter_var(
            $input['guests'] ?? null,
            FILTER_VALIDATE_INT,
            ['options' => ['min_range' => 1, 'max_range' => 100]]
        );
        $requestedAddons = validate_requested_addons($input['add_ons'] ?? []);
        if (($input['terms_accepted'] ?? false) !== true) {
            respond(422, ['error' => 'Review and accept the Terms & Services before booking.']);
        }
        if (
            $accommodationId === false
            || $arrival === null
            || $departure === null
            || $arrivalTime === null
            || $departureTime === null
            || $guestCount === false
            || $departure < $arrival
        ) {
            respond(422, ['error' => 'Choose valid dates, times, accommodation, and guest count.']);
        }

        $departureLimit = add_one_calendar_month_clamped($arrival);
        if ($departure > $departureLimit) {
            respond(422, ['error' => 'A stay may last up to one month.']);
        }

        $startAt = DateTimeImmutable::createFromFormat(
            '!Y-m-d H:i',
            $arrival->format('Y-m-d') . ' ' . $arrivalTime
        );
        $endAt = DateTimeImmutable::createFromFormat(
            '!Y-m-d H:i',
            $departure->format('Y-m-d') . ' ' . $departureTime
        );
        $now = new DateTimeImmutable();
        if (
            $startAt === false
            || $endAt === false
            || $startAt < $now
            || $endAt <= $startAt
        ) {
            respond(422, ['error' => 'Choose a future arrival and a later departure time.']);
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

            $selectedAddons = [];
            if ($requestedAddons !== []) {
                $addonIds = array_map('intval', array_keys($requestedAddons));
                $addonPlaceholders = implode(', ', array_fill(0, count($addonIds), '?'));
                $addonQuery = $pdo->prepare(
                    'SELECT id, name, price
                     FROM accommodation_addons
                     WHERE accommodation_id = ?
                       AND id IN (' . $addonPlaceholders . ')
                     FOR UPDATE'
                );
                $addonQuery->execute(array_merge([$accommodationId], $addonIds));
                $availableAddons = [];
                foreach ($addonQuery->fetchAll() as $addon) {
                    $availableAddons[(int) $addon['id']] = $addon;
                }
                if (count($availableAddons) !== count($requestedAddons)) {
                    $pdo->rollBack();
                    respond(422, ['error' => 'One or more selected add-ons are no longer available for this area.']);
                }
                foreach ($requestedAddons as $addonId => $quantity) {
                    $addon = $availableAddons[$addonId];
                    $unitAddonPrice = number_format((float) $addon['price'], 2, '.', '');
                    $selectedAddons[] = [
                        'id' => (int) $addonId,
                        'name' => $addon['name'],
                        'unit_price' => $unitAddonPrice,
                        'quantity' => $quantity,
                        'line_total' => number_format((float) $unitAddonPrice * $quantity, 2, '.', ''),
                    ];
                }
            }

            $start = $arrival->format('Y-m-d');
            $end = $departure->format('Y-m-d');
            if (
                $accommodation['pricing_unit'] === 'day'
                && $departure->format('Y-m-d') === $arrival->format('Y-m-d')
            ) {
                $end = $departure->format('Y-m-d');
            } elseif (
                $accommodation['pricing_unit'] === 'night'
                && $departure->format('Y-m-d') === $arrival->format('Y-m-d')
            ) {
                $pdo->rollBack();
                respond(422, ['error' => 'Overnight stays must check out on a later date.']);
            }
            if (
                $end < $start
                || ($end === $start && $accommodation['pricing_unit'] !== 'day')
            ) {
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
                   AND status = 'confirmed'
                   AND starts_at < :ends_at
                   AND ends_at > :starts_at
                 LIMIT 1"
            );
            $conflict->execute([
                'accommodation_id' => $accommodationId,
                'starts_at' => $startAt->format('Y-m-d H:i:s'),
                'ends_at' => $endAt->format('Y-m-d H:i:s'),
            ]);
            if ($conflict->fetchColumn() !== false) {
                $pdo->rollBack();
                respond(409, ['error' => 'This accommodation was just booked for those dates. Choose different dates.']);
            }

            $units = $arrival->diff($departure)->days;
            if ($accommodation['pricing_unit'] === 'day') {
                $units = max(1, $units);
            }
            $unitPrice = (float) $accommodation['price'];
            $accommodationTotal = $unitPrice * $units;
            $addonsTotal = array_sum(array_column($selectedAddons, 'line_total'));
            $totalPrice = number_format($accommodationTotal + $addonsTotal, 2, '.', '');
            $reference = 'RR' . strtoupper(bin2hex(random_bytes(6)));
            $create = $pdo->prepare(
                "INSERT INTO reservations
                    (reference_code, guest_id, accommodation_id, starts_at, ends_at,
                     guest_count, unit_price, pricing_unit, total_price, status)
                 VALUES
                    (:reference, :guest_id, :accommodation_id, :starts_at, :ends_at,
                     :guest_count, :unit_price, :pricing_unit, :total_price, 'pending')"
            );
            $create->execute([
                'reference' => $reference,
                'guest_id' => $guest['id'],
                'accommodation_id' => $accommodationId,
                'starts_at' => $startAt->format('Y-m-d H:i:s'),
                'ends_at' => $endAt->format('Y-m-d H:i:s'),
                'guest_count' => $guestCount,
                'unit_price' => $unitPrice,
                'pricing_unit' => $accommodation['pricing_unit'],
                'total_price' => $totalPrice,
            ]);
            $reservationId = (int) $pdo->lastInsertId();
            if ($selectedAddons !== []) {
                $saveAddon = $pdo->prepare(
                    'INSERT INTO reservation_addons
                        (reservation_id, accommodation_addon_id, addon_name,
                         unit_price, quantity, line_total)
                     VALUES (:reservation_id, :addon_id, :name, :unit_price,
                             :quantity, :line_total)'
                );
                foreach ($selectedAddons as $addon) {
                    $saveAddon->execute([
                        'reservation_id' => $reservationId,
                        'addon_id' => $addon['id'],
                        'name' => $addon['name'],
                        'unit_price' => $addon['unit_price'],
                        'quantity' => $addon['quantity'],
                        'line_total' => $addon['line_total'],
                    ]);
                }
            }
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
                    'status' => 'pending',
                    'add_ons' => $selectedAddons,
                    'terms_accepted' => true,
                    'terms_accepted_at' => date(DATE_ATOM),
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
                'starts_at' => $startAt->format('Y-m-d H:i:s'),
                'ends_at' => $endAt->format('Y-m-d H:i:s'),
                'guest_count' => (int) $guestCount,
                'total_price' => $totalPrice,
                'add_ons' => $selectedAddons,
                'status' => 'pending',
            ],
            'message' => 'Your reservation request is pending resort confirmation. No payment has been collected.',
        ]);
    }

    if (
        $method === 'POST'
        && preg_match('#^guest/reservations/([A-Z0-9]+)/pay$#', $route, $paymentRoute) === 1
    ) {
        $guest = require_role('guest');
        $input = request_data();
        $referenceInput = $input['reference_code'] ?? null;
        $methodName = $input['method'] ?? null;
        if (
            !is_string($referenceInput)
            || !hash_equals($paymentRoute[1], trim($referenceInput))
            || !in_array($methodName, ['GCash', 'Maya', 'Bank transfer'], true)
        ) {
            respond(422, ['error' => 'Enter the reservation reference and choose a payment method.']);
        }

        $pdo = database();
        $pdo->beginTransaction();
        try {
            $bookingQuery = $pdo->prepare(
                "SELECT id, total_price, status FROM reservations
                 WHERE reference_code = :reference AND guest_id = :guest_id
                 FOR UPDATE"
            );
            $bookingQuery->execute([
                'reference' => $paymentRoute[1],
                'guest_id' => $guest['id'],
            ]);
            $booking = $bookingQuery->fetch();
            if ($booking === false) {
                $pdo->rollBack();
                respond(404, ['error' => 'Reservation was not found.']);
            }
            if (!in_array($booking['status'], ['pending', 'confirmed'], true)) {
                $pdo->rollBack();
                respond(409, ['error' => 'This reservation is no longer available for payment.']);
            }

            $paidQuery = $pdo->prepare(
                "SELECT COALESCE(SUM(amount), 0) FROM payments
                 WHERE reservation_id = :reservation_id
                   AND payment_type <> 'refund' AND status = 'verified'"
            );
            $paidQuery->execute(['reservation_id' => $booking['id']]);
            $alreadyPaid = (float) $paidQuery->fetchColumn();
            $amountDue = max(0, round((float) $booking['total_price'] - $alreadyPaid, 2));
            if ($amountDue <= 0) {
                $pdo->rollBack();
                respond(409, ['error' => 'The reservation has no remaining balance.']);
            }

            $insert = $pdo->prepare(
                "INSERT INTO payments
                    (reservation_id, amount, payment_type, method, status,
                     provider_reference, verified_by, verified_at)
                 VALUES
                    (:reservation_id, :amount, 'full_payment', :method, 'verified',
                     :provider_reference, :verified_by, CURRENT_TIMESTAMP)"
            );
            $providerReference = 'PROTO-' . strtoupper(bin2hex(random_bytes(6)));
            $insert->execute([
                'reservation_id' => $booking['id'],
                'amount' => number_format($amountDue, 2, '.', ''),
                'method' => $methodName,
                'provider_reference' => $providerReference,
                'verified_by' => $guest['id'],
            ]);
            if ($booking['status'] === 'pending') {
                $update = $pdo->prepare(
                    "UPDATE reservations SET status = 'confirmed'
                     WHERE id = :id AND status = 'pending'"
                );
                $update->execute(['id' => $booking['id']]);
            }
            $history = $pdo->prepare(
                "INSERT INTO reservation_history
                    (reservation_id, performed_by, action, new_values)
                 VALUES (:reservation_id, :performed_by, 'prototype_payment_confirmed', :new_values)"
            );
            $history->execute([
                'reservation_id' => $booking['id'],
                'performed_by' => $guest['id'],
                'new_values' => json_encode([
                    'status' => 'confirmed',
                    'amount' => number_format($amountDue, 2, '.', ''),
                    'method' => $methodName,
                    'provider_reference' => $providerReference,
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
            'message' => 'Payment recorded and reservation confirmed.',
            'reservation_status' => 'confirmed',
            'amount' => number_format($amountDue, 2, '.', ''),
            'method' => $methodName,
            'provider_reference' => $providerReference,
        ]);
    }

    if (
        $method === 'POST'
        && preg_match('#^reservations/([A-Z0-9]+)/update$#', $route, $reservationRoute) === 1
    ) {
        $actor = require_role('staff', 'manager', 'system_admin');
        $input = request_data();
        $status = $input['status'] ?? null;
        $arrival = parse_reservation_date($input['arrival'] ?? null);
        $departure = parse_reservation_date($input['departure'] ?? null);
        $arrivalTime = parse_reservation_time($input['arrival_time'] ?? null);
        $departureTime = parse_reservation_time($input['departure_time'] ?? null);
        $discountInput = $input['discount_percent'] ?? 0;
        $refundReasonInput = $input['refund_reason'] ?? null;
        if (
            !in_array($status, ['pending', 'confirmed', 'cancelled'], true)
            || $arrival === null
            || $departure === null
            || $arrivalTime === null
            || $departureTime === null
            || !is_numeric($discountInput)
            || !is_finite((float) $discountInput)
            || (float) $discountInput < 0
            || (float) $discountInput > 100
            || ($refundReasonInput !== null && !in_array($refundReasonInput, ['owner_fault', 'guest_request'], true))
            || ($status === 'cancelled' && !in_array($refundReasonInput, ['owner_fault', 'guest_request'], true))
        ) {
            respond(422, ['error' => 'Choose a valid status, dates, discount, and cancellation reason.']);
        }

        $pdo = database();
        $pdo->beginTransaction();
        try {
            $lookup = $pdo->prepare(
                'SELECT r.id, r.status, r.starts_at, r.ends_at, r.guest_count,
                    r.unit_price, r.pricing_unit, r.total_price,
                    r.discount_percent, r.discount_amount,
                    r.refund_percent, r.refund_amount, r.refund_reason,
                        r.accommodation_id, a.name AS accommodation_name
                 FROM reservations AS r
                 JOIN accommodations AS a ON a.id = r.accommodation_id
                 WHERE r.reference_code = :reference
                 FOR UPDATE'
            );
            $lookup->execute(['reference' => $reservationRoute[1]]);
            $booking = $lookup->fetch();
            if ($booking === false) {
                $pdo->rollBack();
                respond(404, ['error' => 'Reservation not found.']);
            }

            $accommodationLock = $pdo->prepare(
                'SELECT id FROM accommodations WHERE id = :id FOR UPDATE'
            );
            $accommodationLock->execute(['id' => $booking['accommodation_id']]);
            $startAt = DateTimeImmutable::createFromFormat(
                '!Y-m-d H:i',
                $arrival->format('Y-m-d') . ' ' . $arrivalTime
            );
            $endAt = DateTimeImmutable::createFromFormat(
                '!Y-m-d H:i',
                $departure->format('Y-m-d') . ' ' . $departureTime
            );
            if (
                $startAt === false
                || $endAt === false
                || ($startAt < new DateTimeImmutable() && $status !== 'cancelled')
                || $endAt <= $startAt
                || (
                    $booking['pricing_unit'] === 'night'
                    && $departure->format('Y-m-d') === $arrival->format('Y-m-d')
                )
                || (
                    $booking['pricing_unit'] !== 'day'
                    && $departure->format('Y-m-d') === $arrival->format('Y-m-d')
                )
            ) {
                $pdo->rollBack();
                respond(422, ['error' => 'Choose a future arrival and a later departure time. Overnight stays must depart on a later date.']);
            }

            if ($status !== 'cancelled') {
                $conflict = $pdo->prepare(
                    "SELECT id FROM reservations
                     WHERE accommodation_id = :accommodation_id
                       AND reference_code <> :reference
                       AND status = 'confirmed'
                       AND starts_at < :ends_at
                       AND ends_at > :starts_at
                     LIMIT 1"
                );
                $conflict->execute([
                    'accommodation_id' => $booking['accommodation_id'],
                    'reference' => $reservationRoute[1],
                    'starts_at' => $startAt->format('Y-m-d H:i:s'),
                    'ends_at' => $endAt->format('Y-m-d H:i:s'),
                ]);
                if ($conflict->fetchColumn() !== false) {
                    $pdo->rollBack();
                    respond(409, ['error' => 'Another confirmed reservation already uses those dates.']);
                }
            }

            $units = $arrival->diff($departure)->days;
            if ($booking['pricing_unit'] === 'day') {
                $units = max(1, $units);
            }
            $addonTotalQuery = $pdo->prepare(
                'SELECT COALESCE(SUM(line_total), 0)
                 FROM reservation_addons
                 WHERE reservation_id = :reservation_id'
            );
            $addonTotalQuery->execute(['reservation_id' => $booking['id']]);
            $grossTotal = (float) $booking['unit_price'] * $units
                + (float) $addonTotalQuery->fetchColumn();
            $discountPercent = $status === 'confirmed'
                ? (float) $discountInput
                : (float) $booking['discount_percent'];
            $discountAmount = round($grossTotal * $discountPercent / 100, 2);
            $totalPrice = number_format(max(0, $grossTotal - $discountAmount), 2, '.', '');

                        $receivedQuery = $pdo->prepare(
                                "SELECT COALESCE(SUM(amount), 0) FROM payments
                                 WHERE reservation_id = :reservation_id
                                     AND payment_type <> 'refund' AND status = 'verified'"
                        );
                        $receivedQuery->execute(['reservation_id' => $booking['id']]);
                        $receivedAmount = (float) $receivedQuery->fetchColumn();
            $existingRefundQuery = $pdo->prepare(
                "SELECT COALESCE(SUM(amount), 0) FROM payments
                 WHERE reservation_id = :reservation_id
                   AND payment_type = 'refund' AND status IN ('pending', 'refunded')"
            );
            $existingRefundQuery->execute(['reservation_id' => $booking['id']]);
            $existingRefunds = max(
                (float) $booking['refund_amount'],
                (float) $existingRefundQuery->fetchColumn()
            );

            $refundPercent = 0.0;
            $refundReason = null;
            $refundTarget = 0.0;
            if ($status === 'cancelled') {
                $refundReason = $refundReasonInput;
                $refundPercent = $refundReason === 'owner_fault' ? 100.0 : 85.0;
                $remainingPaid = max(0, $receivedAmount - $existingRefunds);
                $refundTarget = round(
                    $existingRefunds + $remainingPaid * $refundPercent / 100,
                    2
                );
            } elseif ($status === 'confirmed') {
                $refundTarget = max(0, round($receivedAmount - (float) $totalPrice, 2));
            }
            if ($existingRefunds > $refundTarget + 0.001) {
                $pdo->rollBack();
                respond(409, ['error' => 'This adjustment cannot be reduced after a refund has already been initiated.']);
            }
            $cancelledAt = $status === 'cancelled' ? date('Y-m-d H:i:s') : null;
            $update = $pdo->prepare(
                'UPDATE reservations
                 SET starts_at = :starts_at, ends_at = :ends_at,
                     total_price = :total_price, status = :status,
                     discount_percent = :discount_percent,
                     discount_amount = :discount_amount,
                     cancellation_fee = :cancellation_fee,
                     refund_percent = :refund_percent,
                     refund_amount = :refund_amount,
                     refund_reason = :refund_reason,
                     cancelled_at = :cancelled_at
                 WHERE id = :id'
            );
            $update->execute([
                'starts_at' => $startAt->format('Y-m-d H:i:s'),
                'ends_at' => $endAt->format('Y-m-d H:i:s'),
                'total_price' => $totalPrice,
                'status' => $status,
                'discount_percent' => number_format($discountPercent, 2, '.', ''),
                'discount_amount' => number_format($discountAmount, 2, '.', ''),
                'cancellation_fee' => number_format(
                    $status === 'cancelled' ? max(0, $receivedAmount - $refundTarget) : 0,
                    2,
                    '.',
                    ''
                ),
                'refund_percent' => number_format($refundPercent, 2, '.', ''),
                'refund_amount' => number_format($refundTarget, 2, '.', ''),
                'refund_reason' => $refundReason,
                'cancelled_at' => $cancelledAt,
                'id' => $booking['id'],
            ]);

            $oldValues = [
                'status' => $booking['status'],
                'starts_at' => $booking['starts_at'],
                'ends_at' => $booking['ends_at'],
                'total_price' => $booking['total_price'],
            ];
            $newValues = [
                'status' => $status,
                'starts_at' => $startAt->format('Y-m-d H:i:s'),
                'ends_at' => $endAt->format('Y-m-d H:i:s'),
                'total_price' => $totalPrice,
                'discount_percent' => $discountPercent,
                'discount_amount' => $discountAmount,
                'refund_percent' => $refundPercent,
                'refund_amount' => $refundTarget,
                'refund_reason' => $refundReason,
            ];
            $history = $pdo->prepare(
                'INSERT INTO reservation_history
                    (reservation_id, performed_by, action, old_values, new_values)
                 VALUES (:reservation_id, :performed_by, :action, :old_values, :new_values)'
            );
            $history->execute([
                'reservation_id' => $booking['id'],
                'performed_by' => $actor['id'],
                'action' => $status === 'cancelled'
                    ? 'cancelled'
                    : ($discountPercent > 0 && $status === 'confirmed'
                        ? 'discount_applied'
                        : ($status !== $booking['status'] ? 'status_changed' : 'rescheduled')),
                'old_values' => json_encode($oldValues, JSON_THROW_ON_ERROR),
                'new_values' => json_encode($newValues, JSON_THROW_ON_ERROR),
            ]);
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }

        respond(200, ['message' => 'Reservation updated.', 'reservation' => $newValues]);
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
            || !valid_supported_mobile_number($phone)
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
        $remoteIp = $_SERVER['REMOTE_ADDR'] ?? 'unknown';
        $ipAddress = is_string($remoteIp) && filter_var($remoteIp, FILTER_VALIDATE_IP)
            ? $remoteIp
            : 'unknown';
        $ipHash = secure_hash($ipAddress);
        $lookup = database()->prepare(
            'SELECT id, full_name, email, phone, password_hash, role,
                    account_status, must_change_password, email_verified_at
             FROM users
             WHERE email = :email OR phone = :phone
             LIMIT 1'
        );
        $lookup->execute(['email' => $identity, 'phone' => $identity]);
        $user = $lookup->fetch();
        $userId = $user === false ? null : (int) $user['id'];
        $identityLabel = $user === false
            ? mask_login_identity($identity)
            : $user['full_name'];

        $lockout = database()->prepare(
            'SELECT failure_count,
                    last_failed_at >=
                        (CURRENT_TIMESTAMP - INTERVAL 24 HOUR) AS recent,
                    locked_until IS NOT NULL
                        AND locked_until <= CURRENT_TIMESTAMP AS cooldown_expired,
                    CASE
                        WHEN locked_until > CURRENT_TIMESTAMP
                        THEN GREATEST(
                            1,
                            TIMESTAMPDIFF(SECOND, CURRENT_TIMESTAMP, locked_until)
                        )
                        ELSE 0
                    END AS retry_after
             FROM login_ip_lockouts
             WHERE ip_hash = :ip'
        );
        $lockout->execute(['ip' => $ipHash]);
        $activeLockout = $lockout->fetch();
        if ($activeLockout !== false && (int) $activeLockout['retry_after'] > 0) {
            $retryAfter = (int) $activeLockout['retry_after'];
            record_login_attempt(
                database(),
                $identityHash,
                $identityLabel,
                $ipHash,
                $ipAddress,
                $userId,
                'throttle',
                100
            );
            record_login_security_event(
                database(),
                secure_hash('login-cooldown:' . $ipHash . ':' . gmdate('YmdHi')),
                'high',
                'login_cooldown',
                $ipHash,
                $ipAddress,
                $identityHash,
                [
                    'failed_attempts' => (int) $activeLockout['failure_count'],
                    'retry_after' => $retryAfter,
                ]
            );
            header('Retry-After: ' . $retryAfter);
            respond(429, [
                'error' => 'Sign-in is temporarily locked after repeated incorrect passwords.',
                'retry_after' => $retryAfter,
            ]);
        }
        $cooldownHistory = $activeLockout !== false
            && (int) $activeLockout['recent'] === 1
            && (int) $activeLockout['failure_count'] >= 9;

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
            record_login_security_event(
                database(),
                secure_hash("login-spray:{$ipHash}:{$bucket}"),
                'high',
                'credential_spray',
                $ipHash,
                $ipAddress,
                $identityHash,
                [
                    'failed_attempts' => (int) ($ipStats['failures'] ?? 0),
                    'distinct_identities' => (int) ($ipStats['identities'] ?? 0),
                    'identity_failures' => $identityFailures,
                    'risk_score' => $risk['score'],
                ]
            );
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

        if (
            !$captchaConfigured
            && $cooldownHistory
            && $risk['decision'] === 'throttle'
        ) {
            $risk['decision'] = 'allow';
        }

        if ($risk['decision'] !== 'allow') {
            record_login_attempt(
                database(),
                $identityHash,
                $identityLabel,
                $ipHash,
                $ipAddress,
                $userId,
                $risk['decision'],
                $risk['score']
            );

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

        $attemptId = record_login_attempt(
            database(),
            $identityHash,
            $identityLabel,
            $ipHash,
            $ipAddress,
            $userId,
            'allow',
            $risk['score']
        );
        if ($accepted) {
            $markSuccess = database()->prepare(
                'UPDATE login_attempts
                 SET succeeded = 1, user_id = :user_id
                 WHERE id = :id'
            );
            $markSuccess->execute(['user_id' => $userId, 'id' => $attemptId]);
        }

        if (!$accepted) {
            if (!$passwordMatches) {
                $pdo = database();
                $pdo->beginTransaction();
                try {
                    $createLockout = $pdo->prepare(
                        'INSERT IGNORE INTO login_ip_lockouts
                            (ip_hash, failure_count, last_failed_at)
                         VALUES (:ip, 0, CURRENT_TIMESTAMP)'
                    );
                    $createLockout->execute(['ip' => $ipHash]);
                    $lockoutStateQuery = $pdo->prepare(
                        'SELECT failure_count, lockout_level,
                                last_failed_at >=
                                    (CURRENT_TIMESTAMP - INTERVAL 24 HOUR) AS recent,
                                locked_until IS NOT NULL
                                    AND locked_until <= CURRENT_TIMESTAMP AS cooldown_expired
                         FROM login_ip_lockouts
                         WHERE ip_hash = :ip
                         FOR UPDATE'
                    );
                    $lockoutStateQuery->execute(['ip' => $ipHash]);
                    $lockoutState = $lockoutStateQuery->fetch();
                    $nextLockout = next_login_lockout_state(
                        (int) $lockoutState['failure_count'],
                        (int) $lockoutState['lockout_level'],
                        (int) $lockoutState['recent'] === 1,
                        (int) $lockoutState['cooldown_expired'] === 1
                    );
                    $failureCount = $nextLockout['failure_count'];
                    $lockoutLevel = $nextLockout['lockout_level'];
                    $cooldownSeconds = $nextLockout['cooldown_seconds'];
                    $saveLockout = $pdo->prepare(
                        'UPDATE login_ip_lockouts
                         SET failure_count = :failure_count,
                             lockout_level = :lockout_level,
                             last_failed_at = CURRENT_TIMESTAMP,
                             locked_until = ' . ($cooldownSeconds > 0
                                ? 'DATE_ADD(CURRENT_TIMESTAMP, INTERVAL '
                                    . $cooldownSeconds . ' SECOND)'
                                : 'NULL') . '
                         WHERE ip_hash = :ip'
                    );
                    $saveLockout->execute([
                        'failure_count' => $failureCount,
                        'lockout_level' => $lockoutLevel,
                        'ip' => $ipHash,
                    ]);
                    $pdo->commit();
                } catch (Throwable $error) {
                    if ($pdo->inTransaction()) {
                        $pdo->rollBack();
                    }
                    throw $error;
                }

                if ($cooldownSeconds > 0) {
                    record_login_security_event(
                        $pdo,
                        secure_hash('login-cooldown:' . $ipHash . ':' . gmdate('YmdHi')),
                        'high',
                        'login_cooldown',
                        $ipHash,
                        $ipAddress,
                        $identityHash,
                        [
                            'failed_attempts' => $failureCount,
                            'cooldown_seconds' => $cooldownSeconds,
                        ]
                    );
                    header('Retry-After: ' . $cooldownSeconds);
                    respond(429, [
                        'error' => 'Sign-in is temporarily locked after repeated incorrect passwords.',
                        'retry_after' => $cooldownSeconds,
                    ]);
                }
            }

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
        $user = require_role('guest', 'staff', 'manager', 'system_admin');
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
            || !valid_supported_mobile_number($phone)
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

        $changedFields = [];
        if ($name !== $user['full_name']) {
            $changedFields[] = 'full_name';
        }
        if ($phone !== $user['phone']) {
            $changedFields[] = 'phone';
        }

        $pdo->beginTransaction();
        try {
            $update = $pdo->prepare(
                'UPDATE users
                 SET full_name = :name, phone = :phone
                 WHERE id = :id
                   AND role IN (\'guest\', \'staff\', \'manager\', \'system_admin\')
                   AND account_status = \'active\''
            );
            $update->execute([
                'name' => $name,
                'phone' => $phone,
                'id' => $user['id'],
            ]);
            if ($changedFields !== [] && $user['role'] !== 'guest') {
                record_manager_audit(
                    $pdo,
                    (int) $user['id'],
                    'profile_updated',
                    'user',
                    (int) $user['id'],
                    ['updated_fields' => $changedFields]
                );
            }
            $pdo->commit();
        } catch (PDOException $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            if ($error->getCode() === '23000') {
                respond(409, ['error' => 'That phone number is already used by another account.']);
            }
            throw $error;
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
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
            'SELECT r.id, r.reference_code, guest.full_name AS guest_name,
                    guest.email AS guest_email, guest.phone AS guest_phone,
                    accommodation.id AS accommodation_id,
                    accommodation.name AS accommodation_name,
                    r.starts_at, r.ends_at, r.guest_count, r.status,
                                        r.total_price, r.discount_percent, r.discount_amount,
                                        r.refund_percent, r.refund_amount, r.refund_reason,
                                        r.created_at, r.cancelled_at,
                                        (SELECT COALESCE(SUM(payment.amount), 0)
                                         FROM payments AS payment
                                         WHERE payment.reservation_id = r.id
                                             AND payment.payment_type <> \'refund\'
                                             AND payment.status = \'verified\') AS paid_amount,
                                        (SELECT COALESCE(SUM(payment.amount), 0)
                                         FROM payments AS payment
                                         WHERE payment.reservation_id = r.id
                                             AND payment.payment_type = \'refund\'
                                             AND payment.status = \'pending\') AS refund_pending,
                                        (SELECT COALESCE(SUM(payment.amount), 0)
                                         FROM payments AS payment
                                         WHERE payment.reservation_id = r.id
                                             AND payment.payment_type = \'refund\'
                                             AND payment.status = \'refunded\') AS refund_paid
             FROM reservations AS r
             JOIN users AS guest ON guest.id = r.guest_id
             JOIN accommodations AS accommodation
               ON accommodation.id = r.accommodation_id
             ORDER BY r.created_at DESC'
        )->fetchAll();
                $reservations = attach_reservation_addons(database(), $reservations);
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
        $accommodations = attach_accommodation_images(database(), $accommodations);
        $accommodations = attach_accommodation_addons(database(), $accommodations);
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
        $contentType = strtolower(trim(explode(
            ';',
            $_SERVER['CONTENT_TYPE'] ?? ''
        )[0]));
        if ($contentType !== 'multipart/form-data') {
            respond(415, ['error' => 'Accommodation creation must use multipart form data.']);
        }

        $input = $_POST;
        if (($input['confirm'] ?? null) !== '1') {
            respond(422, ['error' => 'Confirm creation of this accommodation.']);
        }

        $addons = validate_accommodation_addons($input['add_ons'] ?? '[]');
        $images = validate_accommodation_image_uploads(
            $_FILES['images'] ?? $_FILES['image'] ?? null
        );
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
        $uploadedImagePaths = [];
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
                'is_public' => (int) ($isPublicInput === '1'),
            ]);
            $accommodationId = (int) $pdo->lastInsertId();
            replace_accommodation_addons($pdo, $accommodationId, $addons, false);
            foreach ($images as $image) {
                $savedImage = save_accommodation_image($pdo, $accommodationId, $name, $image);
                $uploadedImagePaths[] = $savedImage['filesystem_path'];
            }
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
                    'is_public' => $isPublicInput === '1',
                    'image_changed' => $images !== [],
                    'addon_count' => count($addons),
                ]
            );
            $pdo->commit();
        } catch (PDOException $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            foreach ($uploadedImagePaths as $uploadedImagePath) {
                if (is_file($uploadedImagePath) && !unlink($uploadedImagePath)) {
                    throw new RuntimeException('The failed accommodation image could not be removed.', 0, $error);
                }
            }
            if ($error->getCode() === '23000') {
                respond(409, ['error' => 'An accommodation already uses that name.']);
            }
            throw $error;
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            foreach ($uploadedImagePaths as $uploadedImagePath) {
                if (is_file($uploadedImagePath) && !unlink($uploadedImagePath)) {
                    throw new RuntimeException('The failed accommodation image could not be removed.', 0, $error);
                }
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
        $hasAddonUpdate = array_key_exists('add_ons', $input);
        $addons = $hasAddonUpdate
            ? validate_accommodation_addons($input['add_ons'])
            : [];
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

        $images = validate_accommodation_image_uploads(
            $_FILES['images'] ?? $_FILES['image'] ?? null
        );
        $hasImageUpload = $images !== [];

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
        $uploadedImagePaths = [];
        $pdo->beginTransaction();
        try {
            $lookup = $pdo->prepare(
                'SELECT accommodation.id, accommodation.name,
                        accommodation.description, accommodation.type_id,
                        accommodation.capacity, accommodation.price,
                        accommodation.pricing_unit, accommodation.is_public,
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
            if ($hasAddonUpdate) {
                replace_accommodation_addons($pdo, $id, $addons);
            }

            $changedFields = array_values(array_filter([
                $accommodation['name'] !== $name ? 'name' : null,
                $accommodation['description'] !== ($description === '' ? null : $description)
                    ? 'description'
                    : null,
                (int) $accommodation['type_id'] !== (int) $typeId ? 'category' : null,
                (int) $accommodation['capacity'] !== (int) $capacity ? 'capacity' : null,
                (float) $accommodation['price'] !== (float) $price ? 'price' : null,
                $accommodation['pricing_unit'] !== $pricingUnit ? 'pricing_unit' : null,
                (bool) $accommodation['is_public'] !== ($isPublicInput === '1')
                    ? 'visibility'
                    : null,
                $hasAddonUpdate ? 'add_ons' : null,
            ]));

            if ($hasImageUpload) {
                foreach ($images as $image) {
                    $savedImage = save_accommodation_image($pdo, $id, $name, $image);
                    $uploadedImagePaths[] = $savedImage['filesystem_path'];
                }
                $changedFields[] = 'image';
            }

            record_manager_audit(
                $pdo,
                (int) $manager['id'],
                'accommodation_updated',
                'accommodation',
                $id,
                ['name' => $name, 'changed_fields' => $changedFields]
            );
            $pdo->commit();
        } catch (PDOException $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            foreach ($uploadedImagePaths as $uploadedImagePath) {
                if (is_file($uploadedImagePath) && !unlink($uploadedImagePath)) {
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
            foreach ($uploadedImagePaths as $uploadedImagePath) {
                if (is_file($uploadedImagePath) && !unlink($uploadedImagePath)) {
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
                    log.details, log.created_at,
                    manager.full_name AS actor_name,
                    target.full_name AS target_name
             FROM manager_audit_log AS log
             LEFT JOIN users AS manager ON manager.id = log.manager_id
             LEFT JOIN users AS target
               ON log.entity_type = \'user\' AND target.id = log.entity_id
             ORDER BY log.created_at DESC
             LIMIT 50'
        )->fetchAll();
        foreach ($entries as &$entry) {
            $entry['details'] = json_decode($entry['details'] ?? 'null', true);
        }
        unset($entry);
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
            'SELECT severity, event_type, ip_address, details, occurrences,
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

    if ($method === 'GET' && $route === 'manager/login-activity') {
        require_role('manager', 'system_admin');
        $pdo = database();
        $logins = $pdo->query(
            'SELECT COALESCE(user.full_name, attempt.identity_label) AS identity,
                    attempt.ip_address, attempt.attempted_at
             FROM login_attempts AS attempt
             LEFT JOIN users AS user ON user.id = attempt.user_id
             WHERE attempt.succeeded = 1
               AND attempt.attempted_at >=
                   (CURRENT_TIMESTAMP - INTERVAL 24 HOUR)
             ORDER BY attempt.attempted_at DESC
             LIMIT 50'
        )->fetchAll();
        $attempts = $pdo->query(
            'SELECT attempt.identity_label AS identity,
                    attempt.ip_address, attempt.decision, attempt.risk_score,
                    attempt.attempted_at,
                    CASE
                        WHEN lockout.last_failed_at >=
                            (CURRENT_TIMESTAMP - INTERVAL 24 HOUR)
                        THEN lockout.failure_count
                        ELSE 1
                    END AS failure_count,
                    CASE
                        WHEN lockout.locked_until > CURRENT_TIMESTAMP
                        THEN lockout.locked_until
                        ELSE NULL
                    END AS locked_until
             FROM login_attempts AS attempt
             LEFT JOIN login_ip_lockouts AS lockout
               ON lockout.ip_hash = attempt.ip_hash
             WHERE attempt.succeeded = 0
               AND attempt.attempted_at >=
                   (CURRENT_TIMESTAMP - INTERVAL 24 HOUR)
             ORDER BY attempt.attempted_at DESC
             LIMIT 50'
        )->fetchAll();
        respond(200, ['logins' => $logins, 'attempts' => $attempts]);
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
            || !valid_supported_mobile_number($phone)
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
            || !valid_supported_mobile_number($phone)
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
                ['changed_fields' => array_values(array_filter([
                    $old['full_name'] !== $name ? 'full_name' : null,
                    $old['email'] !== $email ? 'email' : null,
                    $old['phone'] !== $phone ? 'phone' : null,
                ]))]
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

    if ($method === 'GET' && $route === 'manager/payment-report') {
        require_role('manager', 'system_admin');
        $startInput = $_GET['start'] ?? null;
        $endInput = $_GET['end'] ?? null;
        $rangeStart = $startInput === null ? null : parse_reservation_date($startInput);
        $rangeEnd = $endInput === null ? null : parse_reservation_date($endInput);
        if (
            ($startInput === null) !== ($endInput === null)
            || ($startInput !== null && ($rangeStart === null || $rangeEnd === null || $rangeEnd < $rangeStart))
        ) {
            respond(422, ['error' => 'Choose a valid payment report date range.']);
        }

        $sql =
            "SELECT payment.id, payment.reservation_id, payment.amount, payment.payment_type,
                    payment.method, payment.status, payment.provider_reference,
                    payment.verified_at, reservation.reference_code,
                    accommodation.name AS accommodation_name,
                    guest.full_name AS guest_name
             FROM payments AS payment
             JOIN reservations AS reservation ON reservation.id = payment.reservation_id
             JOIN accommodations AS accommodation ON accommodation.id = reservation.accommodation_id
             JOIN users AS guest ON guest.id = reservation.guest_id
             WHERE ((payment.payment_type <> 'refund' AND payment.status = 'verified')
                    OR (payment.payment_type = 'refund' AND payment.status = 'refunded'))";
        $parameters = [];
        if ($rangeStart !== null && $rangeEnd !== null) {
            $sql .= ' AND payment.verified_at >= :start_at
                      AND payment.verified_at < DATE_ADD(:end_at, INTERVAL 1 DAY)';
            $parameters = [
                'start_at' => $rangeStart->format('Y-m-d 00:00:00'),
                'end_at' => $rangeEnd->format('Y-m-d 00:00:00'),
            ];
        }
        $sql .= ' ORDER BY payment.verified_at DESC, payment.id DESC';
        $query = database()->prepare($sql);
        $query->execute($parameters);
        $payments = $query->fetchAll();
                $adjustmentSql =
                        "SELECT reservation.id, reservation.reference_code,
                                        reservation.total_price, reservation.discount_percent,
                                        reservation.discount_amount, reservation.refund_percent,
                                        reservation.refund_amount, reservation.refund_reason,
                                        reservation.status, reservation.updated_at AS verified_at,
                                        (SELECT COALESCE(SUM(received.amount), 0)
                                         FROM payments AS received
                                         WHERE received.reservation_id = reservation.id
                                             AND received.payment_type <> 'refund'
                                             AND received.status = 'verified') AS received_amount,
                                        accommodation.name AS accommodation_name,
                                        guest.full_name AS guest_name
                         FROM reservations AS reservation
                         JOIN accommodations AS accommodation
                             ON accommodation.id = reservation.accommodation_id
                         JOIN users AS guest ON guest.id = reservation.guest_id
                         WHERE (reservation.status = 'cancelled'
                                        OR (reservation.status = 'confirmed'
                                                AND reservation.discount_percent > 0))
                             AND NOT EXISTS (
                                        SELECT 1 FROM payments AS refund
                                        WHERE refund.reservation_id = reservation.id
                                            AND refund.payment_type = 'refund'
                                            AND refund.status = 'refunded'
                             )
                             AND EXISTS (
                                        SELECT 1 FROM payments AS received
                                        WHERE received.reservation_id = reservation.id
                                            AND received.payment_type <> 'refund'
                                            AND received.status = 'verified'
                             )";
                $adjustmentParameters = [];
                if ($rangeStart !== null && $rangeEnd !== null) {
                        $adjustmentSql .= ' AND reservation.updated_at >= :adjustment_start
                                                                AND reservation.updated_at < DATE_ADD(:adjustment_end, INTERVAL 1 DAY)';
                        $adjustmentParameters = [
                                'adjustment_start' => $rangeStart->format('Y-m-d 00:00:00'),
                                'adjustment_end' => $rangeEnd->format('Y-m-d 00:00:00'),
                        ];
                }
                $adjustmentQuery = database()->prepare($adjustmentSql);
                $adjustmentQuery->execute($adjustmentParameters);
                $refundAdjustments = $adjustmentQuery->fetchAll();
        $receivedByReservation = [];
        foreach ($payments as $payment) {
            if ($payment['payment_type'] !== 'refund') {
                $reservationId = (int) $payment['reservation_id'];
                $receivedByReservation[$reservationId] = ($receivedByReservation[$reservationId] ?? 0)
                    + (float) $payment['amount'];
            }
        }
        $receivedTotal = 0.0;
        $refundedTotal = 0.0;
        $refundedByReservation = [];
        $reportPayments = [];
        foreach ($payments as $payment) {
            $payment['id'] = (int) $payment['id'];
            $payment['amount'] = (float) $payment['amount'];
            $reservationId = (int) $payment['reservation_id'];
            if ($payment['payment_type'] === 'refund') {
                $availableToRefund = max(
                    0,
                    ($receivedByReservation[$reservationId] ?? 0)
                        - ($refundedByReservation[$reservationId] ?? 0)
                );
                $payment['amount'] = min($payment['amount'], $availableToRefund);
                if ($payment['amount'] <= 0) {
                    continue;
                }
                $refundedByReservation[$reservationId] = ($refundedByReservation[$reservationId] ?? 0)
                    + $payment['amount'];
                $refundedTotal += $payment['amount'];
            } else {
                $receivedTotal += $payment['amount'];
            }
            $reportPayments[] = $payment;
        }
        $payments = $reportPayments;
        foreach ($refundAdjustments as $adjustment) {
            $amount = (float) $adjustment['refund_amount'];
            $receivedAmount = (float) $adjustment['received_amount'];
            if ($amount <= 0) {
                if ($adjustment['status'] === 'cancelled') {
                    $refundPercent = (float) $adjustment['refund_percent'];
                    if ($refundPercent <= 0) {
                        $refundPercent = $adjustment['refund_reason'] === 'guest_request'
                            ? 85.0
                            : 100.0;
                    }
                    $amount = round($receivedAmount * $refundPercent / 100, 2);
                } else {
                    $amount = max(0, round(
                        $receivedAmount - (float) $adjustment['total_price'],
                        2
                    ));
                }
            }
            $amount = min($amount, $receivedAmount);
            if ($amount <= 0) {
                continue;
            }
            $payments[] = [
                'id' => 'adjustment-' . $adjustment['id'],
                'amount' => $amount,
                'payment_type' => 'refund',
                'method' => null,
                'status' => 'refunded',
                'provider_reference' => null,
                'verified_at' => $adjustment['verified_at'],
                'reference_code' => $adjustment['reference_code'],
                'accommodation_name' => $adjustment['accommodation_name'],
                'guest_name' => $adjustment['guest_name'],
            ];
            $refundedTotal += $amount;
        }
        usort(
            $payments,
            static fn (array $left, array $right): int => strcmp(
                (string) $right['verified_at'],
                (string) $left['verified_at']
            )
        );
        respond(200, [
            'payments' => $payments,
            'received_total' => number_format($receivedTotal, 2, '.', ''),
            'refunded_total' => number_format($refundedTotal, 2, '.', ''),
            'net_total' => number_format(max(0, $receivedTotal - $refundedTotal), 2, '.', ''),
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
