USE resort_reservation;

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
