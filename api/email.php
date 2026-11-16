<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/vendor/autoload.php';

use PHPMailer\PHPMailer\PHPMailer;

function email_verification_enabled(): bool
{
    return getenv('RESORT_EMAIL_VERIFICATION_ENABLED') === 'true';
}

function email_delivery_configured(): bool
{
    foreach ([
        'RESORT_MAIL_HOST',
        'RESORT_MAIL_PORT',
        'RESORT_MAIL_ENCRYPTION',
        'RESORT_MAIL_USERNAME',
        'RESORT_MAIL_PASSWORD',
        'RESORT_MAIL_FROM_ADDRESS',
        'RESORT_MAIL_FROM_NAME',
    ] as $key) {
        $value = getenv($key);
        if ($value === false || trim($value) === '') {
            return false;
        }
    }

    $port = filter_var(getenv('RESORT_MAIL_PORT'), FILTER_VALIDATE_INT);

    return filter_var(getenv('RESORT_MAIL_USERNAME'), FILTER_VALIDATE_EMAIL) !== false
        && filter_var(getenv('RESORT_MAIL_FROM_ADDRESS'), FILTER_VALIDATE_EMAIL) !== false
        && is_int($port)
        && $port >= 1
        && $port <= 65535
        && in_array(getenv('RESORT_MAIL_ENCRYPTION'), ['tls', 'ssl'], true);
}

function normalize_phone_identifier(string $phone): ?string
{
    $normalized = preg_replace('/[^0-9+]/', '', trim($phone));
    if (!is_string($normalized)) {
        return null;
    }

    $normalized = preg_replace('/(?!^)\+/', '', $normalized);
    if (str_starts_with($normalized, '00')) {
        $normalized = '+' . substr($normalized, 2);
    }
    $digits = preg_replace('/\D/', '', $normalized);
    if (!is_string($digits) || strlen($digits) < 7 || strlen($digits) > 15) {
        return null;
    }

    return $normalized;
}

function valid_supported_mobile_number(string $phone): bool
{
    $normalized = normalize_phone_identifier($phone);
    if ($normalized === null) {
        return false;
    }

    return preg_match(
        '/^(?:\+639\d{9}|\+1[2-9]\d{2}[2-9]\d{6}|\+447\d{9}|\+614\d{8}|\+65[89]\d{7})$/',
        $normalized
    ) === 1;
}

function generate_email_verification_code(): string
{
    return str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
}

function enforce_email_verification_ip_limit(PDO $pdo): string
{
    $ipHash = secure_hash((string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown'));
    $query = $pdo->prepare(
        'SELECT COUNT(*) FROM email_verifications
         WHERE request_ip_hash = :ip_hash
           AND created_at >= (CURRENT_TIMESTAMP - INTERVAL 1 HOUR)'
    );
    $query->execute(['ip_hash' => $ipHash]);
    if ((int) $query->fetchColumn() >= 10) {
        header('Retry-After: 3600');
        respond(429, ['error' => 'Too many verification requests were made. Try again later.']);
    }

    return $ipHash;
}

function send_email_verification(string $recipient, string $name, string $code): void
{
    if (!email_delivery_configured()) {
        throw new RuntimeException('Email delivery is not fully configured.');
    }

    $host = trim((string) getenv('RESORT_MAIL_HOST'));
    $port = (int) getenv('RESORT_MAIL_PORT');
    $encryption = (string) getenv('RESORT_MAIL_ENCRYPTION');
    if ($port < 1 || $port > 65535 || filter_var($recipient, FILTER_VALIDATE_EMAIL) === false) {
        throw new RuntimeException('Email delivery configuration or recipient is invalid.');
    }

    $safeName = htmlspecialchars($name, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $mail = new PHPMailer(true);
    $mail->isSMTP();
    $mail->Host = $host;
    $mail->SMTPAuth = true;
    $mail->Username = (string) getenv('RESORT_MAIL_USERNAME');
    $mail->Password = (string) getenv('RESORT_MAIL_PASSWORD');
    $mail->SMTPSecure = $encryption === 'ssl'
        ? PHPMailer::ENCRYPTION_SMTPS
        : PHPMailer::ENCRYPTION_STARTTLS;
    $mail->Port = $port;
    $mail->Timeout = 10;
    $mail->CharSet = PHPMailer::CHARSET_UTF8;
    $mail->setFrom(
        (string) getenv('RESORT_MAIL_FROM_ADDRESS'),
        (string) getenv('RESORT_MAIL_FROM_NAME')
    );
    $mail->addAddress($recipient, $name);
    $mail->isHTML(true);
    $mail->Subject = 'Your Resort Reservation verification code';
    $mail->Body = <<<HTML
        <div style="font-family:Arial,sans-serif;line-height:1.6;color:#242a29">
          <h2>Thanks for signing up, {$safeName}!</h2>
          <p>Use this six-digit code to verify your email address and activate your guest account:</p>
          <p style="font-size:28px;font-weight:bold;letter-spacing:8px">{$code}</p>
          <p>This code expires in 15 minutes. Do not share it with anyone.</p>
          <p>If you did not try to create an account, you can ignore this message.</p>
          <p>Thank you,<br>Resort Reservation</p>
        </div>
        HTML;
    $mail->AltBody = "Thanks for signing up, {$name}!\n\n"
        . "Your six-digit email verification code is: {$code}\n\n"
        . "It expires in 15 minutes. Do not share it with anyone.\n"
        . "If you did not try to create an account, you can ignore this message.\n\n"
        . "Thank you,\nResort Reservation";
    $mail->send();
}
