USE resort_reservation;

ALTER TABLE accommodations
    ADD CONSTRAINT uq_accommodations_name UNIQUE (name);
