USE resort_reservation;

CREATE TABLE IF NOT EXISTS accommodation_addons (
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

CREATE TABLE IF NOT EXISTS reservation_addons (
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

GRANT DELETE ON resort_reservation.accommodation_addons TO 'resort_app'@'localhost';