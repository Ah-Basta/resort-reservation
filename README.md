# Resort reservation portal

A reservation portal guests can open from a link, for example on the resort's Facebook page.

## Run locally

```bash
npm install
composer install
```

### 1. Create the database

Run these from the project directory:

```bash
sudo mysql < database/schema.sql
sudo mysql resort_reservation < database/seed.sql
```

Create the app's local MySQL user. Open MySQL:

```bash
sudo mysql
```

At the MySQL prompt, replace the example password with a new local password, run these statements, then type `exit`:

```sql
CREATE USER 'resort_app'@'localhost' IDENTIFIED BY 'choose-a-unique-local-password';
GRANT SELECT, INSERT, UPDATE ON resort_reservation.* TO 'resort_app'@'localhost';
GRANT DELETE ON resort_reservation.account_identifier_blocks TO 'resort_app'@'localhost';
```

The app only needs `DELETE` to remove an identifier from the manager's block list; account removal itself is a soft removal. Create the tables before granting the table-specific permission, or apply this grant after importing `database/schema.sql`. Apply schema and migration files with a separate database administrator account. The application never needs MySQL's root account. Copy the example configuration and edit `.env` with that same MySQL password:

```bash
cp .env.example .env
php -r 'echo bin2hex(random_bytes(32)), PHP_EOL;'
```

Put the generated 64-character key in `.env` as `RESORT_APP_KEY=...`, then replace the database password placeholder in `RESORT_DB_PASSWORD`. `.env` is ignored by Git and loaded automatically for local development and the manager setup script.

### 2. Bootstrap the system administrator

The system administrator is the initial root account for creating managers and staff. Create it from the project directory after the schema and `.env` are ready:

```bash
php scripts/create-system-admin.php "Your Name" your-email@example.com +639171234567
```

The command is CLI-only, refuses to create a second system administrator, and prints a random temporary password once. Sign in at `#/system-admin` and change that password immediately. System administrators use the manager workspace and can administer manager/staff accounts; manager accounts cannot edit, suspend, or remove system administrators. Keep this bootstrap account for recovery and setup, and do not use it as a shared staff login.

If you prefer to set up a manager without a system administrator, the legacy first-manager command remains available:

The command creates a random temporary password and prints it once; change it at first sign-in. It needs a unique phone number and the desired email:

```bash
php scripts/create-manager.php "Your Name" your-email@example.com +639171234567
```

If setup says the database is not configured, make sure `.env` is in the project root, that all three `RESORT_DB_*` values are set, and that the PHP CLI can read it. The script also checks that MySQL is reachable.

To add synthetic local demo users after database setup, run:

```bash
php scripts/create-demo-accounts.php
```

It prints one-time passwords for `demo.guest@example.test`, `demo.staff@example.test`, and `demo.manager@example.test`. The guest account is marked email-verified only for this local demo. These accounts are refused unless `RESORT_ENV=development`.

### 3. Start the app

In one terminal, start PHP:

```bash
php -d upload_max_filesize=5M -d post_max_size=6M -S 127.0.0.1:8000 api/router.php
```

In another terminal, run:

```bash
npm run dev
```

Open the Vite URL (normally `http://localhost:5173`). Vite proxies `/api` requests to PHP on port 8000. All account types use the shared `#/sign-in` page. After authentication, guests go to the accommodation store, staff to the staff workspace, and managers and system administrators to the shared manager workspace. Protected workspace routes verify the signed-in role; unauthorized access displays a message and redirects home. The manager and system administrator workspaces can list guest and team accounts, create staff or manager accounts, suspend eligible accounts, and view aggregated login-security alerts. Managers cannot modify system administrator accounts. Reservation reports and guest bookings read from MySQL. A guest booking is confirmed and stored without collecting or verifying payment. Manager, staff, and system administrator API requests require a server-side session, CSRF token, and active account; role permissions are checked by the API.

Staff and manager portal links are intentionally omitted from guest-facing pages. Their login routes remain reachable by a direct URL because users need a login endpoint; the login form itself does not grant access. Account creation, active-role checks, and all manager/staff API permissions are enforced by the server. For stricter network-level privacy on a public deployment, put these portal routes behind a VPN or an identity-aware access proxy.

## Turnstile step-up check

