USE resort_reservation;

ALTER TABLE accommodations
    ADD COLUMN is_public BOOLEAN NOT NULL DEFAULT TRUE
        AFTER operational_status;
