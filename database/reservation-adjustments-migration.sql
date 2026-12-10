USE resort_reservation;

DROP PROCEDURE IF EXISTS add_reservation_adjustment_columns;
DELIMITER //
CREATE PROCEDURE add_reservation_adjustment_columns()
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'reservations'
          AND column_name = 'discount_percent'
    ) THEN
        ALTER TABLE reservations
            ADD COLUMN discount_percent DECIMAL(5,2) NOT NULL DEFAULT 0
            AFTER total_price;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'reservations'
          AND column_name = 'discount_amount'
    ) THEN
        ALTER TABLE reservations
            ADD COLUMN discount_amount DECIMAL(10,2) NOT NULL DEFAULT 0
            AFTER discount_percent;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'reservations'
          AND column_name = 'refund_percent'
    ) THEN
        ALTER TABLE reservations
            ADD COLUMN refund_percent DECIMAL(5,2) NOT NULL DEFAULT 0
            AFTER cancellation_fee;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'reservations'
          AND column_name = 'refund_amount'
    ) THEN
        ALTER TABLE reservations
            ADD COLUMN refund_amount DECIMAL(10,2) NOT NULL DEFAULT 0
            AFTER refund_percent;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'reservations'
          AND column_name = 'refund_reason'
    ) THEN
        ALTER TABLE reservations
            ADD COLUMN refund_reason VARCHAR(24) NULL
            AFTER refund_amount;
    END IF;
    ALTER TABLE payments
        MODIFY payment_type ENUM('deposit', 'balance', 'full_payment', 'refund') NOT NULL;
END//
DELIMITER ;

CALL add_reservation_adjustment_columns();
DROP PROCEDURE add_reservation_adjustment_columns;