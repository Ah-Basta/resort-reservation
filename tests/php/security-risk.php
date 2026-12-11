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

expect(login_cooldown_seconds(9, 0) === 0, 'first nine failed passwords do not trigger a cooldown');
expect(login_cooldown_seconds(10, 0) === 30, 'tenth failed password starts a 30 second cooldown');
expect(login_cooldown_seconds(10, 1) === 60, 'second lockout doubles the cooldown to 60 seconds');
expect(login_cooldown_seconds(10, 2) === 120, 'third lockout doubles the cooldown to 120 seconds');
expect(login_cooldown_seconds(10, 12) === 86400, 'cooldown has a 24 hour maximum');

$afterCooldown = next_login_lockout_state(10, 1, true, true);
expect($afterCooldown['failure_count'] === 1, 'first failure after cooldown starts a fresh ten-try cycle');
expect($afterCooldown['lockout_level'] === 1, 'expired cooldown retains the escalation level');
expect($afterCooldown['cooldown_seconds'] === 0, 'first failure after cooldown does not immediately relock');

$secondLockout = next_login_lockout_state(9, 1, true, false);
expect($secondLockout['failure_count'] === 10, 'next lockout occurs after ten new failed passwords');
expect($secondLockout['lockout_level'] === 2, 'new lockout advances the escalation level');
expect($secondLockout['cooldown_seconds'] === 60, 'new lockout doubles the waiting time');

fwrite(STDOUT, "Login risk classifier checks passed.\n");