Cloudflare Turnstile has a free plan and performs the challenge on Cloudflare's service; it is not a self-hosted CAPTCHA. The app only displays it when login risk is elevated. Create a Turnstile widget and configure both `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` in `.env` locally, or as private environment variables on the production host. The secret is sent only from PHP to Turnstile's verification API, never to the browser. If verification is unavailable, the sign-in fails closed and the server logs the reason.

For local UI testing, Cloudflare provides documented Turnstile test keys. They are intentionally non-protective and must never be used on an internet-facing or production deployment. If the Turnstile keys are empty, elevated-risk requests use the existing short delay instead.

## Hosting on the internet

The app can be hosted on a PHP 8+ / MySQL provider that supports Apache rewrites, HTTPS, PHP environment variables, and an upload/build step. The provider's public document root should be the generated `dist` directory. Build a package with the frontend and PHP API together:

```bash
npm run build:hosting
```

Deploy the contents of `dist` as the document root. The included `.htaccess` routes `/api/...` to PHP; the build places the API scripts under `dist/api` and Composer dependencies under `dist/vendor`. On the host, create the MySQL schema and least-privilege app user, then set `RESORT_ENV=production`, `RESORT_DB_DSN`, `RESORT_DB_USER`, `RESORT_DB_PASSWORD`, `RESORT_APP_KEY`, `RESORT_ALLOWED_ORIGINS`, `RESORT_EMAIL_VERIFICATION_ENABLED`, `TURNSTILE_SITE_KEY`, and `TURNSTILE_SECRET_KEY` as private host environment variables. Set `RESORT_EMAIL_VERIFICATION_ENABLED=false` to keep current sign-up behavior; only configure `RESORT_MAIL_*` if enabling email verification. In production the app deliberately does not load `.env` files. Set `RESORT_ALLOWED_ORIGINS` to the exact HTTPS site origin, and configure the host so PHP receives HTTPS as active. Do not deploy `.env` or use a PHP development server as a public production server.

The exact MySQL import, PHP environment-variable UI, HTTPS/reverse-proxy settings, and document-root configuration differ by provider. Do not expose the local development server or real guest data through a temporary tunnel. For a temporary internet demo, use a separate test database and test-only accounts, and use the hosting provider's HTTPS deployment rather than publishing the development server.

For an existing database created from an earlier project schema, apply `database/security-migration.sql` once instead of recreating it with `database/schema.sql`. The migration adds login-risk fields and remembered-device/security-event tables.

For an existing database, apply `database/email-verification-migration.sql` once, then `database/manager-account-controls-migration.sql` once, then `database/system-admin-booking-migration.sql` once, then `database/accommodation-visibility-migration.sql` once, and finally `database/accommodation-unique-name-migration.sql` once. These add account controls, system administrator role and sample inventory, public/private accommodation visibility, and unique accommodation names. Check for duplicate accommodation names before applying the unique-name migration; it will fail rather than merge or delete duplicate records. The app database user does not have permission to change the schema, so run these as the MySQL administrator from the project root:

```bash
sudo mysql < database/email-verification-migration.sql
sudo mysql < database/manager-account-controls-migration.sql
sudo mysql < database/system-admin-booking-migration.sql
sudo mysql < database/accommodation-visibility-migration.sql
sudo mysql < database/accommodation-unique-name-migration.sql
```

If you already applied the visibility migration, do not run it again; apply the unique-name migration separately. If the manager workspace shows a red error, check whether `accommodations.is_public` exists. The new dashboard query and guest listings require the visibility column. Apply the visibility migration only if that column is missing.

```bash
sudo mysql < database/accommodation-visibility-migration.sql
```

Enter the computer's administrator password if `sudo` prompts; this is separate from the MySQL app password. Refresh the website after the migration completes. For a hosted website, apply the SQL using the host's database administrator tools, then rebuild and redeploy the frontend and API files.

Managers can edit accommodation details and optionally upload a JPEG, PNG, or WebP image up to 5 MB. PHP's `upload_max_filesize` must be at least `5M`, and `post_max_size` must be larger than that. The web-server process must be allowed to write to the deployed `images` directory. Keep that directory on persistent storage and back it up: future deployments should preserve images uploaded in production.

These migrations add the email-verification column/table, account identifier blocks, manager audit log, and sign-up rate-limit table. They preserve existing accounts; pending guest accounts are activated because verification is disabled by default. If only `guest_registration_attempts` is missing and the other migrations have already been applied, run `sudo mysql < database/guest-registration-attempts-migration.sql` instead.

## Guest email verification

