USE resort_reservation;

ALTER TABLE login_attempts
    ADD COLUMN identity_label VARCHAR(190) NOT NULL DEFAULT 'Unknown account',
    ADD COLUMN ip_address VARCHAR(45) NOT NULL DEFAULT 'unknown',
    ADD COLUMN user_id BIGINT UNSIGNED NULL,
    ADD INDEX idx_login_recent_activity (succeeded, attempted_at),
    ADD CONSTRAINT fk_login_attempts_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE login_ip_lockouts (
    ip_hash CHAR(64) PRIMARY KEY,
    failure_count INT UNSIGNED NOT NULL DEFAULT 0,
    locked_until DATETIME NULL,
    last_failed_at DATETIME NOT NULL,
    INDEX idx_login_ip_lockouts_locked_until (locked_until)
) ENGINE=InnoDB;

ALTER TABLE security_events
    ADD COLUMN ip_address VARCHAR(45) NOT NULL DEFAULT 'unknown';
