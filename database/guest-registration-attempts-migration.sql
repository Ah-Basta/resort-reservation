USE resort_reservation;

CREATE TABLE IF NOT EXISTS guest_registration_attempts (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    ip_hash CHAR(64) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_guest_registration_attempts_ip_created (ip_hash, created_at)
) ENGINE=InnoDB;
