CREATE DATABASE IF NOT EXISTS resort_reservation
    CHARACTER SET utf8mb4
    COLLATE utf8mb4_unicode_ci;

USE resort_reservation;

CREATE TABLE users (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    full_name VARCHAR(150) NOT NULL,
    email VARCHAR(190) NOT NULL,
    email_verified_at DATETIME NULL,
    phone VARCHAR(30) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('guest', 'staff', 'manager', 'system_admin') NOT NULL DEFAULT 'guest',
    account_status ENUM('pending_verification', 'active', 'suspended', 'deleted')
        NOT NULL DEFAULT 'pending_verification',
    must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
    created_by BIGINT UNSIGNED NULL,
    last_login_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT uq_users_email UNIQUE (email),
    CONSTRAINT uq_users_phone UNIQUE (phone),
    CONSTRAINT fk_users_created_by FOREIGN KEY (created_by)
        REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_users_role_status (role, account_status)
) ENGINE=InnoDB;

CREATE TABLE team_messages (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    sender_id BIGINT UNSIGNED NOT NULL,
    recipient_id BIGINT UNSIGNED NOT NULL,
    body VARCHAR(2000) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    read_at DATETIME NULL,
    CONSTRAINT fk_team_messages_sender FOREIGN KEY (sender_id)
        REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_team_messages_recipient FOREIGN KEY (recipient_id)
        REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT chk_team_messages_not_self CHECK (sender_id <> recipient_id),
    INDEX idx_team_messages_inbox (recipient_id, read_at, created_at),
    INDEX idx_team_messages_thread (sender_id, recipient_id, created_at)
) ENGINE=InnoDB;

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

CREATE TABLE guest_registration_attempts (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    ip_hash CHAR(64) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_guest_registration_attempts_ip_created (ip_hash, created_at)
) ENGINE=InnoDB;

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

CREATE TABLE login_attempts (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    identity_hash CHAR(64) NOT NULL,
    identity_label VARCHAR(190) NOT NULL,
    ip_hash CHAR(64) NOT NULL,
    ip_address VARCHAR(45) NOT NULL,
    user_id BIGINT UNSIGNED NULL,
    succeeded BOOLEAN NOT NULL DEFAULT FALSE,
    decision ENUM('allow', 'throttle', 'deny') NOT NULL DEFAULT 'allow',
    risk_score TINYINT UNSIGNED NOT NULL DEFAULT 0,
    attempted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_login_attempts_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_login_identity_attempted (identity_hash, succeeded, attempted_at),
    INDEX idx_login_ip_attempted (ip_hash, succeeded, attempted_at),
    INDEX idx_login_ip_decision_attempted (ip_hash, decision, attempted_at),
    INDEX idx_login_recent_activity (succeeded, attempted_at)
) ENGINE=InnoDB;

CREATE TABLE login_ip_lockouts (
    ip_hash CHAR(64) PRIMARY KEY,
    failure_count INT UNSIGNED NOT NULL DEFAULT 0,
    lockout_level INT UNSIGNED NOT NULL DEFAULT 0,
    locked_until DATETIME NULL,
    last_failed_at DATETIME NOT NULL,
    INDEX idx_login_ip_lockouts_locked_until (locked_until)
) ENGINE=InnoDB;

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
    ip_address VARCHAR(45) NOT NULL,
    identity_hash CHAR(64) NULL,
    details JSON NULL,
    occurrences INT UNSIGNED NOT NULL DEFAULT 1,
    first_seen_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_security_events_alert_key UNIQUE (alert_key),
    INDEX idx_security_events_severity_last_seen (severity, last_seen_at)
) ENGINE=InnoDB;

CREATE TABLE accommodation_types (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    description TEXT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_accommodation_types_name UNIQUE (name)
) ENGINE=InnoDB;

CREATE TABLE accommodations (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    type_id BIGINT UNSIGNED NOT NULL,
    name VARCHAR(150) NOT NULL,
    description TEXT NULL,
    capacity INT UNSIGNED NOT NULL,
    price DECIMAL(10,2) NOT NULL,
    pricing_unit ENUM('hour', 'day', 'night') NOT NULL DEFAULT 'day',
    operational_status ENUM('active', 'maintenance', 'inactive')
        NOT NULL DEFAULT 'active',
    is_public BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT uq_accommodations_name UNIQUE (name),
    CONSTRAINT fk_accommodations_type FOREIGN KEY (type_id)
        REFERENCES accommodation_types(id) ON DELETE RESTRICT,
    CONSTRAINT chk_accommodations_capacity CHECK (capacity > 0),
    CONSTRAINT chk_accommodations_price CHECK (price >= 0),
    INDEX idx_accommodations_type_status (type_id, operational_status)
) ENGINE=InnoDB;

CREATE TABLE accommodation_images (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    accommodation_id BIGINT UNSIGNED NOT NULL,
    image_path VARCHAR(500) NOT NULL,
    alt_text VARCHAR(255) NULL,
    sort_order INT NOT NULL DEFAULT 0,
    CONSTRAINT fk_accommodation_images_accommodation
        FOREIGN KEY (accommodation_id)
        REFERENCES accommodations(id) ON DELETE CASCADE,
    INDEX idx_accommodation_images_order (accommodation_id, sort_order)
) ENGINE=InnoDB;

CREATE TABLE accommodation_addons (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    accommodation_id BIGINT UNSIGNED NOT NULL,
    name VARCHAR(120) NOT NULL,
    description VARCHAR(300) NULL,
    price DECIMAL(10,2) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT uq_accommodation_addon_name UNIQUE (accommodation_id, name),
    CONSTRAINT fk_accommodation_addons_accommodation
        FOREIGN KEY (accommodation_id)
        REFERENCES accommodations(id) ON DELETE CASCADE,
    CONSTRAINT chk_accommodation_addons_price CHECK (price >= 0),
    INDEX idx_accommodation_addons_area (accommodation_id)
) ENGINE=InnoDB;

