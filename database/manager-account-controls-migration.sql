USE resort_reservation;

ALTER TABLE users
    MODIFY COLUMN account_status
        ENUM('pending_verification', 'active', 'suspended', 'deleted')
        NOT NULL DEFAULT 'pending_verification';

UPDATE users
SET account_status = 'active'
WHERE role = 'guest' AND account_status = 'pending_verification';

CREATE TABLE account_identifier_blocks (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    identifier_type ENUM('email', 'phone') NOT NULL,
    identifier_value VARCHAR(190) NOT NULL,
    reason VARCHAR(500) NOT NULL,
    blocked_by BIGINT UNSIGNED NULL,
    source_user_id BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_account_identifier_block
        UNIQUE (identifier_type, identifier_value),
    CONSTRAINT fk_account_identifier_block_manager
        FOREIGN KEY (blocked_by) REFERENCES users(id) ON DELETE SET NULL,
    CONSTRAINT fk_account_identifier_block_user
        FOREIGN KEY (source_user_id) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_account_identifier_blocks_created (created_at)
) ENGINE=InnoDB;

CREATE TABLE manager_audit_log (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    manager_id BIGINT UNSIGNED NULL,
    action VARCHAR(60) NOT NULL,
    entity_type VARCHAR(60) NOT NULL,
    entity_id BIGINT UNSIGNED NULL,
    details JSON NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_manager_audit_log_manager
        FOREIGN KEY (manager_id) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_manager_audit_log_created (created_at),
    INDEX idx_manager_audit_log_entity (entity_type, entity_id, created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS guest_registration_attempts (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    ip_hash CHAR(64) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_guest_registration_attempts_ip_created (ip_hash, created_at)
) ENGINE=InnoDB;
