USE resort_reservation;

INSERT IGNORE INTO accommodation_types (name, description)
VALUES
    ('Bedroom', 'Accommodation with sleeping facilities'),
    ('Lounge room', 'Day-use space with tables and seating'),
    ('Cottage', 'Private cottage for day or overnight stays');

INSERT IGNORE INTO system_settings (setting_key, setting_value)
VALUES
    ('deposit_percentage', '50'),
    ('cancellation_policy', 'Pending manager configuration'),
    ('pending_hold_minutes', '15');
