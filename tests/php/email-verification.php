<?php
declare(strict_types=1);

require dirname(__DIR__, 2) . '/api/email.php';

putenv('RESORT_EMAIL_VERIFICATION_ENABLED=false');
if (email_verification_enabled()) {
    throw new RuntimeException('Email verification should be disabled by default.');
}

putenv('RESORT_EMAIL_VERIFICATION_ENABLED=true');
if (!email_verification_enabled()) {
    throw new RuntimeException('Email verification should be enabled by the true setting.');
}

putenv('RESORT_EMAIL_VERIFICATION_ENABLED=false');
if (normalize_phone_identifier('+1 (555) 234-5678') !== '+15552345678') {
    throw new RuntimeException('Phone identifiers were not normalized consistently.');
}
if (normalize_phone_identifier('0015552345678') !== '+15552345678') {
    throw new RuntimeException('International phone prefix was not normalized.');
}
if (normalize_phone_identifier('123') !== null) {
    throw new RuntimeException('Invalid short phone identifier was accepted.');
}

for ($attempt = 0; $attempt < 500; $attempt++) {
    $code = generate_email_verification_code();
    if (preg_match('/^[0-9]{6}$/', $code) !== 1) {
        throw new RuntimeException('Generated verification code was not six digits.');
    }
}

fwrite(STDOUT, "Email verification code checks passed.\n");
