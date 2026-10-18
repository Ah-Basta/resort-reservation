# Resort reservation portal

A reservation portal guests can open from a link, for example on the resort's Facebook page.

## Run locally

```bash
npm install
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
```

The application never needs MySQL's root account. Copy the example configuration and edit `.env` with that same MySQL password:

```bash
cp .env.example .env
php -r 'echo bin2hex(random_bytes(32)), PHP_EOL;'
```

Put the generated 64-character key in `.env` as `RESORT_APP_KEY=...`, then replace the database password placeholder in `RESORT_DB_PASSWORD`. `.env` is ignored by Git and loaded automatically for local development and the manager setup script.

### 2. Create the first manager

The command creates a random temporary password and prints it once; change it at first sign-in. It needs a unique phone number and the desired email:

```bash
php scripts/create-manager.php "Your Name" your-email@example.com +639171234567
```

If setup says the database is not configured, make sure `.env` is in the project root, that all three `RESORT_DB_*` values are set, and that the PHP CLI can read it. The script also checks that MySQL is reachable.

To add synthetic local demo users after database setup, run:

```bash
php scripts/create-demo-accounts.php
```

It prints one-time passwords for `demo.guest@example.test`, `demo.staff@example.test`, and `demo.manager@example.test`. The guest account is marked phone-verified only for this local demo. These accounts are refused unless `RESORT_ENV=development`.

### 3. Start the app

In one terminal, start PHP:

```bash
php -S 127.0.0.1:8000 api/router.php
```

In another terminal, run:

```bash
npm run dev
```

Open the Vite URL (normally `http://localhost:5173`). Vite proxies `/api` requests to PHP on port 8000. Sign in at `#/manager` to authorize staff or additional managers and view aggregated login-security alerts. Staff sign in at `#/staff-login`. Manager and staff API requests require a server-side session, CSRF token, and active account; role permissions are checked by the API.

Staff and manager portal links are intentionally omitted from guest-facing pages. Their login routes remain reachable by a direct URL because users need a login endpoint; the login form itself does not grant access. Account creation, active-role checks, and all manager/staff API permissions are enforced by the server. For stricter network-level privacy on a public deployment, put these portal routes behind a VPN or an identity-aware access proxy.

## Turnstile step-up check

Cloudflare Turnstile has a free plan and performs the challenge on Cloudflare's service; it is not a self-hosted CAPTCHA. The app only displays it when login risk is elevated. Create a Turnstile widget and configure both `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` in `.env` locally, or as private environment variables on the production host. The secret is sent only from PHP to Turnstile's verification API, never to the browser. If verification is unavailable, the sign-in fails closed and the server logs the reason.

For local UI testing, Cloudflare provides documented Turnstile test keys. They are intentionally non-protective and must never be used on an internet-facing or production deployment. If the Turnstile keys are empty, elevated-risk requests use the existing short delay instead.

## Hosting on the internet

The app can be hosted on a PHP 8+ / MySQL provider that supports Apache rewrites, HTTPS, PHP environment variables, and an upload/build step. The provider's public document root should be the generated `dist` directory. Build a package with the frontend and PHP API together:

```bash
npm run build:hosting
```

Deploy the contents of `dist` as the document root. The included `.htaccess` routes `/api/...` to PHP; the build also places the API scripts under `dist/api`. On the host, create the MySQL schema and least-privilege app user, then set `RESORT_ENV=production`, `RESORT_DB_DSN`, `RESORT_DB_USER`, `RESORT_DB_PASSWORD`, `RESORT_APP_KEY`, `RESORT_ALLOWED_ORIGINS`, `TURNSTILE_SITE_KEY`, and `TURNSTILE_SECRET_KEY` as private host environment variables. In production the app deliberately does not load `.env` files. Set `RESORT_ALLOWED_ORIGINS` to the exact HTTPS site origin, and configure the host so PHP receives HTTPS as active. Do not deploy `.env` or use a PHP development server as a public production server.

The exact MySQL import, PHP environment-variable UI, HTTPS/reverse-proxy settings, and document-root configuration differ by provider. Do not expose the local development server or real guest data through a temporary tunnel. For a temporary internet demo, use a separate test database and test-only accounts, and use the hosting provider's HTTPS deployment rather than publishing the development server.

For an existing database created from an earlier project schema, apply `database/security-migration.sql` once instead of recreating it with `database/schema.sql`. The migration adds login-risk fields and remembered-device/security-event tables.

## Authentication security notes

- New passwords must contain at least 12 characters and no more than 72 UTF-8 bytes, because bcrypt only uses up to 72 bytes. They are hashed with bcrypt cost 12. Benchmark this cost on deployment hardware before launch.
- Login risk uses recent failed attempts, distinct account identifiers seen from an IP, suspiciously incomplete headers, and a server-issued remembered-device cookie. Identifiers, IPs, and device tokens are stored only as HMACs; the raw IP is never trusted from a client-supplied forwarding header. A remembered device lowers risk but never bypasses password verification.
- Shared-IP credential-spray patterns generate a manager-visible aggregated alert and are throttled rather than blanket-blocked, to reduce false positives on shared networks. Repeated high-confidence attacks against one identity are rejected before bcrypt; unknown accounts on ordinary-risk paths use a dummy bcrypt hash to reduce account-enumeration timing differences.
- Medium-risk attempts receive a Turnstile challenge when both keys are configured; otherwise they receive a short `Retry-After` delay.
- TLS handshakes, cipher-suite negotiation, and TLS fingerprints are handled by the HTTPS server or trusted reverse proxy, not frontend JavaScript. Client-supplied fingerprints and forwarded headers are spoofable and are not used as authentication proof. In production, terminate HTTPS correctly and ensure PHP sees HTTPS as active; set `RESORT_ALLOWED_ORIGINS` to exact trusted origins.
- Expired `login_attempts` and `login_devices` should be pruned periodically to bound database growth. Keep `security_events` according to the resort's incident-retention policy.

## Account and booking integration status

- The public portal supports guest browsing, guest sign-in, and a guest sign-up form. Guest sign-in uses the same server-side risk classification, bcrypt verification, remembered-device token, and optional Turnstile challenge as staff and manager sign-in. Guest accounts must be active and phone-verified to sign in.
- Guest registration deliberately remains unavailable until an SMS provider is selected and configured. No provider has been selected yet, so the app does not send SMS or create unverified accounts.
- Password fields provide an accessible show/hide control. New password changes require matching confirmation; staff/manager accounts receive generated one-time passwords and set a confirmed password on first login. Guest signup cannot collect passwords until phone verification is configured.
- Run `php scripts/create-demo-accounts.php` only with `RESORT_ENV=development` to create synthetic local demo identities. It generates temporary passwords once, marks only the synthetic guest phone verified locally, and does not send SMS. Never run this against production data.
- Guest demo reservations, staff reservation/availability tools, and manager reservation reports use browser local storage. They are for local workflow testing only and do not update MySQL or represent real bookings/payments. Staff and manager authentication, account authorization, password changes, and security checks use the PHP API and MySQL.
- The accommodation cards still use prototype sample photos, names, capacities, and prices. Replace these with the resort's inventory before launch.
- Reservation creation, payment processing, and SMS delivery are not yet wired to the database. No real bookings or payments should be accepted through this prototype.

Use HTTPS and protect the database credentials and `RESORT_APP_KEY` in deployment. Never commit credentials, temporary passwords, or `.env` files. Configure the actual cancellation-fee policy and payment provider before accepting reservations.
