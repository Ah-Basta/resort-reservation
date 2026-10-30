USE resort_reservation;

ALTER TABLE users
    ADD COLUMN email_verified_at DATETIME NULL AFTER email;

CREATE TABLE email_verifications (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT UNSIGNED NOT NULL,
    verification_hash VARCHAR(255) NOT NULL,
    request_ip_hash CHAR(64) NOT NULL,
    expires_at DATETIME NOT NULL,
    verified_at DATETIME NULL,
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_email_verifications_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_email_verifications_user_created (user_id, created_at),
    INDEX idx_email_verifications_expiry (expires_at, verified_at),
    INDEX idx_email_verifications_ip_created (request_ip_hash, created_at)
) ENGINE=InnoDB;
