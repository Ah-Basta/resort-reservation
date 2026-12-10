#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

fail() {
    printf 'Setup stopped: %s\n' "$1" >&2
    exit 1
}

for command_name in php composer node npm mysql sudo systemctl; do
    command -v "$command_name" >/dev/null 2>&1 \
        || fail "$command_name is not installed. Follow the installation steps in README.md."
done

php -r 'exit(PHP_VERSION_ID >= 80000 && extension_loaded("pdo_mysql") ? 0 : 1);' \
    || fail "PHP 8+ and the PDO MySQL extension are required. Install them with: sudo apt install php-cli php-mysql"

node_version="$(node --version 2>/dev/null | sed 's/^v//')"
node_major="${node_version%%.*}"
[[ "$node_major" =~ ^[0-9]+$ ]] && (( node_major >= 18 )) \
    || fail "Node.js 18+ is required. Install the current LTS version from https://nodejs.org/"

printf 'Enter the first system administrator details.\n'
while true; do
    read -r -p "Full name: " admin_name
    read -r -p "Email address: " admin_email
    read -r -p "Phone number (include country code, e.g. +639171234567): " admin_phone

    if php -r '
        require "api/bootstrap.php";
        require "api/email.php";
        $name = trim($argv[1] ?? "");
        $email = strtolower(trim($argv[2] ?? ""));
        $phone = normalize_phone_identifier($argv[3] ?? "");
        exit(
            valid_text($name, 150)
            && filter_var($email, FILTER_VALIDATE_EMAIL)
            && strlen($email) <= 190
            && $phone !== null
                ? 0
                : 1
        );
    ' "$admin_name" "$admin_email" "$admin_phone"; then
        break
    fi

    printf 'Those details do not look valid. Please enter them again.\n\n' >&2
done

printf '\nThis setup will permanently delete and recreate the resort_reservation database.\n'
printf 'All existing accounts, reservations, and other app data in that database will be lost.\n'
read -r -p "Type RESET to continue: " confirmation
[[ "$confirmation" == "RESET" ]] || fail "No changes were made."

printf '\nChecking MySQL access and starting the database service...\n'
sudo -v
sudo systemctl start mysql \
    || fail "Could not start MySQL. Try: sudo systemctl start mysql"
sudo systemctl enable mysql \
    || fail "Could not enable MySQL to start automatically. Try: sudo systemctl enable mysql"

printf '\nInstalling project dependencies...\n'
composer install --no-interaction
npm install

db_password="$(php -r 'echo bin2hex(random_bytes(24));')"
app_key="$(php -r 'echo bin2hex(random_bytes(32));')"

if [[ -f .env ]]; then
    env_backup=".env.backup.$(date +%Y%m%d-%H%M%S)"
    cp -p .env "$env_backup"
    chmod 600 "$env_backup"
    printf 'Saved your previous configuration as %s\n' "$env_backup"
else
    cp .env.example .env
fi

set_env_value() {
    local key="$1"
    local value="$2"
    if grep -q "^${key}=" .env; then
        sed -i "s|^${key}=.*|${key}=${value}|" .env
    else
        printf '\n%s=%s\n' "$key" "$value" >> .env
    fi
}

set_env_value RESORT_ENV development
set_env_value RESORT_DB_DSN 'mysql:host=localhost;dbname=resort_reservation;charset=utf8mb4'
set_env_value RESORT_DB_USER resort_app
set_env_value RESORT_DB_PASSWORD "$db_password"
set_env_value RESORT_APP_KEY "$app_key"
chmod 600 .env

export RESORT_ENV=development
export RESORT_DB_DSN='mysql:host=localhost;dbname=resort_reservation;charset=utf8mb4'
export RESORT_DB_USER=resort_app
export RESORT_DB_PASSWORD="$db_password"
export RESORT_APP_KEY="$app_key"

printf '\nCreating a fresh database and app account...\n'
sudo mysql --protocol=socket <<SQL
DROP DATABASE IF EXISTS resort_reservation;
CREATE DATABASE resort_reservation
    CHARACTER SET utf8mb4
    COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'resort_app'@'localhost' IDENTIFIED BY '${db_password}';
ALTER USER 'resort_app'@'localhost' IDENTIFIED BY '${db_password}';
GRANT SELECT, INSERT, UPDATE ON resort_reservation.* TO 'resort_app'@'localhost';
DROP USER IF EXISTS 'resort_app'@'127.0.0.1';
SQL

sudo mysql --protocol=socket < database/schema.sql
sudo mysql --protocol=socket -e \
    "GRANT DELETE ON resort_reservation.account_identifier_blocks TO 'resort_app'@'localhost'; GRANT DELETE ON resort_reservation.accommodation_addons TO 'resort_app'@'localhost';"
sudo mysql --protocol=socket < database/seed.sql

printf '\nChecking the app database connection...\n'
php -r 'require "api/bootstrap.php"; echo "Connected as ", database()->query("SELECT CURRENT_USER()")->fetchColumn(), PHP_EOL;'

printf '\nCreating the system administrator...\n'
php scripts/create-system-admin.php "$admin_name" "$admin_email" "$admin_phone"

printf '\nSetup is complete. Start the website with: bash scripts/start-local.sh\n'
