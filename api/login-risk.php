<?php
declare(strict_types=1);

function classify_login_risk(
    int $ipFailures,
    int $failedIdentities,
    int $identityFailures,
    bool $knownDevice,
    int $suspiciousHeaders
): array {
    $score = 0;

    if ($ipFailures >= 8) {
        $score += 20;
    }

    if ($ipFailures >= 20 && $failedIdentities >= 6) {
        $score += 25;
    }

    if ($identityFailures >= 5) {
        $score += 25;
    }

    if ($identityFailures >= 10) {
        $score += 20;
    }

    $score += min(20, $suspiciousHeaders * 10);

    $sprayDetected = $ipFailures >= 30
        && $failedIdentities >= 12
        && $ipFailures >= $failedIdentities * 2;
    $identityAttackDetected = $identityFailures >= 30 && !$knownDevice;

    if ($identityAttackDetected) {
        return [
            'decision' => 'deny',
            'score' => 100,
            'retry_after' => 0,
            'alert' => false,
        ];
    }

    if ($sprayDetected) {
        return [
            'decision' => 'throttle',
            'score' => 100,
            'retry_after' => 30,
            'alert' => true,
        ];
    }

    if ($knownDevice) {
        $score = max(0, $score - 35);
    }

    if ($score >= 35) {
        return [
            'decision' => 'throttle',
            'score' => $score,
            'retry_after' => min(30, 5 + $score - 35),
            'alert' => false,
        ];
    }

    return [
        'decision' => 'allow',
        'score' => $score,
        'retry_after' => 0,
        'alert' => false,
    ];
}

function login_cooldown_seconds(int $failureCount): int
{
    if ($failureCount < 6) {
        return 0;
    }

    return min(86400, 30 * (2 ** min(12, $failureCount - 6)));
}
