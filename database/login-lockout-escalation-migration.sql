USE resort_reservation;

ALTER TABLE login_ip_lockouts
    ADD COLUMN lockout_level INT UNSIGNED NOT NULL DEFAULT 0 AFTER failure_count;