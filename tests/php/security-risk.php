<?php
declare(strict_types=1);

require dirname(__DIR__, 2) . '/api/login-risk.php';

function expect(bool $condition, string $description): void
{
    if (!$condition) {
        throw new RuntimeException("Failed: {$description}");
    }
}

$lowRisk = classify_login_risk(0, 0, 0, false, 0);
expect($lowRisk['decision'] === 'allow', 'ordinary login is allowed');
expect($lowRisk['score'] === 0, 'ordinary login has no risk points');

$mediumRisk = classify_login_risk(0, 0, 5, false, 1);
expect($mediumRisk['decision'] === 'throttle', 'suspicious login is throttled');
expect($mediumRisk['retry_after'] > 0, 'throttling has a retry delay');
expect(!$mediumRisk['alert'], 'single-identity risk is not a spray alert');

$sprayRisk = classify_login_risk(30, 12, 2, false, 0);
expect($sprayRisk['decision'] === 'throttle', 'shared-IP spray is throttled');
expect($sprayRisk['alert'], 'shared-IP spray raises an alert');

$severeIdentityRisk = classify_login_risk(30, 1, 30, false, 0);
expect($severeIdentityRisk['decision'] === 'deny', 'severe identity attack is denied');

$rememberedDeviceRisk = classify_login_risk(0, 0, 30, true, 0);
expect(
    $rememberedDeviceRisk['decision'] === 'allow',
    'remembered device reduces risk but does not skip password validation'
);

$sharedNetworkKnownDevice = classify_login_risk(30, 12, 2, true, 0);
expect(
    $sharedNetworkKnownDevice['alert'],
    'remembered device does not suppress a shared-IP spray alert'
);

expect(login_cooldown_seconds(5) === 0, 'cooldown starts only after five failed passwords');
expect(login_cooldown_seconds(6) === 30, 'sixth failed password starts a 30 second cooldown');
expect(login_cooldown_seconds(7) === 60, 'next failed password doubles cooldown to 60 seconds');
expect(login_cooldown_seconds(8) === 120, 'next failed password doubles cooldown to 120 seconds');
expect(login_cooldown_seconds(30) === 86400, 'cooldown has a 24 hour maximum');

fwrite(STDOUT, "Login risk classifier checks passed.\n");