CREATE TABLE reservations (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    reference_code VARCHAR(32) NOT NULL,
    guest_id BIGINT UNSIGNED NOT NULL,
    accommodation_id BIGINT UNSIGNED NOT NULL,
    starts_at DATETIME NOT NULL,
    ends_at DATETIME NOT NULL,
    guest_count INT UNSIGNED NOT NULL,
    unit_price DECIMAL(10,2) NOT NULL,
    pricing_unit ENUM('hour', 'day', 'night') NOT NULL,
    total_price DECIMAL(10,2) NOT NULL,
    discount_percent DECIMAL(5,2) NOT NULL DEFAULT 0,
    discount_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
    cancellation_fee DECIMAL(10,2) NOT NULL DEFAULT 0,
    refund_percent DECIMAL(5,2) NOT NULL DEFAULT 0,
    refund_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
    refund_reason VARCHAR(24) NULL,
    cancellation_policy_snapshot TEXT NULL,
    status ENUM('pending', 'confirmed', 'cancelled', 'completed', 'no_show')
        NOT NULL DEFAULT 'pending',
    cancellation_reason TEXT NULL,
    cancelled_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT uq_reservations_reference UNIQUE (reference_code),
    CONSTRAINT fk_reservations_guest FOREIGN KEY (guest_id)
        REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT fk_reservations_accommodation FOREIGN KEY (accommodation_id)
        REFERENCES accommodations(id) ON DELETE RESTRICT,
    CONSTRAINT chk_reservations_dates CHECK (ends_at > starts_at),
    CONSTRAINT chk_reservations_guests CHECK (guest_count > 0),
    CONSTRAINT chk_reservations_prices
        CHECK (unit_price >= 0 AND total_price >= 0 AND cancellation_fee >= 0),
    INDEX idx_reservations_availability
        (accommodation_id, status, starts_at, ends_at),
    INDEX idx_reservations_guest_created (guest_id, created_at)
) ENGINE=InnoDB;

CREATE TABLE reservation_addons (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    reservation_id BIGINT UNSIGNED NOT NULL,
    accommodation_addon_id BIGINT UNSIGNED NULL,
    addon_name VARCHAR(120) NOT NULL,
    unit_price DECIMAL(10,2) NOT NULL,
    quantity SMALLINT UNSIGNED NOT NULL,
    line_total DECIMAL(10,2) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_reservation_addons_reservation
        FOREIGN KEY (reservation_id)
        REFERENCES reservations(id) ON DELETE CASCADE,
    CONSTRAINT fk_reservation_addons_catalog
        FOREIGN KEY (accommodation_addon_id)
        REFERENCES accommodation_addons(id) ON DELETE SET NULL,
    CONSTRAINT chk_reservation_addons_prices
        CHECK (unit_price >= 0 AND line_total >= 0),
    CONSTRAINT chk_reservation_addons_quantity CHECK (quantity > 0),
    INDEX idx_reservation_addons_reservation (reservation_id)
) ENGINE=InnoDB;

CREATE TABLE payments (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    reservation_id BIGINT UNSIGNED NOT NULL,
    amount DECIMAL(10,2) NOT NULL,
    payment_type ENUM('deposit', 'balance', 'full_payment', 'refund') NOT NULL,
    method VARCHAR(50) NULL,
    status ENUM('pending', 'under_review', 'verified', 'rejected', 'refunded')
        NOT NULL DEFAULT 'pending',
    provider_reference VARCHAR(150) NULL,
    verified_by BIGINT UNSIGNED NULL,
    verified_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_payments_reservation FOREIGN KEY (reservation_id)
        REFERENCES reservations(id) ON DELETE RESTRICT,
    CONSTRAINT fk_payments_verified_by FOREIGN KEY (verified_by)
        REFERENCES users(id) ON DELETE SET NULL,
    CONSTRAINT chk_payments_amount CHECK (amount > 0),
    INDEX idx_payments_reservation_status (reservation_id, status),
    INDEX idx_payments_provider_reference (provider_reference)
) ENGINE=InnoDB;

CREATE TABLE reservation_history (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    reservation_id BIGINT UNSIGNED NOT NULL,
    performed_by BIGINT UNSIGNED NULL,
    action VARCHAR(50) NOT NULL,
    old_values JSON NULL,
    new_values JSON NULL,
    details TEXT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_reservation_history_reservation
        FOREIGN KEY (reservation_id)
        REFERENCES reservations(id) ON DELETE RESTRICT,
    CONSTRAINT fk_reservation_history_user FOREIGN KEY (performed_by)
        REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_reservation_history_created (reservation_id, created_at)
) ENGINE=InnoDB;

CREATE TABLE maintenance_records (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    accommodation_id BIGINT UNSIGNED NOT NULL,
    reported_by BIGINT UNSIGNED NULL,
    description TEXT NOT NULL,
    status ENUM('reported', 'in_progress', 'completed')
        NOT NULL DEFAULT 'reported',
    started_at DATETIME NULL,
    completed_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_maintenance_accommodation FOREIGN KEY (accommodation_id)
        REFERENCES accommodations(id) ON DELETE RESTRICT,
    CONSTRAINT fk_maintenance_reported_by FOREIGN KEY (reported_by)
        REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_maintenance_accommodation_status (accommodation_id, status)
) ENGINE=InnoDB;

CREATE TABLE system_settings (
    setting_key VARCHAR(100) PRIMARY KEY,
    setting_value VARCHAR(500) NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;
