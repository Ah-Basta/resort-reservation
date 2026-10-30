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

INSERT INTO accommodations
    (type_id, name, description, capacity, price, pricing_unit)
SELECT type.id, inventory.name, inventory.description, inventory.capacity,
       inventory.price, inventory.pricing_unit
FROM (
    SELECT 'Bedroom' AS type_name, 'Garden Room A' AS name,
           'Queen bed · Private bathroom · Garden view' AS description,
           2 AS capacity, 2800.00 AS price, 'night' AS pricing_unit
    UNION ALL
    SELECT 'Bedroom', 'Family Room B',
           'Two double beds · Private bathroom',
           4, 4200.00, 'night'
    UNION ALL
    SELECT 'Lounge room', 'Garden Lounge',
           'Covered seating · Outdoor area',
           6, 1500.00, 'day'
    UNION ALL
    SELECT 'Lounge room', 'Picnic Spot A',
           'Picnic table · Shaded open air setting',
           4, 900.00, 'day'
    UNION ALL
    SELECT 'Cottage', 'Palm Cottage',
           'Private cottage · Two double beds · Veranda',
           4, 3800.00, 'night'
) AS inventory
JOIN accommodation_types AS type ON type.name = inventory.type_name
WHERE NOT EXISTS (
    SELECT 1 FROM accommodations AS existing
    WHERE existing.name = inventory.name
);

INSERT INTO accommodation_images
    (accommodation_id, image_path, alt_text, sort_order)
SELECT accommodation.id, inventory.image_path, inventory.alt_text, 0
FROM (
    SELECT 'Garden Room A' AS name,
           'images/Garden%20Room%20A.jpg' AS image_path,
           'Garden Room A' AS alt_text
    UNION ALL
    SELECT 'Family Room B', 'images/Family%20Room%20B.jpg', 'Family Room B'
    UNION ALL
    SELECT 'Garden Lounge', 'images/Garden%20Lounge.jpg', 'Garden Lounge'
    UNION ALL
    SELECT 'Picnic Spot A', 'images/Picnic%20Spot%20A.jpg', 'Picnic Spot A'
    UNION ALL
    SELECT 'Palm Cottage', 'images/Palm%20Cottage.jpg', 'Palm Cottage'
) AS inventory
JOIN accommodations AS accommodation ON accommodation.name = inventory.name
WHERE NOT EXISTS (
    SELECT 1 FROM accommodation_images AS existing
    WHERE existing.accommodation_id = accommodation.id
);
