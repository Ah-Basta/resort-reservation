USE resort_reservation;

ALTER TABLE login_attempts
    DROP INDEX idx_login_identity_attempted,
    DROP INDEX idx_login_ip_attempted,
    ADD COLUMN decision ENUM('allow', 'throttle', 'deny')
        NOT NULL DEFAULT 'allow',
    ADD COLUMN risk_score TINYINT UNSIGNED NOT NULL DEFAULT 0,
    ADD INDEX idx_login_identity_attempted
        (identity_hash, succeeded, attempted_at),
    ADD INDEX idx_login_ip_attempted
        (ip_hash, succeeded, attempted_at),
    ADD INDEX idx_login_ip_decision_attempted
        (ip_hash, decision, attempted_at);

CREATE TABLE login_devices (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT UNSIGNED NOT NULL,
    token_hash CHAR(64) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NOT NULL,
    revoked_at DATETIME NULL,
    CONSTRAINT uq_login_devices_token UNIQUE (token_hash),
    CONSTRAINT fk_login_devices_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_login_devices_user_active (user_id, revoked_at, expires_at)
) ENGINE=InnoDB;

CREATE TABLE security_events (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    alert_key CHAR(64) NOT NULL,
    severity ENUM('medium', 'high', 'critical') NOT NULL,
    event_type VARCHAR(60) NOT NULL,
    ip_hash CHAR(64) NOT NULL,
    identity_hash CHAR(64) NULL,
    details JSON NULL,
    occurrences INT UNSIGNED NOT NULL DEFAULT 1,
    first_seen_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_security_events_alert_key UNIQUE (alert_key),
    INDEX idx_security_events_severity_last_seen (severity, last_seen_at)
) ENGINE=InnoDB;