Guest sign-up is available now and creates an active account in MySQL without sending email. The sign-up page displays a note that email verification is temporarily disabled. New accounts are limited to ten sign-up attempts per IP per hour.

Email verification code generation and sending remain available for later. To enable them, set `RESORT_EMAIL_VERIFICATION_ENABLED=true` and configure every `RESORT_MAIL_*` setting with a dedicated sender account. Verification codes expire after 15 minutes, allow at most five guesses, and are rate-limited per account and IP. For Gmail SMTP, enable 2-Step Verification on the sender account, create a Google App Password, and put that app password in `.env` as `RESORT_MAIL_PASSWORD`; do not use the account's normal Gmail password. The example SMTP username and sender address are intentionally blank to avoid using a personal account by default. Never commit `.env` or share the app password.

## Authentication security notes

- New passwords must contain at least 12 characters and no more than 72 UTF-8 bytes, because bcrypt only uses up to 72 bytes. They are hashed with bcrypt cost 12. Benchmark this cost on deployment hardware before launch.
- Login risk uses recent failed attempts, distinct account identifiers seen from an IP, suspiciously incomplete headers, and a server-issued remembered-device cookie. Identifiers, IPs, and device tokens are stored only as HMACs; the raw IP is never trusted from a client-supplied forwarding header. A remembered device lowers risk but never bypasses password verification.
- Shared-IP credential-spray patterns generate a manager-visible aggregated alert and are throttled rather than blanket-blocked, to reduce false positives on shared networks. Repeated high-confidence attacks against one identity are rejected before bcrypt; unknown accounts on ordinary-risk paths use a dummy bcrypt hash to reduce account-enumeration timing differences.
- Medium-risk attempts receive a Turnstile challenge when both keys are configured; otherwise they receive a short `Retry-After` delay.
- TLS handshakes, cipher-suite negotiation, and TLS fingerprints are handled by the HTTPS server or trusted reverse proxy, not frontend JavaScript. Client-supplied fingerprints and forwarded headers are spoofable and are not used as authentication proof. In production, terminate HTTPS correctly and ensure PHP sees HTTPS as active; set `RESORT_ALLOWED_ORIGINS` to exact trusted origins.
- Expired `login_attempts` and `login_devices` should be pruned periodically to bound database growth. Keep `security_events` according to the resort's incident-retention policy.

## Account and booking integration status

- The public portal supports guest browsing, guest sign-in, and database-backed guest registration. Guest sign-in uses the same server-side risk classification, bcrypt verification, remembered-device token, and optional Turnstile challenge as staff and manager sign-in.
- Email verification is disabled by default using `RESORT_EMAIL_VERIFICATION_ENABLED=false`. With the setting disabled, guest registrations are active immediately and no signup email is sent. Set it to `true` and configure SMTP later to require the six-digit email code.
- Password fields provide an accessible show/hide control. New password changes require matching confirmation; staff/manager accounts receive generated one-time passwords and set a confirmed password on first login.
- Run `php scripts/create-demo-accounts.php` only with `RESORT_ENV=development` to create synthetic local demo identities. It generates temporary passwords once, marks only the synthetic guest email verified locally, and does not send email. Never run this against production data.
- Guest demo reservations, staff reservation/availability tools, and manager reservation reports use browser local storage. They are for local workflow testing only and do not update MySQL or represent real bookings/payments. Staff and manager authentication, account authorization, password changes, and security checks use the PHP API and MySQL.
- Guest account settings let a signed-in guest update their name and phone number, change their password, and choose a light or dark appearance. Appearance is saved in that browser; account profile and password changes are saved in MySQL. The account email is currently read-only.
- The manager account directory reads account names, contact details, role, status, creation time, and last sign-in from MySQL. Managers can edit, suspend/reactivate, or remove accounts; removal anonymizes personal fields while preserving reservation history. Managers can optionally block the removed account's email and phone, or add/unblock identifiers separately. A block prevents future account creation; blocking an active account also suspends it. Manager account changes are confirmed in the UI and recorded in the manager audit log.
- The accommodation cards still use prototype sample photos, names, capacities, and prices. Replace these with the resort's inventory before launch.
- Reservation creation and payment processing are not yet wired to the database. No real bookings or payments should be accepted through this prototype.

Use HTTPS and protect the database credentials and `RESORT_APP_KEY` in deployment. Never commit credentials, temporary passwords, or `.env` files. Configure the actual cancellation-fee policy and payment provider before accepting reservations.
